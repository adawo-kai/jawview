// Страница прототипа (platform.html): две двери — кабинет пациента на сайте и приложение для
// клиник, демо-входы, кто что видит, сброс демо. Данные выдуманные и живут только в браузере.
import '@fontsource-variable/golos-text';
import '@fontsource-variable/unbounded';
import '../styles/base.css';
import '../styles/platform.css';
import '../styles/hub.css';
import { initI18n, onLang, t } from '../shared/i18n';
import { PATIENT_SESSION_KEY, STAFF_SESSION_KEY } from './auth';
import { $, h } from './dom';
import { DB_KEY, DEMO, fmtPhone } from './store';
import { registerPlatformStrings } from './strings';
import { confirmDialog, toast } from './ui';

registerPlatformStrings();
initI18n();

const cred = (name: string, sub: string, pairs: [string, string][]) => h('li', { class: 'cred' },
  h('span', { class: 'cred-n' }, h('b', {}, name), sub ? h('small', {}, sub) : null),
  h('span', { class: 'cred-v' }, pairs.map(([k, v]) => h('span', {}, h('span', { class: 'cred-k' }, k), ' ', h('span', { class: 'mono' }, v)))));

function render() {
  $('ptDemo')?.replaceChildren(...DEMO.patients.slice(0, 2).map((p) =>
    cred(t(`pl.seed.p${p.id.slice(-1)}`), '', [[t('pl.hub.code'), p.code], [t('pl.hub.phone'), fmtPhone(p.phone)]])));
  const st: [keyof typeof DEMO.staffPhones, string, string][] = [['aibek', 'pl.seed.dr1', 'pl.role.both'], ['nuriya', 'pl.seed.dr2', 'pl.role.doctor'], ['gulnara', 'pl.seed.adm', 'pl.role.admin']];
  $('stDemo')?.replaceChildren(...st.map(([k, name, role]) => cred(t(name), t(role), [[t('pl.hub.phone'), fmtPhone(DEMO.staffPhones[k])]])));
}
render();
onLang(render);

$('reset')?.addEventListener('click', () => confirmDialog({
  title: t('pl.hub.resetTitle'), text: t('pl.hub.resetText'), ok: t('pl.hub.reset'), danger: true,
  onOk: () => {
    try {
      // база «сервера» и все входы; вкладки кабинета и приложения увидят это через событие storage
      for (const k of [DB_KEY, 'jv:proto:v1', STAFF_SESSION_KEY, PATIENT_SESSION_KEY]) localStorage.removeItem(k);
      sessionStorage.removeItem(PATIENT_SESSION_KEY);
    } catch { /* без хранилища нечего сбрасывать */ }
    toast(t('pl.hub.resetDone'), { kind: 'ok' });
  },
}));
