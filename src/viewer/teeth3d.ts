// Анализ зубов в объёме на CPU: окклюзионная плоскость, ось и границы
// одного зуба по клику. Работает и на фантоме, и на настоящем КЛКТ —
// без знания анатомии, только по плотности.
import { sampleMm, type Volume } from './volume';
import { anchors } from './render3d';

export type V3 = [number, number, number];

/** Область одного зуба: цилиндр вдоль оси (мм) */
export interface ToothRegion {
  c: V3;      // точка на оси
  axis: V3;   // единичный вектор, смотрит к верхушке корня
  r: number;  // радиус
  t0: number; // начало (сторона коронки), отрицательное
  t1: number; // конец (верхушка корня)
  upper: boolean;
}

const add = (a: V3, b: V3, s = 1): V3 => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V3): V3 => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/** Порог «это зуб» по умолчанию: между кортикальной костью и дентином */
export function defaultToothThreshold(v: Volume) {
  const a = anchors(v);
  return a.cortical + (a.dentin - a.cortical) * 0.55;
}

/**
 * Окклюзионная плоскость (мм по z): провал площади плотной ткани
 * между коронками верхних и нижних зубов.
 */
export function estimateOcclusal(v: Volume, thr: number): number {
  // эмаль есть только на коронках: её средняя высота — между верхними и нижними зубами
  const e = enamelMidZ(v);
  if (e !== null) return e;
  return densityGapZ(v, thr);
}

/** Средняя высота вокселей эмали (между дентином и эмалью, без металла); null — если эмали почти нет */
function enamelMidZ(v: Volume): number | null {
  const a = anchors(v);
  const lo = (a.dentin + a.enamel) / 2, hi = a.metal;
  if (!(hi > lo)) return null;
  const [nx, ny, nz] = v.dims;
  const st = Math.max(1, Math.round(0.6 / v.spacing[0]));
  let n = 0, zs = 0;
  for (let k = 0; k < nz; k++) {
    const base = k * nx * ny;
    let c = 0;
    for (let j = 0; j < ny; j += st) for (let i = 0; i < nx; i += st) {
      const x = v.data[base + j * nx + i];
      if (x >= lo && x < hi) c++;
    }
    n += c;
    zs += c * (k + 0.5);
  }
  return n >= 200 ? (zs / n) * v.spacing[2] : null;
}

/** Старый способ: провал площади плотной ткани между коронками */
function densityGapZ(v: Volume, thr: number): number {
  const [nx, ny, nz] = v.dims;
  const prof = new Float64Array(nz);
  const st = Math.max(1, Math.round(0.8 / v.spacing[0]));
  for (let k = 0; k < nz; k++) {
    let c = 0;
    const base = k * nx * ny;
    for (let j = 0; j < ny; j += st) for (let i = 0; i < nx; i += st) if (v.data[base + j * nx + i] >= thr) c++;
    prof[k] = c;
  }
  // сглаживание ~2 мм
  const w = Math.max(1, Math.round(1 / v.spacing[2]));
  const sm = new Float64Array(nz);
  let max = 0;
  for (let k = 0; k < nz; k++) {
    let s = 0, n = 0;
    for (let d = -w; d <= w; d++) if (k + d >= 0 && k + d < nz) { s += prof[k + d]; n++; }
    sm[k] = s / n;
    max = Math.max(max, sm[k]);
  }
  let a = 0, b = nz - 1;
  while (a < nz - 1 && sm[a] < max * 0.15) a++;
  while (b > 0 && sm[b] < max * 0.15) b--;
  if (b - a < 4) return ((a + b) / 2 + 0.5) * v.spacing[2];
  const lo = Math.round(a + (b - a) * 0.25), hi = Math.round(b - (b - a) * 0.25);
  let best = lo;
  for (let k = lo; k <= hi; k++) if (sm[k] < sm[best]) best = k;
  return (best + 0.5) * v.spacing[2];
}

function frame(axis: V3): [V3, V3] {
  const h: V3 = Math.abs(axis[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const e1 = unit(cross(axis, h));
  return [e1, cross(axis, e1)];
}

/** Ось, длина и радиус зуба вокруг точки клика */
export function analyzeTooth(v: Volume, hit: V3, thr: number, zOcc: number): ToothRegion {
  const val = (p: V3) => sampleMm(v, p[0], p[1], p[2]) ?? -1024;
  const upper = hit[2] > zOcc;
  let axis: V3 = [0, 0, upper ? 1 : -1];
  let c: V3 = [...hit];
  const step = Math.max(0.4, Math.min(...v.spacing));
  const tOcc = () => (zOcc - c[2]) / (Math.abs(axis[2]) > 0.2 ? axis[2] : (upper ? 0.2 : -0.2));

  // три прохода: средняя точка и главная ось плотных вокселей в цилиндре
  for (let it = 0; it < 3; it++) {
    const R = it === 0 ? 3.6 : 4.4;
    const [e1, e2] = frame(axis);
    const ta = tOcc() - 0.6, tb = ta + 30;
    let n = 0;
    const m: V3 = [0, 0, 0];
    const pts: V3[] = [];
    for (let t = ta; t <= tb; t += step) for (let u = -R; u <= R; u += step) for (let w = -R; w <= R; w += step) {
      if (u * u + w * w > R * R) continue;
      const p = add(add(add(c, axis, t), e1, u), e2, w);
      if (val(p) >= thr) { pts.push(p); m[0] += p[0]; m[1] += p[1]; m[2] += p[2]; n++; }
    }
    if (n < 20) break;
    const mean: V3 = [m[0] / n, m[1] / n, m[2] / n];
    const C = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (const p of pts) {
      const d = [p[0] - mean[0], p[1] - mean[1], p[2] - mean[2]];
      for (let r = 0; r < 3; r++) for (let q = 0; q < 3; q++) C[r * 3 + q] += d[r] * d[q];
    }
    let ax: V3 = [...axis];
    for (let k = 0; k < 40; k++) {
      ax = unit([C[0] * ax[0] + C[1] * ax[1] + C[2] * ax[2], C[3] * ax[0] + C[4] * ax[1] + C[5] * ax[2], C[6] * ax[0] + C[7] * ax[1] + C[8] * ax[2]]);
    }
    if ((ax[2] > 0) !== upper) ax = [-ax[0], -ax[1], -ax[2]];
    // зуб почти вертикален: не даём оси уйти вдоль дуги из-за соседей
    if (Math.abs(ax[2]) < 0.8) break;
    axis = ax;
    c = mean;
  }

  // начало — у окклюзионной плоскости, конец — где кончается плотная ткань на оси
  // наклонные резцы заходят за плоскость смыкания (перекрытие) — им запас больше
  const t0 = tOcc() - (Math.abs(axis[2]) < 0.965 ? 2.2 : 0.15);
  const [e1, e2] = frame(axis);
  let last = t0, empty = 0;
  for (let t = t0; t < t0 + 34; t += 0.5) {
    let hitAny = false;
    for (let a = 0; a < 8 && !hitAny; a++) for (const rr of [0, 1.2, 2.4]) {
      const ang = (a / 8) * Math.PI * 2;
      const p = add(add(add(c, axis, t), e1, Math.cos(ang) * rr), e2, Math.sin(ang) * rr);
      if (val(p) >= thr) { hitAny = true; break; }
    }
    if (hitAny) { last = t; empty = 0; } else if (++empty > 6 && t > t0 + 10) break;
  }
  // со стороны корня берём с запасом: кость ниже порога и всё равно не рисуется
  const t1 = Math.min(Math.max(last + 2.5, t0 + 24), t0 + 34);

  // радиус коронки: выход из плотной ткани по 16 направлениям, медиана
  const exits: number[] = [];
  for (let dt = 1.5; dt <= 5.5; dt += 1) {
    for (let a = 0; a < 16; a++) {
      const ang = (a / 16) * Math.PI * 2;
      const d = add([e1[0] * Math.cos(ang), e1[1] * Math.cos(ang), e1[2] * Math.cos(ang)], e2, Math.sin(ang));
      let inside = false, out = 0;
      for (let r = 0; r <= 7.5; r += 0.25) {
        const p = add(add(c, axis, t0 + dt), d, r);
        const isT = val(p) >= thr;
        if (isT) { inside = true; out = 0; } else if (inside && ++out >= 2) { exits.push(r - 0.25); break; }
      }
    }
  }
  exits.sort((x, y) => x - y);
  const med = exits.length ? exits[Math.floor(exits.length / 2)] : 4.5;
  // по медиане выходов: соседи в точке контакта почти не попадают
  const r = Math.max(2.6, Math.min(7, med + 0.35));
  return { c, axis, r, t0, t1, upper };
}

/** Внутри ли точка (мм) области зуба */
export function inRegion(reg: ToothRegion, p: V3) {
  const d: V3 = [p[0] - reg.c[0], p[1] - reg.c[1], p[2] - reg.c[2]];
  const t = dot(d, reg.axis);
  if (t < reg.t0 || t > reg.t1) return false;
  const q = add(d, reg.axis, -t);
  return dot(q, q) <= reg.r * reg.r;
}
