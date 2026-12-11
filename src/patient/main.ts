// Кабинет пациента (account.html). Сайт Jawview — для пациентов, приложение — для клиник.
// Вход по коду с карточки, которую клиника кладёт к флешке, и телефону. Здесь: путь лечения,
// приём, заключение врача, отметки «что беспокоит», свой снимок, переписка и профиль.
// Все данные берутся у «сервера» (store.ts) от имени пациента: чужого он не получит.
import '@fontsource-variable/golos-text';
import '@fontsource-variable/unbounded';
import '../styles/base.css';
import '../styles/platform.css';
import '../styles/patient.css';
import { initI18n, onLang, t } from '../shared/i18n';
import { PATIENT_KEEP_MS, PATIENT_SESSION_KEY, parsePatientSession, patientAlive, type PatientSession } from '../platform/auth';
import { codeStep, requestSms, type SmsStep } from '../platform/otp-ui';
import { $, day, h, when } from '../platform/dom';
import { icon, type IconName } from '../platform/icons';
import { status, symptom, toothName } from '../platform/labels';
import {
  DB_KEY, DEMO, DEMO_STUDY, MARK_STATUSES, PATIENT_NOTIFY, SYMPTOMS, Store, browserBackend, fmtPhone, localDate, marksFromViewerNotes, normCode, normPhone,
  viewerNotesKey, type Actor, type Clinic, type DoctorCard, type Mark, type MarkStatus, type Msg, type Patient, type Symptom,
} from '../platform/store';
import { registerPlatformStrings } from '../platform/strings';
import { toothChart } from '../platform/teeth';
import { dxCard, marksList, preview, threadView, visitCard, type VisitMsg } from '../platform/thread';
import {
  L, area, avatar, checkbox, checked, clearAllErrs, clearDrafts, clearErr, clearToasts, closeDialogs, download, draft, drafts, empty, errBox, errText, field,
  firstName, icsEvent, input, langPicker, openDialog, radios, showErr, swap, toast,
} from '../platform/ui';
import { registerPatientStrings } from './strings';

registerPlatformStrings();
registerPatientStrings();
initI18n();

const store = new Store(browserBackend(localStorage));
const app = $('app')!;

// ---------- Сеанс ----------
// Во вкладке (sessionStorage) — 30 минут без действий и не дольше 12 часов: браузер восстанавливает
// закрытую вкладку вместе с её хранилищем, и следующий человек не должен попасть в чужой кабинет.
// «Не выходить на этом устройстве» — localStorage на 30 дней. Новый код из клиники закрывает все
// прежние входы (cv ≠ codeAt).
function readSession(): PatientSession | null {
  try { return parsePatientSession(sessionStorage.getItem(PATIENT_SESSION_KEY)) ?? parsePatientSession(localStorage.getItem(PATIENT_SESSION_KEY)); } catch { return null; }
}
function saveSession(s: PatientSession) {
  try {
    const raw = JSON.stringify(s);
    if (s.keep) { localStorage.setItem(PATIENT_SESSION_KEY, raw); sessionStorage.removeItem(PATIENT_SESSION_KEY); }
    else { sessionStorage.setItem(PATIENT_SESSION_KEY, raw); localStorage.removeItem(PATIENT_SESSION_KEY); }
  } catch { /* без хранилища вход живёт до перезагрузки */ }
}
let session = readSession();
const alive = () => !!session && patientAlive(session, store.patientCodeAt(session.pid), Date.now());

/** Забыть всё, что вкладка помнит о пациенте: на общем компьютере следующий не увидит чужого */
function forget() {
  closeDialogs(); clearToasts();
  pending = null;
  drafts.clear(); clearAllErrs();
  markDraft.clear(); markGone.clear(); pickFdi = 0; draftFor = ''; chatSince = null;
}
function logout(note = '') {
  try { sessionStorage.removeItem(PATIENT_SESSION_KEY); localStorage.removeItem(PATIENT_SESSION_KEY); } catch { /* ignore */ }
  session = null;
  forget();
  loginNote = note;
  go('#/login');
}

// ---------- Маршруты ----------
type Route = 'login' | 'home' | 'chat' | 'profile';
function route(): Route {
  const r = location.hash.replace(/^#\/?/, '').split('/')[0];
  return r === 'chat' || r === 'profile' || r === 'login' ? r : 'home';
}
const go = (hash: string) => { if (location.hash === hash) render(true); else location.hash = hash; };
const val = (id: string) => ($(id) as HTMLInputElement | null)?.value ?? draft(id);
const focusSoon = (id: string) => requestAnimationFrame(() => $(id)?.focus());
const section = (title: string, ...kids: (Node | null)[]) => h('section', { class: 'pt-sec' }, h('h2', {}, title), ...kids);

// ---------- Вход ----------
let loginNote = '';
/**
 * Код с карточки и телефон подошли — остаётся код из SMS. Карточку и номер знает и клиника,
 * а SMS приходит только на телефон пациента: без него сотрудник не войдёт в чужой кабинет.
 * cv — версия кода на момент первого шага: перевыпуск кода тем временем не даст войти.
 */
let pending: (SmsStep & { pid: string; keep: boolean; cv: number }) | null = null;
function codeView(pd: NonNullable<typeof pending>) {
  return h('div', { class: 'pt-page pt-login pt-code' },
    h('div', { class: 'login-main' }, ...codeStep({
      s: pd, id: 'l-otp', title: t('pt.login.codeTitle'), back: t('pl.back'),
      onOk: () => {
        pending = null;
        const a: Actor = { t: 'patient', id: pd.pid };
        const now = Date.now();
        session = { pid: pd.pid, at: now, seen: now, keep: pd.keep, cv: pd.cv };
        if (!alive()) { session = null; showErr('l-err', t('pt.err.wrong')); go('#/login'); return; }
        store.join(a);
        saveSession(session);
        clearDrafts('l-code', 'l-phone', 'l-keep');
        loginNote = '';
        go('#/');
      },
      onRestart: (msg) => { pending = null; if (msg) showErr('l-err', msg); go('#/login'); focusSoon('l-submit'); },
      resend: () => {
        const o = requestSms(store, pd.phone, 'l-otp-err');
        if (o) { pending = { ...pd, otp: o, sentAt: Date.now() }; go('#/login'); focusSoon('l-otp'); }
      },
    })));
}
function loginView() {
  if (pending) return codeView(pending);
  const submit = (e: Event) => {
    e.preventDefault();
    clearErr('l-err');
    const r = store.patientLogin(val('l-code'), val('l-phone'));
    if (!r.ok) {
      showErr('l-err', r.reason === 'format' ? t('pt.err.format') : r.reason === 'locked' ? t('pt.err.locked', { s: r.wait ?? 60 }) : t('pt.err.wrong'));
      return;
    }
    const phone = normPhone(val('l-phone'));
    const cv = store.patientCodeAt(r.patientId);
    if (!phone || cv === undefined) { showErr('l-err', t('pt.err.wrong')); return; }
    const o = requestSms(store, phone, 'l-err');
    if (!o) return;
    pending = { phone, otp: o, sentAt: Date.now(), pid: r.patientId, keep: checked('l-keep'), cv };
    clearDrafts('l-otp');
    go('#/login');
    focusSoon('l-otp');
  };
  const fill = (code: string, phone: string) => {
    drafts.set('l-code', code); drafts.set('l-phone', fmtPhone(phone));
    clearErr('l-err');
    render();
    focusSoon('l-submit');
  };
  const demo = (i: 0 | 1, label: string) => h('button', { type: 'button', class: 'demo-pick', 'data-k': `demo-${i}`, onclick: () => fill(DEMO.patients[i].code, DEMO.patients[i].phone) },
    h('b', {}, L(i === 0 ? 'Бакыт Иванов' : 'Мээрим Асанова')), h('span', {}, label));
  return h('div', { class: 'pt-page pt-login' },
    h('div', { class: 'login-main' },
      h('h1', { tabindex: -1 }, t('pt.login.title')),
      h('p', { class: 'lead' }, t('pt.login.lead')),
      loginNote ? h('p', { class: 'note', role: 'status' }, icon('lock'), loginNote) : null,
      h('form', { class: 'form', onsubmit: submit, novalidate: true },
        field(t('pt.login.code'), input('l-code', { required: true, maxlength: 20, autocomplete: 'off', autocapitalize: 'characters', spellcheck: false, placeholder: 'JV-XXXX-XXXX', class: 'code-in' })),
        field(t('pt.login.phone'), input('l-phone', { required: true, type: 'tel', inputmode: 'tel', maxlength: 20, autocomplete: 'tel', placeholder: '0700 123 456' }), t('pt.login.phoneH')),
        checkbox('l-keep', t('pt.login.keep'), false, t('pt.login.keepH')),
        errBox('l-err'),
        h('button', { class: 'btn btn-primary btn-lg', id: 'l-submit', type: 'submit' }, t('pt.login.submit'))),
      h('div', { class: 'demo' },
        h('p', { class: 'demo-t' }, t('pt.login.demo')),
        demo(0, t('pt.login.demo1')), demo(1, t('pt.login.demo2')))),
    h('aside', { class: 'login-side' },
      // где взять код: та самая карточка из клиники
      h('div', { class: 'flash-mini', 'aria-hidden': 'true' },
        h('p', { class: 'fm-c' }, t('pt.card.clinic')),
        h('p', { class: 'fm-k' }, t('pt.card.code')),
        h('p', { class: 'fm-code' }, 'JV-7K3M-Q9XA'),
        h('p', { class: 'fm-u' }, t('pt.card.url'))),
      h('h2', {}, t('pt.where.title')),
      h('p', {}, t('pt.where.text')),
      h('p', { class: 'muted' }, t('pt.where.lost'))));
}

// ---------- Главная ----------
type Journey = 'done' | 'now' | 'todo';
function journey(th: Msg[], now: number) {
  const marks = th.some((m) => m.from === 'patient' && m.kind === 'marks');
  const answer = th.some((m) => m.from === 'doctor' && m.kind !== 'event');
  const visits = th.filter((m): m is VisitMsg => m.kind === 'visit');
  const booked = visits.some((m) => m.status === 'confirmed');
  const offered = visits.some((m) => m.status === 'proposed' && Date.parse(m.when) > now);
  const steps: [string, Journey][] = [
    [t('pt.j.scan'), 'done'],
    [t('pt.j.marks'), marks ? 'done' : 'now'],
    [t('pt.j.answer'), answer ? 'done' : marks ? 'now' : 'todo'],
    [t('pt.j.visit'), booked ? 'done' : offered || answer ? 'now' : 'todo'],
  ];
  return h('ol', { class: 'journey', 'aria-label': t('pt.j.label') }, steps.map(([label, st]) =>
    h('li', { class: `j-${st}`, 'aria-current': st === 'now' ? 'step' : undefined }, h('span', { class: 'j-dot', 'aria-hidden': 'true' }, st === 'done' ? icon('check') : null), h('span', {}, label),
      h('span', { class: 'sr' }, st === 'done' ? t('pt.j.done') : st === 'now' ? t('pt.j.now') : ''))));
}

function homeView(a: Actor) {
  const { p, c, d } = store.patientMe(a);
  const now = Date.now();
  const th = store.thread(a, p.id);
  const unread = store.unread(a, p.id);
  const next = th.filter((m): m is VisitMsg => m.kind === 'visit' && (m.status === 'proposed' || m.status === 'confirmed') && Date.parse(m.when) > now)
    .sort((x, y) => Date.parse(x.when) - Date.parse(y.when))[0];
  const dxm = store.latest(a, p.id, 'diagnosis');
  const lastIn = [...th].reverse().find((m) => m.from === 'doctor' && m.kind !== 'event');
  return h('div', { class: 'pt-page pt-home' },
    h('header', { class: 'pt-hero' },
      h('p', { class: 'pt-clinic' }, L(c.name)),
      h('h1', { tabindex: -1 }, t('pt.hello', { n: firstName(p.name) })),
      journey(th, now)),
    unread && lastIn ? h('a', { class: 'notice', href: '#/chat' },
      avatar(d?.name ?? '?'),
      h('span', { class: 'notice-b' }, h('b', {}, t('pt.unread', { n: unread })), h('span', {}, preview(lastIn, 'patient'))),
      h('span', { class: 'notice-go' }, t('pt.open'), icon('next'))) : null,
    h('div', { class: 'pt-grid' },
      h('div', { class: 'pt-main' },
        next ? section(t('pt.visit.title'), visitCard(next, {
          me: 'patient', now, actions: visitActions(a), big: true,
          who: d ? [L(d.name), L(d.spec)].filter(Boolean).join(', ') : undefined,
          place: [L(c.address), L(c.city)].filter(Boolean).join(', ') || undefined,
        })) : null,
        section(t('pt.dx.title'), dxm ? dxCard(dxm, { title: t('pt.dx.from', { d: when(dxm.at, now) }) })
          : empty(t('pt.dx.none'), t('pt.dx.noneText'))),
        marksSection(a, p)),
      h('aside', { class: 'pt-side' },
        d ? doctorCard(d) : null,
        scanCard(p),
        clinicCard(c))));
}

function visitActions(a: Actor) {
  return {
    answer: (m: VisitMsg, yes: boolean) => {
      if (!yes) { decline(a, m); return; }
      try { store.answerVisit(a, m.id, true); toast(t('pt.visit.confirmed'), { kind: 'ok' }); render(); } catch (e) { toast(errText(e), { kind: 'err' }); render(); }
    },
    calendar: (m: VisitMsg) => {
      const { c, d } = store.patientMe(a);
      download(`jawview-${localDate(Date.parse(m.when))}.ics`, icsEvent({
        uid: m.id, when: m.when, minutes: 60, title: t('pt.ics.title', { clinic: L(c.name) }),
        place: [L(c.address), L(c.city)].filter(Boolean).join(', '),
        note: t('pt.ics.note', { doctor: L(d?.name ?? ''), phone: fmtPhone(c.phone) }),
      }), 'text/calendar;charset=utf-8');
    },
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
              try { store.answerVisit(a, m.id, false, note.value); close(); toast(t('pt.decline.done'), { kind: 'ok' }); render(); } catch (e) { showErr('d-err', errText(e)); }
            },
          }, t('pt.decline.send'))),
      ];
    },
    onClose: () => clearErr('d-err'),
  });
}

function doctorCard(d: DoctorCard) {
  return h('div', { class: 'card doc-card' },
    h('p', { class: 'card-k' }, icon('user'), t('pt.doc.title')),
    h('div', { class: 'doc-row' }, avatar(d.name, 'lg'), h('div', {}, h('p', { class: 'doc-n' }, L(d.name)), d.spec ? h('p', { class: 'doc-s' }, L(d.spec)) : null)),
    h('a', { class: 'btn btn-quiet', href: '#/chat' }, icon('chat'), t('pt.doc.write')));
}
function scanCard(p: Patient) {
  const demo = p.studyUid === DEMO_STUDY;
  return h('div', { class: 'card scan-card' },
    h('p', { class: 'card-k' }, icon('scan'), t('pt.scan.title')),
    h('p', { class: 'scan-d' }, t('pt.scan.date', { d: day(p.scanDate) })),
    h('p', { class: 'muted' }, t(demo ? 'pt.scan.demoText' : 'pt.scan.text')),
    h('a', { class: 'btn btn-quiet', href: demo ? './viewer.html?demo=2' : './viewer.html', target: '_blank', rel: 'noopener' }, icon('scan'), t('pt.scan.open')),
    h('p', { class: 'privacy' }, icon('lock'), t('pt.scan.private')));
}
function clinicCard(c: Clinic) {
  const place = [L(c.address), L(c.city)].filter(Boolean).join(', ');
  return h('div', { class: 'card clinic-card' },
    h('p', { class: 'card-k' }, icon('clinic'), t('pt.clinic.title')),
    h('p', { class: 'cl-n' }, L(c.name)),
    place ? h('p', {}, place) : null,
    c.hours ? h('p', { class: 'muted' }, L(c.hours)) : null,
    h('a', { class: 'tel', href: `tel:${c.phone}` }, icon('phone'), fmtPhone(c.phone)));
}

// ---------- Что беспокоит: отметки на зубах ----------
/** Черновик: изменения к последним отправленным отметкам — новые и исправленные зубы и убранные.
 *  Врачу уходит вся картина целиком, чтобы его сводка «что беспокоит» была полной. */
const markDraft = new Map<number, Mark>();
const markGone = new Set<number>();
let draftFor = '', pickFdi = 0;
const sameMark = (a: Mark | undefined, b: Mark) => !!a && a.status === b.status && a.text === b.text && a.sym.join() === b.sym.join();

function marksSection(a: Actor, p: Patient) {
  if (draftFor !== p.id) { markDraft.clear(); markGone.clear(); pickFdi = 0; draftFor = p.id; clearDrafts('m-note'); }
  let fromViewer: Mark[] = [];
  try { fromViewer = marksFromViewerNotes(localStorage.getItem(viewerNotesKey(p.studyUid))); } catch { /* хранилище недоступно */ }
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
    markDraft.clear(); markGone.clear(); pickFdi = 0;
    const note = draft('m-note').trim();
    if (note) {
      try { store.send(a, p.id, { kind: 'text', text: note }); clearDrafts('m-note'); } catch (e) { showErr('m-err', errText(e)); render(); return; }
    }
    toast(t('pt.marks.sentToast'), { kind: 'ok', action: [t('pt.open'), () => go('#/chat')] });
    render();
  };
  const list = [...markDraft.values()].sort((x, y) => x.fdi - y.fdi);
  const gone = [...markGone].sort((x, y) => x - y);
  const changes = list.length + gone.length;
  return section(t('pt.marks.title'), h('div', { class: 'card marks-ed' },
    fresh.length ? h('div', { class: 'import' },
      icon('scan'),
      h('p', {}, t('pt.marks.import', { n: fresh.length })),
      h('button', { class: 'btn btn-primary btn-sm', type: 'button', 'data-k': 'm-import', onclick: () => { fresh.forEach((m) => { markDraft.set(m.fdi, m); markGone.delete(m.fdi); }); render(); } }, t('pt.marks.importBtn'))) : null,
    h('p', { class: 'muted' }, t('pt.marks.tap')),
    toothChart({
      label: t('pt.marks.chart'), marks: new Map([...shown.values()].map((m) => [m.fdi, m.status])), selected: pickFdi ? new Set([pickFdi]) : undefined,
      onPick: (f) => { pickFdi = pickFdi === f ? 0 : f; render(); },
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
      : sent ? h('div', { class: 'm-sent' }, h('p', { class: 'card-k' }, t('pt.marks.sent', { d: when(sent.at) })), marksList(sent.marks)) : null));
}
function markEditor(fdi: number, cur: Mark | undefined, wasSent: boolean) {
  const base: Mark = cur ?? { fdi, status: 'pain', sym: [], text: '' };
  const put = (m: Mark) => { markDraft.set(fdi, m); markGone.delete(fdi); render(); };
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
      cur ? h('button', { class: 'btn btn-text', type: 'button', 'data-k': 'm-del', onclick: () => { markDraft.delete(fdi); if (wasSent) markGone.add(fdi); pickFdi = 0; render(); } }, t('pt.marks.remove')) : null,
      h('button', { class: 'btn btn-quiet btn-sm', type: 'button', 'data-k': 'm-ok', onclick: () => { pickFdi = 0; render(); } }, t('pt.marks.done'))));
}

// ---------- Переписка ----------
/** Черта «Новые» стоит там, где была, пока человек в переписке: иначе она исчезала бы сразу */
let chatSince: number | null = null;
function chatView(a: Actor) {
  const { p, d } = store.patientMe(a);
  if (chatSince === null) chatSince = store.readSince(a, p.id);
  const send = (e?: Event) => {
    e?.preventDefault();
    const text = val('c-text').trim();
    if (!text) { $('c-text')?.focus(); return; }
    try {
      store.send(a, p.id, { kind: 'text', text });
      clearDrafts('c-text'); clearErr('c-err');
      chatSince = Date.now();
      render();
      focusSoon('c-text');
    } catch (err) { showErr('c-err', errText(err)); }
  };
  const ta = area('c-text', { rows: 1, maxlength: 2000, placeholder: t('pt.chat.ph'), 'aria-label': t('pt.chat.ph'), enterkeyhint: 'send' });
  ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) send(e); });
  const quick = (k: string) => h('button', {
    type: 'button', class: 'chipb', 'data-k': `q-${k}`,
    onclick: () => { const v = t(`pt.q.${k}`); drafts.set('c-text', draft('c-text') ? `${draft('c-text')} ${v}` : v); render(); focusSoon('c-text'); },
  }, t(`pt.q.${k}`));
  const th = store.thread(a, p.id);
  return h('div', { class: 'pt-page pt-chat' },
    h('header', { class: 'chat-h' },
      d ? avatar(d.name) : null,
      h('div', {}, h('h1', { tabindex: -1 }, d ? L(d.name) : t('pl.doctorWord')), h('p', { class: 'muted' }, d?.spec ? `${L(d.spec)}, ${t('pt.chat.yourDoc')}` : t('pt.chat.yourDoc')))),
    th.length ? h('div', { class: 'chat-body', 'data-stick-page': '' },
      threadView({ store, actor: a, pid: p.id, me: 'patient', patientName: p.name, readSince: chatSince, now: Date.now(), visit: visitActions(a) }))
      : empty(t('pt.chat.empty'), t('pt.chat.emptyText'), h('a', { class: 'btn btn-quiet', href: '#/' }, icon('tooth'), t('pt.chat.toMarks'))),
    h('div', { class: 'composer-wrap' },
      th.length < 4 ? h('div', { class: 'chips quick', role: 'group', 'aria-label': t('pt.q.label') }, quick('urgent'), quick('cost'), quick('move')) : null,
      h('form', { class: 'composer', onsubmit: send },
        ta,
        h('button', { class: 'btn btn-primary send', type: 'submit', 'aria-label': t('pl.send'), 'data-k': 'c-send' }, icon('send'))),
      h('p', { class: 'composer-h' }, t('pt.chat.hint')),
      errBox('c-err')));
}

// ---------- Профиль ----------
function profileView(a: Actor) {
  const { p, c, d } = store.patientMe(a);
  const masked = (() => { const n = normCode(p.code) ?? ''; return `JV-${n.slice(0, 4)}-••••`; })();
  const row = (k: string, v: Node | string) => h('div', { class: 'kv' }, h('dt', {}, k), h('dd', {}, v));
  return h('div', { class: 'pt-page pt-profile' },
    h('h1', { tabindex: -1 }, t('pt.profile.title')),
    h('div', { class: 'pt-grid' },
      h('div', { class: 'pt-main' },
        section(t('pt.profile.me'), h('dl', { class: 'card kvs' },
          row(t('pt.profile.name'), L(p.name)),
          row(t('pt.profile.phone'), fmtPhone(p.phone)),
          row(t('pt.profile.code'), h('span', { class: 'mono' }, masked)),
          row(t('pt.profile.scan'), day(p.scanDate)),
          row(t('pt.profile.since'), p.joinedAt ? day(localDate(p.joinedAt)) : '—'))),
        section(t('pt.profile.notify'), h('div', { class: 'card' },
          radios('notify', t('pt.profile.notifyQ'), PATIENT_NOTIFY.map((n) => [n, t(`pt.notify.${n}`), t(`pt.notify.${n}H`)] as [string, string, string]), p.notify, (v) => {
            try { store.updateProfile(a, { notify: v }); toast(t('pt.profile.saved'), { kind: 'ok' }); } catch (e) { toast(errText(e), { kind: 'err' }); }
            render();
          }),
          h('p', { class: 'muted small' }, t('pt.profile.notifyProto')))),
        section(t('pt.profile.lang'), h('div', { class: 'card' }, langPicker())),
        section(t('pt.profile.data'), h('div', { class: 'card' },
          h('p', {}, t('pt.profile.dataText')),
          h('button', { class: 'btn btn-quiet', type: 'button', onclick: () => exportData(a) }, icon('download'), t('pt.profile.export'))))),
      h('aside', { class: 'pt-side' },
        clinicCard(c),
        d ? doctorCard(d) : null,
        h('div', { class: 'card safe' },
          h('p', { class: 'card-k' }, icon('shield'), t('pt.profile.safety')),
          h('p', {}, t('pt.profile.lost')),
          session?.keep ? h('p', { class: 'muted small' }, t('pt.profile.kept', { d: day(localDate(session.at + PATIENT_KEEP_MS)) })) : null,
          h('button', { class: 'btn btn-quiet', type: 'button', 'data-k': 'logout', onclick: () => logout() }, icon('logout'), t('pt.profile.logout'))))));
}
/** Мои данные одним файлом: кто я, клиника, врач, вся переписка — человеку на руки */
function exportData(a: Actor) {
  const { p, c, d } = store.patientMe(a);
  const line = (m: Msg) => {
    const who = m.from === 'patient' ? t('pl.you') : L(store.person(a, m.by)?.name ?? t('pl.doctorWord'));
    const head = `${when(m.at)}, ${who}: `;
    switch (m.kind) {
      case 'text': return head + L(m.text);
      case 'marks': return head + m.marks.map((k) => `${toothName(k.fdi)}: ${status(k.status)}${k.sym.length ? ` (${k.sym.map(symptom).join(', ')})` : ''}${k.text ? ` «${L(k.text)}»` : ''}`).join('; ');
      case 'diagnosis': return head + preview(m, 'patient') + (m.teeth.length ? `; ${m.teeth.map(toothName).join('; ')}` : '') + (m.plan ? `. ${t('pl.plan')}: ${L(m.plan)}` : '');
      case 'visit': return head + preview(m, 'patient') + (m.note ? `. ${t('pl.visit.reason')} ${m.note}` : '');
      case 'event': return `${when(m.at)}: ${t('pl.ev.toYou', { name: L(store.person(a, m.to)?.name ?? '') })}`;
    }
  };
  const text = [
    t('pt.export.title'), t('pt.export.made', { d: when(Date.now()) }), '',
    `${t('pt.profile.name')}: ${L(p.name)}`, `${t('pt.profile.phone')}: ${fmtPhone(p.phone)}`,
    `${t('pt.clinic.title')}: ${[L(c.name), L(c.city), L(c.address)].filter(Boolean).join(', ')}, ${fmtPhone(c.phone)}`,
    d ? `${t('pt.doc.title')}: ${[L(d.name), L(d.spec)].filter(Boolean).join(', ')}` : '',
    `${t('pt.profile.scan')}: ${day(p.scanDate)}`, '',
    t('pt.export.chat'), ...store.thread(a, p.id).map(line), '',
    t('pt.export.foot'),
  ].join('\r\n');
  download(`jawview-${localDate(Date.now())}.txt`, `﻿${text}`);
}

// ---------- Отрисовка ----------
const NAV: [Exclude<Route, 'login'>, string, IconName][] = [['home', 'pt.nav.home', 'home'], ['chat', 'pt.nav.chat', 'chat'], ['profile', 'pt.nav.profile', 'user']];
function chrome(a: Actor | null, r: Route) {
  const tabs = $('tabs'), bar = $('bar');
  document.body.classList.toggle('in', !!a);
  if (!a) { tabs?.replaceChildren(); bar?.replaceChildren(); document.title = t('pt.docTitle'); return; }
  const n = store.unread(a, a.id);
  const items = () => NAV.map(([id, key, ic]) => h('a', { href: id === 'home' ? '#/' : `#/${id}`, 'aria-current': r === id ? 'page' : undefined },
    icon(ic), h('span', {}, t(key)),
    id === 'chat' && n ? h('span', { class: 'badge' }, h('span', { 'aria-hidden': 'true' }, String(n)), h('span', { class: 'sr' }, t('pl.newN', { n }))) : null));
  tabs?.setAttribute('aria-label', t('pt.nav.label'));
  bar?.setAttribute('aria-label', t('pt.nav.label'));
  tabs?.replaceChildren(...items());
  bar?.replaceChildren(...items());
  document.title = `${n ? `(${n}) ` : ''}${t(`pt.title.${r}`)} — Jawview`;
}

function render(fresh = false) {
  if (session && !alive()) { const was = !!session; session = null; try { sessionStorage.removeItem(PATIENT_SESSION_KEY); localStorage.removeItem(PATIENT_SESSION_KEY); } catch { /* ignore */ } forget(); if (was) loginNote = t('pt.ended'); }
  let r = route();
  if (!session) {
    if (r !== 'login') { history.replaceState(null, '', '#/login'); r = 'login'; }
    swap(app, loginView(), { fresh });
    chrome(null, r);
    if (fresh) app.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
    return;
  }
  if (r === 'login') { history.replaceState(null, '', '#/'); r = 'home'; }
  if (r !== 'chat') chatSince = null;
  const a: Actor = { t: 'patient', id: session.pid };
  let view: HTMLElement;
  try {
    view = r === 'chat' ? chatView(a) : r === 'profile' ? profileView(a) : homeView(a);
  } catch {
    // пациента больше нет (база сброшена) — вход недействителен
    logout(t('pt.ended'));
    return;
  }
  swap(app, view, { fresh });
  if (r === 'chat') {
    if (document.visibilityState === 'visible') store.markRead(a, a.id);
    if (fresh) { const nm = $('newMsgs'); if (nm) nm.scrollIntoView({ block: 'center' }); else scrollTo(0, document.documentElement.scrollHeight); }
  }
  chrome(a, r);
  if (fresh) app.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
}

addEventListener('hashchange', () => { clearAllErrs(); render(true); });
// другое окно (клиника, просмотрщик, другая вкладка кабинета) что-то изменило
addEventListener('storage', (e) => {
  if (e.key === DB_KEY || e.key === null) { store.reload(); render(); }
  else if (e.key === PATIENT_SESSION_KEY) { session = readSession(); if (!session) forget(); render(true); }
  else if (e.key?.startsWith('tish:notes:') && route() === 'home') render();
});
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && route() === 'chat') render(); });
// действия человека продлевают сеанс во вкладке (не чаще раза в 15 секунд); истечение — раз в 10 секунд
function touch() {
  if (!session || session.keep) return;
  const now = Date.now();
  if (now - session.seen > 15_000 && alive()) { session.seen = now; saveSession(session); }
}
for (const ev of ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const) addEventListener(ev, touch, { passive: true, capture: true });
setInterval(() => { if (session && !alive()) render(true); }, 10_000);
// вернулись из просмотрщика с новыми отметками
addEventListener('focus', () => { if (route() === 'home') render(); });
onLang(() => render());
render(true);
