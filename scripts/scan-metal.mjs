// Ищет металл (пломбы, коронки, импланты) в снимках Integrity: сравнивает яркость зубов
// по маске с самыми яркими вокселями снимка.
//   node --max-old-space-size=6000 scripts/scan-metal.mjs <dir> 001 002 …
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const [dir, ...ids] = process.argv.slice(2);
function read(p) {
  const b = zlib.gunzipSync(fs.readFileSync(p));
  const dim = [b.readInt16LE(42), b.readInt16LE(44), b.readInt16LE(46)];
  const dt = b.readInt16LE(70);
  const off = Math.round(b.readFloatLE(108));
  const n = dim[0] * dim[1] * dim[2];
  const get = dt === 16 ? (i) => b.readFloatLE(off + i * 4) : dt === 2 ? (i) => b[off + i] : dt === 4 ? (i) => b.readInt16LE(off + i * 2) : null;
  if (!get) throw new Error('dt ' + dt);
  return { dim, n, get };
}
for (const id of ids) {
  const img = read(path.join(dir, `Integrity_L_${id}_Image.nii.gz`));
  const msk = read(path.join(dir, `Integrity_L_${id}_Mask.nii.gz`));
  const B = 1000;
  const hAll = new Float64Array(B), hT = new Float64Array(B);
  let nT = 0;
  for (let i = 0; i < img.n; i++) {
    const v = img.get(i);
    const b = Math.max(0, Math.min(B - 1, Math.floor(v * B)));
    hAll[b]++;
    if (msk.get(i)) { hT[b]++; nT++; }
  }
  const q = (h, n, p) => { let a = 0; for (let b = 0; b < B; b++) { a += h[b]; if (a >= n * p) return (b + 0.5) / B; } return 1; };
  const tP50 = q(hT, nT, 0.5), tP99 = q(hT, nT, 0.99);
  const thr = tP99 + (1 - tP99) * 0.4;
  let above = 0, aboveT = 0;
  for (let b = Math.floor(thr * B); b < B; b++) { above += hAll[b]; aboveT += hT[b]; }
  console.log(`${id}: зубы p50 ${tP50.toFixed(3)} p99 ${tP99.toFixed(3)} | порог ${thr.toFixed(3)}: всего ${above}, в зубах ${aboveT} | вокселей зубов ${nT}`);
}
