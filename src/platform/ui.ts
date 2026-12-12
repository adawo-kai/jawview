// Общие куски интерфейса кабинета пациента и приложения клиники: поля с черновиками, ошибки,
// всплывающие сообщения, диалоги, аватары, время, файлы. Всё собирается через h() — текст людей
// попадает на страницу только как текст.
import { LANGS, lang, setLang, t } from '../shared/i18n';
import { $, KY_INTL, LOCALE, day, h, kyAgo } from './dom';
import { icon } from './icons';
import { seedText } from './strings';
import { FormError, localDate } from './store';

/** Демо-данные хранятся по-русски — показываем на языке страницы; введённое людьми — как есть */
export const L = (s: string) => seedText(s, lang());

// ---------- Черновики: всё, что человек ввёл, переживает перерисовку ----------
export const drafts = new Map<string, string>();
export const draft = (id: string) => drafts.get(id) ?? '';
export const clearDrafts = (...ids: string[]) => ids.forEach((i) => drafts.delete(i));
/** Забыть черновики по началу имени: «m-» — всё, что относилось к пациенту */
export const clearDraftsLike = (prefix: string) => [...drafts.keys()].forEach((k) => { if (k.startsWith(prefix)) drafts.delete(k); });

type Attrs = Record<string, string | number | boolean | undefined | null | EventListener>;

export function input(id: string, attrs: Attrs = {}, init = '') {
  const el = h('input', { id, name: id, ...attrs });
  el.value = drafts.has(id) ? drafts.get(id)! : init;
  el.addEventListener('input', () => drafts.set(id, el.value));
  return el;
}
/** Многострочное поле, которое растёт вместе с текстом (до max-height из CSS) */
export function area(id: string, attrs: Attrs = {}, init = '') {
  const el = h('textarea', { id, name: id, ...attrs });
  el.value = drafts.has(id) ? drafts.get(id)! : init;
  const fit = () => { if (!el.isConnected) return; el.style.height = 'auto'; el.style.height = `${el.scrollHeight + 2}px`; };
  el.addEventListener('input', () => { drafts.set(id, el.value); fit(); });
  requestAnimationFrame(fit);
  return el;
}
export function select(id: string, options: [string, string][], init?: string, attrs: Attrs = {}) {
  const el = h('select', { id, name: id, ...attrs }, options.map(([v, l]) => h('option', { value: v }, l)));
  const want = drafts.get(id) ?? init ?? options[0]?.[0] ?? '';
  el.value = options.some(([v]) => v === want) ? want : options[0]?.[0] ?? '';
  el.addEventListener('change', () => drafts.set(id, el.value));
  return el;
}
export function checkbox(id: string, label: string, init = false, hint?: string) {
  const box = h('input', { id, name: id, type: 'checkbox', ...(hint ? { 'aria-describedby': `${id}-h` } : {}) });
  box.checked = drafts.has(id) ? drafts.get(id) === '1' : init;
  box.addEventListener('change', () => drafts.set(id, box.checked ? '1' : '0'));
  return h('div', { class: 'chk' }, box, h('label', { for: id }, label), hint ? h('small', { id: `${id}-h`, class: 'fld-h' }, hint) : null);
}
export const checked = (id: string) => ($(id) as HTMLInputElement | null)?.checked ?? drafts.get(id) === '1';
/** Выбор одного из нескольких: радиокнопки в рамке */
export function radios(name: string, legend: string, options: [string, string, string?][], value: string, onPick: (v: string) => void) {
  return h('fieldset', { class: 'radios' }, h('legend', {}, legend), options.map(([v, label, hint]) => {
    const id = `${name}-${v}`;
    const r = h('input', { type: 'radio', id, name, value: v, onchange: () => onPick(v) });
    r.checked = v === value;
    return h('div', { class: 'radio' }, r, h('label', { for: id }, h('span', {}, label), hint ? h('small', {}, hint) : null));
  }));
}

/** Поле с подписью и подсказкой: подсказка связана с полем через aria-describedby */
export function field(label: string, control: HTMLElement, hint?: string, extra?: Node | null) {
  const id = control.id;
  if (hint && id) control.setAttribute('aria-describedby', `${id}-h`);
  return h('div', { class: 'fld' },
    h('label', { class: 'fld-l', for: id || undefined }, label),
    control,
    hint ? h('small', { class: 'fld-h', id: id ? `${id}-h` : undefined }, hint) : null,
    extra ?? null);
}

// ---------- Ошибки форм: хранятся, пока человек их не исправит, и переживают перерисовку ----------
const errs = new Map<string, string>();
export const errBox = (id: string) => h('p', { class: 'err', id, role: 'alert', hidden: !errs.has(id) }, errs.get(id) ?? '');
export function showErr(id: string, text: string) {
  errs.set(id, text);
  const e = $(id);
  if (e) { e.textContent = text; e.hidden = false; }
}
export function clearErr(...ids: string[]) { for (const id of ids) { errs.delete(id); const e = $(id); if (e) e.hidden = true; } }
export const clearAllErrs = () => errs.clear();
export const errText = (e: unknown) => t(e instanceof FormError ? `pl.err.${e.code}` : 'pl.err.other');

// ---------- Всплывающие сообщения ----------
let toasts: HTMLElement | null = null;
export function toast(text: string, o: { action?: [string, () => void]; kind?: 'ok' | 'info' | 'err' } = {}) {
  if (!toasts?.isConnected) { toasts = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' }); document.body.append(toasts); }
  const el = h('div', { class: `toast t-${o.kind ?? 'info'}` },
    o.kind === 'ok' ? icon('check') : o.kind === 'err' ? icon('alert') : icon('bell'),
    h('span', { class: 'toast-t' }, text),
    o.action ? h('button', { type: 'button', class: 'toast-a', onclick: () => { el.remove(); o.action![1](); } }, o.action[0]) : null,
    h('button', { type: 'button', class: 'toast-x', 'aria-label': t('pl.close'), onclick: () => el.remove() }, icon('x')));
  toasts.append(el);
  while (toasts.children.length > 3) toasts.firstElementChild!.remove();
  setTimeout(() => el.remove(), o.action ? 9000 : 4500);
}
/** Убрать все всплывашки — при выходе в них может быть имя пациента */
export function clearToasts() { toasts?.replaceChildren(); }

// ---------- Диалоги: нативный <dialog> — фокус внутри, Esc закрывает, фокус возвращается ----------
let dlgN = 0;
export function openDialog(o: { title: string; body: (close: () => void) => Node | (Node | null)[]; wide?: boolean; cls?: string; onClose?: () => void }) {
  const back = document.activeElement as HTMLElement | null;
  const id = `dlg-t${++dlgN}`;
  const d = h('dialog', { class: `dlg${o.wide ? ' wide' : ''}${o.cls ? ` ${o.cls}` : ''}`, 'aria-labelledby': id });
  const close = () => { if (d.open) d.close(); };
  d.addEventListener('close', () => { d.remove(); o.onClose?.(); if (back?.isConnected) back.focus({ preventScroll: true }); });
  // нажатие на затемнение вокруг окна закрывает его (само окно занято .dlg-in целиком)
  d.addEventListener('click', (e) => { if (e.target === d) close(); });
  d.append(h('div', { class: 'dlg-in' },
    h('div', { class: 'dlg-h' }, h('h2', { id }, o.title),
      h('button', { type: 'button', class: 'icon-btn', 'aria-label': t('pl.close'), onclick: close }, icon('x'))),
    h('div', { class: 'dlg-b' }, o.body(close))));
  document.body.append(d);
  d.showModal();
  // первое поле ввода, иначе — первая кнопка действия (не крестик)
  (d.querySelector<HTMLElement>('.dlg-b input:not([type=hidden]), .dlg-b textarea, .dlg-b select, .dlg-b button') ?? d).focus();
  return { el: d, close };
}
/** Подтверждение действия, которое нельзя отменить одним нажатием */
export function confirmDialog(o: { title: string; text: string; ok: string; danger?: boolean; onOk: () => void }) {
  openDialog({
    title: o.title,
    body: (close) => [
      h('p', { class: 'dlg-text' }, o.text),
      h('div', { class: 'dlg-acts' },
        h('button', { type: 'button', class: 'btn btn-quiet', onclick: close }, t('pl.cancel')),
        h('button', { type: 'button', class: `btn ${o.danger ? 'btn-danger' : 'btn-primary'}`, onclick: () => { close(); o.onOk(); } }, o.ok)),
    ],
  });
}

// ---------- Перерисовка без потери фокуса, выделения и прокрутки ----------
/**
 * Заменить содержимое root новым видом. Фокус возвращается на тот же элемент (по id или
 * data-k), курсор в поле — на то же место, прокрутка блоков [data-scroll] — та же, а
 * [data-stick] (переписка) остаётся у последнего сообщения, если человек был внизу.
 */
export function swap(root: HTMLElement, view: Node, o: { fresh?: boolean } = {}) {
  const a = document.activeElement as HTMLElement | null;
  const inRoot = !!a && root.contains(a);
  const key = inRoot && a ? (a.id ? `#${CSS.escape(a.id)}` : a.dataset.k ? `[data-k="${CSS.escape(a.dataset.k)}"]` : null) : null;
  const sel = inRoot && (a instanceof HTMLInputElement || a instanceof HTMLTextAreaElement) ? (() => { try { return [a.selectionStart, a.selectionEnd] as const; } catch { return null; } })() : null;
  const scrolls = new Map<string, { top: number; bottom: boolean }>();
  if (!o.fresh) root.querySelectorAll<HTMLElement>('[data-scroll]').forEach((el) => scrolls.set(el.dataset.scroll!, { top: el.scrollTop, bottom: el.scrollHeight - el.scrollTop - el.clientHeight < 48 }));
  const pageBottom = innerHeight + scrollY >= document.documentElement.scrollHeight - 48;
  const y = scrollY;
  root.replaceChildren(view);
  root.querySelectorAll<HTMLElement>('[data-scroll]').forEach((el) => {
    const s = scrolls.get(el.dataset.scroll!);
    if (el.hasAttribute('data-stick') && (!s || s.bottom)) el.scrollTop = el.scrollHeight;
    else if (s) el.scrollTop = s.top;
  });
  if (o.fresh) { scrollTo(0, 0); return; }
  // переписка на всю страницу (телефон): если человек был внизу — остаёмся внизу
  if (root.querySelector('[data-stick-page]') && pageBottom) scrollTo(0, document.documentElement.scrollHeight);
  else scrollTo(0, y);
  if (key) {
    const el = root.querySelector<HTMLElement>(key);
    if (el) {
      el.focus({ preventScroll: true });
      if (sel && (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) { try { el.setSelectionRange(sel[0], sel[1]); } catch { /* type=date и т. п. */ } }
    }
  }
}

// ---------- Люди и время ----------
const tone = (s: string) => { let x = 0; for (const ch of s) x = (x * 31 + ch.codePointAt(0)!) >>> 0; return x % 5; };
/** Кружок с инициалами: декоративный, имя всегда написано рядом */
export function avatar(name: string, cls = '') {
  const parts = L(name).trim().split(/\s+/).filter(Boolean);
  const first = (w?: string) => (w ? Array.from(w)[0] ?? '' : '');
  const ini = (first(parts[0]) + (parts.length > 1 ? first(parts[parts.length - 1]) : '')).toUpperCase() || '?';
  return h('span', { class: `ava a${tone(name)}${cls ? ` ${cls}` : ''}`, 'aria-hidden': 'true' }, ini);
}
export const firstName = (name: string) => L(name).trim().split(/\s+/)[0] ?? '';

/** «только что», «5 мин назад», «3 ч назад», «вчера», дальше — дата */
export function ago(at: number, now = Date.now()) {
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 60) return t('pl.justNow');
  // в Chrome нет киргизского ICU — см. kyDate в dom.ts
  const rtf = lang() === 'ky' && !KY_INTL ? null : new Intl.RelativeTimeFormat(LOCALE[lang()], { numeric: 'auto', style: 'short' });
  const rel = (n: number, unit: 'minute' | 'hour' | 'day') => (rtf ? rtf.format(-n, unit) : kyAgo(n, unit));
  if (s < 3600) return rel(Math.floor(s / 60), 'minute');
  if (s < 86_400) return rel(Math.floor(s / 3600), 'hour');
  if (s < 7 * 86_400) return rel(Math.floor(s / 86_400), 'day');
  return day(localDate(at));
}
/** Сколько длится ожидание: «12 мин», «3 ч», «2 дн.» */
export function dur(ms: number) {
  const m = Math.max(1, Math.round(ms / 60_000));
  if (m < 60) return t('pl.dur.m', { n: m });
  const hh = Math.floor(m / 60);
  if (hh < 24) return t('pl.dur.h', { n: hh });
  return t('pl.dur.d', { n: Math.floor(hh / 24) });
}

// ---------- Файлы: календарь и выгрузка своих данных ----------
/** Скачать текст файлом. Ссылка blob: создаётся отдельно — через h() такие адреса не проходят */
export function download(name: string, text: string, type = 'text/plain;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name.replace(/[^\w.-]+/g, '_').slice(0, 80) || 'jawview.txt';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
/** Текст для iCalendar: обратная косая, «;», «,» и переводы строк экранируются (RFC 5545) */
const icsText = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
/** Длинные строки переносятся по 74 байта, не разрывая букву */
function icsFold(line: string) {
  const enc = new TextEncoder();
  const out: string[] = [];
  let cur = '', bytes = 0;
  for (const ch of line) {
    const b = enc.encode(ch).length;
    if (bytes + b > (out.length ? 73 : 74)) { out.push(cur); cur = ''; bytes = 0; }
    cur += ch; bytes += b;
  }
  out.push(cur);
  return out.join('\r\n ');
}
/** Приём в календарь телефона: файл .ics с напоминанием за 2 часа */
/** Событие календаря. alarm — когда напомнить (ISO-длительность, «-P1D», «-PT2H»); пусто — без напоминания */
export function icsEvent(o: { uid: string; when: string; minutes: number; title: string; place: string; note: string; now?: number; alarm?: string }) {
  const alarm = o.alarm === undefined ? '-PT2H' : /^-P(T\d{1,2}H|\d{1,2}D)$/.test(o.alarm) ? o.alarm : '';
  const p = (n: number) => String(n).padStart(2, '0');
  const local = (d: Date) => `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}T${p(d.getHours())}${p(d.getMinutes())}00`;
  const start = new Date(Date.parse(o.when));
  const end = new Date(start.getTime() + o.minutes * 60_000);
  const stamp = new Date(o.now ?? Date.now()).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Jawview//Prototype//RU', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'BEGIN:VEVENT', `UID:${o.uid.replace(/[^\w-]/g, '')}@jawview`, `DTSTAMP:${stamp}`, `DTSTART:${local(start)}`, `DTEND:${local(end)}`,
    `SUMMARY:${icsText(o.title)}`, `LOCATION:${icsText(o.place)}`, `DESCRIPTION:${icsText(o.note)}`,
    ...(alarm ? ['BEGIN:VALARM', `TRIGGER:${alarm}`, 'ACTION:DISPLAY', `DESCRIPTION:${icsText(o.title)}`, 'END:VALARM'] : []),
    'END:VEVENT', 'END:VCALENDAR', '',
  ].map(icsFold).join('\r\n');
}
export async function copy(text: string) {
  try { await navigator.clipboard.writeText(text); toast(t('pl.copied'), { kind: 'ok' }); } catch { toast(t('pl.copyFail'), { kind: 'err' }); }
}

/** Необязательное поле: «Адрес (необязательно)» */
export const opt = (label: string) => `${label} ${t('pl.optional')}`;

/**
 * Выбор языка. Перерисовывается вместе со страницей, поэтому, в отличие от mountLangSwitch,
 * не подписывается на смену языка (иначе каждая перерисовка добавляла бы подписчика).
 */
export const langPicker = () => h('div', { class: 'lang-switch', role: 'group', 'aria-label': 'Тил / Язык / Language' },
  LANGS.map((l) => h('button', { type: 'button', lang: l.id, title: l.name, 'data-k': `lang-${l.id}`, 'aria-pressed': l.id === lang() ? 'true' : 'false', onclick: () => setLang(l.id) }, l.short)));

/** Закрыть все окна: при выходе ничего не должно остаться поверх экрана входа */
export const closeDialogs = () => document.querySelectorAll<HTMLDialogElement>('dialog[open]').forEach((d) => d.close());

/** Пустое место: что здесь будет и что сделать */
export const empty = (title: string, text?: string, action?: Node | null) =>
  h('div', { class: 'empty' }, h('p', { class: 'empty-t' }, title), text ? h('p', { class: 'empty-x' }, text) : null, action ?? null);
