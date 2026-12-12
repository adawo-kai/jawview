// Общее состояние кабинета пациента: «сервер», сеанс и мелочи, которые нужны нескольким разделам.
// Разделы (лента, приёмы, документы, профиль, семья) не знают, как устроена оболочка: они зовут
// ctx.render() и go(), а main.ts решает, что показать.
import { t } from '../shared/i18n';
import { PATIENT_SESSION_KEY, parsePatientSession, patientAlive, type PatientSession } from '../platform/auth';
import { $, h } from '../platform/dom';
import { Store, browserBackend, fmtPhone, localDate, type Actor, type Clinic, type DoctorCard } from '../platform/store';
import { L, clearAllErrs, clearToasts, closeDialogs, download, drafts, icsEvent } from '../platform/ui';

export const store = new Store(browserBackend(localStorage));
export const ctx = { render: (_fresh?: boolean) => { /* main.ts */ }, logout: (_note?: string) => { /* main.ts */ } };
export const go = (hash: string) => { if (location.hash === hash) ctx.render(true); else location.hash = hash; };

// ---------- Сеанс ----------
// Во вкладке (sessionStorage) — 30 минут без действий и не дольше 12 часов: браузер восстанавливает
// закрытую вкладку вместе с её хранилищем, и следующий человек не должен попасть в чужой кабинет.
// «Не выходить на этом устройстве» — localStorage на 30 дней. Новый код из клиники закрывает все
// прежние входы (cv ≠ codeAt). Переход к ребёнку меняет pid и cv: его карточка — его «версия».
function read(): PatientSession | null {
  try { return parsePatientSession(sessionStorage.getItem(PATIENT_SESSION_KEY)) ?? parsePatientSession(localStorage.getItem(PATIENT_SESSION_KEY)); } catch { return null; }
}
let sess: PatientSession | null = read();
export const session = () => sess;
export function setSession(s: PatientSession | null) {
  sess = s;
  try {
    if (!s) { sessionStorage.removeItem(PATIENT_SESSION_KEY); localStorage.removeItem(PATIENT_SESSION_KEY); return; }
    const raw = JSON.stringify(s);
    if (s.keep) { localStorage.setItem(PATIENT_SESSION_KEY, raw); sessionStorage.removeItem(PATIENT_SESSION_KEY); }
    else { sessionStorage.setItem(PATIENT_SESSION_KEY, raw); localStorage.removeItem(PATIENT_SESSION_KEY); }
  } catch { /* без хранилища вход живёт до перезагрузки */ }
}
/** Сеанс из хранилища: другая вкладка вошла, вышла или перешла к другому члену семьи */
export function reloadSession() { sess = read(); }
/** Сеанс жив: срок не вышел (карточку, выпавшую из кабинета, решает settle()) */
export const alive = () => !!sess && patientAlive({ ...sess, pid: '' }, true, Date.now());
export const actor = (): Actor | null => (sess?.pid ? { t: 'patient', id: sess.pid } : null);
/** Номер кабинета (подтверждён SMS) */
export const phone = () => sess?.phone ?? '';
/** Люди кабинета и их лечения */
export const people = () => (sess ? store.people(sess.phone) : []);
/** Человек, чьё лечение открыто, и его лечения */
export const personOf = (pid: string) => people().find((m) => m.items.some((x) => x.pid === pid));
/**
 * Открыть лечение из кабинета: другая карточка — другой сеанс (pid и «версия» кода), черновики и
 * недоделанные отметки прежнего лечения стираются, чтобы письмо одному врачу не ушло другому.
 */
export function openCard(pid: string, hash = '#/') {
  const s = sess;
  if (!s) return false;
  const cv = store.cardVersion(s.phone, pid);
  if (cv === undefined) return false;
  if (pid !== s.pid || cv !== s.cv) { forget(); setSession({ ...s, pid, cv }); store.join({ t: 'patient', id: pid }); }
  go(hash);
  return true;
}
/**
 * Открытая карточка выпала из кабинета (клиника выдала новый код, сменила номер): переходим к
 * другому лечению или в пустой кабинет. Возвращает true, если что-то поменялось.
 */
export function settle(): boolean {
  const s = sess;
  if (!s) return false;
  if (s.pid === '' ? !people().length : store.cardOk(s.phone, s.pid, s.cv)) return false;
  const next = people()[0]?.items[0]?.pid ?? '';
  forget();
  setSession({ ...s, pid: next, cv: next ? store.cardVersion(s.phone, next) ?? 0 : 0 });
  return true;
}
/** Лечения кабинета одним списком: кто, где, сколько нового; открытое сейчас — current */
export function cards() {
  const s = sess;
  if (!s) return [];
  return store.people(s.phone).flatMap((m) => m.items.map((x) => ({ id: x.pid, name: x.name, clinic: x.clinic.name, doctor: x.doctor?.name ?? '', unread: x.unread, current: x.pid === s.pid })));
}

/**
 * Забыть всё, что вкладка помнит о человеке: черновики, недоделанные отметки, открытые окна.
 * Зовётся при выходе и при переходе к другому члену семьи — чтобы черновик папы не ушёл врачу дочери.
 */
const cleanups: (() => void)[] = [];
export const onForget = (f: () => void) => { cleanups.push(f); };
export function forget() {
  closeDialogs(); clearToasts();
  drafts.clear(); clearAllErrs();
  for (const f of cleanups) f();
}

// ---------- Мелочи ----------
export const val = (id: string) => ($(id) as HTMLInputElement | null)?.value ?? drafts.get(id) ?? '';
export const focusSoon = (id: string) => requestAnimationFrame(() => $(id)?.focus());
export const section = (title: string, ...kids: (Node | null | false)[]) => h('section', { class: 'pt-sec' }, h('h2', {}, title), ...kids.filter((k): k is Node | null => k !== false));
export const place = (c: Clinic) => [L(c.address), L(c.city)].filter(Boolean).join(', ');
export const doctorLine = (d?: DoctorCard) => (d ? [L(d.name), L(d.spec)].filter(Boolean).join(', ') : '');
/** Сигнал календаря по выбору человека: за день, за два часа или без сигнала */
export const alarmOf = (r: string) => (r === 'day' ? '-P1D' : r === 'hours' ? '-PT2H' : '');

/** Событие в календарь телефона: приём или «пора на осмотр» */
export function toCalendar(a: Actor, o: { id: string; when: string; title?: string; note?: string; minutes?: number }) {
  const { p, c, d } = store.patientMe(a);
  download(`jawview-${localDate(Date.parse(o.when))}.ics`, icsEvent({
    uid: o.id, when: o.when, minutes: o.minutes ?? 60, title: o.title ?? t('pt.ics.title', { clinic: L(c.name) }),
    place: place(c), note: o.note ?? t('pt.ics.note', { doctor: L(d?.name ?? ''), phone: fmtPhone(c.phone) }), alarm: alarmOf(p.remind),
  }), 'text/calendar;charset=utf-8');
}
