// Панорама: равномерная дуга, автоматический поиск дуги челюсти и развёртка.
import { describe, expect, it } from 'vitest';
import { autoArch, buildPanorama, crossSection, resampleArc } from '../src/viewer/panorama';
import { finalizeVolume } from '../src/viewer/volume';
import type { Pt } from '../src/viewer/core';

/** Объём 0,5 мм: подкова «зубов» (HU 2000) в срезах 10–29, вокруг мягкие ткани */
function horseshoe() {
  const nx = 120, ny = 100, nz = 40, s = 0.5;
  const data = new Int16Array(nx * ny * nz).fill(-1000);
  const cx = 30, cy = 32, R = 20; // мм, центр подковы; дуга открыта к затылку (+Y)
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const x = i * s, y = j * s;
    const r = Math.hypot(x - cx, y - cy);
    let v = Math.hypot((x - cx) / 28, (y - cy - 6) / 26) < 1 ? 40 : -1000;
    if (k >= 10 && k < 30 && Math.abs(r - R) < 3 && y <= cy + 4) v = 2000;
    data[(k * ny + j) * nx + i] = v;
  }
  return finalizeVolume(data, [nx, ny, nz], [s, s, s], true, { warnings: [] });
}

describe('дуга', () => {
  it('точки идут с заданным шагом, нормаль единичная и смотрит наружу', () => {
    const pts: Pt[] = [[0, 0], [10, -8], [20, -10], [30, -8], [40, 0]];
    const arc = resampleArc(pts, 0.5);
    expect(arc.length).toBeGreaterThan(80);
    for (let i = 1; i < arc.length; i++) {
      const d = Math.hypot(arc[i].p[0] - arc[i - 1].p[0], arc[i].p[1] - arc[i - 1].p[1]);
      expect(d).toBeGreaterThan(0.4);
      expect(d).toBeLessThan(0.51);
    }
    for (const a of arc) expect(Math.hypot(a.n[0], a.n[1])).toBeCloseTo(1, 6);
    // у вершины дуги (y ≈ −10) наружу — это −Y
    const top = arc[Math.floor(arc.length / 2)];
    expect(top.n[1]).toBeLessThan(-0.9);
  });
});

describe('панорама', () => {
  const v = horseshoe();

  it('автодуга находит подкову', () => {
    const arch = autoArch(v, 20, 1000);
    expect(arch.length).toBeGreaterThanOrEqual(4);
    for (const [x, y] of arch) {
      // центр масс по столбцу лежит внутри подковы (между внутренним и внешним краем, с запасом на усреднение)
      const r = Math.hypot(x - 30, y - 32);
      expect(r).toBeGreaterThan(10);
      expect(r).toBeLessThan(26);
    }
  });

  it('развёртка: зубы — яркая полоса на своих срезах, выше и ниже — темно', () => {
    const arch: Pt[] = [];
    for (let a = -150; a <= -30; a += 20) {
      const t = (a * Math.PI) / 180;
      arch.push([30 + 20 * Math.cos(t), 32 + 20 * Math.sin(t)]);
    }
    const p = buildPanorama(v, arch, 4)!;
    expect(p).not.toBeNull();
    expect(p.h).toBe(40);
    const row = (k: number) => { // строка r = nz − 1 − k
      const r = p.h - 1 - k;
      let s = 0;
      for (let c = 0; c < p.w; c++) s += p.values[r * p.w + c];
      return s / p.w;
    };
    expect(row(20)).toBeGreaterThan(1500);
    expect(row(35)).toBeLessThan(100);
    expect(row(5)).toBeLessThan(100);
    // поперечный срез посередине дуги: яркое в центре, по краям — нет
    const cs = crossSection(v, p.arc[Math.floor(p.arc.length / 2)], 10);
    const r20 = (cs.h - 1 - 20) * cs.w;
    expect(cs.values[r20 + Math.floor(cs.w / 2)]).toBeGreaterThan(1500);
    expect(cs.values[r20]).toBeLessThan(500);
    expect(cs.values[r20 + cs.w - 1]).toBeLessThan(500);
  });

  it('слишком короткая дуга — нет панорамы', () => {
    expect(buildPanorama(v, [[1, 1], [2, 2]], 4)).toBeNull();
  });
});
