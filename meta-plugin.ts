import type { Plugin } from 'vite';

/**
 * Превью ссылки в мессенджерах и соцсетях (Open Graph). Картинка public/og.jpg.
 * Telegram, WhatsApp и Facebook ждут абсолютный адрес картинки: если при сборке задан
 * SITE_URL (например SITE_URL=https://jawview.example), адреса делаются абсолютными и
 * добавляются og:url и canonical. Без SITE_URL остаётся относительный путь.
 */
export function metaPlugin(): Plugin {
  const site = (process.env.SITE_URL ?? '').replace(/\/+$/, '');
  return {
    name: 'jawview-meta',
    apply: 'build',
    transformIndexHtml(html, ctx) {
      if (!site) return html;
      const page = ctx.path.replace(/^\//, '').replace(/(^|\/)index\.html$/, '$1');
      const url = `${site}/${page}`;
      return html
        .replace(/(<meta (?:property|name)="(?:og|twitter):image" content=")(?!https?:)\.?\/?([^"]+)"/g, `$1${site}/$2"`)
        .replace('</title>', `</title>\n  <meta property="og:url" content="${url}" />\n  <link rel="canonical" href="${url}" />`);
    },
  };
}
