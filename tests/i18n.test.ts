// Переводы: у каждой строки есть все три языка, одинаковые подстановки {x},
// и каждый ключ, который использует код или разметка, есть в словаре.
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { STRINGS } from '../src/shared/strings';
import { registerPlatformStrings } from '../src/platform/strings';
import { registerPatientStrings } from '../src/patient/strings';
import { registerStaffStrings } from '../src/staff/strings';

// словари платформы (pl.*), кабинета пациента (pt.*) и приложения клиники (st.*)
// подключаются к общему при загрузке своих страниц
registerPlatformStrings();
registerPatientStrings();
registerStaffStrings();

const ROOT = join(__dirname, '..');

function walk(dir: string, out: string[] = []): string[] {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|html)$/.test(f) && !f.endsWith('.d.ts')) out.push(p);
  }
  return out;
}

const sources = [...walk(join(ROOT, 'src')), ...['index.html', 'viewer.html', 'clinics.html', 'platform.html', 'account.html', 'app/index.html'].map((f) => join(ROOT, f))]
  .filter((p) => !p.endsWith('strings.ts'))
  .map((p) => ({ p, s: readFileSync(p, 'utf8') }));

// Намеренные исключения: в английском у зубов нет народных названий («единичка», «восьмёрка»)
const NO_EN = (k: string) => k.startsWith('tn.nick.') || k === 's.subNick';

const vars = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');

describe('словарь', () => {
  const keys = Object.keys(STRINGS);
  it('не пустой', () => expect(keys.length).toBeGreaterThan(300));

  it('все три языка заполнены', () => {
    const empty = keys.filter((k) => (['ky', 'ru', 'en'] as const).some((l) => !STRINGS[k][l]?.trim() && !(l === 'en' && NO_EN(k))));
    expect(empty).toEqual([]);
  });

  it('подстановки {x} одинаковые во всех языках', () => {
    // кыргызский текст может опускать подстановку (как err.compressed.text), но не придумывать новую
    const bad = keys.filter((k) => {
      const { ky, ru, en } = STRINGS[k];
      const r = vars(ru);
      if (vars(en) !== r && !NO_EN(k)) return true;
      return vars(ky).split(',').some((v) => v && !r.split(',').includes(v));
    });
    expect(bad).toEqual([]);
  });

  it('HTML-строки сбалансированы по тегам', () => {
    const bad: string[] = [];
    for (const k of keys) for (const l of ['ky', 'ru', 'en'] as const) {
      const s = STRINGS[k][l];
      const open = (s.match(/<(b|i|em|strong|a|span|br)\b[^>]*>/g) ?? []).filter((t) => !t.startsWith('<br')).length;
      const close = (s.match(/<\/(b|i|em|strong|a|span)>/g) ?? []).length;
      if (open !== close) bad.push(`${k}.${l}`);
    }
    expect(bad).toEqual([]);
  });
});

describe('ключи из кода и разметки есть в словаре', () => {
  const used = new Map<string, string>();
  for (const { p, s } of sources) {
    const rel = p.slice(ROOT.length + 1);
    for (const m of s.matchAll(/\bt\(\s*'([\w.\-]+)'/g)) used.set(m[1], rel);
    for (const m of s.matchAll(/data-i18n(?:-html|-title|-ph|-doc-title)?="([\w.\-]+)"/g)) used.set(m[1], rel);
  }
  it('находит использования', () => expect(used.size).toBeGreaterThan(200));
  it('нет потерянных ключей', () => {
    const missing = [...used].filter(([k]) => !(k in STRINGS)).map(([k, f]) => `${k} (${f})`);
    expect(missing).toEqual([]);
  });
  it('у каждой ошибки загрузки есть заголовок и текст', () => {
    const loader = readFileSync(join(ROOT, 'src/viewer/loader.ts'), 'utf8');
    const codes = /public code: ([^,]+),/.exec(loader)![1].match(/'([\w-]+)'/g)!.map((c) => c.slice(1, -1));
    const missing = codes.flatMap((c) => [`err.${c}.title`, `err.${c}.text`]).filter((k) => !(k in STRINGS));
    expect(missing).toEqual([]);
  });
});
