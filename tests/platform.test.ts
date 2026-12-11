import { describe, expect, it } from 'vitest';
import {
  DB_KEY, DEMO_CLINIC, DEMO_DOCTORS, FormError, LOCK_MS, MAX_TRIES, SMS_MAX, SMS_WINDOW, Store, fmtPhone, maskPhone, newCode, normCode, normPhone,
  parseDb, parseSession, seed, type Backend,
} from '../src/platform/store';

const mem = () => { const m = new Map<string, string>(); const b: Backend = { get: (k) => m.get(k) ?? null, set: (k, v) => void m.set(k, v), del: (k) => void m.delete(k) }; return { m, b }; };
const clock = (t = 1_800_000_000_000) => { const c = { t, now: () => c.t }; return c; };

describe('платформа: телефоны и коды', () => {
  it.each([
    ['0700 12 34 56', '+996700123456'], ['+996 700 123 456', '+996700123456'], ['996700123456', '+996700123456'],
    ['700123456', '+996700123456'], ['(0555) 12-34-56', '+996555123456'],
  ])('телефон «%s» → %s', (s, want) => expect(normPhone(s)).toBe(want));
  it.each(['', '123', '+7 999 123 45 67', '0700 12 34 5', 'abc'])('не телефон Кыргызстана: «%s»', (s) => expect(normPhone(s)).toBeNull());
  it('в списках телефон скрыт наполовину', () => {
    expect(fmtPhone('+996700123456')).toBe('+996 700 123 456');
    expect(maskPhone('+996700123456')).toBe('+996 700 ••• 456');
  });
  it('код: формат, без похожих символов, без повторов', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 2000; i++) {
      const c = newCode(seen);
      expect(c).toMatch(/^JV-[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/);
      expect(seen.has(c)).toBe(false);
      seen.add(c);
    }
  });
  it('код вводят как угодно', () => {
    for (const s of ['JV-7K3M-Q9XA', 'jv 7k3m q9xa', '7K3MQ9XA', ' jv-7k3m-q9xa ']) expect(normCode(s)).toBe('7K3MQ9XA');
    for (const s of ['JV-7K3M-Q9X', 'JV-0K3M-Q9XA', 'JV-7K3M-Q9XA-1', '']) expect(normCode(s)).toBeNull();
  });
});

describe('платформа: путь клиники и пациента', () => {
  it('клиника регистрируется, проверяется и заносит пациента; пациент входит по коду и телефону', () => {
    const { b } = mem(), c = clock();
    const s = new Store(b, c.now);
    const cl = s.registerClinic({ name: '  Клиника  ', city: 'Ош', address: 'ул. 1', phone: '0555 00 00 01', license: 'Л-1', doctor: 'Д-р Тест', spec: 'терапевт' });
    expect(cl.status).toBe('review');
    expect(cl.name).toBe('Клиника');
    const dr = s.doctorsOf(cl.id)[0];
    // пока клиника не проверена — пациентов заносить нельзя
    expect(() => s.addPatient(cl.id, { name: 'П', phone: '0700000009', doctorId: dr.id, scanDate: '2026-12-01', studyUid: '1.2.3' })).toThrow(FormError);
    s.approveClinic(cl.id);
    const p = s.addPatient(cl.id, { name: 'Пациент', phone: '0700 000 009', doctorId: dr.id, scanDate: '2026-12-01', studyUid: '1.2.3' });
    expect(p.phone).toBe('+996700000009');
    expect(s.stage(p)).toBe('invited');

    expect(s.checkLogin(p.code.toLowerCase(), '+996 700 000 009')).toMatchObject({ ok: true });
    s.join(p.id);
    expect(s.stage(s.patient(p.id)!)).toBe('joined');

    s.send(p.id, 'patient', { kind: 'marks', marks: [{ fdi: 36, status: 'pain', sym: ['cold'], text: 'болит' }] });
    expect(s.stage(p)).toBe('waiting');
    expect(s.unread(p.id, 'doctor')).toBe(1);
    expect(s.unread(p.id, 'patient')).toBe(0);
    c.t += 1000;
    s.send(p.id, 'doctor', { kind: 'diagnosis', teeth: [36, 36, 99], dx: 'caries', plan: 'пломба', urgency: 'soon' });
    const dx = s.thread(p.id).at(-1)!;
    expect(dx.kind === 'diagnosis' && dx.teeth).toEqual([36]); // повтор и несуществующий зуб убраны
    expect(s.stage(p)).toBe('diagnosed');
    expect(s.unread(p.id, 'patient')).toBe(1);
    s.markRead(p.id, 'patient');
    expect(s.unread(p.id, 'patient')).toBe(0);
  });
  it('врач другой клиники пациенту не назначается', () => {
    const { b } = mem();
    const s = new Store(b);
    const cl = s.registerClinic({ name: 'К', city: '', address: '', phone: '0555000001', license: '', doctor: 'Д', spec: '' });
    s.approveClinic(cl.id);
    expect(() => s.addPatient(cl.id, { name: 'П', phone: '0700000009', doctorId: DEMO_DOCTORS[0], scanDate: '', studyUid: '' })).toThrow(FormError);
  });
  it('пустое и неверное в формах — понятная ошибка', () => {
    const s = new Store(mem().b);
    expect(() => s.registerClinic({ name: ' ', city: '', address: '', phone: '0555000001', license: '', doctor: 'Д', spec: '' })).toThrow(/required/);
    expect(() => s.registerClinic({ name: 'К', city: '', address: '', phone: '12', license: '', doctor: 'Д', spec: '' })).toThrow(/phone/);
    expect(() => s.send('demo-p-1', 'patient', { kind: 'text', text: '   ' })).toThrow(FormError);
    expect(() => s.send('нет-такого', 'patient', { kind: 'text', text: 'а' })).toThrow(FormError);
  });
  it('длинный текст обрезается, а не ломает базу', () => {
    const s = new Store(mem().b);
    const m = s.send('demo-p-1', 'patient', { kind: 'text', text: 'а'.repeat(10_000) });
    expect(m.kind === 'text' && m.text.length).toBe(2000);
  });
  it('визит подтверждает только пациент этого визита', () => {
    const s = new Store(mem().b);
    const v = s.send('demo-p-2', 'doctor', { kind: 'visit', when: '2026-12-20T09:00', status: 'proposed' });
    s.confirmVisit(v.id, 'demo-p-1');
    expect(s.thread('demo-p-2').find((m) => m.id === v.id)).toMatchObject({ status: 'proposed' });
    s.confirmVisit(v.id, 'demo-p-2');
    expect(s.thread('demo-p-2').find((m) => m.id === v.id)).toMatchObject({ status: 'confirmed' });
  });
});

describe('платформа: вход пациента защищён от подбора', () => {
  it('неверный код и неверный телефон — одинаковый ответ', () => {
    const s = new Store(mem().b);
    expect(s.checkLogin('JV-7K3M-Q9XA', '0700000099')).toEqual({ ok: false, reason: 'wrong' });
    expect(s.checkLogin('JV-2222-2222', '0700000001')).toEqual({ ok: false, reason: 'wrong' });
    expect(s.checkLogin('не код', '0700000001')).toEqual({ ok: false, reason: 'format' });
  });
  it(`после ${MAX_TRIES} ошибок код заблокирован даже с верным телефоном; потом снова можно`, () => {
    const c = clock();
    const s = new Store(mem().b, c.now);
    for (let i = 1; i < MAX_TRIES; i++) expect(s.checkLogin('JV-7K3M-Q9XA', '0700000099').ok).toBe(false);
    expect(s.checkLogin('JV-7K3M-Q9XA', '0700000099')).toMatchObject({ reason: 'locked' });
    expect(s.checkLogin('JV-7K3M-Q9XA', '0700000001')).toMatchObject({ reason: 'locked' });
    c.t += LOCK_MS + 1;
    expect(s.checkLogin('JV-7K3M-Q9XA', '0700000001')).toMatchObject({ ok: true });
    // удачный вход сбрасывает счёт
    expect(s.db.fails['7K3MQ9XA']).toBeUndefined();
  });
  it('блокировку не обойти, перезагрузив страницу', () => {
    const { b } = mem(), c = clock();
    const s = new Store(b, c.now);
    for (let i = 0; i < MAX_TRIES; i++) s.checkLogin('JV-7K3M-Q9XA', '0700000099');
    expect(new Store(b, c.now).checkLogin('JV-7K3M-Q9XA', '0700000001')).toMatchObject({ reason: 'locked' });
  });
});

describe('платформа: данные из хранилища — чужие', () => {
  it('мусор и чужой формат — начинаем с демо-данных', () => {
    for (const raw of [null, '', '{', '[]', '{"v":2}', 'null']) expect(parseDb(raw as string | null)).toBeNull();
    const { m, b } = mem();
    m.set(DB_KEY, '{not json');
    expect(new Store(b).clinic(DEMO_CLINIC)).toBeTruthy();
  });
  it('испорченные записи отбрасываются по одной', () => {
    const db = seed(Date.now()) as unknown as Record<string, unknown[]>;
    db.msgs.push(
      { id: 'x1', patientId: 'demo-p-1', from: 'doctor', at: 1, kind: 'html', text: '<img src=x onerror=alert(1)>' },
      { id: 'x2', patientId: 'demo-p-1', from: 'admin', at: 1, kind: 'text', text: 'а' },
      { id: 'x3', patientId: 'нет-такого', from: 'doctor', at: 1, kind: 'text', text: 'а' },
      { id: 'x4', patientId: 'demo-p-1', from: 'patient', at: 1, kind: 'marks', marks: [{ fdi: 99, status: 'pain', sym: [], text: '' }] },
      { id: 'x5', patientId: 'demo-p-1', from: 'patient', at: 1, kind: 'marks', marks: [{ fdi: 11, status: 'pain', sym: ['__proto__'], text: '' }] },
      { id: 'x6', patientId: 'demo-p-1', from: 'doctor', at: 1, kind: 'visit', when: 'javascript:alert(1)', status: 'proposed' },
      { id: 'ok', patientId: 'demo-p-1', from: 'doctor', at: 1, kind: 'text', text: '<b>просто текст</b>' },
    );
    db.patients.push({ id: 'bad', clinicId: DEMO_CLINIC, doctorId: 'нет', name: 'x', phone: '', code: 'JV-AAAA-AAAA', studyUid: '', scanDate: '', createdAt: 1 });
    db.patients.push({ id: '../x', clinicId: DEMO_CLINIC, doctorId: DEMO_DOCTORS[0], name: 'x', phone: '', code: 'JV-AAAA-AAAA', studyUid: '', scanDate: '', createdAt: 1 });
    const back = parseDb(JSON.stringify(db))!;
    expect(back.msgs.map((m) => m.id).filter((i) => i.startsWith('x') || i === 'ok')).toEqual(['ok']);
    expect(back.patients.map((p) => p.id)).toEqual(['demo-p-1', 'demo-p-2', 'demo-p-3']);
  });
  it('сессия: только известные роли и простые id', () => {
    expect(parseSession('{"role":"doctor","doctorId":"demo-dr-1"}')).toEqual({ role: 'doctor', doctorId: 'demo-dr-1' });
    expect(parseSession('{"role":"admin"}')).toBeNull();
    expect(parseSession('{"role":"patient","patientId":"<script>"}')).toEqual({ role: 'patient' });
    expect(parseSession('нет')).toBeNull();
  });
  it('демо-данные проходят собственную проверку целиком', () => {
    const db = seed(Date.now());
    const back = parseDb(JSON.stringify(db))!;
    expect(back.patients).toHaveLength(db.patients.length);
    expect(back.msgs).toHaveLength(db.msgs.length);
  });
});

describe('платформа: находки аудита', () => {
  it('номер снимка обязателен и не повторяется в клинике — иначе отметки одного пациента видны другому', () => {
    const s = new Store(mem().b);
    const add = (uid: string) => s.addPatient(DEMO_CLINIC, { name: 'П', phone: '0700000009', doctorId: DEMO_DOCTORS[0], scanDate: '', studyUid: uid });
    expect(() => add('')).toThrow(/study/);
    expect(() => add('<script>')).toThrow(/study/);
    expect(() => add('tish-sample-2')).toThrow(/study/); // уже у Бакыта
    expect(add('1.2.840.99.1').studyUid).toBe('1.2.840.99.1');
    expect(() => add('1.2.840.99.1')).toThrow(/study/);
  });
  it('из хранилища в базу возвращаются только известные поля', () => {
    const db = seed(Date.now()) as unknown as { msgs: Record<string, unknown>[]; patients: Record<string, unknown>[] };
    db.msgs[0].junk = 'x'.repeat(100_000);
    db.patients[0].isAdmin = true;
    const back = parseDb(JSON.stringify(db))!;
    expect(JSON.stringify(back)).not.toContain('junk');
    expect(JSON.stringify(back)).not.toContain('isAdmin');
  });
  it('хранилище переполнено: изменение откатывается, на экране нет того, чего нет в базе', () => {
    const { m, b } = mem();
    let full = false;
    const s = new Store({ ...b, set: (k, v) => { if (full) throw new DOMException('quota', 'QuotaExceededError'); m.set(k, v); } });
    const before = s.thread('demo-p-1').length;
    full = true;
    expect(() => s.send('demo-p-1', 'patient', { kind: 'text', text: 'не влезет' })).toThrow(/storage/);
    expect(s.thread('demo-p-1')).toHaveLength(before);
    expect(() => s.markRead('demo-p-1', 'doctor')).not.toThrow(); // служебное — молча
  });
  it('перебор разных кодов не раздувает таблицу ошибок, истёкшие блокировки убираются', () => {
    const c = clock();
    const s = new Store(mem().b, c.now);
    for (let i = 0; i < 500; i++) s.checkLogin(newCode(), '0700000099');
    expect(Object.keys(s.db.fails).length).toBeLessThanOrEqual(200);
    for (let i = 0; i < MAX_TRIES; i++) s.checkLogin('JV-7K3M-Q9XA', '0700000099');
    c.t += LOCK_MS + 1;
    s.checkLogin('JV-2222-2222', '0700000099');
    expect(s.db.fails['7K3MQ9XA']).toBeUndefined();
  });
  it(`SMS-код — не больше ${SMS_MAX} за 10 минут`, () => {
    const c = clock();
    const s = new Store(mem().b, c.now);
    for (let i = 0; i < SMS_MAX; i++) expect(s.requestSms('demo-p-1').ok).toBe(true);
    expect(s.requestSms('demo-p-1')).toMatchObject({ ok: false });
    expect(s.requestSms('demo-p-2').ok).toBe(true); // у другого пациента свой счёт
    c.t += SMS_WINDOW;
    expect(s.requestSms('demo-p-1').ok).toBe(true);
  });
  it('код, который сам начинается на JV, вводится и с префиксом, и без', () => {
    expect(normCode('JVAB2345')).toBe('JVAB2345');
    expect(normCode('JV-JVAB-2345')).toBe('JVAB2345');
  });
  it('клиник и врачей — не больше предела', () => {
    const s = new Store(mem().b);
    expect(() => { for (let i = 0; i < 60; i++) s.registerClinic({ name: 'К' + i, city: '', address: '', phone: '0555000001', license: '', doctor: 'Д', spec: '' }); }).toThrow(/full/);
  });
});
