// Построение разметки без innerHTML: всё, что пришло от людей (имена, сообщения), попадает в
// страницу только как текст. Атрибуты-обработчики (on*) и href/src с данными запрещены.

import { lang, t } from '../shared/i18n';

type Child = Node | string | number | false | null | undefined | Child[];
type Attrs = Record<string, string | number | boolean | undefined | null | EventListener>;

const SAFE_URL = /^(?:\.\/[\w./?=&#%-]*|#[\w/-]*)$/;
/** Атрибуты со ссылкой: только свои страницы и якоря */
const URL_ATTRS = new Set(['href', 'src', 'action', 'formaction', 'xlink:href', 'poster', 'data', 'cite']);
/** Атрибуты, в которые данные не пишутся вообще */
const BANNED = new Set(['srcdoc', 'style']);

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...kids: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  setAttrs(el, attrs);
  append(el, kids);
  return el;
}

export function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Attrs = {}, ...kids: Child[]): SVGElementTagNameMap[K] {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  setAttrs(el, attrs);
  append(el, kids);
  return el;
}

function setAttrs(el: Element, attrs: Attrs) {
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    const name = k.toLowerCase();
    if (name.startsWith('on')) {
      if (typeof v !== 'function') throw new Error(`обработчик ${k} — только функция`);
      el.addEventListener(name.slice(2), v);
      continue;
    }
    if (typeof v === 'function') throw new Error(`атрибут ${k} — не функция`);
    // ссылки — только на свои страницы и якоря: данные из хранилища сюда не попадают
    if (BANNED.has(name)) throw new Error(`атрибут ${k} запрещён`);
    if (URL_ATTRS.has(name) && !SAFE_URL.test(String(v))) throw new Error(`небезопасная ссылка: ${k}`);
    el.setAttribute(k, v === true ? '' : String(v));
  }
}

function append(el: Element, kids: Child[]) {
  for (const k of kids.flat(Infinity as 1) as Child[]) {
    if (k === null || k === undefined || k === false) continue;
    el.append(k instanceof Node ? k : document.createTextNode(String(k)));
  }
}

export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T | null;

const LOCALE = { ky: 'ky-KG', ru: 'ru-RU', en: 'en-GB' } as const;
const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(LOCALE[lang()], o);

const DAY: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'long' };
const TIME: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit' };
/** «сегодня, 14:05», «вчера, 09:12», «3 декабря, 10:00» — на языке страницы */
export function when(at: number, now = Date.now()): string {
  const d = new Date(at), today = new Date(now);
  const days = Math.round((new Date(today.toDateString()).getTime() - new Date(d.toDateString()).getTime()) / 86_400_000);
  if (days === 0) return t('pl.today', { t: fmt(TIME).format(d) });
  if (days === 1) return t('pl.yesterday', { t: fmt(TIME).format(d) });
  return fmt({ ...DAY, ...TIME }).format(d);
}
export const day = (iso: string) => { const t = Date.parse(iso); return Number.isNaN(t) ? '—' : fmt(DAY).format(new Date(t)); };
export const dayTime = (iso: string) => { const t = Date.parse(iso); return Number.isNaN(t) ? '—' : fmt({ ...DAY, ...TIME }).format(new Date(t)); };
