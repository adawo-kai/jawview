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
// шапка обрезается молча (overflow скрыт) — проверяем, что её содержимое влезает в экран
const headerFits = async (page) => {
  const r = await page.evaluate(() => [Math.round(document.querySelector('.hd-row').lastElementChild.getBoundingClientRect().right), document.documentElement.clientWidth]);
  if (r[0] > r[1]) throw new Error(`шапка не влезает: ${r[0]} > ${r[1]}`);
};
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

await check('лендинг на телефоне (390 px), шапка влезает на всех языках', async (page, ctx) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${BASE}/`);
  await page.waitForTimeout(1500);
  await noOverflow(page);
  for (const l of ['ky', 'ru', 'en']) for (const u of ['/', '/clinics.html']) {
    await page.evaluate((l) => localStorage.setItem('tish:lang', l), l);
    await page.goto(`${BASE}${u}`);
    await page.waitForSelector('.hd-login');
    await headerFits(page);
  }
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

// ---------- Платформа: кабинет пациента (account.html) и приложение клиники (app/) ----------
const PT = `${BASE}/account.html`, ST = `${BASE}/app/`;
const XSS = '<img src=x onerror="document.title=\'XSS\'">';
const watch = (errs) => (p) => { p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); }); p.on('dialog', (d) => { errs.push('dialog'); d.dismiss(); }); };
async function staffLogin(page, phone) {
  await page.goto(`${ST}#/login`);
  await page.fill('#a-phone', phone);
  await page.click('#a-submit');
  await page.waitForSelector('.sms-t b');
  await page.fill('#a-code', (await page.textContent('.sms-t b')).trim());
  await page.click('.auth-card form button[type=submit]');
  await page.waitForFunction(() => document.body.classList.contains('in'));
}
/** Вход по ссылке-приглашению клиники (#/join/КОД): телефон и код из SMS, карточка добавляется в кабинет */
async function patientLogin(page, code, phone) {
  await page.goto(`${PT}#/join/${encodeURIComponent(code)}`);
  await page.waitForSelector('#l-phone');
  await page.fill('#l-phone', phone); await page.click('#l-submit');
  // номер и карточку знает и клиника — без кода из SMS входа нет
  await page.waitForSelector('.sms-t b');
  if (await page.evaluate(() => sessionStorage.getItem('jv:patient:session') || localStorage.getItem('jv:patient:session'))) throw new Error('кабинет открылся без кода из SMS');
  await page.fill('#l-otp', (await page.textContent('.sms-t b')).trim());
  await page.click('#l-otp-submit');
  await page.waitForSelector('.pt-hero');
}
const noInjection = async (p) => {
  if (await p.evaluate(() => document.querySelectorAll('img[src="x"], svg[onload]').length + (({}).polluted ? 1 : 0))) throw new Error('внедрённая разметка на странице');
  if (/XSS/.test(await p.title())) throw new Error('внедрённый код выполнился');
};
const tooth = (page, fdi, scope = '') => page.locator(`${scope} .tchart g[role=button]`).filter({ hasText: new RegExp(`^${fdi}$`) }).first();

await check('платформа: клиника заносит пациента → пациент пишет → врач отвечает, вживую и без внедрения кода', async (page, ctx) => {
  const errs = [];
  await ctx.addInitScript(() => localStorage.setItem('tish:lang', 'ru'));
  await staffLogin(page, '0700 000 011'); // Айбек: врач и администратор
  await page.click('[data-k=top-new]');
  await page.fill('#n-name', `Пациент ${XSS}`);
  await page.fill('#n-phone', '0555 123 456');
  await page.fill('#n-uid', '1.2.840.113619.2.1');
  await page.click('.dlg form button[type=submit]');
  const code = (await page.locator('.dlg .flash-code').textContent()).trim();
  if (!/^JV-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code)) throw new Error('код карточки: ' + code);
  await page.keyboard.press('Escape');
  // пациент входит по коду с карточки и телефону, отмечает зуб и пишет
  const pt = await ctx.newPage(); watch(errs)(pt);
  await patientLogin(pt, code.toLowerCase().replace(/-/g, ' '), '+996 555 123456');
  await tooth(pt, 36, '.marks-ed').click();
  await pt.click('[data-k=ms-pain]');
  await pt.click('[data-k=sy-cold]');
  await pt.click('[data-k=m-ok]');
  await pt.fill('#m-note', XSS);
  await pt.click('[data-k=m-send]');
  await pt.goto(`${PT}#/chat`);
  await pt.waitForSelector('.composer');
  // врач: переписка с новым пациентом сверху, отметка видна
  await page.goto(`${ST}#/inbox`);
  await page.locator('.ib-item').first().click();
  await page.waitForSelector('.conv-thread .st.st-pain');
  await page.fill('.conv textarea', 'Ответ врача');
  await page.click('.conv [data-k=c-send]');
  await pt.waitForFunction(() => [...document.querySelectorAll('.msg-t')].some((e) => e.textContent === 'Ответ врача'), null, { timeout: 5000 });
  // врач зовёт на приём — пациент подтверждает у себя
  await page.click('.conv .seg button:nth-child(3)');
  await page.locator('.conv [data-k^=vq-]').first().click();
  await page.click('#cv-submit');
  await pt.waitForSelector('[data-k^=vy-]', { timeout: 5000 });
  await pt.locator('[data-k^=vy-]').first().click();
  await page.waitForSelector('.conv .ticket.vs-confirmed', { timeout: 5000 });
  for (const p of [page, pt]) await noInjection(p);
  // подбор кода: чужой номер пробует код из своего кабинета — после 5 ошибок код закрыт
  const atk = await ctx.newPage(); watch(errs)(atk);
  await atk.goto(`${PT}#/login`);
  await atk.fill('#l-phone', '0555 000 999'); await atk.click('#l-submit');
  await atk.waitForSelector('.sms-t b');
  await atk.fill('#l-otp', (await atk.textContent('.sms-t b')).trim()); await atk.click('#l-otp-submit');
  await atk.waitForSelector('.ways');
  await atk.goto(`${PT}#/add/code`);
  for (let i = 0; i < 6; i++) { await atk.fill('#a-code', code); await atk.click('#a-submit'); await atk.waitForSelector('#a-err:not([hidden])'); }
  if (!/Слишком много попыток/.test(await atk.locator('#a-err').textContent())) throw new Error('нет блокировки после 5 ошибок');
  if (await atk.locator('.route').count()) throw new Error('чужая карточка открылась');
  if (errs.length) throw new Error('ошибки в других вкладках: ' + errs.slice(0, 3).join(' | '));
});

await check('клиника: маршрут, заявка из поиска → врач → кабинет пациента, направление, WhatsApp', async (page, ctx) => {
  await page.addInitScript(() => localStorage.setItem('tish:lang', 'ru'));
  await staffLogin(page, '0700 000 011');
  // маршрут: таблица с ходом врача
  await page.goto(`${ST}#/patients`);
  await page.waitForSelector('.rt .rr[data-k^=pr-]');
  if (Number(await page.textContent('[data-k=rt-doctor] b')) < 1) throw new Error('нет пациентов, которые ждут врача');
  // заявка Нурлана к хирургу: предложена Нурия, после принятия — карточка у неё
  await page.goto(`${ST}#/requests`);
  await page.click('[data-k^=rq-ok-]');
  await page.waitForSelector('#rq-doc');
  if (!/Нурия/.test(await page.$eval('#rq-doc', (el) => el.options[el.selectedIndex].text))) throw new Error('по заявке к хирургу предложен не хирург');
  await page.click('[data-k=rq-accept]');
  await page.waitForURL(/#\/p\//);
  // направление Мээрим к коллеге: в переписке видно второе лечение
  await page.goto(`${ST}#/inbox/demo-p-4`);
  await page.click('[data-k=c-refer]');
  await page.waitForSelector('#rf-doc');
  await page.click('[data-k=rf-ok]');
  await page.waitForSelector('.conv-h .care');
  // ответ пациента из WhatsApp: в переписке с пометкой, опасный текст — только текстом
  await page.goto(`${ST}#/clinic`);
  await page.click('[data-k=wa-try]');
  await page.selectOption('#wt-from', '+996700000004');
  await page.fill('#wt-text', `Из WhatsApp ${XSS}`);
  await page.click('[data-k=wt-send]');
  await page.goto(`${ST}#/inbox/demo-p-4`);
  await page.waitForSelector('.msg-via');
  await noInjection(page);
  // Нурлан входит по своему номеру — лечение у Нурии уже в кабинете
  const pt = await ctx.newPage();
  await pt.goto(`${PT}#/login`);
  await pt.fill('#l-phone', '0700 000 009'); await pt.click('#l-submit');
  await pt.waitForSelector('.sms-t b');
  await pt.fill('#l-otp', (await pt.textContent('.sms-t b')).trim()); await pt.click('#l-otp-submit');
  await pt.waitForSelector('.route');
  if (!/Нурия/.test(await pt.textContent('#app'))) throw new Error('принятая заявка не видна в кабинете');
});

await check('платформа: кто что видит — администратор без переписки, врач без чужих пациентов', async (page, ctx) => {
  await ctx.addInitScript(() => localStorage.setItem('tish:lang', 'ru'));
  await staffLogin(page, '0700 000 013'); // Гульнара: только администратор
  await page.goto(`${ST}#/inbox/demo-p-1`);
  await page.waitForFunction(() => !location.hash.startsWith('#/inbox'));
  await page.goto(`${ST}#/p/demo-p-1`);
  await page.waitForSelector('.privacy-card');
  const text = await page.textContent('#app');
  if (/Болит третий день|Посмотрел снимок/.test(text)) throw new Error('администратор видит переписку');
  if (await page.locator('.tchart, .marks').count()) throw new Error('администратор видит отметки пациента');
  // номер коллеги администратор не меняет: по нему входят
  await page.goto(`${ST}#/team`);
  await page.click('[data-k=se-demo-dr-2]');
  if ((await page.locator('#sf-phone').getAttribute('readonly')) === null) throw new Error('номер коллеги можно изменить');
  await page.keyboard.press('Escape');
  await page.click('.side-out');
  await staffLogin(page, '0700 000 012'); // Нурия: врач, не администратор
  await page.goto(`${ST}#/p/demo-p-1`);
  await page.waitForSelector('h1');
  if (!/Пациент не найден/.test(await page.textContent('h1'))) throw new Error('врач открыл чужого пациента');
  await page.goto(`${ST}#/team`);
  await page.waitForSelector('.team-l');
  if ((await page.textContent('.team-l')).includes('+996 700 000 011')) throw new Error('врач видит телефон коллеги целиком');
  if (await page.locator('[data-k^=st-edit], .m-acts').count()) throw new Error('у врача есть кнопки управления командой');
});

await check('платформа: чужое не достаётся следующему (черновики, выход, новый код, подменённая база)', async (page, ctx) => {
  await ctx.addInitScript(() => localStorage.setItem('tish:lang', 'ru'));
  // пациент набрал текст и вышел — следующий в этой вкладке его не видит
  await patientLogin(page, 'JV-7K3M-Q9XA', '0700 000 001');
  await page.goto(`${PT}#/chat`);
  await page.click('[data-k=marks-open]');
  await tooth(page, 21, '.marks-ed').click();
  await page.fill('#c-text', 'Секрет Бакыта');
  await page.goto(`${PT}#/profile`);
  await page.click('[data-k=logout]');
  await page.waitForSelector('#l-phone');
  await patientLogin(page, 'JV-R2XK-7PWD', '0700 000 004');
  await page.goto(`${PT}#/chat`);
  await page.waitForSelector('#c-text');
  if (await page.locator('.medit').count()) throw new Error('недоделанная отметка прежнего пациента видна следующему');
  if (await page.locator('#c-text').inputValue()) throw new Error('черновик прежнего пациента виден следующему');
  // клиника выдаёт новый код — это лечение уходит из открытого кабинета само
  const pt = await ctx.newPage();
  await patientLogin(pt, 'JV-7K3M-Q9XA', '0700 000 001');
  const st = await ctx.newPage();
  await staffLogin(st, '0700 000 011');
  await st.goto(`${ST}#/p/demo-p-1`);
  await st.click('[data-k=p-card]');
  await st.locator('.dlg button', { hasText: 'Выдать новый код' }).click();
  await st.locator('.dlg .btn-danger').click();
  await pt.waitForFunction(() => {
    const raw = sessionStorage.getItem('jv:patient:session') || localStorage.getItem('jv:patient:session');
    return raw && JSON.parse(raw).pid !== 'demo-p-1' && !document.querySelector('[data-k=tx-demo-p-1]');
  }, null, { timeout: 5000 });
  if (!/новый код/.test(await pt.textContent('.toasts'))) throw new Error('нет объяснения, куда делось лечение');
  // сеанс сотрудника без действий 30 минут — выход с объяснением
  await st.evaluate(() => { const k = 'jv:staff:session'; const s = JSON.parse(localStorage.getItem(k)); s.seen -= 31 * 60_000; s.at -= 31 * 60_000; localStorage.setItem(k, JSON.stringify(s)); });
  await st.reload();
  await st.waitForSelector('#a-phone');
  if (!/30 минут/.test(await st.textContent('.auth-card'))) throw new Error('нет объяснения, почему вышли');
  // подменённая база: опасные строки в каждом поле — ни внедрения, ни падения
  await st.evaluate(() => {
    const db = JSON.parse(localStorage.getItem('jv:proto:v3'));
    const X = '"><img src=x onerror="document.title=\'XSS\'"><svg onload=alert(1)>';
    db.clinics[0].name = X; db.staff[0].name = X; db.patients[0].name = X; db.staff[0].templates = [X];
    db.msgs.push({ id: 'zz1', patientId: 'demo-p-1', from: 'doctor', authorId: db.staff[0].id, at: Date.now(), kind: 'text', text: X, junk: 'x'.repeat(5000) });
    db.__proto__ = { polluted: 1 };
    localStorage.setItem('jv:proto:v3', JSON.stringify(db));
  });
  await staffLogin(st, '0700 000 011');
  for (const hh of ['#/', '#/patients', '#/inbox/demo-p-1', '#/p/demo-p-1', '#/team', '#/me']) {
    await st.goto(`${ST}${hh}`);
    await st.waitForSelector('#app h1, #app h2');
    await noInjection(st);
  }
});

await check('платформа: регистрация клиники — анкета, SMS, проверка; опасное название безвредно', async (page, ctx) => {
  await ctx.addInitScript(() => localStorage.setItem('tish:lang', 'ru'));
  await page.goto(`${ST}#/register`);
  await page.fill('#r-name', `Клиника ${XSS}`);
  await page.selectOption('#r-city', { index: 1 });
  await page.fill('#r-phone', '0555 00 00 01');
  await page.fill('#r-lic', 'L-77');
  await page.click('.auth-card form button[type=submit]');
  await page.fill('#r-me', 'Новый Врач');
  await page.fill('#r-mphone', '0555 000 002');
  await page.click('.auth-card form button[type=submit]');
  await page.waitForSelector('.sms-t b');
  await page.fill('#r-code', (await page.textContent('.sms-t b')).trim());
  await page.click('.auth-card form button[type=submit]');
  await page.waitForSelector('.status-card.review');
  if (await page.locator('[data-k=top-new]').count()) throw new Error('до проверки можно заносить пациентов');
  await page.locator('.status-card button').click();
  await page.waitForSelector('[data-k=top-new]');
  await noInjection(page);
});

await check('кабинет: семья — дочь в один нажим, черновик папы ей не достаётся, чужую карточку не добавить', async (page, ctx) => {
  const errs = [];
  watch(errs)(page);
  await ctx.addInitScript(() => localStorage.setItem('tish:lang', 'ru'));
  await patientLogin(page, 'JV-7K3M-Q9XA', '0700 000 001');
  // у Бакыта два врача: переключатель лечений и маршрут
  if ((await page.locator('.tx-b').count()) !== 2) throw new Error('нет переключателя двух лечений');
  await page.goto(`${PT}#/chat`);
  await page.fill('#c-text', 'Черновик Бакыта');
  await page.click('[data-k=who]');
  await page.click('[data-k=fam-demo-p-6]');
  await page.waitForFunction(() => /Алия/.test(document.querySelector('h1')?.textContent ?? ''));
  await page.goto(`${PT}#/chat`);
  await page.waitForSelector('#c-text');
  if (await page.locator('#c-text').inputValue()) throw new Error('черновик папы виден в кабинете дочери');
  if (!(await page.locator('.card-after').count())) throw new Error('нет рекомендаций после приёма');
  await page.goto(`${PT}#/docs`);
  await page.locator('[data-k^=doc-a-]').first().click();
  await page.waitForSelector('.doc-dlg [data-k^=pr-]');
  await page.keyboard.press('Escape');
  // карточка Мээрим (другой телефон) в кабинет не добавляется
  await page.goto(`${PT}#/profile`);
  await page.click('[data-k=fam-add2]');
  await page.click('[data-k=way-code]');
  await page.fill('#a-code', 'JV-R2XK-7PWD');
  await page.click('#a-submit');
  await page.waitForSelector('#a-err:not([hidden])');
  await page.goto(`${PT}#/profile`);
  await page.waitForSelector('.fam-r');
  if ((await page.locator('.fam-r').count()) !== 3) throw new Error('в кабинете не три карточки (два лечения Бакыта и дочь)');
  // назад к папе — его черновика больше нет, это нормально: переход стирает черновики
  await page.click('[data-k^=fam-go-demo-p-1]');
  await page.waitForFunction(() => /Моё лечение/.test(document.querySelector('h1')?.textContent ?? ''));
  // найти клинику и написать: заявка видна в кабинете
  await page.goto(`${PT}#/add/find`);
  await page.click('[data-k=cl-demo-clinic-3]');
  await page.fill('#r-text', `Ребёнку больно жевать ${XSS}`);
  await page.click('#r-submit');
  await page.waitForSelector('.req-l');
  if (!(await page.locator('.req', { hasText: 'Тишик' }).count())) throw new Error('заявка не видна');
  await noInjection(page);
  if (errs.length) throw new Error(errs.join(' | '));
});

await check('платформа на трёх языках: в английском нет ни слова по-русски, черновик переживает смену языка', async (page, ctx) => {
  await ctx.addInitScript(() => { if (!sessionStorage.getItem('lang-set')) { localStorage.setItem('tish:lang', 'en'); sessionStorage.setItem('lang-set', '1'); } });
  const CYR = /[А-Яа-яЁёӨөҮүҢң]/;
  const leftovers = (where) => page.evaluate(([re, where]) => {
    const r = new RegExp(re);
    const bad = [];
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n; (n = walk.nextNode());) if (r.test(n.nodeValue) && !n.parentElement.closest('.lang-switch, noscript')) bad.push(n.nodeValue.trim());
    for (const el of document.querySelectorAll('[aria-label], [placeholder], [title]')) for (const a of ['aria-label', 'placeholder', 'title']) {
      const v = el.getAttribute(a); if (v && r.test(v) && !el.closest('.lang-switch')) bad.push(`${a}=${v}`);
    }
    if (r.test(document.title)) bad.push('title=' + document.title);
    return bad.length ? `${where}: ${[...new Set(bad)].slice(0, 5).join(' | ')}` : '';
  }, [CYR.source, where]);
  const fails = [];
  const look = async (url, sel) => { await page.goto(url); await page.waitForSelector(sel); await page.waitForTimeout(150); const b = await leftovers(url.replace(BASE, '')); if (b) fails.push(b); };
  await look(`${BASE}/patients.html`, '.ps-clinic');
  await look(`${PT}#/login`, '#l-phone');
  await look(`${ST}#/login`, '#a-phone');
  await look(`${ST}#/register`, '#r-name');
  await patientLogin(page, 'JV-7K3M-Q9XA', '0700 000 001');
  for (const r of ['#/', '#/chat', '#/visits', '#/docs', '#/profile', '#/add', '#/add/find', '#/add/code', '#/add/c/demo-clinic-4']) await look(`${PT}${r}`, 'h1');
  await staffLogin(page, '0700 000 011');
  for (const r of ['#/', '#/patients', '#/inbox/demo-p-1', '#/p/demo-p-1', '#/requests', '#/visits', '#/team', '#/clinic', '#/me']) await look(`${ST}${r}`, '#app h1, #app h2');
  if (fails.length) throw new Error('по-русски осталось — ' + fails.join(' ;; '));
  if (await page.evaluate(() => document.documentElement.lang) !== 'en') throw new Error('lang у страницы не en');
  // смена языка на ходу: черновик остаётся, подписи — на кыргызском
  await page.goto(`${PT}#/chat`);
  await page.fill('#c-text', 'draft 123');
  await page.click('.pt-top .lang-switch button[lang="ky"]');
  await page.waitForFunction(() => document.documentElement.lang === 'ky');
  if (await page.locator('#c-text').inputValue() !== 'draft 123') throw new Error('черновик потерялся при смене языка');
  if (!/Jawview/.test(await page.title())) throw new Error('заголовок вкладки пропал');
});

await check('платформа: входы с сайта, сайт для пациентов, манифест приложения клиники', async (page) => {
  await page.goto(`${BASE}/`);
  if (await page.locator('.hd-login').first().getAttribute('href') !== './account.html') throw new Error('на лендинге нет входа в кабинет');
  if (await page.locator('.hd-clinic').getAttribute('href') !== './app/') throw new Error('на лендинге нет входа для клиники');
  // сайт для пациентов: найти клинику по городу и по названию, войти
  await page.goto(`${BASE}/patients.html`);
  await page.waitForSelector('.ps-clinic');
  const all = await page.locator('.ps-clinic').count();
  if (all < 3) throw new Error('клиник на сайте меньше трёх: ' + all);
  if (await page.locator('a.ps-call[href^="tel:+996"]').count() !== all) throw new Error('не у всех клиник есть телефон');
  await page.locator('#cities .chipb', { hasText: /Ош|Osh/ }).click();
  if (await page.locator('.ps-clinic').count() !== 1) throw new Error('фильтр по городу не сработал');
  await page.locator('#cities .chipb').first().click();
  await page.fill('#q', 'тишик');
  if (await page.locator('.ps-clinic').count() !== 1) throw new Error('поиск по названию не сработал');
  await page.fill('#q', 'нет такой клиники');
  if (await page.locator('.ps-clinic').count() !== 0 || !(await page.locator('#count').textContent()).trim()) throw new Error('пустой поиск без подсказки');
  if (await page.locator('.ps-login').getAttribute('href') !== './account.html') throw new Error('вход с сайта для пациентов ведёт не туда');
  await page.goto(`${BASE}/clinics.html`);
  if (await page.locator('.hd-login').getAttribute('href') !== './app/') throw new Error('на странице клиник нет входа в приложение');
  await page.click('#link a.btn');
  await page.waitForSelector('#demo .door');
  if ((await page.locator('.door a.btn').evaluateAll((a) => a.map((x) => x.getAttribute('href')))).join() !== './account.html,./app/') throw new Error('двери прототипа ведут не туда');
  await page.goto(ST);
  const href = await page.locator('link[rel=manifest]').getAttribute('href');
  const m = await (await page.request.get(new URL(href, page.url()).href)).json();
  if (new URL(m.start_url, new URL(href, page.url())).pathname !== '/app/') throw new Error('приложение клиники открывается не там: ' + m.start_url);
  await page.goto(PT);
  if (await page.locator('link[rel=manifest]').count()) throw new Error('кабинет пациента предлагает поставить просмотрщик');
  // сброс демо: всё возвращается к началу, входы закрыты
  await page.goto(`${BASE}/patients.html#demo`);
  await page.evaluate(() => localStorage.setItem('jv:staff:session', '{"sid":"x","at":1,"seen":1}'));
  await page.click('#reset');
  await page.locator('.dlg .btn-danger').click();
  if (await page.evaluate(() => localStorage.getItem('jv:staff:session') || localStorage.getItem('jv:proto:v3'))) throw new Error('сброс демо оставил данные');
});

await check('платформа на телефоне (390 px): ни одной прокрутки вбок', async (page, ctx) => {
  await ctx.addInitScript(() => localStorage.setItem('tish:lang', 'ru'));
  await page.setViewportSize({ width: 390, height: 844 });
  const fails = [];
  const look = async (url, sel) => { await page.goto(url); await page.waitForSelector(sel); await page.waitForTimeout(200); try { await noOverflow(page); } catch (e) { fails.push(`${url.replace(BASE, '')}: ${e.message}`); } };
  await look(`${BASE}/patients.html`, '.ps-clinic');
  await look(`${PT}#/login`, '#l-phone');
  await look(`${ST}#/login`, '#a-phone');
  await look(`${ST}#/register`, '#r-name');
  await patientLogin(page, 'JV-7K3M-Q9XA', '0700 000 001');
  for (const r of ['#/', '#/chat', '#/visits', '#/docs', '#/profile', '#/add', '#/add/find', '#/add/c/demo-clinic', '#/add/c/demo-clinic-4']) await look(`${PT}${r}`, 'h1');
  await staffLogin(page, '0700 000 011');
  for (const r of ['#/', '#/patients', '#/inbox', '#/inbox/demo-p-4', '#/p/demo-p-1', '#/requests', '#/visits', '#/team', '#/clinic', '#/me', '#/more']) await look(`${ST}${r}`, '#app h1:visible, #app h2:visible');
  if (fails.length) throw new Error(fails.join(' ;; '));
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
