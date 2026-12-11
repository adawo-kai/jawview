// Киргизские даты без Intl: в Chrome нет киргизского ICU, и он подставляет русские даты.
// Запасной формат сверяем с полным ICU, который есть в Node: должно совпадать слово в слово.
import { describe, expect, it } from 'vitest';
// dom.ts при загрузке спрашивает язык страницы — даём ему адрес без ?lang
Object.assign(globalThis, { location: { search: '' } });
const { kyAgo, kyDate } = await import('../src/platform/dom');

const OPTS: Intl.DateTimeFormatOptions[] = [
  { day: 'numeric', month: 'long' },
  { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' },
  { weekday: 'long', day: 'numeric', month: 'long' },
  { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' },
  { weekday: 'short', day: 'numeric', month: 'short' },
  { month: 'short' },
  { weekday: 'short' },
];
// каждый месяц и каждый день недели, утро и вечер, однозначные и двузначные числа
const DATES = Array.from({ length: 12 }, (_, m) => [new Date(2026, m, 3 + m, 9, 5), new Date(2026, m, 20 + (m % 7), 18, 45)]).flat();

describe('киргизские даты без Intl', () => {
  it('в Node полный ICU — есть с чем сверять', () => {
    expect(Intl.DateTimeFormat.supportedLocalesOf(['ky'])).toEqual(['ky']);
  });
  for (const o of OPTS) {
    it(`совпадают с ICU: ${JSON.stringify(o)}`, () => {
      const icu = new Intl.DateTimeFormat('ky-KG', o);
      for (const d of DATES) expect(kyDate(d, o)).toBe(icu.format(d));
    });
  }
  it('«N мин/ч/дн назад» совпадает с Intl.RelativeTimeFormat', () => {
    const rtf = new Intl.RelativeTimeFormat('ky-KG', { numeric: 'auto', style: 'short' });
    for (const n of [1, 2, 5, 59]) expect(kyAgo(n, 'minute')).toBe(rtf.format(-n, 'minute'));
    for (const n of [1, 3, 23]) expect(kyAgo(n, 'hour')).toBe(rtf.format(-n, 'hour'));
    for (const n of [1, 2, 3, 6]) expect(kyAgo(n, 'day')).toBe(rtf.format(-n, 'day'));
  });
});
