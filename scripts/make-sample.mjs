// Готовит демо-снимок из открытого набора STS-3D-Tooth (CC BY 4.0):
//   Wang et al., "A multi-modal dental dataset for semi-supervised deep learning
//   image segmentation", Scientific Data 12, 117 (2025), doi:10.1038/s41597-024-04306-9
//   https://huggingface.co/datasets/MedOtter/STS-3D-Tooth  (подмножество Integrity, снимок + маска зубов)
//
// Что меняем: обрезаем вокруг зубов, переводим в 8 бит, делим маску зубов на отдельные
// зубы и нумеруем их по FDI автоматически. Шаг вокселя в наборе не сохранён — задаём оценку.
//
// node scripts/make-sample.mjs <image.nii.gz> <mask.nii.gz> <out-dir> [spacing-mm]
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const [imgPath, maskPath, outDir, spArg] = process.argv.slice(2);
if (!imgPath || !maskPath || !outDir) {
  console.error('usage: node scripts/make-sample.mjs <image.nii.gz> <mask.nii.gz> <out-dir> [spacing-mm]');
  process.exit(1);
}
const SP = Number(spArg ?? 0.25);
const F = 1.4; // уменьшение при записи: шаг станет SP*F

function readNifti(p) {
  const b = zlib.gunzipSync(fs.readFileSync(p));
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (dv.getInt32(0, true) !== 348) throw new Error('only little-endian NIfTI-1');
  const dim = [1, 2, 3].map((i) => dv.getInt16(40 + i * 2, true));
  const dt = dv.getInt16(70, true);
  const off = Math.round(dv.getFloat32(108, true));
  const bpv = { 2: 1, 4: 2, 8: 4, 16: 4, 64: 8 }[dt];
  const g = { 2: (o) => b[o], 4: (o) => dv.getInt16(o, true), 8: (o) => dv.getInt32(o, true), 16: (o) => dv.getFloat32(o, true), 64: (o) => dv.getFloat64(o, true) }[dt];
  if (!g) throw new Error('datatype ' + dt);
  return { dim, get: (i) => g(off + i * bpv) };
}

console.log('reading…');
const img = readNifti(imgPath);
const msk = readNifti(maskPath);
const [X, Y, Z] = img.dim;
const SRC = (i, j, k) => i + X * (j + Y * k);

// 1) маска: только метка 1, убираем мелкий мусор (компоненты < 2000 вокселей)
const full = new Uint8Array(X * Y * Z);
for (let p = 0; p < full.length; p++) full[p] = msk.get(p) === 1 ? 1 : 0;

function components(src, dims, minSize, conn26 = true) {
  const [nx, ny, nz] = dims;
  const N = nx * ny * nz;
  const lab = new Int32Array(N);
  const stack = new Int32Array(N);
  const sizes = [0];
  let L = 0;
  for (let p = 0; p < N; p++) {
    if (!src[p] || lab[p]) continue;
    L++;
    let top = 0, size = 0;
    stack[top++] = p; lab[p] = L;
    while (top) {
      const q = stack[--top];
      size++;
      const i = q % nx, j = ((q / nx) | 0) % ny, k = (q / (nx * ny)) | 0;
      for (let c = -1; c <= 1; c++) for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
        if (!conn26 && Math.abs(a) + Math.abs(b) + Math.abs(c) !== 1) continue;
        const ii = i + a, jj = j + b, kk = k + c;
        if (ii < 0 || jj < 0 || kk < 0 || ii >= nx || jj >= ny || kk >= nz) continue;
        const r = ii + nx * (jj + ny * kk);
        if (src[r] && !lab[r]) { lab[r] = L; stack[top++] = r; }
      }
    }
    sizes.push(size);
  }
  const remap = new Int32Array(L + 1);
  let n = 0;
  for (let l = 1; l <= L; l++) if (sizes[l] >= minSize) remap[l] = ++n;
  const keptSizes = [];
  for (let l = 1; l <= L; l++) if (remap[l]) keptSizes[remap[l]] = sizes[l];
  for (let p = 0; p < N; p++) lab[p] = remap[lab[p]];
  return { lab, count: n, sizes: keptSizes };
}
{
  const c = components(full, [X, Y, Z], 2000);
  const total = c.sizes.reduce((a, b) => a + (b || 0), 0);
  const big = c.sizes.map((sz) => (sz || 0) >= total * 0.02);
  for (let p = 0; p < full.length; p++) full[p] = c.lab[p] && big[c.lab[p]] ? 1 : 0;
  console.log('mask parts:', c.count, 'kept', big.filter(Boolean).length);
}

// 2) рамка вокруг зубов с запасом ~10 мм
let b0 = [X, Y, Z], b1 = [0, 0, 0];
for (let k = 0; k < Z; k++) for (let j = 0; j < Y; j++) for (let i = 0; i < X; i++) if (full[SRC(i, j, k)]) {
  b0 = [Math.min(b0[0], i), Math.min(b0[1], j), Math.min(b0[2], k)];
  b1 = [Math.max(b1[0], i), Math.max(b1[1], j), Math.max(b1[2], k)];
}
const M = Math.round(10 / SP);
const lo = b0.map((v) => Math.max(0, v - M));
const hi = b1.map((v, a) => Math.min(img.dim[a] - 1, v + M));
const [nx, ny, nz] = [0, 1, 2].map((a) => hi[a] - lo[a] + 1);
const N = nx * ny * nz;
const id = (i, j, k) => i + nx * (j + ny * k);
console.log('crop', lo, hi, '→', nx, ny, nz, `(${(nx * SP).toFixed(0)}×${(ny * SP).toFixed(0)}×${(nz * SP).toFixed(0)} мм)`);

const tooth = new Uint8Array(N);
const vol8 = new Uint8Array(N);
let vmin = Infinity, vmax = -Infinity;
for (let k = 0; k < nz; k += 3) for (let j = 0; j < ny; j += 3) for (let i = 0; i < nx; i += 3) {
  const v = img.get(SRC(i + lo[0], j + lo[1], k + lo[2]));
  if (v < vmin) vmin = v; if (v > vmax) vmax = v;
}
for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
  const s = SRC(i + lo[0], j + lo[1], k + lo[2]);
  tooth[id(i, j, k)] = full[s];
  vol8[id(i, j, k)] = Math.max(0, Math.min(255, Math.round(((img.get(s) - vmin) / (vmax - vmin)) * 255)));
}

// 3) отдельные зубы: эрозия → компоненты → обратный рост
const N6 = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
function erode(src) {
  const out = new Uint8Array(N);
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const p = id(i, j, k);
    if (!src[p]) continue;
    let ok = 1;
    for (const [a, b, c] of N6) if (!src[id(i + a, j + b, k + c)]) { ok = 0; break; }
    out[p] = ok;
  }
  return out;
}
let best = null;
let cur = tooth;
const EMAX = Number(process.env.EROSION_MAX ?? 12);
for (let e = 1; e <= EMAX; e++) {
  cur = erode(cur);
  const c = components(cur, [nx, ny, nz], 300);
  console.log(`erosion ${e}: ${c.count} parts`);
  if (c.count <= 34 && (!best || c.count > best.count)) best = { ...c, e };
}
console.log(`using erosion ${best.e}: ${best.count} teeth`);
const lab = best.lab;
{
  // компоненты больше 1.7 медианы — пробуем разделить дальнейшей эрозией только внутри них
  const sz = best.sizes.slice(1).filter(Boolean).sort((a, b) => a - b);
  const med = sz[sz.length >> 1];
  let next = best.count;
  for (let l = 1; l <= best.count; l++) {
    if ((best.sizes[l] || 0) < med * 1.7) continue;
    let part = new Uint8Array(N);
    for (let p = 0; p < N; p++) if (lab[p] === l) part[p] = 1;
    for (let e = 1; e <= 8; e++) {
      part = erode(part);
      const c = components(part, [nx, ny, nz], 150);
      if (c.count >= 2) {
        for (let p = 0; p < N; p++) if (lab[p] === l) lab[p] = 0;
        for (let p = 0; p < N; p++) if (c.lab[p]) lab[p] = c.lab[p] === 1 ? l : next + c.lab[p] - 1;
        console.log(`split part ${l} (${best.sizes[l]}) into ${c.count} after +${e}`);
        next += c.count - 1;
        break;
      }
    }
  }
  best.count = next;
}
{
  let front = [];
  for (let p = 0; p < N; p++) if (lab[p]) front.push(p);
  while (front.length) {
    const next = [];
    for (const q of front) {
      const i = q % nx, j = ((q / nx) | 0) % ny, k = (q / (nx * ny)) | 0;
      for (const [a, b, c] of N6) {
        const ii = i + a, jj = j + b, kk = k + c;
        if (ii < 0 || jj < 0 || kk < 0 || ii >= nx || jj >= ny || kk >= nz) continue;
        const r = id(ii, jj, kk);
        if (tooth[r] && !lab[r]) { lab[r] = lab[q]; next.push(r); }
      }
    }
    front = next;
  }
}

// 4) нумерация FDI
const T = best.count;
const acc = Array.from({ length: T + 1 }, () => ({ n: 0, i: 0, j: 0, k: 0, b0: [1e9, 1e9, 1e9], b1: [-1, -1, -1] }));
for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
  const l = lab[id(i, j, k)];
  if (!l) continue;
  const a = acc[l];
  a.n++; a.i += i; a.j += j; a.k += k;
  a.b0 = [Math.min(a.b0[0], i), Math.min(a.b0[1], j), Math.min(a.b0[2], k)];
  a.b1 = [Math.max(a.b1[0], i), Math.max(a.b1[1], j), Math.max(a.b1[2], k)];
}
const teeth = acc.slice(1).map((a, t) => ({ l: t + 1, n: a.n, i: a.i / a.n, j: a.j / a.n, k: a.k / a.n, size: a.b1.map((v, q) => ((v - a.b0[q] + 1) * SP).toFixed(1)) }));

// передняя часть дуги: где маска пересекает середину по x
const midI = teeth.reduce((s, t) => s + t.i * t.n, 0) / teeth.reduce((s, t) => s + t.n, 0);
const near = teeth.filter((t) => Math.abs(t.i - midI) < 12 / SP);
const frontJ = near.length ? near.reduce((s, t) => s + t.j, 0) / near.length : 0;
const meanJ = teeth.reduce((s, t) => s + t.j, 0) / teeth.length;
const anteriorLowJ = frontJ < meanJ; // перед — при малых j → ось j уже «назад» (LPS)
console.log('front at', anteriorLowJ ? 'low j' : 'high j');

let c1 = Math.min(...teeth.map((t) => t.k)), c2 = Math.max(...teeth.map((t) => t.k));
for (let it = 0; it < 30; it++) {
  const A = teeth.filter((t) => Math.abs(t.k - c1) <= Math.abs(t.k - c2));
  const B = teeth.filter((t) => Math.abs(t.k - c1) > Math.abs(t.k - c2));
  if (A.length) c1 = A.reduce((s, t) => s + t.k, 0) / A.length;
  if (B.length) c2 = B.reduce((s, t) => s + t.k, 0) / B.length;
}
// точка позади дуги — для сортировки по углу от середины к молярам
const backJ = anteriorLowJ ? Math.max(...teeth.map((t) => t.j)) + 15 / SP : Math.min(...teeth.map((t) => t.j)) - 15 / SP;
for (const upper of [true, false]) {
  const jaw = teeth.filter((t) => (Math.abs(t.k - c2) < Math.abs(t.k - c1)) === upper); // k вверх = superior
  for (const t of jaw) {
    // в LPS +x — левая сторона пациента
    t.left = t.i > midI;
    t.ang = Math.abs(Math.atan2(t.i - midI, Math.abs(t.j - backJ)));
    t.upper = upper;
  }
  // шаг между соседними зубами (мм) — чтобы заметить пропуск (нет зуба, промежуточная часть моста)
  const dist = (a, b) => Math.hypot(a.i - b.i, a.j - b.j) * SP;
  const steps = [];
  const sides = [false, true].map((left) => jaw.filter((t) => t.left === left).sort((a, b) => a.ang - b.ang));
  for (const q of sides) for (let r = 1; r < q.length; r++) steps.push(dist(q[r - 1], q[r]));
  steps.sort((a, b) => a - b);
  const med = steps.length ? steps[Math.floor(steps.length / 2)] : 7;
  sides.forEach((q, si) => {
    const left = si === 1;
    const quadrant = upper ? (left ? 2 : 1) : left ? 3 : 4;
    // первый зуб: до средней линии обычно полшага; заметно дальше — центральный резец отсутствует
    let n = 1;
    if (q.length) {
      const d0 = Math.abs(q[0].i - midI) * SP;
      if (d0 > med * 1.25) n += Math.round((d0 - med * 0.5) / med);
    }
    q.forEach((t, r) => {
      if (r > 0) {
        const d = dist(q[r - 1], t);
        n += d > med * 1.6 ? Math.round(d / med) : 1;
      }
      t.fdi = quadrant * 10 + Math.min(8, n);
    });
    if (q.length) console.log(`квадрант ${quadrant}: шаг ~${med.toFixed(1)} мм, номера ${q.map((t) => t.fdi % 10).join(' ')}`);
  });
}
for (const t of [...teeth].sort((a, b) => a.fdi - b.fdi)) console.log(t.fdi, t.n, 'size mm', t.size.join('×'));
const fdiOf = new Uint8Array(T + 1);
for (const t of teeth) fdiOf[t.l] = t.fdi;

// 5) запись в порядке LPS (i → лево пациента, j → назад, k → вверх); sform для RAS = diag(-s, -s, s)
const ox = Math.round(nx / F), oy = Math.round(ny / F), oz = Math.round(nz / F);
const OSP = SP * F;
function resample(data, nearest) {
  const o = new Uint8Array(ox * oy * oz);
  for (let k = 0; k < oz; k++) for (let j = 0; j < oy; j++) for (let i = 0; i < ox; i++) {
    const x = (i + 0.5) * F - 0.5, y = (j + 0.5) * F - 0.5, z = (k + 0.5) * F - 0.5;
    let v;
    if (nearest) v = data[id(Math.min(nx - 1, Math.round(x)), Math.min(ny - 1, Math.round(y)), Math.min(nz - 1, Math.round(z)))];
    else {
      const x0 = Math.max(0, Math.floor(x)), y0 = Math.max(0, Math.floor(y)), z0 = Math.max(0, Math.floor(z));
      const x1 = Math.min(nx - 1, x0 + 1), y1 = Math.min(ny - 1, y0 + 1), z1 = Math.min(nz - 1, z0 + 1);
      const fx = Math.max(0, x - x0), fy = Math.max(0, y - y0), fz = Math.max(0, z - z0);
      const L = (a, b, t) => a + (b - a) * t;
      v = L(L(L(data[id(x0, y0, z0)], data[id(x1, y0, z0)], fx), L(data[id(x0, y1, z0)], data[id(x1, y1, z0)], fx), fy),
        L(L(data[id(x0, y0, z1)], data[id(x1, y0, z1)], fx), L(data[id(x0, y1, z1)], data[id(x1, y1, z1)], fx), fy), fz);
      v = Math.round(v);
    }
    o[i + ox * (j + oy * k)] = v;
  }
  return o;
}
function writeNifti(file, data0, nearest) {
  const data = resample(data0, nearest);
  const [nx, ny, nz] = [ox, oy, oz], SP = OSP, N = ox * oy * oz;
  const id = (i, j, k) => i + nx * (j + ny * k);
  const h = Buffer.alloc(352);
  h.writeInt32LE(348, 0);
  h.writeInt16LE(3, 40); h.writeInt16LE(nx, 42); h.writeInt16LE(ny, 44); h.writeInt16LE(nz, 46);
  h.writeInt16LE(1, 48); h.writeInt16LE(1, 50); h.writeInt16LE(1, 52); h.writeInt16LE(1, 54);
  h.writeInt16LE(2, 70); h.writeInt16LE(8, 72); // uint8
  h.writeFloatLE(1, 76); h.writeFloatLE(SP, 80); h.writeFloatLE(SP, 84); h.writeFloatLE(SP, 88);
  h.writeFloatLE(352, 108); h.writeFloatLE(1, 112); h.writeFloatLE(0, 116);
  h.writeInt16LE(0, 252); h.writeInt16LE(1, 254);
  const srow = [[-SP, 0, 0, 0], [0, -SP, 0, 0], [0, 0, SP, 0]];
  srow.forEach((row, r) => row.forEach((v, c) => h.writeFloatLE(v, 280 + r * 16 + c * 4)));
  h.write('n+1\0', 344, 'latin1');
  const out = anteriorLowJ ? data : (() => {
    const o = new Uint8Array(N);
    for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) o[id(i, ny - 1 - j, k)] = data[id(i, j, k)];
    return o;
  })();
  const gz = zlib.gzipSync(Buffer.concat([h, Buffer.from(out.buffer, out.byteOffset, out.byteLength)]), { level: 9 });
  fs.writeFileSync(file, gz);
  console.log(path.basename(file), (gz.length / 1e6).toFixed(2), 'MB');
}
const ids = new Uint8Array(N);
for (let p = 0; p < N; p++) ids[p] = fdiOf[lab[p]];
fs.mkdirSync(outDir, { recursive: true });
writeNifti(path.join(outDir, 'cbct.nii.gz'), vol8, false);
writeNifti(path.join(outDir, 'teeth.nii.gz'), ids, true);
fs.writeFileSync(path.join(outDir, 'teeth.json'), JSON.stringify({
  spacingEstimated: OSP,
  source: `STS-3D-Tooth (${process.env.SAMPLE_ID ?? 'Integrity_L_001'}), CC BY 4.0, Wang et al., Scientific Data 12, 117 (2025)`,
  teeth: teeth.map((t) => ({ fdi: t.fdi, voxels: t.n })).sort((a, b) => a.fdi - b.fdi),
}, null, 1));
