// Полуавтоматическая нумерация зубов на снимке без разметки.
// Человек показывает два зуба одной челюсти (например, 11 и 21), а Jawview
// находит дугу зубов на уровне коронок, делит её на отдельные зубы
// по провалам плотности между ними и нумерует остальные от этих двух.
// Без нейросети: только плотность ткани, поэтому номера надо проверить.
import type { Volume } from './volume';
import type { V3 } from './teeth3d';
import { anchors as densityAnchors } from './render3d';

type P2 = [number, number];

export interface Anchor { fdi: number; pos: V3 }
export interface AutoResult {
  /** номер FDI → точка на коронке (мм) */
  teeth: Map<number, V3>;
  /** сколько найдено зубов на дуге (до нумерации) */
  found: number;
  /** сколько отмеченных зубов удалось привязать к дуге */
  anchors: number;
}

/**
 * Порог «это зуб» для нумерации: между губчатой и кортикальной костью.
 * Подобран на снимках с известной разметкой: ниже — зубы сливаются с костью, выше — коронки рвутся.
 */
export function autoThreshold(v: Volume): number {
  const a = densityAnchors(v);
  return a.bone + (a.cortical - a.bone) * 0.7;
}

/** Место зуба вдоль дуги справа налево пациента: 18…11 → 0…7, 21…28 → 8…15 (нижние так же: 48…41, 31…38) */
export function fdiIndex(fdi: number): number {
  const q = Math.floor(fdi / 10), n = fdi % 10;
  if (n < 1 || n > 8) return -1;
  if (q === 1 || q === 4) return 8 - n;
  if (q === 2 || q === 3) return 7 + n;
  return -1;
}
export function fdiAt(idx: number, upper: boolean): number {
  return idx < 8 ? (upper ? 10 : 40) + 8 - idx : (upper ? 20 : 30) + idx - 7;
}
export const isUpperFdi = (fdi: number) => Math.floor(fdi / 10) === 1 || Math.floor(fdi / 10) === 2;

// ---------- карта заполненности на уровне коронок ----------
interface Grid { A: Float32Array; W: number; H: number; g: number }

function occupancy(v: Volume, thr: number, z0: number, z1: number): Grid {
  const [nx, ny, nz] = v.dims;
  const [sx, sy, sz] = v.spacing;
  const g = Math.max(0.5, sx, sy);
  const W = Math.ceil((nx * sx) / g), H = Math.ceil((ny * sy) / g);
  const acc = new Float32Array(W * H), cnt = new Float32Array(W * H);
  const ci = new Int32Array(nx), cj = new Int32Array(ny);
  for (let i = 0; i < nx; i++) ci[i] = Math.min(W - 1, Math.floor(((i + 0.5) * sx) / g));
  for (let j = 0; j < ny; j++) cj[j] = Math.min(H - 1, Math.floor(((j + 0.5) * sy) / g));
  const k0 = Math.max(0, Math.floor(Math.min(z0, z1) / sz)), k1 = Math.min(nz - 1, Math.ceil(Math.max(z0, z1) / sz));
  for (let k = k0; k <= k1; k++) {
    const base = k * nx * ny;
    for (let j = 0; j < ny; j++) {
      const row = base + j * nx, cr = cj[j] * W;
      for (let i = 0; i < nx; i++) {
        const c = cr + ci[i];
        cnt[c]++;
        if (v.data[row + i] >= thr) acc[c]++;
      }
    }
  }
  for (let c = 0; c < acc.length; c++) acc[c] = cnt[c] ? acc[c] / cnt[c] : 0;
  return { A: acc, W, H, g };
}

function sampleGrid(G: Grid, x: number, y: number): number {
  const fx = x / G.g - 0.5, fy = y / G.g - 0.5;
  const i = Math.floor(fx), j = Math.floor(fy);
  if (i < 0 || j < 0 || i >= G.W - 1 || j >= G.H - 1) return 0;
  const a = fx - i, b = fy - j, o = j * G.W + i;
  return (G.A[o] * (1 - a) + G.A[o + 1] * a) * (1 - b) + (G.A[o + G.W] * (1 - a) + G.A[o + G.W + 1] * a) * b;
}

// ---------- дуга ----------
function resample(poly: P2[], ds: number): P2[] {
  if (poly.length < 2) return poly;
  const out: P2[] = [poly[0]];
  let need = ds;
  for (let i = 1; i < poly.length; i++) {
    let [ax, ay] = poly[i - 1];
    const [bx, by] = poly[i];
    let seg = Math.hypot(bx - ax, by - ay);
    while (seg >= need) {
      const t = need / seg;
      ax += (bx - ax) * t; ay += (by - ay) * t;
      out.push([ax, ay]);
      seg -= need;
      need = ds;
    }
    need -= seg;
  }
  return out;
}

const normals = (p: P2[]): P2[] => p.map((_, i) => {
  const a = p[Math.max(0, i - 1)], b = p[Math.min(p.length - 1, i + 1)];
  const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
  return [-dy / l, dx / l];
});

function smooth1(a: number[], r: number): number[] {
  return a.map((_, i) => {
    let s = 0, n = 0;
    for (let d = -r; d <= r; d++) if (a[i + d] !== undefined) { s += a[i + d]; n++; }
    return s / n;
  });
}

/** Средняя линия зубного ряда в аксиальной плоскости (мм) */
function findArch(G: Grid): P2[] | null {
  // центр подковы: средняя точка всех плотных клеток лежит внутри дуги
  let cx = 0, cy = 0, ws = 0;
  for (let j = 0; j < G.H; j++) for (let i = 0; i < G.W; i++) {
    const a = G.A[j * G.W + i];
    if (a > 0.25) { cx += (i + 0.5) * G.g * a; cy += (j + 0.5) * G.g * a; ws += a; }
  }
  if (ws < 20) return null;
  cx /= ws; cy /= ws;

  // лучи из центра: каждый пересекает зубной ряд один раз, кроме тех, что уходят в «открытую» сторону подковы
  const NA = 360;
  const mass = new Float64Array(NA), rad = new Float64Array(NA);
  for (let q = 0; q < NA; q++) {
    const th = (q / NA) * Math.PI * 2, ux = Math.cos(th), uy = Math.sin(th);
    let s = 0, sr = 0;
    for (let r = 2; r <= 70; r += 0.5) {
      const a = sampleGrid(G, cx + ux * r, cy + uy * r);
      if (a > 0.15) { s += a; sr += a * r; }
    }
    mass[q] = s;
    rad[q] = s > 0 ? sr / s : 0;
  }
  const mMax = Math.max(...mass);
  const on = (q: number) => mass[((q % NA) + NA) % NA] > mMax * 0.08;
  // самый длинный пустой сектор — это задняя сторона, где дуги нет
  let gs = -1, gl = 0;
  for (let q = 0; q < NA; q++) {
    if (on(q) || on(q - 1) === false) continue;
    let l = 0;
    while (l < NA && !on(q + l)) l++;
    if (l > gl) { gl = l; gs = q; }
  }
  if (gs < 0 || gl < 20) return null;
  // сектор с зубами: от конца пустого сектора по кругу до его начала
  const start = gs + gl, end = gs + NA - 1;
  const qs: number[] = [], rs: number[] = [];
  for (let q = start; q <= end; q++) if (on(q)) { qs.push(q); rs.push(rad[q % NA]); }
  if (qs.length < 30) return null;
  const rsm = smooth1(rs, 3);
  let poly: P2[] = qs.map((q, i) => {
    const th = ((q % NA) / NA) * Math.PI * 2;
    return [cx + Math.cos(th) * rsm[i], cy + Math.sin(th) * rsm[i]];
  });

  // подтягиваем линию к середине зубов вдоль нормали
  for (let it = 0; it < 5; it++) {
    poly = resample(poly, 1);
    if (poly.length < 10) return null;
    const N = normals(poly);
    const off = poly.map((p, i) => {
      let ws = 0, ts = 0;
      for (let t = -6; t <= 6; t += 0.5) {
        const a = sampleGrid(G, p[0] + N[i][0] * t, p[1] + N[i][1] * t);
        ws += a; ts += a * t;
      }
      return ws > 0.5 ? ts / ws : 0;
    });
    const so = smooth1(off, 3);
    poly = poly.map((p, i) => [p[0] + N[i][0] * so[i] * 0.8, p[1] + N[i][1] * so[i] * 0.8]);
    const xs = smooth1(poly.map((p) => p[0]), 2), ys = smooth1(poly.map((p) => p[1]), 2);
    poly = poly.map((_, i) => [xs[i], ys[i]]);
  }
  // продлеваем концы: за последним моляром дуга может идти дальше параболы
  const ext = (a: P2, b: P2): P2[] => {
    const dx = a[0] - b[0], dy = a[1] - b[1], l = Math.hypot(dx, dy) || 1;
    return Array.from({ length: 10 }, (_, q) => [a[0] + (dx / l) * (q + 1), a[1] + (dy / l) * (q + 1)] as P2);
  };
  const head = ext(poly[0], poly[3]).reverse(), tail = ext(poly[poly.length - 1], poly[poly.length - 4]);
  return resample([...head, ...poly, ...tail], DS);
}

// ---------- деление дуги на зубы ----------
const DS = 0.5; // шаг вдоль дуги, мм

type Slot = { kind: 'tooth'; a: number; b: number } | { kind: 'gap'; n: number; a: number; b: number };

function segment(m: number[]): Slot[] {
  const sorted = m.filter((x) => x > 0).sort((a, b) => a - b);
  if (!sorted.length) return [];
  const M = sorted[Math.floor(sorted.length * 0.8)];
  const lo = 0.15 * M;
  let a = 0, b = m.length - 1;
  while (a < b && m[a] < lo) a++;
  while (b > a && m[b] < lo) b--;
  if (b - a < 8) return [];

  // пустые участки: короткий — просто граница, длинный — место без зуба
  const cuts = new Set<number>();
  const gaps: { i0: number; i1: number; n: number }[] = [];
  for (let i = a; i <= b; i++) {
    if (m[i] >= lo) continue;
    let j = i;
    while (j + 1 <= b && m[j + 1] < lo) j++;
    const len = (j - i + 1) * DS;
    if (len >= 4) gaps.push({ i0: i, i1: j, n: Math.max(1, Math.round(len / 7.5)) });
    else cuts.add(Math.round((i + j) / 2));
    i = j;
  }
  // провалы плотности между соседними зубами
  const W = Math.round(2.5 / DS), F = Math.round(6 / DS);
  const depth = new Map<number, number>();
  for (let i = a + 1; i < b; i++) {
    if (m[i] < lo) continue;
    let isMin = true;
    for (let d = -W; d <= W && isMin; d++) if (d && m[i + d] !== undefined && m[i + d] < m[i]) isMin = false;
    if (!isMin) continue;
    let L = 0, R = 0;
    for (let d = 1; d <= F; d++) { L = Math.max(L, m[i - d] ?? 0); R = Math.max(R, m[i + d] ?? 0); }
    const top = Math.min(L, R);
    if (m[i] < top * 0.8) { cuts.add(i); depth.set(i, m[i] / top); }
  }

  // сплошные куски между пустыми местами режем по границам
  const slots: Slot[] = [];
  const runs: [number, number][] = [];
  let s = a;
  for (const g of gaps) { if (g.i0 - 1 >= s) runs.push([s, g.i0 - 1]); s = g.i1 + 1; }
  if (b >= s) runs.push([s, b]);
  const strength = (i: number) => depth.get(i) ?? 0; // меньше — глубже провал
  let gi = 0;
  for (const [r0, r1] of runs) {
    while (gi < gaps.length && gaps[gi].i1 < r0) { const g = gaps[gi++]; slots.push({ kind: 'gap', n: g.n, a: g.i0, b: g.i1 }); }
    const cs = [...cuts].filter((c) => c > r0 && c < r1).sort((x, y) => x - y);
    let parts: [number, number][] = [];
    let p = r0;
    for (const c of cs) { parts.push([p, c]); p = c; }
    parts.push([p, r1]);
    // слишком узкие куски сливаем с соседом через более мелкий провал
    for (let guard = 0; guard < 40; guard++) {
      const k = parts.findIndex(([x, y]) => (y - x) * DS < 3.5);
      if (k < 0 || parts.length < 2) break;
      const left = k > 0 ? strength(parts[k][0]) : -1, right = k < parts.length - 1 ? strength(parts[k][1]) : -1;
      const j = left >= right ? k - 1 : k;
      parts.splice(j, 2, [parts[j][0], parts[j + 1][1]]);
    }
    // слишком широкие — два-три сросшихся зуба: делим по самым глубоким местам
    const out: [number, number][] = [];
    for (const [x, y] of parts) {
      const w = (y - x) * DS;
      const n = w > 12.5 ? Math.max(2, Math.round(w / 9)) : 1;
      let prev = x;
      for (let q = 1; q < n; q++) {
        const c0 = Math.round(x + ((y - x) * q) / n), r = Math.round(1.5 / DS);
        let c = c0;
        for (let d = -r; d <= r; d++) if (m[c0 + d] < m[c]) c = c0 + d;
        out.push([prev, c]);
        prev = c;
      }
      out.push([prev, y]);
    }
    for (const [x, y] of out) {
      let peak = 0;
      for (let i = x; i <= y; i++) peak = Math.max(peak, m[i]);
      // слабый кусок — не зуб (кость, край снимка)
      if (peak >= 0.4 * M) slots.push({ kind: 'tooth', a: x, b: y });
      else if ((y - x) * DS >= 4) slots.push({ kind: 'gap', n: 1, a: x, b: y });
    }
  }
  while (gi < gaps.length) { const g = gaps[gi++]; slots.push({ kind: 'gap', n: g.n, a: g.i0, b: g.i1 }); }
  // пустые места по краям дуги ничего не значат
  while (slots.length && slots[0].kind === 'gap') slots.shift();
  while (slots.length && slots[slots.length - 1].kind === 'gap') slots.pop();
  return slots;
}

/** Типичная ширина коронки вдоль дуги, мм (по номеру зуба 1…8) */
const WIDTH_UP = [0, 8.5, 6.6, 7.6, 7, 6.6, 10, 9, 8.5];
const WIDTH_LO = [0, 5.4, 5.9, 6.9, 7, 7.1, 11, 10.5, 10];

type Tooth = Extract<Slot, { kind: 'tooth' }>;

/** Делит кусок профиля [a, b] на k частей по самым глубоким местам рядом с равными долями */
function splitRange(m: number[], a: number, b: number, k: number): [number, number][] {
  const out: [number, number][] = [];
  let prev = a;
  for (let q = 1; q < k; q++) {
    const c0 = Math.round(a + ((b - a) * q) / k), r = Math.round(1.5 / DS);
    let c = c0;
    for (let d = -r; d <= r; d++) if (c0 + d > prev + 2 && c0 + d < b - 2 && m[c0 + d] < m[c]) c = c0 + d;
    out.push([prev, c]);
    prev = c;
  }
  out.push([prev, b]);
  return out;
}

/**
 * Нумерует зубы одной челюсти по отмеченным зубам (нужно минимум два).
 * thr — порог «это зуб», zOcc — плоскость смыкания (мм).
 */
export function autoNumber(v: Volume, thr: number, zOcc: number, upper: boolean, anchors: Anchor[]): AutoResult {
  const empty: AutoResult = { teeth: new Map(), found: 0, anchors: 0 };
  const own = anchors.filter((x) => isUpperFdi(x.fdi) === upper && fdiIndex(x.fdi) >= 0);
  if (own.length < 2) return empty;
  const zA = upper ? zOcc + 1 : zOcc - 1, zB = upper ? zOcc + 6 : zOcc - 6;
  const G = occupancy(v, thr, zA, zB);
  const arch = findArch(G);
  if (!arch || arch.length < 20) return empty;

  // плотность поперёк дуги в каждой точке
  const N = normals(arch);
  let m = arch.map((p, i) => {
    let s = 0;
    for (let t = -7; t <= 7; t += 0.5) s += sampleGrid(G, p[0] + N[i][0] * t, p[1] + N[i][1] * t);
    return s;
  });
  // гауссово сглаживание ~0.75 мм
  const K = [0.06, 0.24, 0.4, 0.24, 0.06];
  m = m.map((_, i) => K.reduce((s, k, q) => s + k * (m[Math.min(m.length - 1, Math.max(0, i + q - 2))]), 0));
  let slots = segment(m);
  if (!slots.length) return empty;

  // где на дуге лежат отмеченные зубы
  const anchorAt = own.map((an) => {
    let bi = -1, bd = 9;
    arch.forEach((p, i) => { const d = Math.hypot(p[0] - an.pos[0], p[1] - an.pos[1]); if (d < bd) { bd = d; bi = i; } });
    return { ...an, i: bi };
  }).filter((x) => x.i >= 0);

  // человек сказал «тут зуб», а плотность низкая (пломба, наклон, короткая коронка) — верим человеку
  for (const an of anchorAt) {
    const k = slots.findIndex((s) => an.i >= s.a && an.i <= s.b);
    const s = k >= 0 ? slots[k] : undefined;
    if (!s || s.kind !== 'gap') continue;
    const parts = splitRange(m, s.a, s.b, s.n).map(([a, b]): Slot => (an.i >= a && an.i <= b ? { kind: 'tooth', a, b } : { kind: 'gap', n: 1, a, b }));
    slots.splice(k, 1, ...parts);
  }

  let teeth: Tooth[] = [];
  let bound: { slot: Tooth; place: number; idx: number; fdi: number }[] = [];
  let place = new Map<Tooth, number>();
  let sgn = 0;
  const number = () => {
    teeth = slots.filter((s): s is Tooth => s.kind === 'tooth');
    // порядковое место каждого зуба (пустые места тоже занимают номера)
    place = new Map();
    let pos = 0;
    for (const s of slots) { if (s.kind === 'tooth') place.set(s, pos++); else pos += s.n; }
    bound = [];
    for (const an of anchorAt) {
      let slot = teeth.find((s) => an.i >= s.a && an.i <= s.b);
      if (!slot) {
        let sd = Math.round(2 / DS) + 1;
        for (const s of teeth) { const d = Math.min(Math.abs(an.i - s.a), Math.abs(an.i - s.b)); if (d < sd) { sd = d; slot = s; } }
      }
      if (!slot) continue;
      // два номера на одном найденном зубе — верим последнему отмеченному
      const dup = bound.findIndex((x) => x.slot === slot);
      if (dup >= 0) bound.splice(dup, 1);
      bound.push({ slot, place: place.get(slot)!, idx: fdiIndex(an.fdi), fdi: an.fdi });
    }
    // направление нумерации вдоль дуги — из отмеченных зубов
    let dir = 0;
    for (let i = 0; i < bound.length; i++) for (let j = i + 1; j < bound.length; j++) {
      dir += (bound[j].idx - bound[i].idx) * (bound[j].place - bound[i].place);
    }
    sgn = Math.sign(dir);
  };
  const idxOf = (s: Tooth) => {
    const mine = bound.find((x) => x.slot === s);
    if (mine) return mine.idx;
    const pl = place.get(s)!;
    const near = bound.reduce((x, y) => (Math.abs(y.place - pl) < Math.abs(x.place - pl) ? y : x));
    return near.idx + sgn * (pl - near.place);
  };

  const wExpOf = (s: Tooth) => {
    const idx = idxOf(s);
    return idx < 0 || idx > 15 ? 0 : (upper ? WIDTH_UP : WIDTH_LO)[fdiAt(idx, upper) % 10];
  };
  const splitSlot = (s: Tooth, k: number) => {
    slots.splice(slots.indexOf(s), 1, ...splitRange(m, s.a, s.b, k).map(([a, b]): Slot => ({ kind: 'tooth', a, b })));
  };
  // слишком широкий для своего номера кусок — сросшиеся соседи: делим и нумеруем заново
  for (let it = 0; it < 12; it++) {
    number();
    if (bound.length < 2 || !sgn) break;
    let changed = false;
    // между двумя отмеченными зубами число зубов известно точно (по номерам). Нижние резцы
    // стоят так тесно, что провалов плотности между ними нет: недостающих добираем, деля самый
    // широкий для своего номера кусок
    const byPlace = [...bound].sort((x, y) => x.place - y.place);
    for (let q = 0; q + 1 < byPlace.length && !changed; q++) {
      const A = byPlace[q], B = byPlace[q + 1];
      const need = Math.abs(B.idx - A.idx) - 1, have = B.place - A.place - 1;
      if (have >= need || A.slot === B.slot) continue;
      const between = teeth.filter((t) => place.get(t)! > A.place && place.get(t)! < B.place);
      let worst: Tooth | null = null, wr = 0;
      for (const t of between) { const e = wExpOf(t), r = e ? ((t.b - t.a) * DS) / e : 0; if (r > wr) { wr = r; worst = t; } }
      if (worst && wr >= 1.3) { splitSlot(worst, 2); changed = true; }
    }
    if (changed) continue;
    for (const s of teeth) {
      const idx = idxOf(s);
      if (idx < 0 || idx > 15) continue;
      const n = fdiAt(idx, upper) % 10;
      const wExp = (upper ? WIDTH_UP : WIDTH_LO)[n];
      const w = (s.b - s.a) * DS;
      if (w / wExp < 1.7) continue;
      const parts = splitRange(m, s.a, s.b, Math.max(2, Math.round(w / wExp)));
      // делим, только если между частями есть настоящий провал: иначе это просто широкий зуб или щель
      const peak = (x: number, y: number) => { let p = 0; for (let i = x; i <= y; i++) p = Math.max(p, m[i]); return p; };
      if (!parts.slice(1).every(([c], q) => m[c] < 0.85 * Math.min(peak(...parts[q]), peak(c, parts[q + 1][1])))) continue;
      slots.splice(slots.indexOf(s), 1, ...parts.map(([a, b]): Slot => ({ kind: 'tooth', a, b })));
      changed = true;
      break;
    }
    if (!changed) break;
  }
  // последний проход цикла мог поделить кусок — пересчитываем места и отметки
  number();
  // за крайними отмеченными зубами число зубов неизвестно: решаем для каждого куска «один зуб
  // или два сросшихся» так, чтобы ширины лучше всего легли на типичные (динамическое
  // программирование). Деление на два стоит небольшого штрафа — делим, только когда это
  // заметно лучше объясняет весь ряд до конца дуги
  if (bound.length >= 2 && sgn && outerSplits()) number();
  function outerSplits(): boolean {
    const byPlace = [...bound].sort((x, y) => x.place - y.place);
    const toSplit: { t: Tooth; side: number; own?: number }[] = [];
    for (const side of [-1, 1]) {
      const A = side < 0 ? byPlace[0] : byPlace[byPlace.length - 1];
      // кусок самого отмеченного зуба тоже может оказаться «двумя»: тогда отмеченный — внутренняя
      // половина (отметка должна в неё попасть), а внешняя — его сосед
      const own = anchorAt.find((x) => x.fdi === A.fdi)!;
      const mid = (A.slot.a + A.slot.b) / 2;
      const ownSplit = side < 0 ? own.i > mid : own.i < mid;
      const seq: Slot[] = [];
      for (let i = slots.indexOf(A.slot) + (ownSplit ? 0 : side); i >= 0 && i < slots.length; i += side) seq.push(slots[i]);
      const step = sgn * side;
      const W = upper ? WIDTH_UP : WIDTH_LO;
      const memo = new Map<string, { c: number; k: number[] }>();
      const best = (j: number, idx: number): { c: number; k: number[] } => {
        if (j >= seq.length) return { c: 0, k: [] };
        const key = j + ':' + idx;
        const hit = memo.get(key);
        if (hit) return hit;
        const sl = seq[j];
        let res: { c: number; k: number[] };
        if (sl.kind === 'gap') {
          const r = best(j + 1, idx + step * sl.n);
          res = { c: r.c, k: [0, ...r.k] };
        } else {
          const w = (sl.b - sl.a) * DS;
          res = { c: Infinity, k: [] };
          for (const k of [1, 2]) {
            if (k === 2 && w < 7) continue; // два зуба уже 7 мм не бывают
            let exp = 0, beyond = 0;
            for (let q = 0; q < k; q++) {
              const ix = idx + step * q;
              if (ix < 0 || ix > 15) beyond++; // за краем дуги (за восьмым зубом)
              else exp += W[fdiAt(ix, upper) % 10];
            }
            let c = beyond ? 0.5 * beyond : Math.log(w / exp) ** 2;
            if (k === 2) c += 0.12;
            const r = best(j + 1, idx + step * k);
            if (c + r.c < res.c) res = { c: c + r.c, k: [k, ...r.k] };
          }
        }
        memo.set(key, res);
        return res;
      };
      const plan = best(0, ownSplit ? A.idx : A.idx + step);
      plan.k.forEach((k, j) => { if (k === 2) toSplit.push({ t: seq[j] as Tooth, side, own: j === 0 && ownSplit ? own.i : undefined }); });
    }
    let any = false;
    for (const { t, side, own } of toSplit) {
      const parts = splitRange(m, t.a, t.b, 2);
      // кусок отмеченного зуба: разрез ищется по провалу плотности и может лечь по другую сторону
      // отметки — тогда отмеченный зуб стал бы внешней половиной, и номера дальше сдвинулись бы.
      // Внутренняя половина (к другим отметкам) — с большими индексами при side < 0; при равенстве
      // отметка относится к первому куску
      if (own !== undefined) { const c = parts[0][1]; if (side < 0 ? own <= c : own > c) continue; }
      slots.splice(slots.indexOf(t), 1, ...parts.map(([a, b]): Slot => ({ kind: 'tooth', a, b })));
      any = true;
    }
    return any;
  }
  if (bound.length < 2 || !sgn) return { ...empty, found: teeth.length, anchors: bound.length };

  // каждый зуб считаем от ближайшего отмеченного
  const best = new Map<number, { d: number; p: V3 }>();
  const zc = upper ? zOcc + 3.5 : zOcc - 3.5;
  for (const s of teeth) {
    const idx = idxOf(s);
    if (idx < 0 || idx > 15) continue;
    const mine = bound.find((x) => x.slot === s);
    const fdi = mine ? mine.fdi : fdiAt(idx, upper);
    const pl = place.get(s)!;
    const d = mine ? -1 : Math.min(...bound.map((x) => Math.abs(x.place - pl)));
    const mid = arch[Math.round((s.a + s.b) / 2)];
    const prev = best.get(fdi);
    if (!prev || d < prev.d) best.set(fdi, { d, p: [mid[0], mid[1], zc] });
  }
  const out = new Map<number, V3>();
  best.forEach((x, fdi) => out.set(fdi, x.p));
  return { teeth: out, found: teeth.length, anchors: bound.length };
}
