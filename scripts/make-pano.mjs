// Панорама для лендинга из исходного снимка STS-3D-Tooth в полном разрешении.
// В браузере панорама строится из облегчённой копии (шаг ~0.5 мм) и выходит мутной,
// поэтому для лендинга её считаем заранее: дуга по маске зубов, сумма лучей через
// слой вокруг дуги (как у панорамного аппарата), окно по перцентилям и нерезкое маскирование.
//
//   node --max-old-space-size=8000 scripts/make-pano.mjs <image.nii.gz> <mask.nii.gz> <out.pgm> [шаг-мм=0.25]
// Результат — 8-битный PGM; в JPEG/WebP его переводит браузер или любой конвертер.
import fs from 'node:fs';
import zlib from 'node:zlib';

const [imgPath, maskPath, out, spArg] = process.argv.slice(2);
if (!imgPath || !maskPath || !out) {
  console.error('node scripts/make-pano.mjs <image.nii.gz> <mask.nii.gz> <out.pgm> [spacing-mm]');
  process.exit(1);
}
const SP = Number(spArg ?? 0.25);

function readNifti(p) {
  const b = zlib.gunzipSync(fs.readFileSync(p));
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const dim = [1, 2, 3].map((i) => dv.getInt16(40 + i * 2, true));
  const dt = dv.getInt16(70, true);
  const off = Math.round(dv.getFloat32(108, true));
  const n = dim[0] * dim[1] * dim[2];
  const f = new Float32Array(n);
  const bpv = { 2: 1, 4: 2, 8: 4, 16: 4, 512: 2 }[dt];
  for (let p = 0; p < n; p++) {
    const o = off + p * bpv;
    f[p] = dt === 2 ? b[o] : dt === 4 ? dv.getInt16(o, true) : dt === 512 ? dv.getUint16(o, true) : dt === 16 ? dv.getFloat32(o, true) : dv.getInt32(o, true);
  }
  return { dim, f };
}

const img = readNifti(imgPath);
const msk = readNifti(maskPath);
const [X, Y, Z] = img.dim;
const at = (i, j, k) => i + X * (j + Y * k);

// 1) зубы: проекция маски на аксиальную плоскость и высота окклюзии
const plan = new Float32Array(X * Y);
let kSum = 0, kN = 0, kLo = Z, kHi = 0;
for (let k = 0; k < Z; k++) for (let j = 0; j < Y; j++) for (let i = 0; i < X; i++) {
  if (msk.f[at(i, j, k)] !== 1) continue;
  plan[i + X * j]++;
  kSum += k; kN++;
  if (k < kLo) kLo = k;
  if (k > kHi) kHi = k;
}
const kOcc = kSum / kN;
let ci = 0, cj = 0, cn = 0;
for (let j = 0; j < Y; j++) for (let i = 0; i < X; i++) { const w = plan[i + X * j]; if (w) { ci += i * w; cj += j * w; cn += w; } }
ci /= cn; cj /= cn;
// где перед: у резцов (|i - ci| мал) зубы дальше всего от центра масс
let fj = 0, fn = 0;
for (let j = 0; j < Y; j++) for (let i = 0; i < X; i++) { const w = plan[i + X * j]; if (w && Math.abs(i - ci) < 8 / SP) { fj += j * w; fn += w; } }
const frontSign = fj / fn > cj ? 1 : -1; // +1: перед при больших j
console.log('dims', X, Y, Z, 'occlusion k', kOcc.toFixed(0), 'teeth k', kLo, kHi, 'front', frontSign > 0 ? '+j' : '-j');

// 2) дуга в полярных координатах вокруг точки позади зубов
const C = [ci, cj - frontSign * (20 / SP)];
const NB = 90, A0 = -1.75, A1 = 1.75;
const rs = Array.from({ length: NB }, () => []);
for (let j = 0; j < Y; j++) for (let i = 0; i < X; i++) {
  const w = plan[i + X * j];
  if (!w) continue;
  const dx = i - C[0], dy = (j - C[1]) * frontSign;
  const a = Math.atan2(dx, dy);
  const b = Math.floor(((a - A0) / (A1 - A0)) * NB);
  if (b < 0 || b >= NB) continue;
  rs[b].push([Math.hypot(dx, dy), w]);
}
const wmed = (arr) => {
  arr.sort((p, q) => p[0] - q[0]);
  const tot = arr.reduce((s, p) => s + p[1], 0);
  let acc = 0;
  for (const p of arr) { acc += p[1]; if (acc >= tot / 2) return p[0]; }
  return NaN;
};
let r = rs.map((arr) => (arr.reduce((s, p) => s + p[1], 0) > 200 ? wmed(arr) : NaN));
const valid = r.map((v, b) => (Number.isFinite(v) ? b : -1)).filter((b) => b >= 0);
const bFirst = valid[0], bLast = valid[valid.length - 1];
for (let b = bFirst; b <= bLast; b++) if (!Number.isFinite(r[b])) {
  let p = b - 1; while (!Number.isFinite(r[p])) p--;
  let q = b + 1; while (!Number.isFinite(r[q])) q++;
  r[b] = r[p] + ((r[q] - r[p]) * (b - p)) / (q - p);
}
// сглаживание
for (let pass = 0; pass < 4; pass++) {
  const s = r.slice();
  for (let b = bFirst + 1; b < bLast; b++) s[b] = (r[b - 1] + 2 * r[b] + r[b + 1]) / 4;
  r = s;
}
const ang = (b) => A0 + ((b + 0.5) / NB) * (A1 - A0);
let pts = [];
for (let b = bFirst; b <= bLast; b++) {
  const a = ang(b);
  pts.push([C[0] + Math.sin(a) * r[b], C[1] + frontSign * Math.cos(a) * r[b]]);
}
// продлеваем концы дуги на 6 мм — за последними молярами
const ext = (p, q) => { const d = Math.hypot(p[0] - q[0], p[1] - q[1]); return [p[0] + ((p[0] - q[0]) / d) * (6 / SP), p[1] + ((p[1] - q[1]) / d) * (6 / SP)]; };
pts = [ext(pts[0], pts[3]), ...pts, ext(pts[pts.length - 1], pts[pts.length - 4])];
// слева на панораме — правая сторона пациента (в LPS правая сторона — меньшие i)
if (pts[0][0] > pts[pts.length - 1][0]) pts.reverse();

// 3) равномерный шаг по дуге
const STEP = 0.08 / SP; // 0.08 мм на пиксель
const curve = [];
{
  let carry = 0;
  curve.push(pts[0]);
  for (let s = 1; s < pts.length; s++) {
    const [x0, y0] = pts[s - 1], [x1, y1] = pts[s];
    const d = Math.hypot(x1 - x0, y1 - y0);
    let t = STEP - carry;
    while (t <= d) { curve.push([x0 + ((x1 - x0) * t) / d, y0 + ((y1 - y0) * t) / d]); t += STEP; }
    carry = d - (t - STEP);
  }
}
const W = curve.length;
const normals = curve.map((_, s) => {
  const a = curve[Math.max(0, s - 8)], b = curve[Math.min(W - 1, s + 8)];
  const dx = b[0] - a[0], dy = b[1] - a[1], d = Math.hypot(dx, dy);
  return [-dy / d, dx / d];
});

// 4) сумма лучей через слой ±T мм с гауссовым весом (центр слоя — на дуге)
const zTop = Math.min(Z - 1, kOcc + 24 / SP), zBot = Math.max(0, kOcc - 26 / SP);
const H = Math.round((zTop - zBot) / STEP);
const T = 9 / SP, SIG = 4.5 / SP;
const tri = (x, y, z) => {
  if (x < 0 || y < 0 || z < 0 || x >= X - 1 || y >= Y - 1 || z >= Z - 1) return 0;
  const x0 = x | 0, y0 = y | 0, z0 = z | 0, fx = x - x0, fy = y - y0, fz = z - z0;
  const L = (a, b, t) => a + (b - a) * t;
  const f = img.f;
  return L(
    L(L(f[at(x0, y0, z0)], f[at(x0 + 1, y0, z0)], fx), L(f[at(x0, y0 + 1, z0)], f[at(x0 + 1, y0 + 1, z0)], fx), fy),
    L(L(f[at(x0, y0, z0 + 1)], f[at(x0 + 1, y0, z0 + 1)], fx), L(f[at(x0, y0 + 1, z0 + 1)], f[at(x0 + 1, y0 + 1, z0 + 1)], fx), fy),
    fz,
  );
};
const pano = new Float32Array(W * H);
const taps = [];
for (let t = -T; t <= T; t += 0.6) taps.push([t, Math.exp(-(t * t) / (2 * SIG * SIG))]);
const wsum = taps.reduce((s, q) => s + q[1], 0);
for (let y = 0; y < H; y++) {
  const z = zTop - y * STEP;
  for (let s = 0; s < W; s++) {
    const [px, py] = curve[s], [nx, ny] = normals[s];
    let acc = 0;
    for (const [t, w] of taps) acc += w * tri(px + nx * t, py + ny * t, z);
    pano[s + W * y] = acc / wsum;
  }
}

// 5) окно по перцентилям, лёгкая гамма, нерезкое маскирование
const sorted = Float32Array.from(pano).sort();
const lo = sorted[Math.floor(sorted.length * 0.04)], hi = sorted[Math.floor(sorted.length * 0.996)];
const g = new Float32Array(W * H);
for (let p = 0; p < g.length; p++) g[p] = Math.pow(Math.max(0, Math.min(1, (pano[p] - lo) / (hi - lo))), 0.92);
const blur = (src, rad) => {
  const k = [], s2 = 2 * rad * rad;
  for (let i = -Math.ceil(rad * 2.5); i <= Math.ceil(rad * 2.5); i++) k.push([i, Math.exp(-(i * i) / s2)]);
  const ks = k.reduce((a, q) => a + q[1], 0);
  const tmp = new Float32Array(W * H), o = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let a = 0; for (const [i, w] of k) a += w * src[Math.min(W - 1, Math.max(0, x + i)) + W * y]; tmp[x + W * y] = a / ks; }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let a = 0; for (const [i, w] of k) a += w * tmp[x + W * Math.min(H - 1, Math.max(0, y + i))]; o[x + W * y] = a / ks; }
  return o;
};
const b1 = blur(g, 2.6), b2 = blur(g, 18);
const outB = Buffer.alloc(W * H);
for (let p = 0; p < g.length; p++) {
  // мелкие детали резче, крупные перепады яркости чуть выровнены (как у цифровой панорамы)
  const v = g[p] + 0.7 * (g[p] - b1[p]) + 0.35 * (g[p] - b2[p]);
  outB[p] = Math.max(0, Math.min(255, Math.round(v * 255)));
}
fs.writeFileSync(out, Buffer.concat([Buffer.from(`P5\n${W} ${H}\n255\n`), outB]));
console.log('panorama', W, '×', H, 'px →', out, `(окклюзия на ${((zTop - kOcc) / STEP).toFixed(0)} px сверху)`);
