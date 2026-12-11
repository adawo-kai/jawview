import { defineConfig, type Plugin } from 'vite';
import { cspPlugin } from './csp-plugin.ts';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';
import { viteSingleFile } from 'vite-plugin-singlefile';

const OUT = 'dist/download';

// Копия офлайн-файла в виде скрипта: страница «Для клиник» подключает его тегом <script>
// и вписывает название клиники. fetch не нужен — CSP с connect-src 'none' остаётся.
function offlineAsScript(): Plugin {
  return {
    name: 'tish-offline-as-script',
    apply: 'build',
    closeBundle() {
      const html = fs.readFileSync(path.join(OUT, 'jawview-offline.html'), 'utf8');
      fs.writeFileSync(path.join(OUT, 'jawview-offline.js'), `window.__tishOfflineHtml=${JSON.stringify(html).replace(/</g, '\\u003c')};\n`);
    },
  };
}

// Офлайн-версия: один HTML-файл, всё внутри (JS, CSS, шрифты)
export default defineConfig({
  plugins: [cspPlugin({ inlineScripts: true }), viteSingleFile({ removeViteModuleLoader: true, outputFileName: 'jawview-offline.html' }), offlineAsScript()],
  define: { __OFFLINE__: 'true' },
  publicDir: false, // демо-снимок (15 МБ) в офлайн-файл не кладём
  build: {
    outDir: OUT,
    emptyOutDir: true,
    assetsInlineLimit: 100_000_000,
    rollupOptions: { input: fileURLToPath(new URL('./viewer.html', import.meta.url)) },
  },
});
