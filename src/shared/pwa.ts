// Установка Тиша как приложения: кнопка «Установить» и кэш файлов программы.
// Кнопки — элементы с [data-install]; блок вокруг кнопки — [data-install-wrap];
// подсказка для iPhone/iPad (там нет системного окна установки) — [data-install-ios].

interface InstallPrompt extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let deferred: InstallPrompt | null = null;

const standalone = () =>
  matchMedia('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone === true;
const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

function showInstall(on: boolean) {
  document.querySelectorAll<HTMLElement>('[data-install-wrap]').forEach((el) => (el.hidden = !on));
  if (!on) document.querySelectorAll<HTMLElement>('[data-install-ios]').forEach((el) => (el.hidden = true));
}

export function initPwa() {
  if (__OFFLINE__ || location.protocol === 'file:') return;
  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    addEventListener('load', () => { navigator.serviceWorker.register('./sw.js').catch(() => { /* без кэша сайт тоже работает */ }); });
  }
  if (standalone()) return; // уже открыт как приложение
  addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e as InstallPrompt;
    showInstall(true);
  });
  addEventListener('appinstalled', () => { deferred = null; showInstall(false); });
  if (isIOS()) showInstall(true);
  document.querySelectorAll<HTMLElement>('[data-install]').forEach((b) => b.addEventListener('click', async () => {
    if (deferred) {
      const d = deferred;
      deferred = null;
      await d.prompt();
      await d.userChoice;
      // окно установки показывается один раз; браузер сам пришлёт новое предложение позже
      showInstall(false);
      return;
    }
    document.querySelectorAll<HTMLElement>('[data-install-ios]').forEach((el) => (el.hidden = false));
  }));
}
