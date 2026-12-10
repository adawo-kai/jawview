// Декодеры сжатого DICOM: сравнение со значениями-эталоном.
// testdata/codecs — свои синтетические кадры (scripts/make-codec-fixtures.py), всегда в репозитории.
// JAWVIEW_CODEC_REF — внешний эталон (тестовые файлы pydicom), необязателен.
import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseDicom } from '../src/viewer/dicom';
import { decodeJpegLs } from '../src/viewer/codecs/jpegls';

const FIX = join(__dirname, '..', 'testdata', 'codecs');

interface Fixture { file: string; transferSyntax: string; rows: number; cols: number; frames: number; exact: boolean; values: number[]; maxError: number; tolerance?: number; ideal?: number[] }

async function decodeAll(path: string) {
  const dcm = await parseDicom(new Uint8Array(readFileSync(path)));
  const n = dcm.rows * dcm.cols;
  const out = new Int16Array(n * dcm.frames);
  for (let f = 0; f < dcm.frames; f++) dcm.frame(f, out, f * n);
  return { dcm, out };
}

describe('свои фикстуры', () => {
  const cases = readdirSync(FIX).filter((f) => f.endsWith('.json'));
  it('фикстуры на месте', () => expect(cases.length).toBeGreaterThanOrEqual(16));
  for (const c of cases) {
    const fx = JSON.parse(readFileSync(join(FIX, c), 'utf8')) as Fixture;
    it(`${fx.file} (${fx.transferSyntax})`, async () => {
      const { dcm, out } = await decodeAll(join(FIX, fx.file));
      expect(dcm.supported).toBe(true);
      expect([dcm.rows, dcm.cols, dcm.frames]).toEqual([fx.rows, fx.cols, fx.frames]);
      // и без потерь, и с потерями — точное совпадение: для сжатия с потерями эталон — то, что
      // раскодировали OpenJPEG/CharLS (через pydicom), а не исходник
      if (fx.tolerance) {
        // JPEG с потерями: обратное DCT у декодеров может разойтись на единицу (T.81 это допускает)
        let worst = 0;
        for (let i = 0; i < fx.values.length; i++) worst = Math.max(worst, Math.abs(out[i] - fx.values[i]));
        expect(worst).toBeLessThanOrEqual(fx.tolerance);
        expect(out.length).toBe(fx.values.length);
        // а с точным (float) обратным DCT тех же коэффициентов — совпадение до единицы отсчёта
        if (fx.ideal) expect(Array.from(out)).toEqual(fx.ideal);
      } else expect(Array.from(out)).toEqual(fx.values);
      if (!fx.exact) expect(fx.maxError).toBeGreaterThan(0); // фикстура и правда с потерями
    });
  }
});

const REF = process.env.JAWVIEW_CODEC_REF ?? 'D:/tish-samples/codec-ref';
const hasRef = existsSync(join(REF, 'index.json'));

describe.skipIf(!hasRef)('внешний эталон (pydicom)', () => {
  const index = hasRef ? (JSON.parse(readFileSync(join(REF, 'index.json'), 'utf8')) as { file: string; transferSyntax: string; rows: number; cols: number; frames: number; signed: number; bitsStored: number }[]) : [];
  for (const r of index) {
    it(r.file, async () => {
      const buf = new Uint8Array(readFileSync(join(REF, r.file)));
      const dcm = await parseDicom(buf);
      expect(dcm.supported).toBe(true);
      const rb = readFileSync(join(REF, r.file + '.i32'));
      const ref = new Int32Array(rb.buffer.slice(rb.byteOffset, rb.byteOffset + rb.byteLength));
      const n = dcm.rows * dcm.cols;
      // сравниваем «сырые» отсчёты: снимаем rescale и инверсию, если они есть
      const { slope, intercept } = dcm.rescale;
      const out = new Int16Array(n * dcm.frames);
      const vals: number[] = [];
      for (let f = 0; f < dcm.frames; f++) {
        dcm.frame(f, out, f * n);
      }
      // MONOCHROME1 читалка инвертирует: raw → max − raw (беззнаковые) или −raw (знаковые)
      const maxStored = (1 << r.bitsStored) - 1;
      const unInvert = (v: number) => (dcm.mono1 ? (r.signed ? 0 : maxStored) - v : v);
      for (let i = 0; i < out.length; i++) vals.push(unInvert(Math.round((out[i] - intercept) / slope)));
      // JPEG с потерями — расхождение обратного DCT на единицу допустимо
      const tol = r.transferSyntax === '1.2.840.10008.1.2.4.50' || r.transferSyntax === '1.2.840.10008.1.2.4.51' ? 1 : 0;
      let worst = 0, bad = 0;
      for (let i = 0; i < ref.length; i++) {
        // значения за пределами int16 обрезаются при чтении — их не сравниваем
        const expected = Math.round(unInvert(ref[i]) * slope + intercept);
        if (expected > 32767 || expected < -32768) continue;
        const d = Math.abs(vals[i] - ref[i]);
        if (d > tol) bad++;
        worst = Math.max(worst, d);
      }
      expect({ file: r.file, worst: Math.max(0, worst - tol), bad }).toEqual({ file: r.file, worst: 0, bad: 0 });
    }, 60000);
  }
});

// Потоки JPEG-LS с рестартами (интервалы по 1–7 строк, короткие постоянные полосы рядом с шумом,
// Ri из 2/3/4 байт) и с сегментом LSE. Эталон — CharLS (.raw, uint16 LE).
describe('JPEG-LS: рестарты и LSE', () => {
  const dir = join(FIX, 'jls');
  const names = readdirSync(dir).filter((f) => f.endsWith('.jls'));
  it('потоки на месте', () => expect(names.length).toBeGreaterThanOrEqual(15));
  for (const n of names) {
    it(n, () => {
      const img = decodeJpegLs(new Uint8Array(readFileSync(join(dir, n))));
      const rb = readFileSync(join(dir, n.replace(/\.jls$/, '.raw')));
      const ref = new Uint16Array(rb.buffer.slice(rb.byteOffset, rb.byteOffset + rb.byteLength));
      expect(Array.from(img.data)).toEqual(Array.from(ref));
    });
  }
  it('без маркера рестарта — ошибка, а не нули', () => {
    const s = new Uint8Array(readFileSync(join(dir, 'rst_b12_20x17_mixed_R2.jls')));
    const cut = s.slice();
    for (let i = 0; i + 1 < cut.length; i++) if (cut[i] === 0xff && cut[i + 1] >= 0xd0 && cut[i + 1] <= 0xd7) cut[i + 1] = 0x00;
    expect(() => decodeJpegLs(cut)).toThrow();
  });
});

describe('JPEG 2000: битый кадр', () => {
  it('не подменяется предыдущим кадром', async () => {
    const { dcm } = await decodeAll(join(FIX, 'j2k-s16-multi.dcm'));
    const n = dcm.rows * dcm.cols;
    const out = new Int16Array(n);
    // портим заголовок второго кадра прямо в буфере файла
    const buf = new Uint8Array(readFileSync(join(FIX, 'j2k-s16-multi.dcm')));
    let soc = -1, seen = 0;
    for (let i = 0; i + 3 < buf.length; i++) if (buf[i] === 0xff && buf[i + 1] === 0x4f && buf[i + 2] === 0xff && buf[i + 3] === 0x51 && ++seen === 2) { soc = i; break; }
    expect(soc).toBeGreaterThan(0);
    buf.fill(0x11, soc + 4, soc + 40);
    const bad = await parseDicom(buf);
    bad.frame(0, out, 0); // первый кадр в порядке
    expect(() => bad.frame(1, out, 0)).toThrow();
  });
});
