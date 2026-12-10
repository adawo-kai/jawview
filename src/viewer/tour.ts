// Экскурсия по просмотрщику: показывается один раз, при первом открытии снимка.
// Повторить можно из вкладки «Гид». Пройдена или пропущена — запоминаем в localStorage.
import { t } from '../shared/i18n';

export interface TourStep {
  /** Что подсветить; если элемента не видно — шаг пропускается */
  target: () => HTMLElement | null;
  text: string; // ключ строки
  /** Подготовить экран перед шагом (открыть вкладку, сменить вид) */
  before?: () => void;
}

const KEY = 'tish:tour:v1';
export const tourSeen = (key = KEY) => {
  try { return localStorage.getItem(key) === '1'; } catch { return true; }
};
const markSeen = (key: string) => { try { localStorage.setItem(key, '1'); } catch { /* ignore */ } };

let active: { close: () => void } | null = null;

export function startTour(steps: TourStep[], onEnd?: () => void, key = KEY) {
  active?.close();
  const root = document.createElement('div');
  root.className = 'tour';
  root.innerHTML = `
    <div class="tour-spot" aria-hidden="true"></div>
    <div class="tour-card" role="dialog" aria-modal="false" aria-labelledby="tourText">
      <p class="tour-count"></p>
      <p class="tour-text" id="tourText"></p>
      <div class="tour-btns">
        <button type="button" class="btn btn-link btn-sm" data-act="skip"></button>
        <span></span>
        <button type="button" class="btn btn-ghost btn-sm" data-act="back"></button>
        <button type="button" class="btn btn-primary btn-sm" data-act="next"></button>
      </div>
    </div>`;
  document.body.appendChild(root);
  const spot = root.querySelector<HTMLElement>('.tour-spot')!;
  const card = root.querySelector<HTMLElement>('.tour-card')!;
  const btn = (a: string) => root.querySelector<HTMLButtonElement>(`[data-act="${a}"]`)!;
  let i = 0;
  let target: HTMLElement | null = null;

  const visible = (el: HTMLElement | null) => !!el && el.getClientRects().length > 0 && el.getBoundingClientRect().width > 0;

  const place = () => {
    if (!target) return;
    const r = target.getBoundingClientRect();
    const pad = 6;
    spot.style.left = `${r.left - pad}px`;
    spot.style.top = `${r.top - pad}px`;
    spot.style.width = `${r.width + pad * 2}px`;
    spot.style.height = `${r.height + pad * 2}px`;
    // карточка: снизу, сверху, слева или справа от цели — где помещается
    const cw = card.offsetWidth, ch = card.offsetHeight, W = innerWidth, H = innerHeight, m = 12;
    let x: number, y: number;
    if (r.bottom + m + ch < H) { y = r.bottom + m; x = r.left + r.width / 2 - cw / 2; }
    else if (r.top - m - ch > 0) { y = r.top - m - ch; x = r.left + r.width / 2 - cw / 2; }
    else if (r.left - m - cw > 0) { x = r.left - m - cw; y = r.top + r.height / 2 - ch / 2; }
    else if (r.right + m + cw < W) { x = r.right + m; y = r.top + r.height / 2 - ch / 2; }
    else { x = W / 2 - cw / 2; y = H - ch - m; } // цель на весь экран — карточка внизу поверх
    card.style.left = `${Math.max(m, Math.min(W - cw - m, x))}px`;
    card.style.top = `${Math.max(m, Math.min(H - ch - m, y))}px`;
  };

  const show = (n: number, dir: 1 | -1) => {
    while (n >= 0 && n < steps.length) {
      steps[n].before?.();
      const el = steps[n].target();
      if (visible(el)) { target = el; break; }
      n += dir;
    }
    if (n < 0) n = 0;
    if (n >= steps.length) return close(true);
    i = n;
    root.querySelector('.tour-count')!.textContent = t('tour.count', { n: i + 1, total: steps.length });
    root.querySelector('.tour-text')!.textContent = t(steps[i].text);
    btn('skip').textContent = t('tour.skip');
    btn('back').textContent = t('tour.back');
    btn('back').hidden = i === 0;
    btn('next').textContent = t(i === steps.length - 1 ? 'tour.done' : 'tour.next');
    target!.scrollIntoView({ block: 'nearest' });
    requestAnimationFrame(place);
    btn('next').focus({ preventScroll: true });
  };

  const close = (done: boolean) => {
    markSeen(key);
    removeEventListener('resize', place);
    removeEventListener('keydown', onKey, true);
    clearInterval(timer);
    root.remove();
    active = null;
    if (done) onEnd?.();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') { e.stopPropagation(); close(false); }
    else if (e.key === 'ArrowRight' || e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); show(i + 1, 1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); show(i - 1, -1); }
  };
  btn('skip').onclick = () => close(false);
  btn('back').onclick = () => show(i - 1, -1);
  btn('next').onclick = () => show(i + 1, 1);
  addEventListener('resize', place);
  addEventListener('keydown', onKey, true);
  // панель может прокручиваться и меняться — держим подсветку на месте
  const timer = window.setInterval(place, 250);
  active = { close: () => close(false) };
  show(0, 1);
}
