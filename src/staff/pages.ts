// Разделы приложения клиники: «Сегодня», «Пациенты», «Сообщения», «Приёмы», «Мой профиль», «Ещё».
// Что показать, решает «сервер»: врач видит своих пациентов и их переписку, администратор —
// всех пациентов клиники, но без переписки и отметок.
import { t } from '../shared/i18n';
import { install, installState } from '../shared/pwa';
import { $, dayLabel, daysFrom, fullDate, h, timeOf } from '../platform/dom';
import { icon, type IconName } from '../platform/icons';
import { role, stage as stageName, visitStatus } from '../platform/labels';
import { LIMITS, STAFF_NOTIFY, STAGES, fmtPhone, type Actor, type Appt, type Msg, type Row, type Stage, type Staff } from '../platform/store';
import { preview } from '../platform/thread';
import {
  L, ago, area, avatar, clearDrafts, clearErr, dur, empty, errBox, errText, field, firstName, input, langPicker, openDialog, opt, radios, select, showErr, toast,
} from '../platform/ui';
import { reviewBanner } from './admin';
import { badge, ctx, iconBtn, pageHead, stageChip, store } from './ctx';
import { cardDialog, conversation, jawOf, newPatientDialog } from './patient';

const val = (id: string) => ($(id) as HTMLInputElement | null)?.value ?? '';
/** Последнее сообщение переписки (кроме служебных) — для превью */
function lastMsg(a: Actor, pid: string): Msg | undefined {
  const th = store.thread(a, pid);
  for (let i = th.length - 1; i >= 0; i--) if (th[i].kind !== 'event') return th[i];
  return undefined;
}
const section = (title: string, extra: Node | null, ...kids: (Node | null | false)[]) =>
  h('section', { class: 'blk' }, h('div', { class: 'blk-h' }, h('h2', {}, title), extra), ...kids);

// ---------- Сегодня ----------
function greeting(name: string, now: number) {
  const hr = new Date(now).getHours();
  return t(hr >= 5 && hr < 12 ? 'st.today.morning' : hr >= 12 && hr < 18 ? 'st.today.day' : 'st.today.evening', { n: firstName(name) });
}
/** Очередь врача: кто ждёт ответа — дольше всех сверху */
function queueItem(a: Actor, r: Row, now: number) {
  const last = lastMsg(a, r.p.id);
  return h('li', {}, h('a', { class: 'q-item', href: `#/inbox/${r.p.id}`, 'data-k': `q-${r.p.id}` },
    avatar(r.p.name),
    h('span', { class: 'q-main' },
      h('span', { class: 'q-n' }, L(r.p.name)),
      h('span', { class: 'q-pv' }, last ? preview(last, 'doctor') : stageName(r.stage))),
    jawOf(r.marks),
    h('span', { class: 'q-meta' },
      r.waitSince ? h('span', { class: 'wait' }, icon('clock'), t('st.today.waits', { d: dur(now - r.waitSince) })) : null,
      badge(r.unread))));
}
function agenda(a: Actor, s: Staff, list: Appt[], names: Map<string, string>, docs: Map<string, string>, now: number) {
  let lastDay = '';
  const out: Node[] = [];
  for (const x of list) {
    const d = dayLabel(x.at, now);
    if (d !== lastDay) { out.push(h('li', { class: 'ag-day' }, d)); lastDay = d; }
    out.push(h('li', { class: `ag vs-${x.status}${x.at < now ? ' past' : ''}` },
      h('time', { class: 'ag-t', datetime: x.when }, timeOf(x.at)),
      h('span', { class: 'ag-main' },
        h('a', { class: 'ag-n', href: `#/p/${x.patientId}` }, L(names.get(x.patientId) ?? '—')),
        s.admin ? h('span', { class: 'ag-d' }, x.doctorId === s.id ? t('st.you') : L(docs.get(x.doctorId) ?? '—')) : null,
        x.note ? h('q', { class: 'ag-note' }, x.note) : null),
      h('span', { class: `vs vs-${x.status}` }, visitStatus(x.status))));
  }
  return h('ul', { class: 'agenda' }, out);
}
export function todayView(a: Actor) {
  const { s, c } = store.staffMe(a);
  const now = Date.now();
  const rows = store.rows(a);
  const names = new Map(rows.map((r) => [r.p.id, r.p.name]));
  const docs = new Map(store.team(a).map((x) => [x.id, x.name]));
  const mine = rows.filter((r) => r.p.doctorId === s.id);
  const scope = s.admin ? rows : mine;
  const queue = s.doctor ? mine.filter((r) => r.stage === 'waiting' || r.unread > 0).sort((x, y) => (x.waitSince ?? x.last) - (y.waitSince ?? y.last)) : [];
  const soon = store.appointments(a, s.admin ? {} : { doctorId: s.id })
    .filter((x) => (x.status === 'proposed' || x.status === 'confirmed') && x.at > now - 3_600_000 && daysFrom(x.at, now) <= 1);
  const invited = scope.filter((r) => r.stage === 'invited').sort((x, y) => x.p.createdAt - y.p.createdAt);

  const queueBlock = s.doctor ? section(t('st.today.queue'), queue.length ? h('span', { class: 'count' }, String(queue.length)) : null,
    queue.length ? h('ul', { class: 'queue card' }, queue.map((r) => queueItem(a, r, now)))
      : empty(t('st.today.queueEmpty'), t('st.today.queueEmptyText'))) : null;
  const agendaBlock = section(t('st.today.agenda'), h('a', { class: 'more-link', href: '#/visits' }, t('st.today.allVisits')),
    soon.length ? h('div', { class: 'card' }, agenda(a, s, soon, names, docs, now)) : empty(t('st.today.agendaEmpty'), s.doctor ? t('st.today.agendaHint') : undefined));
  const invitedBlock = invited.length ? section(t('st.today.invited'), h('span', { class: 'count' }, String(invited.length)),
    h('p', { class: 'muted small' }, t('st.today.invitedText')),
    h('ul', { class: 'inv card' }, invited.slice(0, 6).map((r) => h('li', { class: 'inv-i' },
      avatar(r.p.name),
      h('span', { class: 'inv-main' }, h('a', { href: `#/p/${r.p.id}` }, L(r.p.name)), h('small', {}, t('st.today.added', { d: ago(r.p.createdAt, now) }))),
      iconBtn('key', t('st.p.card'), () => cardDialog(a, r.p.id), `inv-${r.p.id}`)))),
    invited.length > 6 ? h('a', { class: 'more-link', href: '#/patients' }, t('st.today.invitedAll', { n: invited.length })) : null) : null;
  // администратор видит, сколько пациентов ждут ответа у каждого врача, — но не сами сообщения
  const doctors = s.admin ? store.doctors(a) : [];
  const docBlock = doctors.length ? section(t('st.today.doctors'), null, h('ul', { class: 'docs card' }, doctors.map((d) => {
    const w = rows.filter((r) => r.p.doctorId === d.id && r.stage === 'waiting');
    const longest = w.reduce((m, r) => Math.min(m, r.waitSince ?? now), now);
    return h('li', { class: 'doc-i' }, avatar(d.name),
      h('span', { class: 'doc-main' }, h('b', {}, d.id === s.id ? `${L(d.name)} (${t('st.you')})` : L(d.name)),
        h('small', {}, w.length ? t('st.today.docWaiting', { n: w.length, d: dur(now - longest) }) : t('st.today.docClear'))),
      w.length ? h('span', { class: 'chip chip-waiting' }, String(w.length)) : h('span', { class: 'ok-dot', 'aria-hidden': 'true' }, icon('check')));
  }))) : null;
  const firstRun = rows.length === 0 ? h('section', { class: 'card first-run' },
    h('h2', {}, t('st.first.title')),
    h('ol', { class: 'first-steps' }, h('li', {}, t('st.first.s1')), h('li', {}, t('st.first.s2')), h('li', {}, t('st.first.s3'))),
    c.status === 'active' && (s.admin || s.doctor) ? h('button', { class: 'btn btn-primary', type: 'button', onclick: () => newPatientDialog(a) }, icon('plus'), t('st.newPatient')) : null) : null;

  return h('div', { class: 'page today' },
    h('header', { class: 'page-h today-h' },
      h('div', { class: 'page-ht' }, h('h1', { tabindex: -1 }, greeting(s.name, now)), h('p', { class: 'page-sub' }, `${fullDate(now)}. ${L(c.name)}`))),
    c.status === 'review' ? reviewBanner(a, s) : null,
    firstRun,
    h('div', { class: 'cols' },
      h('div', { class: 'col-main' }, s.doctor ? queueBlock : agendaBlock, !s.doctor ? invitedBlock : null),
      h('aside', { class: 'col-side' }, s.doctor ? agendaBlock : null, s.doctor ? invitedBlock : null, docBlock)));
}

// ---------- Пациенты ----------
const pf = { q: '', stage: '' as Stage | '', doc: '', mine: false };
export const resetFilters = () => { pf.q = ''; pf.stage = ''; pf.doc = ''; pf.mine = false; };
export function patientsView(a: Actor) {
  const { s, c } = store.staffMe(a);
  const now = Date.now();
  const base = { q: pf.q, doctorId: pf.doc || undefined, mine: pf.mine || undefined };
  const all = store.rows(a);
  const found = store.rows(a, base);
  const rows = pf.stage ? found.filter((r) => r.stage === pf.stage) : found;
  const counts = new Map<Stage, number>();
  for (const r of found) counts.set(r.stage, (counts.get(r.stage) ?? 0) + 1);
  const docs = s.admin ? store.doctors(a) : [];
  const showDoc = s.admin;
  const showJaw = s.doctor;

  const q = h('input', { id: 'pq', type: 'search', maxlength: 80, autocomplete: 'off', spellcheck: false, placeholder: t('st.list.search'), 'aria-label': t('st.list.search'), enterkeyhint: 'search' });
  q.value = pf.q;
  q.addEventListener('input', () => { pf.q = q.value; ctx.render(); });
  const chip = (v: Stage | '', label: string, n: number) => h('button', {
    type: 'button', class: 'fchip', 'data-k': `f-${v || 'all'}`, 'aria-pressed': pf.stage === v ? 'true' : 'false', onclick: () => { pf.stage = v; ctx.render(); },
  }, label, h('span', { class: 'fchip-n' }, String(n)));
  const docSel = showDoc && docs.length > 1 ? select('pdoc', [['', t('st.list.allDocs')], ...docs.map((d) => [d.id, d.id === s.id ? `${L(d.name)} (${t('st.you')})` : L(d.name)] as [string, string])], pf.doc, { 'aria-label': t('st.list.docL') }) : null;
  docSel?.addEventListener('change', () => { pf.doc = docSel.value; ctx.render(); });
  const filtered = !!(pf.q || pf.stage || pf.doc || pf.mine);

  const head = h('div', { class: `prow prow-h${showJaw ? ' jaw' : ''}${showDoc ? ' doc' : ''}`, 'aria-hidden': 'true' },
    h('span', {}), h('span', {}, t('st.list.patient')), showJaw ? h('span', {}, t('st.list.marks')) : null, h('span', {}, t('st.list.stage')),
    showDoc ? h('span', {}, t('st.list.doctor')) : null, h('span', {}, t('st.list.last')), h('span', {}));
  const item = (r: Row) => h('li', {}, h('a', { class: `prow${showJaw ? ' jaw' : ''}${showDoc ? ' doc' : ''}`, href: `#/p/${r.p.id}`, 'data-k': `pr-${r.p.id}` },
    avatar(r.p.name),
    h('span', { class: 'pr-n' }, h('b', {}, L(r.p.name)), h('small', {}, fmtPhone(r.p.phone))),
    showJaw ? h('span', { class: 'pr-jaw' }, r.p.doctorId === s.id ? jawOf(r.marks) ?? h('span', { class: 'muted' }, '—') : h('span', { class: 'muted small' }, t('st.list.notMine'))) : null,
    h('span', { class: 'pr-st' }, stageChip(r.stage, r.waitSince, now)),
    showDoc ? h('span', { class: 'pr-d' }, r.doctor ? (r.doctor.id === s.id ? t('st.you') : L(r.doctor.name)) : '—') : null,
    h('span', { class: 'pr-l' }, ago(r.last, now)),
    h('span', { class: 'pr-u' }, badge(r.unread))));

  return h('div', { class: 'page patients' },
    pageHead(t('st.nav.patients'), all.length ? t('st.list.sub', { n: all.length }) : null),
    h('div', { class: 'toolbar' },
      h('label', { class: 'search' }, icon('search'), q),
      docSel,
      s.admin && s.doctor ? h('button', { type: 'button', class: 'fchip', 'data-k': 'f-mine', 'aria-pressed': pf.mine ? 'true' : 'false', onclick: () => { pf.mine = !pf.mine; ctx.render(); } }, t('st.list.mine')) : null),
    h('div', { class: 'filters', role: 'group', 'aria-label': t('st.list.stageL') },
      chip('', t('st.list.all'), found.length), STAGES.filter((st) => counts.get(st) || pf.stage === st).map((st) => chip(st, stageName(st), counts.get(st) ?? 0))),
    h('p', { class: 'sr', role: 'status' }, t('st.list.shown', { n: rows.length, all: all.length })),
    rows.length ? h('div', { class: 'plist card' }, head, h('ul', {}, rows.map(item)))
      : all.length ? empty(t('st.list.none'), t('st.list.noneText'), filtered ? h('button', { class: 'btn btn-quiet', type: 'button', onclick: () => { resetFilters(); ctx.render(); } }, t('st.list.reset')) : null)
        : empty(t('st.list.empty'), t('st.list.emptyText')));
}

// ---------- Сообщения ----------
let onlyWaiting = false;
export function inboxView(a: Actor, pid?: string) {
  const now = Date.now();
  const all = store.rows(a, { mine: true });
  const rows = onlyWaiting ? all.filter((r) => r.stage === 'waiting' || r.unread) : all;
  const waiting = all.filter((r) => r.stage === 'waiting' || r.unread).length;
  let conv: Node;
  try { conv = pid ? conversation(a, pid) : h('section', { class: 'conv conv-empty' }, empty(t('st.inbox.pick'), all.length ? t('st.inbox.pickText') : undefined)); } catch {
    conv = h('section', { class: 'conv conv-empty' }, empty(t('st.p.notFound'), t('st.p.notFoundText')));
  }
  return h('div', { class: `page inbox${pid ? ' has-conv' : ''}` },
    h('nav', { class: 'ib-list', 'aria-label': t('st.inbox.list') },
      h('div', { class: 'ib-h' },
        h('h1', { tabindex: -1 }, t('st.nav.inbox')),
        h('button', { type: 'button', class: 'fchip', 'data-k': 'ib-wait', 'aria-pressed': onlyWaiting ? 'true' : 'false', onclick: () => { onlyWaiting = !onlyWaiting; ctx.render(); } },
          t('st.inbox.waiting'), h('span', { class: 'fchip-n' }, String(waiting)))),
      rows.length ? h('ul', { class: 'ib-ul', 'data-scroll': 'ib' }, rows.map((r) => {
        const last = lastMsg(a, r.p.id);
        const on = r.p.id === pid;
        return h('li', {}, h('a', { class: `ib-item${on ? ' on' : ''}${r.unread ? ' unread' : ''}`, href: `#/inbox/${r.p.id}`, 'data-k': `ib-${r.p.id}`, 'aria-current': on ? 'page' : undefined },
          avatar(r.p.name),
          h('span', { class: 'ib-main' },
            h('span', { class: 'ib-top' }, h('b', {}, L(r.p.name)), h('time', {}, last ? ago(last.at, now) : '')),
            h('span', { class: 'ib-pv' }, last ? preview(last, 'doctor') : stageName(r.stage))),
          badge(r.unread)));
      })) : empty(onlyWaiting ? t('st.today.queueEmpty') : t('st.inbox.empty'), onlyWaiting ? undefined : t('st.inbox.emptyText'))),
    conv);
}

// ---------- Приёмы ----------
const vf = { past: false, doc: '' };
export function visitsView(a: Actor) {
  const { s } = store.staffMe(a);
  const now = Date.now();
  const names = new Map(store.rows(a).map((r) => [r.p.id, r.p.name]));
  const team = store.team(a);
  const docs = new Map(team.map((x) => [x.id, x.name]));
  const all = store.appointments(a, vf.doc ? { doctorId: vf.doc } : {});
  const list = vf.past ? all.filter((x) => daysFrom(x.at, now) < 0).reverse() : all.filter((x) => daysFrom(x.at, now) >= 0);
  const upcoming = all.filter((x) => daysFrom(x.at, now) >= 0);
  const docList = store.doctors(a);
  const docSel = s.admin && docList.length > 1 ? select('vdoc', [['', t('st.list.allDocs')], ...docList.map((d) => [d.id, d.id === s.id ? `${L(d.name)} (${t('st.you')})` : L(d.name)] as [string, string])], vf.doc, { 'aria-label': t('st.list.docL') }) : null;
  docSel?.addEventListener('change', () => { vf.doc = docSel.value; ctx.render(); });
  const seg = (past: boolean, label: string) => h('button', { type: 'button', role: 'tab', 'aria-selected': vf.past === past ? 'true' : 'false', 'data-k': `vseg-${past ? 'p' : 'u'}`, onclick: () => { vf.past = past; ctx.render(); } }, label);
  const conf = upcoming.filter((x) => x.status === 'confirmed').length, prop = upcoming.filter((x) => x.status === 'proposed').length;
  return h('div', { class: 'page visits' },
    pageHead(t('st.nav.visits'), upcoming.length ? t('st.visits.sub', { c: conf, p: prop }) : null),
    h('div', { class: 'toolbar' },
      h('div', { class: 'seg', role: 'tablist', 'aria-label': t('st.visits.when') }, seg(false, t('st.visits.upcoming')), seg(true, t('st.visits.past'))),
      docSel),
    list.length ? h('div', { class: 'card' }, agenda(a, s, list, names, docs, now))
      : empty(t(vf.past ? 'st.visits.nonePast' : 'st.visits.none'), s.doctor && !vf.past ? t('st.visits.noneText') : undefined));
}

// ---------- Мой профиль ----------
function tplDialog(a: Actor, i?: number) {
  const { s } = store.staffMe(a);
  openDialog({
    title: t(i === undefined ? 'st.me.tplAdd' : 'st.me.tplEdit'),
    body: (close) => {
      const ta = h('textarea', { id: 'tpl-t', rows: 4, maxlength: LIMITS.template, placeholder: t('st.me.tplPh') });
      if (i !== undefined) ta.value = L(s.templates[i] ?? '');
      const save = (e: Event) => {
        e.preventDefault();
        clearErr('tpl-err');
        const text = ta.value.trim();
        if (!text) { showErr('tpl-err', t('pl.err.required')); ta.focus(); return; }
        const next = [...s.templates];
        if (i === undefined) next.push(text); else next[i] = text;
        try { store.updateProfile(a, { templates: next }); close(); toast(t('st.me.tplSaved'), { kind: 'ok' }); ctx.render(); } catch (err) { showErr('tpl-err', errText(err)); }
      };
      return h('form', { class: 'form', onsubmit: save, novalidate: true },
        field(t('st.me.tplText2'), ta, t('st.me.tplHint')),
        errBox('tpl-err'),
        h('div', { class: 'dlg-acts' },
          h('button', { type: 'button', class: 'btn btn-quiet', onclick: close }, t('pl.cancel')),
          h('button', { type: 'submit', class: 'btn btn-primary' }, t('st.save'))));
    },
    onClose: () => clearErr('tpl-err'),
  });
}
function delTpl(a: Actor, i: number) {
  const { s } = store.staffMe(a);
  const before = [...s.templates];
  try { store.updateProfile(a, { templates: before.filter((_, k) => k !== i) }); } catch (e) { toast(errText(e), { kind: 'err' }); return; }
  ctx.render();
  toast(t('st.me.tplDeleted'), { kind: 'ok', action: [t('st.undo'), () => { try { store.updateProfile(a, { templates: before }); } catch { /* ignore */ } ctx.render(); }] });
}
function installCard() {
  const st = installState();
  return h('div', { class: 'card flat inst' },
    icon('install'),
    h('div', {},
      h('p', {}, t(st === 'done' ? 'st.inst.done' : 'st.inst.text')),
      st === 'ready' ? h('button', { class: 'btn btn-primary', type: 'button', 'data-k': 'install', onclick: async () => { await install(); ctx.render(); } }, icon('download'), t('st.inst.btn'))
        : st === 'ios' ? h('p', { class: 'muted small' }, t('st.inst.ios'))
          : st === 'no' ? h('p', { class: 'muted small' }, t('st.inst.no')) : null));
}
export function meView(a: Actor) {
  const { s, c } = store.staffMe(a);
  const save = (e: Event) => {
    e.preventDefault();
    clearErr('me-err');
    try {
      store.updateProfile(a, { name: val('me-name'), spec: val('me-spec') });
      clearDrafts('me-name', 'me-spec');
      toast(t('st.me.saved'), { kind: 'ok' });
      ctx.render();
    } catch (err) { showErr('me-err', errText(err)); }
  };
  const kv = (k: string, v: Node | string) => h('div', { class: 'kv' }, h('dt', {}, k), h('dd', {}, v));
  return h('div', { class: 'page me' },
    pageHead(t('st.nav.me')),
    h('div', { class: 'cols' },
      h('div', { class: 'col-main' },
        section(t('st.me.about'), null, h('form', { class: 'card form', onsubmit: save, novalidate: true },
          h('div', { class: 'me-id' }, avatar(s.name, 'xl'), h('div', {}, h('p', { class: 'me-n' }, L(s.name)), h('p', { class: 'muted' }, `${role(s)}, ${L(c.name)}`))),
          h('div', { class: 'row2' },
            field(t('st.f.name'), input('me-name', { required: true, maxlength: 80, autocomplete: 'name' }, s.name)),
            field(opt(t('st.f.spec')), input('me-spec', { maxlength: 80, placeholder: t('st.f.specPh') }, s.spec))),
          h('dl', { class: 'kvs' }, kv(t('st.f.phone'), fmtPhone(s.phone)), kv(t('st.me.roles'), role(s))),
          h('p', { class: 'muted small' }, t('st.me.phoneNote')),
          errBox('me-err'),
          h('div', { class: 'form-acts' }, h('button', { class: 'btn btn-primary', type: 'submit' }, t('st.save'))))),
        s.doctor ? section(t('st.me.tpl'), h('span', { class: 'count' }, `${s.templates.length}/${LIMITS.templates}`),
          h('p', { class: 'muted' }, t('st.me.tplText')),
          s.templates.length ? h('ul', { class: 'tpls card' }, s.templates.map((x, i) => h('li', { class: 'tpl-i' },
            h('p', {}, L(x)),
            h('div', { class: 'tpl-acts' }, iconBtn('edit', t('st.me.tplEdit'), () => tplDialog(a, i), `te-${i}`), iconBtn('x', t('st.me.tplDel'), () => delTpl(a, i), `td-${i}`)))))
            : empty(t('st.me.tplNone'), t('st.me.tplNoneText')),
          s.templates.length < LIMITS.templates ? h('button', { class: 'btn btn-quiet', type: 'button', 'data-k': 'tpl-add', onclick: () => tplDialog(a) }, icon('plus'), t('st.me.tplAdd')) : h('p', { class: 'muted small' }, t('st.me.tplMax', { n: LIMITS.templates }))) : null,
        section(t('st.me.notify'), null, h('div', { class: 'card' },
          radios('snotify', t('st.me.notifyQ'), STAFF_NOTIFY.map((n) => [n, t(`st.notify.${n}`), t(`st.notify.${n}H`)] as [string, string, string]), s.notify, (v) => {
            try { store.updateProfile(a, { notify: v }); toast(t('st.me.saved'), { kind: 'ok' }); } catch (e) { toast(errText(e), { kind: 'err' }); }
            ctx.render();
          }),
          h('p', { class: 'muted small' }, t('st.me.notifyProto'))))),
      h('aside', { class: 'col-side' },
        section(t('st.me.lang'), null, h('div', { class: 'card flat' }, langPicker())),
        section(t('st.inst.title'), null, installCard()),
        section(t('st.me.session'), null, h('div', { class: 'card flat' },
          h('p', {}, t('st.me.sessionText')),
          h('button', { class: 'btn btn-quiet', type: 'button', 'data-k': 'logout', onclick: () => ctx.logout() }, icon('logout'), t('st.logout')))))));
}

// ---------- Ещё (телефон) ----------
export function moreView(a: Actor) {
  const { s, c } = store.staffMe(a);
  const link = (href: string, ic: IconName, label: string, sub?: string) => h('li', {}, h('a', { class: 'more-i', href },
    icon(ic), h('span', {}, h('b', {}, label), sub ? h('small', {}, sub) : null), icon('next', 'chev')));
  return h('div', { class: 'page more' },
    pageHead(t('st.nav.more')),
    h('ul', { class: 'more-l card' },
      link('#/me', 'user', L(s.name), role(s)),
      s.doctor ? link('#/visits', 'calendar', t('st.nav.visits')) : null,
      link('#/team', 'team', t('st.nav.team')),
      link('#/clinic', 'clinic', t('st.nav.clinic'), L(c.name))),
    section(t('st.me.lang'), null, h('div', { class: 'card flat' }, langPicker())),
    h('button', { class: 'btn btn-quiet wide', type: 'button', 'data-k': 'logout-m', onclick: () => ctx.logout() }, icon('logout'), t('st.logout')));
}
