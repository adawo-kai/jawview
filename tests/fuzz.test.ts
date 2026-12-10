// Битые файлы: снимки с диска клиники бывают недописаны, архивы — повреждены. Ни один такой файл
// не должен вешать вкладку, съедать память или ронять загрузку чужим исключением — только
// понятная ошибка (DicomError / LoadError / Error) за разумное время.
// Мутации детерминированные (свой генератор с зерном), поэтому падение воспроизводится.
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { DicomError, parseDicom } from '../src/viewer/dicom';
import { openAny } from '../src/viewer/loader';
import { makeNifti, makeZip } from './make';

const ROOT = join(__dirname, '..', 'testdata');
const PER_FILE = Number(process.env.FUZZ_N ?? 12);

function rng(seed: number) {
  return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
}

function filesIn(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...filesIn(p));
    else if (/\.dcm$/i.test(e.name) || !/\./.test(e.name)) out.push(p);
  }
  return out;
}

/** Испортить копию: биты, обрезка, «длины» из FF/00 в заголовке, мусор, сдвиг куска */
function mutate(src: Uint8Array, r: () => number): Uint8Array<ArrayBuffer> {
  let b = src.slice();
  const pos = () => Math.floor(r() * b.length);
  switch (Math.floor(r() * 6)) {
    case 0: { const n = 1 + Math.floor(r() * 30); for (let i = 0; i < n; i++) b[pos()] ^= 1 << Math.floor(r() * 8); break; }
    case 1: b = b.slice(0, pos()); break;
    case 2: case 3: { // заголовок: длины и VR — самое хрупкое место
      const p = Math.min(b.length - 4, 128 + Math.floor(r() * Math.min(900, b.length)));
      const v = [0xff, 0x00, 0xfe, Math.floor(r() * 256)][Math.floor(r() * 4)];
      for (let k = 0; k < 4 && p >= 0; k++) b[p + k] = v;
      break;
    }
    case 4: { const p = pos(); const n = Math.floor(r() * 64); for (let i = 0; i < n && p + i < b.length; i++) b[p + i] = Math.floor(r() * 256); break; }
    default: { // кусок файла вставлен не на своё место
      const p = pos(), q = pos(), n = Math.min(16, b.length - q);
      const c = new Uint8Array(b.length + n);
      c.set(b.subarray(0, p)); c.set(b.subarray(q, q + n), p); c.set(b.subarray(p), p + n);
      b = c;
    }
  }
  return b;
}

describe('битые DICOM: понятная ошибка, без зависаний', () => {
  const list = filesIn(ROOT);
  it('файлы для порчи нашлись', () => expect(list.length).toBeGreaterThan(20));
  for (const f of list) {
    it(f.slice(ROOT.length + 1).replace(/\\/g, '/'), async () => {
      const src = new Uint8Array(readFileSync(f));
      const r = rng(src.length * 31 + f.length);
      for (let i = 0; i < PER_FILE; i++) {
        const m = mutate(src, r);
        const t = performance.now();
        try {
          const d = await parseDicom(m);
          const out = new Int16Array(Math.min(d.rows * d.cols, 1 << 24));
          if (d.rows * d.cols <= out.length) for (let k = 0; k < Math.min(d.frames, 3); k++) d.frame(k, out, 0);
        } catch (e) {
          if (!(e instanceof DicomError)) throw new Error(`#${i}: ${String(e)}`);
        }
        expect(performance.now() - t, `#${i}`).toBeLessThan(3000);
      }
    }, 60_000);
  }
});

describe('битые ZIP и NIfTI', () => {
  const dicoms = filesIn(join(ROOT, 'rle')).slice(0, 3).map((p) => ({ name: `DISK/${p.split(/[\\/]/).pop()}`, data: new Uint8Array(readFileSync(p)) }));
  const zip = makeZip(dicoms);
  const nii = makeNifti([12, 10, 8], (i, j, k) => i * 10 + j + k * 3);
  const niigz = new Uint8Array(gzipSync(nii));
  const cases: [string, Uint8Array, string][] = [['ZIP', zip, 'scan.zip'], ['NIfTI', nii, 'scan.nii'], ['NIfTI.gz', niigz, 'scan.nii.gz']];
  for (const [kind, src, name] of cases) {
    it(kind, async () => {
      const r = rng(src.length);
      for (let i = 0; i < PER_FILE * 3; i++) {
        const m = mutate(src, r);
        const t = performance.now();
        try {
          await openAny([new File([m], name)], () => undefined);
        } catch (e) {
          if (!(e instanceof Error)) throw new Error(`#${i}: не Error: ${String(e)}`);
          if (/is not a function|Cannot read properties|Maximum call stack/.test(e.message)) throw new Error(`#${i}: ${e.message}`);
        }
        expect(performance.now() - t, `#${i}`).toBeLessThan(3000);
      }
    }, 60_000);
  }
  it('«zip-бомба»: запись больше заявленного размера пропускается', async () => {
    const big = new Uint8Array(2_000_000); // нули сжимаются в пару килобайт
    const z = makeZip([{ name: 'a.dcm', data: big }]);
    // в каталоге заявим 1000 байт вместо 2 000 000 (смещение поля «размер без сжатия»)
    const cd = Buffer.from(z).lastIndexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    new DataView(z.buffer).setUint32(cd + 24, 1000, true);
    const { unzip } = await import('../src/viewer/unzip');
    expect(await unzip(new File([z], 'x.zip'))).toHaveLength(0);
  });
  it('ZIP64 (архивы больше 4 ГБ): размеры и смещения из поля ZIP64 и записи конца каталога', async () => {
    const files = ['a', 'b', 'c'].map((n, i) => ({ name: 'scan/' + n + '.dcm', data: new Uint8Array(300 + i).map((_, k) => (k * (i + 3)) & 255) }));
    const { unzip } = await import('../src/viewer/unzip');
    const out = await unzip(new File([makeZip(files, true)], 'x.zip'));
    expect(out.map((f) => f.name)).toEqual(['a.dcm', 'b.dcm', 'c.dcm']);
    for (let i = 0; i < 3; i++) expect(new Uint8Array(await out[i].arrayBuffer())).toEqual(files[i].data);
  });
  it('найдено фаззингом: длина имени записи выходит за каталог — читаем записи до неё, без RangeError', async () => {
    const z = makeZip(['a', 'b', 'c'].map((n) => ({ name: n + '.dcm', data: new Uint8Array(100).fill(7) })));
    const buf = Buffer.from(z);
    const last = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    new DataView(z.buffer).setUint16(last + 28, 0xffff, true);
    const { unzip } = await import('../src/viewer/unzip');
    const out = await unzip(new File([z], 'x.zip'));
    expect(out.map((f) => f.name)).toEqual(['a.dcm', 'b.dcm']);
  });
  it('метка ZIP64 (0xFFFFFFFF) без поля ZIP64 — пропускается только эта запись', async () => {
    const z = makeZip(['a', 'b', 'c'].map((n) => ({ name: n + '.dcm', data: new Uint8Array(100).fill(7) })));
    // у первых двух записей «размер без сжатия» — метка ZIP64: раньше каждая «весила» 4 ГБ,
    // и на второй отвергался весь архив
    const buf = Buffer.from(z);
    let cd = buf.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    for (let q = 0; q < 2; q++) {
      new DataView(z.buffer).setUint32(cd + 24, 0xffffffff, true);
      cd = buf.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]), cd + 4);
    }
    const { unzip } = await import('../src/viewer/unzip');
    const out = await unzip(new File([z], 'x.zip'));
    expect(out.map((f) => f.name)).toEqual(['c.dcm']);
  });
});

describe('найденные фаззингом', () => {
  const src = () => new Uint8Array(readFileSync(join(ROOT, 'codecs', 'j2k-u12.dcm')));
  it('VR синтаксиса передачи испорчен в «OB» — длиной становится текст UID (~775 МБ): без зависания', async () => {
    const b = src();
    // (0002,0010) UI → OB: длину читаем из 4 байт «1.2.» = 0x2E322E31
    const at = Buffer.from(b).indexOf(Buffer.from([0x02, 0x00, 0x10, 0x00, 0x55, 0x49]));
    expect(at).toBeGreaterThan(0);
    b.set([0x4f, 0x42], at + 4);
    const t = performance.now();
    await parseDicom(b).catch((e) => expect(e).toBeInstanceOf(DicomError));
    expect(performance.now() - t).toBeLessThan(500);
  });
  it('файл оборван посреди длинного элемента группы 0002', async () => {
    const b = src();
    const at = Buffer.from(b).indexOf(Buffer.from([0x02, 0x00, 0x01, 0x00, 0x4f, 0x42]));
    await parseDicom(b.slice(0, at + 10)).catch((e) => expect(e).toBeInstanceOf(DicomError));
  });
});

describe('JPEG-LS: найденный фаззингом вечный цикл', () => {
  // испорченный поток раздувал накопитель контекста до 1,8 млрд — сдвиг nt <<= 1 переполнялся,
  // и подбор параметра k не заканчивался никогда (вкладка висла)
  const file = join(ROOT, 'codecs', 'fuzz', 'jls-hang-1.dcm');
  const stream = () => {
    const b = new Uint8Array(readFileSync(file));
    const s = Buffer.from(b).toString('latin1');
    return b.slice(s.indexOf('\xff\xd8'));
  };
  it('декодер сам по себе: ошибка, а не зависание', async () => {
    const { decodeJpegLs } = await import('../src/viewer/codecs/jpegls');
    const t = performance.now();
    expect(() => decodeJpegLs(stream())).toThrow(/corrupt/);
    expect(performance.now() - t).toBeLessThan(1000);
  });
  it('через разбор DICOM: понятная ошибка', async () => {
    const d = await parseDicom(new Uint8Array(readFileSync(file)));
    expect(() => d.frame(0, new Int16Array(d.rows * d.cols), 0)).toThrow(DicomError);
  });
});

describe('Испорченный заголовок кадра: понятная ошибка, а не RangeError', () => {
  // найдено фаззингом: BitsAllocated испорчен (0 или 65296 бит — такой выборки нет) и
  // фрагмент RLE короче своего 64-байтного заголовка
  for (const name of ['bits-mismatch-1.dcm', 'bits-mismatch-2.dcm', 'rle-short-header-1.dcm']) {
    it(name, async () => {
      const d = await parseDicom(new Uint8Array(readFileSync(join(ROOT, 'codecs', 'fuzz', name))));
      expect(() => d.frame(0, new Int16Array(d.rows * d.cols), 0)).toThrow(DicomError);
    });
  }
});
