// Переписка пациента и врача: одна и та же у обоих, «свои» сообщения справа. Здесь же карточки,
// которые живут и вне переписки: билет приёма, заключение врача, список отметок.
import { t } from '../shared/i18n';
import { day, dayLabel, dayShort, h, monthShort, timeOf } from './dom';
import { icon } from './icons';
import { dx as dxName, status, symptom, toothName, toothShort, urgency, visitStatus } from './labels';
import { localDate, type Actor, type Mark, type Msg, type Store } from './store';
import { miniJaw } from './teeth';
import { L } from './ui';

export type VisitMsg = Extract<Msg, { kind: 'visit' }>;
export type DxMsg = Extract<Msg, { kind: 'diagnosis' }>;
export type AfterMsg = Extract<Msg, { kind: 'aftercare' }>;
export interface VisitActions {
  /** пациент: приду / не смогу */
  answer?: (m: VisitMsg, yes: boolean) => void;
  /** пациент: добавить в календарь */
  calendar?: (m: VisitMsg) => void;
  /** врач: перенести / отменить */
  reschedule?: (m: VisitMsg) => void;
  cancel?: (m: VisitMsg) => void;
}
export interface ThreadOpts {
  store: Store; actor: Actor; pid: string;
  me: 'patient' | 'doctor';
  /** Имя пациента — подпись его сообщений у врача */
  patientName: string;
  /** Сотрудник, который смотрит: его сообщения — «Вы», сообщения прежнего врача — с именем */
  selfId?: string;
  /** До какого момента прочитано: перед новыми входящими — черта «Новые» */
  readSince: number;
  now: number;
  visit?: VisitActions;
}

const marksMap = (marks: Mark[]) => new Map(marks.map((m) => [m.fdi, m.status]));

/** Отметки пациента: зуб, статус, когда беспокоит, его слова */
export function marksList(marks: Mark[]) {
  return h('ul', { class: 'marks' }, marks.map((m) => h('li', {},
    h('span', { class: `st st-${m.status}` }, status(m.status)),
    h('span', { class: 'mk-t' }, h('b', {}, String(m.fdi)), ' ', toothShort(m.fdi)),
    m.sym.length ? h('span', { class: 'mk-s' }, m.sym.map(symptom).join(', ')) : null,
    m.text ? h('q', {}, L(m.text)) : null)));
}

export function marksCard(m: Extract<Msg, { kind: 'marks' }>) {
  return h('div', { class: 'card card-marks' },
    h('p', { class: 'card-k' }, icon('tooth'), t('pl.marksN', { n: m.marks.length })),
    miniJaw({ marks: marksMap(m.marks), label: t('pl.marksChart'), cls: 'mj-l' }),
    marksList(m.marks));
}

/** Заключение врача: диагноз, зубы, срочность, план */
export function dxCard(m: DxMsg, o: { title?: string } = {}) {
  return h('div', { class: `card card-dx u-${m.urgency}` },
    h('div', { class: 'card-row' },
      h('p', { class: 'card-k' }, icon('shield'), o.title ?? t('pl.dxWord')),
      h('span', { class: `urg u-${m.urgency}` }, urgency(m.urgency))),
    h('p', { class: 'dx-n' }, dxName(m.dx)),
    m.teeth.length ? miniJaw({ teeth: m.teeth, label: t('pl.dxTeeth', { list: m.teeth.join(', ') }), cls: 'mj-l mj-dx' }) : null,
    m.teeth.length ? h('ul', { class: 'dx-teeth' }, m.teeth.map((n) => h('li', {}, toothName(n)))) : null,
    m.plan ? h('div', { class: 'dx-plan' }, h('p', { class: 'card-k' }, t('pl.plan')), h('p', {}, L(m.plan))) : null);
}

/** Приём — как билет: дата и время крупно, действия — тому, кто может их сделать */
export function visitCard(m: VisitMsg, o: { me: 'patient' | 'doctor'; now: number; actions?: VisitActions; who?: string; place?: string; big?: boolean }) {
  const at = Date.parse(m.when);
  const future = at > o.now;
  const open = future && (m.status === 'proposed' || m.status === 'confirmed');
  const a = o.actions ?? {};
  const btn = (label: string, cls: string, f: () => void, k: string) => h('button', { type: 'button', class: `btn ${cls}`, 'data-k': `${k}-${m.id}`, onclick: f }, label);
  const acts = !open ? [] : o.me === 'patient'
    ? m.status === 'proposed'
      ? [a.answer && btn(t('pl.visit.yes'), 'btn-primary', () => a.answer!(m, true), 'vy'), a.answer && btn(t('pl.visit.no'), 'btn-quiet', () => a.answer!(m, false), 'vn')]
      : [a.calendar && btn(t('pl.visit.cal'), 'btn-quiet', () => a.calendar!(m), 'vc'), a.answer && btn(t('pl.visit.cant'), 'btn-text', () => a.answer!(m, false), 'vn')]
    : [a.reschedule && btn(t('pl.visit.move'), 'btn-quiet', () => a.reschedule!(m), 'vm'), a.cancel && btn(t('pl.visit.cancel'), 'btn-text', () => a.cancel!(m), 'vx')];
  const headKey = m.status === 'proposed' ? (o.me === 'patient' ? 'pl.visit.offer' : 'pl.visit.offered')
    : m.status === 'declined' ? (o.me === 'patient' ? 'pl.visit.youDeclined' : 'pl.visit.declined')
      : m.status === 'cancelled' ? 'pl.visit.cancelled' : future ? 'pl.visit.ok' : 'pl.visit.past';
  return h('div', { class: `card ticket vs-${m.status}${future ? '' : ' past'}${o.big ? ' big' : ''}` },
    h('div', { class: 'tk-stub', 'aria-hidden': 'true' }, h('span', { class: 'tk-d' }, String(new Date(at).getDate())), h('span', { class: 'tk-m' }, monthShort(at))),
    h('div', { class: 'tk-main' },
      h('div', { class: 'card-row' },
        h('p', { class: 'card-k' }, icon('calendar'), t(headKey)),
        h('span', { class: `vs vs-${m.status}` }, visitStatus(m.status))),
      h('p', { class: 'tk-when' }, h('span', {}, dayLabel(at, o.now)), h('b', {}, timeOf(at))),
      o.who ? h('p', { class: 'tk-who' }, o.who) : null,
      o.place ? h('p', { class: 'tk-place' }, icon('pin'), o.place) : null,
      m.status === 'declined' && m.note ? h('p', { class: 'tk-note' }, t('pl.visit.reason'), ' ', h('q', {}, m.note)) : null,
      m.status === 'proposed' && o.me === 'doctor' && future ? h('p', { class: 'tk-wait' }, t('pl.visit.wait')) : null,
      acts.some(Boolean) ? h('div', { class: 'tk-acts' }, acts) : null));
}

/** Итоги приёма: что сделали, что делать дома, когда прийти снова */
export function afterCard(m: AfterMsg, o: { title?: string } = {}) {
  return h('div', { class: 'card card-after' },
    h('p', { class: 'card-k' }, icon('check'), o.title ?? t('pl.after.title')),
    m.done ? h('div', { class: 'af-part' }, h('p', { class: 'af-k' }, t('pl.after.done')), h('p', {}, L(m.done))) : null,
    m.recs ? h('div', { class: 'af-part af-recs' }, h('p', { class: 'af-k' }, t('pl.after.recs')), h('p', {}, L(m.recs))) : null,
    m.next ? h('p', { class: 'af-next' }, icon('calendar'), t('pl.after.next', { d: day(m.next) })) : null);
}

function eventLine(m: Extract<Msg, { kind: 'event' }>, o: ThreadOpts) {
  const name = L(o.store.person(o.actor, m.to)?.name ?? t('pl.doctorWord'));
  const ref = m.event === 'referred';
  const text = o.me === 'patient' ? t(ref ? 'pl.ev.ref' : 'pl.ev.toYou', { name }) : m.to === o.selfId ? t(ref ? 'pl.ev.refMe' : 'pl.ev.toMe') : t(ref ? 'pl.ev.refTo' : 'pl.ev.to', { name });
  return h('li', { class: 'th-ev' }, icon('swap'), h('span', {}, text), h('time', {}, timeOf(m.at)));
}

function body(m: Msg, o: ThreadOpts): Node {
  switch (m.kind) {
    case 'text': return h('p', { class: 'msg-t' }, L(m.text));
    case 'marks': return marksCard(m);
    case 'diagnosis': return dxCard(m);
    case 'visit': return visitCard(m, { me: o.me, now: o.now, actions: o.visit });
    case 'aftercare': return afterCard(m);
    case 'event': return h('span');
  }
}

/**
 * Сообщение прошло через WhatsApp клиники: врачу — «ушло в WhatsApp» / «из WhatsApp»,
 * пациенту — «пришло и в WhatsApp» / «из WhatsApp». Переписка одна, в двух местах.
 */
export function viaMark(m: Msg, me: 'patient' | 'doctor') {
  if (m.via !== 'wa') return null;
  const key = m.from === 'patient' ? 'pl.via.in' : me === 'doctor' ? 'pl.via.out' : 'pl.via.dup';
  return h('p', { class: 'msg-via' }, icon('chat'), t(key));
}

/** Вся переписка по дням; подряд идущие сообщения одного автора — одной группой */
export function threadView(o: ThreadOpts) {
  const msgs = o.store.thread(o.actor, o.pid);
  const ol = h('ol', { class: 'thread', 'aria-label': t('pl.threadLabel') });
  let lastDay = '', lastFrom = '', lastBy: string | undefined, lastAt = 0, marked = false;
  msgs.forEach((m, i) => {
    const d = localDate(m.at);
    if (d !== lastDay) { ol.append(h('li', { class: 'th-day' }, h('span', {}, dayLabel(m.at, o.now)))); lastDay = d; lastFrom = ''; }
    if (!marked && i > 0 && m.from !== o.me && m.at > o.readSince && m.kind !== 'event') {
      ol.append(h('li', { class: 'th-new', id: 'newMsgs' }, h('span', {}, t('pl.newMsgs'))));
      marked = true; lastFrom = '';
    }
    if (m.kind === 'event') { ol.append(eventLine(m, o)); lastFrom = ''; return; }
    const mine = m.from === o.me;
    const self = o.me === 'doctor' && m.from === 'doctor' && (!m.by || m.by === o.selfId);
    const who = m.from === 'patient' ? (mine ? t('pl.you') : L(o.patientName))
      : o.me === 'patient' ? L(o.store.person(o.actor, m.by)?.name ?? t('pl.doctorWord'))
        : self ? t('pl.you') : L(o.store.person(o.actor, m.by)?.name ?? t('pl.doctorWord'));
    const cont = m.from === lastFrom && m.by === lastBy && m.at - lastAt < 10 * 60_000;
    ol.append(h('li', { class: `msg ${mine ? 'mine' : 'theirs'} k-${m.kind}${cont ? ' cont' : ''}`, 'data-id': m.id },
      cont ? null : h('div', { class: 'msg-h' }, h('span', { class: 'msg-who' }, who), h('time', { datetime: new Date(m.at).toISOString() }, timeOf(m.at))),
      body(m, o), viaMark(m, o.me)));
    lastFrom = m.from; lastBy = m.by; lastAt = m.at;
  });
  return ol;
}

/** Одна строка для списка: «Вы: …», «Отметки на снимке: 2», «Приём пт, 13 дек. 10:30» */
export function preview(m: Msg, me: 'patient' | 'doctor') {
  const you = m.from === me && m.kind !== 'event' ? t('pl.pv.you') : '';
  switch (m.kind) {
    case 'text': { const x = L(m.text).replace(/\s+/g, ' '); return you + (x.length > 90 ? `${x.slice(0, 90)}…` : x); }
    case 'marks': return you + t('pl.pv.marks', { n: m.marks.length });
    case 'diagnosis': return you + t('pl.pv.dx', { dx: dxName(m.dx) });
    case 'visit': { const at = Date.parse(m.when); return you + t('pl.pv.visit', { w: `${dayShort(at)} ${timeOf(at)}`, s: visitStatus(m.status).toLowerCase() }); }
    case 'aftercare': return you + t('pl.pv.after');
    case 'event': return t('pl.pv.event');
  }
}
