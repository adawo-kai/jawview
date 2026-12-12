// «Приёмы»: ближайший приём, напоминания, следующий осмотр и история — что делали на каждом
// приёме и что врач советовал после.
import { t } from '../shared/i18n';
import { day, daysFrom, h, monthShort, parseLocal, timeOf } from '../platform/dom';
import { icon } from '../platform/icons';
import { visitStatus } from '../platform/labels';
import { REMINDERS, fmtPhone, localDate, type Actor, type Msg } from '../platform/store';
import { afterCard, type AfterMsg, type VisitMsg } from '../platform/thread';
import { L, empty, errText, radios, toast } from '../platform/ui';
import { ctx, doctorLine, personOf, section, store, toCalendar } from './ctx';
import { ticket } from './feed';

const isVisit = (m: Msg): m is VisitMsg => m.kind === 'visit';
const isAfter = (m: Msg): m is AfterMsg => m.kind === 'aftercare';

/**
 * История: прошедшие приёмы, к каждому — итоги, которые врач написал после него (до следующего
 * приёма). Итоги без приёма в переписке (приём записали по телефону) — отдельной строкой.
 */
export function history(th: Msg[], now: number) {
  const past = th.filter(isVisit).filter((m) => Date.parse(m.when) <= now).sort((x, y) => Date.parse(x.when) - Date.parse(y.when));
  const afters = th.filter(isAfter);
  const used = new Set<string>();
  const rows: { at: number; visit?: VisitMsg; after?: AfterMsg }[] = past.map((v, i) => {
    const from = Date.parse(v.when) - 6 * 3_600_000, to = i + 1 < past.length ? Date.parse(past[i + 1].when) - 6 * 3_600_000 : Infinity;
    const after = v.status === 'confirmed' ? afters.find((m) => !used.has(m.id) && m.at >= from && m.at < to) : undefined;
    if (after) used.add(after.id);
    return { at: Date.parse(v.when), visit: v, after };
  });
  for (const m of afters) if (!used.has(m.id)) rows.push({ at: m.at, after: m });
  return rows.sort((x, y) => y.at - x.at);
}

export function visitsView(a: Actor) {
  const { p, c, d } = store.patientMe(a);
  const now = Date.now();
  const th = store.thread(a, p.id);
  // ближайшие — у всех врачей этого человека: у кого два лечения, тот видит все свои приёмы сразу
  const mine = personOf(p.id)?.items.map((x) => x.pid) ?? [p.id];
  const upcoming = mine.flatMap((pid) => {
    const ca: Actor = { t: 'patient', id: pid };
    return store.thread(ca, pid).filter(isVisit).filter((m) => (m.status === 'proposed' || m.status === 'confirmed') && Date.parse(m.when) > now).map((m) => ({ m, ca }));
  }).sort((x, y) => Date.parse(x.m.when) - Date.parse(y.m.when));
  const lastAfter = th.filter(isAfter).at(-1);
  const nextCheck = lastAfter?.next && lastAfter.next >= localDate(now) ? lastAfter.next : undefined;
  const rows = history(th, now);
  const who = doctorLine(d);

  return h('div', { class: 'pt-page pt-visits' },
    h('header', { class: 'pt-hero' }, h('h1', { tabindex: -1 }, t('pt.visits.title')), h('p', { class: 'pt-sub' }, mine.length > 1 ? t('pt.visits.all', { n: mine.length }) : L(c.name))),
    section(t('pt.visits.next'),
      upcoming.length ? h('div', { class: 'tickets' }, upcoming.map(({ m, ca }) => ticket(ca, m, now, true)))
        : empty(t('pt.visits.none'), t('pt.visits.noneText'), h('a', { class: 'btn btn-quiet', href: '#/chat' }, icon('chat'), t('pt.doc.write')))),
    section(t('pt.visits.remind'),
      h('div', { class: 'card flat' },
        radios('remind', t('pt.visits.remindQ'), REMINDERS.map((r) => [r, t(`pt.remind.${r}`), t(`pt.remind.${r}H`)] as [string, string, string]), p.remind, (v) => {
          try { store.updateProfile(a, { remind: v }); toast(t('pt.profile.saved'), { kind: 'ok' }); } catch (e) { toast(errText(e), { kind: 'err' }); }
          ctx.render();
        }),
        h('p', { class: 'muted small' }, t('pt.visits.remindProto')))),
    nextCheck ? section(t('pt.fe.nextCheck'),
      h('div', { class: 'card flat check' },
        h('p', { class: 'check-d' }, day(nextCheck)),
        h('p', {}, t('pt.visits.checkText', { n: Math.max(0, daysFrom(parseLocal(nextCheck), now)) })),
        h('div', { class: 'fd-acts' },
          h('a', { class: 'btn btn-quiet', href: `tel:${c.phone}` }, icon('phone'), fmtPhone(c.phone)),
          h('button', {
            type: 'button', class: 'btn btn-quiet', 'data-k': 'check-cal2',
            onclick: () => toCalendar(a, { id: `check-${lastAfter!.id}`, when: `${nextCheck}T10:00`, minutes: 30, title: t('pt.ics.check', { clinic: L(c.name) }), note: t('pt.ics.checkNote', { phone: fmtPhone(c.phone) }) }),
          }, icon('calendar'), t('pl.visit.cal'))))) : null,
    section(t('pt.visits.history'),
      rows.length ? h('ol', { class: 'hist' }, rows.map((r) => {
        const at = r.at;
        const v = r.visit;
        return h('li', { class: `hi${v && v.status !== 'confirmed' ? ' off' : ''}` },
          h('div', { class: 'fd-date', 'aria-hidden': 'true' }, h('span', { class: 'fd-n' }, String(new Date(at).getDate())), h('span', { class: 'fd-m' }, monthShort(at)), h('span', { class: 'fd-y' }, String(new Date(at).getFullYear()))),
          h('div', { class: 'hi-b' },
            h('p', { class: 'hi-t' }, v ? t('pt.visits.item', { d: day(localDate(at)), t: timeOf(at) }) : t('pt.visits.itemAfter', { d: day(localDate(at)) })),
            v ? h('p', { class: 'hi-s' }, [visitStatus(v.status), who].filter(Boolean).join(', ')) : null,
            r.after ? afterCard(r.after, { title: t('pl.after.title') }) : v?.status === 'confirmed' ? h('p', { class: 'muted' }, t('pt.visits.noAfter')) : null));
      })) : empty(t('pt.visits.noHistory'), t('pt.visits.noHistoryText'))));
}
