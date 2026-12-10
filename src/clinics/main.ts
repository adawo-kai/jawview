// Страница «Для клиник»: клиника вписывает название (и логотип), получает офлайн-файл Jawview
// со своими данными и печатает памятку для пациента. Всё собирается в браузере.
import '@fontsource-variable/golos-text';
import '@fontsource-variable/unbounded';
import '../styles/base.css';
import '../styles/home.css';
import '../styles/clinics.css';
import { initI18n, onLang, t } from '../shared/i18n';
import { initPwa } from '../shared/pwa';
import { injectClinic, type Clinic } from '../shared/clinic';

initI18n();
initPwa();

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

// Шапка как на главной: прозрачная над тёмным первым экраном, светлая над бумагой
const hd = $('hd');
const sections = [...document.querySelectorAll<HTMLElement>('[data-theme]')];
function headTheme() {
  const y = hd.offsetHeight / 2;
  const under = sections.find((el) => { const r = el.getBoundingClientRect(); return r.top <= y && r.bottom > y; });
  hd.classList.toggle('light', under?.dataset.theme === 'light');
  hd.classList.toggle('scrolled', scrollY > 10);
}
addEventListener('scroll', headTheme, { passive: true });
addEventListener('resize', headTheme);
headTheme();
const nameIn = $<HTMLInputElement>('fName');
const contactIn = $<HTMLInputElement>('fContact');
const logoIn = $<HTMLInputElement>('fLogo');
let logo: string | undefined;

const fileName = () => `${t('c.fileName')}.html`;

function clinic(): Clinic | null {
  const name = nameIn.value.trim();
  if (!name) return null;
  const contact = contactIn.value.trim();
  return { name, ...(contact ? { contact } : {}), ...(logo ? { logo } : {}) };
}

/** Предпросмотр, «флешка» и памятка повторяют то, что увидит пациент */
function render() {
  const c = clinic();
  $('usbFile').textContent = fileName();
  $('usbName').textContent = c?.name ?? 'USB';
  $('pvBadge').hidden = !c;
  $('pvHello').hidden = !c;
  $('pvBadgeName').textContent = c?.name ?? '';
  $('pvHelloText').textContent = c ? t('clinic.hello', { name: c.name }) : '';
  for (const id of ['pvBadgeLogo', 'pvHelloLogo']) {
    const img = $<HTMLImageElement>(id);
    img.hidden = !(c && logo);
    if (logo) img.src = logo;
  }
  $('leafClinic').textContent = c ? t('c.leaf.hClinic', { name: c.name }) : t('c.leaf.h');
  document.querySelector<HTMLElement>('[data-i18n="c.leaf.s2"]')!.textContent = t('c.leaf.s2', { file: t('c.fileName') });
  $('leafContact').textContent = c?.contact ? t('c.leaf.contact', { contact: c.contact }) : '';
  $('fLogoClear').hidden = !logo;
}
nameIn.addEventListener('input', render);
contactIn.addEventListener('input', render);
onLang(render);
render();

const err = (msg = '') => { $('fError').textContent = msg; };

logoIn.addEventListener('change', () => {
  const f = logoIn.files?.[0];
  logoIn.value = '';
  if (!f) return;
  if (!/^image\/(png|jpeg|webp|svg\+xml)$/.test(f.type)) return err(t('c.err.logoType'));
  if (f.size > 150_000) return err(t('c.err.logoSize'));
  const r = new FileReader();
  r.onload = () => { logo = String(r.result); err(); render(); };
  r.readAsDataURL(f);
});
$('fLogoClear').onclick = () => { logo = undefined; render(); };

// Офлайн-файл лежит рядом как скрипт (собирается вместе с сайтом): тег <script>, не fetch
let base: Promise<string> | null = null;
function offlineHtml(): Promise<string> {
  base ??= new Promise((resolve, reject) => {
    const w = window as unknown as { __tishOfflineHtml?: string };
    if (w.__tishOfflineHtml) return resolve(w.__tishOfflineHtml);
    const s = document.createElement('script');
    s.src = './download/jawview-offline.js';
    s.onload = () => (w.__tishOfflineHtml ? resolve(w.__tishOfflineHtml) : reject(new Error('empty')));
    s.onerror = () => reject(new Error('load'));
    document.head.appendChild(s);
  });
  base.catch(() => { base = null; });
  return base;
}

function save(html: string) {
  const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName();
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

async function download(withClinic: boolean) {
  err();
  const c = clinic();
  if (withClinic && !c) { nameIn.focus(); return err(t('c.err.name')); }
  try {
    const html = await offlineHtml();
    save(withClinic && c ? injectClinic(html, c) : html);
  } catch (e) {
    console.error(e);
    err(t('c.err.load'));
  }
}
$('clinicForm').addEventListener('submit', (e) => { e.preventDefault(); download(true); });
$('fPlain').onclick = () => download(false);

$('printLeaflet').onclick = () => {
  document.body.classList.add('print-leaflet');
  window.print();
  document.body.classList.remove('print-leaflet');
};
