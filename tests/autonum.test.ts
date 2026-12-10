// Полуавтоматическая нумерация зубов: человек отмечает два зуба, Jawview нумерует остальные.
// Проверяем на двух демо-снимках с разметкой (STS-3D-Tooth, CC BY 4.0): разметка — правильный ответ.
// Зуб считается найденным верно, если ближайшая к его коронке предсказанная точка — с его номером.
// Пороги — достигнутое качество: тест ловит, если правка алгоритма его ухудшит.
import { beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { autoNumber, autoThreshold, fdiAt, fdiIndex, isUpperFdi } from '../src/viewer/autonum';
import { loadNifti } from '../src/viewer/nifti';
import { teethFromLabels, type ToothInfo } from '../src/viewer/sample';
import type { Volume } from '../src/viewer/volume';

describe('номера FDI ↔ место на дуге', () => {
  it('все 32 зуба: туда и обратно', () => {
    const seen = new Set<number>();
    for (const q of [1, 2, 3, 4]) for (let n = 1; n <= 8; n++) {
      const fdi = q * 10 + n, idx = fdiIndex(fdi);
      expect(idx).toBeGreaterThanOrEqual(0);
      expect(idx).toBeLessThan(16);
      expect(fdiAt(idx, isUpperFdi(fdi))).toBe(fdi);
      seen.add(idx + (isUpperFdi(fdi) ? 0 : 16));
    }
    expect(seen.size).toBe(32);
  });
  it('дуга идёт справа налево пациента: 18 … 11, 21 … 28', () => {
    expect([18, 11, 21, 28].map(fdiIndex)).toEqual([0, 7, 8, 15]);
    expect([48, 41, 31, 38].map(fdiIndex)).toEqual([0, 7, 8, 15]);
  });
  it('не номер зуба — −1', () => {
    for (const x of [0, 10, 19, 50, 55, 9]) expect(fdiIndex(x)).toBe(-1);
  });
});

const blob = (s: string) => new Blob([Buffer.from(s.replace(/\s+/g, ''), 'base64')]);
async function loadSampleFile(file: string): Promise<Volume> {
  const w: Record<string, { cbct: string; teeth: string; name: string }> = {};
  runInNewContext(readFileSync(join(__dirname, '..', 'public', 'samples', file), 'utf8'), { window: w });
  const d = Object.values(w)[0];
  return loadNifti(blob(d.cbct), d.name, blob(d.teeth));
}

interface Case { v: Volume; teeth: Map<number, ToothInfo>; zOcc: number; thr: number }
const cases: Record<string, Case> = {};
beforeAll(async () => {
  for (const f of ['sts-int-010/sample.js', 'sts-int-001/sample.js']) {
    const v = await loadSampleFile(f);
    const { teeth, zOcc } = teethFromLabels(v);
    cases[f] = { v, teeth, zOcc: zOcc!, thr: autoThreshold(v) };
  }
}, 120_000);

/** Сколько зубов челюсти пронумеровано верно, если человек отметил a и b */
function score(c: Case, a: number, b: number) {
  const upper = isUpperFdi(a);
  const r = autoNumber(c.v, c.thr, c.zOcc, upper, [a, b].map((fdi) => ({ fdi, pos: c.teeth.get(fdi)!.crown })));
  let ok = 0, total = 0;
  for (const [fdi, t] of c.teeth) {
    if (isUpperFdi(fdi) !== upper) continue;
    total++;
    let best = -1, bd = Infinity;
    for (const [pf, p] of r.teeth) {
      const d = Math.hypot(p[0] - t.crown[0], p[1] - t.crown[1]);
      if (d < bd) { bd = d; best = pf; }
    }
    if (best === fdi) ok++;
  }
  return { ok, total };
}

describe('нумерация на снимках с разметкой', () => {
  // [снимок, отмеченные зубы, сколько верно не меньше чем]
  const expected: [string, number, number, number][] = [
    ['sts-int-010/sample.js', 11, 21, 13], ['sts-int-010/sample.js', 13, 23, 13], ['sts-int-010/sample.js', 16, 26, 13],
    ['sts-int-010/sample.js', 11, 16, 13], ['sts-int-010/sample.js', 14, 24, 13],
    // нижние резцы стоят вплотную, провалов плотности между ними нет — тут помогает знание ширины зубов
    ['sts-int-010/sample.js', 31, 41, 13], ['sts-int-010/sample.js', 33, 43, 13], ['sts-int-010/sample.js', 36, 46, 14],
    ['sts-int-001/sample.js', 11, 21, 13], ['sts-int-001/sample.js', 13, 23, 13], ['sts-int-001/sample.js', 16, 26, 13],
    ['sts-int-001/sample.js', 31, 41, 14], ['sts-int-001/sample.js', 33, 43, 14], ['sts-int-001/sample.js', 36, 46, 14],
  ];
  for (const [file, a, b, min] of expected) {
    it(`${file.split('/')[0]}: отмечены ${a} и ${b} — верно не меньше ${min}`, () => {
      const { ok, total } = score(cases[file], a, b);
      expect(total).toBeGreaterThanOrEqual(min);
      expect(ok).toBeGreaterThanOrEqual(min);
    });
  }
  it('один отмеченный зуб — нумерации нет (нужно два)', () => {
    const c = cases['sts-int-010/sample.js'];
    expect(autoNumber(c.v, c.thr, c.zOcc, true, [{ fdi: 11, pos: c.teeth.get(11)!.crown }]).teeth.size).toBe(0);
  });
  it('отмеченные зубы другой челюсти не считаются', () => {
    const c = cases['sts-int-010/sample.js'];
    const r = autoNumber(c.v, c.thr, c.zOcc, true, [31, 41].map((fdi) => ({ fdi, pos: c.teeth.get(fdi)!.crown })));
    expect(r.teeth.size).toBe(0);
  });
});
