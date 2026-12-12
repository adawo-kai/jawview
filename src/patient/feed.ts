// «Врач» — переписка с врачом этого лечения: лента по дням (снимок → что беспокоит → ответ врача →
// диагноз → приём → после приёма), отметки на зубах и поле сообщения внизу под пальцем. Главное на
// сейчас и маршрут — на экране «Лечение» (home.ts).
import { t } from '../shared/i18n';
import { $, day, dayLabel, daysFrom, h, monthShort, parseLocal, timeOf, when } from '../platform/dom';
import { icon } from '../platform/icons';
import { status, symptom, toothName } from '../platform/labels';
import {
  DEMO_STUDY, MARK_STATUSES, SYMPTOMS, fmtPhone, localDate, marksFromViewerNotes, viewerNotesKey,
  type Actor, type Clinic, type DoctorCard, type Mark, type MarkStatus, type Msg, type Patient, type Symptom,
} from '../platform/store';
import { toothChart } from '../platform/teeth';
import { afterCard, dxCard, marksCard, marksList, viaMark, visitCard, type AfterMsg, type VisitMsg } from '../platform/thread';
import { L, area, avatar, clearDrafts, clearErr, draft, drafts, errBox, errText, field, firstName, openDialog, showErr, toast } from '../platform/ui';
import { ctx, doctorLine, focusSoon, onForget, place, store, toCalendar, val } from './ctx';

const isVisit = (m: Msg): m is VisitMsg => m.kind === 'visit';
const isAfter = (m: Msg): m is AfterMsg => m.kind === 'aftercare';
const openVisit = (m: VisitMsg, now: number) => (m.status === 'proposed' || m.status === 'confirmed') && Date.parse(m.when) > now;

// ---------- состояние ленты ----------
/** Черта «Новые» стоит там, где была, пока человек в ленте: иначе она исчезала бы сразу */
let since: { pid: string; at: number } | null = null;
let showOlder = false;
let marksOpen = false;
/** Черновик отметок: изменения к последним отправленным — новые и исправленные зубы и убранные.
 *  Врачу уходит вся картина целиком, чтобы его сводка «что беспокоит» была полной. */
const markDraft = new Map<number, Mark>();
const markGone = new Set<number>();
let draftFor = '', pickFdi = 0;
onForget(() => { since = null; showOlder = false; marksOpen = false; markDraft.clear(); markGone.clear(); pickFdi = 0; draftFor = ''; });
/** Ушли из ленты в другой раздел: черта «Новые» встанет заново, когда вернутся */
export const leaveFeed = () => { since = null; };
const sameMark = (a: Mark | undefined, b: Mark) => !!a && a.status === b.status && a.text === b.text && a.sym.join() === b.sym.join();

// ---------- действия с приёмом ----------
export function visitActions(a: Actor) {
  return {
    answer: (m: VisitMsg, yes: boolean) => {
      if (!yes) { decline(a, m); return; }
      try { store.answerVisit(a, m.id, true); toast(t('pt.visit.confirmed'), { kind: 'ok', action: [t('pl.visit.cal'), () => toCalendar(a, { id: m.id, when: m.when })] }); } catch (e) { toast(errText(e), { kind: 'err' }); }
      ctx.render();
    },
    calendar: (m: VisitMsg) => toCalendar(a, { id: m.id, when: m.when }),
  };
}
function decline(a: Actor, m: VisitMsg) {
  openDialog({
    title: t(m.status === 'confirmed' ? 'pt.decline.titleBooked' : 'pt.decline.title'),
    body: (close) => {
      const note = h('textarea', { id: 'd-note', rows: 3, maxlength: 300, placeholder: t('pt.decline.ph') });
      return [
        h('p', { class: 'dlg-text' }, t('pt.decline.text')),
        field(t('pt.decline.why'), note),
        errBox('d-err'),
        h('div', { class: 'dlg-acts' },
          h('button', { class: 'btn btn-quiet', type: 'button', onclick: close }, t('pl.cancel')),
          h('button', {
            class: 'btn btn-primary', type: 'button', onclick: () => {
              try { store.answerVisit(a, m.id, false, note.value); close(); toast(t('pt.decline.done'), { kind: 'ok' }); ctx.render(); } catch (e) { showErr('d-err', errText(e)); }
            },
          }, t('pt.decline.send'))),
      ];
    },
    onClose: () => clearErr('d-err'),
  });
}
/** Билет приёма с действиями пациента, врачом и адресом */
export function ticket(a: Actor, m: VisitMsg, now: number, big = false) {
  const { c, d } = store.patientMe(a);
  return visitCard(m, { me: 'patient', now, actions: visitActions(a), big, who: doctorLine(d) || undefined, place: place(c) || undefined });
}

// ---------- лента ----------

function entry(kind: string, head: Node | string, at: number | null, body: (Node | null)[], o: { mine?: boolean; cont?: boolean; id?: string } = {}) {
  return h('article', { class: `fd-e k-${kind}${o.mine ? ' mine' : ''}${o.cont ? ' cont' : ''}`, ...(o.id ? { 'data-id': o.id } : {}) },
    o.cont ? null : h('header', { class: 'fd-h' }, h('span', { class: 'fd-k' }, head), at !== null ? h('time', { datetime: new Date(at).toISOString() }, timeOf(at)) : null),
    ...body);
}

function msgEntry(a: Actor, m: Msg, prev: Msg | undefined, now: number): Node {
  const doc = () => L(store.person(a, m.by)?.name ?? t('pl.doctorWord'));
  const cont = !!prev && m.kind === 'text' && prev.kind === 'text' && prev.from === m.from && prev.by === m.by && m.at - prev.at < 10 * 60_000;
  const mine = m.from === 'patient';
  switch (m.kind) {
    case 'text': return entry('text', mine ? t('pt.fe.you') : h('span', { class: 'fd-who' }, avatar(doc(), 'sm'), doc()), m.at, [h('p', { class: 'msg-t' }, L(m.text)), viaMark(m, 'patient')], { mine, cont, id: m.id });
    case 'marks': return entry('marks', t('pt.fe.marks'), m.at, [marksCard(m)], { mine: true, id: m.id });
    case 'diagnosis': return entry('dx', t('pt.fe.dx', { n: doc() }), m.at, [dxCard(m)], { id: m.id });
    case 'visit': return entry('visit', t(m.status === 'proposed' ? 'pt.fe.offer' : 'pt.fe.visit'), m.at, [ticket(a, m, now)], { id: m.id });
    case 'aftercare': return entry('after', t('pt.fe.after', { n: doc() }), m.at, [afterCard(m)], { id: m.id });
    case 'event': return h('p', { class: 'fd-ev' }, icon('swap'), t(m.event === 'referred' ? 'pl.ev.ref' : 'pl.ev.toYou', { name: L(store.person(a, m.to)?.name ?? '') }));
  }
}

function scanEntry(p: Patient) {
  const demo = p.studyUid === DEMO_STUDY;
  return entry('scan', t('pt.fe.scan'), null, [
    h('p', { class: 'fd-t' }, t(demo ? 'pt.scan.demoText' : 'pt.scan.text')),
    h('div', { class: 'fd-acts' }, h('a', { class: 'btn btn-quiet', href: demo ? './viewer.html?demo=2' : './viewer.html', target: '_blank', rel: 'noopener' }, icon('scan'), t('pt.scan.open'))),
    h('p', { class: 'privacy' }, icon('lock'), t('pt.scan.private')),
  ]);
}

/** День на ленте: число крупно, месяц — мелко, как кадр на плёнке */
function dayRow(at: number, now: number, items: Node[], cls = '') {
  const today = daysFrom(at, now) === 0;
  return h('li', { class: `fd-d${today ? ' today' : ''}${cls ? ` ${cls}` : ''}` },
    h('div', { class: 'fd-date', title: dayLabel(at, now) },
      h('span', { class: 'fd-n', 'aria-hidden': 'true' }, String(new Date(at).getDate())),
      h('span', { class: 'fd-m', 'aria-hidden': 'true' }, monthShort(at)),
      h('span', { class: 'sr' }, dayLabel(at, now))),
    h('div', { class: 'fd-items' }, items));
}
export function feedView(a: Actor) {
  const { p, c, d } = store.patientMe(a);
  const now = Date.now();
  const th = store.thread(a, p.id);
  if (!since || since.pid !== p.id) since = { pid: p.id, at: store.readSince(a, p.id) };
  const readAt = since.at;

  // эпизод — со дня снимка; всё, что раньше, — свёрнуто в «Раньше»
  const start = parseLocal(p.scanDate);
  const cut = Number.isNaN(start) ? 0 : start;
  const older = th.filter((m) => m.at < cut);
  const recent = th.filter((m) => m.at >= cut);

  const rows: Node[] = [];
  const pushDays = (msgs: Msg[], withScan: boolean, cls = '') => {
    let cur = '', items: Node[] = [], dayAt = 0, prev: Msg | undefined, marked = false;
    const flush = () => { if (items.length) rows.push(dayRow(dayAt, now, items, cls)); items = []; };
    const list: (Msg | 'scan')[] = withScan && p.studyUid ? ['scan', ...msgs] : msgs;
    for (const m of list) {
      const at = m === 'scan' ? (Number.isNaN(start) ? now : start) : m.at;
      const k = localDate(at);
      if (k !== cur) { flush(); cur = k; dayAt = at; prev = undefined; }
      if (m === 'scan') { items.push(scanEntry(p)); continue; }
      if (!marked && !cls && m.from === 'doctor' && m.kind !== 'event' && m.at > readAt && th.indexOf(m) > 0) {
        items.push(h('p', { class: 'fd-new', id: 'newMsgs' }, h('span', {}, t('pl.newMsgs'))));
        marked = true;
      }
      items.push(msgEntry(a, m, prev, now));
      prev = m;
    }
    flush();
  };
  if (older.length) {
    rows.push(h('li', { class: 'fd-older' }, h('button', {
      type: 'button', class: 'btn btn-text', 'data-k': 'older', 'aria-expanded': showOlder ? 'true' : 'false',
      onclick: () => { showOlder = !showOlder; ctx.render(); },
    }, icon('down', showOlder ? 'flip' : ''), t(showOlder ? 'pt.fe.olderHide' : 'pt.fe.older', { n: older.length }))));
    if (showOlder) pushDays(older, false, 'old');
  }
  pushDays(recent, true);

  const doc = d ? h('div', { class: 'chat-h' }, avatar(d.name, 'lg'), h('div', {},
    h('h1', { tabindex: -1 }, L(d.name)),
    h('p', { class: 'pt-sub' }, [d.area ? t(`pl.area.${d.area}`) : L(d.spec), L(c.name)].filter(Boolean).join(', '))))
    : h('header', { class: 'pt-hero' }, h('h1', { tabindex: -1 }, t('pt.chat.title')), h('p', { class: 'pt-sub' }, L(c.name)));
  const editorOpen = marksOpen || markDraft.size > 0 || markGone.size > 0 || pickFdi > 0;
  return h('div', { class: 'pt-page pt-chat' },
    doc,
    h('section', { class: 'feed', 'aria-label': t('pt.feed.story') },
      h('ol', { class: 'fd', 'data-stick-page': '' }, rows)),
    editorOpen ? h('section', { class: 'pt-sec marks-sec', id: 'marks' }, h('h2', {}, t('pt.marks.title')), h('p', { class: 'fd-t' }, t('pt.marks.tap')), marksPanel(a, p)) : null,
    composer(a, th.length));
}

// ---------- поле сообщения ----------
function composer(a: Actor, n: number) {
  const pid = a.id;
  const send = (e?: Event) => {
    e?.preventDefault();
    const text = val('c-text').trim();
    if (!text) { $('c-text')?.focus(); return; }
    try {
      store.send(a, pid, { kind: 'text', text });
      clearDrafts('c-text'); clearErr('c-err');
      since = { pid, at: Date.now() };
      ctx.render();
      requestAnimationFrame(() => scrollTo(0, document.documentElement.scrollHeight));
      focusSoon('c-text');
    } catch (err) { showErr('c-err', errText(err)); }
  };
  const ta = area('c-text', { rows: 1, maxlength: 2000, placeholder: t('pt.chat.ph'), 'aria-label': t('pt.chat.ph'), enterkeyhint: 'send' });
  ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) send(e); });
  const quick = (k: string) => h('button', {
    type: 'button', class: 'chipb', 'data-k': `q-${k}`,
    onclick: () => { const v = t(`pt.q.${k}`); drafts.set('c-text', draft('c-text') ? `${draft('c-text')} ${v}` : v); ctx.render(); focusSoon('c-text'); },
  }, t(`pt.q.${k}`));
  return h('div', { class: 'composer-wrap' },
    n < 4 ? h('div', { class: 'chips quick', role: 'group', 'aria-label': t('pt.q.label') }, quick('urgent'), quick('cost'), quick('move')) : null,
    h('form', { class: 'composer', onsubmit: send },
      h('button', {
        type: 'button', class: 'icon-btn tooth-btn', 'data-k': 'marks-open', 'aria-label': t('pt.chat.marks'), title: t('pt.chat.marks'), 'aria-pressed': marksOpen ? 'true' : 'false',
        onclick: () => { marksOpen = !marksOpen; if (!marksOpen) { pickFdi = 0; } ctx.render(); if (marksOpen) requestAnimationFrame(() => $('marks')?.scrollIntoView({ behavior: 'smooth', block: 'start' })); },
      }, icon('tooth')),
      ta,
      h('button', { class: 'btn btn-primary send', type: 'submit', 'aria-label': t('pl.send'), 'data-k': 'c-send' }, icon('send'))),
    h('p', { class: 'composer-h' }, t('pt.chat.hint')),
    errBox('c-err'));
}

// ---------- что беспокоит: отметки на зубах ----------
export function marksPanel(a: Actor, p: Patient) {
  if (draftFor !== p.id) { markDraft.clear(); markGone.clear(); pickFdi = 0; draftFor = p.id; clearDrafts('m-note'); }
  let fromViewer: Mark[] = [];
  if (p.studyUid) try { fromViewer = marksFromViewerNotes(localStorage.getItem(viewerNotesKey(p.studyUid))); } catch { /* хранилище недоступно */ }
  const sent = store.latest(a, p.id, 'marks');
  const base = new Map((sent?.marks ?? []).map((m) => [m.fdi, m]));
  // что видно на схеме сейчас: отправленное, поверх — черновик, без убранного
  const shown = new Map(base);
  for (const f of markGone) shown.delete(f);
  for (const [f, m] of markDraft) shown.set(f, m);
  const fresh = fromViewer.filter((m) => !sameMark(shown.get(m.fdi), m));
  const send = () => {
    clearErr('m-err');
    try {
      store.send(a, p.id, { kind: 'marks', marks: [...shown.values()].sort((x, y) => x.fdi - y.fdi) });
    } catch (e) { showErr('m-err', errText(e)); return; }
    markDraft.clear(); markGone.clear(); pickFdi = 0; marksOpen = false;
    const note = draft('m-note').trim();
    if (note) {
      try { store.send(a, p.id, { kind: 'text', text: note }); clearDrafts('m-note'); } catch (e) { showErr('m-err', errText(e)); ctx.render(); return; }
    }
    toast(t('pt.marks.sentToast'), { kind: 'ok' });
    ctx.render();
  };
  const list = [...markDraft.values()].sort((x, y) => x.fdi - y.fdi);
  const gone = [...markGone].sort((x, y) => x - y);
  const changes = list.length + gone.length;
  return h('div', { class: 'card marks-ed' },
    fresh.length ? h('div', { class: 'import' },
      icon('scan'),
      h('p', {}, t('pt.marks.import', { n: fresh.length })),
      h('button', { class: 'btn btn-primary btn-sm', type: 'button', 'data-k': 'm-import', onclick: () => { fresh.forEach((m) => { markDraft.set(m.fdi, m); markGone.delete(m.fdi); }); ctx.render(); } }, t('pt.marks.importBtn'))) : null,
    toothChart({
      label: t('pt.marks.chart'), marks: new Map([...shown.values()].map((m) => [m.fdi, m.status])), selected: pickFdi ? new Set([pickFdi]) : undefined,
      onPick: (f) => { pickFdi = pickFdi === f ? 0 : f; ctx.render(); },
    }),
    pickFdi ? markEditor(pickFdi, shown.get(pickFdi), base.has(pickFdi)) : null,
    changes ? h('div', { class: 'm-draft' },
      h('p', { class: 'card-k' }, t('pt.marks.draft', { n: changes })),
      list.length ? marksList(list) : null,
      gone.length ? h('p', { class: 'muted small' }, t('pt.marks.gone', { list: gone.join(', ') })) : null,
      field(t('pt.marks.note'), area('m-note', { rows: 2, maxlength: 2000, placeholder: t('pt.marks.noteph') })),
      errBox('m-err'),
      h('button', { class: 'btn btn-primary btn-lg', type: 'button', 'data-k': 'm-send', onclick: send, disabled: shown.size ? undefined : true }, icon('send'), t('pt.marks.send', { n: shown.size })),
      shown.size ? null : h('p', { class: 'muted small' }, t('pt.marks.empty')))
      : null);
}
function markEditor(fdi: number, cur: Mark | undefined, wasSent: boolean) {
  const base: Mark = cur ?? { fdi, status: 'pain', sym: [], text: '' };
  const put = (m: Mark) => { markDraft.set(fdi, m); markGone.delete(fdi); ctx.render(); };
  return h('div', { class: 'medit', role: 'group', 'aria-label': toothName(fdi) },
    h('p', { class: 'medit-t' }, toothName(fdi)),
    h('div', { class: 'chips', role: 'group', 'aria-label': t('pt.marks.what') },
      MARK_STATUSES.filter((s) => s !== 'note').map((s: MarkStatus) => h('button', {
        type: 'button', 'data-k': `ms-${s}`, class: `chipb st-${s}`, 'aria-pressed': cur?.status === s ? 'true' : 'false', onclick: () => put({ ...base, status: s }),
      }, status(s)))),
    cur?.status === 'pain' ? h('div', { class: 'chips', role: 'group', 'aria-label': t('pt.marks.when') },
      h('span', { class: 'chips-l' }, t('pt.marks.when')),
      SYMPTOMS.map((s: Symptom) => h('button', {
        type: 'button', 'data-k': `sy-${s}`, class: 'chipb', 'aria-pressed': cur.sym.includes(s) ? 'true' : 'false',
        onclick: () => put({ ...cur, sym: cur.sym.includes(s) ? cur.sym.filter((x) => x !== s) : [...cur.sym, s] }),
      }, symptom(s)))) : null,
    h('div', { class: 'medit-acts' },
      cur ? h('button', { class: 'btn btn-text', type: 'button', 'data-k': 'm-del', onclick: () => { markDraft.delete(fdi); if (wasSent) markGone.add(fdi); pickFdi = 0; ctx.render(); } }, t('pt.marks.remove')) : null,
      h('button', { class: 'btn btn-quiet btn-sm', type: 'button', 'data-k': 'm-ok', onclick: () => { pickFdi = 0; ctx.render(); } }, t('pt.marks.done'))));
}
