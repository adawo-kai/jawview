// «Пациенты в лечении»: у каждого пациента пять шагов — снимок → где болит → диагноз → приём →
// после — и чей сейчас ход. Тот же маршрут видит пациент у себя в кабинете, поэтому врач и
// пациент говорят об одном и том же шаге. Администратор видит маршрут, но не переписку.
import { t } from '../shared/i18n';
import { daysFrom, h, timeOf, weekdayShort, dayMonth } from '../platform/dom';
import { icon } from '../platform/icons';
import { stage as stageName, status as markStatus, toothName } from '../platform/labels';
import { STATIONS, type Actor, type MarkStatus, type Progress, type Row, type Staff, type StationState } from '../platform/store';
import { L, avatar, dur } from '../platform/ui';
import { ctx, store } from './ctx';

export type TurnFilter = 'all' | 'doctor' | 'patient';
export interface RouteRow { r: Row; pr: Progress }

/** Маршрут к каждой строке; сверху — кто ждёт врача (дольше всех первым), потом — кого ждём мы */
export function withRoute(a: Actor, rows: Row[]): RouteRow[] {
  const rank = (x: RouteRow) => (x.pr.turn === 'doctor' ? 0 : x.pr.turn === 'patient' ? 1 : 2);
  return rows.map((r) => ({ r, pr: store.progress(a, r.p.id) }))
    .sort((x, y) => rank(x) - rank(y)
      || (rank(x) === 0 ? (x.r.waitSince ?? x.r.last) - (y.r.waitSince ?? y.r.last) : 0)
      || (rank(x) === 1 && x.pr.visit && y.pr.visit ? Date.parse(x.pr.visit.when) - Date.parse(y.pr.visit.when) : 0)
      || y.r.last - x.r.last);
}

/** Короткая подпись под текущим шагом: что делать или когда приём */
function nowLabel(x: RouteRow, key: string, now: number): string {
  const { r, pr } = x;
  if (key === 'visit' && pr.visit) {
    const at = Date.parse(pr.visit.when);
    const d = daysFrom(at, now);
    return d === 0 ? timeOf(at) : d > 0 && d < 7 ? `${weekdayShort(at)} ${timeOf(at)}` : dayMonth(at);
  }
  if (r.stage === 'invited') return t('st.rt.join');
  if (pr.turn === 'doctor') return t('st.rt.reply');
  if (pr.turn === 'patient') return t('st.rt.waitP');
  return '';
}
/** Половина линии слева от шага: пройдено, текущий участок или впереди */
const legOf = (s: StationState) => (s === 'now' ? 'sun' : s === 'next' ? 'dash' : 'solid');

function stations(x: RouteRow, now: number) {
  const st = x.pr.st;
  return st.map((s, i) => {
    const left = i === 0 ? 'none' : legOf(s.state);
    const right = i === st.length - 1 ? 'none' : legOf(st[i + 1].state);
    const who = s.state === 'now' ? ` t-${x.pr.turn}` : '';
    const label = s.state === 'now' ? nowLabel(x, s.key, now)
      : s.key === 'scan' && x.pr.noScan ? t('st.rt.noScan')
        : s.key === 'after' && s.state === 'done' && s.at ? dayMonth(s.at) : '';
    return h('span', { class: `sn sn-${s.state}${who} l-${left} r-${right}`, 'aria-hidden': 'true' },
      h('i', { class: 'sn-d' }), label ? h('small', {}, label) : null);
  });
}
/** Что сейчас — одной фразой для строки и для экранного диктора */
function statusLine(x: RouteRow): string {
  const { r, pr } = x;
  const parts: string[] = [];
  if (r.stage === 'invited') parts.push(stageName('invited'));
  else if (pr.turn === 'doctor') parts.push(stageName(r.stage === 'waiting' ? 'waiting' : r.stage));
  else if (pr.visit) parts.push(t(pr.visit.status === 'proposed' ? 'st.rt.invitedVisit' : 'st.rt.confirmedVisit'));
  else if (pr.st.at(-1)?.state === 'done') parts.push(t('st.rt.afterDone'));
  else parts.push(stageName(r.stage));
  if (r.p.of) parts.push(t('st.rt.referred'));
  if (pr.noScan) parts.push(t('st.rt.noScanL'));
  return parts.join(', ');
}
const PRIO: MarkStatus[] = ['pain', 'question', 'planned', 'note', 'treated', 'missing'];
function teeth(m?: Map<number, MarkStatus>) {
  if (!m?.size) return h('span', { class: 'muted' }, '—');
  const list = [...m.entries()].sort((x, y) => PRIO.indexOf(x[1]) - PRIO.indexOf(y[1]) || x[0] - y[0]);
  return h('span', { class: 'tgs' },
    list.slice(0, 3).map(([fdi, s]) => h('span', { class: `tg tg-${s}`, title: `${toothName(fdi)}: ${markStatus(s)}` }, String(fdi))),
    list.length > 3 ? h('span', { class: 'tg tg-more' }, `+${list.length - 3}`) : null,
    h('span', { class: 'sr' }, list.map(([fdi, s]) => `${fdi} ${markStatus(s)}`).join(', ')));
}

/** Таблица маршрутов. Своего пациента врач открывает сразу в переписке, чужого — карточкой */
export function routeTable(a: Actor, s: Staff, list: RouteRow[], now = Date.now()) {
  const showJaw = s.doctor, showDoc = s.admin;
  const cls = `rt${showJaw ? ' jaw' : ''}${showDoc ? ' doc' : ''}`;
  const head = h('div', { class: `rr rr-h`, 'aria-hidden': 'true' },
    h('span', { class: 'rc-n' }, t('st.list.patient')),
    showJaw ? h('span', { class: 'rc-t' }, t('st.rt.teeth')) : null,
    STATIONS.map((k) => h('span', { class: 'rc-s' }, t(`st.rt.st.${k}`))),
    showDoc ? h('span', { class: 'rc-d' }, t('st.list.doctor')) : null,
    h('span', { class: 'rc-w' }, t('st.rt.waits')));
  const row = (x: RouteRow) => {
    const { r, pr } = x;
    const mine = r.p.doctorId === s.id;
    const hot = r.waitSince && now - r.waitSince > 86_400_000;
    const nowSt = pr.st.find((q) => q.state === 'now');
    return h('li', {}, h('a', {
      class: `rr${pr.turn === 'doctor' ? ' turn-d' : ''}`, href: mine ? `#/inbox/${r.p.id}` : `#/p/${r.p.id}`, 'data-k': `pr-${r.p.id}`,
    },
    h('span', { class: 'rc-n' },
      avatar(r.p.name),
      h('span', { class: 'rn' }, h('b', {}, L(r.p.name)), h('small', {}, statusLine(x))),
      r.unread ? h('span', { class: 'badge' }, h('span', { 'aria-hidden': 'true' }, String(r.unread)), h('span', { class: 'sr' }, t('pl.newN', { n: r.unread }))) : null),
    showJaw ? h('span', { class: 'rc-t' }, mine ? teeth(r.marks) : [h('span', { class: 'muted', 'aria-hidden': 'true', title: t('st.list.notMine') }, '—'), h('span', { class: 'sr' }, t('st.list.notMine'))]) : null,
    h('span', { class: 'rc-route' }, stations(x, now),
      h('span', { class: 'sr' }, t('st.rt.sr', { step: nowSt ? t(`st.rt.st.${nowSt.key}`) : t('st.rt.st.after') }))),
    showDoc ? h('span', { class: 'rc-d' }, r.doctor ? (r.doctor.id === s.id ? t('st.you') : L(r.doctor.name)) : '—') : null,
    h('span', { class: `rc-w${hot ? ' hot' : ''}` }, r.waitSince && pr.turn === 'doctor' ? [icon('clock'), dur(now - r.waitSince)] : null)));
  };
  return h('div', { class: cls }, head, h('ul', {}, list.map(row)));
}

/** Переключатель «Все / Ждут врача / Ждём пациента» */
export function turnSeg(list: RouteRow[], cur: TurnFilter, pick: (v: TurnFilter) => void) {
  const n = (v: TurnFilter) => (v === 'all' ? list.length : list.filter((x) => x.pr.turn === v).length);
  const b = (v: TurnFilter, label: string) => h('button', {
    type: 'button', 'data-k': `rt-${v}`, 'aria-pressed': cur === v ? 'true' : 'false', onclick: () => { pick(v); ctx.render(); },
  }, label, h('b', {}, String(n(v))));
  return h('div', { class: 'seg rt-seg', role: 'group', 'aria-label': t('st.rt.turnL') },
    b('all', t('st.list.all')), b('doctor', t('st.rt.turnD')), b('patient', t('st.rt.turnP')));
}

/** Легенда точек — один раз под таблицей */
export const routeLegend = () => h('p', { class: 'rt-leg' },
  h('span', {}, h('i', { class: 'lg lg-d' }), t('st.rt.legD')),
  h('span', {}, h('i', { class: 'lg lg-p' }), t('st.rt.legP')),
  h('span', {}, h('i', { class: 'lg lg-done' }), t('st.rt.legDone')));
