// Объём снимка: воксели int16 (значения в HU или «сырые»), ось X быстрее всех.
// Система координат пациента DICOM (LPS): +X — левая сторона пациента,
// +Y — затылок (posterior), +Z — макушка (superior).

export interface VolumeMeta {
  patientName?: string;
  patientId?: string;
  birthDate?: string;
  studyDate?: string;
  studyUid?: string;
  /** прежний ключ заметок (NIfTI: имя файла + размеры) — заметки переносятся с него один раз */
  legacyNotesId?: string;
  modality?: string;
  manufacturer?: string;
  model?: string;
  seriesDescription?: string;
  transferSyntax?: string;
  fileCount?: number;
  synthetic?: boolean;
  /** открытый демо-снимок из исследовательского набора */
  sample?: boolean;
  /** номер демо-снимка: 1 — свои зубы, 2 — с коронками */
  sampleId?: string;
  warnings: string[];
}

export interface Volume {
  dims: [number, number, number];
  spacing: [number, number, number]; // мм на воксель
  data: Int16Array;
  min: number;
  max: number;
  /** Перцентили для автоконтраста и пресетов */
  pct: { p1: number; p50: number; p99: number; p995: number; p999: number };
  /** Есть ли калибровка в HU (по RescaleIntercept / модальности) */
  hu: boolean;
  meta: VolumeMeta;
  /** Разметка зубов (номер FDI на воксель), если есть — у демо-снимка */
  labels?: Uint8Array;
}

export type Plane = 'axial' | 'coronal' | 'sagittal';

export function finalizeVolume(
  data: Int16Array,
  dims: [number, number, number],
  spacing: [number, number, number],
  hu: boolean,
  meta: VolumeMeta,
): Volume {
  let min = 32767;
  let max = -32768;
  for (let i = 0; i < data.length; i++) {
    const v = data[i];
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (min > max) { min = 0; max = 1; }
  // Гистограмма по подвыборке — для больших объёмов хватает 2–4 млн точек
  const bins = 4096;
  const hist = new Uint32Array(bins);
  const range = Math.max(1, max - min);
  const stride = Math.max(1, Math.floor(data.length / 4_000_000));
  let n = 0;
  for (let i = 0; i < data.length; i += stride) {
    hist[Math.min(bins - 1, Math.floor(((data[i] - min) / range) * (bins - 1)))]++;
    n++;
  }
  const q = (p: number) => {
    const target = n * p;
    let acc = 0;
    for (let b = 0; b < bins; b++) {
      acc += hist[b];
      if (acc >= target) return Math.round(min + (b / (bins - 1)) * range);
    }
    return max;
  };
  return {
    dims, spacing, data, min, max, hu, meta,
    pct: { p1: q(0.01), p50: q(0.5), p99: q(0.99), p995: q(0.995), p999: q(0.999) },
  };
}

export const idx = (v: Volume, i: number, j: number, k: number) =>
  i + v.dims[0] * (j + v.dims[1] * k);

/** Значение в точке (мм) — ближайший воксель */
export function sampleMm(v: Volume, x: number, y: number, z: number): number | null {
  const i = Math.floor(x / v.spacing[0]);
  const j = Math.floor(y / v.spacing[1]);
  const k = Math.floor(z / v.spacing[2]);
  if (i < 0 || j < 0 || k < 0 || i >= v.dims[0] || j >= v.dims[1] || k >= v.dims[2]) return null;
  return v.data[idx(v, i, j, k)];
}

/** Билинейная выборка в аксиальной плоскости на срезе k (координаты в мм) */
export function sampleBilinearXY(v: Volume, x: number, y: number, k: number): number {
  const [nx, ny] = v.dims;
  // центр вокселя i находится в (i + 0.5) * spacing
  const fx = x / v.spacing[0] - 0.5;
  const fy = y / v.spacing[1] - 0.5;
  const i0 = Math.floor(fx);
  const j0 = Math.floor(fy);
  if (i0 < 0 || j0 < 0 || i0 >= nx - 1 || j0 >= ny - 1) return v.min;
  const tx = fx - i0;
  const ty = fy - j0;
  const base = nx * ny * k;
  const a = v.data[base + j0 * nx + i0];
  const b = v.data[base + j0 * nx + i0 + 1];
  const c = v.data[base + (j0 + 1) * nx + i0];
  const d = v.data[base + (j0 + 1) * nx + i0 + 1];
  return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
}

export const sizeMm = (v: Volume): [number, number, number] => [
  v.dims[0] * v.spacing[0],
  v.dims[1] * v.spacing[1],
  v.dims[2] * v.spacing[2],
];

/** Пресеты окна (W/L). В КЛКТ HU не откалиброваны, поэтому считаем от гистограммы. */
export interface WindowLevel { center: number; width: number }

export type WLPreset = 'bone' | 'teeth' | 'soft' | 'auto' | 'full';

export function wlPreset(v: Volume, p: WLPreset): WindowLevel {
  const { p1, p50, p99, p999 } = v.pct;
  switch (p) {
    case 'full':
      return { center: (v.min + v.max) / 2, width: Math.max(1, v.max - v.min) };
    case 'auto':
      return { center: (p1 + p999) / 2, width: Math.max(1, p999 - p1) };
    case 'bone': {
      if (v.hu && v.max > 1500) return { center: 600, width: 2800 };
      const lo = p50, hi = p999;
      return { center: (lo + hi) / 2, width: Math.max(1, (hi - lo) * 1.15) };
    }
    case 'teeth': {
      if (v.hu && v.max > 2000) return { center: 1500, width: 2600 };
      const lo = p99 - (p999 - p99) * 0.6, hi = v.max;
      return { center: (lo + hi) / 2, width: Math.max(1, hi - lo) };
    }
    case 'soft': {
      if (v.hu) return { center: 60, width: 500 };
      const lo = p1, hi = p50 + (p99 - p50) * 0.25;
      return { center: (lo + hi) / 2, width: Math.max(1, hi - lo) };
    }
  }
}
