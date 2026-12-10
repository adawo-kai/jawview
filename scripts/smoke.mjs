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
