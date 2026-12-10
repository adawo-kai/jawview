// Превью снимка Integrity: проекции максимальной яркости спереди и сверху в PNG.
// Пиксели ярче порога (металл) — красным. Нужно, чтобы глазами выбрать демо-снимок.
//   node --max-old-space-size=6000 scripts/mip-preview.mjs <image.nii.gz> <out.png> [порог]
import fs from 'node:fs';
import zlib from 'node:zlib';

const [inp, out, thrArg] = process.argv.slice(2);
const thr = Number(thrArg ?? 0.97);
const b = zlib.gunzipSync(fs.readFileSync(inp));
const [X, Y, Z] = [b.readInt16LE(42), b.readInt16LE(44), b.readInt16LE(46)];
const off = Math.round(b.readFloatLE(108));
const f = new Float32Array(b.buffer.slice(b.byteOffset + off, b.byteOffset + off + X * Y * Z * 4));
// спереди: max по y (картинка X × Z), сверху: max по z (X × Y)
const front = new Float32Array(X * Z), top = new Float32Array(X * Y);
for (let k = 0; k < Z; k++) for (let j = 0; j < Y; j++) for (let i = 0; i < X; i++) {
  const v = f[i + X * (j + Y * k)];
  if (v > front[i + X * k]) front[i + X * k] = v;
  if (v > top[i + X * j]) top[i + X * j] = v;
}
const W = X * 2, H = Math.max(Y, Z);
const rgb = Buffer.alloc(W * H * 3);
const put = (x, y, v) => {
  const o = (y * W + x) * 3;
  if (v >= thr) { rgb[o] = 255; rgb[o + 1] = 60; rgb[o + 2] = 60; return; }
  const g = Math.max(0, Math.min(255, Math.round(((v - 0.2) / 0.8) * 255)));
  rgb[o] = rgb[o + 1] = rgb[o + 2] = g;
};
for (let k = 0; k < Z; k++) for (let i = 0; i < X; i++) put(i, Z - 1 - k, front[i + X * k]);
for (let j = 0; j < Y; j++) for (let i = 0; i < X; i++) put(X + i, j, top[i + X * j]);

// минимальный PNG
const crcT = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
const crc = (buf) => { let c = -1; for (const x of buf) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
const chunk = (type, data) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
};
const raw = Buffer.alloc((W * 3 + 1) * H);
for (let y = 0; y < H; y++) rgb.copy(raw, y * (W * 3 + 1) + 1, y * W * 3, (y + 1) * W * 3);
const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 2;
fs.writeFileSync(out, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
console.log(out, W, H);
