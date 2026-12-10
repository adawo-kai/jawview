// Загрузка снимка целиком, как в браузере: папка DICOM (4 вида), ZIP, NIfTI, понятные ошибки.
// Серии делает scripts/make-test-dicom.mjs (синтетика, без данных людей).
import { beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, deflateRawSync, gzipSync } from 'node:zlib';
import { LoadError, openAny } from '../src/viewer/loader';
import type { Volume } from '../src/viewer/volume';

const ROOT = join(__dirname, '..');
const MODES = ['explicit', 'implicit', 'rle', 'multiframe'] as const;
let tmp = '';

const filesOf = (dir: string) => readdirSync(dir).map((f) => new File([readFileSync(join(dir, f))], f));
const open = (files: File[]) => openAny(files, () => undefined);

/** Минимальный ZIP: часть файлов «stored», часть — deflate */
function makeZip(entries: { name: string; data: Uint8Array }[]): Uint8Array<ArrayBuffer> {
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
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(deflate ? 8 : 0, 10);
    ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(body.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(nm.length, 28);
    ch.writeUInt32LE(off, 42);
    local.push(lh, nm, body);
    central.push(ch, nm);
    off += 30 + nm.length + body.length;
  });
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Uint8Array.from(Buffer.concat([...local, cd, end]));
}

/** NIfTI-1: int16, оси RAS с заданным знаком по X (проверка перестановки в LPS) */
function makeNifti(dims: [number, number, number], fill: (i: number, j: number, k: number) => number, flipX = false, dt: 4 | 16 = 4): Uint8Array<ArrayBuffer> {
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

const at = (v: Volume, i: number, j: number, k: number) => v.data[(k * v.dims[1] + j) * v.dims[0] + i];

beforeAll(() => {
  tmp = mkdtempSync(join(tmpdir(), 'jawview-test-'));
  for (const m of MODES) execFileSync(process.execPath, [join(ROOT, 'scripts/make-test-dicom.mjs'), join(tmp, m), m]);
}, 120_000);

describe('DICOM-серии', () => {
  const vols: Partial<Record<(typeof MODES)[number], Volume>> = {};
  for (const m of MODES) {
    it(m, async () => {
      const v = await open(filesOf(join(tmp, m)));
      vols[m] = v;
      expect(v.dims).toEqual([160, 140, 90]);
      expect(v.spacing.map((s) => +s.toFixed(3))).toEqual([0.5, 0.5, 0.5]);
      expect(v.hu).toBe(true);
      expect(v.min).toBe(-1000);
      expect(v.max).toBe(3200);
      // мусор с диска клиники (viewer.exe, autorun.inf) пропущен, предупреждений о порядке срезов нет
      // (у многокадрового файла генератора нет позиций кадров — порядок по номеру кадра)
      expect(v.meta.warnings.filter((w) => w !== 'multi-series' && !(m === 'multiframe' && w === 'no-position'))).toEqual([]);
    }, 60_000);
  }
  it('все четыре вида дают один и тот же объём', () => {
    const ref = vols.explicit!;
    for (const m of MODES) expect(Buffer.from(vols[m]!.data.buffer).equals(Buffer.from(ref.data.buffer))).toBe(true);
  });
  it('анатомия на месте: воздух снаружи, мягкие ткани в центре, металл есть', () => {
    const v = vols.explicit!;
    expect(at(v, 0, 0, 0)).toBe(-1000);
    expect(at(v, 80, 70, 10)).toBe(40);
    let metal = 0;
    for (let i = 0; i < v.data.length; i++) if (v.data[i] === 3200) metal++;
    expect(metal).toBeGreaterThan(20);
  });
});

describe('ZIP', () => {
  it('архив с серией открывается так же, как папка', async () => {
    const dir = join(tmp, 'rle');
    const zip = makeZip(readdirSync(dir).map((f) => ({ name: `DISK/DICOM/${f}`, data: new Uint8Array(readFileSync(join(dir, f))) })));
    const v = await open([new File([zip], 'scan.zip', { type: 'application/zip' })]);
    const ref = await open(filesOf(dir));
    expect(v.dims).toEqual(ref.dims);
    expect(Buffer.from(v.data.buffer).equals(Buffer.from(ref.data.buffer))).toBe(true);
  }, 60_000);
});

describe('NIfTI', () => {
  const dims: [number, number, number] = [12, 10, 8];
  const fill = (i: number, j: number, k: number) => 500 + i * 100 + j * 10 + k;

  it('.nii: размеры, шаг, значения, перестановка RAS → LPS', async () => {
    const v = await open([new File([makeNifti(dims, fill)], 'scan.nii')]);
    expect(v.dims).toEqual(dims);
    expect(v.spacing.map((s) => +s.toFixed(3))).toEqual([0.4, 0.4, 0.5]);
    // RAS: +X вправо от пациента, в LPS ось X и Y разворачиваются
    expect(at(v, 0, 0, 0)).toBe(fill(11, 9, 0));
    expect(at(v, 11, 9, 7)).toBe(fill(0, 0, 7));
  });

  it('.nii.gz с отражённой осью X и разметкой зубов рядом', async () => {
    const img = gzipSync(makeNifti(dims, fill, true));
    const lab = gzipSync(makeNifti(dims, (i) => (i < 6 ? 11 : 21)));
    const v = await open([new File([img], 'case.nii.gz'), new File([lab], 'case_teeth_mask.nii.gz')]);
    expect(at(v, 0, 0, 0)).toBe(fill(0, 9, 0)); // X уже смотрит влево: разворачивается только Y
    expect(v.labels).toBeDefined();
    expect(v.labels![(0 * dims[1] + 0) * dims[0] + 0]).toBe(21); // метка следует за той же перестановкой
  });

  it('float 0..1 растягивается до 0..3000', async () => {
    const v = await open([new File([makeNifti([4, 4, 4], (i) => i / 3, false, 16)], 'norm.nii')]);
    expect(v.max).toBe(3000);
    expect(v.min).toBe(0);
  });
});

describe('понятные ошибки', () => {
  it('пустой выбор', async () => {
    await expect(open([])).rejects.toMatchObject({ code: 'empty' });
  });
  it('нет DICOM среди файлов', async () => {
    const junk = new File([new Uint8Array(4096).fill(7)], 'IM0001');
    await expect(open([junk])).rejects.toMatchObject({ code: 'no-dicom' });
  });
  /** jll-s16 с подменённым UID синтаксиса передачи (…4.70 → другой той же длины) */
  const relabel = (uid: string) => {
    const buf = Uint8Array.from(readFileSync(join(ROOT, 'testdata/codecs/jll-s16.dcm')));
    const at = Buffer.from(buf).toString('latin1').indexOf('1.2.840.10008.1.2.4.70');
    expect(at).toBeGreaterThan(0);
    buf.set(Buffer.from(uid, 'latin1'), at);
    return new File([buf], 'IM1');
  };
  it('неподдерживаемое сжатие — «файлы сжаты» с названием формата', async () => {
    const err = await open([relabel('1.2.840.10008.1.2.4.92')]).catch((e) => e);
    expect(err).toBeInstanceOf(LoadError);
    expect(err).toMatchObject({ code: 'compressed', detail: 'JPEG 2000 Part 2 Lossless' });
  });
  it('помечен «JPEG Baseline», а внутри JPEG без потерь — всё равно открывается', async () => {
    const good = await open([new File([readFileSync(join(ROOT, 'testdata/codecs/jll-s16.dcm'))], 'IM1')]);
    const bad = await open([relabel('1.2.840.10008.1.2.4.50')]);
    expect(Array.from(bad.data)).toEqual(Array.from(good.data));
  });
});
