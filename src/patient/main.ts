// Кабинет пациента (account.html) — приложение для телефона, вид «Маршрут». Вход — по номеру
// телефона и коду из SMS: кабинет принадлежит номеру. В кабинете — все лечения человека (разные
// клиники и врачи) и карточки детей; клинику добавляют ссылкой-приглашением, кодом с карточки
// или поиском с заявкой. Вкладки: «Лечение» (маршрут и главное на сейчас), «Приёмы», «Врач»
// (переписка), «Документы»; профиль и чей кабинет — в шапке. Данные — у «сервера» (store.ts).
import '@fontsource-variable/golos-text';
import '../styles/base.css';
import '../styles/platform.css';
import '../styles/patient.css';
import { initI18n, onLang, t } from '../shared/i18n';
import { PATIENT_SESSION_KEY } from '../platform/auth';
import { codeStep, requestSms, type SmsStep } from '../platform/otp-ui';
import { $, h } from '../platform/dom';
import { icon, type IconName } from '../platform/icons';
import { DB_KEY, fmtPhone, normPhone } from '../platform/store';
import { registerPlatformStrings } from '../platform/strings';
import { L, avatar, checkbox, checked, clearAllErrs, clearDrafts, clearErr, drafts, errBox, field, firstName, input, showErr, swap, toast } from '../platform/ui';
import { registerPatientStrings } from './strings';
import { actor, alive, cards, ctx, focusSoon, forget, go, people, personOf, reloadSession, session, setSession, settle, store, val } from './ctx';
import { addView, prefillCode } from './add';
import { docsView } from './docs';
import { whoDialog } from './family';
import { feedView, leaveFeed } from './feed';
import { emptyHome, homeView } from './home';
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
  joinCode = '';
  loginNote = note;
  go('#/login');
}
ctx.logout = logout;
ctx.render = (fresh) => render(fresh);

// ---------- Маршруты ----------
type Route = 'login' | 'home' | 'chat' | 'visits' | 'docs' | 'profile' | 'add' | 'join';
const ROUTES: Route[] = ['login', 'chat', 'visits', 'docs', 'profile', 'add', 'join'];
function route(): { r: Route; sub: string; arg: string } {
  const [r, sub = '', arg = ''] = location.hash.replace(/^#\/?/, '').split('/').map((x) => { try { return decodeURIComponent(x); } catch { return ''; } });
  return ROUTES.includes(r as Route) ? { r: r as Route, sub, arg } : { r: 'home', sub: '', arg: '' };
}

// ---------- Вход ----------
let loginNote = '';
/** Ссылка-приглашение от клиники (account.html#/join/КОД): после входа карточка добавится сама */
let joinCode = '';
/**
 * Номер подошёл — остаётся код из SMS. Кабинет принадлежит номеру: SMS приходит только на
 * телефон человека, без него ни сотрудник клиники, ни нашедший карточку не войдёт.
 */
let pending: (SmsStep & { keep: boolean }) | null = null;
function enter(pd: NonNullable<typeof pending>) {
  pending = null;
  const now = Date.now();
  let pid = people()[0]?.items[0]?.pid ?? '';
  let note = '';
  if (joinCode) {
    const r = store.linkCode(pd.phone, joinCode);
    if (r.ok) pid = r.patientId;
    else if (r.reason === 'already') pid = r.patientId;
    else note = r.reason === 'locked' ? t('pt.err.locked', { s: r.wait ?? 60 }) : r.reason === 'full' ? t('pt.add.errFull') : t('pt.join.bad');
    joinCode = '';
  }
  if (!pid) pid = store.people(pd.phone)[0]?.items[0]?.pid ?? '';
  const cv = pid ? store.cardVersion(pd.phone, pid) ?? 0 : 0;
  setSession({ phone: pd.phone, pid: cv ? pid : '', at: now, seen: now, keep: pd.keep, cv });
  if (pid && cv) store.join({ t: 'patient', id: pid });
  clearDrafts('l-phone', 'l-keep');
  loginNote = '';
  go('#/');
  if (note) toast(note, { kind: 'err' });
}
function codeView(pd: NonNullable<typeof pending>) {
  return h('div', { class: 'pt-page pt-login pt-code' },
    h('div', { class: 'login-main' }, ...codeStep({
      s: pd, id: 'l-otp', title: t('pt.login.codeTitle'), back: t('pt.login.change'),
      onOk: () => enter(pd),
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
    const phone = normPhone(val('l-phone'));
    if (!phone) { showErr('l-err', t('pl.err.phone')); return; }
    const o = requestSms(store, phone, 'l-err');
    if (!o) return;
    pending = { phone, otp: o, sentAt: Date.now(), keep: checked('l-keep') };
    clearDrafts('l-otp');
    go('#/login');
    focusSoon('l-otp');
  };
  const fill = (phone: string) => { drafts.set('l-phone', fmtPhone(phone)); clearErr('l-err'); render(); focusSoon('l-submit'); };
  const demo = (k: string, phone: string, name: string, label: string) => h('button', { type: 'button', class: 'demo-pick', 'data-k': `demo-${k}`, onclick: () => fill(phone) },
    h('b', {}, name), h('span', {}, label));
  return h('div', { class: 'pt-page pt-login' },
    h('div', { class: 'login-main' },
      h('h1', { tabindex: -1 }, t('pt.login.title')),
      h('p', { class: 'lead' }, t('pt.login.lead')),
      joinCode ? h('p', { class: 'note join' }, icon('key'), t('pt.join.note', { code: joinCode })) : null,
      loginNote ? h('p', { class: 'note', role: 'status' }, icon('lock'), loginNote) : null,
      h('form', { class: 'form', onsubmit: submit, novalidate: true },
        field(t('pt.login.phone'), input('l-phone', { required: true, type: 'tel', inputmode: 'tel', maxlength: 20, autocomplete: 'tel', placeholder: '0700 123 456' }), t('pt.login.phoneH')),
        checkbox('l-keep', t('pt.login.keep'), false, t('pt.login.keepH')),
        errBox('l-err'),
        h('button', { class: 'btn btn-primary btn-lg', id: 'l-submit', type: 'submit' }, t('pt.login.submit'))),
      h('div', { class: 'demo' },
        h('p', { class: 'demo-t' }, t('pt.login.demo')),
        demo('bakyt', '+996700000001', L('Бакыт Иванов'), t('pt.login.demo1')),
        demo('meerim', '+996700000004', L('Мээрим Асанова'), t('pt.login.demo2')),
        demo('new', '+996555000111', t('pt.login.demoNew'), t('pt.login.demo3')))),
    h('aside', { class: 'login-side' },
      h('h2', {}, t('pt.where.title')),
      h('ul', { class: 'hows' },
        h('li', {}, icon('chat'), h('span', {}, h('b', {}, t('pt.where.linkT')), t('pt.where.link'))),
        h('li', {}, icon('key'), h('span', {}, h('b', {}, t('pt.where.codeT')), t('pt.where.code'))),
        h('li', {}, icon('search'), h('span', {}, h('b', {}, t('pt.where.findT')), t('pt.where.find')))),
      h('p', { class: 'muted' }, t('pt.where.one'))));
}

// ---------- Отрисовка ----------
type Tab = 'home' | 'visits' | 'chat' | 'docs';
const NAV: [Tab, string, IconName][] = [['home', 'pt.nav.home', 'tooth'], ['visits', 'pt.nav.visits', 'calendar'], ['chat', 'pt.nav.chat', 'chat'], ['docs', 'pt.nav.docs', 'doc']];
function chrome(r: Route) {
  const tabs = $('tabs'), bar = $('bar'), who = $('who');
  const s = session();
  const a = actor();
  document.body.classList.toggle('in', !!a);
  document.body.classList.toggle('acc', !!s);
  if (!s) { tabs?.replaceChildren(); bar?.replaceChildren(); who?.replaceChildren(); document.title = t('pt.docTitle'); return; }
  const cur: Tab | null = r === 'home' || r === 'visits' || r === 'chat' || r === 'docs' ? r : null;
  let n = 0, others = 0, label = t('pt.fam.whoEmpty'), name = '';
  if (a) {
    const { p } = store.patientMe(a);
    n = store.unread(a, a.id);
    const offers = store.appointments(a).filter((x) => x.status === 'proposed' && x.at > Date.now()).length;
    others = cards().filter((m) => !m.current).reduce((sum, m) => sum + m.unread, 0);
    name = p.name;
    label = firstName(p.name);
    const badge = (k: number) => (k ? h('span', { class: 'badge' }, h('span', { 'aria-hidden': 'true' }, String(k)), h('span', { class: 'sr' }, t('pl.newN', { n: k }))) : null);
    const items = () => NAV.map(([id, key, ic]) => h('a', { href: id === 'home' ? '#/' : `#/${id}`, 'aria-current': cur === id ? 'page' : undefined },
      h('span', { class: 'ti' }, icon(ic), id === 'chat' ? badge(n) : id === 'visits' ? badge(offers) : null), h('span', { class: 'tl' }, t(key))));
    tabs?.setAttribute('aria-label', t('pt.nav.label'));
    bar?.setAttribute('aria-label', t('pt.nav.label'));
    tabs?.replaceChildren(...items());
    bar?.replaceChildren(...items());
  } else { tabs?.replaceChildren(); bar?.replaceChildren(); }
  // чей кабинет открыт: люди кабинета, добавить клинику, профиль, выход
  who?.replaceChildren(h('button', {
    type: 'button', class: 'who', 'data-k': 'who', 'aria-haspopup': 'dialog',
    'aria-label': t('pt.fam.whoLabel', { n: name ? L(name) : label }), onclick: () => whoDialog(),
  }, name ? avatar(name, 'sm') : h('span', { class: 'ava ava-ph', 'aria-hidden': 'true' }, icon('user')), h('span', { class: 'who-n' }, label),
  others ? h('span', { class: 'who-dot', 'aria-hidden': 'true' }) : null, icon('down')));
  const key = r === 'add' || r === 'join' ? 'add' : r === 'login' ? 'home' : r;
  document.title = `${n ? `(${n}) ` : ''}${t(`pt.title.${key}`)} — Jawview`;
}

function render(fresh = false) {
  if (session() && !alive()) { setSession(null); forget(); pending = null; loginNote = t('pt.ended'); }
  // открытое лечение выпало из кабинета (новый код, другой номер) — к другому лечению
  const gone = settle();
  let { r, sub, arg } = route();
  if (!session()) {
    if (r === 'join' && sub) joinCode = sub.toUpperCase().slice(0, 20);
    if (r !== 'login') { history.replaceState(null, '', '#/login'); r = 'login'; }
    swap(app, loginView(), { fresh });
    chrome(r);
    if (fresh) app.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
    return;
  }
  if (r === 'login') { history.replaceState(null, '', '#/'); r = 'home'; }
  if (r === 'join') { prefillCode(sub.toUpperCase().slice(0, 20)); history.replaceState(null, '', '#/add/code'); r = 'add'; sub = 'code'; arg = ''; }
  const a = actor();
  if (!a && r !== 'add' && r !== 'home') { history.replaceState(null, '', '#/'); r = 'home'; }
  if (r !== 'chat') leaveFeed();
  let view: HTMLElement;
  try {
    view = r === 'add' ? addView(sub, arg) : !a ? emptyHome() : r === 'visits' ? visitsView(a) : r === 'docs' ? docsView(a) : r === 'profile' ? profileView(a)
      : r === 'chat' ? feedView(a) : homeView(a);
  } catch {
    // пациента больше нет (база сброшена) — вход недействителен
    logout(t('pt.ended'));
    return;
  }
  swap(app, view, { fresh });
  if (a && r === 'chat') {
    if (document.visibilityState === 'visible') store.markRead(a, a.id);
    if (fresh) { const nm = $('newMsgs'); if (nm) nm.scrollIntoView({ block: 'center' }); else scrollTo(0, document.documentElement.scrollHeight); }
  }
  chrome(r);
  if (fresh) app.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
  if (gone) toast(t('pt.cardGone'), { kind: 'info' });
}

addEventListener('hashchange', () => { clearAllErrs(); render(true); });
// другое окно (клиника, просмотрщик, другая вкладка кабинета) что-то изменило
addEventListener('storage', (e) => {
  if (e.key === DB_KEY || e.key === null) { store.reload(); render(); }
  else if (e.key === PATIENT_SESSION_KEY) { const was = session(); reloadSession(); const now = session(); if (!now || now.pid !== was?.pid || now.phone !== was?.phone) forget(); render(true); }
  else if (e.key?.startsWith('tish:notes:') && route().r === 'home') render();
});
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && (route().r === 'home' || route().r === 'chat')) render(); });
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
addEventListener('focus', () => { if (route().r === 'home') render(); });
onLang(() => render());
render(true);
