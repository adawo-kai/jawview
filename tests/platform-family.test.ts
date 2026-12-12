// Кабинет пациента: итоги приёма, семья в одном кабинете, напоминания, список клиник.
// Главное — семья: в чужую карточку нельзя попасть одним телефоном, перебор кодов через
// «добавить в семью» считается вместе со входом, перевыпуск карточки убирает человека из семьи.
import { describe, expect, it } from 'vitest';
import { DEMO, DEMO_CLINIC, FormError, LIMITS, MAX_TRIES, Store, localDate, parseDb, seed, type Actor, type Backend } from '../src/platform/store';

const DAY = 86_400_000;
const mem = () => { const m = new Map<string, string>(); const b: Backend = { get: (k) => m.get(k) ?? null, set: (k, v) => void m.set(k, v), del: (k) => void m.delete(k) }; return { m, b }; };
const fresh = () => { const { m, b } = mem(); const c = { t: Date.parse('2026-12-11T09:00:00'), now: () => c.t }; return { m, b, c, s: new Store(b, c.now) }; };
const staff = (id: string): Actor => ({ t: 'staff', id });
const patient = (id: string): Actor => ({ t: 'patient', id });
const AIBEK = staff(DEMO.staff.aibek), GULNARA = staff(DEMO.staff.gulnara);
const P1 = patient('demo-p-1'), P4 = patient('demo-p-4'), CHILD = patient(DEMO.child.id);
const code = (f: () => unknown) => { try { f(); } catch (x) { return x instanceof FormError ? x.code : `не FormError: ${String(x)}`; } return 'ok'; };
const day = (t: number, d: number) => localDate(t + d * DAY);
/** Новый пациент Айбека с заданным телефоном */
const addPt = (s: Store, phone: string, name = 'Сын Мээрим') =>
  s.addPatient(AIBEK, { name, phone, studyUid: `1.2.3.${Math.floor(Math.random() * 1e9)}`, scanDate: '', doctorId: DEMO.staff.aibek });

describe('итоги приёма', () => {
  it('врач пишет, что сделали и что делать дома; пациент видит у себя', () => {
    const { s, c } = fresh();
    const m = s.send(AIBEK, 'demo-p-1', { kind: 'aftercare', done: '  Поставили пломбу на 36-й.  ', recs: 'Два часа не есть.', next: day(c.t, 180) });
    expect(m).toMatchObject({ kind: 'aftercare', from: 'doctor', by: DEMO.staff.aibek, done: 'Поставили пломбу на 36-й.', next: day(c.t, 180) });
    expect(s.thread(P1, 'demo-p-1').at(-1)?.id).toBe(m.id);
    expect(s.unread(P1, 'demo-p-1')).toBe(1);
    expect(s.latest(P1, 'demo-p-1', 'aftercare')?.id).toBe(m.id);
  });
  it('пусто, прошедшая дата или дальше двух лет — отказ; длинное обрезается', () => {
    const { s, c } = fresh();
    expect(code(() => s.send(AIBEK, 'demo-p-1', { kind: 'aftercare', done: '  ', recs: '' }))).toBe('after');
    expect(code(() => s.send(AIBEK, 'demo-p-1', { kind: 'aftercare', done: 'x', recs: '', next: day(c.t, -1) }))).toBe('next');
    expect(code(() => s.send(AIBEK, 'demo-p-1', { kind: 'aftercare', done: 'x', recs: '', next: day(c.t, 800) }))).toBe('next');
    expect(code(() => s.send(AIBEK, 'demo-p-1', { kind: 'aftercare', done: 'x', recs: '', next: 'через полгода' }))).toBe('next');
    const m = s.send(AIBEK, 'demo-p-1', { kind: 'aftercare', done: 'а'.repeat(5000), recs: '', next: day(c.t, 0) });
    expect(m.kind === 'aftercare' && m.done.length).toBe(LIMITS.plan);
    expect(m.kind === 'aftercare' && m.next).toBe(day(c.t, 0)); // сегодня — можно
    const n = s.send(AIBEK, 'demo-p-1', { kind: 'aftercare', done: '', recs: 'Только советы' });
    expect('next' in n).toBe(false);
  });
  it('пишет только лечащий врач: не пациент, не администратор без переписки', () => {
    const { s } = fresh();
    expect(code(() => s.send(P1, 'demo-p-1', { kind: 'aftercare', done: 'я сам', recs: '' } as never))).toBe('denied');
    expect(code(() => s.send(GULNARA, 'demo-p-1', { kind: 'aftercare', done: 'x', recs: '' }))).toBe('denied');
  });
  it('из хранилища: от пациента, пустые, с плохой датой — отбрасываются; лишние поля — тоже', () => {
    const db = seed(Date.parse('2026-12-11T09:00:00')) as unknown as { msgs: Record<string, unknown>[] };
    const base = { patientId: 'demo-p-1', at: 1, kind: 'aftercare' };
    db.msgs.push(
      { ...base, id: 'a1', from: 'patient', done: 'x', recs: '' },
      { ...base, id: 'a2', from: 'doctor', done: ' ', recs: '' },
      { ...base, id: 'a3', from: 'doctor', done: 'x', recs: '', next: '<script>' },
      { ...base, id: 'a4', from: 'doctor', done: 'x'.repeat(LIMITS.plan + 1), recs: '' },
      { ...base, id: 'ok', from: 'doctor', done: 'x', recs: 'y', next: '2027-06-01', html: '<img src=x>' },
    );
    const back = parseDb(JSON.stringify(db))!;
    const mine = back.msgs.filter((m) => /^a\d$|^ok$/.test(m.id));
    expect(mine.map((m) => m.id)).toEqual(['ok']);
    expect(JSON.stringify(mine[0])).not.toContain('html');
  });
});

describe('семья в одном кабинете', () => {
  it('в демо у Бакыта — дочь: имя, клиника, сколько нового; открытый — первым', () => {
    const { s } = fresh();
    expect(s.family(P1).map((x) => [x.id, x.current])).toEqual([['demo-p-1', true], [DEMO.child.id, false]]);
    expect(s.family(P1)[1]).toEqual({ id: DEMO.child.id, name: 'Алия Иванова', clinic: 'Демо-стоматология «Тиш»', unread: 0, current: false });
    // из кабинета дочери видно папу — это одна семья на одном телефоне
    expect(s.family(CHILD).map((x) => x.id)).toEqual([DEMO.child.id, 'demo-p-1']);
    expect(s.family(P4).map((x) => x.id)).toEqual(['demo-p-4']);
  });
  it('перейти можно только к своей семье', () => {
    const { s } = fresh();
    expect(s.switchFamily(P1, DEMO.child.id)).toBe(s.patientCodeAt(DEMO.child.id));
    expect(s.switchFamily(P1, 'demo-p-1')).toBe(s.patientCodeAt('demo-p-1'));
    expect(code(() => s.switchFamily(P1, 'demo-p-4'))).toBe('denied');
    expect(code(() => s.switchFamily(P1, 'нет-такого'))).toBe('denied');
    expect(code(() => s.switchFamily(AIBEK, DEMO.child.id))).toBe('denied');
    // кабинет дочери — её переписка, не папина
    expect(code(() => s.thread(CHILD, 'demo-p-1'))).toBe('denied');
    expect(s.thread(CHILD, DEMO.child.id).some((m) => m.kind === 'aftercare')).toBe(true);
  });
  it('добавить — кодом с карточки, и только карточку с тем же телефоном', () => {
    const { s } = fresh();
    const kid = addPt(s, '0700 000 004');
    const stranger = addPt(s, '0555 123 456', 'Чужой');
    expect(s.linkFamily(P4, stranger.code)).toMatchObject({ ok: false, reason: 'wrong' }); // чужой номер: ответ как на неверный код
    expect(s.linkFamily(P4, 'JV-7K3M-Q9XA')).toMatchObject({ ok: false, reason: 'wrong' }); // карточка Бакыта
    expect(s.linkFamily(P4, 'JV-R2XK-7PWD')).toEqual({ ok: false, reason: 'self' });
    expect(s.linkFamily(P4, 'не код')).toMatchObject({ ok: false, reason: 'format' });
    expect(s.linkFamily(P4, kid.code.toLowerCase().replace(/-/g, ' '))).toEqual({ ok: true, patientId: kid.id });
    expect(s.family(P4).map((x) => x.id)).toEqual(['demo-p-4', kid.id]);
    expect(s.patient(AIBEK, kid.id).joinedAt).toBeDefined(); // клиника видит, что карточкой пользуются
    // повторно — не дублируется
    s.linkFamily(P4, kid.code);
    expect(s.family(P4).map((x) => x.id)).toEqual(['demo-p-4', kid.id]);
  });
  it('перебор кодов через семью считается вместе со входом', () => {
    const { s } = fresh();
    for (let i = 0; i < MAX_TRIES - 1; i++) expect(s.linkFamily(P4, `JV-2222-22${String(i + 2).padStart(2, '2')}`)).toMatchObject({ reason: 'wrong' });
    expect(s.linkFamily(P4, 'JV-2222-2299')).toMatchObject({ ok: false, reason: 'locked' });
    // после блокировки и верный код семьи не принимается, и вход с этим телефоном закрыт
    const kid = addPt(s, '0700 000 004');
    expect(s.linkFamily(P4, kid.code)).toMatchObject({ ok: false, reason: 'locked' });
    expect(s.patientLogin('JV-R2XK-7PWD', '0700 000 004')).toMatchObject({ ok: false, reason: 'locked' });
  });
  it('новая карточка на тот же номер семью не видит, пока её не добавят', () => {
    const { s } = fresh();
    const other = addPt(s, '0700 000 001', 'Новая карточка');
    expect(s.family(patient(other.id)).map((x) => x.id)).toEqual([other.id]);
    expect(code(() => s.switchFamily(patient(other.id), 'demo-p-1'))).toBe('denied');
    s.linkFamily(P1, other.code);
    expect(s.family(patient(other.id)).map((x) => x.id).sort()).toEqual(['demo-p-1', other.id, DEMO.child.id].sort());
  });
  it('новый код карточки, смена телефона или клиника не работает — человек выпадает из семьи', () => {
    const { s } = fresh();
    s.reissueCode(AIBEK, DEMO.child.id);
    expect(s.family(P1).map((x) => x.id)).toEqual(['demo-p-1']);
    expect(code(() => s.switchFamily(P1, DEMO.child.id))).toBe('denied');
    const t = fresh();
    t.s.updatePatient(AIBEK, DEMO.child.id, { name: 'Алия Иванова', phone: '0700 000 099', scanDate: '' });
    expect(t.s.family(P1).map((x) => x.id)).toEqual(['demo-p-1']);
  });
  it('убрать можно любого, кроме себя; последний — и записи семьи нет', () => {
    const { s } = fresh();
    expect(code(() => s.unlinkFamily(P1, 'demo-p-1'))).toBe('denied');
    s.unlinkFamily(P1, DEMO.child.id);
    expect(s.family(P1).map((x) => x.id)).toEqual(['demo-p-1']);
    expect(s.db.fam[DEMO.child.phone]).toBeUndefined();
  });
  it('в семье не больше шести человек', () => {
    const { s } = fresh();
    const kids = Array.from({ length: LIMITS.family }, (_, i) => addPt(s, '0700 000 004', `Ребёнок ${i}`));
    const res = kids.map((k) => s.linkFamily(P4, k.code));
    expect(res.filter((r) => r.ok)).toHaveLength(LIMITS.family - 1);
    expect(res.at(-1)).toEqual({ ok: false, reason: 'full' });
    expect(s.family(P4)).toHaveLength(LIMITS.family);
  });
  it('из хранилища: чужие телефоны, неизвестные люди и повторы отбрасываются', () => {
    const now = Date.parse('2026-12-11T09:00:00');
    const db = seed(now) as unknown as { fam: Record<string, unknown> };
    db.fam['+996700000004'] = [{ pid: 'demo-p-1', cv: 1 }]; // Бакыт не на этом номере
    db.fam['не телефон'] = [{ pid: 'demo-p-4', cv: 1 }];
    db.fam['+996700000002'] = 'demo-p-2';
    (db.fam['+996700000001'] as unknown[]).push({ pid: 'demo-p-1', cv: 5 }, { pid: '../x', cv: 1 }, { pid: DEMO.child.id });
    const back = parseDb(JSON.stringify(db))!;
    expect(Object.keys(back.fam)).toEqual(['+996700000001']);
    expect(back.fam['+996700000001'].map((r) => r.pid)).toEqual(['demo-p-1', DEMO.child.id]);
    // база без семьи (старая) читается: семьи просто нет
    const old = seed(now) as unknown as Record<string, unknown>;
    delete old.fam;
    expect(parseDb(JSON.stringify(old))?.fam).toEqual({});
  });
});

describe('напоминания и список клиник', () => {
  it('пациент выбирает, за сколько напомнить о приёме; старая база — «за день»', () => {
    const { s } = fresh();
    expect(s.patientMe(P1).p.remind).toBe('day');
    s.updateProfile(P1, { remind: 'hours' });
    expect(s.patientMe(P1).p.remind).toBe('hours');
    expect(code(() => s.updateProfile(P1, { remind: 'week' }))).toBe('required');
    const db = seed(1) as unknown as { patients: Record<string, unknown>[] };
    delete db.patients[0].remind;
    db.patients[1].remind = '<x>';
    const back = parseDb(JSON.stringify(db))!;
    expect(back.patients.slice(0, 2).map((p) => p.remind)).toEqual(['day', 'day']);
  });
  it('страница клиник: только работающие, только то, что клиника и так показывает', () => {
    const { s } = fresh();
    const list = s.clinicsPublic();
    expect(list.map((c) => c.city)).toEqual(['Бишкек', 'Каракол', 'Ош']);
    expect(Object.keys(list[0]).sort()).toEqual(['address', 'city', 'hours', 'id', 'name', 'phone']);
    expect(list.find((c) => c.id === DEMO_CLINIC)?.name).toBe('Демо-стоматология «Тиш»');
    // новая клиника на проверке в списке не появляется
    s.registerClinic({ name: 'Новая', city: 'Ош', address: '', phone: '0555 00 00 01', hours: '', license: 'L', me: { name: 'Врач', phone: '0555 00 00 02', spec: '', doctor: true } });
    expect(s.clinicsPublic()).toHaveLength(3);
  });
});
