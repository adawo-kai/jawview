// «Что видно на снимке»: металл у зуба (коронка, пломба, пломба в канале, имплант).
// Проверяем на демо-снимках с разметкой зубов: на 010 металлический мост 14–15 и металл в 24, 43, 45;
// на 001 металла нет совсем. Это подсказка, а не диагноз, поэтому важнее всего — не выдумывать:
// у зуба без металла находок быть не должно.
import { beforeAll, describe, expect, it } from 'vitest';
import { anchors } from '../src/viewer/render3d';
import { regionFromLabels, toothFindings, type Finding } from '../src/viewer/findings';
import type { Volume } from '../src/viewer/volume';
import { loadSampleFile } from './make';

const vols: Record<string, Volume> = {};
beforeAll(async () => {
  for (const f of ['sts-int-010/sample.js', 'sts-int-001/sample.js']) vols[f] = await loadSampleFile(f);
}, 120_000);

/** Находки для каждого размеченного зуба — так же, как просмотрщик (findingsFor в main.ts) */
function allFindings(v: Volume): Map<number, Finding[]> {
  const a = anchors(v);
  const thr = a.dentin - (a.enamel - a.dentin) * 0.8; // порог зуба у снимка с разметкой (render3d)
  const out = new Map<number, Finding[]>();
  for (const fdi of new Set(v.labels!)) {
    if (!fdi) continue;
    const reg = regionFromLabels(v, fdi);
    if (reg) out.set(fdi, toothFindings(v, reg, a.metal, thr, fdi));
  }
  return out;
}

/** Сколько вокселей металла (значение 255, см. scripts/mark-metal.mjs) внутри каждого зуба */
function metalVoxels(v: Volume): Map<number, number> {
  const m = new Map<number, number>();
  for (let q = 0; q < v.data.length; q++) if (v.labels![q] && v.data[q] >= 255) m.set(v.labels![q], (m.get(v.labels![q]) ?? 0) + 1);
  return m;
}

describe('находки на снимке 010 (мост 14–15)', () => {
  it('14 и 15 — коронки', () => {
    const f = allFindings(vols['sts-int-010/sample.js']);
    expect(f.get(14)?.map((x) => x.kind)).toContain('crown');
    expect(f.get(15)?.map((x) => x.kind)).toContain('crown');
  });

  it('у зубов без металла находок нет', () => {
    const v = vols['sts-int-010/sample.js'];
    const f = allFindings(v), metal = metalVoxels(v);
    const clean = [...f.keys()].filter((fdi) => !metal.has(fdi));
    expect(clean.length).toBeGreaterThan(15);
    for (const fdi of clean) expect({ fdi, found: f.get(fdi)!.map((x) => x.kind) }).toEqual({ fdi, found: [] });
  });

  it('металл глубоко в 45 (ниже поверхности коронки) — не коронка, а пломба/канал', () => {
    const kinds = allFindings(vols['sts-int-010/sample.js']).get(45)!.map((x) => x.kind);
    expect(kinds.length).toBeGreaterThan(0);
    expect(kinds).not.toContain('crown');
  });

  it('несколько вокселей металла (шум, ореол соседа) — не находка', () => {
    const v = vols['sts-int-010/sample.js'];
    const metal = metalVoxels(v), f = allFindings(v);
    for (const [fdi, n] of metal) if (n < 30) expect(f.get(fdi)).toEqual([]);
  });

  it('у каждой находки есть точка для выноски внутри снимка', () => {
    const v = vols['sts-int-010/sample.js'];
    const size = v.dims.map((d, i) => d * v.spacing[i]);
    for (const list of allFindings(v).values()) for (const x of list) {
      x.pos.forEach((c, i) => { expect(c).toBeGreaterThanOrEqual(0); expect(c).toBeLessThanOrEqual(size[i]); });
    }
  });
});

describe('снимок 001 без металла', () => {
  it('металл по яркости не отличить — просмотрщик молчит (порог металла выше максимума)', () => {
    const v = vols['sts-int-001/sample.js'];
    expect(anchors(v).metal).toBeGreaterThan(v.max);
  });
});
