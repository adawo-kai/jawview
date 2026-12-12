// Кабинет пациента: итоги приёма, кабинет по номеру телефона (свои лечения у разных врачей и семья),
// заявки из поиска, направление к коллеге, WhatsApp клиники, напоминания, поиск клиник.
// Главное — в чужую карточку нельзя попасть одним телефоном: карточку добавляют кодом, заявкой или
// направлением; перебор кодов считается вместе со входом; перевыпуск карточки убирает её из кабинета.
import { describe, expect, it } from 'vitest';
import { DEMO, DEMO_CLINIC, FormError, LIMITS, MAX_TRIES, Store, localDate, parseDb, seed, type Actor, type Backend } from '../src/platform/store';

const DAY = 86_400_000;
const mem = () => { const m = new Map<string, string>(); const b: Backend = { get: (k) => m.get(k) ?? null, set: (k, v) => void m.set(k, v), del: (k) => void m.delete(k) }; return { m, b }; };
const fresh = () => { const { m, b } = mem(); const c = { t: Date.parse('2026-12-11T09:00:00'), now: () => c.t }; return { m, b, c, s: new Store(b, c.now) }; };
const staff = (id: string): Actor => ({ t: 'staff', id });
const patient = (id: string): Actor => ({ t: 'patient', id });
const AIBEK = staff(DEMO.staff.aibek), GULNARA = staff(DEMO.staff.gulnara), NURIYA = staff(DEMO.staff.nuriya);
const P1 = patient('demo-p-1');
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

describe('кабинет по номеру телефона', () => {
  const PH = DEMO.child.phone; // телефон Бакыта: он сам (два врача) и дочь
  const pids = (s: Store, phone: string = PH) => s.people(phone).map((x) => [x.name, x.items.map((i) => i.pid)]);
  it('в демо у Бакыта два лечения (терапевт и хирург) и дочь; свежие лечения сверху', () => {
    const { s } = fresh();
    expect(pids(s)).toEqual([['Бакыт Иванов', [DEMO.referral.id, 'demo-p-1']], ['Алия Иванова', [DEMO.child.id]]]);
    const t = s.people(PH)[0].items.find((x) => x.pid === 'demo-p-1')!;
    expect(t.doctor).toMatchObject({ name: 'Айбек Токтогулов', area: 'therapist' });
    expect(t.clinic.name).toBe('Демо-стоматология «Тиш»');
    expect(s.people('+996700000099')).toEqual([]);
  });
  it('добавить — кодом с карточки, и только карточку с тем же телефоном', () => {
    const { s } = fresh();
    const kid = addPt(s, '0700 000 004', 'Сын Мээрим');
    const stranger = addPt(s, '0700 000 077', 'Чужой');
    const P = '+996700000004';
    expect(s.linkCode(P, stranger.code)).toMatchObject({ ok: false, reason: 'wrong' });
    expect(s.linkCode(P, 'JV-7K3M-Q9XA')).toMatchObject({ ok: false, reason: 'wrong' });
    expect(s.linkCode(P, 'JV-R2XK-7PWD')).toEqual({ ok: false, reason: 'already', patientId: 'demo-p-4' });
    expect(s.linkCode(P, 'не код')).toMatchObject({ ok: false, reason: 'format' });
    expect(s.linkCode('не телефон', kid.code)).toMatchObject({ ok: false, reason: 'format' });
    expect(s.linkCode(P, kid.code.toLowerCase().replace(/-/g, ' '))).toEqual({ ok: true, patientId: kid.id });
    expect(pids(s, P)).toEqual([['Мээрим Асанова', ['demo-p-4']], ['Сын Мээрим', [kid.id]]]);
    expect(s.patientMe(patient(kid.id)).p.joinedAt).toBeDefined();
  });
  it('пустой кабинет: любой номер может войти, найти клинику и добавить карточку', () => {
    const { s } = fresh();
    const p = addPt(s, '0555 123 456', 'Новый');
    expect(s.people('+996555123456')).toEqual([]);
    expect(s.linkCode('+996555123456', p.code)).toMatchObject({ ok: true });
    expect(pids(s, '+996555123456')).toEqual([['Новый', [p.id]]]);
  });
  it('перебор кодов через кабинет считается вместе со входом', () => {
    const { s } = fresh();
    const kid = addPt(s, '0700 000 004');
    for (let i = 0; i < MAX_TRIES - 1; i++) expect(s.linkCode('+996700000004', `JV-2222-22${String(i + 2).padStart(2, '2')}`)).toMatchObject({ ok: false, reason: 'wrong' });
    expect(s.linkCode('+996700000004', 'JV-2222-2299')).toMatchObject({ ok: false, reason: 'locked' });
    expect(s.linkCode('+996700000004', kid.code)).toMatchObject({ ok: false, reason: 'locked' });
    expect(s.patientLogin('JV-R2XK-7PWD', '0700 000 004')).toMatchObject({ ok: false, reason: 'locked' });
  });
  it('новая карточка на тот же номер в кабинет сама не попадает', () => {
    const { s } = fresh();
    const other = addPt(s, '0700 000 001', 'Новый человек на номере Бакыта');
    expect(pids(s).flatMap((x) => x[1])).not.toContain(other.id);
    expect(s.cardOk(PH, other.id, other.codeAt)).toBe(false);
  });
  it('новый код карточки, смена телефона или клиника не работает — карточка выпадает', () => {
    const { s } = fresh();
    s.reissueCode(AIBEK, DEMO.child.id);
    expect(pids(s).map((x) => x[0])).toEqual(['Бакыт Иванов']);
    const t = fresh();
    t.s.updatePatient(AIBEK, 'demo-p-1', { name: 'Бакыт Иванов', phone: '0700 000 055', scanDate: '' });
    expect(pids(t.s)[0][1]).toEqual([DEMO.referral.id]);
  });
  it('убрать можно любую карточку; последняя — и записи кабинета нет', () => {
    const { s } = fresh();
    for (const id of ['demo-p-1', DEMO.referral.id, DEMO.child.id]) s.unlinkCard(PH, id);
    expect(s.people(PH)).toEqual([]);
    expect(s.db.acc[PH]).toBeUndefined();
  });
  it('в кабинете не больше LIMITS.cabinet карточек', () => {
    const { s } = fresh();
    const kids = Array.from({ length: LIMITS.cabinet }, (_, i) => addPt(s, '0700 000 004', `Ребёнок ${i}`));
    const res = kids.map((k) => s.linkCode('+996700000004', k.code));
    expect(res.filter((r) => r.ok)).toHaveLength(LIMITS.cabinet - 1);
    expect(res.at(-1)).toEqual({ ok: false, reason: 'full' });
  });
  it('из хранилища: чужие телефоны, неизвестные карточки и повторы отбрасываются', () => {
    const now = Date.parse('2026-12-11T09:00:00');
    const db = seed(now) as unknown as { acc: Record<string, unknown> };
    db.acc['+996700000004'] = [{ pid: 'demo-p-1', cv: 1 }];
    db.acc['не телефон'] = [{ pid: 'demo-p-4', cv: 1 }];
    db.acc['+996700000002'] = 'demo-p-2';
    (db.acc['+996700000001'] as unknown[]).push({ pid: 'demo-p-1', cv: 5 }, { pid: '../x', cv: 1 }, { pid: DEMO.child.id });
    const back = parseDb(JSON.stringify(db))!;
    expect(Object.keys(back.acc).sort()).toEqual(['+996700000001', '+996700000005']);
    expect(back.acc['+996700000001'].map((r) => r.pid)).toEqual(['demo-p-1', DEMO.referral.id, DEMO.child.id]);
  });
});

describe('заявки из поиска', () => {
  const NEW = '+996555000111';
  it('человек пишет в клинику; клиника принимает — карточка сразу в его кабинете, первое сообщение — заявка', () => {
    const { s } = fresh();
    const r = s.requestClinic(NEW, { clinicId: DEMO_CLINIC, name: 'Айпери', text: 'Ноет зуб по вечерам', doctorId: DEMO.staff.aibek, area: 'therapist' });
    expect(s.myRequests(NEW)).toMatchObject([{ id: r.id, status: 'new', clinic: 'Демо-стоматология «Тиш»', doctor: 'Айбек Токтогулов' }]);
    // врач видит заявки к себе и ни к кому; к коллеге — нет; администратор — все
    expect(s.requests(AIBEK).map((x) => x.id)).toContain(r.id);
    expect(s.requests(NURIYA).map((x) => x.id)).not.toContain(r.id);
    expect(s.requests(GULNARA).map((x) => x.id)).toContain(r.id);
    expect(code(() => s.acceptRequest(NURIYA, r.id, DEMO.staff.nuriya))).toBe('denied');
    // администратор назначает любого врача
    const p = s.acceptRequest(GULNARA, r.id, DEMO.staff.aibek);
    expect(p).toMatchObject({ doctorId: DEMO.staff.aibek, phone: NEW, studyUid: '', scanDate: '', notify: 'whatsapp' });
    expect(s.people(NEW)[0].items.map((x) => x.pid)).toEqual([p.id]);
    expect(s.thread(patient(p.id), p.id)).toMatchObject([{ from: 'patient', kind: 'text', text: 'Ноет зуб по вечерам' }]);
    expect(s.progress(patient(p.id), p.id)).toMatchObject({ noScan: true, turn: 'doctor' });
    expect(code(() => s.acceptRequest(AIBEK, r.id, DEMO.staff.aibek))).toBe('handled');
    // врач без прав администратора берёт заявку только к себе
    const r2 = s.requestClinic('+996555000222', { clinicId: DEMO_CLINIC, name: 'Канат', text: 'Удалить зуб' });
    expect(s.requests(NURIYA).map((x) => x.id)).toContain(r2.id);
    expect(s.acceptRequest(NURIYA, r2.id, DEMO.staff.aibek).doctorId).toBe(DEMO.staff.nuriya);
  });
  it('отказ с ответом; отмена своей; не больше трёх открытых и одной в клинику', () => {
    const { s } = fresh();
    const r = s.requestClinic(NEW, { clinicId: DEMO_CLINIC, name: 'Айпери', text: 'Вопрос' });
    expect(code(() => s.requestClinic(NEW, { clinicId: DEMO_CLINIC, name: 'Айпери', text: 'Ещё' }))).toBe('request');
    s.declineRequest(GULNARA, r.id, 'Такого врача у нас нет, позвоните');
    expect(s.myRequests(NEW)[0]).toMatchObject({ status: 'declined', note: 'Такого врача у нас нет, позвоните' });
    const a = s.requestClinic(NEW, { clinicId: 'demo-clinic-2', name: 'А', text: 'т' });
    s.requestClinic(NEW, { clinicId: 'demo-clinic-3', name: 'А', text: 'т' });
    s.requestClinic(NEW, { clinicId: DEMO_CLINIC, name: 'А', text: 'т' });
    expect(code(() => s.requestClinic(NEW, { clinicId: 'demo-clinic-4', name: 'А', text: 'т' }))).toBe('request');
    expect(code(() => s.cancelRequest('+996700000001', a.id))).toBe('denied');
    s.cancelRequest(NEW, a.id);
    expect(code(() => s.cancelRequest(NEW, a.id))).toBe('handled');
    expect(s.myRequests(NEW).find((x) => x.id === a.id)?.status).toBe('cancelled');
    expect(code(() => s.requestClinic(NEW, { clinicId: DEMO_CLINIC, name: '', text: 'т' }))).toBe('required');
    expect(code(() => s.requestClinic(NEW, { clinicId: 'нет', name: 'А', text: 'т' }))).toBe('clinic');
    expect(code(() => s.requestClinic(NEW, { clinicId: 'demo-clinic-2', name: 'А', text: 'т', doctorId: DEMO.staff.aibek }))).toBe('doctor');
  });
  it('поиск: специальности и врачи клиники, WhatsApp — без телефонов врачей', () => {
    const { s } = fresh();
    const list = s.clinicsPublic();
    expect(list.map((c) => c.id)).toEqual([DEMO_CLINIC, 'demo-clinic-4', 'demo-clinic-3', 'demo-clinic-2']);
    const tish = list[0];
    expect(tish).toMatchObject({ areas: ['therapist', 'surgeon'], wa: true });
    expect(tish.doctors.map((d) => d.name)).toEqual(['Айбек Токтогулов', 'Нурия Абдыкадырова']);
    expect(JSON.stringify(tish.doctors)).not.toContain('+996');
    expect(list[1]).toMatchObject({ areas: ['maxfac'], wa: false });
  });
});

describe('направление к коллеге и WhatsApp клиники', () => {
  it('терапевт направляет к хирургу: второе лечение, тот же снимок, сразу в кабинетах', () => {
    const { s } = fresh();
    const q = s.refer(AIBEK, 'demo-p-4', DEMO.staff.nuriya);
    expect(q).toMatchObject({ doctorId: DEMO.staff.nuriya, of: 'demo-p-4', phone: '+996700000004', studyUid: 'demo-study-demo-p-4' });
    expect(s.people('+996700000004')[0].items.map((x) => x.pid).sort()).toEqual(['demo-p-4', q.id].sort());
    expect(s.thread(AIBEK, 'demo-p-4').at(-1)).toMatchObject({ kind: 'event', event: 'referred', to: DEMO.staff.nuriya });
    expect(s.line(AIBEK, 'demo-p-4').map((x) => x.doctor?.name)).toEqual(['Айбек Токтогулов', 'Нурия Абдыкадырова']);
    // второй раз к тому же врачу — нет; чужой врач — нет; не свой пациент — нет
    expect(code(() => s.refer(AIBEK, 'demo-p-4', DEMO.staff.nuriya))).toBe('doctor');
    expect(code(() => s.refer(AIBEK, 'demo-p-4', 'demo-dr-3'))).toBe('doctor');
    expect(code(() => s.refer(NURIYA, 'demo-p-3', DEMO.staff.aibek))).toBe('denied');
  });
  it('WhatsApp: сообщения врача помечены, ответ из WhatsApp ложится в свежую переписку номера', () => {
    const { s } = fresh();
    const m = s.send(AIBEK, 'demo-p-1', { kind: 'text', text: 'Ждём вас в понедельник' });
    expect(m.via).toBe('wa'); // Бакыт выбрал WhatsApp, клиника подключила
    expect(s.send(AIBEK, 'demo-p-4', { kind: 'text', text: 'Мээрим выбрала SMS' }).via).toBeUndefined();
    const pid = s.waInbound(DEMO_CLINIC, '0700 000 001', 'Спасибо, приду');
    expect(pid).toBe('demo-p-1');
    expect(s.thread(AIBEK, 'demo-p-1').at(-1)).toMatchObject({ from: 'patient', text: 'Спасибо, приду', via: 'wa' });
    expect(s.waInbound(DEMO_CLINIC, '0700 999 999', 'кто это')).toBeNull();
    expect(s.waInbound('demo-clinic-2', '0700 000 001', 'нет WhatsApp')).toBeNull();
    expect(code(() => s.connectWhatsApp(AIBEK, '0700 000 100'))).toBe('ok'); // Айбек — администратор
    expect(code(() => s.connectWhatsApp(NURIYA, '0700 000 100'))).toBe('denied');
    // пациент без WhatsApp в уведомлениях написал из WhatsApp — ответ врача уходит туда же
    expect(s.send(AIBEK, 'demo-p-4', { kind: 'text', text: 'Мимо WhatsApp' }).via).toBeUndefined();
    expect(s.waInbound(DEMO_CLINIC, '+996700000004', 'Можно в 16:00?')).toBe('demo-p-4');
    expect(s.send(AIBEK, 'demo-p-4', { kind: 'text', text: 'Да, в 16:00' }).via).toBe('wa');
    s.disconnectWhatsApp(GULNARA);
    expect(s.send(AIBEK, 'demo-p-1', { kind: 'text', text: 'Без WhatsApp' }).via).toBeUndefined();
  });
  it('маршрут: у Бакыта — приём подтверждён; у Нурии — пациент ждёт ответа; Мээрим — её ход', () => {
    const { s } = fresh();
    const p1 = s.progress(patient('demo-p-1'), 'demo-p-1');
    expect(p1.st.map((x) => x.state)).toEqual(['done', 'done', 'done', 'now', 'next']);
    expect(p1).toMatchObject({ turn: 'none', visit: { status: 'confirmed' } }); // ждём дня приёма; чистка полгода назад не в счёт
    expect(s.progress(NURIYA, DEMO.referral.id).turn).toBe('doctor');
    expect(s.progress(GULNARA, 'demo-p-4')).toMatchObject({ turn: 'patient', visit: { status: 'proposed' } });
    expect(s.progress(patient(DEMO.child.id), DEMO.child.id).st.map((x) => x.state)).toEqual(['done', 'done', 'done', 'done', 'done']);
    expect(code(() => s.progress(patient('demo-p-1'), 'demo-p-4'))).toBe('denied');
  });
  it('маршрут: даты шагов идут по порядку, даже если пациент написал уже после диагноза', () => {
    const { s } = fresh();
    for (const pid of ['demo-p-1', DEMO.referral.id, 'demo-p-4', DEMO.child.id]) {
      const dates = s.progress(patient(pid), pid).st.flatMap((x) => (x.at !== undefined ? [x.at] : []));
      expect(dates).toEqual([...dates].sort((x, y) => x - y));
    }
    // у направленной карточки диагноз раньше первого письма пациента — у шага «где болит» даты нет
    const ref = s.progress(patient(DEMO.referral.id), DEMO.referral.id).st;
    expect(ref.find((x) => x.key === 'marks')).toMatchObject({ state: 'done' });
    expect(ref.find((x) => x.key === 'dx')?.at).toBeTypeOf('number');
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
});
