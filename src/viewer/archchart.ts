// Схема зубного ряда (вид сверху на дугу): в помощнике — выбрать сторону и зуб пальцем,
// в отчёте — где отметки. Передние зубы внизу, правая сторона человека — слева, как на 3D-модели спереди.

export type Zone = 'r' | 'f' | 'l';

export interface ArchOpts {
  upper: boolean;
  /** zones — нажимается сторона; teeth — нажимается зуб; static — только картинка */
  mode: 'zones' | 'teeth' | 'static';
  /** в режиме teeth: какая сторона выбрана (её зубы ярче) */
  zone?: Zone;
  /** статус отметки зуба (pain, question, …) — цвет зуба */
  status?: (fdi: number) => string | undefined;
  /** зуба нет на снимке — пунктир, не нажимается */
  absent?: (fdi: number) => boolean;
  /** подпись для чтения с экрана и подсказки */
  label?: (fdi: number) => string;
  /** номера зубов (для врача) */
  numbers?: boolean;
  /** передние зубы сверху (нижняя челюсть на листе отчёта) */
  flip?: boolean;
  /** подписи сторон */
  sides?: { r: string; f: string; l: string };
}

// ширина зуба вдоль дуги и толщина поперёк, мм (средние значения)
const UPPER_W = [8.5, 6.5, 7.6, 7, 6.6, 10.2, 9.2, 8.6];
const LOWER_W = [5.2, 5.8, 6.9, 7, 7.2, 11, 10.4, 10];
const DEPTH = [7, 6.4, 8, 8.8, 8.8, 10.6, 10.2, 9.8];

export const zoneOfFdi = (fdi: number): Zone => {
  const q = Math.floor(fdi / 10), k = fdi % 10;
  if (k <= 3) return 'f';
  return q === 1 || q === 4 ? 'r' : 'l';
};

interface Placed { k: number; x: number; y: number; ang: number; w: number; d: number }

/** Положение 8 зубов одной половины дуги: от середины назад */
function place(upper: boolean): Placed[] {
  const W = upper ? UPPER_W : LOWER_W;
  const a = upper ? 23.5 : 21, b = upper ? 25 : 23;
  // четверть эллипса (передняя часть дуги), дальше — почти прямая, чуть расходится наружу
  const N = 400, pts: [number, number][] = [], len: number[] = [0];
  for (let i = 0; i <= N; i++) {
    const th = (i / N) * (Math.PI / 2);
    pts.push([a * Math.sin(th), b * (1 - Math.cos(th))]);
    if (i) len.push(len[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  }
  const Lq = len[N];
  const tilt = (7 * Math.PI) / 180, dir: [number, number] = [Math.sin(tilt), Math.cos(tilt)];
  const at = (s: number): { x: number; y: number; ang: number } => {
    if (s >= Lq) return { x: a + dir[0] * (s - Lq), y: b + dir[1] * (s - Lq), ang: Math.atan2(dir[1], dir[0]) };
    let i = 1;
    while (i < N && len[i] < s) i++;
    const f = (s - len[i - 1]) / (len[i] - len[i - 1] || 1);
    const x = pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * f, y = pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * f;
    return { x, y, ang: Math.atan2(pts[i][1] - pts[i - 1][1], pts[i][0] - pts[i - 1][0]) };
  };
  const out: Placed[] = [];
  let s = 0.35;
  W.forEach((w, i) => {
    const p = at(s + w / 2);
    out.push({ k: i + 1, ...p, w: w - 0.5, d: DEPTH[i] * (upper ? 1 : 0.94) });
    s += w + 0.35;
  });
  return out;
}
const CACHE = { up: place(true), down: place(false) };

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export function archSvg(o: ArchOpts): string {
  const P = o.upper ? CACHE.up : CACHE.down;
  const qR = o.upper ? 1 : 4, qL = o.upper ? 2 : 3;
  const top = 60; // y в SVG = top - y дуги: передние зубы внизу
  const teeth: { fdi: number; cx: number; cy: number; svg: string }[] = [];
  for (const side of [-1, 1]) {
    const q = side < 0 ? qR : qL;
    for (const p of P) {
      const fdi = q * 10 + p.k;
      const cx = side * p.x, cy = o.flip ? p.y + 2 : top - p.y;
      // зуб повёрнут по касательной к дуге (правая половина — зеркально)
      const a0 = side < 0 ? (p.ang * 180) / Math.PI : (-p.ang * 180) / Math.PI;
      const angle = o.flip ? -a0 : a0;
      const r = Math.min(p.w, p.d) * (p.k <= 2 ? 0.45 : p.k === 3 ? 0.5 : 0.32);
      const st = o.status?.(fdi);
      const absent = o.absent?.(fdi) ?? false;
      const zone = zoneOfFdi(fdi);
      const dim = o.mode === 'teeth' && o.zone && zone !== o.zone;
      const cls = ['tooth', st ? `st-${String(st).replace(/[^a-z]/g, '')}` : '', absent ? 'absent' : '', dim ? 'dim' : ''].filter(Boolean).join(' ');
      const name = o.label?.(fdi) ?? String(fdi);
      const shape = `<rect x="${(-p.w / 2).toFixed(2)}" y="${(-p.d / 2).toFixed(2)}" width="${p.w.toFixed(2)}" height="${p.d.toFixed(2)}" rx="${r.toFixed(2)}" transform="translate(${cx.toFixed(2)} ${cy.toFixed(2)}) rotate(${angle.toFixed(1)})"/>`;
      const num = o.numbers ? `<text x="${cx.toFixed(2)}" y="${(cy + 1.3).toFixed(2)}">${fdi}</text>` : '';
      const mark = st && st !== 'note' && !o.numbers ? `<circle class="mk" cx="${cx.toFixed(2)}" cy="${cy.toFixed(2)}" r="1.9"/>` : '';
      // зуба нет на снимке — его всё равно можно выбрать (удалили, болит десна, нужен имплант)
      const interactive = o.mode === 'teeth';
      teeth.push({
        fdi, cx, cy,
        svg: interactive
          ? `<g class="${cls}" data-fdi="${fdi}" role="button" tabindex="0" aria-label="${esc(name)}"><title>${esc(name)}</title>${shape}${num}${mark}</g>`
          : `<g class="${cls}" data-fdi="${fdi}"${o.mode === 'static' ? '' : ` aria-hidden="true"`}>${shape}${num}${mark}</g>`,
      });
    }
  }
  let body = '';
  if (o.mode === 'zones') {
    const group = (z: Zone, label: string, tx: number, ty: number, anchor: string) => {
      const zt = teeth.filter((t) => zoneOfFdi(t.fdi) === z);
      // невидимая область нажатия: зубы стороны и её подпись, чтобы не промахнуться пальцем
      const xs = zt.map((t) => t.cx), ys = zt.map((t) => t.cy);
      const tw = label.length * 3.2;
      const x0 = Math.min(...xs, anchor === 'end' ? tx - tw : anchor === 'middle' ? tx - tw / 2 : tx) - 6;
      const x1 = Math.max(...xs, anchor === 'start' ? tx + tw : anchor === 'middle' ? tx + tw / 2 : tx) + 6;
      const y0 = Math.min(...ys, ty - 6) - 6, y1 = Math.max(...ys, ty) + 6;
      return `<g class="zone" data-zone="${z}" role="button" tabindex="0" aria-label="${esc(label)}"><rect class="hit" x="${x0.toFixed(1)}" y="${y0.toFixed(1)}" width="${(x1 - x0).toFixed(1)}" height="${(y1 - y0).toFixed(1)}"/>${zt.map((t) => t.svg).join('')}<text class="zone-label" x="${tx}" y="${ty}" text-anchor="${anchor}">${esc(label)}</text></g>`;
    };
    body = group('r', o.sides?.r ?? '', -31, 26, 'end') + group('f', o.sides?.f ?? '', 0, top + 13, 'middle') + group('l', o.sides?.l ?? '', 31, 26, 'start');
  } else {
    body = teeth.map((t) => t.svg).join('');
    if (o.sides) body += `<text class="side-label" x="-25" y="${top - 64}" text-anchor="end">${esc(o.sides.r)}</text><text class="side-label" x="25" y="${top - 64}" text-anchor="start">${esc(o.sides.l)}</text>`;
  }
  const vb = o.mode === 'zones' ? '-58 -4 116 80' : o.flip ? '-50 -2 100 72' : '-50 -10 100 72';
  return `<svg class="arch arch-${o.mode}${o.upper ? ' arch-up' : ' arch-down'}" viewBox="${vb}" xmlns="http://www.w3.org/2000/svg">${body}</svg>`;
}
