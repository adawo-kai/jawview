// Кабинет пациента (account.html) — приложение для телефона. Сайт Jawview — для пациентов,
// приложение — для клиник. Вход по коду с карточки, которую клиника кладёт к флешке, телефону и
// коду из SMS. Разделы: «Моё лечение» (лента и переписка), «Приёмы», «Документы», «Профиль»;
// в шапке — чей кабинет открыт (семья). Все данные — у «сервера» (store.ts) от имени пациента.
import '@fontsource-variable/golos-text';
import '../styles/base.css';
import '../styles/platform.css';
import '../styles/patient.css';
import { initI18n, onLang, t } from '../shared/i18n';
import { PATIENT_SESSION_KEY } from '../platform/auth';
import { codeStep, requestSms, type SmsStep } from '../platform/otp-ui';
import { $, h } from '../platform/dom';
import { icon, type IconName } from '../platform/icons';
import { DB_KEY, DEMO, fmtPhone, normPhone, type Actor } from '../platform/store';
import { registerPlatformStrings } from '../platform/strings';
import { L, avatar, checkbox, checked, clearAllErrs, clearDrafts, clearErr, drafts, errBox, field, firstName, input, showErr, swap } from '../platform/ui';
import { registerPatientStrings } from './strings';
import { actor, alive, cards, ctx, focusSoon, forget, go, reloadSession, session, setSession, store, val } from './ctx';
import { docsView } from './docs';
import { whoDialog } from './family';
import { feedView, leaveFeed } from './feed';
import { profileView } from './profile';
import { visitsView } from './visits';

registerPlatformStrings();
registerPatientStrings();
initI18n();

const app = $('app')!;

function logout(note = '') {
  setSession(null);
  forget();
  pending = null;
  loginNote = note;
  go('#/login');
}
ctx.logout = logout;
ctx.render = (fresh) => render(fresh);

// ---------- Маршруты ----------
type Route = 'login' | 'home' | 'chat' | 'visits' | 'docs' | 'profile';
const ROUTES: Route[] = ['login', 'chat', 'visits', 'docs', 'profile'];
function route(): Route {
  const r = location.hash.replace(/^#\/?/, '').split('/')[0] as Route;
  return ROUTES.includes(r) ? r : 'home';
}

// ---------- Вход ----------
let loginNote = '';
/**
 * Код с карточки и телефон подошли — остаётся код из SMS. Карточку и номер знает и клиника,
 * а SMS приходит только на телефон пациента: без него сотрудник не войдёт в чужой кабинет.
 * cv — версия кода на момент первого шага: перевыпуск кода тем временем не даст войти.
 */
let pending: (SmsStep & { pid: string; keep: boolean; cv: number; code: string }) | null = null;
function codeView(pd: NonNullable<typeof pending>) {
  return h('div', { class: 'pt-page pt-login pt-code' },
    h('div', { class: 'login-main' }, ...codeStep({
      s: pd, id: 'l-otp', title: t('pt.login.codeTitle'), back: t('pl.back'),
      onOk: () => {
        pending = null;
        const a: Actor = { t: 'patient', id: pd.pid };
        const now = Date.now();
        // вход по коду — это ещё и «добавить карточку в кабинет» этого телефона
        const l = store.linkCode(pd.phone, pd.code);
        if (!l.ok && l.reason !== 'already') { showErr('l-err', l.reason === 'full' ? t('pt.fam.errFull') : t('pt.err.wrong')); go('#/login'); return; }
        const cv = store.cardVersion(pd.phone, pd.pid);
        if (cv !== pd.cv) { showErr('l-err', t('pt.err.wrong')); go('#/login'); return; }
        setSession({ phone: pd.phone, pid: pd.pid, at: now, seen: now, keep: pd.keep, cv });
        if (!alive()) { setSession(null); showErr('l-err', t('pt.err.wrong')); go('#/login'); return; }
        store.join(a);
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
    pending = { phone, otp: o, sentAt: Date.now(), pid: r.patientId, keep: checked('l-keep'), cv, code: val('l-code') };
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

// ---------- Отрисовка ----------
type Tab = Exclude<Route, 'login' | 'chat'>;
const NAV: [Tab, string, IconName][] = [['home', 'pt.nav.home', 'tooth'], ['visits', 'pt.nav.visits', 'calendar'], ['docs', 'pt.nav.docs', 'doc'], ['profile', 'pt.nav.profile', 'user']];
function chrome(a: Actor | null, r: Route) {
  const tabs = $('tabs'), bar = $('bar'), who = $('who');
  document.body.classList.toggle('in', !!a);
  if (!a) { tabs?.replaceChildren(); bar?.replaceChildren(); who?.replaceChildren(); document.title = t('pt.docTitle'); return; }
  const { p } = store.patientMe(a);
  const n = store.unread(a, a.id);
  const offers = store.appointments(a).filter((x) => x.status === 'proposed' && x.at > Date.now()).length;
  const fam = cards();
  const others = fam.filter((m) => !m.current).reduce((s, m) => s + m.unread, 0);
  const cur: Tab = r === 'chat' ? 'home' : (r as Tab);
  const badge = (k: number) => (k ? h('span', { class: 'badge' }, h('span', { 'aria-hidden': 'true' }, String(k)), h('span', { class: 'sr' }, t('pl.newN', { n: k }))) : null);
  const items = () => NAV.map(([id, key, ic]) => h('a', { href: id === 'home' ? '#/' : `#/${id}`, 'aria-current': cur === id ? 'page' : undefined },
    icon(ic), h('span', {}, t(key)), id === 'home' ? badge(n) : id === 'visits' ? badge(offers) : null));
  tabs?.setAttribute('aria-label', t('pt.nav.label'));
  bar?.setAttribute('aria-label', t('pt.nav.label'));
  tabs?.replaceChildren(...items());
  bar?.replaceChildren(...items());
  // чей кабинет открыт: у кого семья — переключатель, у остальных — «добавить ребёнка» там же
  who?.replaceChildren(h('button', {
    type: 'button', class: 'who', 'data-k': 'who', 'aria-haspopup': 'dialog',
    'aria-label': t('pt.fam.whoLabel', { n: L(p.name) }), onclick: () => whoDialog(a),
  }, avatar(p.name, 'sm'), h('span', { class: 'who-n' }, firstName(p.name)), others ? h('span', { class: 'who-dot', 'aria-hidden': 'true' }) : null, icon('down')));
  const key = r === 'chat' ? 'home' : r;
  document.title = `${n ? `(${n}) ` : ''}${t(`pt.title.${key}`)} — Jawview`;
}

function render(fresh = false) {
  if (session() && !alive()) { setSession(null); forget(); pending = null; loginNote = t('pt.ended'); }
  let r = route();
  const a = actor();
  if (!a) {
    if (r !== 'login') { history.replaceState(null, '', '#/login'); r = 'login'; }
    swap(app, loginView(), { fresh });
    chrome(null, r);
    if (fresh) app.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
    return;
  }
  if (r === 'login') { history.replaceState(null, '', '#/'); r = 'home'; }
  if (r !== 'home' && r !== 'chat') leaveFeed();
  let view: HTMLElement;
  try {
    const family = new Set(cards().map((m) => m.name)).size;
    view = r === 'visits' ? visitsView(a) : r === 'docs' ? docsView(a) : r === 'profile' ? profileView(a) : feedView(a, { chat: r === 'chat', family });
  } catch {
    // пациента больше нет (база сброшена) — вход недействителен
    logout(t('pt.ended'));
    return;
  }
  swap(app, view, { fresh });
  if (r === 'home' || r === 'chat') {
    if (document.visibilityState === 'visible') store.markRead(a, a.id);
    if (fresh && r === 'chat') { const nm = $('newMsgs'); if (nm) nm.scrollIntoView({ block: 'center' }); else scrollTo(0, document.documentElement.scrollHeight); }
  }
  chrome(a, r);
  if (fresh) app.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
}

addEventListener('hashchange', () => { clearAllErrs(); render(true); });
// другое окно (клиника, просмотрщик, другая вкладка кабинета) что-то изменило
addEventListener('storage', (e) => {
  if (e.key === DB_KEY || e.key === null) { store.reload(); render(); }
  else if (e.key === PATIENT_SESSION_KEY) { const was = session()?.pid; reloadSession(); if (!session() || session()?.pid !== was) forget(); render(true); }
  else if (e.key?.startsWith('tish:notes:') && route() === 'home') render();
});
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && (route() === 'home' || route() === 'chat')) render(); });
// действия человека продлевают сеанс во вкладке (не чаще раза в 15 секунд); истечение — раз в 10 секунд
function touch() {
  const s = session();
  if (!s || s.keep) return;
  const now = Date.now();
  if (now - s.seen > 15_000 && alive()) setSession({ ...s, seen: now });
}
for (const ev of ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const) addEventListener(ev, touch, { passive: true, capture: true });
setInterval(() => { if (session() && !alive()) render(true); }, 10_000);
// вернулись из просмотрщика с новыми отметками
addEventListener('focus', () => { if (route() === 'home') render(); });
onLang(() => render());
render(true);
