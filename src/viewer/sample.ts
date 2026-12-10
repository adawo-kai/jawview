// Демо-снимок (STS-3D-Tooth, CC BY 4.0) и данные о зубах из его разметки.
// Снимок упакован в обычный скрипт (scripts/pack-sample.mjs): так CSP остаётся с connect-src 'none'.
import { loadNifti } from './nifti';
import type { Volume } from './volume';

export type V3 = [number, number, number];
type SampleData = { cbct: string; teeth: string; name: string };

export interface SampleRef { src: string; global: string; id: string }
export const SAMPLES: Record<string, SampleRef> = {
  '1': { id: '1', src: './samples/sts-int-001/sample.js', global: '__tishSample' },
  '2': { id: '2', src: './samples/sts-int-010/sample.js', global: '__tishSample010' },
};
export const SAMPLE_FULL = SAMPLES['1'];
/** Лендинг: облегчённая копия снимка 010 — в нём на месте все зубы, кроме одного дальнего моляра */
export const SAMPLE_LITE: SampleRef = { id: '2', src: './samples/sts-int-010/lite.js', global: '__tishSampleLite010' };

function loadScript(src: string, global: string): Promise<SampleData> {
  const w = window as unknown as Record<string, SampleData | undefined>;
  if (w[global]) return Promise.resolve(w[global]!);
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = () => (w[global] ? resolve(w[global]!) : reject(new Error('sample')));
    s.onerror = () => reject(new Error('sample'));
    document.head.append(s);
  });
}

function fromBase64(s: string): Blob {
  // в упакованном снимке base64 разбит пробелами (см. scripts/pack-sample.mjs)
  const bin = atob(s.replace(/\s+/g, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return new Blob([out]);
}

export async function loadSample(which: SampleRef = SAMPLE_FULL): Promise<Volume> {
  const d = await loadScript(which.src, which.global);
  const vol = await loadNifti(fromBase64(d.cbct), d.name, fromBase64(d.teeth));
  vol.meta.sample = true;
  vol.meta.sampleId = which.id;
  vol.meta.studyUid = `tish-sample-${which.id}`;
  vol.meta.legacyNotesId = undefined; // у демо свой постоянный ключ
  return vol;
}

export interface ToothInfo { fdi: number; crown: V3; center: V3; n: number }

/** Центр и коронка каждого зуба по разметке (мм) и плоскость смыкания между челюстями */
export function teethFromLabels(vol: Volume): { teeth: Map<number, ToothInfo>; zOcc: number | null } {
  const teeth = new Map<number, ToothInfo>();
  if (!vol.labels) return { teeth, zOcc: null };
  const [nx, ny, nz] = vol.dims;
  const L = vol.labels;
  const acc = new Map<number, { n: number; x: number; y: number; z: number; z0: number; z1: number }>();
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const l = L[i + nx * (j + ny * k)];
    if (!l) continue;
    let a = acc.get(l);
    if (!a) acc.set(l, (a = { n: 0, x: 0, y: 0, z: 0, z0: 1e9, z1: -1 }));
    a.n++; a.x += i; a.y += j; a.z += k;
    if (k < a.z0) a.z0 = k;
    if (k > a.z1) a.z1 = k;
  }
  // коронка: треть зуба со стороны смыкания
  const crown = new Map<number, { n: number; x: number; y: number; z: number }>();
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const l = L[i + nx * (j + ny * k)];
    if (!l) continue;
    const a = acc.get(l)!;
    const upper = l < 30;
    const lim = upper ? a.z0 + (a.z1 - a.z0) * 0.33 : a.z1 - (a.z1 - a.z0) * 0.33;
    if (upper ? k > lim : k < lim) continue;
    let c = crown.get(l);
    if (!c) crown.set(l, (c = { n: 0, x: 0, y: 0, z: 0 }));
    c.n++; c.x += i; c.y += j; c.z += k;
  }
  const mm = (x: number, y: number, z: number): V3 => [(x + 0.5) * vol.spacing[0], (y + 0.5) * vol.spacing[1], (z + 0.5) * vol.spacing[2]];
  let upMin = Infinity, loMax = -Infinity;
  acc.forEach((a, l) => {
    const c = crown.get(l) ?? { n: a.n, x: a.x, y: a.y, z: a.z };
    teeth.set(l, { fdi: l, n: a.n, center: mm(a.x / a.n, a.y / a.n, a.z / a.n), crown: mm(c.x / c.n, c.y / c.n, c.z / c.n) });
    if (l < 30) upMin = Math.min(upMin, c.z / c.n); else loMax = Math.max(loMax, c.z / c.n);
  });
  const zOcc = Number.isFinite(upMin) && Number.isFinite(loMax) ? ((upMin + loMax) / 2 + 0.5) * vol.spacing[2] : null;
  return { teeth, zOcc };
}

/** Дуга нижних зубов (x, y в мм) от правой стороны пациента к левой — для панорамы */
export function archFromTeeth(teeth: Map<number, ToothInfo>): [number, number][] {
  const order = [48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38];
  return order.filter((f) => teeth.has(f)).map((f) => {
    const t = teeth.get(f)!;
    return [t.crown[0], t.crown[1]] as [number, number];
  });
}
