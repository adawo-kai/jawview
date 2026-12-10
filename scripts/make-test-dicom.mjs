// Генератор тестовой DICOM-серии (синтетика, без данных людей).
// node scripts/make-test-dicom.mjs <папка> [explicit|implicit|rle|multiframe]
// Большой снимок: NX=640 NY=640 NZ=900 PS=0.2 node scripts/make-test-dicom.mjs D:/tmp/big
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const out = process.argv[2] ?? 'testdata/explicit';
const mode = process.argv[3] ?? 'explicit';
mkdirSync(out, { recursive: true });

// размеры можно переопределить: NX=640 NY=640 NZ=900 PS=0.2 — проверка больших снимков
const env = (k, d) => Number(process.env[k] ?? d);
const NX = env('NX', 160), NY = env('NY', 140), NZ = env('NZ', 90), PS = env('PS', 0.5), DZ = env('PS', 0.5);
const TS = { explicit: '1.2.840.10008.1.2.1', implicit: '1.2.840.10008.1.2', rle: '1.2.840.10008.1.2.5', multiframe: '1.2.840.10008.1.2.1' }[mode];
const study = '1.2.826.0.1.3680043.10.999.1';
const series = `${study}.${mode.length}`;

function hu(i, j, k) {
  const x = i * PS - 40, y = j * PS - 35, z = k * DZ - 22;
  let v = -1000;
  if ((x / 38) ** 2 + (y / 32) ** 2 < 1) v = 40; // «мягкие ткани»
  const r = Math.hypot(x, y + 8);
  if (r > 18 && r < 25 && y < 6 && Math.abs(z) < 12) v = 1200; // дуга «кости»
  for (let t = 0; t < 10; t++) {
    const a = -1.2 + (t * 2.4) / 9;
    const cx = Math.sin(a) * 21.5, cy = -8 - Math.cos(a) * 21.5;
    if (Math.hypot(x - cx, y + 8 - (cy + 8)) < 3 && z > 0 && z < 18) v = z > 10 ? 2600 : 1700; // «зубы»
  }
  if (Math.hypot(x - 10, y + 20) < 1.2 && z > 2 && z < 9) v = 3200; // «металл»
  return v;
}

const pad = (s, c = ' ') => (s.length % 2 ? s + c : s);
const enc = (s) => Buffer.from(s, 'utf8');
function el(g, e, vr, value, explicit) {
  const val = Buffer.isBuffer(value) ? value : enc(pad(String(value), vr === 'UI' ? '\0' : ' '));
  const long = ['OB', 'OW', 'SQ', 'UN', 'UT'].includes(vr);
  if (!explicit) {
    const h = Buffer.alloc(8);
    h.writeUInt16LE(g, 0); h.writeUInt16LE(e, 2); h.writeUInt32LE(val.length, 4);
    return Buffer.concat([h, val]);
  }
  const h = Buffer.alloc(long ? 12 : 8);
  h.writeUInt16LE(g, 0); h.writeUInt16LE(e, 2); h.write(vr, 4, 'ascii');
  if (long) h.writeUInt32LE(val.length, 8); else h.writeUInt16LE(val.length, 6);
  return Buffer.concat([h, val]);
}
const us = (n) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };

function rleEncodeSegment(bytes) {
  // простейший RLE (PackBits): только литералы по 128 байт
  const parts = [];
  for (let i = 0; i < bytes.length; i += 128) {
    const chunk = bytes.subarray(i, Math.min(bytes.length, i + 128));
    parts.push(Buffer.from([chunk.length - 1]), chunk);
  }
  let b = Buffer.concat(parts);
  if (b.length % 2) b = Buffer.concat([b, Buffer.from([0x80])]);
  return b;
}
function rleFrame(pixels) {
  const hi = Buffer.alloc(pixels.length / 2), lo = Buffer.alloc(pixels.length / 2);
  for (let i = 0; i < hi.length; i++) { lo[i] = pixels[i * 2]; hi[i] = pixels[i * 2 + 1]; }
  const s0 = rleEncodeSegment(hi), s1 = rleEncodeSegment(lo);
  const header = Buffer.alloc(64);
  header.writeUInt32LE(2, 0); header.writeUInt32LE(64, 4); header.writeUInt32LE(64 + s0.length, 8);
  return Buffer.concat([header, s0, s1]);
}
function item(buf) {
  const h = Buffer.alloc(8);
  h.writeUInt16LE(0xfffe, 0); h.writeUInt16LE(0xe000, 2); h.writeUInt32LE(buf.length, 4);
  return Buffer.concat([h, buf]);
}

function slicePixels(k) {
  const px = Buffer.alloc(NX * NY * 2);
  for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) px.writeInt16LE(hu(i, j, k) + 1024, (j * NX + i) * 2);
  return px;
}

function file(frames, k0, inst, sopUid) {
  const explicit = mode !== 'implicit';
  const metaEls = [
    el(0x0002, 0x0001, 'OB', Buffer.from([0, 1]), true),
    el(0x0002, 0x0002, 'UI', '1.2.840.10008.5.1.4.1.1.2', true),
    el(0x0002, 0x0003, 'UI', sopUid, true),
    el(0x0002, 0x0010, 'UI', TS, true),
  ];
  const metaBody = Buffer.concat(metaEls);
  const glen = Buffer.alloc(4); glen.writeUInt32LE(metaBody.length);
  const meta = Buffer.concat([el(0x0002, 0x0000, 'UL', glen, true), metaBody]);
  const z = (NZ - 1 - k0) * DZ; // позиции идут сверху вниз — проверка сортировки
  const ds = [
    el(0x0008, 0x0005, 'CS', 'ISO_IR 192', explicit),
    el(0x0008, 0x0018, 'UI', sopUid, explicit),
    el(0x0008, 0x0020, 'DA', '20261201', explicit),
    el(0x0008, 0x0060, 'CS', 'CT', explicit),
    el(0x0008, 0x0070, 'LO', 'TestVendor', explicit),
    el(0x0008, 0x1090, 'LO', 'CBCT-Synth', explicit),
    el(0x0010, 0x0010, 'PN', 'Асанов^Бакыт', explicit),
    el(0x0010, 0x0020, 'LO', 'TEST-001', explicit),
    el(0x0018, 0x0050, 'DS', String(DZ), explicit),
    el(0x0020, 0x000d, 'UI', study, explicit),
    el(0x0020, 0x000e, 'UI', series, explicit),
    el(0x0020, 0x0013, 'IS', String(inst), explicit),
    el(0x0020, 0x0032, 'DS', `0\\0\\${z.toFixed(2)}`, explicit),
    el(0x0020, 0x0037, 'DS', '1\\0\\0\\0\\1\\0', explicit),
    el(0x0028, 0x0002, 'US', us(1), explicit),
    el(0x0028, 0x0004, 'CS', 'MONOCHROME2', explicit),
    ...(frames > 1 ? [el(0x0028, 0x0008, 'IS', String(frames), explicit)] : []),
    el(0x0028, 0x0010, 'US', us(NY), explicit),
    el(0x0028, 0x0011, 'US', us(NX), explicit),
    el(0x0028, 0x0030, 'DS', `${PS}\\${PS}`, explicit),
    el(0x0028, 0x0100, 'US', us(16), explicit),
    el(0x0028, 0x0101, 'US', us(16), explicit),
    el(0x0028, 0x0103, 'US', us(0), explicit),
    el(0x0028, 0x1052, 'DS', '-1024', explicit),
    el(0x0028, 0x1053, 'DS', '1', explicit),
  ];
  let pixel;
  if (mode === 'rle') {
    const frag = rleFrame(slicePixels(k0));
    const h = Buffer.alloc(12);
    h.writeUInt16LE(0x7fe0, 0); h.writeUInt16LE(0x0010, 2); h.write('OB', 4, 'ascii'); h.writeUInt32LE(0xffffffff, 8);
    const delim = Buffer.alloc(8); delim.writeUInt16LE(0xfffe, 0); delim.writeUInt16LE(0xe0dd, 2);
    pixel = Buffer.concat([h, item(Buffer.alloc(0)), item(frag), delim]);
  } else {
    const px = Buffer.concat(Array.from({ length: frames }, (_, f) => slicePixels(frames > 1 ? NZ - 1 - f : k0)));
    pixel = el(0x7fe0, 0x0010, 'OW', px, explicit);
  }
  return Buffer.concat([Buffer.alloc(128), Buffer.from('DICM'), meta, ...ds, pixel]);
}

if (mode === 'multiframe') {
  writeFileSync(join(out, 'VOLUME'), file(NZ, 0, 1, `${series}.1`));
} else {
  // имена перемешаны, расширений нет — как на дисках клиник
  for (let k = 0; k < NZ; k++) {
    const name = `I${String((k * 37) % NZ).padStart(4, '0')}`;
    writeFileSync(join(out, name), file(1, k, k + 1, `${series}.${k + 1}`));
  }
  writeFileSync(join(out, 'viewer.exe'), Buffer.from('MZ fake program'));
  writeFileSync(join(out, 'autorun.inf'), '[autorun]\n');
}
console.log(`ok: ${mode} → ${out}`);
