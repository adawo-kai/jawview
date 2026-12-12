// Платформа: «сервер» прототипа (store.ts) и вход (auth.ts).
// Главное здесь — права: каждый вызов получает «кто спрашивает», и никакой интерфейс не может
// показать пациенту чужое, врачу — чужих пациентов, а администратору — переписку.
import { describe, expect, it } from 'vitest';
import {
  DB_KEY, DEMO, DEMO_CLINIC, DEMO_STUDY, FAIL_WINDOW, FormError, LIMITS, LOCK_MS, MAX_TRIES, SMS_MAX, SMS_WINDOW, Store,
  fmtPhone, localDate, maskPhone, newCode, normCode, normPhone, parseDb, seed, type Actor, type Backend, type RegForm,
} from '../src/platform/store';
import {
  IDLE_MS, OTP_TRIES, OTP_TTL, PATIENT_KEEP_MS, PATIENT_MAX_MS, STAFF_MAX_MS,
  checkOtp, newOtp, parsePatientSession, parseStaffSession, patientAlive, staffAlive,
} from '../src/platform/auth';

const DAY = 86_400_000;
const mem = () => { const m = new Map<string, string>(); const b: Backend = { get: (k) => m.get(k) ?? null, set: (k, v) => void m.set(k, v), del: (k) => void m.delete(k) }; return { m, b }; };
const clock = (t = Date.parse('2026-12-11T09:00:00')) => { const c = { t, now: () => c.t }; return c; };
const fresh = () => { const { m, b } = mem(); const c = clock(); return { m, b, c, s: new Store(b, c.now) }; };
const staff = (id: string): Actor => ({ t: 'staff', id });
const patient = (id: string): Actor => ({ t: 'patient', id });
const AIBEK = staff(DEMO.staff.aibek), NURIYA = staff(DEMO.staff.nuriya), GULNARA = staff(DEMO.staff.gulnara);
const P1 = patient('demo-p-1'), P2 = patient('demo-p-2'), P3 = patient('demo-p-3'), P4 = patient('demo-p-4');
/** Код ошибки FormError (или 'ok') — чтобы проверять, почему отказано */
const code = (f: () => unknown) => { try { f(); } catch (x) { return x instanceof FormError ? x.code : `не FormError: ${String(x)}`; } return 'ok'; };
const ids = (rows: { p: { id: string } }[]) => rows.map((r) => r.p.id).sort();
const reg = (over: Partial<RegForm> = {}, me: Partial<RegForm['me']> = {}): RegForm => ({
  name: 'Другая клиника', city: 'Ош', address: '', phone: '0555 00 00 01', hours: '', license: 'L-2', ...over,
  me: { name: 'Чужой Врач', phone: '0555 00 00 02', spec: '', doctor: true, ...me },
});

describe('телефоны и коды', () => {
  it.each([
    ['0700 12 34 56', '+996700123456'], ['+996 700 123 456', '+996700123456'], ['996700123456', '+996700123456'],
    ['700123456', '+996700123456'], ['(0555) 12-34-56', '+996555123456'],
  ])('телефон «%s» → %s', (s, want) => expect(normPhone(s)).toBe(want));
  it.each(['', '123', '+7 999 123 45 67', '0700 12 34 5', 'abc', '+996 070 012 345'])('не телефон Кыргызстана: «%s»', (s) => expect(normPhone(s)).toBeNull());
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
    expect(normCode('JVAB2345')).toBe('JVAB2345');
    expect(normCode('JV-JVAB-2345')).toBe('JVAB2345');
  });
});

describe('права: кто что видит', () => {
  it('врач видит только своих пациентов и только их переписку', () => {
    const { s } = fresh();
    expect(ids(s.rows(NURIYA))).toEqual(['demo-p-2', 'demo-p-5', 'demo-p-7']);
    expect(code(() => s.patient(NURIYA, 'demo-p-1'))).toBe('denied'); // Бакыт у неё — своей карточкой (направление), переписка с Айбеком — не её
    expect(code(() => s.thread(NURIYA, 'demo-p-1'))).toBe('denied');
    expect(code(() => s.stage(NURIYA, 'demo-p-1'))).toBe('denied');
    expect(s.canChat(NURIYA, 'demo-p-2')).toBe(true);
    expect(s.thread(NURIYA, 'demo-p-2').length).toBeGreaterThan(0);
    expect(s.appointments(NURIYA).map((x) => x.patientId)).toEqual(['demo-p-7']); // только её приглашение Бакыту
  });

  it('администратор видит всех пациентов клиники и приёмы, но не переписку', () => {
    const { s } = fresh();
    expect(ids(s.rows(GULNARA)).sort()).toEqual(['demo-p-1', 'demo-p-2', 'demo-p-3', 'demo-p-4', 'demo-p-5', 'demo-p-6', 'demo-p-7']);
    for (const r of s.rows(GULNARA)) { expect(r.marks).toBeUndefined(); expect(r.unread).toBe(0); }
    expect(code(() => s.thread(GULNARA, 'demo-p-1'))).toBe('denied');
    expect(s.canChat(GULNARA, 'demo-p-1')).toBe(false);
    expect(s.latest(GULNARA, 'demo-p-1', 'diagnosis')).toBeUndefined();
    expect(s.unreadTotal(GULNARA)).toBe(0);
    expect(s.stage(GULNARA, 'demo-p-2')).toMatchObject({ stage: 'waiting' }); // этап виден: можно напомнить врачу
    // прошлые приёмы — тоже: это история
    expect(s.appointments(GULNARA).map((a) => [a.patientId, a.status])).toEqual([['demo-p-1', 'confirmed'], ['demo-p-6', 'confirmed'], ['demo-p-4', 'proposed'], ['demo-p-1', 'confirmed'], ['demo-p-7', 'proposed']]);
    expect(code(() => s.send(GULNARA, 'demo-p-1', { kind: 'text', text: 'а' }))).toBe('denied');
  });

  it('врач-администратор видит всех, а отметки и непрочитанное — только своих', () => {
    const { s } = fresh();
    const rows = new Map(s.rows(AIBEK).map((r) => [r.p.id, r]));
    expect(rows.size).toBe(7);
    expect([...rows.get('demo-p-1')!.marks!]).toEqual([[36, 'pain'], [47, 'question']]);
    expect(rows.get('demo-p-2')!.marks).toBeUndefined();
    expect(code(() => s.thread(AIBEK, 'demo-p-2'))).toBe('denied');
    expect(s.latest(AIBEK, 'demo-p-1', 'diagnosis')).toMatchObject({ dx: 'caries' });
    expect(s.unreadTotal(NURIYA)).toBe(3);
    expect(s.unreadTotal(AIBEK)).toBe(0);
  });

  it('пациент видит только себя, а о враче — имя и специальность', () => {
    const { s } = fresh();
    expect(s.thread(P1, 'demo-p-1').length).toBe(10);
    expect(code(() => s.thread(P1, 'demo-p-2'))).toBe('denied');
    expect(code(() => s.send(P1, 'demo-p-2', { kind: 'text', text: 'а' }))).toBe('denied');
    const me = s.patientMe(P1);
    expect(Object.keys(me.d!).sort()).toEqual(['area', 'id', 'name', 'spec']);
    expect(me.d!.name).toBe('Айбек Токтогулов');
    // сотрудники, которых нет в его переписке, для пациента не существуют
    expect(s.person(P3, DEMO.staff.nuriya)).toBeUndefined();
    expect(s.person(P1, DEMO.staff.gulnara)).toBeUndefined();
    expect(s.person(P1, DEMO.staff.nuriya)?.name).toBe('Нурия Абдыкадырова'); // Айбек направил к ней — в переписке
    expect(s.person(P2, DEMO.staff.nuriya)?.name).toBe('Нурия Абдыкадырова');
    expect(s.appointments(P1)).toHaveLength(2); // чистка полгода назад и пломба через два дня
    expect(s.unread(P4, 'demo-p-4')).toBe(2);
    expect(s.unread(P4, 'demo-p-1')).toBe(0);
  });

  it('пациент не может позвать то, что для сотрудников', () => {
    const { s } = fresh();
    for (const f of [() => s.rows(P1), () => s.team(P1), () => s.patient(P1, 'demo-p-1'), () => s.staffMe(P1),
      () => s.addPatient(P1, { name: 'x', phone: '0700000009', doctorId: DEMO.staff.aibek, scanDate: '', studyUid: '1.2' }),
      () => s.reissueCode(P1, 'demo-p-1'), () => s.updateClinic(P1, { name: 'x', city: '', address: '', phone: '0700000009', hours: '' })]) {
      expect(code(f)).toBe('denied');
    }
  });

  it('подделанный «кто спрашивает» не проходит', () => {
    const { s } = fresh();
    expect(code(() => s.rows(staff('demo-p-1')))).toBe('denied');
    expect(code(() => s.patientMe(patient(DEMO.staff.aibek)))).toBe('denied');
    expect(code(() => s.rows(staff('нет')))).toBe('denied');
    expect(code(() => s.thread({ t: 'admin', id: DEMO.staff.aibek } as unknown as Actor, 'demo-p-1'))).toBe('denied');
  });

  it('сотрудник другой клиники не видит ничего из чужой', () => {
    const { s } = fresh();
    const r = s.registerClinic(reg());
    const X = staff(r.staff.id);
    expect(r.clinic.status).toBe('review');
    expect(code(() => s.addPatient(X, { name: 'П', phone: '0700000009', doctorId: r.staff.id, scanDate: '', studyUid: '9.9' }))).toBe('clinic');
    s.devApprove(X);
    expect(s.rows(X)).toEqual([]);
    expect(s.appointments(X)).toEqual([]);
    expect(code(() => s.patient(X, 'demo-p-1'))).toBe('denied');
    expect(code(() => s.thread(X, 'demo-p-1'))).toBe('denied');
    expect(s.person(X, DEMO.staff.aibek)).toBeUndefined();
    expect(code(() => s.updateStaff(X, DEMO.staff.nuriya, { name: 'x', phone: '0700000012', spec: '', doctor: true, admin: true }))).toBe('denied');
    expect(code(() => s.reassignAll(X, DEMO.staff.nuriya, r.staff.id))).toBe('denied');
    expect(code(() => s.addPatient(X, { name: 'П', phone: '0700000009', doctorId: DEMO.staff.aibek, scanDate: '', studyUid: '9.9' }))).toBe('doctor');
    const visit = s.thread(AIBEK, 'demo-p-1').find((m) => m.kind === 'visit')!;
    expect(code(() => s.cancelVisit(X, visit.id))).toBe('denied');
    expect(() => s.markRead(X, 'demo-p-1')).not.toThrow();
    // и наоборот
    expect(s.team(AIBEK).some((x) => x.id === r.staff.id)).toBe(false);
  });

  it('отключённый сотрудник теряет доступ сразу; его пациенты переходят с перепиской', () => {
    const { s } = fresh();
    expect(code(() => s.setStaffActive(AIBEK, DEMO.staff.nuriya, false))).toBe('hasPatients');
    expect(s.reassignAll(AIBEK, DEMO.staff.nuriya, DEMO.staff.aibek)).toBe(3);
    s.setStaffActive(AIBEK, DEMO.staff.nuriya, false);
    expect(code(() => s.rows(NURIYA))).toBe('denied');
    expect(s.staffOk(DEMO.staff.nuriya)).toBe(false);
    expect(s.staffLookup('0700 000 012')).toEqual({ ok: true, phone: '+996700000012', staffId: null });
    // новый врач видит всю историю — лечение продолжается
    expect(s.thread(AIBEK, 'demo-p-2').some((m) => m.kind === 'marks')).toBe(true);
    const ev = s.thread(P2, 'demo-p-2').at(-1)!;
    expect(ev).toMatchObject({ kind: 'event', event: 'reassigned', to: DEMO.staff.aibek, by: DEMO.staff.aibek });
    expect(s.person(P2, DEMO.staff.aibek)?.name).toBe('Айбек Токтогулов');
    expect(s.stage(AIBEK, 'demo-p-2').stage).toBe('waiting'); // передача — не ответ пациенту
    expect(s.unread(P2, 'demo-p-2')).toBe(1); // пациент узнаёт о новом враче
    s.setStaffActive(AIBEK, DEMO.staff.nuriya, true);
    expect(s.staffOk(DEMO.staff.nuriya)).toBe(true);
    expect(s.rows(NURIYA)).toEqual([]);
  });
});

describe('вход пациента: код с карточки и телефон', () => {
  it('верный код и телефон — в любом написании', () => {
    const { s } = fresh();
    expect(s.patientLogin('jv 7k3m q9xa', '0700 000 001')).toEqual({ ok: true, patientId: 'demo-p-1' });
    expect(s.patientLogin('7K3MQ9XA', '+996700000001')).toEqual({ ok: true, patientId: 'demo-p-1' });
  });
  it('неверный код и неверный телефон — одинаковый ответ', () => {
    const { s } = fresh();
    expect(s.patientLogin('JV-7K3M-Q9XA', '0700000099')).toEqual({ ok: false, reason: 'wrong' });
    expect(s.patientLogin('JV-2222-2222', '0700000001')).toEqual({ ok: false, reason: 'wrong' });
    expect(s.patientLogin('не код', '0700000001')).toEqual({ ok: false, reason: 'format' });
    expect(s.patientLogin('JV-7K3M-Q9XA', '12')).toEqual({ ok: false, reason: 'format' });
  });
  it(`после ${MAX_TRIES} ошибок код заблокирован даже с верным телефоном; потом снова можно`, () => {
    const { s, c } = fresh();
    for (let i = 1; i < MAX_TRIES; i++) expect(s.patientLogin('JV-7K3M-Q9XA', '0700000099')).toMatchObject({ reason: 'wrong' });
    expect(s.patientLogin('JV-7K3M-Q9XA', '0700000099')).toMatchObject({ reason: 'locked', wait: 60 });
    expect(s.patientLogin('JV-7K3M-Q9XA', '0700000001')).toMatchObject({ reason: 'locked' });
    c.t += LOCK_MS + 1;
    expect(s.patientLogin('JV-7K3M-Q9XA', '0700000001')).toMatchObject({ ok: true });
    expect(s.db.fails['c:7K3MQ9XA']).toBeUndefined();
  });
  it('перебор кодов для одного телефона блокирует и телефон', () => {
    const { s } = fresh();
    for (let i = 0; i < MAX_TRIES; i++) s.patientLogin(newCode(['JV-7K3M-Q9XA']), '0700000001');
    expect(s.patientLogin('JV-7K3M-Q9XA', '0700000001')).toMatchObject({ reason: 'locked' });
  });
  it('блокировку не обойти, перезагрузив страницу', () => {
    const { b, c, s } = fresh();
    for (let i = 0; i < MAX_TRIES; i++) s.patientLogin('JV-7K3M-Q9XA', '0700000099');
    expect(new Store(b, c.now).patientLogin('JV-7K3M-Q9XA', '0700000001')).toMatchObject({ reason: 'locked' });
  });
  it('перебор разных кодов не раздувает таблицу ошибок; отжившие записи убираются', () => {
    const { s, c } = fresh();
    for (let i = 0; i < 500; i++) s.patientLogin(newCode(), `0700${String(100000 + i)}`);
    expect(Object.keys(s.db.fails).length).toBeLessThanOrEqual(LIMITS.fails);
    c.t += FAIL_WINDOW;
    expect(s.patientLogin('JV-7K3M-Q9XA', '0700000001')).toMatchObject({ ok: true });
    expect(Object.keys(s.db.fails)).toEqual([]);
  });
  it('мусорные попытки не вытесняют счётчик: подбор телефона к известному коду всё равно упирается в блокировку', () => {
    const { s } = fresh();
    for (let i = 1; i < MAX_TRIES; i++) expect(s.patientLogin('JV-7K3M-Q9XA', `0700${String(200000 + i)}`)).toMatchObject({ reason: 'wrong' });
    for (let i = 0; i < 150; i++) s.patientLogin(newCode(), `0700${String(300000 + i)}`);
    expect(s.db.fails['c:7K3MQ9XA']).toMatchObject({ n: MAX_TRIES - 1 });
    expect(s.patientLogin('JV-7K3M-Q9XA', '0700000098')).toMatchObject({ reason: 'locked' });
    // и верный телефон во время блокировки не пускает
    expect(s.patientLogin('JV-7K3M-Q9XA', '0700000001')).toMatchObject({ reason: 'locked' });
  });
  it('таблица ошибок полна — не принимается никакая попытка, даже верная: иначе ответ выдавал бы угаданное', () => {
    const { s } = fresh();
    for (let i = 0; i < 500; i++) s.patientLogin(newCode(), `0700${String(100000 + i)}`);
    let hits = 0;
    for (let i = 0; i < 41; i++) if (s.patientLogin('JV-7K3M-Q9XA', i === 40 ? '0700000001' : `0700${String(400000 + i)}`).ok) hits++;
    expect(hits).toBe(0);
    const r = s.patientLogin('JV-7K3M-Q9XA', '0700000001');
    expect(r).toMatchObject({ ok: false, reason: 'locked' });
    expect(!r.ok && r.wait! > 0 && r.wait! <= FAIL_WINDOW / 1000).toBe(true);
    // блокировки внутри таблицы тоже не вытесняются
    const { s: s2 } = fresh();
    for (let i = 0; i < MAX_TRIES; i++) s2.patientLogin('JV-7K3M-Q9XA', '0700000099');
    for (let i = 0; i < 500; i++) s2.patientLogin(newCode(), `0700${String(100000 + i)}`);
    expect(s2.db.fails['c:7K3MQ9XA']?.until).toBeGreaterThan(0);
  });
  it('новый код: старый перестаёт работать, прежние входы закрываются', () => {
    const { s, c } = fresh();
    const cv = s.patientCodeAt('demo-p-1')!;
    const sess = { phone: '+996700000001', pid: 'demo-p-1', at: c.t, seen: c.t, keep: true, cv };
    const ok = () => patientAlive(sess, s.cardOk(sess.phone, sess.pid, sess.cv), c.t);
    expect(ok()).toBe(true);
    expect(code(() => s.reissueCode(NURIYA, 'demo-p-1'))).toBe('denied');
    const fresh2 = s.reissueCode(AIBEK, 'demo-p-1');
    expect(fresh2).not.toBe('JV-7K3M-Q9XA');
    expect(ok()).toBe(false);
    // и из кабинета карточка выпала: вернуть её можно только новым кодом
    expect(s.people('+996700000001').flatMap((x) => x.items.map((i) => i.pid))).not.toContain('demo-p-1');
    expect(s.patientLogin('JV-7K3M-Q9XA', '0700000001')).toEqual({ ok: false, reason: 'wrong' });
    expect(s.patientLogin(fresh2, '0700000001')).toMatchObject({ ok: true });
    // перевыпуск в ту же миллисекунду тоже меняет «версию» кода
    const v2 = s.patientCodeAt('demo-p-1')!;
    s.reissueCode(GULNARA, 'demo-p-1');
    expect(s.patientCodeAt('demo-p-1')).toBeGreaterThan(v2);
  });
});

describe('вход сотрудника: телефон и SMS-код', () => {
  it('по номеру нельзя узнать, есть ли такой сотрудник: ответ одинаковой формы', () => {
    const { s } = fresh();
    expect(s.staffLookup('0700 000 011')).toEqual({ ok: true, phone: '+996700000011', staffId: DEMO.staff.aibek });
    expect(s.staffLookup('0700 000 099')).toEqual({ ok: true, phone: '+996700000099', staffId: null });
    expect(s.staffLookup('0700 000 001')).toMatchObject({ staffId: null }); // пациент — не сотрудник
    expect(s.staffLookup('12')).toEqual({ ok: false, reason: 'format' });
  });
  it(`SMS-код — не больше ${SMS_MAX} за 10 минут на номер`, () => {
    const { s, c } = fresh();
    for (let i = 0; i < SMS_MAX; i++) expect(s.smsRequest('+996700000011')).toEqual({ ok: true });
    expect(s.smsRequest('+996700000011')).toMatchObject({ ok: false, wait: 600 });
    expect(s.smsRequest('+996700000012')).toEqual({ ok: true });
    c.t += SMS_WINDOW;
    expect(s.smsRequest('+996700000011')).toEqual({ ok: true });
    expect(code(() => s.smsRequest('0700000011'))).toBe('phone');
  });
  it('лимит SMS не обойти запросами на сотни других номеров', () => {
    const { s, c } = fresh();
    for (let i = 0; i < SMS_MAX; i++) s.smsRequest('+996700000012');
    for (let i = 0; i < 300; i++) s.smsRequest(`+996701${String(100000 + i)}`);
    expect(s.smsRequest('+996700000012')).toMatchObject({ ok: false });
    // таблица полна — новый номер ждёт, пока освободится место, а не вытесняет чужой счётчик
    expect(s.smsRequest('+996702000000')).toMatchObject({ ok: false });
    c.t += SMS_WINDOW;
    expect(s.smsRequest('+996702000000')).toEqual({ ok: true });
  });
  it('одноразовый код: 6 цифр, три попытки, 5 минут', () => {
    const o = newOtp(true, 0);
    expect(o.code).toMatch(/^\d{6}$/);
    expect(checkOtp({ ...o }, o.code, 1)).toBe('ok');
    expect(checkOtp({ ...o }, `${o.code.slice(0, 3)} ${o.code.slice(3)}`, 1)).toBe('ok');
    const w = { ...o }, bad = o.code === '000000' ? '111111' : '000000';
    for (let i = 1; i < OTP_TRIES; i++) expect(checkOtp(w, bad, 1)).toBe('wrong');
    expect(checkOtp(w, bad, 1)).toBe('spent');
    expect(checkOtp(w, o.code, 1)).toBe('spent');
    expect(checkOtp({ ...o }, o.code, OTP_TTL + 1)).toBe('expired');
  });
  it('код для номера, которого нет, не подходит никогда — даже совпавший', () => {
    const o = newOtp(false, 0);
    expect(checkOtp(o, o.code, 1)).toBe('wrong');
  });
  it('коды разные и без перекоса в начале', () => {
    const firsts = new Set<string>();
    const all = new Set<string>();
    for (let i = 0; i < 400; i++) { const c = newOtp(true, 0).code; firsts.add(c[0]); all.add(c); }
    expect(firsts.size).toBe(10);
    expect(all.size).toBeGreaterThan(390);
  });
});

describe('сеансы', () => {
  const now = 1_800_000_000_000;
  it('сеанс сотрудника: 30 минут без действий или 12 часов — и выход', () => {
    expect(parseStaffSession('{"sid":"demo-dr-1","at":1,"seen":2}')).toEqual({ sid: 'demo-dr-1', at: 1, seen: 2 });
    for (const raw of [null, '', '{', '[]', '{"sid":"<x>","at":1,"seen":1}', '{"sid":"a","at":"1","seen":1}', '{"sid":"a","at":1}']) {
      expect(parseStaffSession(raw)).toBeNull();
    }
    expect(staffAlive({ sid: 'a', at: now - 1000, seen: now - 1000 }, now)).toBe(true);
    expect(staffAlive({ sid: 'a', at: now - 1000, seen: now - IDLE_MS }, now)).toBe(false);
    expect(staffAlive({ sid: 'a', at: now - STAFF_MAX_MS, seen: now }, now)).toBe(false);
    expect(staffAlive({ sid: 'a', at: now + 3_600_000, seen: now }, now)).toBe(false); // «из будущего» — подделка
  });
  it('сеанс пациента: на вкладку — 30 минут без действий и не больше 12 часов, «не выходить» — 30 дней, перевыпуск кода закрывает', () => {
    expect(parsePatientSession('{"phone":"+996700000001","pid":"demo-p-1","at":1,"seen":2,"keep":true,"cv":5}')).toEqual({ phone: '+996700000001', pid: 'demo-p-1', at: 1, seen: 2, keep: true, cv: 5 });
    expect(parsePatientSession('{"phone":"+996555000111","pid":"","at":1,"seen":2,"keep":false,"cv":0}')?.pid).toBe(''); // пустой кабинет
    expect(parsePatientSession('{"pid":"demo-p-1","at":1,"seen":2,"keep":true,"cv":5}')).toBeNull(); // старый вход без телефона
    expect(parsePatientSession('{"phone":"700000001","pid":"demo-p-1","at":1,"seen":2,"keep":true,"cv":5}')).toBeNull();
    for (const raw of ['{"pid":"demo-p-1","at":1,"seen":1,"keep":"yes","cv":5}', '{"pid":"demo-p-1","at":1,"seen":1,"keep":true}',
      '{"pid":"../x","at":1,"seen":1,"keep":true,"cv":1}', '{"pid":"demo-p-1","at":1,"keep":true,"cv":5}']) {
      expect(parsePatientSession(raw)).toBeNull();
    }
    const ps = { phone: '+996700000001', pid: 'demo-p-1', at: now - 1000, seen: now - 1000, keep: false, cv: 5 };
    // закрытую вкладку браузер восстанавливает с хранилищем: без действий 30 минут — вход закрыт
    expect(patientAlive({ ...ps, seen: now - IDLE_MS }, true, now)).toBe(false);
    expect(patientAlive({ ...ps, seen: now - IDLE_MS, keep: true }, true, now)).toBe(true);
    expect(patientAlive({ ...ps, seen: now + 3_600_000 }, true, now)).toBe(false);
    expect(patientAlive(ps, true, now)).toBe(true);
    expect(patientAlive(ps, false, now)).toBe(false); // карточку перевыпустили или убрали из кабинета
    expect(patientAlive({ ...ps, pid: '' }, false, now)).toBe(true); // в пустом кабинете проверять нечего
    expect(patientAlive({ ...ps, at: now - PATIENT_MAX_MS, seen: now }, true, now)).toBe(false);
    expect(patientAlive({ ...ps, keep: true, at: now - PATIENT_MAX_MS }, true, now)).toBe(true);
    expect(patientAlive({ ...ps, keep: true, at: now - PATIENT_KEEP_MS }, true, now)).toBe(false);
  });
});

describe('клиника: регистрация и команда', () => {
  it('анкета проверяется до SMS; номер владельца — только новый', () => {
    const { s } = fresh();
    expect(code(() => s.checkRegistration(reg({ name: '  ' })))).toBe('required');
    expect(code(() => s.checkRegistration(reg({}, { name: '' })))).toBe('required');
    expect(code(() => s.checkRegistration(reg({ phone: '12' })))).toBe('phone');
    // занятость номера до SMS не раскрывается: форма не должна отвечать, кто где работает
    expect(s.checkRegistration(reg({}, { phone: '0700 000 011' }))).toEqual({ phone: '+996700000011' });
    expect(code(() => s.registerClinic(reg({}, { phone: '0700 000 011' })))).toBe('phoneTaken');
    expect(s.checkRegistration(reg())).toEqual({ phone: '+996555000002' });
    const r = s.registerClinic(reg({ name: '  Клиника  ' }));
    expect(r.clinic).toMatchObject({ name: 'Клиника', status: 'review', phone: '+996555000001' });
    expect(r.staff).toMatchObject({ admin: true, doctor: true, active: true, phone: '+996555000002' });
    expect(code(() => s.registerClinic(reg()))).toBe('phoneTaken');
    expect(code(() => s.devApprove(staff(DEMO.staff.nuriya)))).toBe('denied');
  });
  it('клиник — не больше предела', () => {
    const { s } = fresh();
    expect(code(() => { for (let i = 0; i < 60; i++) s.registerClinic(reg({ name: `К${i}` }, { phone: `0555 100 ${String(i).padStart(3, '0')}` })); })).toBe('full');
  });
  it('команда: добавлять и менять может только администратор; защита от ошибок', () => {
    const { s } = fresh();
    const form = { name: 'Новый Врач', phone: '0700 000 020', spec: 'ортодонт', doctor: true, admin: false };
    expect(code(() => s.addStaff(NURIYA, form))).toBe('denied');
    expect(code(() => s.addStaff(AIBEK, { ...form, doctor: false }))).toBe('role');
    expect(code(() => s.addStaff(AIBEK, { ...form, phone: '0700 000 012' }))).toBe('phoneTaken');
    const x = s.addStaff(GULNARA, form);
    expect(x).toMatchObject({ clinicId: DEMO_CLINIC, phone: '+996700000020', doctor: true, admin: false, active: true });
    expect(code(() => s.updateStaff(AIBEK, DEMO.staff.aibek, { name: 'Айбек', phone: '0700000011', spec: '', doctor: true, admin: false }))).toBe('self');
    expect(code(() => s.updateStaff(AIBEK, DEMO.staff.nuriya, { name: 'Нурия', phone: '0700000012', spec: '', doctor: false, admin: true }))).toBe('hasPatients');
    expect(code(() => s.updateStaff(AIBEK, DEMO.staff.gulnara, { name: 'Гульнара', phone: '0700000011', spec: '', doctor: false, admin: true }))).toBe('phoneOwn');
    expect(code(() => s.updateStaff(AIBEK, DEMO.staff.aibek, { name: 'Айбек', phone: '0700000013', spec: '', doctor: true, admin: true }))).toBe('phoneTaken');
    expect(code(() => s.setStaffActive(AIBEK, DEMO.staff.aibek, false))).toBe('self');
    s.updateStaff(AIBEK, DEMO.staff.nuriya, { name: 'Нурия А.', phone: '0700000012', spec: 'хирург', doctor: true, admin: true });
    expect(s.team(AIBEK).find((m) => m.id === DEMO.staff.nuriya)).toMatchObject({ name: 'Нурия А.', admin: true });
    expect(s.doctors(GULNARA).map((d) => d.id)).toEqual([DEMO.staff.aibek, DEMO.staff.nuriya, x.id]);
    expect(s.patientCount(GULNARA, DEMO.staff.aibek)).toBe(4);
  });
  it('сотрудники: номер коллеги не меняется (по нему входят), непроверенная клиника никого не добавляет', () => {
    const { s } = fresh();
    expect(code(() => s.updateStaff(AIBEK, DEMO.staff.nuriya, { name: 'Нурия', phone: '0700 000 011', spec: '', doctor: true, admin: false }))).toBe('phoneOwn');
    expect(code(() => s.updateStaff(AIBEK, DEMO.staff.nuriya, { name: 'Нурия', phone: '0700 999 999', spec: '', doctor: true, admin: false }))).toBe('phoneOwn');
    expect(s.staffMe(NURIYA).s.phone).toBe(DEMO.staffPhones.nuriya);
    // свой номер администратор меняет сам
    s.updateStaff(AIBEK, DEMO.staff.aibek, { name: 'Айбек Токтогулов', phone: '0700 999 999', spec: '', doctor: true, admin: true });
    expect(s.staffMe(AIBEK).s.phone).toBe('+996700999999');
    const r = s.registerClinic({ name: 'Новая', city: '', address: '', phone: '0700 555 000', hours: '', license: 'L-1', me: { name: 'Админ', phone: '0700 555 001', spec: '', doctor: true } });
    const NEW = staff(r.staff.id);
    expect(code(() => s.addStaff(NEW, { name: 'Проба', phone: '0700 000 012', spec: '', doctor: true, admin: false }))).toBe('clinic');
    expect(code(() => s.addStaff(NEW, { name: 'Проба', phone: '0700 123 456', spec: '', doctor: true, admin: false }))).toBe('clinic');
    s.devApprove(NEW);
    expect(s.addStaff(NEW, { name: 'Проба', phone: '0700 123 456', spec: '', doctor: true, admin: false }).name).toBe('Проба');
  });
  it('список пациентов у администратора: врач — копия без быстрых ответов', () => {
    const { s } = fresh();
    const row = s.rows(GULNARA).find((x) => x.p.doctorId === DEMO.staff.nuriya)!;
    expect(row.doctor?.templates).toEqual([]);
    row.doctor!.name = 'Подмена';
    expect(s.staffMe(NURIYA).s.name).toBe('Нурия Абдыкадырова');
    expect(s.staffMe(NURIYA).s.templates).toHaveLength(2);
  });
  it('причину «не смогу прийти» видят пациент и его врач, администратор — только статус', () => {
    const { s } = fresh();
    const v = s.appointments(P4)[0];
    s.answerVisit(P4, v.id, false, 'Уезжаю, болит десна');
    const doc = s.patientMe(P4).d!.id;
    expect(s.appointments(P4)[0].note).toBe('Уезжаю, болит десна');
    expect(s.appointments(staff(doc)).find((x) => x.id === v.id)?.note).toBe('Уезжаю, болит десна');
    const adm = s.appointments(GULNARA).find((x) => x.id === v.id)!;
    expect(adm.status).toBe('declined');
    expect(adm.note).toBe('');
  });
  it('команда глазами коллеги: телефоны скрыты, чужие быстрые ответы не видны, база не меняется', () => {
    const { s } = fresh();
    const byNuriya = s.team(NURIYA);
    const aibek = byNuriya.find((m) => m.id === DEMO.staff.aibek)!;
    expect(aibek.phone).toBe(maskPhone(DEMO.staffPhones.aibek));
    expect(aibek.templates).toEqual([]);
    const me = byNuriya.find((m) => m.id === DEMO.staff.nuriya)!;
    expect(me.phone).toBe(DEMO.staffPhones.nuriya);
    expect(me.templates).toHaveLength(2);
    // администратору телефоны нужны для входа сотрудников — видны целиком, но чужие ответы — нет
    const byGulnara = s.team(GULNARA).find((m) => m.id === DEMO.staff.aibek)!;
    expect(byGulnara.phone).toBe(DEMO.staffPhones.aibek);
    expect(byGulnara.templates).toEqual([]);
    // выданное — копии: правка на экране не попадает в базу
    me.templates.push('подложено'); aibek.name = 'Подмена';
    expect(s.staffMe(NURIYA).s.templates).toHaveLength(2);
    expect(s.team(AIBEK).find((m) => m.id === DEMO.staff.aibek)!.name).toBe('Айбек Токтогулов');
  });
  it('профиль клиники: лицензия меняется только до проверки', () => {
    const { s } = fresh();
    const f = { name: 'Клиника', city: 'Ош', address: 'ул. 2', phone: '0312 00 00 00', hours: 'Пн–Пт', license: 'ИЗМЕНЕНА' };
    expect(code(() => s.updateClinic(NURIYA, f))).toBe('denied');
    expect(code(() => s.updateClinic(AIBEK, { ...f, phone: '1' }))).toBe('phone');
    s.updateClinic(AIBEK, f);
    expect(s.staffMe(AIBEK).c).toMatchObject({ name: 'Клиника', phone: '+996312000000', license: 'DEMO-0001' });
  });
  it('свой профиль: шаблоны ответов — не больше 12; уведомления — из списка', () => {
    const { s } = fresh();
    expect(code(() => s.updateProfile(NURIYA, { templates: Array.from({ length: 13 }, (_, i) => `ответ ${i}`) }))).toBe('full');
    expect(s.staffMe(NURIYA).s.templates).toHaveLength(2); // ничего не поменялось
    s.updateProfile(NURIYA, { name: ' Нурия ', templates: ['  ', 'Один', 'x'.repeat(900)], notify: 'none' });
    expect(s.staffMe(NURIYA).s).toMatchObject({ name: 'Нурия', notify: 'none' });
    expect(s.staffMe(NURIYA).s.templates.map((x) => x.length)).toEqual([4, LIMITS.template]);
    expect(code(() => s.updateProfile(NURIYA, { name: '' }))).toBe('required');
    expect(code(() => s.updateProfile(NURIYA, { notify: 'email' }))).toBe('required');
    s.updateProfile(P1, { notify: 'whatsapp', name: 'Взлом' } as never);
    expect(s.patientMe(P1).p).toMatchObject({ notify: 'whatsapp', name: 'Бакыт Иванов' });
    expect(code(() => s.updateProfile(P1, { notify: 'голубь' }))).toBe('required');
  });
});

describe('пациенты клиники', () => {
  it('врач без прав администратора заносит пациента только к себе', () => {
    const { s } = fresh();
    const p = s.addPatient(NURIYA, { name: 'Новый', phone: '0700 000 009', doctorId: DEMO.staff.aibek, scanDate: '2026-12-01', studyUid: '1.2.3.4' });
    expect(p).toMatchObject({ doctorId: DEMO.staff.nuriya, phone: '+996700000009', scanDate: '2026-12-01' });
    expect(p.code).toMatch(/^JV-/);
  });
  it('администратор выбирает врача; не врач и чужой — нельзя', () => {
    const { s } = fresh();
    const f = { name: 'П', phone: '0700000009', scanDate: '', studyUid: '7.7' };
    expect(code(() => s.addPatient(GULNARA, { ...f, doctorId: DEMO.staff.gulnara }))).toBe('doctor');
    expect(code(() => s.addPatient(GULNARA, { ...f, doctorId: 'нет' }))).toBe('doctor');
    const p = s.addPatient(GULNARA, { ...f, doctorId: DEMO.staff.nuriya });
    expect(p.doctorId).toBe(DEMO.staff.nuriya);
    expect(p.scanDate).toMatch(/^\d{4}-\d{2}-\d{2}$/); // пустая дата — сегодня
  });
  it('номер исследования не повторяется в клинике — иначе отметки одного видны другому; без снимка — пусто', () => {
    const { s } = fresh();
    const add = (uid: string) => s.addPatient(AIBEK, { name: 'П', phone: '0700000009', doctorId: DEMO.staff.aibek, scanDate: '', studyUid: uid });
    expect(add('')).toMatchObject({ studyUid: '', scanDate: '' }); // консультация без КЛКТ
    expect(add('')).toMatchObject({ studyUid: '' }); // и таких может быть много
    expect(code(() => add('<script>'))).toBe('study');
    expect(code(() => add(DEMO_STUDY))).toBe('study'); // уже у Бакыта
    expect(add('1.2.840.99.1').studyUid).toBe('1.2.840.99.1');
    expect(code(() => add('1.2.840.99.1'))).toBe('study');
  });
  it('данные пациента: врач правит своего, сменить врача — только администратор', () => {
    const { s } = fresh();
    const f = { name: 'Айгуль М.', phone: '0700 000 002', scanDate: '2026-12-09' };
    expect(code(() => s.updatePatient(NURIYA, 'demo-p-2', { ...f, doctorId: DEMO.staff.aibek }))).toBe('denied');
    expect(code(() => s.updatePatient(NURIYA, 'demo-p-1', { ...f, name: 'Бакыт' }))).toBe('denied');
    s.updatePatient(NURIYA, 'demo-p-2', f);
    expect(s.patient(NURIYA, 'demo-p-2')).toMatchObject({ name: 'Айгуль М.', scanDate: '2026-12-09' });
    s.updatePatient(GULNARA, 'demo-p-3', { name: 'Эрлан Сыдыков', phone: '0700000003', scanDate: '', doctorId: DEMO.staff.nuriya });
    expect(ids(s.rows(NURIYA))).toContain('demo-p-3');
    expect(s.thread(NURIYA, 'demo-p-3').at(-1)).toMatchObject({ kind: 'event', to: DEMO.staff.nuriya, by: DEMO.staff.gulnara });
  });
  it('поиск: по имени, по цифрам телефона, по коду; фильтры', () => {
    const { s } = fresh();
    expect(ids(s.rows(GULNARA, { q: 'айгуль' }))).toEqual(['demo-p-2']);
    expect(ids(s.rows(GULNARA, { q: '0004' }))).toEqual(['demo-p-4']);
    expect(ids(s.rows(GULNARA, { q: 'jv t6bn 4qhs' }))).toEqual(['demo-p-5']);
    expect(ids(s.rows(GULNARA, { q: '00' }))).toEqual([]); // две цифры — слишком мало
    expect(ids(s.rows(GULNARA, { stage: 'waiting' }))).toEqual(['demo-p-2', 'demo-p-7']);
    expect(ids(s.rows(GULNARA, { doctorId: DEMO.staff.nuriya }))).toEqual(['demo-p-2', 'demo-p-5', 'demo-p-7']);
    expect(ids(s.rows(AIBEK, { mine: true }))).toEqual(['demo-p-1', 'demo-p-3', 'demo-p-4', 'demo-p-6']);
  });
});

describe('переписка', () => {
  const when = (t: number, days: number, hm = '11:00') => `${localDate(t + days * DAY)}T${hm}`;

  it('путь: ждём входа → вошёл → ждёт ответа → врач ответил → диагноз', () => {
    const { s, c } = fresh();
    const p = s.addPatient(NURIYA, { name: 'Новый', phone: '0700 000 009', doctorId: '', scanDate: '2026-12-01', studyUid: '1.2.3.4' });
    const PA = patient(p.id);
    expect(s.stage(NURIYA, p.id).stage).toBe('invited');
    expect(s.patientLogin(p.code.toLowerCase(), '+996 700 000 009')).toEqual({ ok: true, patientId: p.id });
    s.join(PA);
    expect(s.stage(NURIYA, p.id).stage).toBe('joined');
    s.send(PA, p.id, { kind: 'marks', marks: [{ fdi: 36, status: 'pain', sym: ['cold', 'cold'], text: 'болит' }] });
    expect(s.stage(NURIYA, p.id)).toEqual({ stage: 'waiting', waitSince: c.t });
    expect(s.thread(PA, p.id)[0]).toMatchObject({ kind: 'marks', marks: [{ sym: ['cold'] }] });
    expect(s.unread(NURIYA, p.id)).toBe(1);
    c.t += 1000;
    s.send(NURIYA, p.id, { kind: 'text', text: 'Посмотрю снимок' });
    expect(s.stage(NURIYA, p.id).stage).toBe('answered');
    expect(s.unread(NURIYA, p.id)).toBe(0);
    expect(s.unread(PA, p.id)).toBe(1);
    c.t += 1000;
    s.send(NURIYA, p.id, { kind: 'diagnosis', teeth: [36, 36, 99], dx: 'caries', plan: 'пломба', urgency: 'soon' });
    expect(s.latest(NURIYA, p.id, 'diagnosis')?.teeth).toEqual([36]); // повтор и несуществующий зуб убраны
    expect(s.stage(PA, p.id).stage).toBe('diagnosed');
    s.markRead(PA, p.id);
    expect(s.unread(PA, p.id)).toBe(0);
    c.t += 1000;
    s.send(PA, p.id, { kind: 'text', text: 'Спасибо' });
    expect(s.stage(NURIYA, p.id)).toEqual({ stage: 'waiting', waitSince: c.t });
  });

  it('сообщение собирается из известных полей: подделать автора, время или id нельзя', () => {
    const { s, c } = fresh();
    const m = s.send(AIBEK, 'demo-p-1', { kind: 'text', text: 'x', from: 'patient', by: DEMO.staff.nuriya, at: 0, id: 'zzz' } as never);
    expect(m).toMatchObject({ from: 'doctor', by: DEMO.staff.aibek, at: c.t });
    expect(m.id).not.toBe('zzz');
    const pm = s.send(P1, 'demo-p-1', { kind: 'text', text: 'y', from: 'doctor', by: DEMO.staff.aibek } as never);
    expect(pm.from).toBe('patient');
    expect('by' in pm).toBe(false);
  });

  it('пациент не ставит диагноз, врач не ставит отметки за пациента', () => {
    const { s } = fresh();
    expect(code(() => s.send(P1, 'demo-p-1', { kind: 'diagnosis', teeth: [11], dx: 'caries', plan: '', urgency: 'soon' } as never))).toBe('denied');
    expect(code(() => s.send(P1, 'demo-p-1', { kind: 'visit', when: '2027-01-10T10:00' } as never))).toBe('denied');
    expect(code(() => s.send(AIBEK, 'demo-p-1', { kind: 'marks', marks: [{ fdi: 11, status: 'pain', sym: [], text: '' }] } as never))).toBe('denied');
    expect(code(() => s.send(AIBEK, 'demo-p-1', { kind: 'event', event: 'reassigned', to: DEMO.staff.nuriya } as never))).toBe('denied');
  });

  it('пустое, длинное и неверное', () => {
    const { s } = fresh();
    expect(code(() => s.send(P1, 'demo-p-1', { kind: 'text', text: '   ' }))).toBe('message');
    expect(code(() => s.send(P1, 'demo-p-1', { kind: 'marks', marks: [] }))).toBe('message');
    expect(code(() => s.send(P1, 'demo-p-1', { kind: 'marks', marks: [{ fdi: 99, status: 'pain', sym: [], text: '' }] }))).toBe('message');
    expect(code(() => s.send(P1, 'demo-p-1', { kind: 'marks', marks: [{ fdi: 11, status: 'pain', sym: ['__proto__'], text: '' }] } as never))).toBe('message');
    expect(code(() => s.send(AIBEK, 'demo-p-1', { kind: 'diagnosis', teeth: [], dx: 'рак' as never, plan: '', urgency: 'soon' }))).toBe('message');
    const m = s.send(P1, 'demo-p-1', { kind: 'text', text: 'а'.repeat(10_000) });
    expect(m.kind === 'text' && m.text.length).toBe(LIMITS.text);
  });

  it('приём: время — в будущем и не дальше года; ответ — только пациент этого приёма', () => {
    const { s, c } = fresh();
    expect(code(() => s.send(AIBEK, 'demo-p-3', { kind: 'visit', when: when(c.t, -1) }))).toBe('when');
    expect(code(() => s.send(AIBEK, 'demo-p-3', { kind: 'visit', when: when(c.t, 400) }))).toBe('when');
    expect(code(() => s.send(AIBEK, 'demo-p-3', { kind: 'visit', when: 'завтра' }))).toBe('when');
    const v = s.send(AIBEK, 'demo-p-3', { kind: 'visit', when: when(c.t, 3) });
    expect(code(() => s.answerVisit(P1, v.id, true))).toBe('visit');
    expect(code(() => s.answerVisit(AIBEK, v.id, true))).toBe('denied');
    c.t += 1000;
    s.answerVisit(P3, v.id, true);
    expect(s.thread(AIBEK, 'demo-p-3').find((m) => m.id === v.id)).toMatchObject({ status: 'confirmed', updBy: 'patient', upd: c.t });
    expect(s.unread(AIBEK, 'demo-p-3')).toBe(1); // врач видит, что пациент ответил
    expect(code(() => s.answerVisit(P3, v.id, true))).toBe('visit');
    c.t += 1000;
    s.answerVisit(P3, v.id, false, ` ${'командировка '.repeat(40)}`);
    const d = s.thread(P3, 'demo-p-3').find((m) => m.id === v.id)!;
    expect(d).toMatchObject({ status: 'declined' });
    expect(d.kind === 'visit' && d.note.length).toBe(LIMITS.note);
    expect(code(() => s.answerVisit(P3, v.id, true))).toBe('visit');
  });

  it('приём отменяет и переносит только лечащий врач', () => {
    const { s, c } = fresh();
    const v1 = s.send(AIBEK, 'demo-p-3', { kind: 'visit', when: when(c.t, 2) });
    expect(code(() => s.cancelVisit(P3, v1.id))).toBe('visit');
    expect(code(() => s.cancelVisit(GULNARA, v1.id))).toBe('denied');
    const v2 = s.send(AIBEK, 'demo-p-3', { kind: 'visit', when: when(c.t, 5), replaces: v1.id });
    const th = s.thread(P3, 'demo-p-3');
    expect(th.find((m) => m.id === v1.id)).toMatchObject({ status: 'cancelled', updBy: 'doctor' });
    expect(th.find((m) => m.id === v2.id)).toMatchObject({ status: 'proposed' });
    const other = s.thread(AIBEK, 'demo-p-1').find((m) => m.kind === 'visit')!;
    expect(code(() => s.send(AIBEK, 'demo-p-3', { kind: 'visit', when: when(c.t, 6), replaces: other.id }))).toBe('visit');
    expect(code(() => s.send(AIBEK, 'demo-p-3', { kind: 'visit', when: when(c.t, 6), replaces: v1.id }))).toBe('visit'); // уже отменён
    s.cancelVisit(AIBEK, v2.id);
    expect(code(() => s.cancelVisit(AIBEK, v2.id))).toBe('visit');
    expect(s.appointments(P3).map((a) => a.status)).toEqual(['cancelled', 'cancelled']);
  });
});

describe('данные из хранилища — чужие', () => {
  it('мусор, старый формат и пустота — начинаем с демо-данных; старая база прототипа удаляется', () => {
    for (const raw of [null, '', '{', '[]', '{"v":2}', 'null', '{"v":1,"clinics":[]}']) {
      const db = parseDb(raw as string | null);
      expect(db === null || (db.clinics.length === 0 && db.patients.length === 0)).toBe(true);
    }
    const { m, b } = mem();
    m.set(DB_KEY, '{not json');
    m.set('jv:proto:v1', '{"v":1}');
    const s = new Store(b);
    expect(s.staffMe(AIBEK).c.id).toBe(DEMO_CLINIC);
    expect(m.has('jv:proto:v1')).toBe(false);
  });

  it('испорченные и подложенные записи отбрасываются по одной', () => {
    const db = seed(Date.now()) as unknown as Record<string, Record<string, unknown>[]>;
    const other = { id: 'evil-clinic', name: 'Чужая', city: '', address: '', phone: '+996555000001', hours: '', license: '', status: 'active', createdAt: 1 };
    const evilDoc = { id: 'evil-dr', clinicId: 'evil-clinic', name: 'Чужой', phone: '+996555000002', spec: '', doctor: true, admin: true, active: true, createdAt: 1, templates: [], notify: 'sms' };
    db.clinics.push(other);
    db.staff.push(evilDoc, { ...evilDoc, id: 'dup-phone', clinicId: DEMO_CLINIC, phone: '+996700000011' });
    const pat = (id: string, doctorId: string, extra: Record<string, unknown> = {}) => ({
      id, clinicId: DEMO_CLINIC, doctorId, name: 'x', phone: '+996700000077', code: 'JV-AAAA-AAAA', codeAt: 1, studyUid: '1.2', scanDate: '2026-01-01', createdAt: 1, notify: 'sms', ...extra,
    });
    db.patients.push(pat('bad-doc', 'evil-dr'), pat('not-doc', DEMO.staff.gulnara, { code: 'JV-BBBB-BBBB' }), pat('../x', DEMO.staff.aibek, { code: 'JV-CCCC-CCCC' }),
      pat('dup-code', DEMO.staff.aibek, { code: 'JV-7K3M-Q9XA' }));
    db.msgs.push(
      { id: 'x1', patientId: 'demo-p-1', from: 'doctor', at: 1, kind: 'html', text: '<img src=x onerror=alert(1)>' },
      { id: 'x2', patientId: 'demo-p-1', from: 'admin', at: 1, kind: 'text', text: 'а' },
      { id: 'x3', patientId: 'нет-такого', from: 'doctor', at: 1, kind: 'text', text: 'а' },
      { id: 'x4', patientId: 'demo-p-1', from: 'patient', at: 1, kind: 'marks', marks: [{ fdi: 99, status: 'pain', sym: [], text: '' }] },
      { id: 'x5', patientId: 'demo-p-1', from: 'doctor', at: 1, kind: 'visit', when: 'javascript:alert(1)', status: 'proposed', note: '' },
      { id: 'x6', patientId: 'demo-p-1', from: 'doctor', by: 'evil-dr', at: 1, kind: 'text', text: 'от чужого врача' },
      { id: 'x7', patientId: 'demo-p-1', from: 'doctor', at: 1, kind: 'event', event: 'reassigned', to: 'evil-dr' },
      { id: 'ok', patientId: 'demo-p-1', from: 'doctor', at: 1, kind: 'text', text: '<b>просто текст</b>' },
    );
    const back = parseDb(JSON.stringify(db))!;
    expect(back.msgs.map((m) => m.id).filter((i) => /^x\d$|^ok$/.test(i))).toEqual(['ok']);
    expect(back.patients.map((p) => p.id)).toEqual(['demo-p-1', 'demo-p-2', 'demo-p-3', 'demo-p-4', 'demo-p-5', 'demo-p-6', 'demo-p-7']);
    expect(back.staff.map((x) => x.id)).toEqual([DEMO.staff.aibek, DEMO.staff.nuriya, DEMO.staff.gulnara, 'demo-dr-3', 'demo-dr-4', 'demo-dr-5', 'evil-dr']);
  });

  it('в базу возвращаются только известные поля; прототип объектов не портится', () => {
    const db = seed(Date.now()) as unknown as { msgs: Record<string, unknown>[]; patients: Record<string, unknown>[]; read: Record<string, unknown> };
    db.msgs[0].junk = 'x'.repeat(100_000);
    db.patients[0].isAdmin = true;
    db.read['doctor:нет'] = 5;
    const raw = JSON.stringify(db).replace('"v":2', '"v":2,"__proto__":{"polluted":true}');
    const back = parseDb(raw)!;
    expect(JSON.stringify(back)).not.toContain('junk');
    expect(JSON.stringify(back)).not.toContain('isAdmin');
    expect(Object.keys(back.read).every((k) => /demo-p-[146]$/.test(k))).toBe(true);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('демо-данные проходят собственную проверку целиком', () => {
    const db = seed(Date.now());
    const back = parseDb(JSON.stringify(db))!;
    expect(back).toEqual(db);
  });

  it('хранилище переполнено: изменение откатывается, на экране нет того, чего нет в базе', () => {
    const { m, b } = mem();
    let full = false;
    const s = new Store({ ...b, set: (k, v) => { if (full) throw new DOMException('quota', 'QuotaExceededError'); m.set(k, v); } });
    const before = s.thread(P1, 'demo-p-1').length;
    full = true;
    expect(code(() => s.send(P1, 'demo-p-1', { kind: 'text', text: 'не влезет' }))).toBe('storage');
    expect(s.thread(P1, 'demo-p-1')).toHaveLength(before);
    expect(() => s.markRead(P4, 'demo-p-4')).not.toThrow(); // служебное — молча
  });
});
