// Синтетический фантом челюстей для демо-режима.
// Это НЕ снимок человека: анатомия собрана из параметрических форм
// (коронки с буграми, корни, пульпа, периодонтальная щель), чтобы показать
// работу просмотрщика без чужих медицинских данных.
import { finalizeVolume, type Volume } from './volume';

// значения «как в HU»
const AIR = -1000, SOFT = 45, TRAB = 360, CORT = 1250, DENTIN = 1750, ENAMEL = 2650, PULP = 70;
const GUTTA = 3700, METAL = 3800, CERAMIC = 2900, NERVE = 40, PDL = 120;

const smooth = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

export type ToothState = 'ok' | 'filling' | 'rootcanal' | 'crown' | 'implant' | 'missing';
// FDI-номер → состояние в фантоме (история Rosson — лечение каналов, у нас это зуб 36)
export const PHANTOM_TEETH: Record<number, ToothState> = {
  36: 'rootcanal', 46: 'filling', 16: 'filling', 26: 'crown', 47: 'implant', 18: 'missing', 38: 'missing', 28: 'missing',
};

type Kind = 'incisor' | 'canine' | 'premolar' | 'molar';
interface Root { a: number; b: number; ra: number; rb: number; len: number } // смещение у верхушки (доли полуширины), радиусы (доли), длина (доля)
interface ToothDef {
  fdi: number; upper: boolean; n: number; kind: Kind;
  s: number; w: number; bl: number; crownH: number; rootL: number;
  tilt: number; distal: number; roots: Root[]; furcation: number;
}

// Размеры (мм): мезиодистальная ширина, щёчно-язычная, высота коронки, длина корня
const U_W = [0, 8.6, 6.6, 7.6, 7.0, 6.7, 10.4, 9.6, 8.8];
const L_W = [0, 5.3, 5.9, 6.9, 7.0, 7.1, 11.0, 10.4, 10.0];
const U_BL = [0, 7.0, 6.2, 8.1, 9.2, 9.0, 11.2, 11.0, 10.4];
const L_BL = [0, 5.8, 6.1, 7.6, 7.6, 8.1, 10.4, 10.1, 9.6];
const U_CH = [0, 10.6, 9.0, 10.2, 8.4, 7.6, 7.4, 7.0, 6.6];
const L_CH = [0, 9.0, 9.4, 10.8, 8.6, 8.0, 7.6, 7.2, 7.0];
const U_RL = [0, 13.2, 12.5, 16, 13.5, 13.5, 12.5, 12, 11];
const L_RL = [0, 12.5, 13.5, 16, 14.2, 14.5, 14, 13, 11];

const kindOf = (n: number): Kind => (n <= 2 ? 'incisor' : n === 3 ? 'canine' : n <= 5 ? 'premolar' : 'molar');

function rootsFor(upper: boolean, n: number): { roots: Root[]; furcation: number } {
  if (n >= 6) {
    if (upper) {
      // три корня: два щёчных и нёбный
      return { furcation: 0.3, roots: [
        { a: -0.55, b: 0.5, ra: 0.36, rb: 0.42, len: 0.92 },
        { a: 0.5, b: 0.5, ra: 0.34, rb: 0.4, len: 0.86 },
        { a: 0.05, b: -0.62, ra: 0.42, rb: 0.42, len: 1.0 },
      ] };
    }
    // нижний моляр: мезиальный и дистальный корни
    return { furcation: 0.27, roots: [
      { a: -0.62, b: 0, ra: 0.36, rb: 0.82, len: 1.0 },
      { a: 0.6, b: 0, ra: 0.34, rb: 0.78, len: 0.92 },
    ] };
  }
  if (upper && n === 4) {
    // первый верхний премоляр — щёчный и нёбный корни
    return { furcation: 0.55, roots: [
      { a: 0, b: 0.48, ra: 0.6, rb: 0.38, len: 1.0 },
      { a: 0, b: -0.48, ra: 0.6, rb: 0.38, len: 0.95 },
    ] };
  }
  return { furcation: 2, roots: [{ a: 0, b: 0, ra: 1, rb: 1, len: 1 }] };
}

export interface Phantom extends Volume {
  teeth: { fdi: number; pos: [number, number, number] }[];
  arch: { upper: [number, number][]; lower: [number, number][] };
}

const tick = () => new Promise<void>((r) => setTimeout(r, 0));

export async function makePhantom(quality: 'lite' | 'normal' = 'normal', onProgress?: (f: number) => void): Promise<Phantom> {
  const vox = quality === 'lite' ? 0.5 : 0.35;
  const W = 82, D = 74, H = 70; // мм — поле зрения как у «малого» КЛКТ
  const nx = Math.round(W / vox), ny = Math.round(D / vox), nz = Math.round(H / vox);
  const data = new Int16Array(nx * ny * nz);
  const zOcc = 35;
  const cx = W / 2;

  // Дуги: передняя точка спереди, моляры назад; нижняя на 2 мм позади (сагиттальное перекрытие)
  const archPt = (a: number, upper: boolean): [number, number] => {
    const half = upper ? 26.5 : 24;
    const depth = upper ? 42 : 39;
    const x = cx + (Math.sin(a * 1.3) / Math.sin(1.3)) * half;
    const y = (upper ? 12 : 14) + depth * Math.pow(Math.abs(a), 1.8);
    return [x, y];
  };
  const N = 200;
  const polyU: [number, number][] = [], polyL: [number, number][] = [];
  for (let i = 0; i <= N; i++) {
    const a = -1 + (2 * i) / N;
    polyU.push(archPt(a, true));
    polyL.push(archPt(a, false));
  }
  const cum = (p: [number, number][]) => {
    const c = [0];
    for (let i = 1; i < p.length; i++) c.push(c[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]));
    return c;
  };
  const cumU = cum(polyU), cumL = cum(polyL);

  // 2D-карты: длина по дуге S и знаковое расстояние D (снаружи дуги +) для каждой (x,y)
  const mapS = (poly: [number, number][], c: number[]) => {
    const S = new Float32Array(nx * ny), Dd = new Float32Array(nx * ny);
    for (let j = 0; j < ny; j++) {
      const y = (j + 0.5) * vox;
      for (let i = 0; i < nx; i++) {
        const x = (i + 0.5) * vox;
        let best = 1e9, bs = 0, bd = 0;
        for (let p = 0; p < poly.length - 1; p++) {
          const [ax, ay] = poly[p], [bx, by] = poly[p + 1];
          const ex = bx - ax, ey = by - ay;
          const l2 = ex * ex + ey * ey;
          let t = ((x - ax) * ex + (y - ay) * ey) / l2;
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          const qx = ax + ex * t - x, qy = ay + ey * t - y;
          const dd = qx * qx + qy * qy;
          if (dd < best) {
            best = dd;
            bs = c[p] + Math.sqrt(l2) * t;
            bd = Math.sign((x - ax) * ey - (y - ay) * ex) * Math.sqrt(dd);
          }
        }
        S[j * nx + i] = bs;
        Dd[j * nx + i] = bd;
      }
    }
    return { S, D: Dd };
  };
  const U = mapS(polyU, cumU);
  const L = mapS(polyL, cumL);
  const totU = cumU[cumU.length - 1], totL = cumL[cumL.length - 1];
  onProgress?.(0.08);
  await tick();

  // ---------- Расстановка зубов ----------
  const place = (upper: boolean): ToothDef[] => {
    const tot = upper ? totU : totL;
    const out: ToothDef[] = [];
    for (const side of [1, -1]) {
      // side = 1 — правая сторона пациента (начало дуги, меньший x)
      let s = tot / 2;
      for (let n = 1; n <= 8; n++) {
        const w = (upper ? U_W : L_W)[n];
        const centerS = s - side * (w / 2) * 0.97;
        s -= side * w * 0.97;
        const quadrant = upper ? (side === 1 ? 1 : 2) : side === 1 ? 4 : 3;
        const kind = kindOf(n);
        const { roots, furcation } = rootsFor(upper, n);
        out.push({
          fdi: quadrant * 10 + n, upper, n, kind, s: centerS, w,
          bl: (upper ? U_BL : L_BL)[n], crownH: (upper ? U_CH : L_CH)[n], rootL: (upper ? U_RL : L_RL)[n],
          // наклон: резцы наклонены коронкой вперёд, моляры почти вертикальны
          tilt: kind === 'incisor' ? (upper ? 0.32 : 0.22) : kind === 'canine' ? 0.16 : kind === 'premolar' ? 0.06 : 0.02,
          distal: -side, roots, furcation,
        });
      }
    }
    return out;
  };
  const upperTeeth = place(true);
  const lowerTeeth = place(false);

  // ---------- Кость, мягкие ткани, воздух ----------
  for (let k = 0; k < nz; k++) {
    const z = (k + 0.5) * vox;
    for (let j = 0; j < ny; j++) {
      const y = (j + 0.5) * vox;
      for (let i = 0; i < nx; i++) {
        const x = (i + 0.5) * vox;
        const m = j * nx + i;
        let v = AIR;

        // мягкие ткани: эллипсоид лица
        const fx = (x - cx) / 40, fy = (y - 42) / 37, fz = (z - 36) / 60;
        const face = fx * fx + fy * fy * (y < 24 ? 1.3 : 1) + fz * fz;
        const oral = Math.abs(z - zOcc) < 1.0 && L.D[m] < -3.5 && L.D[m] > -16;
        if (face < 1 && !oral) v = mix(SOFT, -80, smooth(0.85, 1, face) * 0.4);

        // ---- Нижняя челюсть ----
        const dl = L.D[m];
        const af = L.S[m] / totL;
        const front = 1 - Math.min(1, Math.abs(af - 0.5) * 2 / 0.38);
        const tipFade = Math.min(smooth(0.0, 0.05, af), smooth(1, 0.95, af));
        const crest = zOcc - (8.9 + 2.0 * front); // альвеолярный гребень ~1.5 мм ниже шейки зубов
        const bodyBot = zOcc - 33 + 3 * Math.cos((af - 0.5) * Math.PI);
        const halfT = 5.4 + 0.8 * (1 - front) - (z - bodyBot) * 0.035;
        if (tipFade > 0 && z > bodyBot - 1 && z < crest + 1 && Math.abs(dl) < halfT * 1.3) {
          const ry = (z - (crest + bodyBot) / 2) / ((crest - bodyBot) / 2);
          const rx = (dl + 0.6 * front) / halfT;
          const r = Math.pow(Math.pow(Math.abs(rx), 3.2) + Math.pow(Math.abs(ry), 3.2), 1 / 3.2);
          if (r < 1.04) {
            const edge = smooth(1.04, 0.97, r);
            let bone = mix(TRAB, CORT, smooth(0.76, 0.93, r));
            const canalZ = bodyBot + (crest - bodyBot) * 0.3;
            if (Math.hypot(dl * 0.85, z - canalZ) < 1.3 && front < 0.6) bone = NERVE + 140; // канал нижнечелюстного нерва
            v = mix(v, bone, edge);
          }
        }
        // ветви нижней челюсти
        if (Math.abs(af - 0.5) > 0.465 && z > bodyBot + 3 && z < zOcc + 22 && Math.abs(dl) < 3.6) {
          v = Math.max(v, mix(TRAB, CORT, smooth(0.45, 0.9, Math.abs(dl) / 3.6)));
        }

        // ---- Верхняя челюсть ----
        const du = U.D[m];
        const au = U.S[m] / totU;
        const frontU = 1 - Math.min(1, Math.abs(au - 0.5) * 2 / 0.38);
        const crestU = zOcc + 8.2 + 3.2 * frontU;
        const maxTop = zOcc + 25 + 3 * frontU;
        if (z > crestU - 1 && z < maxTop && au > 0.02 && au < 0.98) {
          const halfU = 6.6 + 0.8 * (1 - frontU) + (z - crestU) * 0.09;
          const rx = (du + 0.8 * frontU) / halfU;
          const ry = (z - (crestU + maxTop) / 2) / ((maxTop - crestU) / 2);
          // сверху — скруглённый свод, снизу — плоский гребень
          const pe = ry > 0 ? 2 : 3;
          const r = Math.pow(Math.pow(Math.abs(rx), pe) + Math.pow(Math.abs(ry), pe), 1 / pe);
          if (r < 1.03) v = mix(v, mix(TRAB * 0.95, CORT * 0.92, smooth(0.78, 0.95, r)), smooth(1.03, 0.97, r));
        }

        data[(k * ny + j) * nx + i] = v;
      }
    }
    if (k % 24 === 0) { onProgress?.(0.08 + 0.42 * (k / nz)); await tick(); }
  }

  // ---------- Зубы ----------
  const teethPos: { fdi: number; pos: [number, number, number] }[] = [];
  const all = [...upperTeeth, ...lowerTeeth];
  let done = 0;
  for (const t of all) {
    const state = PHANTOM_TEETH[t.fdi] ?? 'ok';
    done++;
    if (state === 'missing') continue;
    drawTooth(t, state);
    if (done % 4 === 0) { onProgress?.(0.5 + 0.4 * (done / all.length)); await tick(); }
  }

  function drawTooth(t: ToothDef, state: ToothState) {
    const M = t.upper ? U : L;
    const dir = t.upper ? 1 : -1; // направление к корню
    // верхние резцы перекрывают нижние на ~1.8 мм (вертикальное перекрытие)
    const overbite = t.upper && t.n <= 3 ? 1.8 : 0;
    const zCej = zOcc + dir * (t.crownH + 0.3) - (t.upper ? overbite : 0);
    const hwMD0 = t.w / 2, hwBL0 = t.bl / 2;

    // профиль коронки по высоте: t01 = 0 у шейки, 1 у жевательной поверхности
    const crownMD = (t01: number) => {
      if (t.kind === 'incisor') return hwMD0 * (0.68 + 0.32 * smooth(0, 0.75, t01));
      if (t.kind === 'canine') return hwMD0 * (0.72 + 0.28 * Math.sin(Math.PI * Math.min(1, 0.25 + t01 * 0.8)));
      return hwMD0 * (0.76 + 0.24 * Math.sin(Math.PI * Math.min(1, 0.18 + t01 * 0.78)));
    };
    const crownBL = (t01: number) => {
      if (t.kind === 'incisor') return hwBL0 * (1 - 0.78 * Math.pow(t01, 1.25));
      if (t.kind === 'canine') return hwBL0 * (1 - 0.5 * Math.pow(t01, 1.5));
      return hwBL0 * (0.84 + 0.16 * Math.sin(Math.PI * Math.min(1, 0.2 + t01 * 0.7)));
    };
    // рельеф жевательной поверхности: 1 — вершина бугра
    const cusps = (an: number, bn: number) => {
      const g = (ca: number, cb: number, s: number) => Math.exp(-((an - ca) ** 2 + (bn - cb) ** 2) / (s * s));
      switch (t.kind) {
        case 'incisor': return 1 - 0.05 * an * an;
        case 'canine': return 1 - 0.3 * Math.pow(Math.abs(an), 1.3);
        case 'premolar': return Math.max(g(0, 0.42, 0.55), 0.82 * g(0, -0.45, 0.5));
        case 'molar': return Math.max(g(-0.45, 0.45, 0.48), g(0.45, 0.45, 0.48), 0.92 * g(-0.45, -0.45, 0.48), 0.92 * g(0.45, -0.45, 0.48), t.upper ? 0 : 0.7 * g(0.75, 0.2, 0.35));
      }
    };
    const cuspDepth = t.kind === 'molar' ? 2.3 : t.kind === 'premolar' ? 2.2 : 0;

    // точки дуги рядом с зубом (с запасом на наклон корня)
    const reachMD = hwMD0 * 1.25 + 1.5, reachBL = hwBL0 + t.tilt * t.rootL + 2;
    const pix: number[] = [];
    let px = 0, py = 0, cnt = 0;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const m = j * nx + i;
      const a = M.S[m] - t.s, b = M.D[m];
      if (Math.abs(a) < reachMD && Math.abs(b) < reachBL) pix.push(m);
      if (Math.abs(a) < 0.5 && Math.abs(b) < 0.5) { px += i; py += j; cnt++; }
    }
    if (cnt) teethPos.push({ fdi: t.fdi, pos: [(px / cnt + 0.5) * vox, (py / cnt + 0.5) * vox, zCej - dir * t.crownH * 0.45] });

    const zA = zCej - dir * (t.crownH + 0.5), zB = zCej + dir * (t.rootL + 1.5);
    const k0 = Math.max(0, Math.floor(Math.min(zA, zB) / vox)), k1 = Math.min(nz - 1, Math.ceil(Math.max(zA, zB) / vox));
    const hwMDc = crownMD(0), hwBLc = crownBL(0);

    for (let k = k0; k <= k1; k++) {
      const z = (k + 0.5) * vox;
      const h = (z - zCej) * dir; // < 0 — коронка, > 0 — корень
      const base = k * nx * ny;
      for (const m of pix) {
        const a = M.S[m] - t.s;
        const b = M.D[m] + t.tilt * h; // ось зуба наклонена
        let val: number | null = null;
        const cur = data[base + m];

        if (state === 'implant' && h > -0.8) {
          // титановый винт с резьбой, без периодонтальной щели
          const len = t.rootL * 0.85;
          if (h < len) {
            const rr = Math.hypot(a, b);
            const core = 2.0 * (1 - 0.25 * Math.pow(h / len, 3));
            const thread = core + 0.35 * (0.5 + 0.5 * Math.sin(h * 5.5));
            if (rr < thread && Math.hypot(rr, Math.max(0, h - len + 1.5)) < thread + 0.01) val = METAL;
          }
        } else if (h <= 0) {
          // ---- коронка ----
          const ch = -h;
          const t01 = ch / t.crownH;
          if (t01 > 1.05) continue;
          const hm = crownMD(Math.min(1, t01)), hb = crownBL(Math.min(1, t01));
          const an = a / hm, bn = b / hb;
          const pe = t.kind === 'molar' ? 2.8 : t.kind === 'premolar' ? 2.5 : 2.2;
          const r = Math.pow(Math.pow(Math.abs(an), pe) + Math.pow(Math.abs(bn), pe), 1 / pe);
          if (r > 1) continue;
          const top = t.crownH - cuspDepth * (1 - cusps(an, bn)) - (t.kind === 'canine' ? t.crownH * 0.3 * (1 - cusps(an, bn)) : 0);
          if (ch > top) continue;
          const toSide = (1 - r) * Math.min(hm, hb);
          const toTop = top - ch;
          const depth = Math.min(toSide, toTop);
          const enamelT = (t.kind === 'molar' ? 1.4 : 1.1) * smooth(0, 0.3, t01);
          val = depth < enamelT ? ENAMEL : DENTIN;
          // пульповая камера с рогами под буграми
          const pulpTop = t.kind === 'incisor' ? 0.55 : 0.38 + 0.18 * cusps(an * 1.4, bn * 1.4);
          if (r < (t.kind === 'incisor' ? 0.28 : 0.4) && t01 < pulpTop) val = PULP;
          if (state === 'crown') val = depth < 0.7 ? METAL * 0.82 : depth < 1.3 ? CERAMIC * 0.6 : DENTIN;
          if (state === 'filling' && toTop < 2.4 && r < 0.55) val = METAL;
          if (state === 'rootcanal') {
            if (toTop < 2.8 && r < 0.6) val = CERAMIC * 0.75; // пломба в коронке
            else if (r < 0.4 && t01 < pulpTop) val = GUTTA;
          }
        } else {
          // ---- корни ----
          const hl = h / t.rootL;
          let inside = false, canal = false;
          let nearest = 9; // нормированное расстояние до ближайшего корня
          let nearestR = 1;
          const trunk = hl < t.furcation;
          for (const rt of t.roots) {
            if (hl > rt.len) {
              // за верхушкой — только для щели и пластинки
              const over = (hl - rt.len) * t.rootL;
              if (over < 1.2) { nearest = Math.min(nearest, 1 + over / 0.8); }
              continue;
            }
            const split = t.roots.length > 1 ? smooth(t.furcation * 0.6, t.furcation + 0.15, hl) : 0;
            const curve = t.distal * 0.9 * hl * hl; // корни слегка загнуты дистально
            const ca = (rt.a * hwMDc * 0.55) * split + curve;
            const cb = (rt.b * hwBLc * 0.55) * split;
            const taper = 1 - 0.82 * Math.pow(hl / rt.len, 1.5);
            const ra = hwMDc * 0.92 * taper * mix(1, rt.ra, split);
            const rb = hwBLc * 0.92 * taper * mix(1, rt.rb, split);
            const rr = Math.hypot((a - ca) / Math.max(0.3, ra), (b - cb) / Math.max(0.3, rb));
            if (rr < 1) inside = true;
            const canalMm = state === 'rootcanal' ? Math.max(0.7, Math.min(ra, rb) * 0.32) : Math.max(0.42, Math.min(ra, rb) * 0.22);
            const canalR = Math.min(0.55, canalMm / Math.max(0.3, Math.min(ra, rb)));
            if (rr < canalR && hl < rt.len * 0.97) canal = true;
            if (rr < nearest) { nearest = rr; nearestR = Math.min(ra, rb); }
          }
          if (trunk && !inside) {
            const rr = Math.hypot(a / (hwMDc * 0.92), b / (hwBLc * 0.92));
            if (rr < 1) inside = true;
            if (rr < 0.3) canal = true;
          }
          if (inside) {
            val = canal ? (state === 'rootcanal' ? GUTTA : PULP + 140) : DENTIN * 0.93;
          } else if (cur > 200 && cur < 1500 && h > 1.2) {
            // периодонтальная щель и кортикальная пластинка лунки
            const dmm = (nearest - 1) * nearestR;
            if (dmm < 0.3) val = PDL;
            else if (dmm < 0.75) val = Math.max(cur, CORT * 0.95);
          }
        }
        if (val !== null) data[base + m] = val;
      }
    }
  }

  // Лёгкий шум и сглаживание — чтобы срезы выглядели «как снимок», а 3D было чистым
  const rand = mulberry32(7);
  const noise = new Float32Array(4096);
  for (let i = 0; i < noise.length; i++) noise[i] = (rand() - 0.5) * 2;
  for (let p = 0; p < data.length; p++) {
    const nv = noise[(p * 2654435761) & 4095];
    data[p] = Math.max(-1024, Math.min(4000, data[p] + nv * (data[p] > 200 ? 22 : 12)));
  }
  blur3(data, nx, ny, nz);
  onProgress?.(1);

  const vol = finalizeVolume(data, [nx, ny, nz], [vox, vox, vox], true, {
    synthetic: true,
    modality: 'CT',
    manufacturer: 'Jawview',
    model: 'Демо-фантом',
    studyUid: 'tish-demo-phantom-v2',
    fileCount: 0,
    warnings: [],
  });
  return {
    ...vol,
    teeth: teethPos,
    arch: {
      upper: [-0.95, -0.6, -0.3, 0, 0.3, 0.6, 0.95].map((a) => archPt(a, true)),
      lower: [-0.95, -0.6, -0.3, 0, 0.3, 0.6, 0.95].map((a) => archPt(a, false)),
    },
  };
}

/** Простое сглаживание 1-2-1 по трём осям */
function blur3(d: Int16Array, nx: number, ny: number, nz: number) {
  const tmp = new Float32Array(Math.max(nx, ny, nz));
  const pass = (n: number, stride: number, count: number, base: (c: number) => number) => {
    for (let c = 0; c < count; c++) {
      const b = base(c);
      for (let t = 0; t < n; t++) tmp[t] = d[b + t * stride];
      for (let t = 1; t < n - 1; t++) d[b + t * stride] = (tmp[t - 1] + 2 * tmp[t] + tmp[t + 1]) / 4;
    }
  };
  pass(nx, 1, ny * nz, (c) => c * nx);
  pass(ny, nx, nx * nz, (c) => (c % nx) + Math.floor(c / nx) * nx * ny);
  pass(nz, nx * ny, nx * ny, (c) => c);
}

function mulberry32(a: number) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
