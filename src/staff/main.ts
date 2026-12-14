// Jawview для клиник (app/index.html): приложение врачей и администраторов. Ставится на
// компьютер и телефон как приложение. Вход — по телефону и коду из SMS.
// Здесь оболочка: меню, маршруты, синхронизация вкладок, автоматический выход.
import '@fontsource-variable/golos-text';
import '../styles/base.css';
import '../styles/platform.css';
import '../styles/staff.css';
import { initI18n, onLang, t } from '../shared/i18n';
import { initPwa, onInstallChange } from '../shared/pwa';
import { STAFF_SESSION_KEY } from '../platform/auth';
import { $, h } from '../platform/dom';
import { icon, type IconName } from '../platform/icons';
import { role } from '../platform/labels';
import { DB_KEY, isId, type Actor } from '../platform/store';
import { registerPlatformStrings } from '../platform/strings';
import { L, avatar, clearAllErrs, clearToasts, closeDialogs, drafts, langPicker, swap, toast } from '../platform/ui';
import { clinicView, teamView } from './admin';
import { actor, badge, ctx, go, hasSession, outReason, reread, signOut, store, touch } from './ctx';
import { loginView, registerView, resetAuth, setOutNote } from './login';
import { inboxView, meView, moreView, patientsView, resetFilters, todayView, visitsView } from './pages';
import { enterConversation, leaveConversation, patientView, newPatientDialog, resetCompose } from './patient';
import { newRequests, requestsView } from './requests';
import { registerStaffStrings } from './strings';
import { waDisconnect, waInit } from './wa-live';

registerPlatformStrings();
registerStaffStrings();
initI18n();
initPwa({ sw: '../sw.js' });

const app = $('app')!, side = $('side')!, top = $('top')!, tabs = $('tabs')!;

// ---------- Маршруты ----------
type Page = 'login' | 'register' | 'today' | 'patients' | 'patient' | 'inbox' | 'requests' | 'visits' | 'team' | 'clinic' | 'me' | 'more';
interface Route { page: Page; id?: string }
function route(): Route {
  const [r = '', id = ''] = location.hash.replace(/^#\/?/, '').split('/');
  switch (r) {
    case 'login': case 'register': case 'patients': case 'requests': case 'visits': case 'team': case 'clinic': case 'me': case 'more': return { page: r };
    case 'p': return isId(id) ? { page: 'patient', id } : { page: 'patients' };
    case 'inbox': return { page: 'inbox', id: isId(id) ? id : undefined };
    default: return { page: 'today' };
  }
}
/** Какой пункт меню подсветить */
const section = (r: Route): Page => (r.page === 'patient' ? 'patients' : r.page);
const TITLE: Record<Page, string> = {
  login: 'st.title.login', register: 'st.title.register', today: 'st.nav.today', patients: 'st.nav.patients', patient: 'st.nav.patients',
  inbox: 'st.nav.inbox', requests: 'st.nav.requests', visits: 'st.nav.visits', team: 'st.nav.team', clinic: 'st.nav.clinic', me: 'st.nav.me', more: 'st.nav.more',
};

// ---------- Меню ----------
interface Item { page: Page; href: string; icon: IconName; key: string; n?: number }
function items(a: Actor): Item[] {
  const { s } = store.staffMe(a);
  return [
    { page: 'today', href: '#/', icon: 'today', key: 'st.nav.today' },
    { page: 'patients', href: '#/patients', icon: 'patients', key: 'st.nav.patients' },
    ...(s.doctor ? [{ page: 'inbox' as Page, href: '#/inbox', icon: 'chat' as IconName, key: 'st.nav.inbox', n: store.unreadTotal(a) }] : []),
    { page: 'requests', href: '#/requests', icon: 'inbox', key: 'st.nav.requests', n: newRequests(a).length },
    { page: 'visits', href: '#/visits', icon: 'calendar', key: 'st.nav.visits' },
    { page: 'team', href: '#/team', icon: 'team', key: 'st.nav.team' },
    { page: 'clinic', href: '#/clinic', icon: 'clinic', key: 'st.nav.clinic' },
  ];
}
const wordmark = () => h('span', { class: 'wordmark', role: 'img', 'aria-label': 'Jawview' }, h('span', { 'aria-hidden': 'true' }, 'Ja', h('b', {}, 'w'), 'iew'));
const navLink = (it: Item, on: boolean, cls = '') => h('a', { class: cls || undefined, href: it.href, 'data-k': `nav-${cls}${it.page}`, 'aria-current': on ? 'page' : undefined },
  icon(it.icon), h('span', { class: 'nav-l' }, t(it.key)), it.n ? badge(it.n) : null);

function sidebar(a: Actor, r: Route) {
  const { s, c } = store.staffMe(a);
  const cur = section(r);
  return h('div', { class: 'side-in' },
    h('div', { class: 'side-brand' }, h('a', { class: 'logo', href: '#/' }, wordmark()), h('span', { class: 'side-tag' }, t('st.brandShort'))),
    h('div', { class: 'side-clinic' }, h('span', { class: 'sc-n' }, L(c.name)), c.status === 'review' ? h('span', { class: 'pill pill-review' }, t('st.review.pill')) : null),
    h('nav', { class: 'side-nav', 'aria-label': t('st.nav.label') }, h('ul', {}, items(a).map((it) => h('li', {}, navLink(it, it.page === cur))))),
    h('div', { class: 'side-foot' },
      h('a', { class: 'side-me', href: '#/me', 'data-k': 'nav-me', 'aria-current': cur === 'me' ? 'page' : undefined },
        avatar(s.name), h('span', { class: 'side-me-t' }, h('b', {}, L(s.name)), h('small', {}, role(s)))),
      langPicker(),
      h('button', { class: 'side-out', type: 'button', 'data-k': 'nav-out', onclick: () => logout() }, icon('logout'), h('span', {}, t('st.logout')))));
}
let focusSearch = false;
function openSearch() {
  focusSearch = true;
  if (route().page === 'patients') { $('pq')?.focus(); focusSearch = false; } else location.hash = '#/patients';
}
function topbar(a: Actor) {
  const { s, c } = store.staffMe(a);
  const canAdd = (s.admin || s.doctor) && c.status === 'active';
  return h('div', { class: 'top-in' },
    h('a', { class: 'logo top-logo', href: '#/' }, wordmark()),
    h('button', { class: 'search-btn', type: 'button', 'data-k': 'top-search', onclick: openSearch, 'aria-label': t('st.search') },
      icon('search'), h('span', { class: 'lbl' }, t('st.search')), h('kbd', { 'aria-hidden': 'true' }, '/')),
    canAdd ? h('button', { class: 'btn btn-primary', type: 'button', 'data-k': 'top-new', onclick: () => newPatientDialog(a), 'aria-label': t('st.newPatient') },
      icon('plus'), h('span', { class: 'lbl' }, t('st.newPatient'))) : null,
    h('a', { class: 'top-me', href: '#/me', 'data-k': 'top-me', 'aria-label': t('st.nav.me') }, avatar(s.name)));
}
function tabbar(a: Actor, r: Route) {
  const { s } = store.staffMe(a);
  const cur = section(r);
  const all = items(a);
  const pick = (p: Page) => all.find((x) => x.page === p)!;
  const list: Item[] = [pick('today'), pick('patients'), s.doctor ? pick('inbox') : pick('visits'), { page: 'more', href: '#/more', icon: 'more', key: 'st.nav.more', n: newRequests(a).length }];
  const inMore = (['more', 'team', 'clinic', 'me', 'requests'] as Page[]).includes(cur) || (s.doctor && cur === 'visits');
  return h('ul', { class: 'tabs-in' }, list.map((it) => h('li', {}, navLink(it, it.page === 'more' ? inMore : it.page === cur, 'tab'))));
}

// ---------- Вход и выход ----------
/** Забыть всё, что вкладка помнит о прежнем сеансе: черновики, ошибки, фильтры, незаконченный вход */
function forget() {
  closeDialogs(); clearToasts();
  drafts.clear(); clearAllErrs();
  resetAuth(); resetCompose(); resetFilters();
}
let wasIn = false;
/** Чей экран сейчас нарисован: сменился сотрудник (вход в другой вкладке) — прежнее забывается */
let shownSid: string | null = null;
function logout() {
  shownSid = null;
  waDisconnect();
  signOut();
  forget();
  setOutNote('bye');
  wasIn = false;
  go('#/login');
}
ctx.logout = logout;

// ---------- Отрисовка ----------
function build(a: Actor, r: Route): Node {
  switch (r.page) {
    case 'patients': return patientsView(a);
    case 'patient': return patientView(a, r.id!);
    case 'inbox': return inboxView(a, r.id);
    case 'requests': return requestsView(a);
    case 'visits': return visitsView(a);
    case 'team': return teamView(a);
    case 'clinic': return clinicView(a);
    case 'me': return meView(a);
    case 'more': return moreView(a);
    default: return todayView(a);
  }
}
/** Фокус — на заголовок раздела (для экранного диктора), но только видимый */
function focusHeading() {
  const hd = [...app.querySelectorAll<HTMLElement>('h1[tabindex], .conv-h h2')].find((el) => el.offsetParent !== null);
  hd?.focus({ preventScroll: true });
}
function render(fresh = false) {
  const a = actor();
  let r = route();
  if (!a) {
    if (wasIn || hasSession()) {
      // сеанс кончился: истёк, доступ отключили или вышли в другой вкладке
      const why = outReason();
      signOut();
      forget();
      shownSid = null;
      setOutNote(why ?? (wasIn ? 'other' : null));
      wasIn = false;
    }
    if (r.page !== 'login' && r.page !== 'register') { history.replaceState(null, '', '#/login'); r = { page: 'login' }; fresh = true; }
    document.body.classList.remove('in', 'conv-open');
    for (const el of [side, top, tabs]) { el.hidden = true; el.replaceChildren(); }
    swap(app, r.page === 'register' ? registerView() : loginView(), { fresh });
    document.title = `${t(TITLE[r.page])} — Jawview`;
    if (fresh) focusHeading();
    return;
  }
  wasIn = true;
  if (shownSid !== a.id) {
    // в фоновой вкладке мог остаться открытым диалог, черновик или поиск прежнего сотрудника
    if (shownSid !== null) { forget(); fresh = true; }
    shownSid = a.id;
  }
  const { s } = store.staffMe(a);
  if (r.page === 'login' || r.page === 'register' || (r.page === 'inbox' && !s.doctor)) { history.replaceState(null, '', '#/'); r = { page: 'today' }; fresh = true; }
  if (r.page === 'inbox' && r.id) {
    enterConversation(a, r.id);
    if (document.visibilityState === 'visible') store.markRead(a, r.id);
  } else leaveConversation();
  let view: Node;
  try { view = build(a, r); } catch {
    view = h('div', { class: 'page' }, h('h1', { tabindex: -1 }, t('st.p.notFound')), h('p', {}, t('st.p.notFoundText')), h('a', { class: 'btn btn-quiet', href: '#/' }, icon('back'), t('st.nav.today')));
  }
  swap(app, view, { fresh });
  swap(side, sidebar(a, r));
  swap(top, topbar(a));
  swap(tabs, tabbar(a, r));
  for (const el of [side, top, tabs]) el.hidden = false;
  document.body.classList.add('in');
  document.body.classList.toggle('conv-open', r.page === 'inbox' && !!r.id);
  const n = s.doctor ? store.unreadTotal(a) : 0;
  // в заголовке вкладки — только раздел: имена пациентов не попадают в историю браузера
  document.title = `${n ? `(${n}) ` : ''}${t(TITLE[r.page])} — Jawview`;
  if (fresh) {
    $('newMsgs')?.scrollIntoView({ block: 'center' });
    focusHeading();
  }
  if (focusSearch) { focusSearch = false; $('pq')?.focus(); }
}
ctx.render = render;
waInit();

// ---------- События ----------
addEventListener('hashchange', () => { clearAllErrs(); render(true); });
/** Непрочитанное по пациентам — чтобы заметить новое сообщение из другого окна */
const unreadMap = (a: Actor) => new Map(store.rows(a, { mine: true }).map((r) => [r.p.id, r.unread]));
addEventListener('storage', (e) => {
  if (e.key === DB_KEY || e.key === null) {
    const a0 = actor();
    const before = a0 && store.staffMe(a0).s.doctor ? unreadMap(a0) : null;
    store.reload();
    const a1 = actor();
    if (a1 && before) {
      const open = route();
      for (const r of store.rows(a1, { mine: true })) {
        if (r.unread > (before.get(r.p.id) ?? 0) && !(open.page === 'inbox' && open.id === r.p.id)) {
          const id = r.p.id;
          toast(t('st.newMsg', { n: L(r.p.name) }), { action: [t('st.open'), () => go(`#/inbox/${id}`)] });
          break;
        }
      }
    }
    render();
  } else if (e.key === STAFF_SESSION_KEY) {
    // другая вкладка вошла, вышла или продлила сеанс; перерисовка — только если сменился сотрудник
    const was = actor()?.id;
    reread();
    if (actor()?.id !== was) render(true);
  }
});
// действия человека продлевают сеанс; проверка истечения — раз в 10 секунд
for (const ev of ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const) addEventListener(ev, () => touch(), { passive: true, capture: true });
setInterval(() => { if (wasIn && !actor()) render(true); }, 10_000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') render(); });
// «/» — поиск пациента, как в почте и мессенджерах
addEventListener('keydown', (e) => {
  if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || !actor()) return;
  const el = e.target as HTMLElement | null;
  if (el?.closest('input, textarea, select, [contenteditable], dialog')) return;
  e.preventDefault();
  openSearch();
});
onLang(() => render());
onInstallChange(() => render());
render(true);
