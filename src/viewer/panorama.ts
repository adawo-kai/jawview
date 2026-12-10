// Панорама по дуге челюсти (curved MPR) и поперечные срезы.
import type { Pt } from './core';
import { sampleBilinearXY, type Volume } from './volume';

export function catmullRom(pts: Pt[], seg = 12): Pt[] {
  if (pts.length < 3) return pts.slice();
  const out: Pt[] = [];
  const P = [pts[0], ...pts, pts[pts.length - 1]];
  for (let i = 1; i < P.length - 2; i++) {
    const [p0, p1, p2, p3] = [P[i - 1], P[i], P[i + 1], P[i + 2]];
    for (let s = 0; s < seg; s++) {
      const t = s / seg, t2 = t * t, t3 = t2 * t;
      out.push([
        0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
        0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
      ]);
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}

export interface ArcSample { p: Pt; n: Pt; s: number }

/** Равномерная выборка по длине дуги, с нормалью (наружу — к щеке) */
export function resampleArc(pts: Pt[], step: number): ArcSample[] {
  const c = catmullRom(pts, 24);
  if (c.length < 2) return [];
  const cum = [0];
  for (let i = 1; i < c.length; i++) cum.push(cum[i - 1] + Math.hypot(c[i][0] - c[i - 1][0], c[i][1] - c[i - 1][1]));
  const total = cum[cum.length - 1];
  const out: ArcSample[] = [];
  let seg = 0;
  // центр дуги — чтобы нормаль смотрела наружу
  const mx = c.reduce((a, p) => a + p[0], 0) / c.length;
  const my = c.reduce((a, p) => a + p[1], 0) / c.length;
  for (let s = 0; s <= total; s += step) {
    while (seg < cum.length - 2 && cum[seg + 1] < s) seg++;
    const f = (s - cum[seg]) / Math.max(1e-6, cum[seg + 1] - cum[seg]);
    const a = c[seg], b = c[seg + 1];
    const p: Pt = [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
    const tx = b[0] - a[0], ty = b[1] - a[1];
    const l = Math.hypot(tx, ty) || 1;
    let n: Pt = [-ty / l, tx / l];
    if ((p[0] - mx) * n[0] + (p[1] - my) * n[1] < 0) n = [-n[0], -n[1]];
    out.push({ p, n, s });
  }
  return out;
}

export interface PanoramaImage {
  values: Float32Array;
  w: number;
  h: number;
  step: number; // мм на пиксель по горизонтали
  sz: number; // мм на пиксель по вертикали
  arc: ArcSample[];
}

/** Панорама: среднее по толщине слоя вдоль нормали, по всей высоте объёма */
export function buildPanorama(v: Volume, arch: Pt[], thickness: number): PanoramaImage | null {
  if (arch.length < 3) return null;
  const step = Math.max(0.15, Math.min(v.spacing[0], v.spacing[1]));
  const arc = resampleArc(arch, step);
  if (arc.length < 4) return null;
  const nz = v.dims[2];
  const w = arc.length, h = nz;
  const values = new Float32Array(w * h);
  const nT = Math.max(1, Math.round(thickness / Math.max(0.3, step * 2)));
  for (let r = 0; r < h; r++) {
    const k = nz - 1 - r;
    for (let c = 0; c < w; c++) {
      const { p, n } = arc[c];
      let sum = 0;
      for (let q = 0; q < nT; q++) {
        const off = nT === 1 ? 0 : -thickness / 2 + (thickness * q) / (nT - 1);
        sum += sampleBilinearXY(v, p[0] + n[0] * off, p[1] + n[1] * off, k);
      }
      values[r * w + c] = sum / nT;
    }
  }
  return { values, w, h, step, sz: v.spacing[2], arc };
}

/** Поперечный срез в точке дуги: по горизонтали — вдоль нормали (язык → щека) */
export function crossSection(v: Volume, a: ArcSample, halfWidth = 14) {
  const step = Math.max(0.15, Math.min(v.spacing[0], v.spacing[1]));
  const w = Math.round((halfWidth * 2) / step);
  const nz = v.dims[2];
  const values = new Float32Array(w * nz);
  for (let r = 0; r < nz; r++) {
    const k = nz - 1 - r;
    for (let c = 0; c < w; c++) {
      const off = -halfWidth + c * step;
      values[r * w + c] = sampleBilinearXY(v, a.p[0] + a.n[0] * off, a.p[1] + a.n[1] * off, k);
    }
  }
  return { values, w, h: nz, step, sz: v.spacing[2] };
}

/** Автоматическая дуга: по яркому (зубы/кость) на аксиальном срезе k */
export function autoArch(v: Volume, k: number, threshold: number): Pt[] {
  const [nx, ny] = v.dims;
  const [sx, sy] = v.spacing;
  const base = k * nx * ny;
  const binMm = 4;
  const bins = Math.ceil((nx * sx) / binMm);
  const sumY = new Float64Array(bins), cnt = new Uint32Array(bins);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    if (v.data[base + j * nx + i] >= threshold) {
      const b = Math.floor((i * sx) / binMm);
      sumY[b] += (j + 0.5) * sy;
      cnt[b]++;
    }
  }
  const minCount = Math.max(4, ((binMm / sx) * 3) | 0);
  const raw: Pt[] = [];
  for (let b = 0; b < bins; b++) if (cnt[b] >= minCount) raw.push([(b + 0.5) * binMm, sumY[b] / cnt[b]]);
  if (raw.length < 4) return [];
  // разрежаем до ~7 точек
  const out: Pt[] = [];
  const n = Math.min(7, raw.length);
  for (let q = 0; q < n; q++) out.push(raw[Math.round((q * (raw.length - 1)) / (n - 1))]);
  return out;
}
