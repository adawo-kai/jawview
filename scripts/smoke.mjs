// Браузерная проверка собранного сайта (dist/) — то, что юнит-тесты не видят: CSP, WebGL,
// загрузка демо, открытие сжатых DICOM, офлайн-файл из file://, ширина экрана телефона.
// Браузер — установленный Edge или Chrome (playwright-core, без скачивания браузеров).
//   npm run build && npm run smoke
import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const ROOT = resolve(import.meta.dirname, '..');
const DIST = join(ROOT, 'dist');
if (!existsSync(join(DIST, 'viewer.html'))) { console.error('Нет dist/: сначала npm run build'); process.exit(2); }

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const server = createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p.endsWith('/')) p += 'index.html';
  const f = join(DIST, p);
  if (!f.startsWith(DIST) || !existsSync(f) || statSync(f).isDirectory()) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': TYPES[extname(f)] ?? 'application/octet-stream' }).end(readFileSync(f));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}`;

let browser;
for (const channel of ['msedge', 'chrome']) {
  try { browser = await chromium.launch({ channel, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] }); break; } catch { /* следующий */ }
}
if (!browser) { console.error('Не найден Edge или Chrome'); process.exit(2); }

const results = [];
async function check(name, fn, { allowConsole = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const t0 = Date.now();
  try {
    await fn(page, ctx);
    if (errors.length && !allowConsole) throw new Error('ошибки в консоли: ' + errors.slice(0, 3).join(' | '));
    results.push({ name, ok: true, ms: Date.now() - t0 });
  } catch (e) {
    results.push({ name, ok: false, ms: Date.now() - t0, err: String(e.message ?? e).slice(0, 300) });
  }
  await ctx.close();
}

const hasVolume = (page, timeout = 60_000) => page.waitForFunction(() => document.body.classList.contains('has-volume'), null, { timeout });
const noOverflow = async (page) => {
  const w = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  if (w[0] > w[1]) throw new Error(`горизонтальная прокрутка: ${w[0]} > ${w[1]}`);
};

await check('лендинг открывается, без горизонтальной прокрутки', async (page) => {
  await page.goto(`${BASE}/`);
  await page.waitForSelector('#panoImg');
  await page.waitForTimeout(1500);
  await noOverflow(page);
});

await check('лендинг на телефоне (390 px)', async (page) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${BASE}/`);
  await page.waitForTimeout(1500);
  await noOverflow(page);
});

await check('страница для клиник: файл с названием клиники скачивается', async (page) => {
  await page.goto(`${BASE}/clinics.html`);
  await page.waitForTimeout(800);
  await noOverflow(page);
  await page.fill('#fName', 'Клиника Smoke-Тест');
  await page.fill('#fContact', '+996 000 00 00 00');
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 30_000 }), page.click('#fDownload')]);
  const html = readFileSync(await dl.path(), 'utf8');
  if (!/.html$/.test(dl.suggestedFilename())) throw new Error('имя файла: ' + dl.suggestedFilename());
  if (!html.includes('Клиника Smoke-Тест')) throw new Error('в файле нет названия клиники');
  if (html.length < 500_000) throw new Error('файл слишком маленький: ' + html.length);
});

await check('прототип платформы: клиника → пациент → врач, вживую и без внедрения кода', async (page, ctx) => {
  const P = `${BASE}/platform.html`, XSS = '<img src=x onerror="document.title=\'XSS\'">';
  const errs = [];
  const watch = (p) => { p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); }); p.on('dialog', (d) => { errs.push('dialog'); d.dismiss(); }); };
  await ctx.addInitScript(() => localStorage.setItem('tish:lang', 'ru'));
  // клиника заносит пациента с «опасным» именем
  await page.goto(`${P}#/clinic`);
  await page.fill('#pName', `Пациент ${XSS}`);
  await page.fill('#pPhone', '0555 123 456');
  await page.fill('#pUid', '1.2.840.113619.2.1');
  await page.click('form.card button[type=submit]');
  const code = await page.locator('.flash .code').textContent();
  const pid = page.url().split('/').pop();
  // пациент входит по коду и SMS, отмечает зуб и пишет
  const pt = await ctx.newPage(); watch(pt);
  await pt.goto(`${P}#/patient/login`);
  await pt.fill('#lCode', code); await pt.fill('#lPhone', '+996555123456'); await pt.click('button[type=submit]');
  await pt.fill('#lSms', await pt.locator('.sms b').textContent()); await pt.click('button[type=submit]');
  await pt.click('.tell [data-fdi="36"]'); await pt.click('.medit .st-pain');
  await pt.fill('#ptNote', XSS); await pt.click('.draft .btn-sun');
  // врач в другой вкладке видит отметку и отвечает; пациенту приходит без перезагрузки
  const dr = await ctx.newPage(); watch(dr);
  await dr.goto(`${P}#/doctor/${pid}`);
  await dr.waitForSelector('.pane-marks .st-pain[data-fdi="36"]');
  await dr.fill('#dText', 'Ответ врача'); await dr.click('.compose button[type=submit]');
  await pt.waitForFunction(() => [...document.querySelectorAll('.talk .msg-t')].some((e) => e.textContent === 'Ответ врача'), null, { timeout: 5000 });
  for (const p of [page, pt, dr]) {
    if (await p.evaluate(() => document.querySelectorAll('img[src="x"]').length)) throw new Error('внедрённый <img> в разметке');
    if (/XSS/.test(await p.title())) throw new Error('внедрённый код выполнился');
  }
  // подбор кода: после 5 ошибок блокировка
  const atk = await ctx.newPage(); watch(atk);
  await atk.goto(`${P}#/patient/login`);
  for (let i = 0; i < 5; i++) { await atk.fill('#lCode', code); await atk.fill('#lPhone', `070000000${i}`); await atk.click('button[type=submit]'); }
  if (!/Слишком много попыток/.test(await atk.locator('#lErr').textContent())) throw new Error('нет блокировки после 5 ошибок');
  if (errs.length) throw new Error('ошибки в других вкладках: ' + errs.slice(0, 3).join(' | '));
});

await check('прототип платформы: чужое не достаётся следующему (черновики, выход, вход, подменённая база)', async (page, ctx) => {
  const P = `${BASE}/platform.html`;
  await ctx.addInitScript(() => localStorage.setItem('tish:lang', 'ru'));
  // врач начал писать одному пациенту и перешёл к другому — текст не переносится
  await page.goto(`${P}#/doctor/demo-p-2`);
  await page.fill('#dText', 'Айгуль, у вас периодонтит');
  await page.goto(`${P}#/doctor/demo-p-3`);
  await page.waitForSelector('#dText');
  if (await page.locator('#dText').inputValue()) throw new Error('черновик врача перешёл к другому пациенту');
  // пациент набрал текст и вышел — следующий в этой вкладке его не видит
  await page.goto(`${P}#/patient/login`);
  await page.fill('#lCode', 'JV-7K3M-Q9XA'); await page.fill('#lPhone', '0700 000 001'); await page.click('button[type=submit]');
  await page.fill('#lSms', await page.locator('.sms b').textContent()); await page.click('button[type=submit]');
  await page.fill('#ptText', 'Секрет Бакыта');
  await page.click('.pt-h .btn-link');
  // следующий человек: незаконченный вход тоже не достаётся
  await page.fill('#lCode', 'JV-H4PD-2RWE'); await page.fill('#lPhone', '0700 000 002'); await page.click('button[type=submit]');
  await page.waitForSelector('.sms');
  await page.goto(`${P}#/`);
  await page.goto(`${P}#/patient/login`);
  if (await page.locator('.sms').count()) throw new Error('незаконченный вход достался следующему');
  await page.fill('#lCode', 'JV-H4PD-2RWE'); await page.fill('#lPhone', '0700 000 002'); await page.click('button[type=submit]');
  await page.fill('#lSms', await page.locator('.sms b').textContent()); await page.click('button[type=submit]');
  await page.waitForSelector('#ptText');
  if (await page.locator('#ptText').inputValue()) throw new Error('черновик прежнего пациента виден следующему');
  // подменённая база: опасные строки в каждом поле — ни внедрения, ни падения
  await page.evaluate(() => {
    const db = JSON.parse(localStorage.getItem('jv:proto:v1'));
    const X = '"><img src=x onerror="document.title=1"><svg onload=alert(1)>';
    db.clinics[0].name = X; db.doctors[0].name = X; db.patients[0].name = X;
    db.msgs.push({ id: 'zz1', patientId: 'demo-p-1', from: 'doctor', at: Date.now(), kind: 'text', text: X, junk: 'x'.repeat(5000) });
    db.__proto__ = { polluted: 1 };
    localStorage.setItem('jv:proto:v1', JSON.stringify(db));
  });
  for (const h of ['#/clinic', '#/doctor/demo-p-1', '#/clinic/p/demo-p-1']) {
    await page.goto(`${P}${h}`);
    await page.waitForSelector('#app > *');
    if (await page.evaluate(() => document.querySelectorAll('img[src="x"], #app svg[onload]').length + (({}).polluted ? 1 : 0))) throw new Error('подменённая база внедрила разметку');
  }
});

await check('прототип платформы на трёх языках: в английском нет ни слова по-русски, черновик переживает смену языка', async (page, ctx) => {
  const P = `${BASE}/platform.html`;
  await ctx.addInitScript(() => { if (!sessionStorage.getItem('lang-set')) { localStorage.setItem('tish:lang', 'en'); sessionStorage.setItem('lang-set', '1'); } });
  const CYR = /[А-Яа-яЁёӨөҮүҢң]/;
  const leftovers = () => page.evaluate((re) => {
    const r = new RegExp(re);
    const bad = [];
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n; (n = walk.nextNode());) if (r.test(n.nodeValue) && !n.parentElement.closest('.lang-switch')) bad.push(n.nodeValue.trim());
    for (const el of document.querySelectorAll('[aria-label], [placeholder], [title]')) for (const a of ['aria-label', 'placeholder', 'title']) {
      const v = el.getAttribute(a); if (v && r.test(v) && !el.closest('.lang-switch')) bad.push(`${a}=${v}`);
    }
    return [...new Set(bad)].slice(0, 5);
  }, CYR.source);
  for (const h of ['#/', '#/clinic/join', '#/clinic', '#/clinic/doctors', '#/clinic/p/demo-p-1', '#/doctor/demo-p-1', '#/patient/login']) {
    await page.goto(`${P}${h}`);
    await page.waitForSelector('#app > *');
    const bad = await leftovers();
    if (bad.length) throw new Error(`${h}: по-русски осталось: ${bad.join(' | ')}`);
  }
  if (await page.evaluate(() => document.documentElement.lang) !== 'en') throw new Error('lang у страницы не en');
  // пациент входит — его экран, ответы врача и диагноз тоже на английском
  await page.fill('#lCode', 'JV-7K3M-Q9XA'); await page.fill('#lPhone', '0700 000 001'); await page.click('button[type=submit]');
  await page.fill('#lSms', await page.locator('.sms b').textContent()); await page.click('button[type=submit]');
  await page.waitForSelector('.doc');
  let bad = await leftovers();
  if (bad.length) throw new Error(`экран пациента: по-русски осталось: ${bad.join(' | ')}`);
  if (!/Hello, Bakyt/.test(await page.locator('h1').textContent())) throw new Error('приветствие не на английском');
  // смена языка на ходу: черновик и экран остаются, подписи — на кыргызском
  await page.fill('#ptText', 'draft 123');
  await page.click('.ph .lang-switch button[lang="ky"]');
  await page.waitForFunction(() => document.documentElement.lang === 'ky');
  if (await page.locator('#ptText').inputValue() !== 'draft 123') throw new Error('черновик потерялся при смене языка');
  if (!/Саламатсызбы, Бакыт/.test(await page.locator('h1').textContent())) throw new Error('приветствие не на кыргызском');
  if (!/Jawview/.test(await page.title())) throw new Error('заголовок вкладки пропал');
  // страница «Для клиник» ведёт в прототип
  await page.goto(`${BASE}/clinics.html`);
  const href = await page.locator('#link a.btn').getAttribute('href');
  if (href !== './platform.html') throw new Error('нет ссылки на прототип: ' + href);
  await page.click('#link a.btn');
  await page.waitForSelector('.hub');
});

await check('прототип платформы на телефоне (390 px)', async (page) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const h of ['#/', '#/clinic', '#/doctor/demo-p-2', '#/patient/login']) {
    await page.goto(`${BASE}/platform.html${h}`);
    await page.waitForTimeout(300);
    await noOverflow(page);
  }
});

await check('страница для клиник на телефоне (390 px)', async (page) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${BASE}/clinics.html`);
  await page.waitForTimeout(800);
  await noOverflow(page);
});

for (const id of ['1', '2']) {
  await check(`демо-снимок ${id} в просмотрщике`, async (page) => {
    await page.goto(`${BASE}/viewer.html?demo=${id}`);
    await hasVolume(page, 120_000);
  });
}

await check('просмотрщик на телефоне (390 px): все виды без прокрутки вбок, кнопки панели на экране', async (page) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => { localStorage.setItem('tish:tour:v1', '1'); localStorage.setItem('tish:tour:simple:v1', '1'); });
  await page.goto(`${BASE}/viewer.html?demo=2`);
  await hasVolume(page, 120_000);
  const dockInside = () => page.evaluate(() => [...document.querySelectorAll('#dock3d button')].filter((b) => b.offsetParent)
    .every((b) => { const r = b.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; }));
  await noOverflow(page);
  if (!(await dockInside())) throw new Error('простой вид: кнопки панели 3D выходят за экран');
  await page.click('#modeBtn');
  await page.waitForTimeout(500);
  await noOverflow(page);
  if (!(await dockInside())) throw new Error('врачебный вид: кнопки панели 3D выходят за экран');
  for (const lay of ['grid', 'pano']) {
    await page.click(`.layout-switch button[data-layout="${lay}"]`);
    await page.waitForTimeout(500);
    await noOverflow(page);
  }
});

await check('запись видео вращения: идёт и отменяется без файла', async (page) => {
  await page.addInitScript(() => { localStorage.setItem('tish:tour:v1', '1'); localStorage.setItem('tish:tour:simple:v1', '1'); }); // подсказки первого входа закрывают панель
  await page.goto(`${BASE}/viewer.html?demo=2`);
  await hasVolume(page, 120_000);
  const btn = page.locator('#recordBtn');
  if (!(await btn.isVisible())) throw new Error('кнопки «Видео» нет');
  let saved = 0;
  page.on('download', () => saved++);
  await btn.click();
  // в smoke нет видеокарты (SwiftShader): кадр рисуется секунды, поэтому ждём только начала записи
  await page.waitForFunction(() => document.getElementById('recordBtn').getAttribute('aria-pressed') === 'true' && /\d+%/.test(document.getElementById('recordBtn').textContent), null, { timeout: 30_000 });
  await btn.click({ force: true }); // кнопка меняет текст («Запись 9%» → «10%»), ждать её «неподвижности» незачем
  await page.waitForFunction(() => document.getElementById('recordBtn').getAttribute('aria-pressed') === 'false', null, { timeout: 90_000 }); // без видеокарты кадр рисуется секунды — отмена ждёт конца кадра
  await page.waitForTimeout(500);
  if (saved) throw new Error('после отмены сохранился файл');
});

for (const f of ['jll-s16-multi.dcm', 'jls-s16-multi.dcm', 'j2k-s16-multi.dcm', 'jpgx-u12-multi.dcm', 'rle-s16.dcm']) {
  await check(`сжатый DICOM ${f}`, async (page) => {
    await page.goto(`${BASE}/viewer.html`);
    await page.setInputFiles('#pickFiles', join(ROOT, 'testdata/codecs', f));
    await hasVolume(page);
  });
}

await check('понятная ошибка на не-DICOM', async (page) => {
  await page.goto(`${BASE}/viewer.html`);
  await page.setInputFiles('#pickFiles', { name: 'IM0001', mimeType: 'application/octet-stream', buffer: Buffer.alloc(4096, 7) });
  await page.waitForFunction(() => { const t = document.getElementById('errTitle'); return !!t && !!t.textContent && t.offsetParent !== null; }, null, { timeout: 20_000 });
}, { allowConsole: true }); // просмотрщик сам пишет причину в консоль

const offline = join(DIST, 'download', 'jawview-offline.html');
if (existsSync(offline)) {
  await check('офлайн-файл из file:// открывает JPEG 2000', async (page) => {
    await page.goto(pathToFileURL(offline).href);
    await page.setInputFiles('#pickFiles', join(ROOT, 'testdata/codecs', 'j2k-s16-multi.dcm'));
    await hasVolume(page);
  });
}

await browser.close();
server.close();
for (const r of results) console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${r.name} (${(r.ms / 1000).toFixed(1)} с)${r.ok ? '' : '\n     ' + r.err}`);
const failed = results.filter((r) => !r.ok).length;
console.log(failed ? `\n${failed} из ${results.length} не прошли` : `\nВсе ${results.length} проверок прошли`);
process.exit(failed ? 1 : 0);
