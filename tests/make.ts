// Сборка тестовых файлов в памяти: ZIP и NIfTI (для loader- и fuzz-тестов)
import { crc32, deflateRawSync } from 'node:zlib';

/**
 * Минимальный ZIP: часть файлов «stored», часть — deflate. zip64 — как пишут архиваторы для
 * архивов больше 4 ГБ: размеры и смещения в каталоге — 0xFFFFFFFF, настоящие — в поле ZIP64
 * (0x0001) записи; конец каталога — тоже в записи ZIP64 с указателем на неё
 */
export function makeZip(entries: { name: string; data: Uint8Array }[], zip64 = false): Uint8Array<ArrayBuffer> {
  const local: Buffer[] = [], central: Buffer[] = [];
  let off = 0;
  entries.forEach(({ name, data }, i) => {
    const deflate = i % 2 === 0;
    const body = deflate ? deflateRawSync(data) : Buffer.from(data);
    const nm = Buffer.from(name);
    const crc = crc32(data);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(deflate ? 8 : 0, 8);
    lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(nm.length, 26);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(zip64 ? 45 : 20, 4); ch.writeUInt16LE(zip64 ? 45 : 20, 6); ch.writeUInt16LE(deflate ? 8 : 0, 10);
    ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(body.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(nm.length, 28);
    ch.writeUInt32LE(off, 42);
    let extra = Buffer.alloc(0);
    if (zip64) {
      // порядок в поле ZIP64: без сжатия, сжатый, смещение — только для полей, равных 0xFFFFFFFF
      extra = Buffer.alloc(4 + 24);
      extra.writeUInt16LE(0x0001, 0); extra.writeUInt16LE(24, 2);
      extra.writeBigUInt64LE(BigInt(data.length), 4); extra.writeBigUInt64LE(BigInt(body.length), 12); extra.writeBigUInt64LE(BigInt(off), 20);
      ch.writeUInt32LE(0xffffffff, 20); ch.writeUInt32LE(0xffffffff, 24); ch.writeUInt32LE(0xffffffff, 42);
      ch.writeUInt16LE(extra.length, 30);
    }
    local.push(lh, nm, body);
    central.push(ch, nm, extra);
    off += 30 + nm.length + body.length;
  });
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  if (!zip64) return Uint8Array.from(Buffer.concat([...local, cd, end]));
  const e64 = Buffer.alloc(56);
  e64.writeUInt32LE(0x06064b50, 0); e64.writeBigUInt64LE(44n, 4); e64.writeUInt16LE(45, 12); e64.writeUInt16LE(45, 14);
  e64.writeBigUInt64LE(BigInt(entries.length), 24); e64.writeBigUInt64LE(BigInt(entries.length), 32);
  e64.writeBigUInt64LE(BigInt(cd.length), 40); e64.writeBigUInt64LE(BigInt(off), 48);
  const loc = Buffer.alloc(20);
  loc.writeUInt32LE(0x07064b50, 0); loc.writeBigUInt64LE(BigInt(off + cd.length), 8); loc.writeUInt32LE(1, 16);
  end.writeUInt16LE(0xffff, 8); end.writeUInt16LE(0xffff, 10); end.writeUInt32LE(0xffffffff, 12); end.writeUInt32LE(0xffffffff, 16);
  return Uint8Array.from(Buffer.concat([...local, cd, e64, loc, end]));
}

/** NIfTI-1: int16, оси RAS с заданным знаком по X (проверка перестановки в LPS) */
export function makeNifti(dims: [number, number, number], fill: (i: number, j: number, k: number) => number, flipX = false, dt: 4 | 16 = 4): Uint8Array<ArrayBuffer> {
  const [nx, ny, nz] = dims;
  const bpv = dt === 4 ? 2 : 4;
  const buf = new ArrayBuffer(352 + nx * ny * nz * bpv);
  const dv = new DataView(buf);
  dv.setInt32(0, 348, true);
  [3, nx, ny, nz, 1, 1, 1, 1].forEach((v, i) => dv.setInt16(40 + i * 2, v, true));
  dv.setInt16(70, dt, true);
  dv.setInt16(72, bpv * 8, true);
  [1, 0.4, 0.4, 0.5].forEach((v, i) => dv.setFloat32(76 + i * 4, v, true));
  dv.setFloat32(108, 352, true);
  dv.setFloat32(112, 1, true);
  dv.setInt16(254, 1, true); // sform
  const srow = [[flipX ? -0.4 : 0.4, 0, 0, 0], [0, 0.4, 0, 0], [0, 0, 0.5, 0]];
  srow.forEach((r, ri) => r.forEach((v, c) => dv.setFloat32(280 + ri * 16 + c * 4, v, true)));
  new Uint8Array(buf, 344, 4).set([0x6e, 0x2b, 0x31, 0]); // "n+1"
  let p = 352;
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++, p += bpv) {
    if (dt === 4) dv.setInt16(p, fill(i, j, k), true); else dv.setFloat32(p, fill(i, j, k), true);
  }
  return new Uint8Array(buf);
}

/** Демо-снимок из public/samples (sample.js: base64 NIfTI снимка и разметки зубов) */
export async function loadSampleFile(file: string): Promise<import('../src/viewer/volume').Volume> {
  const { readFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { runInNewContext } = await import('node:vm');
  const { loadNifti } = await import('../src/viewer/nifti');
  const blob = (s: string) => new Blob([Buffer.from(s.replace(/\s+/g, ''), 'base64')]);
  const w: Record<string, { cbct: string; teeth: string; name: string }> = {};
  runInNewContext(readFileSync(join(__dirname, '..', 'public', 'samples', file), 'utf8'), { window: w });
  const d = Object.values(w)[0];
  return loadNifti(blob(d.cbct), d.name, blob(d.teeth));
}
