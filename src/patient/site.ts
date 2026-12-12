// Сайт для пациентов (patients.html): как это работает, найти свою клинику, вход в кабинет и
// демо-раздел прототипа (демо-входы, сброс). Клиники берутся у «сервера» — только то, что клиника
// и так показывает пациентам: название, город, адрес, часы, телефон регистратуры.
import '@fontsource-variable/golos-text';
import '../styles/base.css';
import '../styles/platform.css';
import '../styles/site.css';
import { initI18n, onLang, t } from '../shared/i18n';
import { PATIENT_SESSION_KEY, STAFF_SESSION_KEY } from '../platform/auth';
import { $, h } from '../platform/dom';
import { icon } from '../platform/icons';
import { DB_KEY, DEMO, Store, browserBackend, fmtPhone } from '../platform/store';
import { registerPlatformStrings } from '../platform/strings';
import { L, confirmDialog, toast } from '../platform/ui';
import { registerPatientStrings } from './strings';

registerPlatformStrings();
registerPatientStrings();
initI18n();

const store = new Store(browserBackend(localStorage));

// ---------- найти клинику ----------
let city = '';   // выбранный город (как в базе, по-русски); '' — все
const norm = (s: string) => s.toLocaleLowerCase().replace(/ё/g, 'е').replace(/[«»"'.,]/g, ' ').replace(/\s+/g, ' ').trim();

function renderClinics() {
  const all = store.clinicsPublic();
  const cities = [...new Set(all.map((c) => c.city))];
  if (city && !cities.includes(city)) city = '';
  $('cities')?.replaceChildren(...[['', t('pt.site.all')], ...cities.map((c) => [c, L(c)])].map(([v, label]) =>
    h('button', { type: 'button', class: 'chipb', 'aria-pressed': String(v === city), onclick: () => { city = v; renderClinics(); } }, label)));
  const q = norm(($('q') as HTMLInputElement | null)?.value ?? '');
  const shown = all.filter((c) => (!city || c.city === city)
    && (!q || [c.name, c.city, c.address, L(c.name), L(c.city), L(c.address)].some((s) => norm(s).includes(q))));
  $('count')!.textContent = shown.length ? t('pt.site.count', { n: shown.length }) : t('pt.site.none');
  $('clinics')?.replaceChildren(...shown.map((c) => h('li', { class: 'ps-clinic' },
    h('div', { class: 'ps-clinic-t' },
      h('h3', {}, L(c.name)),
      h('p', { class: 'ps-clinic-a' }, icon('pin'), h('span', {}, `${L(c.address)}, ${L(c.city)}`)),
      c.hours ? h('p', { class: 'ps-clinic-h' }, icon('clock'), h('span', {}, L(c.hours))) : null),
    // звонить можно только на номер Кыргызстана; иначе номер просто текстом
    /^\+996\d{9}$/.test(c.phone)
      ? h('a', { class: 'btn btn-quiet ps-call', href: `tel:${c.phone}` }, icon('phone'),
        h('span', {}, h('span', { class: 'sr' }, `${t('pt.site.call')}: `), fmtPhone(c.phone)))
      : h('span', { class: 'ps-call ps-call-t' }, icon('phone'), h('span', {}, c.phone)))));
}
$('q')?.addEventListener('input', renderClinics);

// ---------- демо-входы ----------
const cred = (name: string, sub: string, pairs: [string, string][]) => h('li', { class: 'cred' },
  h('span', { class: 'cred-n' }, h('b', {}, name), sub ? h('small', {}, sub) : null),
  h('span', { class: 'cred-v' }, pairs.map(([k, v]) => h('span', {}, h('span', { class: 'cred-k' }, k), ' ', h('span', { class: /\d/.test(v) ? 'mono' : undefined }, v)))));

function renderDemo() {
  // кабинет — по номеру телефона: Бакыт (два врача и дочь), Мээрим (приглашение на приём), любой новый номер
  const [bakyt, meerim] = DEMO.patients;
  $('ptDemo')?.replaceChildren(
    cred(t('pl.seed.p1'), t('pt.login.demo1'), [[t('pl.hub.phone'), fmtPhone(bakyt.phone)]]),
    cred(t(`pl.seed.p${meerim.id.slice(-1)}`), t('pt.login.demo2'), [[t('pl.hub.phone'), fmtPhone(meerim.phone)]]),
    cred(t('pt.login.demoNew'), t('pt.login.demo3'), [[t('pl.hub.phone'), t('pl.hub.any')]]));
  const st: [keyof typeof DEMO.staffPhones, string, string][] = [['aibek', 'pl.seed.dr1', 'pl.role.both'], ['nuriya', 'pl.seed.dr2', 'pl.role.doctor'], ['gulnara', 'pl.seed.adm', 'pl.role.admin']];
  $('stDemo')?.replaceChildren(...st.map(([k, name, role]) => cred(t(name), t(role), [[t('pl.hub.phone'), fmtPhone(DEMO.staffPhones[k])]])));
}

function render() { renderClinics(); renderDemo(); }
render();
onLang(render);
// клинику добавили или выключили в приложении в соседней вкладке
addEventListener('storage', (e) => { if (e.key === DB_KEY || e.key === null) { store.reload(); renderClinics(); } });

$('reset')?.addEventListener('click', () => confirmDialog({
  title: t('pl.hub.resetTitle'), text: t('pl.hub.resetText'), ok: t('pl.hub.reset'), danger: true,
  onOk: () => {
    try {
      // база «сервера» и все входы; вкладки кабинета и приложения увидят это через событие storage
      for (const k of [DB_KEY, 'jv:proto:v1', 'jv:proto:v2', STAFF_SESSION_KEY, PATIENT_SESSION_KEY]) localStorage.removeItem(k);
      sessionStorage.removeItem(PATIENT_SESSION_KEY);
    } catch { /* без хранилища нечего сбрасывать */ }
    store.reload();
    renderClinics();
    toast(t('pl.hub.resetDone'), { kind: 'ok' });
  },
}));
