// Долгие вычисления (разбор снимка, подготовка 3D) делятся на куски, чтобы страница оставалась
// отзывчивой: между кусками браузер успевает отрисовать кадр и обработать нажатия.

type Sched = { yield?: () => Promise<void> };

/**
 * Уступить главный поток. scheduler.yield (Chrome, Edge) продолжает сразу после ожидающих событий;
 * иначе — MessageChannel: в отличие от setTimeout, в фоновой вкладке его не замедляют до раза
 * в секунду (иначе загрузка снимка в фоне растянулась бы на минуты).
 */
export function yieldToMain(): Promise<void> {
  const s = (globalThis as { scheduler?: Sched }).scheduler;
  if (s?.yield) return s.yield();
  return new Promise((r) => {
    const ch = new MessageChannel();
    ch.port1.onmessage = () => { ch.port1.close(); r(); };
    ch.port2.postMessage(0);
  });
}

/**
 * Бюджет времени: due() — пора уступить (прошло больше ms с прошлого раза). Проверка дешёвая,
 * её можно звать в каждой строке цикла; уступаем не чаще, чем раз в ms.
 */
export function timeSlicer(ms = 40) {
  let last = performance.now();
  return {
    due: () => performance.now() - last > ms,
    async yield() { await yieldToMain(); last = performance.now(); },
  };
}
