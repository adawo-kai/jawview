// «Лечение» — главный экран кабинета, вид «Маршрут». Сверху — у какого врача лечение (если врачей
// несколько, переключатель). Под ним — маршрут из пяти остановок: снимок → где болит → диагноз →
// приём → после. Пройденное — тёмная линия, текущее — жёлтая точка, впереди — пунктир. Ниже —
// «билет»: одно главное дело на сейчас (ответить на приглашение, отметить зуб, прочитать ответ).
// Последний ответ врача — коротко, вся переписка — во вкладке «Врач».
import { t } from '../shared/i18n';
import { $, day, dayLabel, dayMonth, daysFrom, h, parseLocal, timeOf, when } from '../platform/dom';
import { icon } from '../platform/icons';
import { dx as dxLabel } from '../platform/labels';
import { fmtPhone, localDate, type Actor, type Clinic, type DoctorCard, type Msg, type Patient, type Progress, type StationKey } from '../platform/store';
import type { VisitMsg } from '../platform/thread';
import { L, avatar, firstName } from '../platform/ui';
import { doctorLine, openCard, people, personOf, phone, place, store } from './ctx';
import { marksPanel, visitActions } from './feed';
import { requestsList } from './add';

const isVisit = (m: Msg): m is VisitMsg => m.kind === 'visit';
const openVisit = (m: VisitMsg, now: number) => (m.status === 'proposed' || m.status === 'confirmed') && Date.parse(m.when) > now;

// ---------- маршрут ----------
const STATE_SR = { done: 'pt.rt.done', now: 'pt.rt.now', next: 'pt.rt.next', skip: 'pt.rt.skip' } as const;
export function routeStrip(pr: Progress, o: { compact?: boolean } = {}) {
  const label = (k: StationKey) => t(k === 'scan' && pr.noScan ? 'pt.rt.ask' : `pt.rt.${k}`);
  return h('ol', { class: `route${o.compact ? ' route-c' : ''}`, 'aria-label': t('pt.rt.label') },
    pr.st.map((s) => h('li', { class: `rs rs-${s.state}` },
      h('span', { class: 'rs-dot', 'aria-hidden': 'true' }, s.state === 'done' ? icon('check') : null),
      h('b', {}, label(s.key)),
      o.compact ? null : h('small', {}, s.at !== undefined ? dayMonth(s.at) : s.key === 'after' && s.state === 'next' ? t('pt.rt.afterHint') : ' '),
      h('span', { class: 'sr' }, t(STATE_SR[s.state])))));
}

// ---------- билет: главное на сейчас ----------
/** Для чего приём: диагноз и зубы из последнего диагноза врача */
function visitFor(th: Msg[]) {
  const d = [...th].reverse().find((m): m is Extract<Msg, { kind: 'diagnosis' }> => m.kind === 'diagnosis');
  if (!d) return '';
  return d.teeth.length ? t('pt.tk.for', { dx: dxLabel(d.dx), teeth: d.teeth.join(', ') }) : dxLabel(d.dx);
}

function ticket(a: Actor, o: { p: Patient; c: Clinic; d?: DoctorCard; th: Msg[]; pr: Progress; unread: number; now: number; nextCheck?: string }) {
  const { p, c, d, th, unread, now } = o;
  const visits = th.filter(isVisit).filter((m) => openVisit(m, now)).sort((x, y) => Date.parse(x.when) - Date.parse(y.when));
  const offer = visits.find((m) => m.status === 'proposed');
  const booked = visits.find((m) => m.status === 'confirmed');
  const panel = (cls: string, kicker: string, title: string | null, ...kids: (Node | null)[]) =>
    h('section', { class: `now ${cls}`, 'aria-label': t('pt.now.label') }, h('p', { class: 'now-k' }, kicker), title ? h('h2', { class: 'now-t' }, title) : null, ...kids);
  const whenBlock = (m: VisitMsg) => {
    const at = Date.parse(m.when);
    return h('p', { class: 'now-when' }, h('span', { class: 'now-day' }, dayLabel(at, now)), h('b', { class: 'now-time' }, timeOf(at)));
  };
  const facts = (...rows: ([Parameters<typeof icon>[0], string] | null)[]) => h('ul', { class: 'now-l' },
    rows.filter((r): r is [Parameters<typeof icon>[0], string] => !!r && !!r[1]).map(([ic, text]) => h('li', {}, icon(ic), text)));
  const btn = (label: string, cls: string, k: string, f: () => void, ic?: Parameters<typeof icon>[0]) =>
    h('button', { type: 'button', class: `btn ${cls}`, 'data-k': k, onclick: f }, ic ? icon(ic) : null, label);
  const acts = visitActions(a);
  const what = visitFor(th);

  if (offer) {
    return panel('now-offer', d ? t('pt.tk.offerBy', { n: L(d.name) }) : t('pt.now.offerK'), null, whenBlock(offer),
      facts(['pin', place(c)], what ? ['tooth', what] : null),
      h('div', { class: 'now-acts' },
        btn(t('pl.visit.yes'), 'btn-primary btn-lg', `vy-${offer.id}`, () => acts.answer(offer, true), 'check'),
        btn(t('pt.tk.other'), 'btn-ghost btn-lg', `vn-${offer.id}`, () => acts.answer(offer, false))));
  }
  if (booked) {
    const remind = p.remind === 'none' ? t('pt.now.remindNone') : t(`pt.now.remind.${p.remind}`);
    return panel('now-booked', t('pt.tk.booked'), null, whenBlock(booked),
      facts(['pin', place(c)], what ? ['tooth', what] : null, d ? ['user', doctorLine(d)] : null),
      h('div', { class: 'now-acts' },
        btn(t('pt.tk.cal'), 'btn-primary btn-lg', `vc-${booked.id}`, () => acts.calendar(booked), 'calendar'),
        btn(t('pl.visit.cant'), 'btn-ghost btn-lg', `vn-${booked.id}`, () => acts.answer(booked, false))),
      h('p', { class: 'now-foot' }, icon('bell'), remind, ' ', h('a', { href: '#/visits' }, t('pt.now.remindEdit'))));
  }
  const lastIn = [...th].reverse().find((m) => m.from === 'doctor' && m.kind !== 'event');
  if (unread && lastIn) {
    return panel('now-reply', t('pt.now.replyK', { n: unread }), d ? t('pt.now.reply', { n: L(d.name) }) : t('pt.now.replyAny'),
      h('div', { class: 'now-acts' }, h('a', { class: 'btn btn-primary btn-lg', href: '#/chat', 'data-k': 'now-read' }, icon('chat'), t('pt.now.read'))));
  }
  if (o.pr.st[1].state === 'now' && !th.some((m) => m.from === 'patient')) {
    return panel('now-start', t('pt.now.startK'), t('pt.now.start'), h('p', { class: 'now-text' }, t('pt.now.startText')),
      h('div', { class: 'now-acts' }, btn(t('pt.now.startBtn'), 'btn-primary btn-lg', 'now-marks', () => { $('step-marks')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 'tooth')));
  }
  const last = th.filter((m) => m.kind !== 'event').at(-1);
  if (last?.from === 'patient') {
    const how = p.notify === 'none' ? t('pt.now.waitNone') : t(`pt.now.wait.${p.notify}`);
    return panel('now-wait', t('pt.now.waitK', { d: when(last.at, now) }), t('pt.now.wait'), h('p', { class: 'now-text' }, how));
  }
  if (o.nextCheck && daysFrom(parseLocal(o.nextCheck), now) <= 30) {
    return panel('now-check', t('pt.now.checkK'), t('pt.now.check', { d: day(o.nextCheck) }), h('p', { class: 'now-text' }, t('pt.now.checkText')),
      h('div', { class: 'now-acts' }, h('a', { class: 'btn btn-primary btn-lg', href: `tel:${c.phone}` }, icon('phone'), fmtPhone(c.phone))));
  }
  return panel('now-calm', t('pt.now.calmK'), t('pt.now.calm'), h('p', { class: 'now-text' }, t('pt.now.calmText')));
}

// ---------- последний ответ врача ----------
function lastAnswer(a: Actor, th: Msg[], unread: number) {
  const m = [...th].reverse().find((x) => x.from === 'doctor' && x.kind !== 'event');
  if (!m) return null;
  const who = L(store.person(a, m.by)?.name ?? t('pl.doctorWord'));
  const text = m.kind === 'text' ? L(m.text) : m.kind === 'diagnosis' ? [dxLabel(m.dx), L(m.plan)].filter(Boolean).join('. ')
    : m.kind === 'aftercare' ? L(m.done || m.recs) : m.kind === 'visit' ? t('pt.last.visit', { d: dayLabel(Date.parse(m.when)), t: timeOf(Date.parse(m.when)) }) : '';
  return h('section', { class: 'last', 'aria-labelledby': 'last-h' },
    h('h2', { class: 'sr', id: 'last-h' }, t('pt.last.title')),
    h('p', { class: 'last-h' }, avatar(who, 'sm'), h('b', {}, who), h('time', { datetime: new Date(m.at).toISOString() }, when(m.at))),
    text ? h('p', { class: 'last-t' }, text) : null,
    h('a', { class: 'go', href: '#/chat', 'data-k': 'last-chat' }, unread ? t('pt.last.allN', { n: unread }) : t('pt.last.all'), icon('next')));
}

// ---------- переключатель лечений одного человека ----------
function switcher(pid: string) {
  const me = personOf(pid);
  if (!me || me.items.length < 2) return null;
  return h('nav', { class: 'tx', 'aria-label': t('pt.tx.label') },
    me.items.map((x) => {
      const on = x.pid === pid;
      const name = x.doctor ? L(x.doctor.name) : L(x.clinic.name);
      const sub = [x.doctor?.area ? t(`pl.area.${x.doctor.area}`) : x.doctor ? L(x.doctor.spec) : '', L(x.clinic.name)].filter(Boolean).join(', ');
      const ping = !on && (x.unread > 0 || x.progress.turn === 'patient');
      return h('button', {
        type: 'button', class: `tx-b${on ? ' on' : ''}`, 'data-k': `tx-${x.pid}`, 'aria-current': on ? 'true' : undefined,
        onclick: () => { if (!on) openCard(x.pid); },
      }, avatar(name, 'sm'), h('span', { class: 'tx-n' }, h('b', {}, name), h('span', {}, sub)),
      ping ? h('span', { class: 'tx-dot' }, h('span', { class: 'sr' }, x.unread ? t('pl.newN', { n: x.unread }) : t('pt.tx.turn'))) : null);
    }));
}

// ---------- экран ----------
export function homeView(a: Actor) {
  const { p, c, d } = store.patientMe(a);
  const now = Date.now();
  const th = store.thread(a, p.id);
  const unread = store.unread(a, p.id);
  const pr = store.progress(a, p.id);
  const lastAfter = [...th].reverse().find((m): m is Extract<Msg, { kind: 'aftercare' }> => m.kind === 'aftercare');
  const nextCheck = lastAfter?.next && lastAfter.next >= localDate(now) ? lastAfter.next : undefined;
  const marksNow = pr.st[1].state === 'now' && !th.some((m) => m.from === 'patient');
  // владелец номера — первый человек кабинета; у детей — «Лечение: Алия»
  const owner = people()[0]?.items.some((x) => x.pid === p.id) ?? true;
  const title = owner ? t('pt.feed.title') : t('pt.feed.titleOf', { n: firstName(p.name) });
  const sw = switcher(p.id);
  const sub = sw ? '' : [L(c.name), d ? t('pt.feed.doctor', { n: L(d.name) }) : ''].filter(Boolean).join(', ');
  return h('div', { class: 'pt-page pt-home' },
    h('header', { class: 'pt-hero' }, h('h1', { tabindex: -1 }, title), sub ? h('p', { class: 'pt-sub' }, sub) : null),
    sw,
    routeStrip(pr),
    ticket(a, { p, c, d, th, pr, unread, now, nextCheck }),
    marksNow ? h('section', { class: 'pt-sec step-marks', id: 'step-marks' },
      h('h2', {}, t('pt.marks.title')), h('p', { class: 'fd-t' }, t('pt.marks.tap')), marksPanel(a, p)) : null,
    lastAnswer(a, th, unread),
    requestsList(phone(), { compact: true }),
    h('p', { class: 'pt-more' },
      h('a', { class: 'btn btn-quiet', href: '#/add', 'data-k': 'home-add' }, icon('plus'), t('pt.add.cta'))));
}

/** Пустой кабинет: номер подтверждён, а лечений ещё нет — как найти свою клинику */
export function emptyHome() {
  return h('div', { class: 'pt-page pt-home pt-empty' },
    h('header', { class: 'pt-hero' }, h('h1', { tabindex: -1 }, t('pt.empty.title')), h('p', { class: 'pt-sub' }, t('pt.empty.sub', { phone: fmtPhone(phone()) }))),
    h('div', { class: 'ways' },
      h('a', { class: 'way', href: '#/add/code', 'data-k': 'way-code' }, h('span', { class: 'way-ic' }, icon('key')),
        h('span', { class: 'way-b' }, h('b', {}, t('pt.add.codeT')), h('span', {}, t('pt.add.codeS'))), icon('next')),
      h('a', { class: 'way', href: '#/add/find', 'data-k': 'way-find' }, h('span', { class: 'way-ic' }, icon('search')),
        h('span', { class: 'way-b' }, h('b', {}, t('pt.add.findT')), h('span', {}, t('pt.add.findS'))), icon('next'))),
    h('p', { class: 'note' }, icon('chat'), t('pt.empty.invite')),
    requestsList(phone(), {}));
}
