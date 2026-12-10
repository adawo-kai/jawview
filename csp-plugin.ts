import type { Plugin } from 'vite';

// CSP добавляется только в сборку: в dev он мешал бы HMR-вебсокету Vite.
// connect-src 'none' — страница физически не может ничего отправить в сеть.
export const CSP =
  "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data: blob:; font-src 'self' data:; connect-src 'none'; object-src 'none'; " +
  "base-uri 'none'; form-action 'none'";

export function cspPlugin(): Plugin {
  return {
    name: 'tish-csp',
    apply: 'build',
    transformIndexHtml(html) {
      return html.replace(
        '<meta charset="utf-8" />',
        `<meta charset="utf-8" />\n  <meta http-equiv="Content-Security-Policy" content="${CSP}" />`,
      );
    },
  };
}
