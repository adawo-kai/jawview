// Общее состояние приложения клиники: «сервер», сеанс сотрудника и мелкие детали интерфейса,
// которые нужны нескольким разделам.
import { t } from '../shared/i18n';
import { IDLE_MS, STAFF_MAX_MS, STAFF_SESSION_KEY, parseStaffSession, staffAlive, type StaffSession } from '../platform/auth';
import { h } from '../platform/dom';
import { icon, type IconName } from '../platform/icons';
import { stage as stageName } from '../platform/labels';
import { Store, browserBackend, type Actor, type Stage } from '../platform/store';
import { dur } from '../platform/ui';

export const store = new Store(browserBackend(localStorage));

/** Перерисовка и выход задаются в main.ts — разделы зовут их, не зная, как устроена оболочка */
export const ctx = { render: (_fresh?: boolean) => { /* main.ts */ }, logout: () => { /* main.ts */ } };
export const go = (hash: string) => { if (location.hash === hash) ctx.render(true); else location.hash = hash; };

// ---------- Сеанс ----------
// В localStorage, чтобы приложение работало в нескольких вкладках; но живёт он 30 минут без
// действий и не дольше 12 часов — компьютер в регистратуре общий. Выход в одной вкладке —
// выход во всех.
let sess: StaffSession | null = read();
function read() { try { return parseStaffSession(localStorage.getItem(STAFF_SESSION_KEY)); } catch { return null; } }
function save() { try { if (sess) localStorage.setItem(STAFF_SESSION_KEY, JSON.stringify(sess)); else localStorage.removeItem(STAFF_SESSION_KEY); } catch { /* без хранилища вход живёт до перезагрузки */ } }

export type OutReason = 'idle' | 'max' | 'off';
/** Кто вошёл — или null. Проверяется на каждой отрисовке: отключённый сотрудник выходит сразу */
export function actor(): Actor | null {
  if (!sess) return null;
  return staffAlive(sess, Date.now()) && store.staffOk(sess.sid) ? { t: 'staff', id: sess.sid } : null;
}
/** Почему сеанс закончился — чтобы честно сказать на экране входа */
export function outReason(): OutReason | null {
  if (!sess) return null;
  const now = Date.now();
  if (!store.staffOk(sess.sid)) return 'off';
  if (now - sess.at >= STAFF_MAX_MS) return 'max';
  if (now - sess.seen >= IDLE_MS) return 'idle';
  return staffAlive(sess, now) ? null : 'max';
}
export const hasSession = () => sess !== null;
export function signIn(sid: string) { const now = Date.now(); sess = { sid, at: now, seen: now }; save(); }
export function signOut() { sess = null; save(); }
/** Человек что-то делает — сеанс продлевается (не чаще раза в 15 секунд) */
export function touch() {
  if (!sess) return;
  const fresh = read();
  if (fresh && fresh.sid === sess.sid && fresh.seen > sess.seen) sess.seen = fresh.seen;
  const now = Date.now();
  if (now - sess.seen > 15_000 && staffAlive(sess, now)) { sess.seen = now; save(); }
}
/** Другая вкладка вошла, вышла или продлила сеанс */
export function reread() { sess = read(); }

// ---------- Мелкие общие детали ----------
export function stageChip(s: Stage, waitSince?: number, now = Date.now()) {
  return h('span', { class: `chip chip-${s}` }, stageName(s), s === 'waiting' && waitSince ? h('span', { class: 'chip-x' }, dur(now - waitSince)) : null);
}
export function pageHead(title: string, sub?: string | Node | null, ...actions: (Node | null | false)[]) {
  return h('header', { class: 'page-h' },
    h('div', { class: 'page-ht' }, h('h1', { tabindex: -1 }, title), sub ? h('p', { class: 'page-sub' }, sub) : null),
    actions.some(Boolean) ? h('div', { class: 'page-acts' }, actions) : null);
}
export const iconBtn = (ic: IconName, label: string, f: () => void, k?: string) =>
  h('button', { type: 'button', class: 'icon-btn', 'aria-label': label, title: label, onclick: f, 'data-k': k }, icon(ic));
export const badge = (n: number) => n ? h('span', { class: 'badge' }, h('span', { 'aria-hidden': 'true' }, String(n)), h('span', { class: 'sr' }, t('pl.newN', { n }))) : null;
/** Подтверждение — простым текстом под заголовком раздела */
export const lockNote = (text: string) => h('p', { class: 'lock-note' }, icon('lock'), h('span', {}, text));
