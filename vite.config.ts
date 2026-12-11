import { defineConfig } from 'vite';
import { cspPlugin } from './csp-plugin.ts';
import { pwaPlugin } from './pwa-plugin.ts';
import { metaPlugin } from './meta-plugin.ts';
import { fileURLToPath } from 'node:url';

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

// Сайт: лендинг + веб-версия просмотрщика
export default defineConfig({
  plugins: [cspPlugin(), pwaPlugin(), metaPlugin()],
  define: { __OFFLINE__: 'false' },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      input: { main: r('./index.html'), viewer: r('./viewer.html'), clinics: r('./clinics.html'), platform: r('./platform.html') },
    },
  },
});
