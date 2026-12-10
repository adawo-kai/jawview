// Чтение NIfTI-1 (.nii / .nii.gz) — формат исследовательских наборов КЛКТ.
// Ориентацию берём из sform/qform и приводим к осям LPS, как у DICOM.
import { finalizeVolume, type Volume, type VolumeMeta } from './volume';
import { timeSlicer } from './yield';

export const isNifti = (name: string) => /\.nii(\.gz)?$/i.test(name);

/** Снимок больше, чем помещается в память устройства (сколько вокселей заявлено в заголовке) */
export class NiftiTooLarge extends Error {
  constructor(public voxels: number) { super('NIfTI: too large'); }
}

/** Больше 2 ГБ сырых данных не распаковываем: float64 при том же числе вокселей вчетверо тяжелее int16 */
const MAX_BYTES = 2 * 1024 ** 3;
const BYTES: Record<number, number> = { 2: 1, 256: 1, 4: 2, 512: 2, 8: 4, 768: 4, 16: 4, 64: 8 };

/** Сколько байт должен занимать файл по заголовку (и сколько в нём вокселей) */
function declaredSize(h: Uint8Array): { size: number; voxels: number } {
  if (h.length < 352) throw new Error('NIfTI file is truncated');
  const dv = new DataView(h.buffer, h.byteOffset, 352);
  const le = dv.getInt32(0, true) === 348;
  if (!le && dv.getInt32(0, false) !== 348) throw new Error('not NIfTI-1');
  const voxels = [1, 2, 3].reduce((a, i) => a * Math.max(1, dv.getInt16(40 + i * 2, le)), 1);
  const bpv = BYTES[dv.getInt16(70, le)];
  if (!bpv) throw new Error(`NIfTI datatype ${dv.getInt16(70, le)} is not supported`);
  const vox = dv.getFloat32(108, le);
  // данные начинаются сразу после заголовка и расширений — дальше 16 МБ им быть незачем;
  // огромное смещение иначе заставило бы распаковать весь поток
  if (!Number.isFinite(vox) || vox > 16 * 1024 ** 2) throw new Error('NIfTI: bad data offset');
  const off = Math.max(352, Math.round(vox));
  return { size: off + voxels * bpv, voxels };
}

/**
 * Распаковать .nii.gz, но не больше, чем заявлено в заголовке: сначала читаем 352 байта заголовка,
 * проверяем, что столько вокселей поместится в память, и дальше распаковываем ровно до конца данных.
 * Без этого «бомба» в 1 МБ разворачивалась в гигабайты нулей раньше любой проверки и роняла вкладку.
 */
async function gunzipIfNeeded(buf: ArrayBuffer, maxVoxels: number): Promise<ArrayBuffer> {
  const u = new Uint8Array(buf, 0, Math.min(2, buf.byteLength));
  if (u[0] !== 0x1f || u[1] !== 0x8b) {
    const { voxels } = declaredSize(new Uint8Array(buf, 0, Math.min(352, buf.byteLength)));
    if (voxels > maxVoxels) throw new NiftiTooLarge(voxels);
    return buf;
  }
  const reader = new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
  const chunks: Uint8Array[] = [];
  let got = 0, need = Infinity;
  try {
    while (got < need) {
      const { value, done } = await reader.read();
      if (done) break;
      chunks.push(value);
      got += value.length;
      if (need === Infinity && got >= 352) {
        const head = chunks.length === 1 ? chunks[0] : concat(chunks, 352);
        const d = declaredSize(head);
        if (d.voxels > maxVoxels || d.size > MAX_BYTES) throw new NiftiTooLarge(d.voxels);
        need = d.size;
      }
    }
  } finally {
    reader.cancel().catch(() => { /* поток уже закрыт */ });
  }
  return concat(chunks, Math.min(got, need)).buffer as ArrayBuffer;
}

function concat(chunks: Uint8Array[], len: number): Uint8Array {
  const out = new Uint8Array(len);
  let o = 0;
  for (const c of chunks) {
    if (o >= len) break;
    const part = c.length <= len - o ? c : c.subarray(0, len - o);
    out.set(part, o);
    o += part.length;
  }
  return out;
}

interface Raw {
  dims: [number, number, number];
  spacing: [number, number, number];
  /** для каждой оси массива: в какую ось LPS она идёт и с каким знаком */
  map: { w: number; s: number }[];
  read: (i: number) => number;
  n: number;
}

function parse(buf: ArrayBuffer): Raw {
  const dv = new DataView(buf);
  let le = true;
  if (dv.getInt32(0, true) !== 348) {
    if (dv.getInt32(0, false) !== 348) throw new Error('not NIfTI-1');
    le = false;
  }
  const dim = [1, 2, 3].map((i) => Math.max(1, dv.getInt16(40 + i * 2, le)));
  const dt = dv.getInt16(70, le);
  const pix = [1, 2, 3].map((i) => Math.abs(dv.getFloat32(76 + i * 4, le)) || 1);
  const off = Math.max(352, Math.round(dv.getFloat32(108, le)));
  let slope = dv.getFloat32(112, le);
  const inter = dv.getFloat32(116, le) || 0;
  if (!slope || !Number.isFinite(slope)) slope = 1;
  const qcode = dv.getInt16(252, le), scode = dv.getInt16(254, le);

  // матрица «индекс → мир (RAS)»
  let M: number[][];
  if (scode > 0) {
    M = [0, 1, 2].map((r) => [0, 1, 2].map((c) => dv.getFloat32(280 + r * 16 + c * 4, le)));
  } else if (qcode > 0) {
    const b = dv.getFloat32(256, le), c = dv.getFloat32(260, le), d = dv.getFloat32(264, le);
    const a = Math.sqrt(Math.max(0, 1 - b * b - c * c - d * d));
    const qfac = dv.getFloat32(76, le) < 0 ? -1 : 1;
    const R = [
      [a * a + b * b - c * c - d * d, 2 * (b * c - a * d), 2 * (b * d + a * c)],
      [2 * (b * c + a * d), a * a + c * c - b * b - d * d, 2 * (c * d - a * b)],
      [2 * (b * d - a * c), 2 * (c * d + a * b), a * a + d * d - c * c - b * b],
    ];
    M = R.map((row) => [row[0] * pix[0], row[1] * pix[1], row[2] * pix[2] * qfac]);
  } else {
    // без ориентации считаем, что оси уже RAS
    M = [[pix[0], 0, 0], [0, pix[1], 0], [0, 0, pix[2]]];
  }
  // RAS → LPS: меняем знак X и Y
  const L = [M[0].map((v) => -v), M[1].map((v) => -v), M[2]];
  const map = [0, 1, 2].map((a) => {
    let w = 0;
    for (let r = 1; r < 3; r++) if (Math.abs(L[r][a]) > Math.abs(L[w][a])) w = r;
    return { w, s: L[w][a] < 0 ? -1 : 1 };
  });
  if (new Set(map.map((m) => m.w)).size !== 3) throw new Error('bad orientation');
  const dims = [0, 0, 0] as [number, number, number];
  const spacing = [1, 1, 1] as [number, number, number];
  map.forEach((m, a) => {
    dims[m.w] = dim[a];
    spacing[m.w] = Math.hypot(L[0][a], L[1][a], L[2][a]) || pix[a];
  });

  const getters: Record<number, (o: number) => number> = {
    2: (o) => dv.getUint8(o), 256: (o) => dv.getInt8(o),
    4: (o) => dv.getInt16(o, le), 512: (o) => dv.getUint16(o, le),
    8: (o) => dv.getInt32(o, le), 768: (o) => dv.getUint32(o, le),
    16: (o) => dv.getFloat32(o, le), 64: (o) => dv.getFloat64(o, le),
  };
  const bytes = BYTES;
  const g = getters[dt];
  if (!g) throw new Error(`NIfTI datatype ${dt} is not supported`);
  const bpv = bytes[dt];
  const n = dim[0] * dim[1] * dim[2];
  if (off + n * bpv > buf.byteLength) throw new Error('NIfTI file is truncated');
  return { dims, spacing, map, n, read: (i) => g(off + i * bpv) * slope + inter };
}

/** Переставить массив в порядок LPS (x быстрее всех). Кусками: снимок в сотни мегабайт
 * переставляется секунды, а страница всё это время должна отвечать */
async function reorder<T extends Int16Array | Uint8Array>(raw: Raw, out: T, conv: (v: number) => number): Promise<T> {
  const slice = timeSlicer();
  const src = [raw.dims[raw.map[0].w], raw.dims[raw.map[1].w], raw.dims[raw.map[2].w]];
  const [nx, ny] = raw.dims;
  const stride = [1, nx, nx * ny];
  // смещение в выходном массиве складывается из трёх слагаемых — по одному на ось исходного
  const tab = [0, 1, 2].map((ax) => {
    const m = raw.map[ax], t = new Float64Array(src[ax]);
    for (let i = 0; i < src[ax]; i++) t[i] = (m.s > 0 ? i : src[ax] - 1 - i) * stride[m.w];
    return t;
  });
  const [tA, tB, tC] = tab;
  let p = 0;
  for (let c = 0; c < src[2]; c++) for (let b = 0; b < src[1]; b++) {
    if (slice.due()) await slice.yield();
    const base = tB[b] + tC[c];
    for (let a = 0; a < src[0]; a++, p++) out[base + tA[a]] = conv(raw.read(p));
  }
  return out;
}

/** Отпечаток снимка: два 32-битных FNV-1a по размерам, шагу и ~1 млн равномерно взятых вокселей */
export function fingerprint(data: Int16Array, dims: readonly number[], spacing: readonly number[]): string {
  let a = 0x811c9dc5, b = 0x01000193 ^ 0x5bd1e995;
  const mix = (v: number) => {
    a = Math.imul(a ^ (v & 0xffff), 0x01000193);
    b = Math.imul(b ^ ((v * 31 + 7) & 0xffff), 0x5bd1e995) ^ (b >>> 15);
  };
  for (const d of dims) mix(d);
  for (const s of spacing) mix(Math.round(s * 1e4));
  const step = Math.max(1, Math.floor(data.length / 1_000_003));
  for (let i = 0; i < data.length; i += step) mix(data[i]);
  if (data.length) mix(data[data.length - 1]);
  const hex = (x: number) => (x >>> 0).toString(16).padStart(8, '0');
  return hex(a) + hex(b);
}

/** maxVoxels — сколько вокселей поместится в память устройства (voxelBudget() в loader.ts) */
export async function loadNifti(file: Blob, name = 'volume.nii.gz', labelsFile?: Blob, maxVoxels = 520_000_000): Promise<Volume> {
  const raw = parse(await gunzipIfNeeded(await file.arrayBuffer(), maxVoxels));
  // диапазон: float 0..1 (нормированные наборы) растягиваем до 0..3000
  let mn = Infinity, mx = -Infinity;
  for (let i = 0; i < raw.n; i += 97) { const v = raw.read(i); if (v < mn) mn = v; if (v > mx) mx = v; }
  const k = mx <= 2 ? 3000 : 1;
  const data = await reorder(raw, new Int16Array(raw.n), (v) => Math.max(-32768, Math.min(32767, Math.round(v * k))));
  const hu = k === 1 && mn < -500 && mn > -1100 && mx > 1000;
  // У NIfTI нет UID исследования. Ключ заметок — отпечаток содержимого: по имени и размеру у двух
  // разных «scan.nii.gz» были бы общие заметки, а имя файла (часто это имя человека) лежало бы
  // в хранилище открытым текстом
  const meta: VolumeMeta = {
    modality: 'CT', seriesDescription: name, fileCount: 1, warnings: [],
    studyUid: `nifti:${fingerprint(data, raw.dims, raw.spacing)}`,
    legacyNotesId: `nifti:${name}:${raw.dims.join('x')}`,
  };
  const vol = finalizeVolume(data, raw.dims, raw.spacing, hu, meta);
  if (labelsFile) {
    // разметка зубов необязательна: не того размера или испорченная — просто без неё
    try {
      const lr = parse(await gunzipIfNeeded(await labelsFile.arrayBuffer(), raw.n));
      if (lr.dims.join() === raw.dims.join()) vol.labels = await reorder(lr, new Uint8Array(lr.n), (v) => v);
    } catch { /* без разметки */ }
  }
  return vol;
}
