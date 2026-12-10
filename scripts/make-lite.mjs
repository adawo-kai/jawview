// Облегчённая копия демо-снимка для лендинга: тот же снимок, шаг крупнее.
// Берёт cbct.nii.gz и teeth.nii.gz, сделанные make-sample.mjs (uint8, LPS, sform diag(-s,-s,s)).
// Изображение усредняется по блоку (меньше шума — лучше сжимается), разметка — по большинству.
//
//   node scripts/make-lite.mjs <in-dir> <out-dir> [factor=1.5] [quant=2]
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const [inDir, outDir, fArg, qArg] = process.argv.slice(2);
if (!inDir || !outDir) {
  console.error('node scripts/make-lite.mjs <in-dir> <out-dir> [factor] [quant]');
  process.exit(1);
}
const F = Number(fArg ?? 1.5);
const Q = Number(qArg ?? 2);
// NO_METAL=1: металл (255 от mark-metal.mjs) приравнять к эмали — для лендинга, где золото и ореолы вокруг коронок только шумят
const CAP = process.env.NO_METAL ? 248 : 255;

function read(file) {
  const b = zlib.gunzipSync(fs.readFileSync(path.join(inDir, file)));
  const dims = [b.readInt16LE(42), b.readInt16LE(44), b.readInt16LE(46)];
  const sp = b.readFloatLE(80);
  const off = Math.round(b.readFloatLE(108));
  if (b.readInt16LE(70) !== 2) throw new Error(file + ': ожидался uint8');
  return { head: Buffer.from(b.subarray(0, 352)), dims, sp, data: b.subarray(off) };
}

const img = read('cbct.nii.gz');
const lab = read('teeth.nii.gz');
const [nx, ny, nz] = img.dims;
const ox = Math.round(nx / F), oy = Math.round(ny / F), oz = Math.round(nz / F);
const osp = img.sp * F;
const outImg = new Uint8Array(ox * oy * oz);
const outLab = new Uint8Array(ox * oy * oz);
const votes = new Map();
for (let k = 0; k < oz; k++) {
  const k0 = Math.floor(k * F), k1 = Math.min(nz, Math.max(k0 + 1, Math.floor((k + 1) * F)));
  for (let j = 0; j < oy; j++) {
    const j0 = Math.floor(j * F), j1 = Math.min(ny, Math.max(j0 + 1, Math.floor((j + 1) * F)));
    for (let i = 0; i < ox; i++) {
      const i0 = Math.floor(i * F), i1 = Math.min(nx, Math.max(i0 + 1, Math.floor((i + 1) * F)));
      let s = 0, c = 0;
      votes.clear();
      for (let kk = k0; kk < k1; kk++) for (let jj = j0; jj < j1; jj++) for (let ii = i0; ii < i1; ii++) {
        const p = ii + nx * (jj + ny * kk);
        s += Math.min(CAP, img.data[p]); c++;
        const l = lab.data[p];
        votes.set(l, (votes.get(l) ?? 0) + 1);
      }
      const o = i + ox * (j + oy * k);
      outImg[o] = Math.min(255, Math.round(s / c / Q) * Q);
      let best = 0, bn = -1;
      for (const [l, n] of votes) if (n > bn) { bn = n; best = l; }
      outLab[o] = best;
    }
  }
}

function write(file, src, data) {
  const h = Buffer.from(src.head);
  h.writeInt16LE(ox, 42); h.writeInt16LE(oy, 44); h.writeInt16LE(oz, 46);
  h.writeFloatLE(osp, 80); h.writeFloatLE(osp, 84); h.writeFloatLE(osp, 88);
  h.writeFloatLE(352, 108);
  // sform: масштаб по диагонали, знаки те же
  for (let r = 0; r < 3; r++) {
    const v = h.readFloatLE(280 + r * 16 + r * 4);
    h.writeFloatLE(Math.sign(v) * osp, 280 + r * 16 + r * 4);
  }
  const gz = zlib.gzipSync(Buffer.concat([h, Buffer.from(data.buffer, data.byteOffset, data.byteLength)]), { level: 9 });
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, file), gz);
  return gz.length;
}
const a = write('cbct.nii.gz', img, outImg);
const b = write('teeth.nii.gz', lab, outLab);
console.log(`${ox}×${oy}×${oz}, шаг ${osp.toFixed(3)} мм; cbct ${(a / 1e6).toFixed(2)} МБ, teeth ${(b / 1e6).toFixed(2)} МБ`);
