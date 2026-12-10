// Помечает металл в демо-снимке. В наборе STS-3D-Tooth яркость нормирована в [0, 1], поэтому
// и металл, и пересвеченная эмаль упираются в максимум. Отличаем по толщине: эмаль — тонкая
// оболочка, металл (коронки, мосты) — массивный. Ядро — пересвет, переживший 2 эрозии (≈0,7 мм);
// металл — всё, что связано с ядром по пересвету (до ~2 мм): пишем 255. Остальное ограничиваем 250.
//   node scripts/mark-metal.mjs <dir с cbct.nii.gz> [порог=250]
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const [dir, thrArg] = process.argv.slice(2);
const thr = Number(thrArg ?? 250);
const file = path.join(dir, 'cbct.nii.gz');
const b = zlib.gunzipSync(fs.readFileSync(file));
const [nx, ny, nz] = [b.readInt16LE(42), b.readInt16LE(44), b.readInt16LE(46)];
const off = Math.round(b.readFloatLE(108));
const d = b.subarray(off);
const N = nx * ny * nz, sx = 1, sy = nx, sz = nx * ny;
const inner = (x, y, z) => x > 0 && y > 0 && z > 0 && x < nx - 1 && y < ny - 1 && z < nz - 1;

let m = new Uint8Array(N);
for (let i = 0; i < N; i++) m[i] = d[i] >= thr ? 1 : 0;
const sat = m.slice();
const step = (src, erode) => {
  const o = new Uint8Array(N);
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    const p = x + nx * (y + ny * z);
    if (!inner(x, y, z)) { o[p] = erode ? 0 : src[p]; continue; }
    const nb = [src[p + sx], src[p - sx], src[p + sy], src[p - sy], src[p + sz], src[p - sz]];
    o[p] = erode ? (src[p] && nb.every(Boolean) ? 1 : 0) : (src[p] || nb.some(Boolean) ? 1 : 0);
  }
  return o;
};
m = step(step(m, true), true); // ядро: массивный металл
// разрастание по пересвету от ядра (не дальше ~2 мм): тонкая оболочка коронки тоже металл,
// а эмаль соседних зубов, не связанная с ядром, — нет
for (let k = 0; k < 6; k++) {
  const g = step(m, false);
  for (let i = 0; i < N; i++) m[i] = g[i] && sat[i] ? 1 : 0;
}
let metal = 0;
for (let i = 0; i < N; i++) {
  if (m[i] && sat[i]) { d[i] = 255; metal++; } else if (d[i] > thr) d[i] = thr;
}
fs.writeFileSync(file, zlib.gzipSync(b, { level: 9 }));
console.log(`${dir}: металл ${metal} вокселей (${((metal * 100) / N).toFixed(3)}%)`);
