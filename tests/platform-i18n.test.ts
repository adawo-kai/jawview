// Кабинет пациента и приложение клиники на трёх языках: каждый ключ, который код собирает по
// частям, есть в словаре; демо-тексты в словаре совпадают с базой (иначе перевод при показе не
// сработает); английский без кириллицы; то, что ввели люди, не подменяется.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { STRINGS } from '../src/shared/strings';
import { CITY_COUNT, PL_ENTRIES, SEED_KEYS, cities, registerPlatformStrings, seedRu, seedText } from '../src/platform/strings';
import { PT_ENTRIES, registerPatientStrings } from '../src/patient/strings';
import { ST_ENTRIES, registerStaffStrings } from '../src/staff/strings';
import {
  DIAGNOSES, MARK_STATUSES, PATIENT_NOTIFY, REMINDERS, STAFF_NOTIFY, STAGES, SYMPTOMS, URGENCIES, VISIT_STATUSES, seed,
} from '../src/platform/store';

registerPlatformStrings();
registerPatientStrings();
registerStaffStrings();
const LANGS = ['ky', 'ru', 'en'] as const;
const CYR = /[А-Яа-яЁёӨөҮүҢң]/;

describe('платформа: словарь', () => {
  it('ключи, которые код собирает по частям, есть во всех трёх языках', () => {
    const store = readFileSync(join(__dirname, '../src/platform/store.ts'), 'utf8');
    const errCodes = /export type ErrCode =([^;]+);/.exec(store)![1].match(/'(\w+)'/g)!.map((c) => c.slice(1, -1));
    expect(errCodes.length).toBeGreaterThan(10);
    const keys = [
      ...errCodes.map((c) => `pl.err.${c}`), 'pl.err.other',
      ...['both', 'doctor', 'admin'].map((r) => `pl.role.${r}`),
      ...DIAGNOSES.map((d) => `pl.dx.${d}`), ...URGENCIES.map((u) => `pl.urg.${u}`),
      ...STAGES.map((s) => `pl.stage.${s}`), ...VISIT_STATUSES.map((s) => `pl.vs.${s}`),
      ...['seed.p1', 'seed.p2', 'seed.p4', 'seed.dr1', 'seed.dr2', 'seed.adm'].map((k) => `pl.${k}`),
      ...['login', 'home', 'visits', 'docs', 'profile'].map((r) => `pt.title.${r}`),
      ...REMINDERS.flatMap((r) => [`pt.remind.${r}`, `pt.remind.${r}H`]), 'pt.now.remind.day', 'pt.now.remind.hours',
      ...PATIENT_NOTIFY.filter((n) => n !== 'none').map((n) => `pt.now.wait.${n}`),
      ...['urgent', 'cost', 'move'].map((q) => `pt.q.${q}`),
      ...PATIENT_NOTIFY.flatMap((n) => [`pt.notify.${n}`, `pt.notify.${n}H`]),
      ...STAFF_NOTIFY.flatMap((n) => [`st.notify.${n}`, `st.notify.${n}H`]),
      ...['idle', 'max', 'off', 'bye', 'other'].map((o) => `st.out.${o}`),
      ...['text', 'dx', 'visit', 'after'].map((m) => `st.conv.m.${m}`),
      ...MARK_STATUSES.map((s) => `ts.${s}`), ...SYMPTOMS.map((s) => `sym.${s}`),
      ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => `fdiN.${n}`), ...[1, 2, 3, 4].map((q) => `tn.where.${q}`),
    ];
    const missing = keys.filter((k) => !STRINGS[k] || LANGS.some((l) => !STRINGS[k][l]?.trim()));
    expect(missing).toEqual([]);
  });

  it('английский — без кириллицы во всех трёх словарях', () => {
    const bad = [...Object.entries(PL_ENTRIES), ...Object.entries(PT_ENTRIES), ...Object.entries(ST_ENTRIES)]
      .filter(([, v]) => CYR.test(v.en)).map(([k]) => k);
    expect(bad).toEqual([]);
  });

  it('у кабинета и приложения свои ключи, не перекрывающие общий словарь', () => {
    for (const d of [PT_ENTRIES, ST_ENTRIES]) for (const k of Object.keys(d)) expect(k).not.toMatch(/^(pl|pt|st)\./);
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

  it('словари платформы не теряют ключи общего словаря', () => {
    const before = Object.keys(STRINGS).filter((k) => !/^(pl|pt|st)\./.test(k)).length;
    registerPlatformStrings(); registerPatientStrings(); registerStaffStrings();
    expect(Object.keys(STRINGS).filter((k) => !/^(pl|pt|st)\./.test(k)).length).toBe(before);
  });
});
