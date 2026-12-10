// Проверка: отличается ли металл от пересвеченной эмали по толщине.
// Берём воксели ≥ порога, эродируем k раз, считаем, сколько осталось и в каких зубах.
//   node scripts/metal-test.mjs <out-dir> [порог=250]
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const [dir, thrArg] = process.argv.slice(2);
const thr = Number(thrArg ?? 250);
const rd = (f) => { const b = zlib.gunzipSync(fs.readFileSync(path.join(dir, f))); return { dims: [b.readInt16LE(42), b.readInt16LE(44), b.readInt16LE(46)], d: b.subarray(Math.round(b.readFloatLE(108))) }; };
const img = rd('cbct.nii.gz'), lab = rd('teeth.nii.gz');
const [nx, ny, nz] = img.dims;
let m = new Uint8Array(nx * ny * nz);
for (let i = 0; i < m.length; i++) m[i] = img.d[i] >= thr ? 1 : 0;
const count = (a) => { const per = {}; let n = 0; for (let i = 0; i < a.length; i++) if (a[i]) { n++; const l = lab.d[i]; per[l] = (per[l] ?? 0) + 1; } return { n, per }; };
const fmt = (per) => Object.entries(per).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([l, c]) => `${l}:${c}`).join(' ');
let c = count(m);
console.log('k=0', c.n, fmt(c.per));
for (let k = 1; k <= 3; k++) {
  const o = new Uint8Array(m.length);
  for (let z = 1; z < nz - 1; z++) for (let y = 1; y < ny - 1; y++) for (let x = 1; x < nx - 1; x++) {
    const p = x + nx * (y + ny * z);
    if (m[p] && m[p + 1] && m[p - 1] && m[p + nx] && m[p - nx] && m[p + nx * ny] && m[p - nx * ny]) o[p] = 1;
  }
  m = o;
  c = count(m);
  console.log(`k=${k}`, c.n, fmt(c.per));
}
