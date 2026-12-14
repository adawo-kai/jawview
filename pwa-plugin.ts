import type { Plugin } from 'vite';

// Установка Тиша как приложения (PWA): ссылки на манифест в страницах и service worker,
// который кладёт файлы программы в кэш браузера. Снимки пациента в кэш не попадают:
// они читаются с диска и вообще не проходят через сеть.
// Только для сайта: офлайн-файл открывается с диска, там service worker не работает.
// Два приложения: просмотрщик снимков (сайт, manifest.webmanifest) и приложение для клиник
// (app/, свой манифест со своей областью /app/). Кабинет пациента и сайт для пациентов
// ставятся в кэш, но своего значка не дают: установка с них поставила бы просмотрщик.

const PAGES = ['index.html', 'viewer.html', 'clinics.html', 'account.html', 'patients.html', 'app/'];
const PUBLIC_FILES = ['manifest.webmanifest', 'app/manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png'];

const head = (manifest: string, title: string) => `
  <link rel="manifest" href="${manifest}" />
  <link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" />
  <meta name="apple-mobile-web-app-title" content="${title}" />`;
/** Какой манифест у страницы: путь страницы в сборке → вставка в <head> (или ничего) */
export function headFor(path: string): string {
  const p = path.replace(/^\//, '');
  if (p === 'app/index.html') return head('/app/manifest.webmanifest', 'Jawview Клиника');
  if (p === 'index.html' || p === 'viewer.html' || p === 'clinics.html') return head('./manifest.webmanifest', 'Jawview');
  return '';
}

function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}

const SW = (version: string, files: string[]) => `// Jawview: кэш файлов программы, чтобы она открывалась без интернета.
// Снимки пациента сюда не попадают — они не загружаются по сети.
const CACHE = 'tish-${version}';
const PRECACHE = ${JSON.stringify(files)};

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('tish-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

const put = (req, res) => {
  if (res.ok && res.type === 'basic') { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
  return res;
};

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // сервер (WhatsApp и т.п.) — всегда из сети, никогда из кэша
  if (url.pathname.startsWith('/api/')) return;
  if (req.mode === 'navigate') {
    // страницы: сначала сеть (свежая версия), без сети — из кэша
    e.respondWith(
      // в кэш — без строки запроса: ?demo=1, ?demo=2 … — одна и та же страница, не копим копии
      fetch(req).then((res) => put(url.origin + url.pathname, res)).catch(async () =>
        (await caches.match(req, { ignoreSearch: true })) ||
        (await caches.match(new URL(url.pathname.endsWith('/') ? 'index.html' : 'viewer.html', url).href)) ||
        Response.error()),
    );
    return;
  }
  // файлы программы и демо-снимки: из кэша, а если их там нет — из сети с сохранением
  // ignoreVary: заранее сохранённые файлы запрошены без заголовка Origin, а модульные скрипты
  // страница просит с ним — сервер с «Vary: Origin» иначе давал бы промах и без сети пустую страницу
  e.respondWith(caches.match(req, { ignoreVary: true }).then((hit) => hit || fetch(req).then((res) => put(req, res))));
});
`;

export function pwaPlugin(): Plugin {
  return {
    name: 'tish-pwa',
    apply: 'build',
    enforce: 'post', // HTML-страницы попадают в сборку позже обычных плагинов
    transformIndexHtml(html, ctx) {
      return html.replace('</title>', `</title>${headFor(ctx.path)}`);
    },
    generateBundle(_, bundle) {
      const files = Object.keys(bundle).filter((f) => !f.endsWith('.map')).sort();
      const sig = files.map((f) => {
        const o = bundle[f];
        return f + (o.type === 'asset' && typeof o.source === 'string' ? hash(o.source) : '');
      }).join('|');
      const list = ['./', ...[...new Set([...PAGES, ...files, ...PUBLIC_FILES])].map((f) => `./${f}`)];
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: SW(hash(sig), list) });
    },
  };
}
