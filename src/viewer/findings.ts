// «Что видно на снимке»: простые пояснения к выбранному зубу по плотности.
// Не диагноз. Ищем только то, что на КЛКТ видно надёжно: металл (коронки, мосты, вкладки,
// пломбы в каналах, импланты). Обычные белые пломбы по плотности почти не отличить от эмали.
import type { Volume } from './volume';
import type { ToothRegion, V3 } from './teeth3d';

export type FindingKind = 'crown' | 'filling' | 'canal' | 'implant';
export interface Finding { kind: FindingKind; pos: V3 }

type Box = [number, number, number, number, number, number];
const boxCache = new WeakMap<Volume, Map<number, Box>>();

/** Рамки всех размеченных зубов: один проход по объёму, потом из кэша */
function labelBoxes(v: Volume): Map<number, Box> {
  let m = boxCache.get(v);
  if (m) return m;
  m = new Map();
  const L = v.labels!;
  const [nx, ny] = v.dims;
  for (let q = 0; q < L.length; q++) {
    const l = L[q];
    if (!l) continue;
    const i = q % nx, j = Math.floor(q / nx) % ny, k = Math.floor(q / (nx * ny));
    const b = m.get(l);
    if (!b) m.set(l, [i, j, k, i, j, k]);
    else {
      if (i < b[0]) b[0] = i; if (j < b[1]) b[1] = j; if (k < b[2]) b[2] = k;
      if (i > b[3]) b[3] = i; if (j > b[4]) b[4] = j; if (k > b[5]) b[5] = k;
    }
  }
  boxCache.set(v, m);
  return m;
}

/** Ось, длина и радиус зуба по разметке — как analyzeTooth, но точно */
export function regionFromLabels(v: Volume, fdi: number): ToothRegion | null {
  if (!v.labels) return null;
  const b = labelBoxes(v).get(fdi);
  if (!b) return null;
  const [nx, ny] = v.dims, [sx, sy, sz] = v.spacing, L = v.labels;
  let n = 0, mx = 0, my = 0, mz = 0;
  const pts: number[] = [];
  for (let k = b[2]; k <= b[5]; k++) for (let j = b[1]; j <= b[4]; j++) for (let i = b[0]; i <= b[3]; i++) {
    if (L[i + nx * (j + ny * k)] !== fdi) continue;
    const x = (i + 0.5) * sx, y = (j + 0.5) * sy, z = (k + 0.5) * sz;
    pts.push(x, y, z);
    mx += x; my += y; mz += z; n++;
  }
  if (n < 20) return null;
  mx /= n; my /= n; mz /= n;
  // главная ось — степенной итерацией по ковариации
  let cxx = 0, cxy = 0, cxz = 0, cyy = 0, cyz = 0, czz = 0;
  for (let p = 0; p < pts.length; p += 3) {
    const dx = pts[p] - mx, dy = pts[p + 1] - my, dz = pts[p + 2] - mz;
    cxx += dx * dx; cxy += dx * dy; cxz += dx * dz; cyy += dy * dy; cyz += dy * dz; czz += dz * dz;
  }
  let a: V3 = [0, 0, 1];
  for (let it = 0; it < 30; it++) {
    const r: V3 = [cxx * a[0] + cxy * a[1] + cxz * a[2], cxy * a[0] + cyy * a[1] + cyz * a[2], cxz * a[0] + cyz * a[1] + czz * a[2]];
    const l = Math.hypot(...r) || 1;
    a = [r[0] / l, r[1] / l, r[2] / l];
  }
  const upper = fdi < 30;
  if ((a[2] > 0) !== upper) a = [-a[0], -a[1], -a[2]]; // ось смотрит к верхушке корня
  let t0 = Infinity, t1 = -Infinity;
  const rad: number[] = [];
  for (let p = 0; p < pts.length; p += 3) {
    const dx = pts[p] - mx, dy = pts[p + 1] - my, dz = pts[p + 2] - mz;
    const t = dx * a[0] + dy * a[1] + dz * a[2];
    if (t < t0) t0 = t; if (t > t1) t1 = t;
    if (p % 9 === 0) rad.push(Math.hypot(dx - a[0] * t, dy - a[1] * t, dz - a[2] * t));
  }
  rad.sort((x, y) => x - y);
  return { c: [mx, my, mz], axis: a, r: rad[Math.floor(rad.length * 0.9)] ?? 3, t0, t1, upper };
}

/**
 * Металл в зубе и где он: в коронке (коронка или пломба/вкладка), в корне вдоль оси (пломба в канале),
 * металл вместо корня на снимке без разметки (имплант).
 * fdi — номер зуба по разметке (тогда соседние зубы не считаются); toothThr — порог зуба без разметки.
 */
export function toothFindings(v: Volume, reg: ToothRegion, metalThr: number, toothThr: number, fdi = 0): Finding[] {
  const [nx, ny, nz] = v.dims, [sx, sy, sz] = v.spacing;
  const L = fdi && v.labels ? v.labels : null;
  const { c, axis: a, r, t0, t1 } = reg;
  const len = Math.max(1, t1 - t0);
  const pad = r + 3;
  // рамка цилиндра зуба в индексах
  const ends = [t0 - 2, t1 + 1].map((t) => [c[0] + a[0] * t, c[1] + a[1] * t, c[2] + a[2] * t]);
  const lo = [0, 1, 2].map((d) => Math.min(ends[0][d], ends[1][d]) - pad);
  const hi = [0, 1, 2].map((d) => Math.max(ends[0][d], ends[1][d]) + pad);
  const i0 = Math.max(0, Math.floor(lo[0] / sx)), i1 = Math.min(nx - 1, Math.ceil(hi[0] / sx));
  const j0 = Math.max(0, Math.floor(lo[1] / sy)), j1 = Math.min(ny - 1, Math.ceil(hi[1] / sy));
  const k0 = Math.max(0, Math.floor(lo[2] / sz)), k1 = Math.min(nz - 1, Math.ceil(hi[2] / sz));
  let crownTooth = 0, rootTooth = 0, crownMetal = 0, crownOut = 0, rootMetal = 0, rootRad = 0;
  const cc: V3 = [0, 0, 0], rc: V3 = [0, 0, 0];
  for (let k = k0; k <= k1; k++) for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const q = i + nx * (j + ny * k);
    const x = (i + 0.5) * sx - c[0], y = (j + 0.5) * sy - c[1], z = (k + 0.5) * sz - c[2];
    const t = x * a[0] + y * a[1] + z * a[2];
    if (t < t0 - 2 || t > t1 + 1) continue;
    const rr = Math.hypot(x - a[0] * t, y - a[1] * t, z - a[2] * t);
    if (rr > r + 2.5) continue;
    const l = L ? L[q] : 0;
    if (L && l && l !== fdi) continue; // соседний зуб
    const val = v.data[q];
    const s = (t - t0) / len; // 0 — край коронки, 1 — верхушка корня
    const crown = s < 0.42;
    const tooth = L ? l === fdi : val >= toothThr && rr <= r;
    if (tooth) { if (crown) crownTooth++; else rootTooth++; }
    if (val < metalThr) continue;
    const px = x + c[0], py = y + c[1], pz = z + c[2];
    if (crown) { crownMetal++; if (L && !l) crownOut++; cc[0] += px; cc[1] += py; cc[2] += pz; }
    else { rootMetal++; rootRad += rr; rc[0] += px; rc[1] += py; rc[2] += pz; }
  }
  const vox = sx * sy * sz; // мм³ на воксель
  const out: Finding[] = [];
  const mean = (p: V3, n: number): V3 => [p[0] / n, p[1] / n, p[2] / n];
  if (crownMetal * vox >= 4) {
    const cap = crownMetal >= 0.25 * Math.max(1, crownTooth) || (L !== null && crownOut >= 0.35 * crownMetal);
    out.push({ kind: cap ? 'crown' : 'filling', pos: mean(cc, crownMetal) });
  }
  if (rootMetal * vox >= 1.5) {
    const wide = rootMetal >= 0.5 * Math.max(1, rootTooth);
    if (!L && wide) out.push({ kind: 'implant', pos: mean(rc, rootMetal) });
    else if (rootRad / rootMetal <= Math.max(1.8, r * 0.5)) out.push({ kind: 'canal', pos: mean(rc, rootMetal) });
  }
  return out;
}
