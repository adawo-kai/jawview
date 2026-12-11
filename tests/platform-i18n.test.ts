// Прототип платформы на трёх языках: каждый ключ, который код собирает по частям, есть в словаре;
// демо-тексты в словаре совпадают с базой (иначе перевод при показе не сработает); английский
// без кириллицы; то, что ввели люди, не подменяется.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { STRINGS } from '../src/shared/strings';
import { CITY_COUNT, PL_ENTRIES, SEED_KEYS, cities, registerPlatformStrings, seedRu, seedText } from '../src/platform/strings';
import { DIAGNOSES, MARK_STATUSES, SYMPTOMS, URGENCIES, seed } from '../src/platform/store';

registerPlatformStrings();
const LANGS = ['ky', 'ru', 'en'] as const;

describe('платформа: словарь', () => {
  it('ключи, которые код собирает по частям, есть во всех трёх языках', () => {
    const store = readFileSync(join(__dirname, '../src/platform/store.ts'), 'utf8');
    const errCodes = /class FormError[\s\S]*?code: ([^)]+)\)/.exec(store)![1].match(/'(\w+)'/g)!.map((c) => c.slice(1, -1));
    expect(errCodes.length).toBeGreaterThan(5);
    const keys = [
      ...errCodes.map((c) => `pl.err.${c}`), 'pl.err.other',
      ...['hub', 'join', 'clinic', 'card', 'doctor', 'login', 'patient'].map((v) => `pl.title.${v}`),
      ...['clinic', 'doctor', 'patient'].map((r) => `pl.role.${r}`),
      ...DIAGNOSES.map((d) => `pl.dx.${d}`), ...URGENCIES.map((u) => `pl.urg.${u}`),
      ...['invited', 'joined', 'waiting', 'answered', 'diagnosed'].map((s) => `pl.stage.${s}`),
      ...[1, 2, 3, 4, 5].flatMap((i) => [`pl.hub.s${i}`, `pl.hub.s${i}d`]),
      ...MARK_STATUSES.map((s) => `ts.${s}`), ...SYMPTOMS.map((s) => `sym.${s}`),
      ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => `fdiN.${n}`), ...[1, 2, 3, 4].map((q) => `tn.where.${q}`),
    ];
    const missing = keys.filter((k) => !STRINGS[k] || LANGS.some((l) => !STRINGS[k][l]?.trim()));
    expect(missing).toEqual([]);
  });

  it('английский — без кириллицы', () => {
    const bad = Object.entries(PL_ENTRIES).filter(([, v]) => /[А-Яа-яЁёӨөҮүҢң]/.test(v.en)).map(([k]) => k);
    expect(bad).toEqual([]);
  });

  it('города: одинаковое число во всех языках, хранится русское название', () => {
    for (const l of LANGS) expect(PL_ENTRIES.cities[l].split(',')).toHaveLength(CITY_COUNT);
    expect(cities('en')[0]).toEqual(['Бишкек', 'Bishkek']);
    expect(cities('ru').every(([v, label]) => v === label)).toBe(true);
  });

  it('каждый демо-текст словаря есть в демо-базе слово в слово', () => {
    const db = JSON.stringify(seed(0));
    const absent = SEED_KEYS.filter((k) => !db.includes(JSON.stringify(seedRu(k)).slice(1, -1)));
    expect(absent).toEqual([]);
  });

  it('демо-данные показываются на языке страницы, с любого языка', () => {
    expect(seedText('Бакыт Иванов', 'en')).toBe('Bakyt Ivanov');
    expect(seedText('Bakyt Ivanov', 'ru')).toBe('Бакыт Иванов');
    expect(seedText('Бишкек', 'ky')).toBe('Бишкек');
    expect(seedText('Джалал-Абад', 'ky')).toBe('Жалал-Абад');
  });

  it('введённое людьми не подменяется, даже похожее', () => {
    for (const s of ['Бакыт Иванов ', 'бакыт иванов', 'Бакыт', '<img src=x>', '', 'Бакыт Иванов​']) expect(seedText(s, 'en')).toBe(s);
  });

  it('прототип не теряет ключи общего словаря', () => {
    const before = Object.keys(STRINGS).filter((k) => !k.startsWith('pl.')).length;
    registerPlatformStrings();
    expect(Object.keys(STRINGS).filter((k) => !k.startsWith('pl.')).length).toBe(before);
  });
});
