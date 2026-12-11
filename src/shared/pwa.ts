// Установка Jawview как приложения: кнопка «Установить» и кэш файлов программы.
// Кнопки — элементы с [data-install]; блок вокруг кнопки — [data-install-wrap];
// подсказка для iPhone/iPad (там нет системного окна установки) — [data-install-ios].
// Страницы, которые рисуются из кода (приложение клиники), спрашивают installState()
// и подписываются на onInstallChange.

interface InstallPrompt extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let deferred: InstallPrompt | null = null;
const subs = new Set<() => void>();
const changed = () => subs.forEach((f) => f());

const standalone = () =>
  matchMedia('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone === true;
const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

function showInstall(on: boolean) {
  document.querySelectorAll<HTMLElement>('[data-install-wrap]').forEach((el) => (el.hidden = !on));
  if (!on) document.querySelectorAll<HTMLElement>('[data-install-ios]').forEach((el) => (el.hidden = true));
}

/**
 * ready — браузер готов показать окно установки; ios — установка через «Поделиться»;
 * done — уже открыто как приложение; no — этот браузер не устанавливает приложения.
 */
export type InstallState = 'ready' | 'ios' | 'done' | 'no';
export const installState = (): InstallState => (standalone() ? 'done' : deferred ? 'ready' : isIOS() ? 'ios' : 'no');
export const onInstallChange = (f: () => void) => { subs.add(f); return () => subs.delete(f); };

/** Показать системное окно установки. true — человек согласился */
export async function install(): Promise<boolean> {
  if (!deferred) return false;
  const d = deferred;
  deferred = null;
  await d.prompt();
  const { outcome } = await d.userChoice;
  // окно установки показывается один раз; браузер сам пришлёт новое предложение позже
  showInstall(false);
  changed();
  return outcome === 'accepted';
}

/** sw — путь к service worker от текущей страницы: приложение клиники живёт в /app/, а он — в корне */
export function initPwa(o: { sw?: string } = {}) {
  if (__OFFLINE__ || location.protocol === 'file:') return;
  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    const url = o.sw ?? './sw.js';
    addEventListener('load', () => { navigator.serviceWorker.register(url).catch(() => { /* без кэша сайт тоже работает */ }); });
  }
  if (standalone()) return; // уже открыт как приложение
  addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e as InstallPrompt;
    showInstall(true);
    changed();
  });
  addEventListener('appinstalled', () => { deferred = null; showInstall(false); changed(); });
  if (isIOS()) showInstall(true);
  document.querySelectorAll<HTMLElement>('[data-install]').forEach((b) => b.addEventListener('click', async () => {
    if (deferred) { await install(); return; }
    document.querySelectorAll<HTMLElement>('[data-install-ios]').forEach((el) => (el.hidden = false));
  }));
}
