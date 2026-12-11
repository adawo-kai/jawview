// Три языка: кыргызский, русский, английский.
// Кыргызские тексты стоит вычитать носителю языка перед публичным запуском.
import { STRINGS } from './strings';

export type Lang = 'ky' | 'ru' | 'en';
export const LANGS: { id: Lang; short: string; name: string }[] = [
  { id: 'ky', short: 'Кыр', name: 'Кыргызча' },
  { id: 'ru', short: 'Рус', name: 'Русский' },
  { id: 'en', short: 'Eng', name: 'English' },
];

const KEY = 'tish:lang';
let current: Lang = detect();
const listeners = new Set<() => void>();

function detect(): Lang {
  try {
    const saved = localStorage.getItem(KEY) as Lang | null;
    if (saved && ['ky', 'ru', 'en'].includes(saved)) return saved;
  } catch { /* ignore */ }
  const url = new URLSearchParams(location.search).get('lang') as Lang | null;
  if (url && ['ky', 'ru', 'en'].includes(url)) return url;
  const nav = (navigator.language || 'ru').toLowerCase();
  if (nav.startsWith('ky')) return 'ky';
  if (nav.startsWith('en')) return 'en';
  return 'ru';
}

export const lang = () => current;

export function setLang(l: Lang) {
  current = l;
  try { localStorage.setItem(KEY, l); } catch { /* ignore */ }
  document.documentElement.lang = l;
  applyI18n();
  listeners.forEach((f) => f());
}
export function onLang(f: () => void) { listeners.add(f); return () => listeners.delete(f); }

export function t(key: string, vars?: Record<string, string | number>): string {
  const e = STRINGS[key];
  let s = e ? e[current] ?? e.ru : key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, () => String(v));
  return s;
}

/** Применить переводы к data-i18n* атрибутам */
export function applyI18n(root: ParentNode = document) {
  root.querySelectorAll<HTMLElement>('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n!); });
  root.querySelectorAll<HTMLElement>('[data-i18n-html]').forEach((el) => { el.innerHTML = t(el.dataset.i18nHtml!); });
  root.querySelectorAll<HTMLElement>('[data-i18n-title]').forEach((el) => {
    el.title = t(el.dataset.i18nTitle!);
    el.setAttribute('aria-label', t(el.dataset.i18nTitle!));
  });
  root.querySelectorAll<HTMLInputElement>('[data-i18n-ph]').forEach((el) => { el.placeholder = t(el.dataset.i18nPh!); });
  root.querySelectorAll<HTMLImageElement>('[data-i18n-alt]').forEach((el) => { el.alt = t(el.dataset.i18nAlt!); });
  const title = document.querySelector<HTMLElement>('[data-i18n-doc-title]');
  if (title) document.title = t(title.dataset.i18nDocTitle!);
}

/** Переключатель языка: <div data-lang-switch></div> */
export function mountLangSwitch(el: HTMLElement) {
  el.classList.add('lang-switch');
  el.setAttribute('role', 'group');
  el.setAttribute('aria-label', 'Тил / Язык / Language');
  const render = () => {
    el.innerHTML = '';
    for (const l of LANGS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = l.short;
      b.title = l.name;
      b.lang = l.id;
      b.setAttribute('aria-pressed', String(l.id === current));
      b.onclick = () => setLang(l.id);
      el.appendChild(b);
    }
  };
  render();
  onLang(render);
}

export function initI18n() {
  document.documentElement.lang = current;
  applyI18n();
  document.querySelectorAll<HTMLElement>('[data-lang-switch]').forEach(mountLangSwitch);
}
