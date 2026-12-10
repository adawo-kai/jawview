// Декодеры сжатого DICOM: сравнение со значениями-эталоном.
// testdata/codecs — свои синтетические кадры (scripts/make-codec-fixtures.py), всегда в репозитории.
// JAWVIEW_CODEC_REF — внешний эталон (тестовые файлы pydicom), необязателен.
import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseDicom } from '../src/viewer/dicom';
import { decodeJpegLs } from '../src/viewer/codecs/jpegls';
import { decodeJpeg } from '../src/viewer/codecs/jpeg';
import { CODEC_TS, decodeFrame } from '../src/viewer/codecs';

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

// JPEG с потерями: враждебные и битые потоки (по ревью) — быстрая понятная ошибка, а не «картинка»
describe('JPEG: битые и враждебные потоки', () => {
  const stream = (name: string) => {
    const b = new Uint8Array(readFileSync(join(FIX, name)));
    const s = Buffer.from(b).toString('latin1');
    return b.slice(s.indexOf('\xff\xd8'), s.lastIndexOf('\xff\xd9') + 2);
  };
  const jpg = stream('jpgx-u12.dcm');
  const size = { width: 44, height: 40 };
  const sos = Buffer.from(jpg).toString('latin1').indexOf('\xff\xda');

  it('эталонный поток читается', () => {
    expect(decodeJpeg(jpg, size).data.length).toBe(44 * 40);
  });
  it('поток оборван посреди скана — ошибка, а не картинка из нулей', () => {
    expect(() => decodeJpeg(jpg.slice(0, sos + 10 + 2), size)).toThrow(/truncated/);
  });
  it('размер в SOF не совпадает с DICOM — ошибка до декодирования', () => {
    const big = jpg.slice();
    const sof = Buffer.from(big).toString('latin1').indexOf('\xff\xc1');
    big.set([0x20, 0x00, 0x20, 0x00], sof + 5); // 8192 × 8192
    const t = performance.now();
    expect(() => decodeJpeg(big, size)).toThrow(/size mismatch/);
    expect(performance.now() - t).toBeLessThan(50);
  });
  it('сотня лишних SOS не заставляет декодировать кадр сотню раз', () => {
    const head = jpg.slice(0, sos);
    const sosSeg = jpg.slice(sos, sos + 10);
    const many = new Uint8Array(head.length + sosSeg.length * 200 + jpg.length);
    many.set(head);
    for (let i = 0; i < 200; i++) many.set(sosSeg, head.length + i * sosSeg.length);
    many.set(jpg.slice(sos), head.length + 200 * sosSeg.length);
    const t = performance.now();
    expect(() => decodeJpeg(many, size)).toThrow();
    expect(performance.now() - t).toBeLessThan(200);
  });
  it('12 бит при BitsAllocated 8 — ошибка, а не значения по модулю 256', () => {
    expect(() => decodeFrame(CODEC_TS.jpegExtended, jpg, { rows: 40, cols: 44, bitsAllocated: 8 })).toThrow(/BitsAllocated/);
  });
  it('метка «Baseline», внутри JPEG без потерь с байтами-заполнителями — раскодируется', () => {
    const ll = stream('jll-u12.dcm');
    const padded = new Uint8Array(ll.length + 2);
    padded.set(ll.subarray(0, 2));
    padded.set([0xff, 0xff], 2); // FF FF перед первым маркером допустимы (B.1.1.2)
    padded.set(ll.subarray(2), 4);
    const a = decodeFrame(CODEC_TS.jpegLossless, ll, { rows: 40, cols: 44, bitsAllocated: 16 });
    const b = decodeFrame(CODEC_TS.jpegBaseline, padded, { rows: 40, cols: 44, bitsAllocated: 16 });
    expect(Array.from(b)).toEqual(Array.from(a));
  });
  it('таблицы короче своего сегмента — ошибка', () => {
    const bad = jpg.slice();
    const dqt = Buffer.from(bad).toString('latin1').indexOf('\xff\xdb');
    bad.set([0x00, 0x20], dqt + 2); // длина DQT 32 вместо 131
    expect(() => decodeJpeg(bad, size)).toThrow(/quantization/);
  });
});
