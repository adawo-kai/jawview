// Декодеры сжатого DICOM: сравнение со значениями-эталоном.
// testdata/codecs — свои синтетические кадры (scripts/make-codec-fixtures.py), всегда в репозитории.
// JAWVIEW_CODEC_REF — внешний эталон (тестовые файлы pydicom), необязателен.
import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseDicom } from '../src/viewer/dicom';

const FIX = join(__dirname, '..', 'testdata', 'codecs');

interface Fixture { file: string; transferSyntax: string; rows: number; cols: number; frames: number; exact: boolean; values: number[]; maxError: number }

async function decodeAll(path: string) {
  const dcm = await parseDicom(new Uint8Array(readFileSync(path)));
  const n = dcm.rows * dcm.cols;
  const out = new Int16Array(n * dcm.frames);
  for (let f = 0; f < dcm.frames; f++) dcm.frame(f, out, f * n);
  return { dcm, out };
}

describe('свои фикстуры', () => {
  const cases = readdirSync(FIX).filter((f) => f.endsWith('.json'));
  it('фикстуры на месте', () => expect(cases.length).toBeGreaterThanOrEqual(13));
  for (const c of cases) {
    const fx = JSON.parse(readFileSync(join(FIX, c), 'utf8')) as Fixture;
    it(`${fx.file} (${fx.transferSyntax})`, async () => {
      const { dcm, out } = await decodeAll(join(FIX, fx.file));
      expect(dcm.supported).toBe(true);
      expect([dcm.rows, dcm.cols, dcm.frames]).toEqual([fx.rows, fx.cols, fx.frames]);
      if (fx.exact) {
        expect(Array.from(out)).toEqual(fx.values);
      } else {
        // с потерями: эталон — декодер OpenJPEG/CharLS; расхождение в пределах округления
        let worst = 0;
        for (let i = 0; i < out.length; i++) worst = Math.max(worst, Math.abs(out[i] - fx.values[i]));
        expect(worst).toBeLessThanOrEqual(2);
      }
    });
  }
});

const REF = process.env.JAWVIEW_CODEC_REF ?? 'D:/tish-samples/codec-ref';
const hasRef = existsSync(join(REF, 'index.json'));

describe.skipIf(!hasRef)('внешний эталон (pydicom)', () => {
  const index = hasRef ? (JSON.parse(readFileSync(join(REF, 'index.json'), 'utf8')) as { file: string; rows: number; cols: number; frames: number; signed: number; bitsStored: number }[]) : [];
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
      let worst = 0, bad = 0;
      for (let i = 0; i < ref.length; i++) {
        // значения за пределами int16 обрезаются при чтении — их не сравниваем
        const expected = Math.round(unInvert(ref[i]) * slope + intercept);
        if (expected > 32767 || expected < -32768) continue;
        const d = Math.abs(vals[i] - ref[i]);
        if (d > 0) bad++;
        worst = Math.max(worst, d);
      }
      expect({ file: r.file, worst, bad }).toEqual({ file: r.file, worst: 0, bad: 0 });
    }, 60000);
  }
});
