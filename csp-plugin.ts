import type { Plugin } from 'vite';

// CSP добавляется только в сборку: в dev он мешал бы HMR-вебсокету Vite.
// connect-src 'none' — страница физически не может ничего отправить в сеть.
// Исключение — приложение клиники (app/): оно ходит только на свой сервер (/api/wa — WhatsApp), connect-src 'self'.
// Сайт подключает только свои файлы — встроенный скрипт там не выполнится, даже если его подбросить.
// Офлайн-файл — один HTML, весь код в нём встроен: ему 'unsafe-inline' нужен.
export const cspFor = (inlineScripts: boolean, connectSelf = false) =>
  `default-src 'self'; script-src 'self'${inlineScripts ? " 'unsafe-inline'" : ''}; style-src 'self' 'unsafe-inline'; ` +
  `img-src 'self' data: blob:; font-src 'self' data:; connect-src ${connectSelf ? "'self'" : "'none'"}; object-src 'none'; ` +
  "base-uri 'none'; form-action 'none'";
export const CSP = cspFor(true);

export function cspPlugin({ inlineScripts = false } = {}): Plugin {
  return {
    name: 'tish-csp',
    apply: 'build',
    transformIndexHtml(html, ctx) {
      return html.replace(
        '<meta charset="utf-8" />',
        `<meta charset="utf-8" />\n  <meta http-equiv="Content-Security-Policy" content="${cspFor(inlineScripts, /(^|\/)app\/index\.html$/.test(ctx.path))}" />`,
      );
    },
  };
}
