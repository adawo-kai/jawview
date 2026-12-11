// Прототип платформы «клиника — пациент» (решение Илима, 11.12.2026).
// Клиника регистрируется и заносит пациента → пациент получает флешку со снимком и код →
// открывает свою челюсть, отмечает, что беспокоит, и пишет врачу → врач отвечает, ставит
// диагноз, предлагает приём. Снимок никуда не загружается: у врача своя копия, а через
// «сервер» идут только сообщения и отметки по зубам. Здесь «сервер» — localStorage (store.ts).
import '@fontsource-variable/golos-text';
import '@fontsource-variable/unbounded';
import '../styles/base.css';
import '../styles/home.css';
import '../styles/platform.css';
import { initI18n, lang, onLang, t } from '../shared/i18n';
import { $, day, dayTime, h, when } from './dom';
import { dx as dxName, stage, status, symptom, toothName, toothShort, urgency } from './labels';
import { cities, registerPlatformStrings, seedText } from './strings';
import {
  DB_KEY, DIAGNOSES, DEMO_STUDY, FormError, MARK_STATUSES, SESSION_KEY, SYMPTOMS, Store, URGENCIES, browserBackend, fmtPhone,
  marksFromViewerNotes, maskPhone, parseSession, viewerNotesKey,
  type Diagnosis, type Mark, type MarkStatus, type Msg, type Patient, type Role, type Session, type Symptom, type Urgency,
} from './store';
import { toothChart } from './teeth';

registerPlatformStrings();
initI18n();
/** Демо-данные хранятся по-русски — показываем на языке страницы; введённое людьми — как есть */
const L = (s: string) => seedText(s, lang());
const store = new Store(browserBackend(localStorage));
// роль — своя у каждой вкладки: в одном окне пациент, в другом врач
let session: Session = parseSession(sessionStorage.getItem(SESSION_KEY)) ?? { role: 'clinic' };
const saveSession = () => sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));

const app = $('app')!;
/** Черновики полей ввода: переживают перерисовку (другое окно прислало сообщение) */
const drafts = new Map<string, string>();
const VIEWER = './viewer.html?demo=2';

// ---------- Маршруты ----------
type Route =
  | { v: 'hub' } | { v: 'join' } | { v: 'clinic'; tab: 'patients' | 'doctors' } | { v: 'card'; id: string }
  | { v: 'doctor'; id?: string } | { v: 'login' } | { v: 'patient' };
function route(): Route {
  const [a, b, c] = location.hash.replace(/^#\/?/, '').split('/');
  if (a === 'clinic' && b === 'join') return { v: 'join' };
  if (a === 'clinic' && b === 'p' && c) return { v: 'card', id: c };
  if (a === 'clinic') return { v: 'clinic', tab: b === 'doctors' ? 'doctors' : 'patients' };
  if (a === 'doctor') return { v: 'doctor', id: b || undefined };
  if (a === 'patient' && b === 'login') return { v: 'login' };
  if (a === 'patient') return { v: 'patient' };
  return { v: 'hub' };
}
const go = (hash: string) => { if (location.hash === hash) render(); else location.hash = hash; };

// ---------- Общие куски ----------
const field = (label: string, input: HTMLElement, hint?: string) => h('label', { class: 'pf' }, h('span', { class: 'pf-l' }, label), input, hint ? h('small', { class: 'pf-h' }, hint) : null);
function input(id: string, attrs: Record<string, string | number | boolean> = {}) {
  const el = h('input', { id, ...attrs });
  el.value = drafts.get(id) ?? String(attrs.value ?? '');
  el.addEventListener('input', () => drafts.set(id, el.value));
  return el;
}
function area(id: string, attrs: Record<string, string | number | boolean> = {}) {
  const el = h('textarea', { id, ...attrs });
  el.value = drafts.get(id) ?? '';
  el.addEventListener('input', () => drafts.set(id, el.value));
  return el;
}
function select<T extends string>(id: string, options: [T, string][], value?: T) {
  const el = h('select', { id }, options.map(([v, l]) => h('option', { value: v }, l)));
  el.value = drafts.get(id) ?? value ?? options[0]?.[0] ?? '';
  el.addEventListener('change', () => drafts.set(id, el.value));
  return el;
}
const clearDrafts = (...ids: string[]) => ids.forEach((i) => drafts.delete(i));
const PATIENT_FIELDS = ['ptText', 'ptNote', 'lCode', 'lPhone', 'lSms'];
const DOCTOR_FIELDS = ['dText', 'dxPlan', 'dxN', 'dxU', 'vWhen'];
/**
 * Забыть всё, что вкладка помнит о пациенте: черновики, неотправленные отметки, незаконченный
 * вход. Вызывается при выходе, смене роли и сбросе — иначе на общем компьютере следующий
 * человек увидел бы чужой текст или чужой шаг SMS.
 */
function forgetPatient() {
  clearDrafts(...PATIENT_FIELDS);
  markDraft.clear(); draftFor = ''; pickFdi = 0;
  smsFor = ''; smsCode = ''; smsTries = 0;
}
const errBox = (id: string) => h('p', { class: 'perr', id, role: 'alert', hidden: true });
function showErr(id: string, text: string) { const e = $(id); if (e) { e.textContent = text; e.hidden = false; } }
const formErr = (e: unknown) => t(e instanceof FormError ? `pl.err.${e.code}` : 'pl.err.other');

function stageChip(p: Patient) { const s = store.stage(p); return h('span', { class: `chip chip-${s}` }, stage(s)); }
const avatar = (name: string) => h('span', { class: 'ava', 'aria-hidden': 'true' }, L(name).trim().charAt(0).toUpperCase() || '?');

function marksList(marks: Mark[]) {
  return h('ul', { class: 'marks' }, marks.map((m) => h('li', {},
    h('b', { class: `st st-${m.status}` }, status(m.status)),
    h('span', { class: 'mk-t' }, h('strong', {}, String(m.fdi)), ' ', toothShort(m.fdi)),
    m.sym.length ? h('span', { class: 'mk-s' }, m.sym.map(symptom).join(', ')) : null,
    m.text ? h('q', {}, L(m.text)) : null)));
}

/** Переписка: одинаковая у врача и пациента, «свои» сообщения справа */
function thread(p: Patient, me: 'doctor' | 'patient') {
  const doc = store.doctor(p.doctorId);
  const items = store.thread(p.id).map((m) => {
    const mine = m.from === me;
    const who = L(m.from === 'doctor' ? doc?.name ?? t('pl.doctorWord') : p.name);
    return h('li', { class: `msg ${mine ? 'mine' : 'theirs'} k-${m.kind}` },
      h('div', { class: 'msg-h' }, h('span', {}, mine ? t('pl.you') : who), h('time', {}, when(m.at))),
      msgBody(m, p, me));
  });
  return h('ol', { class: 'thread', 'aria-live': 'polite' }, items.length ? items : h('li', { class: 'empty' }, t(me === 'doctor' ? 'pl.thread.emptyDoctor' : 'pl.thread.emptyPatient')));
}
function msgBody(m: Msg, p: Patient, me: 'doctor' | 'patient') {
  switch (m.kind) {
    case 'text': return h('p', { class: 'msg-t' }, L(m.text));
    case 'marks': return h('div', { class: 'card-marks' },
      h('p', { class: 'card-k' }, t('pl.marksN', { n: m.marks.length })),
      // у врача карта отметок уже вверху переписки — здесь только список
      me === 'patient' ? toothChart({ label: t('pl.marksChart'), marks: new Map(m.marks.map((k) => [k.fdi, k.status])) }) : null,
      marksList(m.marks));
    case 'diagnosis': return h('div', { class: `card-dx u-${m.urgency}` },
      h('p', { class: 'card-k' }, t('pl.dxWord')),
      h('p', { class: 'dx-n' }, dxName(m.dx)),
      m.teeth.length ? h('p', { class: 'dx-teeth' }, m.teeth.map(toothName).join('; ')) : null,
      h('p', { class: 'dx-u' }, urgency(m.urgency)),
      m.plan ? h('p', { class: 'dx-plan' }, h('span', {}, t('pl.plan')), L(m.plan)) : null);
    case 'visit': return h('div', { class: `card-visit ${m.status}` },
      h('p', { class: 'card-k' }, t(m.status === 'confirmed' ? 'pl.visit.ok' : 'pl.visit.offer')),
      h('p', { class: 'visit-w' }, dayTime(m.when)),
      m.status === 'proposed' && me === 'patient'
        ? h('button', { class: 'btn btn-sun', type: 'button', onclick: () => { try { store.confirmVisit(m.id, p.id); } catch { /* показано ниже */ } render(); } }, t('pl.confirm'))
        : m.status === 'proposed' ? h('p', { class: 'muted' }, t('pl.visit.wait')) : null);
  }
}

// ---------- Главная прототипа ----------
function hub() {
  const steps = (['#/clinic/join', '#/clinic', '#/patient/login', '#/patient', '#/doctor'] as const)
    .map((href, i) => [t(`pl.hub.s${i + 1}`), t(`pl.hub.s${i + 1}d`), href] as const);
  return h('div', { class: 'hub' },
    h('section', { class: 'hub-hero' },
      h('div', { class: 'wrap' },
        h('h1', {}, t('pl.hub.title')),
        h('p', { class: 'lead' }, t('pl.hub.lead')),
        h('div', { class: 'roles' },
          roleCard('clinic', t('pl.hub.clinic'), t('pl.hub.clinicD')),
          roleCard('doctor', t('pl.hub.doctor'), t('pl.hub.doctorD')),
          roleCard('patient', t('pl.hub.patient'), t('pl.hub.patientD'))))),
    h('section', { class: 'hub-steps' },
      h('div', { class: 'wrap' },
        h('h2', {}, t('pl.hub.steps')),
        h('ol', { class: 'path' }, steps.map(([title, d, href]) => h('li', {}, h('a', { href }, h('b', {}, title), h('span', {}, d))))),
        h('div', { class: 'tip' },
          h('p', {}, t('pl.hub.tip')),
          h('button', { class: 'btn btn-ink', type: 'button', onclick: () => window.open('./platform.html#/doctor/demo-p-2', '_blank', 'noopener') }, t('pl.hub.openDoctor'))))));
}
function roleCard(r: Role, title: string, text: string) {
  return h('button', { class: `role role-${r}`, type: 'button', onclick: () => enter(r) }, h('b', {}, title), h('span', {}, text));
}
function enter(r: Role) {
  if (r !== 'patient' || !session.patientId) forgetPatient();
  if (r === 'patient') { session = session.patientId ? { ...session, role: r } : { role: r }; saveSession(); go(session.patientId ? '#/patient' : '#/patient/login'); return; }
  session = { ...session, role: r, clinicId: session.clinicId ?? 'demo-clinic' };
  if (r === 'doctor') session.doctorId = store.doctor(session.doctorId)?.clinicId === session.clinicId ? session.doctorId : store.doctorsOf(session.clinicId!)[0]?.id;
  saveSession();
  go(r === 'clinic' ? '#/clinic' : '#/doctor');
}

// ---------- Клиника ----------
function join() {
  const done = (e: Event) => {
    e.preventDefault();
    const v = (id: string) => ($(id) as HTMLInputElement).value;
    try {
      const c = store.registerClinic({ name: v('jName'), city: v('jCity'), address: v('jAddr'), phone: v('jPhone'), license: v('jLic'), doctor: v('jDoc'), spec: v('jSpec') });
      clearDrafts('jName', 'jCity', 'jAddr', 'jPhone', 'jLic', 'jDoc', 'jSpec');
      session = { role: 'clinic', clinicId: c.id };
      saveSession();
      go('#/clinic');
    } catch (err) { showErr('jErr', formErr(err)); }
  };
  return h('div', { class: 'paper' }, h('div', { class: 'wrap narrow' },
    h('a', { class: 'back', href: '#/' }, t('pl.toStart')),
    h('h1', {}, t('pl.title.join')),
    h('p', { class: 'lead' }, t('pl.join.lead')),
    h('form', { class: 'pform', onsubmit: done, novalidate: true },
      field(t('pl.f.cname'), input('jName', { required: true, maxlength: 80, autocomplete: 'organization' })),
      h('div', { class: 'pf-row' },
        field(t('pl.f.city'), select('jCity', cities(lang()))),
        field(t('pl.f.cphone'), input('jPhone', { required: true, type: 'tel', inputmode: 'tel', maxlength: 20, placeholder: '0312 00 00 00', autocomplete: 'tel' }))),
      field(t('pl.f.addr'), input('jAddr', { maxlength: 120, autocomplete: 'street-address' })),
      field(t('pl.f.lic'), input('jLic', { maxlength: 80 }), t('pl.f.licH')),
      h('div', { class: 'pf-row' },
        field(t('pl.f.firstDoc'), input('jDoc', { required: true, maxlength: 80, placeholder: t('pl.f.fullNamePh') })),
        field(t('pl.f.spec'), input('jSpec', { maxlength: 80, placeholder: t('pl.f.specPh') }))),
      errBox('jErr'),
      h('button', { class: 'btn btn-sun btn-lg', type: 'submit' }, t('pl.join.submit')))));
}

function clinicShell(tab: 'patients' | 'doctors', body: HTMLElement) {
  const c = store.clinic(session.clinicId)!;
  return h('div', { class: 'paper' }, h('div', { class: 'wrap' },
    h('header', { class: 'cab-h' },
      h('div', {}, h('p', { class: 'muted' }, `${L(c.city)}${c.address ? `, ${L(c.address)}` : ''}`), h('h1', {}, L(c.name))),
      h('span', { class: `chip ${c.status === 'active' ? 'chip-ok' : 'chip-review'}` }, t(c.status === 'active' ? 'pl.verified' : 'pl.review'))),
    c.status === 'review' ? h('div', { class: 'banner' },
      h('p', {}, t('pl.banner')),
      h('button', { class: 'btn btn-ink', type: 'button', onclick: () => { store.approveClinic(c.id); render(); } }, t('pl.approve'))) : null,
    h('nav', { class: 'tabs', 'aria-label': t('pl.tabsLabel') },
      h('a', { href: '#/clinic', 'aria-current': tab === 'patients' ? 'page' : undefined }, t('pl.tab.patients')),
      h('a', { href: '#/clinic/doctors', 'aria-current': tab === 'doctors' ? 'page' : undefined }, t('pl.tab.doctors'))),
    body));
}

function clinicPatients() {
  const c = store.clinic(session.clinicId)!;
  const docs = store.doctorsOf(c.id);
  const list = store.patientsOf(c.id);
  const add = (e: Event) => {
    e.preventDefault();
    const v = (id: string) => ($(id) as HTMLInputElement).value;
    try {
      const p = store.addPatient(c.id, { name: v('pName'), phone: v('pPhone'), doctorId: v('pDoc'), scanDate: v('pDate'), studyUid: v('pUid') });
      clearDrafts('pName', 'pPhone', 'pDoc', 'pDate', 'pUid');
      go(`#/clinic/p/${p.id}`);
    } catch (err) { showErr('pErr', formErr(err)); }
  };
  return clinicShell('patients', h('div', { class: 'cols' },
    h('section', { class: 'col-main' },
      list.length ? h('table', { class: 'ptable' },
        h('thead', {}, h('tr', {}, h('th', {}, t('pl.th.patient')), h('th', {}, t('pl.th.scan')), h('th', {}, t('pl.th.doctor')), h('th', {}, t('pl.th.status')))),
        h('tbody', {}, list.map((p) => h('tr', {},
          h('td', {}, h('a', { href: `#/clinic/p/${p.id}` }, L(p.name)), h('small', {}, maskPhone(p.phone))),
          h('td', {}, day(p.scanDate)),
          h('td', {}, L(store.doctor(p.doctorId)?.name ?? '—')),
          h('td', {}, stageChip(p))))))
        : h('p', { class: 'empty' }, t('pl.noPatients'))),
    h('aside', { class: 'col-side' },
      h('form', { class: 'pform card', onsubmit: add, novalidate: true },
        h('h2', {}, t('pl.newP')),
        h('p', { class: 'muted' }, t('pl.newPLead')),
        field(t('pl.f.pname'), input('pName', { required: true, maxlength: 80, autocomplete: 'off' })),
        field(t('pl.f.pphone'), input('pPhone', { required: true, type: 'tel', inputmode: 'tel', maxlength: 20, placeholder: '0700 123 456', autocomplete: 'off' }), t('pl.f.pphoneH')),
        field(t('pl.f.doctor'), select('pDoc', docs.map((d) => [d.id, L(d.name)] as [string, string]))),
        field(t('pl.f.date'), input('pDate', { type: 'date', value: new Date().toISOString().slice(0, 10) })),
        field(t('pl.f.uid'), input('pUid', { required: true, maxlength: 128, spellcheck: false, autocomplete: 'off', placeholder: '1.2.840…' }), t('pl.f.uidH')),
        h('button', { class: 'btn-link small', type: 'button', onclick: () => { drafts.set('pUid', DEMO_STUDY); const el = $('pUid') as HTMLInputElement | null; if (el) el.value = DEMO_STUDY; } }, t('pl.demoUid')),
        errBox('pErr'),
        h('button', { class: 'btn btn-sun btn-lg', type: 'submit', disabled: c.status !== 'active' }, t('pl.addP'))))));
}

function clinicDoctors() {
  const c = store.clinic(session.clinicId)!;
  const add = (e: Event) => {
    e.preventDefault();
    try {
      store.addDoctor(c.id, { name: ($('dName') as HTMLInputElement).value, spec: ($('dSpec') as HTMLInputElement).value });
      clearDrafts('dName', 'dSpec');
      render();
    } catch (err) { showErr('dErr', formErr(err)); }
  };
  return clinicShell('doctors', h('div', { class: 'cols' },
    h('section', { class: 'col-main' }, h('ul', { class: 'docs' }, store.doctorsOf(c.id).map((d) => {
      const pts = store.db.patients.filter((p) => p.doctorId === d.id);
      const waiting = pts.filter((p) => store.unread(p.id, 'doctor') > 0).length;
      return h('li', {}, avatar(d.name), h('div', {}, h('b', {}, L(d.name)), h('span', {}, d.spec ? L(d.spec) : '—')),
        h('span', { class: 'muted' }, t('pl.docStats', { n: pts.length }) + (waiting ? t('pl.docWaiting', { n: waiting }) : '')));
    }))),
    h('aside', { class: 'col-side' }, h('form', { class: 'pform card', onsubmit: add, novalidate: true },
      h('h2', {}, t('pl.addDoc')),
      field(t('pl.f.pname'), input('dName', { required: true, maxlength: 80 })),
      field(t('pl.f.spec'), input('dSpec', { maxlength: 80 })),
      errBox('dErr'),
      h('button', { class: 'btn btn-ink', type: 'submit' }, t('pl.add'))))));
}

function patientCard(id: string) {
  const p = store.patient(id);
  if (!p || p.clinicId !== session.clinicId) return notFound('#/clinic');
  const c = store.clinic(p.clinicId)!, d = store.doctor(p.doctorId)!;
  const url = `${location.origin}${location.pathname}`;
  return h('div', { class: 'paper' }, h('div', { class: 'wrap' },
    h('a', { class: 'back', href: '#/clinic' }, t('pl.allP')),
    h('div', { class: 'cols' },
      h('section', { class: 'col-main' },
        h('header', { class: 'cab-h' }, h('div', {}, h('p', { class: 'muted' }, `${fmtPhone(p.phone)} · ${t('pl.scanOn', { d: day(p.scanDate) })}`), h('h1', {}, L(p.name))), stageChip(p)),
        h('dl', { class: 'facts' },
          h('dt', {}, t('pl.th.doctor')), h('dd', {}, `${L(d.name)}${d.spec ? `, ${L(d.spec)}` : ''}`),
          h('dt', {}, t('pl.joinedL')), h('dd', {}, p.joinedAt ? when(p.joinedAt) : t('pl.notYet')),
          h('dt', {}, t('pl.msgsL')), h('dd', {}, String(store.thread(p.id).length))),
        h('div', { class: 'acts' },
          h('button', { class: 'btn btn-ink', type: 'button', onclick: () => { session = { ...session, role: 'doctor', doctorId: p.doctorId }; saveSession(); go(`#/doctor/${p.id}`); } }, t('pl.asDoctor')),
          h('button', { class: 'btn btn-glass-l', type: 'button', onclick: () => print() }, t('pl.print')))),
      h('aside', { class: 'col-side' },
        // карточка, которую кладут вместе с флешкой
        h('article', { class: 'flash', 'aria-label': t('pl.cardLabel') },
          h('p', { class: 'flash-c' }, L(c.name)),
          h('h2', {}, t('pl.card.title')),
          h('p', { class: 'flash-n' }, L(p.name)),
          h('p', { class: 'flash-k' }, t('pl.card.code')),
          h('p', { class: 'code' }, p.code),
          h('ol', {},
            h('li', {}, t('pl.card.s1')),
            h('li', {}, ...urlStep(`${url}#/patient/login`)),
            h('li', {}, t('pl.card.s3'))),
          h('p', { class: 'flash-f' }, t('pl.card.f'))),
        h('p', { class: 'muted small' }, t('pl.loginAs'),
          h('button', { class: 'btn-link', type: 'button', onclick: () => { drafts.set('lCode', p.code); drafts.set('lPhone', fmtPhone(p.phone)); session = { role: 'patient' }; saveSession(); go('#/patient/login'); } }, t('pl.fillLogin')))))));
}

/** «Откройте {url}.» — адрес отдельным элементом, чтобы на карточке он печатался крупно */
function urlStep(url: string) {
  const [a, b = ''] = t('pl.card.s2').split('{url}');
  return [a, h('span', { class: 'url' }, url), b];
}

// ---------- Врач ----------
function doctorView(pid?: string) {
  const d = store.doctor(session.doctorId);
  if (!d) return notFound('#/');
  const pts = store.db.patients.filter((p) => p.doctorId === d.id)
    .sort((a, b) => (store.thread(b.id).at(-1)?.at ?? b.createdAt) - (store.thread(a.id).at(-1)?.at ?? a.createdAt));
  const cur = pts.find((p) => p.id === pid);
  if (cur && store.unread(cur.id, 'doctor')) store.markRead(cur.id, 'doctor');
  const others = store.doctorsOf(d.clinicId);
  return h('div', { class: 'paper' }, h('div', { class: 'wrap wide' },
    h('header', { class: 'cab-h' },
      h('div', {}, h('p', { class: 'muted' }, L(store.clinic(d.clinicId)?.name ?? '')), h('h1', {}, t('pl.title.doctor'))),
      others.length > 1 ? h('label', { class: 'who' }, h('span', {}, t('pl.youColon')), (() => {
        const s = h('select', { onchange: (e: Event) => { session = { ...session, doctorId: (e.target as HTMLSelectElement).value }; saveSession(); go('#/doctor'); } },
          others.map((o) => h('option', { value: o.id }, L(o.name))));
        s.value = d.id;
        return s;
      })()) : h('p', {}, L(d.name))),
    h('div', { class: `inbox${cur ? ' has-cur' : ''}` },
      h('nav', { class: 'plist', 'aria-label': t('pl.tab.patients') }, pts.length ? pts.map((p) => {
        const last = store.thread(p.id).at(-1);
        const n = store.unread(p.id, 'doctor');
        return h('a', { href: `#/doctor/${p.id}`, class: p.id === pid ? 'on' : '', 'aria-current': p.id === pid ? 'true' : undefined },
          avatar(p.name),
          h('span', { class: 'pl-b' }, h('b', {}, L(p.name)), h('small', {}, last ? preview(last) : stage(store.stage(p)))),
          n ? h('span', { class: 'badge', 'aria-label': t('pl.newN', { n }) }, String(n)) : null);
      }) : h('p', { class: 'empty' }, t('pl.noPts'))),
      cur ? doctorThread(cur) : h('section', { class: 'pane empty-pane' }, h('p', {}, t('pl.pickPatient'))))));
}
function preview(m: Msg) {
  const who = m.from === 'doctor' ? t('pl.pv.you') : '';
  switch (m.kind) {
    case 'text': { const x = L(m.text); return who + (x.length > 60 ? `${x.slice(0, 60)}…` : x); }
    case 'marks': return who + t('pl.pv.marks', { n: m.marks.length });
    case 'diagnosis': return who + t('pl.pv.dx', { dx: dxName(m.dx).toLowerCase() });
    case 'visit': return who + t('pl.pv.visit', { w: dayTime(m.when) });
  }
}
let composeMode: 'text' | 'dx' | 'visit' = 'text';
const dxTeeth = new Set<number>();
let dxFor = '';
function doctorThread(p: Patient) {
  if (dxFor !== p.id) { dxTeeth.clear(); clearDrafts(...DOCTOR_FIELDS); composeMode = 'text'; dxFor = p.id; }
  const marks = [...store.thread(p.id)].reverse().find((m) => m.kind === 'marks');
  const sendText = (e: Event) => {
    e.preventDefault();
    const text = (drafts.get('dText') ?? '').trim();
    if (!text) return;
    try { store.send(p.id, 'doctor', { kind: 'text', text }); clearDrafts('dText'); render(); focusLater('dText'); } catch (err) { showErr('cErr', formErr(err)); }
  };
  const sendDx = (e: Event) => {
    e.preventDefault();
    try {
      store.send(p.id, 'doctor', { kind: 'diagnosis', teeth: [...dxTeeth], dx: (drafts.get('dxN') ?? 'caries') as Diagnosis, plan: drafts.get('dxPlan') ?? '', urgency: (drafts.get('dxU') ?? 'soon') as Urgency });
      clearDrafts('dxN', 'dxPlan', 'dxU'); dxTeeth.clear(); composeMode = 'text'; render();
    } catch (err) { showErr('cErr', formErr(err)); }
  };
  const sendVisit = (e: Event) => {
    e.preventDefault();
    const w = drafts.get('vWhen') ?? '';
    if (!w || Number.isNaN(Date.parse(w))) { showErr('cErr', t('pl.pickWhen')); return; }
    try { store.send(p.id, 'doctor', { kind: 'visit', when: w, status: 'proposed' }); clearDrafts('vWhen'); composeMode = 'text'; render(); } catch (err) { showErr('cErr', formErr(err)); }
  };
  const modeBtn = (m: typeof composeMode, label: string) => h('button', { type: 'button', role: 'tab', 'data-k': `cm-${m}`, 'aria-selected': composeMode === m ? 'true' : 'false', onclick: () => { composeMode = m; render(); } }, label);
  if (!drafts.has('dxU')) drafts.set('dxU', 'soon');
  return h('section', { class: 'pane' },
    h('header', { class: 'pane-h' },
      h('a', { class: 'back only-narrow', href: '#/doctor' }, t('pl.patientsBack')),
      h('div', {}, h('h2', {}, L(p.name)), h('p', { class: 'muted' }, `${maskPhone(p.phone)} · ${t('pl.scanOn', { d: day(p.scanDate) })}`)),
      h('a', { class: 'btn btn-ink', href: VIEWER, target: '_blank', rel: 'noopener' }, t('pl.openScan'))),
    marks?.kind === 'marks' ? h('div', { class: 'pane-marks' }, h('p', { class: 'card-k' }, t('pl.lastMarks', { w: when(marks.at) })),
      toothChart({ label: t('pl.marksOf'), marks: new Map(marks.marks.map((k) => [k.fdi, k.status])) })) : null,
    thread(p, 'doctor'),
    h('div', { class: 'compose' },
      h('div', { class: 'ctabs', role: 'tablist' }, modeBtn('text', t('pl.mode.text')), modeBtn('dx', t('pl.mode.dx')), modeBtn('visit', t('pl.mode.visit'))),
      composeMode === 'text' ? h('form', { class: 'crow', onsubmit: sendText },
        area('dText', { rows: 2, maxlength: 2000, placeholder: t('pl.reply'), 'aria-label': t('pl.reply') }),
        h('button', { class: 'btn btn-sun', type: 'submit' }, t('pl.send')))
      : composeMode === 'dx' ? h('form', { class: 'cdx', onsubmit: sendDx },
        h('p', { class: 'muted' }, dxTeeth.size ? t('pl.teethList', { list: [...dxTeeth].sort((a, b) => a - b).join(', ') }) : t('pl.pickTeeth')),
        toothChart({ label: t('pl.dxTeeth'), selected: dxTeeth, marks: marks?.kind === 'marks' ? new Map(marks.marks.map((k) => [k.fdi, k.status])) : undefined, onPick: (f) => { if (dxTeeth.has(f)) dxTeeth.delete(f); else dxTeeth.add(f); render(); } }),
        h('div', { class: 'pf-row' },
          field(t('pl.dxWord'), select('dxN', DIAGNOSES.map((k) => [k, dxName(k)] as [Diagnosis, string]))),
          field(t('pl.f.urg'), select('dxU', URGENCIES.map((k) => [k, urgency(k)] as [Urgency, string]), 'soon'))),
        field(t('pl.f.plan'), area('dxPlan', { rows: 3, maxlength: 1000, placeholder: t('pl.planPh') })),
        h('button', { class: 'btn btn-sun', type: 'submit' }, t('pl.giveDx')))
      : h('form', { class: 'crow', onsubmit: sendVisit },
        field(t('pl.f.when'), input('vWhen', { type: 'datetime-local', min: new Date().toISOString().slice(0, 16) })),
        h('button', { class: 'btn btn-sun', type: 'submit' }, t('pl.offer'))),
      errBox('cErr')));
}

// ---------- Пациент ----------
let smsCode = '', smsFor = '', smsTries = 0;
function login() {
  if (smsFor && store.patient(smsFor)) return smsStep();
  const submit = (e: Event) => {
    e.preventDefault();
    const r = store.checkLogin(drafts.get('lCode') ?? '', drafts.get('lPhone') ?? '');
    if (!r.ok) {
      showErr('lErr', r.reason === 'format' ? t('pl.err.format')
        : r.reason === 'locked' ? t('pl.err.locked', { s: r.wait ?? 60 }) : t('pl.err.wrong'));
      return;
    }
    // настоящий сервер отправил бы SMS; в прототипе показываем код на экране
    let sms;
    try { sms = store.requestSms(r.patient.id); } catch (err) { showErr('lErr', formErr(err)); return; }
    if (!sms.ok) { showErr('lErr', t('pl.err.smsWait', { m: Math.ceil(sms.wait / 60) })); return; }
    smsCode = String(crypto.getRandomValues(new Uint32Array(1))[0] % 9000 + 1000);
    smsFor = r.patient.id; smsTries = 0;
    render();
  };
  return h('div', { class: 'phone-page' }, h('div', { class: 'phone' },
    h('a', { class: 'back', href: '#/' }, t('pl.toStart')),
    h('h1', {}, t('pl.login.title')),
    h('p', { class: 'lead' }, t('pl.login.lead')),
    h('form', { class: 'pform', onsubmit: submit, novalidate: true },
      field(t('pl.f.code'), input('lCode', { required: true, maxlength: 20, autocomplete: 'one-time-code', autocapitalize: 'characters', spellcheck: false, placeholder: 'JV-XXXX-XXXX' })),
      field(t('pl.f.yourPhone'), input('lPhone', { required: true, type: 'tel', inputmode: 'tel', maxlength: 20, autocomplete: 'tel', placeholder: '0700 123 456' })),
      errBox('lErr'),
      h('button', { class: 'btn btn-sun btn-lg', type: 'submit' }, t('pl.getSms'))),
    h('p', { class: 'muted small' }, t('pl.loginHint'))));
}
function smsStep() {
  const p = store.patient(smsFor)!;
  const submit = (e: Event) => {
    e.preventDefault();
    if ((drafts.get('lSms') ?? '').trim() !== smsCode) {
      smsTries++;
      if (smsTries >= 3) { smsFor = ''; smsCode = ''; clearDrafts('lSms'); render(); showErr('lErr', t('pl.sms.bad3')); return; }
      showErr('sErr', t('pl.sms.bad'));
      return;
    }
    store.join(p.id);
    session = { role: 'patient', patientId: p.id, clinicId: p.clinicId };
    saveSession();
    smsFor = ''; smsCode = ''; clearDrafts('lSms', 'lCode', 'lPhone');
    go('#/patient');
  };
  return h('div', { class: 'phone-page' }, h('div', { class: 'phone' },
    h('h1', {}, t('pl.sms.title')),
    h('p', { class: 'lead' }, t('pl.sms.sent', { p: maskPhone(p.phone) })),
    h('p', { class: 'sms', role: 'status' }, h('span', {}, t('pl.sms.proto')), h('b', {}, smsCode)),
    h('form', { class: 'pform', onsubmit: submit, novalidate: true },
      field(t('pl.sms.field'), input('lSms', { required: true, inputmode: 'numeric', maxlength: 4, autocomplete: 'one-time-code', pattern: '[0-9]{4}' })),
      errBox('sErr'),
      h('button', { class: 'btn btn-sun btn-lg', type: 'submit' }, t('pl.sms.enter'))),
    h('button', { class: 'btn-link', type: 'button', onclick: () => { smsFor = ''; smsCode = ''; render(); } }, t('pl.sms.change'))));
}

/** Черновик отметок пациента: что он ещё не отправил врачу */
const markDraft = new Map<number, Mark>();
let draftFor = '', pickFdi = 0;
function patientView() {
  const p = store.patient(session.patientId);
  if (!p) { session = { role: 'patient' }; saveSession(); go('#/patient/login'); return h('div'); }
  if (draftFor !== p.id) { markDraft.clear(); clearDrafts('ptText', 'ptNote'); draftFor = p.id; pickFdi = 0; }
  if (store.unread(p.id, 'patient')) store.markRead(p.id, 'patient');
  const c = store.clinic(p.clinicId)!, d = store.doctor(p.doctorId)!;
  let fromViewer: Mark[] = [];
  try { fromViewer = marksFromViewerNotes(localStorage.getItem(viewerNotesKey(p.studyUid))); } catch { /* хранилище недоступно */ }
  const sent = [...store.thread(p.id)].reverse().find((m) => m.from === 'patient' && m.kind === 'marks');
  const same = (a: Mark | undefined, b: Mark) => !!a && a.status === b.status && a.text === b.text && a.sym.join() === b.sym.join();
  const newFromViewer = fromViewer.filter((m) => !same(markDraft.get(m.fdi), m) && !(sent?.kind === 'marks' && same(sent.marks.find((x) => x.fdi === m.fdi), m)));
  const send = () => {
    try {
      store.send(p.id, 'patient', { kind: 'marks', marks: [...markDraft.values()].sort((a, b) => a.fdi - b.fdi) });
      const text = (drafts.get('ptNote') ?? '').trim();
      if (text) store.send(p.id, 'patient', { kind: 'text', text });
      markDraft.clear(); pickFdi = 0; clearDrafts('ptNote'); render();
    } catch (err) { showErr('mErr', formErr(err)); }
  };
  const sendText = (e: Event) => {
    e.preventDefault();
    const text = (drafts.get('ptText') ?? '').trim();
    if (!text) return;
    try { store.send(p.id, 'patient', { kind: 'text', text }); clearDrafts('ptText'); render(); focusLater('ptText'); } catch (err) { showErr('tErr', formErr(err)); }
  };
  return h('div', { class: 'phone-page' }, h('div', { class: 'phone' },
    h('header', { class: 'pt-h' },
      h('div', {}, h('p', { class: 'muted' }, L(c.name)), h('h1', {}, t('pl.hello', { n: L(p.name).split(' ')[0] }))),
      h('button', { class: 'btn-link', type: 'button', onclick: () => { forgetPatient(); session = { role: 'patient' }; saveSession(); go('#/patient/login'); } }, t('pl.logout'))),
    h('div', { class: 'doc' }, avatar(d.name), h('div', {}, h('b', {}, L(d.name)), h('span', {}, d.spec ? `${L(d.spec)}, ${t('pl.yourDoc')}` : t('pl.yourDoc')))),
    h('section', { class: 'scan' },
      h('h2', {}, t('pl.myScan')),
      h('p', {}, t('pl.scanText', { d: day(p.scanDate) })),
      h('a', { class: 'btn btn-sun btn-lg', href: VIEWER, target: '_blank', rel: 'noopener' }, t('pl.openScan')),
      h('p', { class: 'pt-privacy' }, t('pl.ptPrivacy'))),
    h('section', { class: 'tell' },
      h('h2', {}, t('pl.tell')),
      newFromViewer.length ? h('div', { class: 'import' },
        h('p', {}, t('pl.importN', { d: day(p.scanDate), n: newFromViewer.length })),
        h('button', { class: 'btn btn-ink', type: 'button', onclick: () => { newFromViewer.forEach((m) => markDraft.set(m.fdi, m)); render(); } }, t('pl.importBtn'))) : null,
      h('p', { class: 'muted' }, t('pl.orTap')),
      toothChart({ label: t('pl.yourTeeth'), marks: new Map([...markDraft.values()].map((m) => [m.fdi, m.status])), selected: pickFdi ? new Set([pickFdi]) : undefined, onPick: (f) => { pickFdi = pickFdi === f ? 0 : f; render(); } }),
      pickFdi ? markEditor(pickFdi) : null,
      markDraft.size ? h('div', { class: 'draft' },
        marksList([...markDraft.values()].sort((a, b) => a.fdi - b.fdi)),
        field(t('pl.addNote'), area('ptNote', { rows: 2, maxlength: 2000, placeholder: t('pl.notePh') })),
        errBox('mErr'),
        h('button', { class: 'btn btn-sun btn-lg', type: 'button', onclick: send }, t('pl.sendDoc', { n: markDraft.size }))) : null),
    h('section', { class: 'talk' },
      h('h2', {}, t('pl.talk')),
      thread(p, 'patient'),
      h('form', { class: 'crow', onsubmit: sendText },
        area('ptText', { rows: 2, maxlength: 2000, placeholder: t('pl.ask'), 'aria-label': t('pl.ask') }),
        h('button', { class: 'btn btn-sun', type: 'submit' }, t('pl.send'))),
      errBox('tErr'))));
}
function markEditor(fdi: number) {
  const cur = markDraft.get(fdi) ?? { fdi, status: 'pain' as MarkStatus, sym: [] as Symptom[], text: '' };
  const put = (m: Mark) => { markDraft.set(fdi, m); render(); };
  return h('div', { class: 'medit', role: 'group', 'aria-label': t('pl.tooth', { n: fdi }) },
    h('p', { class: 'medit-t' }, toothName(fdi)),
    h('div', { class: 'chips' }, MARK_STATUSES.filter((s) => s !== 'note').map((s) =>
      h('button', { type: 'button', 'data-k': `ms-${s}`, class: `chipb st-${s}`, 'aria-pressed': markDraft.get(fdi)?.status === s ? 'true' : 'false', onclick: () => put({ ...cur, status: s }) }, status(s)))),
    markDraft.has(fdi) && cur.status === 'pain' ? h('div', { class: 'chips' }, h('span', { class: 'muted' }, t('pl.whenWord')), SYMPTOMS.map((s) =>
      h('button', { type: 'button', 'data-k': `sy-${s}`, class: 'chipb', 'aria-pressed': cur.sym.includes(s) ? 'true' : 'false', onclick: () => put({ ...cur, sym: cur.sym.includes(s) ? cur.sym.filter((x) => x !== s) : [...cur.sym, s] }) }, symptom(s)))) : null,
    markDraft.has(fdi) ? h('button', { class: 'btn-link', type: 'button', onclick: () => { markDraft.delete(fdi); pickFdi = 0; render(); } }, t('pl.unmark')) : null);
}

function notFound(back: string) {
  return h('div', { class: 'paper' }, h('div', { class: 'wrap narrow' }, h('h1', {}, t('pl.notFound')), h('a', { class: 'btn btn-ink', href: back }, t('pl.back'))));
}

// ---------- Отрисовка ----------
function focusLater(id: string) { requestAnimationFrame(() => $(id)?.focus()); }
function render() {
  const r = route();
  // доступ по ролям: кабинет клиники — только клинике, переписка — только её врачу
  if ((r.v === 'clinic' || r.v === 'card') && !store.clinic(session.clinicId)) { session = { role: 'clinic', clinicId: 'demo-clinic' }; saveSession(); }
  if ((r.v === 'clinic' || r.v === 'card') && session.role !== 'clinic') { session = { ...session, role: 'clinic' }; saveSession(); }
  if (r.v === 'doctor') {
    // ссылка на переписку («Открыть окно врача») — входим врачом этого пациента
    const p = r.id ? store.patient(r.id) : undefined;
    const clinicId = p?.clinicId ?? (store.clinic(session.clinicId) ? session.clinicId! : 'demo-clinic');
    let doctorId = p?.doctorId ?? session.doctorId;
    if (store.doctor(doctorId)?.clinicId !== clinicId) doctorId = store.doctorsOf(clinicId)[0]?.id;
    if (session.role !== 'doctor' || session.doctorId !== doctorId || session.clinicId !== clinicId) { session = { ...session, role: 'doctor', clinicId, doctorId }; saveSession(); }
  }
  if (r.v === 'patient' && (session.role !== 'patient' || !session.patientId)) { go('#/patient/login'); return; }

  const active = document.activeElement as HTMLInputElement | null;
  const keep = active?.id ? { id: active.id, s: active.selectionStart, e: active.selectionEnd } : null;
  const keepK = !keep ? active?.getAttribute?.('data-k') : null;
  const view = r.v === 'hub' ? hub() : r.v === 'join' ? join() : r.v === 'clinic' ? (r.tab === 'doctors' ? clinicDoctors() : clinicPatients())
    : r.v === 'card' ? patientCard(r.id) : r.v === 'doctor' ? doctorView(r.id) : r.v === 'login' ? login() : patientView();
  app.replaceChildren(view);
  renderNav(r);
  // переписка — к последнему сообщению
  app.querySelectorAll('.thread').forEach((t) => { t.scrollTop = t.scrollHeight; });
  if (keepK) (app.querySelector(`[data-k="${CSS.escape(keepK)}"]`) as HTMLElement | SVGElement | null)?.focus({ preventScroll: true });
  if (keep) {
    const el = $(keep.id) as HTMLInputElement | null;
    if (el) { el.focus({ preventScroll: true }); try { if (keep.s !== null) el.setSelectionRange(keep.s, keep.e); } catch { /* type=date и т. п. */ } }
  }
  document.title = t('pl.docTitle', { page: t(`pl.title.${r.v}`) });
}

function renderNav(r: Route) {
  const nav = $('roleNav')!;
  nav.setAttribute('aria-label', t('pl.roleNav'));
  const cur = r.v === 'hub' ? '' : r.v === 'doctor' ? 'doctor' : r.v === 'login' || r.v === 'patient' ? 'patient' : 'clinic';
  const unread = (who: 'doctor' | 'patient') => {
    if (who === 'doctor') { const d = session.doctorId ?? store.doctorsOf(session.clinicId ?? 'demo-clinic')[0]?.id; return store.db.patients.filter((p) => p.doctorId === d).reduce((s, p) => s + store.unread(p.id, 'doctor'), 0); }
    return session.patientId ? store.unread(session.patientId, 'patient') : 0;
  };
  nav.replaceChildren(...(['clinic', 'doctor', 'patient'] as Role[]).map((role) => {
    const n = role === 'clinic' ? 0 : unread(role);
    return h('button', { type: 'button', 'aria-current': cur === role ? 'page' : undefined, onclick: () => enter(role) },
      t(`pl.role.${role}`), n && cur !== role ? h('span', { class: 'badge', 'aria-label': t('pl.newN', { n }) }, String(n)) : null);
  }));
}

$('resetDemo')!.addEventListener('click', () => {
  try { store.reset(); } catch { /* переполнено: removeItem ниже освободит место, база перечитается */ }
  try { localStorage.removeItem(viewerNotesKey(DEMO_STUDY)); } catch { /* ignore */ }
  drafts.clear(); dxTeeth.clear(); forgetPatient();
  try { if (!localStorage.getItem(DB_KEY)) store.reset(); } catch { /* ignore */ }
  session = { role: 'clinic' }; saveSession();
  go('#/');
});
addEventListener('hashchange', () => { if (route().v !== 'login' && smsFor) { smsFor = ''; smsCode = ''; smsTries = 0; clearDrafts('lSms'); } render(); });
// другое окно (пациент / врач) что-то изменило — перерисовываем, черновики и фокус сохраняются
addEventListener('storage', (e) => {
  if (e.key === DB_KEY || e.key === null) { store.reload(); render(); }
  else if (e.key?.startsWith('tish:notes:') && route().v === 'patient') render();
});
// сменили язык — перерисовываем (черновики и фокус сохраняются)
onLang(() => render());
// вернулись из просмотрщика с новыми отметками
addEventListener('focus', () => { if (route().v === 'patient') render(); });
render();
