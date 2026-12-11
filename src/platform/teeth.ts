// Карта зубов (FDI): две дуги, как у врача в карте. Пациент отмечает, что беспокоит, врач
// выбирает зубы для диагноза. Зубы — кнопки с клавиатуры (Enter / пробел).
import { svg } from './dom';
import { t } from '../shared/i18n';
import { status, toothName } from './labels';
import type { MarkStatus } from './store';

// ширина зуба по типу (1 — центральный резец … 8 — зуб мудрости)
const W = [0, 17, 14, 15, 15, 15, 21, 20, 19];
const GAP = 3, CX = 180;
const xOf = (n: number) => { let x = GAP / 2; for (let i = 1; i < n; i++) x += W[i] + GAP; return x; };

export interface ChartOpts {
  marks?: Map<number, MarkStatus>;
  selected?: Set<number>;
  onPick?: (fdi: number) => void;
  label: string;
}

export function toothChart(o: ChartOpts) {
  const root = svg('svg', { viewBox: '0 0 360 236', class: 'tchart', role: o.onPick ? 'group' : 'img', 'aria-label': o.label });
  for (const q of [1, 2, 3, 4]) {
    const upper = q <= 2, right = q === 1 || q === 4; // правая сторона пациента — слева на карте
    for (let n = 1; n <= 8; n++) {
      const fdi = q * 10 + n, w = W[n], hgt = n >= 6 ? 40 : 36;
      const off = xOf(n);
      const x = right ? CX - off - w : CX + off;
      const dx = Math.abs(x + w / 2 - CX) / 175;
      const lift = 46 * dx * dx; // дуга: передние зубы дальше от середины карты
      const y = upper ? 14 + lift : 236 - 14 - hgt - lift;
      const st = o.marks?.get(fdi);
      const sel = o.selected?.has(fdi);
      const g = svg('g', {
        class: `tt${st ? ` st-${st}` : ''}${sel ? ' sel' : ''}`,
        'data-fdi': fdi,
        ...(o.onPick ? { 'data-k': `t-${o.label}-${fdi}` } : {}),
        ...(o.onPick ? { role: 'button', tabindex: 0, 'aria-pressed': sel ? 'true' : 'false' } : {}),
        'aria-label': `${toothName(fdi)}${st ? `: ${status(st)}` : ''}`,
      },
      svg('rect', { x, y, width: w, height: hgt, rx: n <= 3 ? 7 : 6 }),
      svg('text', { x: x + w / 2, y: upper ? y + hgt + 12 : y - 5, 'text-anchor': 'middle' }, String(fdi)));
      if (o.onPick) {
        const pick = () => o.onPick!(fdi);
        g.addEventListener('click', pick);
        g.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } });
      }
      root.append(g);
    }
  }
  root.append(svg('text', { x: 6, y: 118, class: 'side' }, t('pl.sideR')), svg('text', { x: 354, y: 118, class: 'side', 'text-anchor': 'end' }, t('pl.sideL')));
  return root;
}
