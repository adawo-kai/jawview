// Платформа Jawview (прототип): клиника и пациент. Здесь «сервер» — данные, проверки и права.
//
// Настоящего сервера пока нет: данные лежат в localStorage этого браузера. Так прототип работает
// без сети (CSP сайта запрещает любые запросы), а приложение клиники и кабинет пациента, открытые
// в двух окнах, видят изменения друг друга сразу (событие storage).
//
// Но устроено всё так, как будет на сервере: каждый вызов получает «кто спрашивает» (Actor)
// и сам проверяет права. Интерфейс не может показать или изменить то, что человеку не положено.
//  • Пациент видит только себя, свою переписку и имя со специальностью своего врача.
//  • Врач — своих пациентов и переписку с ними.
//  • Администратор — всех пациентов клиники, команду и приёмы, но не переписку: она между
//    пациентом и лечащим врачом. Нужно ответить вместо врача — администратор передаёт пациента.
//  • Отключённый сотрудник и сотрудник другой клиники не видят ничего.
//
// Всё, что читается из хранилища, проверяется (parseDb): данные могли испортиться или быть
// подменены, а показываем мы их людям. Выводятся они только как текст (dom.ts).

export type MarkStatus = 'pain' | 'question' | 'planned' | 'treated' | 'missing' | 'note';
export const MARK_STATUSES: readonly MarkStatus[] = ['pain', 'question', 'planned', 'treated', 'missing', 'note'];
export const SYMPTOMS = ['cold', 'hot', 'bite', 'ache', 'gum', 'loose'] as const;
export type Symptom = (typeof SYMPTOMS)[number];
export const DIAGNOSES = ['caries', 'pulpitis', 'periodontitis', 'impacted', 'gingivitis', 'healthy', 'other'] as const;
export type Diagnosis = (typeof DIAGNOSES)[number];
export type Urgency = 'urgent' | 'soon' | 'planned';
export const URGENCIES: readonly Urgency[] = ['urgent', 'soon', 'planned'];
export type VisitStatus = 'proposed' | 'confirmed' | 'declined' | 'cancelled';
export const VISIT_STATUSES: readonly VisitStatus[] = ['proposed', 'confirmed', 'declined', 'cancelled'];
export const PATIENT_NOTIFY = ['sms', 'whatsapp', 'none'] as const;
export type PatientNotify = (typeof PATIENT_NOTIFY)[number];
export const STAFF_NOTIFY = ['sms', 'none'] as const;
/** За сколько напомнить пациенту о приёме: сигнал в календаре (и SMS, когда будет сервер) */
export const REMINDERS = ['day', 'hours', 'none'] as const;
export type Remind = (typeof REMINDERS)[number];
export type StaffNotify = (typeof STAFF_NOTIFY)[number];
/** Где пациент в пути — порядок важности для клиники */
export type Stage = 'waiting' | 'invited' | 'joined' | 'answered' | 'diagnosed';
export const STAGES: readonly Stage[] = ['waiting', 'invited', 'joined', 'answered', 'diagnosed'];

export interface Clinic {
  id: string; name: string; city: string; address: string; phone: string; hours: string; license: string;
  status: 'review' | 'active'; createdAt: number;
}
export interface Staff {
  id: string; clinicId: string; name: string; phone: string; spec: string;
  /** Принимает пациентов */
  doctor: boolean;
  /** Управляет клиникой: команда, пациенты, профиль клиники */
  admin: boolean;
  active: boolean; createdAt: number;
  /** Быстрые ответы врача */
  templates: string[];
  notify: StaffNotify;
}
export interface Patient {
  id: string; clinicId: string; doctorId: string; name: string; phone: string;
  /** Код с карточки, которую клиника кладёт к флешке */
  code: string;
  /** Когда выдан код: сеансы, начатые раньше, недействительны */
  codeAt: number;
  /** Номер исследования из DICOM — по нему отметки пациента ложатся на копию снимка у врача */
  studyUid: string;
  scanDate: string; createdAt: number; joinedAt?: number;
  notify: PatientNotify;
  remind: Remind;
}
export interface Mark { fdi: number; status: MarkStatus; sym: Symptom[]; text: string }
interface MsgBase {
  id: string; patientId: string; from: 'patient' | 'doctor'; at: number;
  /** Кто из сотрудников написал (врач, который вёл пациента тогда) */
  by?: string;
}
type DistOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type Msg =
  | (MsgBase & { kind: 'text'; text: string })
  | (MsgBase & { kind: 'marks'; marks: Mark[] })
  | (MsgBase & { kind: 'diagnosis'; teeth: number[]; dx: Diagnosis; plan: string; urgency: Urgency })
  | (MsgBase & { kind: 'visit'; when: string; status: VisitStatus; note: string; upd?: number; updBy?: 'patient' | 'doctor' })
  | (MsgBase & { kind: 'event'; event: 'reassigned'; to: string })
  /** Итоги приёма: что сделали, что делать дома, когда прийти на следующий осмотр (YYYY-MM-DD) */
  | (MsgBase & { kind: 'aftercare'; done: string; recs: string; next?: string });
export type MsgBody = DistOmit<Msg, keyof MsgBase>;
/** Что может отправить пациент */
export type PatientBody = { kind: 'text'; text: string } | { kind: 'marks'; marks: Mark[] };
/** Что может отправить врач */
export type DoctorBody =
  | { kind: 'text'; text: string }
  | { kind: 'diagnosis'; teeth: number[]; dx: Diagnosis; plan: string; urgency: Urgency }
  | { kind: 'visit'; when: string; replaces?: string }
  | { kind: 'aftercare'; done: string; recs: string; next?: string };

export interface Db {
  v: 2;
  clinics: Clinic[]; staff: Staff[]; patients: Patient[]; msgs: Msg[];
  /** До какого момента прочитана переписка: `${'doctor'|'patient'}:${patientId}` */
  read: Record<string, number>;
  /** Неверные попытки входа: `c:<код>` и `p:<телефон>`; at — когда была последняя */
  fails: Record<string, { n: number; until: number; at: number }>;
  /** Сколько SMS-кодов запрошено на номер с начала окна since */
  sms: Record<string, { n: number; since: number }>;
  /**
   * Семья в одном кабинете: по телефону — пациенты, чью карточку владелец номера уже показал
   * (код с карточки). cv — «версия» кода: перевыпуск карточки убирает человека из семьи.
   */
  fam: Record<string, { pid: string; cv: number }[]>;
}

/** Кто спрашивает: каждый вызов «сервера» получает его и проверяет права */
export type Actor = { t: 'staff'; id: string } | { t: 'patient'; id: string };
/** Сотрудник глазами пациента: только имя и специальность */
export interface DoctorCard { id: string; name: string; spec: string }
export interface Row {
  p: Patient; stage: Stage; unread: number;
  /** Последнее событие у пациента: для сортировки */
  last: number;
  /** С какого момента пациент ждёт ответа */
  waitSince?: number;
  /** Отметки последнего письма — только лечащему врачу */
  marks?: Map<number, MarkStatus>;
  doctor?: Staff;
}
export interface Appt { id: string; patientId: string; doctorId: string; when: string; at: number; status: VisitStatus; note: string }

export const DB_KEY = 'jv:proto:v2';
const OLD_KEYS = ['jv:proto:v1'];
export const LIMITS = {
  name: 80, short: 120, spec: 80, hours: 120, license: 80, text: 2000, plan: 1000, note: 300, marks: 32,
  msgs: 3000, patients: 500, clinics: 50, staff: 300, staffPerClinic: 50, fails: 300, sms: 300, templates: 12, template: 500,
  /** людей в одном семейном кабинете и телефонов с семьёй */
  family: 6, fam: 300,
} as const;
export const MAX_TRIES = 5;
export const LOCK_MS = 60_000;
/** Счётчик ошибок забывается, если ошибок не было столько времени */
export const FAIL_WINDOW = 15 * 60_000;
export const SMS_MAX = 3;
export const SMS_WINDOW = 10 * 60_000;
const DAY = 86_400_000;

export type ErrCode =
  | 'required' | 'phone' | 'phoneTaken' | 'doctor' | 'clinic' | 'full' | 'patient' | 'message' | 'storage' | 'study'
  | 'denied' | 'lastAdmin' | 'self' | 'hasPatients' | 'role' | 'visit' | 'when' | 'phoneOwn' | 'after' | 'next';
export class FormError extends Error {
  constructor(public code: ErrCode) { super(code); }
}

// ---------- Проверка того, что лежит в хранилище ----------
const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const str = (x: unknown, max: number): x is string => typeof x === 'string' && x.length <= max;
const full = (x: unknown, max: number): x is string => str(x, max) && x.trim().length > 0;
const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const bool = (x: unknown): x is boolean => typeof x === 'boolean';
export const isId = (x: unknown): x is string => typeof x === 'string' && /^[a-z0-9-]{1,40}$/i.test(x);
export const isFdi = (x: unknown): x is number => num(x) && Number.isInteger(x) && [1, 2, 3, 4].includes(Math.floor(x / 10)) && x % 10 >= 1 && x % 10 <= 8;
const oneOf = <T extends string>(list: readonly T[], x: unknown): x is T => typeof x === 'string' && (list as readonly string[]).includes(x);
const PHONE_RE = /^\+996[1-9]\d{8}$/;
const phoneOk = (x: unknown): x is string => typeof x === 'string' && PHONE_RE.test(x);
const CODE_RE = /^JV-[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/;
const STUDY_RE = /^[\w.-]{1,128}$/;
const dateOk = (x: unknown): x is string => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x) && !Number.isNaN(Date.parse(x));
/** Время приёма — как его даёт поле datetime-local: «2026-12-13T10:30», местное */
const whenOk = (x: unknown): x is string => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(x) && !Number.isNaN(Date.parse(x));

function validMark(x: unknown): x is Mark {
  return isObj(x) && isFdi(x.fdi) && oneOf(MARK_STATUSES, x.status) && Array.isArray(x.sym) && x.sym.length <= SYMPTOMS.length
    && x.sym.every((s) => oneOf(SYMPTOMS, s)) && str(x.text, LIMITS.text);
}
function validMsg(x: unknown): x is Msg {
  if (!isObj(x) || !isId(x.id) || !isId(x.patientId) || !(x.from === 'patient' || x.from === 'doctor') || !num(x.at)) return false;
  if (x.by !== undefined && !isId(x.by)) return false;
  switch (x.kind) {
    case 'text': return full(x.text, LIMITS.text);
    case 'marks': return Array.isArray(x.marks) && x.marks.length >= 1 && x.marks.length <= LIMITS.marks && x.marks.every(validMark);
    case 'diagnosis': return Array.isArray(x.teeth) && x.teeth.length <= 32 && x.teeth.every(isFdi) && oneOf(DIAGNOSES, x.dx) && str(x.plan, LIMITS.plan) && oneOf(URGENCIES, x.urgency);
    case 'visit': return whenOk(x.when) && oneOf(VISIT_STATUSES, x.status) && str(x.note, LIMITS.note)
      && (x.upd === undefined || num(x.upd)) && (x.updBy === undefined || x.updBy === 'patient' || x.updBy === 'doctor');
    case 'event': return x.event === 'reassigned' && isId(x.to);
    case 'aftercare': return x.from === 'doctor' && str(x.done, LIMITS.plan) && str(x.recs, LIMITS.plan) && (full(x.done, LIMITS.plan) || full(x.recs, LIMITS.plan))
      && (x.next === undefined || dateOk(x.next));
    default: return false;
  }
}
const validClinic = (x: unknown): x is Clinic => isObj(x) && isId(x.id) && full(x.name, LIMITS.name) && str(x.city, LIMITS.name) && str(x.address, LIMITS.short)
  && phoneOk(x.phone) && str(x.hours, LIMITS.hours) && str(x.license, LIMITS.license) && (x.status === 'review' || x.status === 'active') && num(x.createdAt);
const validStaff = (x: unknown): x is Staff => isObj(x) && isId(x.id) && isId(x.clinicId) && full(x.name, LIMITS.name) && phoneOk(x.phone) && str(x.spec, LIMITS.spec)
  && bool(x.doctor) && bool(x.admin) && bool(x.active) && num(x.createdAt) && oneOf(STAFF_NOTIFY, x.notify)
  && Array.isArray(x.templates) && x.templates.length <= LIMITS.templates && x.templates.every((s) => full(s, LIMITS.template));
const validPatient = (x: unknown): x is Patient => isObj(x) && isId(x.id) && isId(x.clinicId) && isId(x.doctorId) && full(x.name, LIMITS.name) && phoneOk(x.phone)
  && typeof x.code === 'string' && CODE_RE.test(x.code) && num(x.codeAt) && typeof x.studyUid === 'string' && STUDY_RE.test(x.studyUid)
  && dateOk(x.scanDate) && num(x.createdAt) && (x.joinedAt === undefined || num(x.joinedAt)) && oneOf(PATIENT_NOTIFY, x.notify);

// Запись из хранилища собирается заново только из известных полей: лишнее (100 КБ «мусора»
// в сообщении, __proto__) в базу не возвращается и пределы LIMITS не обходит
const pickMark = (m: Mark): Mark => ({ fdi: m.fdi, status: m.status, sym: [...m.sym], text: m.text });
function pickMsg(m: Msg): Msg {
  const b = { id: m.id, patientId: m.patientId, from: m.from, at: m.at, ...(m.by !== undefined ? { by: m.by } : {}) };
  switch (m.kind) {
    case 'text': return { ...b, kind: 'text', text: m.text };
    case 'marks': return { ...b, kind: 'marks', marks: m.marks.map(pickMark) };
    case 'diagnosis': return { ...b, kind: 'diagnosis', teeth: [...m.teeth], dx: m.dx, plan: m.plan, urgency: m.urgency };
    case 'visit': return { ...b, kind: 'visit', when: m.when, status: m.status, note: m.note, ...(m.upd !== undefined ? { upd: m.upd } : {}), ...(m.updBy !== undefined ? { updBy: m.updBy } : {}) };
    case 'event': return { ...b, kind: 'event', event: m.event, to: m.to };
    case 'aftercare': return { ...b, kind: 'aftercare', done: m.done, recs: m.recs, ...(m.next !== undefined ? { next: m.next } : {}) };
  }
}
const pickClinic = (c: Clinic): Clinic => ({ id: c.id, name: c.name, city: c.city, address: c.address, phone: c.phone, hours: c.hours, license: c.license, status: c.status, createdAt: c.createdAt });
const pickStaff = (s: Staff): Staff => ({ id: s.id, clinicId: s.clinicId, name: s.name, phone: s.phone, spec: s.spec, doctor: s.doctor, admin: s.admin, active: s.active, createdAt: s.createdAt, templates: [...s.templates], notify: s.notify });
const pickPatient = (p: Patient): Patient => ({
  id: p.id, clinicId: p.clinicId, doctorId: p.doctorId, name: p.name, phone: p.phone, code: p.code, codeAt: p.codeAt, studyUid: p.studyUid,
  scanDate: p.scanDate, createdAt: p.createdAt, ...(p.joinedAt !== undefined ? { joinedAt: p.joinedAt } : {}), notify: p.notify,
  // база до напоминаний: по умолчанию — за день
  remind: oneOf(REMINDERS, p.remind) ? p.remind : 'day',
});

/** Разобрать сохранённую базу. Испорченные записи отбрасываются по одной, а не вся база */
export function parseDb(raw: string | null): Db | null {
  if (!raw) return null;
  let x: unknown;
  try { x = JSON.parse(raw); } catch { return null; }
  if (!isObj(x) || x.v !== 2) return null;
  const arr = (a: unknown): unknown[] => (Array.isArray(a) ? a : []);
  const once = <T>(key: (r: T) => string) => { const seen = new Set<string>(); return (r: T) => !seen.has(key(r)) && !!seen.add(key(r)); };

  const clinics = arr(x.clinics).slice(0, LIMITS.clinics).filter(validClinic).map(pickClinic).filter(once((c) => c.id));
  const clinicIds = new Set(clinics.map((c) => c.id));
  // телефон сотрудника — его вход: двух сотрудников с одним номером быть не может
  const staff = arr(x.staff).slice(0, LIMITS.staff).filter(validStaff).map(pickStaff)
    .filter((s) => clinicIds.has(s.clinicId)).filter(once((s) => s.id)).filter(once((s) => s.phone));
  const staffById = new Map(staff.map((s) => [s.id, s]));
  const patients = arr(x.patients).slice(0, LIMITS.patients).filter(validPatient).map(pickPatient)
    .filter((p) => { const d = staffById.get(p.doctorId); return clinicIds.has(p.clinicId) && !!d && d.clinicId === p.clinicId && d.doctor; })
    .filter(once((p) => p.id)).filter(once((p) => p.code));
  const pById = new Map(patients.map((p) => [p.id, p]));
  const sameClinic = (sid: string, p: Patient) => staffById.get(sid)?.clinicId === p.clinicId;
  const msgs = arr(x.msgs).slice(-LIMITS.msgs).filter(validMsg).map(pickMsg).filter(once((m) => m.id)).filter((m) => {
    const p = pById.get(m.patientId);
    if (!p) return false;
    if (m.by !== undefined && !sameClinic(m.by, p)) return false;
    return m.kind !== 'event' || sameClinic(m.to, p);
  });
  const read: Db['read'] = {};
  if (isObj(x.read)) for (const [k, v] of Object.entries(x.read)) if (/^(doctor|patient):[a-z0-9-]{1,40}$/i.test(k) && pById.has(k.split(':')[1]) && num(v)) read[k] = v;
  const fails: Db['fails'] = {};
  if (isObj(x.fails)) for (const [k, v] of Object.entries(x.fails).slice(-LIMITS.fails)) {
    if (/^(c:[2-9A-HJKMNP-Z]{8}|p:\+996[1-9]\d{8})$/.test(k) && isObj(v) && num(v.n) && num(v.until)) fails[k] = { n: v.n, until: v.until, at: num(v.at) ? v.at : 0 };
  }
  const sms: Db['sms'] = {};
  if (isObj(x.sms)) for (const [k, v] of Object.entries(x.sms).slice(-LIMITS.sms)) if (phoneOk(k) && isObj(v) && num(v.n) && num(v.since)) sms[k] = { n: v.n, since: v.since };
  // семья: только пациенты, у которых записан именно этот телефон
  const fam: Db['fam'] = {};
  if (isObj(x.fam)) for (const [k, v] of Object.entries(x.fam).slice(0, LIMITS.fam)) {
    if (!phoneOk(k) || !Array.isArray(v)) continue;
    const list = v.filter((r): r is { pid: string; cv: number } => isObj(r) && isId(r.pid) && num(r.cv) && pById.get(r.pid)?.phone === k)
      .filter(once((r) => r.pid)).slice(0, LIMITS.family).map((r) => ({ pid: r.pid, cv: r.cv }));
    if (list.length) fam[k] = list;
  }
  return { v: 2, clinics, staff, patients, msgs, read, fails, sms, fam };
}

// ---------- Коды, телефоны, идентификаторы ----------
// Без похожих символов (0/O, 1/I/L): код переписывают с карточки руками
const CODE_ABC = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
function randomChars(n: number, abc: string): string {
  // отбрасываем значения, которые дали бы перекос распределения
  const out: string[] = [];
  const lim = 256 - (256 % abc.length);
  const buf = new Uint8Array(n * 2);
  while (out.length < n) {
    crypto.getRandomValues(buf);
    for (const b of buf) if (b < lim && out.length < n) out.push(abc[b % abc.length]);
  }
  return out.join('');
}
export const newId = () => randomChars(12, 'abcdefghijklmnopqrstuvwxyz0123456789');
export function newCode(taken: Iterable<string> = []): string {
  const used = new Set(taken);
  for (;;) { const c = `JV-${randomChars(4, CODE_ABC)}-${randomChars(4, CODE_ABC)}`; if (!used.has(c)) return c; }
}
/** «jv 7k3m q9xa», «JV-7K3M-Q9XA» → «7K3MQ9XA»; не похоже на код — null */
export function normCode(s: string): string | null {
  const all = s.toUpperCase().replace(/[^A-Z0-9]/g, '');
  // «JV» — префикс, только если всего 10 знаков: сам код тоже может начинаться на JV
  const c = all.length === 10 && all.startsWith('JV') ? all.slice(2) : all;
  return c.length === 8 && [...c].every((ch) => CODE_ABC.includes(ch)) ? c : null;
}
/** Телефон Кыргызстана: «0700 12 34 56», «+996 700 123 456» → «+996700123456»; иначе null */
export function normPhone(s: string): string | null {
  const d = s.replace(/[^\d+]/g, '');
  const m = /^(?:\+?996|0)?([1-9]\d{8})$/.exec(d); // после 996 номер не начинается с 0
  return m ? `+996${m[1]}` : null;
}
export const fmtPhone = (p: string) => p.replace(/^\+996(\d{3})(\d{3})(\d{3})$/, '+996 $1 $2 $3');
/** Телефон в списках: последние цифры видны, остальное скрыто */
export const maskPhone = (p: string) => p.replace(/^\+996(\d{3})\d{3}(\d{3})$/, '+996 $1 ••• $2');
export const clip = (s: string, max: number) => String(s ?? '').trim().slice(0, max);
const need = (s: string, max: number) => { const v = clip(s, max); if (!v) throw new FormError('required'); return v; };
const phoneOf = (s: string) => { const p = normPhone(String(s ?? '')); if (!p) throw new FormError('phone'); return p; };
/** Сегодняшняя дата по местному времени: «2026-12-11» */
export const localDate = (t: number) => new Date(t - new Date(t).getTimezoneOffset() * 60_000).toISOString().slice(0, 10);

// ---------- Хранилище ----------
export interface Backend { get(k: string): string | null; set(k: string, v: string): void; del(k: string): void }
export const browserBackend = (s: Storage): Backend => ({ get: (k) => s.getItem(k), set: (k, v) => s.setItem(k, v), del: (k) => s.removeItem(k) });

export type LoginResult = { ok: true; patientId: string } | { ok: false; reason: 'format' | 'wrong' | 'locked'; wait?: number };
/** Добавить члена семьи: как вход по карточке, плюс «это ваша же карточка» и «семья полная» */
export type LinkResult = LoginResult | { ok: false; reason: 'self' | 'full' };
export type StaffLookup = { ok: false; reason: 'format' } | { ok: true; phone: string; staffId: string | null };

export class Store {
  db: Db;
  /** Переписка по пациентам, по времени; сбрасывается при любом изменении */
  private idx: Map<string, Msg[]> | null = null;

  constructor(private back: Backend, private now: () => number = Date.now) {
    let raw: string | null = null;
    try { raw = back.get(DB_KEY); } catch { /* хранилище недоступно — работаем в памяти */ }
    const parsed = parseDb(raw);
    this.db = parsed ?? seed(now());
    if (!parsed) {
      // старый формат прототипа — выдуманные данные, их место занимает новая база
      for (const k of OLD_KEYS) try { back.del(k); } catch { /* ignore */ }
      this.trySave();
    }
  }
  /** Перечитать (другое окно что-то изменило) */
  reload() {
    let raw: string | null = null;
    try { raw = this.back.get(DB_KEY); } catch { /* ignore */ }
    this.db = parseDb(raw) ?? seed(this.now());
    this.idx = null;
  }
  /**
   * Записать базу. Не поместилось (хранилище общее с 3D-просмотрщиком и переполнено) — изменения
   * в памяти откатываются к последнему сохранённому и бросается FormError('storage'): на экране
   * не должно быть того, чего нет в базе.
   */
  save() {
    this.idx = null;
    try { this.back.set(DB_KEY, JSON.stringify(this.db)); } catch { this.reload(); throw new FormError('storage'); }
  }
  /** Сохранить, если получится: для служебных отметок (прочитано), которые не жалко потерять */
  private trySave() { try { this.save(); } catch { /* не страшно */ } }
  reset() { this.db = seed(this.now()); this.save(); }

  // ---------- внутреннее ----------
  private clinicById(id?: string) { return id ? this.db.clinics.find((c) => c.id === id) : undefined; }
  private staffById(id?: string) { return id ? this.db.staff.find((s) => s.id === id) : undefined; }
  private patientById(id?: string) { return id ? this.db.patients.find((p) => p.id === id) : undefined; }
  private msgsOf(pid: string): Msg[] {
    if (!this.idx) {
      this.idx = new Map();
      for (const m of [...this.db.msgs].sort((a, b) => a.at - b.at)) {
        const l = this.idx.get(m.patientId);
        if (l) l.push(m); else this.idx.set(m.patientId, [m]);
      }
    }
    return this.idx.get(pid) ?? [];
  }
  private push(m: Msg) {
    this.db.msgs.push(m);
    if (this.db.msgs.length > LIMITS.msgs) this.db.msgs.splice(0, this.db.msgs.length - LIMITS.msgs);
    this.idx = null;
  }
  private asStaff(a: Actor): { s: Staff; c: Clinic } {
    const s = a.t === 'staff' ? this.staffById(a.id) : undefined;
    const c = s && this.clinicById(s.clinicId);
    if (!s || !s.active || !c) throw new FormError('denied');
    return { s, c };
  }
  private asPatient(a: Actor): { p: Patient; c: Clinic } {
    const p = a.t === 'patient' ? this.patientById(a.id) : undefined;
    const c = p && this.clinicById(p.clinicId);
    if (!p || !c) throw new FormError('denied');
    return { p, c };
  }
  private admin(a: Actor) { const r = this.asStaff(a); if (!r.s.admin) throw new FormError('denied'); return r; }
  /** Видит пациента: администратор — всех в клинике, врач — своих */
  private sees(s: Staff, p: Patient) { return p.clinicId === s.clinicId && (s.admin || p.doctorId === s.id); }
  /** Ведёт переписку: только лечащий врач */
  private chats(s: Staff, p: Patient) { return p.clinicId === s.clinicId && s.doctor && p.doctorId === s.id; }
  private visiblePatient(a: Actor, pid: string): { s: Staff; p: Patient } {
    const { s } = this.asStaff(a);
    const p = this.patientById(pid);
    if (!p || !this.sees(s, p)) throw new FormError('denied');
    return { s, p };
  }
  /** Переписка, которую actor вправе читать: сам пациент или его врач */
  private chatOf(a: Actor, pid: string): { side: 'patient' | 'doctor'; p: Patient; s?: Staff } {
    if (a.t === 'patient') {
      const { p } = this.asPatient(a);
      if (p.id !== pid) throw new FormError('denied');
      return { side: 'patient', p };
    }
    const { s } = this.asStaff(a);
    const p = this.patientById(pid);
    if (!p || !this.chats(s, p)) throw new FormError('denied');
    return { side: 'doctor', p, s };
  }
  private activeAdmins(clinicId: string) { return this.db.staff.filter((x) => x.clinicId === clinicId && x.active && x.admin).length; }
  private hasPatients(staffId: string) { return this.db.patients.some((p) => p.doctorId === staffId); }
  private phoneTaken(phone: string, exceptId?: string) { return this.db.staff.some((x) => x.phone === phone && x.id !== exceptId); }
  private doctorIn(clinicId: string, id: string) { const d = this.staffById(id); return d && d.clinicId === clinicId && d.doctor && d.active ? d : undefined; }

  /** Где пациент в пути. Служебные события (передали другому врачу) не считаются ответом */
  private stageOf(p: Patient): { stage: Stage; waitSince?: number } {
    const th = this.msgsOf(p.id).filter((m) => m.kind !== 'event');
    const last = th.at(-1);
    if (last?.from === 'patient') {
      let i = th.length - 1;
      while (i > 0 && th[i - 1].from === 'patient') i--;
      return { stage: 'waiting', waitSince: th[i].at };
    }
    if (th.some((m) => m.kind === 'diagnosis')) return { stage: 'diagnosed' };
    if (last?.from === 'doctor') return { stage: 'answered' };
    return { stage: p.joinedAt ? 'joined' : 'invited' };
  }
  private unreadFor(p: Patient, side: 'patient' | 'doctor') {
    const since = this.db.read[`${side}:${p.id}`] ?? 0;
    return this.msgsOf(p.id).filter((m) => (m.from !== side && m.at > since)
      || (m.kind === 'visit' && m.updBy !== undefined && m.updBy !== side && (m.upd ?? 0) > since)).length;
  }
  private lastOf(p: Patient) { return Math.max(p.createdAt, p.joinedAt ?? 0, ...this.msgsOf(p.id).map((m) => Math.max(m.at, m.kind === 'visit' ? m.upd ?? 0 : 0))); }

  // ---------- вход ----------
  /**
   * Вход пациента: код с карточки + телефон, который записала клиника. Ответ одинаковый, если не
   * подошёл код или телефон: по нему нельзя узнать, что код существует. После MAX_TRIES ошибок
   * блокируется и код, и телефон — перебирать коды для известного номера тоже бесполезно.
   * Таблица ошибок не вытесняет живые записи: если места нет, не принимается никакая попытка —
   * даже верная, иначе по разнице ответов можно было бы перебирать без счёта.
   */
  patientLogin(codeIn: string, phoneIn: string): LoginResult {
    const code = normCode(String(codeIn ?? '')), phone = normPhone(String(phoneIn ?? ''));
    if (!code || !phone) return { ok: false, reason: 'format' };
    const now = this.now();
    this.pruneFails(now);
    const kc = `c:${code}`, kp = `p:${phone}`;
    const wait = Math.max(this.lockLeft(kc, now), this.lockLeft(kp, now), this.roomWait([kc, kp], now));
    if (wait > 0) return { ok: false, reason: 'locked', wait: Math.ceil(wait / 1000) };
    const p = this.db.patients.find((x) => normCode(x.code) === code);
    const c = p && this.clinicById(p.clinicId);
    if (!p || p.phone !== phone || c?.status !== 'active') {
      const locked = [this.bump(kc, now), this.bump(kp, now)].some(Boolean);
      this.trySave();
      return locked ? { ok: false, reason: 'locked', wait: Math.ceil(LOCK_MS / 1000) } : { ok: false, reason: 'wrong' };
    }
    delete this.db.fails[kc];
    delete this.db.fails[kp];
    this.trySave();
    return { ok: true, patientId: p.id };
  }
  private lockLeft(k: string, now: number) { const f = this.db.fails[k]; return f && f.until > now ? f.until - now : 0; }
  private bump(k: string, now: number): boolean {
    const f = this.db.fails[k];
    // счёт ошибок идёт заново после того, как блокировка кончилась
    const n = (f && f.until === 0 ? f.n : 0) + 1;
    if (n >= MAX_TRIES) { this.db.fails[k] = { n: 0, until: now + LOCK_MS, at: now }; return true; }
    this.db.fails[k] = { n, until: 0, at: now };
    return false;
  }
  /** Убираются только отжившие записи: истёкшие блокировки и счётчики без ошибок за FAIL_WINDOW */
  private pruneFails(now: number) {
    for (const [k, v] of Object.entries(this.db.fails)) {
      if (v.until > 0 ? v.until <= now : now - v.at >= FAIL_WINDOW) delete this.db.fails[k];
    }
  }
  /** Сколько ждать, пока в таблице ошибок освободится место для новых ключей (0 — место есть) */
  private roomWait(keys: string[], now: number): number {
    const need = keys.filter((k) => !this.db.fails[k]).length;
    const vals = Object.values(this.db.fails);
    if (vals.length + need <= LIMITS.fails) return 0;
    const free = vals.map((v) => (v.until > 0 ? v.until : v.at + FAIL_WINDOW)).sort((x, y) => x - y);
    return Math.max(1000, (free[vals.length + need - LIMITS.fails - 1] ?? now + FAIL_WINDOW) - now);
  }
  /**
   * Вход сотрудника — по телефону и SMS-коду. staffId = null, если такого активного сотрудника нет:
   * интерфейс отвечает одинаково в обоих случаях (по ответу нельзя проверить, чей это номер).
   */
  staffLookup(phoneIn: string): StaffLookup {
    const phone = normPhone(String(phoneIn ?? ''));
    if (!phone) return { ok: false, reason: 'format' };
    const s = this.db.staff.find((x) => x.phone === phone);
    return { ok: true, phone, staffId: s && s.active && this.clinicById(s.clinicId) ? s.id : null };
  }
  /** Можно ли отправить на номер ещё один SMS-код: не больше SMS_MAX за SMS_WINDOW */
  smsRequest(phone: string): { ok: true } | { ok: false; wait: number } {
    if (!phoneOk(phone)) throw new FormError('phone');
    const now = this.now();
    for (const [k, v] of Object.entries(this.db.sms)) if (now - v.since >= SMS_WINDOW) delete this.db.sms[k];
    const r = this.db.sms[phone];
    // счётчики внутри окна не вытесняются: иначе лимит обходился бы запросами на чужие номера
    const vals = Object.values(this.db.sms);
    if (!r && vals.length >= LIMITS.sms) return { ok: false, wait: Math.max(1, Math.ceil((Math.min(...vals.map((v) => v.since)) + SMS_WINDOW - now) / 1000)) };
    const cur = r && now - r.since < SMS_WINDOW ? r : { n: 0, since: now };
    if (cur.n >= SMS_MAX) return { ok: false, wait: Math.ceil((cur.since + SMS_WINDOW - now) / 1000) };
    this.db.sms[phone] = { n: cur.n + 1, since: cur.since };
    this.save();
    return { ok: true };
  }
  /** Сеанс сотрудника ещё действителен: сотрудник есть, не отключён, клиника есть */
  staffOk(sid: string) { try { this.asStaff({ t: 'staff', id: sid }); return true; } catch { return false; } }
  /** Когда пациенту выдан код (сеансы до этого момента недействительны); пациента нет — undefined */
  patientCodeAt(pid: string) { const p = this.patientById(pid); return p && this.clinicById(p.clinicId) ? p.codeAt : undefined; }
  /** Пациент вошёл впервые */
  join(a: Actor) { const { p } = this.asPatient(a); if (!p.joinedAt) { p.joinedAt = this.now(); this.trySave(); } }

  // ---------- семья ----------
  /** Действующие записи семьи телефона: у человека всё ещё этот телефон и та же карточка, клиника работает */
  private famOf(phone: string): Patient[] {
    const out: Patient[] = [];
    for (const r of this.db.fam[phone] ?? []) {
      const p = this.patientById(r.pid);
      if (p && p.phone === phone && p.codeAt === r.cv && this.clinicById(p.clinicId)?.status === 'active') out.push(p);
    }
    return out;
  }
  /**
   * Остальные члены семьи — только если сам открытый кабинет в этой семье. Новая карточка на тот же
   * номер (номер мог перейти к другому человеку) семью не видит, пока её не добавят кодом.
   */
  private relatives(p: Patient): Patient[] {
    const all = this.famOf(p.phone);
    return all.some((x) => x.id === p.id) ? all.filter((x) => x.id !== p.id) : [];
  }
  /**
   * Семья в одном кабинете: дети и родственники, у которых в клинике записан тот же телефон.
   * Каждого добавляют кодом с его карточки — одного телефона мало (клиника могла ошибиться
   * в цифре). Первым — тот, чей кабинет открыт. Только имя, клиника и сколько нового.
   */
  family(a: Actor): { id: string; name: string; clinic: string; unread: number; current: boolean }[] {
    const { p } = this.asPatient(a);
    const list = [p, ...this.relatives(p)];
    return list.map((x) => ({ id: x.id, name: x.name, clinic: this.clinicById(x.clinicId)?.name ?? '', unread: this.unreadFor(x, 'patient'), current: x.id === p.id }));
  }
  /**
   * Добавить в кабинет члена семьи по коду с его карточки. Телефон — тот, что подтверждён при
   * входе. Попытки считаются вместе со входом: перебирать коды через семью тоже нельзя.
   */
  linkFamily(a: Actor, codeIn: string): LinkResult {
    const { p } = this.asPatient(a);
    const r = this.patientLogin(codeIn, p.phone);
    if (!r.ok) return r;
    if (r.patientId === p.id) return { ok: false, reason: 'self' };
    const other = this.patientById(r.patientId)!;
    const valid = new Set(this.famOf(p.phone).map((x) => x.id));
    const rest = (this.db.fam[p.phone] ?? []).filter((x) => valid.has(x.pid) && x.pid !== p.id && x.pid !== other.id);
    const isNew = !this.db.fam[p.phone];
    if (rest.length + 2 > LIMITS.family || (isNew && Object.keys(this.db.fam).length >= LIMITS.fam)) return { ok: false, reason: 'full' };
    this.db.fam[p.phone] = [{ pid: p.id, cv: p.codeAt }, ...rest, { pid: other.id, cv: other.codeAt }];
    if (!other.joinedAt) other.joinedAt = this.now();
    this.save();
    return { ok: true, patientId: other.id };
  }
  /** Убрать из кабинета. Себя — нельзя: это ваш вход */
  unlinkFamily(a: Actor, pid: string) {
    const { p } = this.asPatient(a);
    if (pid === p.id) throw new FormError('denied');
    const list = (this.db.fam[p.phone] ?? []).filter((x) => x.pid !== pid);
    if (list.some((x) => x.pid !== p.id)) this.db.fam[p.phone] = list; else delete this.db.fam[p.phone];
    this.save();
  }
  /** Перейти в кабинет члена семьи. Возвращает его «версию кода» — для сеанса */
  switchFamily(a: Actor, pid: string): number {
    const { p } = this.asPatient(a);
    const to = pid === p.id ? p : this.relatives(p).find((x) => x.id === pid);
    if (!to) throw new FormError('denied');
    return to.codeAt;
  }

  /** Клиники, которые работают с Jawview, — для страницы «найти свою клинику». Только то, что клиника и так показывает пациентам */
  clinicsPublic(): { id: string; name: string; city: string; address: string; phone: string; hours: string }[] {
    return this.db.clinics.filter((c) => c.status === 'active')
      .map((c) => ({ id: c.id, name: c.name, city: c.city, address: c.address, phone: c.phone, hours: c.hours }))
      .sort((x, y) => x.city.localeCompare(y.city, 'ru') || x.name.localeCompare(y.name, 'ru'));
  }

  // ---------- чтение ----------
  staffMe(a: Actor): { s: Staff; c: Clinic } { return this.asStaff(a); }
  patientMe(a: Actor): { p: Patient; c: Clinic; d: DoctorCard | undefined } {
    const { p, c } = this.asPatient(a);
    const d = this.staffById(p.doctorId);
    return { p, c, d: d && { id: d.id, name: d.name, spec: d.spec } };
  }
  /**
   * Команда клиники: активные первыми. Копии, а не записи базы. Быстрые ответы — личное дело
   * каждого; телефоны коллег целиком видит только администратор (он их и меняет).
   */
  team(a: Actor): Staff[] {
    const { s } = this.asStaff(a);
    return this.db.staff.filter((x) => x.clinicId === s.clinicId)
      .sort((x, y) => Number(y.active) - Number(x.active) || x.createdAt - y.createdAt)
      .map((x) => this.staffView(s, x));
  }
  /** Сотрудник глазами коллеги: копия; чужие быстрые ответы пусты, телефон целиком — только администратору */
  private staffView(viewer: Staff, x: Staff): Staff {
    return x.id === viewer.id ? { ...x, templates: [...x.templates] } : { ...x, phone: viewer.admin ? x.phone : maskPhone(x.phone), templates: [] };
  }
  /** Активные врачи клиники — кому можно назначить пациента */
  doctors(a: Actor): Staff[] { return this.team(a).filter((x) => x.active && x.doctor); }
  /** Сколько пациентов у сотрудника — для команды */
  patientCount(a: Actor, staffId: string): number {
    const { s } = this.asStaff(a);
    return this.db.patients.filter((p) => p.doctorId === staffId && p.clinicId === s.clinicId).length;
  }
  /**
   * Имя автора сообщения. Пациенту — только сотрудники его клиники, и только имя со
   * специальностью; посторонним — пусто.
   */
  person(a: Actor, staffId: string | undefined): DoctorCard | undefined {
    const x = this.staffById(staffId);
    if (!x) return undefined;
    try {
      if (a.t === 'patient') {
        const { p } = this.asPatient(a);
        const known = x.id === p.doctorId || this.msgsOf(p.id).some((m) => m.by === x.id || (m.kind === 'event' && m.to === x.id));
        if (!known || x.clinicId !== p.clinicId) return undefined;
      } else if (this.asStaff(a).s.clinicId !== x.clinicId) return undefined;
      return { id: x.id, name: x.name, spec: x.spec };
    } catch { return undefined; }
  }
  /** Пациенты, которых actor вправе видеть, — с этапом, непрочитанным и отметками для лечащего врача */
  rows(a: Actor, f: { q?: string; stage?: Stage; doctorId?: string; mine?: boolean } = {}): Row[] {
    const { s } = this.asStaff(a);
    const q = clip(f.q ?? '', 80).toLowerCase();
    const qDigits = q.replace(/\D/g, '');
    const qCode = normCode(q);
    const out: Row[] = [];
    for (const p of this.db.patients) {
      if (!this.sees(s, p)) continue;
      if (f.mine && p.doctorId !== s.id) continue;
      if (f.doctorId && p.doctorId !== f.doctorId) continue;
      if (q && !p.name.toLowerCase().includes(q) && !(qDigits.length >= 3 && p.phone.includes(qDigits)) && !(qCode && normCode(p.code) === qCode)) continue;
      const st = this.stageOf(p);
      if (f.stage && st.stage !== f.stage) continue;
      const chat = this.chats(s, p);
      const lastMarks = chat ? [...this.msgsOf(p.id)].reverse().find((m) => m.kind === 'marks') : undefined;
      out.push({
        p, stage: st.stage, waitSince: st.waitSince, last: this.lastOf(p),
        unread: chat ? this.unreadFor(p, 'doctor') : 0,
        marks: lastMarks?.kind === 'marks' ? new Map(lastMarks.marks.map((m) => [m.fdi, m.status])) : undefined,
        doctor: ((d) => d && this.staffView(s, d))(this.staffById(p.doctorId)),
      });
    }
    return out.sort((x, y) => y.last - x.last);
  }
  patient(a: Actor, pid: string): Patient { return this.visiblePatient(a, pid).p; }
  /** Может ли actor читать и вести переписку с пациентом */
  canChat(a: Actor, pid: string): boolean { try { this.chatOf(a, pid); return true; } catch { return false; } }
  thread(a: Actor, pid: string): Msg[] { this.chatOf(a, pid); return [...this.msgsOf(pid)]; }
  /** До какого момента actor прочитал переписку — для черты «новые» */
  readSince(a: Actor, pid: string): number { try { const c = this.chatOf(a, pid); return this.db.read[`${c.side}:${pid}`] ?? 0; } catch { return 0; } }
  unread(a: Actor, pid: string): number { try { const c = this.chatOf(a, pid); return this.unreadFor(c.p, c.side); } catch { return 0; } }
  unreadTotal(a: Actor): number {
    if (a.t === 'patient') return this.unread(a, a.id);
    try {
      const { s } = this.asStaff(a);
      return this.db.patients.filter((p) => this.chats(s, p)).reduce((n, p) => n + this.unreadFor(p, 'doctor'), 0);
    } catch { return 0; }
  }
  /** Последнее сообщение нужного вида в переписке, которую actor вправе читать */
  latest<K extends Msg['kind']>(a: Actor, pid: string, kind: K): Extract<Msg, { kind: K }> | undefined {
    if (!this.canChat(a, pid)) return undefined;
    return [...this.msgsOf(pid)].reverse().find((m) => m.kind === kind) as Extract<Msg, { kind: K }> | undefined;
  }
  /** Этап и с какого момента ждёт ответа — видно всем, кто видит пациента (без содержания переписки) */
  stage(a: Actor, pid: string) {
    const p = a.t === 'patient' ? this.chatOf(a, pid).p : this.visiblePatient(a, pid).p;
    return this.stageOf(p);
  }
  /**
   * Приёмы: время и статус без переписки — администратору всей клиники, врачу его пациентов,
   * пациенту свои. Причина «не смогу прийти» — слова пациента: её видит только лечащий врач.
   */
  appointments(a: Actor, f: { doctorId?: string; patientId?: string } = {}): Appt[] {
    let pts: Patient[];
    let reads: (p: Patient) => boolean;
    if (a.t === 'patient') { pts = [this.asPatient(a).p]; reads = () => true; }
    else { const { s } = this.asStaff(a); pts = this.db.patients.filter((p) => this.sees(s, p)); reads = (p) => this.chats(s, p); }
    const out: Appt[] = [];
    for (const p of pts) {
      if (f.patientId && p.id !== f.patientId) continue;
      for (const m of this.msgsOf(p.id)) {
        if (m.kind !== 'visit') continue;
        const doctorId = m.by ?? p.doctorId;
        if (f.doctorId && doctorId !== f.doctorId) continue;
        out.push({ id: m.id, patientId: p.id, doctorId, when: m.when, at: Date.parse(m.when), status: m.status, note: reads(p) ? m.note : '' });
      }
    }
    return out.sort((x, y) => x.at - y.at);
  }

  // ---------- изменения ----------
  /** Проверить анкету клиники до SMS: номер владельца ещё надо подтвердить */
  /**
   * Проверить форму регистрации до SMS. Занят ли номер, здесь не проверяется: иначе форма
   * отвечала бы любому, работает ли человек с этим номером в какой-нибудь клинике. Это
   * узнаёт только владелец номера — после кода из SMS (registerClinic).
   */
  checkRegistration(f: RegForm): { phone: string } {
    if (this.db.clinics.length >= LIMITS.clinics || this.db.staff.length >= LIMITS.staff) throw new FormError('full');
    need(f.name, LIMITS.name);
    need(f.me.name, LIMITS.name);
    phoneOf(f.phone);
    return { phone: phoneOf(f.me.phone) };
  }
  /** Зарегистрировать клинику (после подтверждения номера владельца). Клиника ждёт проверки лицензии */
  registerClinic(f: RegForm): { clinic: Clinic; staff: Staff } {
    const { phone } = this.checkRegistration(f);
    if (this.phoneTaken(phone)) throw new FormError('phoneTaken');
    const now = this.now();
    const clinic: Clinic = {
      id: newId(), name: need(f.name, LIMITS.name), city: clip(f.city, LIMITS.name), address: clip(f.address, LIMITS.short), phone: phoneOf(f.phone),
      hours: clip(f.hours, LIMITS.hours), license: clip(f.license, LIMITS.license), status: 'review', createdAt: now,
    };
    const staff: Staff = {
      id: newId(), clinicId: clinic.id, name: need(f.me.name, LIMITS.name), phone, spec: clip(f.me.spec, LIMITS.spec),
      doctor: !!f.me.doctor, admin: true, active: true, createdAt: now, templates: [], notify: 'sms',
    };
    this.db.clinics.push(clinic);
    this.db.staff.push(staff);
    this.save();
    return { clinic, staff };
  }
  /** Прототип: проверка лицензии — мгновенная. В настоящей версии клинику проверяет человек из Jawview */
  devApprove(a: Actor) { const { c } = this.admin(a); c.status = 'active'; this.save(); }
  updateClinic(a: Actor, f: { name: string; city: string; address: string; phone: string; hours: string; license?: string }) {
    const { c } = this.admin(a);
    const name = need(f.name, LIMITS.name), phone = phoneOf(f.phone);
    c.name = name; c.phone = phone;
    c.city = clip(f.city, LIMITS.name); c.address = clip(f.address, LIMITS.short); c.hours = clip(f.hours, LIMITS.hours);
    // лицензия меняется только до проверки: проверяли именно её
    if (c.status === 'review' && f.license !== undefined) c.license = clip(f.license, LIMITS.license);
    this.save();
  }
  /** Добавлять сотрудников — после проверки клиники (иначе любой мог бы проверять, чей номер занят) */
  addStaff(a: Actor, f: StaffForm): Staff {
    const { s, c } = this.admin(a);
    if (c.status !== 'active') throw new FormError('clinic');
    if (this.db.staff.filter((x) => x.clinicId === s.clinicId).length >= LIMITS.staffPerClinic || this.db.staff.length >= LIMITS.staff) throw new FormError('full');
    const name = need(f.name, LIMITS.name), phone = phoneOf(f.phone);
    if (!f.doctor && !f.admin) throw new FormError('role');
    if (this.phoneTaken(phone)) throw new FormError('phoneTaken');
    const x: Staff = {
      id: newId(), clinicId: s.clinicId, name, phone, spec: clip(f.spec, LIMITS.spec), doctor: !!f.doctor, admin: !!f.admin,
      active: true, createdAt: this.now(), templates: [], notify: 'sms',
    };
    this.db.staff.push(x);
    this.save();
    return x;
  }
  updateStaff(a: Actor, sid: string, f: StaffForm) {
    const { s } = this.admin(a);
    const x = this.staffById(sid);
    if (!x || x.clinicId !== s.clinicId) throw new FormError('denied');
    const name = need(f.name, LIMITS.name), phone = phoneOf(f.phone);
    if (!f.doctor && !f.admin) throw new FormError('role');
    if (x.id === s.id && !f.admin) throw new FormError('self');
    // по номеру входят: сменив его коллеге, администратор вошёл бы под ним
    if (x.id !== s.id && phone !== x.phone) throw new FormError('phoneOwn');
    if (x.admin && !f.admin && x.active && this.activeAdmins(x.clinicId) <= 1) throw new FormError('lastAdmin');
    if (x.doctor && !f.doctor && this.hasPatients(x.id)) throw new FormError('hasPatients');
    if (this.phoneTaken(phone, x.id)) throw new FormError('phoneTaken');
    Object.assign(x, { name, phone, spec: clip(f.spec, LIMITS.spec), doctor: !!f.doctor, admin: !!f.admin });
    this.save();
  }
  setStaffActive(a: Actor, sid: string, on: boolean) {
    const { s } = this.admin(a);
    const x = this.staffById(sid);
    if (!x || x.clinicId !== s.clinicId) throw new FormError('denied');
    if (x.id === s.id) throw new FormError('self');
    if (!on && this.hasPatients(x.id)) throw new FormError('hasPatients');
    if (!on && x.admin && x.active && this.activeAdmins(x.clinicId) <= 1) throw new FormError('lastAdmin');
    x.active = on;
    this.save();
  }
  /** Передать всех пациентов одного врача другому (врач уходит в отпуск, увольняется) */
  reassignAll(a: Actor, fromId: string, toId: string): number {
    const { s } = this.admin(a);
    const from = this.staffById(fromId);
    if (!from || from.clinicId !== s.clinicId) throw new FormError('denied');
    const to = this.doctorIn(s.clinicId, toId);
    if (!to || to.id === from.id) throw new FormError('doctor');
    let n = 0;
    for (const p of this.db.patients) if (p.doctorId === from.id) { this.reassign(p, to, s); n++; }
    this.save();
    return n;
  }
  private reassign(p: Patient, to: Staff, by: Staff) {
    if (p.doctorId === to.id) return;
    p.doctorId = to.id;
    // пациент видит, что у него новый врач; врач — с какого момента пациент его
    this.push({ id: newId(), patientId: p.id, from: 'doctor', by: by.id, at: this.now(), kind: 'event', event: 'reassigned', to: to.id });
  }
  /** Занести пациента после КЛКТ. Врач без прав администратора заносит пациента только к себе */
  addPatient(a: Actor, f: PatientForm): Patient {
    const { s, c } = this.asStaff(a);
    if (c.status !== 'active') throw new FormError('clinic');
    if (!s.admin && !s.doctor) throw new FormError('denied');
    if (this.db.patients.length >= LIMITS.patients) throw new FormError('full');
    const name = need(f.name, LIMITS.name), phone = phoneOf(f.phone);
    const doctorId = s.admin ? f.doctorId : s.id;
    const d = this.doctorIn(c.id, doctorId);
    if (!d) throw new FormError('doctor');
    const scanDate = dateOk(f.scanDate) ? f.scanDate : localDate(this.now());
    // по номеру исследования отметки пациента ложатся на снимок у врача: два пациента с одним
    // номером увидели бы отметки друг друга
    const studyUid = clip(f.studyUid, 128);
    if (!STUDY_RE.test(studyUid) || this.db.patients.some((x) => x.clinicId === c.id && x.studyUid === studyUid)) throw new FormError('study');
    const now = this.now();
    const p: Patient = {
      id: newId(), clinicId: c.id, doctorId: d.id, name, phone, code: newCode(this.db.patients.map((x) => x.code)), codeAt: now,
      studyUid, scanDate, createdAt: now, notify: 'sms', remind: 'day',
    };
    this.db.patients.push(p);
    this.save();
    return p;
  }
  /** Исправить данные пациента. Сменить врача — только администратор */
  updatePatient(a: Actor, pid: string, f: { name: string; phone: string; scanDate: string; doctorId?: string }) {
    const { s, p } = this.visiblePatient(a, pid);
    if (!s.admin && p.doctorId !== s.id) throw new FormError('denied');
    const name = need(f.name, LIMITS.name), phone = phoneOf(f.phone);
    let to: Staff | undefined;
    if (f.doctorId && f.doctorId !== p.doctorId) {
      if (!s.admin) throw new FormError('denied');
      to = this.doctorIn(p.clinicId, f.doctorId);
      if (!to) throw new FormError('doctor');
    }
    p.name = name; p.phone = phone;
    if (dateOk(f.scanDate)) p.scanDate = f.scanDate;
    if (to) this.reassign(p, to, s);
    this.save();
  }
  /** Новый код: старый перестаёт работать, все прежние входы пациента закрываются */
  reissueCode(a: Actor, pid: string): string {
    const { s, p } = this.visiblePatient(a, pid);
    if (!s.admin && p.doctorId !== s.id) throw new FormError('denied');
    const old = normCode(p.code);
    p.code = newCode(this.db.patients.map((x) => x.code));
    // строго позже любого прежнего входа, даже если часы показывают ту же миллисекунду
    p.codeAt = Math.max(this.now(), p.codeAt + 1);
    if (old) delete this.db.fails[`c:${old}`];
    this.save();
    return p.code;
  }
  /** Свой профиль: сотрудник — имя, специальность, быстрые ответы, уведомления; пациент — уведомления */
  updateProfile(a: Actor, f: { name?: string; spec?: string; templates?: string[]; notify?: string; remind?: string }) {
    if (a.t === 'patient') {
      const { p } = this.asPatient(a);
      if (f.notify !== undefined) { if (!oneOf(PATIENT_NOTIFY, f.notify)) throw new FormError('required'); p.notify = f.notify; }
      if (f.remind !== undefined) { if (!oneOf(REMINDERS, f.remind)) throw new FormError('required'); p.remind = f.remind; }
      this.save();
      return;
    }
    const { s } = this.asStaff(a);
    const name = f.name !== undefined ? need(f.name, LIMITS.name) : s.name;
    if (f.notify !== undefined && !oneOf(STAFF_NOTIFY, f.notify)) throw new FormError('required');
    let templates = s.templates;
    if (f.templates !== undefined) {
      templates = f.templates.map((x) => clip(x, LIMITS.template)).filter(Boolean);
      if (templates.length > LIMITS.templates) throw new FormError('full');
    }
    s.name = name;
    if (f.spec !== undefined) s.spec = clip(f.spec, LIMITS.spec);
    if (f.notify !== undefined) s.notify = f.notify as StaffNotify;
    s.templates = templates;
    this.save();
  }

  /** Отправить сообщение. Пациент — текст и отметки; врач — текст, диагноз, приглашение на приём, итоги приёма */
  send(a: Actor, pid: string, body: PatientBody | DoctorBody): Msg {
    const c = this.chatOf(a, pid);
    const now = this.now();
    const base = { id: newId(), patientId: pid, at: now };
    let m: Msg;
    // сообщение собирается из известных полей, а не копией того, что прислал интерфейс
    if (c.side === 'patient') {
      if (body.kind === 'text') m = { ...base, from: 'patient', kind: 'text', text: clip(body.text, LIMITS.text) };
      else if (body.kind === 'marks') {
        const marks = (Array.isArray(body.marks) ? body.marks : []).slice(0, LIMITS.marks)
          .map((k) => ({ fdi: k?.fdi, status: k?.status, sym: Array.isArray(k?.sym) ? [...new Set(k.sym)] : [], text: clip(k?.text ?? '', LIMITS.text) }) as Mark);
        m = { ...base, from: 'patient', kind: 'marks', marks };
      } else throw new FormError('denied');
    } else {
      const by = c.s!.id;
      if (body.kind === 'text') m = { ...base, from: 'doctor', by, kind: 'text', text: clip(body.text, LIMITS.text) };
      else if (body.kind === 'diagnosis') {
        const teeth = [...new Set(Array.isArray(body.teeth) ? body.teeth : [])].filter(isFdi).sort((x, y) => x - y);
        m = { ...base, from: 'doctor', by, kind: 'diagnosis', teeth, dx: body.dx, plan: clip(body.plan, LIMITS.plan), urgency: body.urgency };
      } else if (body.kind === 'visit') {
        const at = whenOk(body.when) ? Date.parse(body.when) : NaN;
        if (Number.isNaN(at) || at < now - 5 * 60_000 || at > now + 366 * DAY) throw new FormError('when');
        // перенос: прежнее приглашение этого же пациента отменяется вместе с отправкой нового
        if (body.replaces !== undefined) {
          const old = this.db.msgs.find((x) => x.id === body.replaces && x.patientId === pid);
          if (old?.kind !== 'visit' || (old.status !== 'proposed' && old.status !== 'confirmed')) throw new FormError('visit');
          old.status = 'cancelled'; old.upd = now; old.updBy = 'doctor';
        }
        m = { ...base, from: 'doctor', by, kind: 'visit', when: body.when, status: 'proposed', note: '' };
      } else if (body.kind === 'aftercare') {
        const done = clip(body.done, LIMITS.plan), recs = clip(body.recs, LIMITS.plan);
        if (!done && !recs) throw new FormError('after');
        // следующий осмотр — не раньше сегодня и не дальше чем через два года
        const next = body.next ? String(body.next) : '';
        if (next && (!dateOk(next) || next < localDate(now) || next > localDate(now + 731 * DAY))) throw new FormError('next');
        m = { ...base, from: 'doctor', by, kind: 'aftercare', done, recs, ...(next ? { next } : {}) };
      } else throw new FormError('denied');
    }
    if (!validMsg(m)) { this.reload(); throw new FormError('message'); }
    this.push(m);
    this.db.read[`${c.side}:${pid}`] = now;
    this.save();
    return m;
  }
  /** Пациент отвечает на приглашение: придёт или нет (с причиной). От подтверждённого приёма тоже можно отказаться */
  answerVisit(a: Actor, msgId: string, yes: boolean, note = '') {
    const { p } = this.asPatient(a);
    const m = this.db.msgs.find((x) => x.id === msgId && x.patientId === p.id);
    const now = this.now();
    const open = m?.kind === 'visit' && (m.status === 'proposed' || (m.status === 'confirmed' && !yes));
    if (m?.kind !== 'visit' || !open || Date.parse(m.when) < now - 60_000) throw new FormError('visit');
    m.status = yes ? 'confirmed' : 'declined';
    m.note = yes ? '' : clip(note, LIMITS.note);
    m.upd = now; m.updBy = 'patient';
    this.db.read[`patient:${p.id}`] = now;
    this.save();
  }
  /** Врач отменяет приём */
  cancelVisit(a: Actor, msgId: string) {
    const m = this.db.msgs.find((x) => x.id === msgId);
    if (m?.kind !== 'visit') throw new FormError('visit');
    const c = this.chatOf(a, m.patientId);
    if (c.side !== 'doctor' || (m.status !== 'proposed' && m.status !== 'confirmed')) throw new FormError('visit');
    const now = this.now();
    m.status = 'cancelled'; m.upd = now; m.updBy = 'doctor';
    this.db.read[`doctor:${m.patientId}`] = now;
    this.save();
  }
  markRead(a: Actor, pid: string) {
    try {
      const c = this.chatOf(a, pid);
      if (this.unreadFor(c.p, c.side) === 0) return;
      this.db.read[`${c.side}:${pid}`] = this.now();
      this.trySave();
    } catch { /* нет доступа — нечего отмечать */ }
  }
}

export interface RegForm {
  name: string; city: string; address: string; phone: string; hours: string; license: string;
  me: { name: string; phone: string; spec: string; doctor: boolean };
}
export interface StaffForm { name: string; phone: string; spec: string; doctor: boolean; admin: boolean }
export interface PatientForm { name: string; phone: string; doctorId: string; scanDate: string; studyUid: string }

/**
 * Отметки, которые пациент поставил в 3D-просмотрщике (localStorage `tish:notes:<studyUid>`).
 * Формат просмотрщика: [{ fdi, status, text, sym?, updated, pos? }] — берём только то, что проходит проверку.
 */
export function marksFromViewerNotes(raw: string | null): Mark[] {
  if (!raw) return [];
  let list: unknown;
  try { list = JSON.parse(raw); } catch { return []; }
  if (!Array.isArray(list)) return [];
  const out = new Map<number, Mark>();
  for (const n of list) {
    if (!isObj(n)) continue;
    const m = { fdi: n.fdi, status: n.status, sym: Array.isArray(n.sym) ? n.sym : [], text: typeof n.text === 'string' ? clip(n.text, LIMITS.text) : '' };
    if (validMark(m)) out.set(m.fdi, m);
  }
  return [...out.values()].sort((a, b) => a.fdi - b.fdi).slice(0, LIMITS.marks);
}
export const viewerNotesKey = (studyUid: string) => `tish:notes:${studyUid}`;

// ---------- Демо-данные: выдуманная клиника, команда и пациенты ----------
/** Номер исследования демо-снимка в просмотрщике (sample.ts: `tish-sample-${id}`) */
export const DEMO_STUDY = 'tish-sample-2';
export const DEMO_CLINIC = 'demo-clinic';
export const DEMO = {
  /** Айбек — врач и администратор (владелец), Нурия — врач, Гульнара — регистратура */
  staff: { aibek: 'demo-dr-1', nuriya: 'demo-dr-2', gulnara: 'demo-adm-1' },
  staffPhones: { aibek: '+996700000011', nuriya: '+996700000012', gulnara: '+996700000013' },
  patients: [
    { id: 'demo-p-1', code: 'JV-7K3M-Q9XA', phone: '+996700000001' },
    { id: 'demo-p-4', code: 'JV-R2XK-7PWD', phone: '+996700000004' },
    { id: 'demo-p-2', code: 'JV-H4PD-2RWE', phone: '+996700000002' },
  ],
  /** Дочь Бакыта: тот же телефон, своя карточка; в семейном кабинете Бакыта уже есть */
  child: { id: 'demo-p-6', code: 'JV-A6KW-3MDP', phone: '+996700000001' },
} as const;

export function seed(now: number): Db {
  const h = 3_600_000;
  const date = (d: number) => localDate(now - d * DAY);
  const at = (days: number, hh: number, mm: number) => `${localDate(now + days * DAY)}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  const clinics: Clinic[] = [{
    id: DEMO_CLINIC, name: 'Демо-стоматология «Тиш»', city: 'Бишкек', address: 'ул. Примерная, 1', phone: '+996700000100',
    hours: 'Пн–Сб, 9:00–19:00', license: 'DEMO-0001', status: 'active', createdAt: now - 90 * DAY,
  }, {
    // ещё две выдуманные клиники — чтобы на странице «найти свою клинику» было что искать
    id: 'demo-clinic-2', name: 'Демо-клиника «Ак-Тиш»', city: 'Ош', address: 'ул. Примерная, 2', phone: '+996700000200',
    hours: 'Пн–Пт, 8:30–18:00', license: 'DEMO-0002', status: 'active', createdAt: now - 60 * DAY,
  }, {
    id: 'demo-clinic-3', name: 'Детская демо-стоматология «Тишик»', city: 'Каракол', address: 'ул. Примерная, 3', phone: '+996700000300',
    hours: 'Пн–Сб, 9:00–17:00', license: 'DEMO-0003', status: 'active', createdAt: now - 45 * DAY,
  }];
  const S = (id: string, name: string, phone: string, spec: string, doctor: boolean, admin: boolean, ago: number, templates: string[] = []): Staff =>
    ({ id, clinicId: DEMO_CLINIC, name, phone, spec, doctor, admin, active: true, createdAt: now - ago * DAY, templates, notify: 'sms' });
  const staff: Staff[] = [
    S(DEMO.staff.aibek, 'Айбек Токтогулов', DEMO.staffPhones.aibek, 'стоматолог-терапевт', true, true, 90,
      ['Здравствуйте! Посмотрел ваш снимок.', 'Приходите на осмотр — подберём удобное время.', 'До визита не жуйте на этой стороне.']),
    S(DEMO.staff.nuriya, 'Нурия Абдыкадырова', DEMO.staffPhones.nuriya, 'хирург-имплантолог', true, false, 80,
      ['Здравствуйте! Посмотрела ваш снимок.', 'После удаления: холод к щеке по 15 минут, сутки не полоскать.']),
    S(DEMO.staff.gulnara, 'Гульнара Осмонова', DEMO.staffPhones.gulnara, '', false, true, 85),
  ];
  // since — с каких пор человек лечится в клинике (по умолчанию — со дня снимка)
  const P = (id: string, name: string, phone: string, code: string, doctorId: string, ago: number, joinedHoursAgo?: number, since = ago): Patient => ({
    id, clinicId: DEMO_CLINIC, doctorId, name, phone, code, codeAt: now - ago * DAY, studyUid: id === 'demo-p-1' ? DEMO_STUDY : `demo-study-${id}`,
    scanDate: date(ago), createdAt: now - since * DAY, ...(joinedHoursAgo !== undefined ? { joinedAt: now - joinedHoursAgo * h } : {}), notify: 'sms', remind: 'day',
  });
  const patients: Patient[] = [
    P('demo-p-1', 'Бакыт Иванов', '+996700000001', 'JV-7K3M-Q9XA', DEMO.staff.aibek, 6, 120, 220),
    P('demo-p-2', 'Айгуль Маматова', '+996700000002', 'JV-H4PD-2RWE', DEMO.staff.nuriya, 2, 20),
    P('demo-p-3', 'Эрлан Сыдыков', '+996700000003', 'JV-M8TC-5ZNB', DEMO.staff.aibek, 0),
    P('demo-p-4', 'Мээрим Асанова', '+996700000004', 'JV-R2XK-7PWD', DEMO.staff.aibek, 9, 50),
    P('demo-p-5', 'Тимур Бекмуратов', '+996700000005', 'JV-T6BN-4QHS', DEMO.staff.nuriya, 14, 30),
    P(DEMO.child.id, 'Алия Иванова', DEMO.child.phone, DEMO.child.code, DEMO.staff.aibek, 26, 620),
  ];
  const M = (pid: string, from: 'patient' | 'doctor', hoursAgo: number, body: Record<string, unknown>) =>
    ({ id: newId(), patientId: pid, from, at: now - hoursAgo * h, ...(from === 'doctor' ? { by: patients.find((p) => p.id === pid)!.doctorId } : {}), ...body }) as Msg;
  const msgs: Msg[] = [
    // полгода назад Бакыт был на чистке — это его история приёмов
    M('demo-p-1', 'doctor', 210 * 24, { kind: 'visit', when: at(-205, 11, 0), status: 'confirmed', note: '', upd: now - 209 * 24 * h, updBy: 'patient' }),
    M('demo-p-1', 'doctor', 205 * 24 - 2, { kind: 'aftercare', done: 'Профессиональная чистка: сняли зубной камень и налёт, отполировали.', recs: 'Чистить зубы дважды в день по две минуты, вечером — зубная нить. Сутки без кофе и чая.' }),
    M('demo-p-1', 'patient', 118, { kind: 'marks', marks: [{ fdi: 36, status: 'pain', sym: ['cold', 'bite'], text: 'Болит третий день, особенно от холодного' }, { fdi: 47, status: 'question', sym: [], text: '' }] }),
    M('demo-p-1', 'patient', 117.9, { kind: 'text', text: 'Здравствуйте! Отметил, где болит. Это срочно?' }),
    M('demo-p-1', 'doctor', 96, { kind: 'text', text: 'Здравствуйте, Бакыт. Посмотрел снимок: в 36-м глубокий кариес, нерв пока не задет. 47-й в порядке.' }),
    M('demo-p-1', 'doctor', 95.9, { kind: 'diagnosis', teeth: [36], dx: 'caries', plan: 'Лечение кариеса и пломба, один визит ~1 час. До визита не жевать на этой стороне.', urgency: 'soon' }),
    M('demo-p-1', 'doctor', 95.8, { kind: 'visit', when: at(2, 10, 30), status: 'confirmed', note: '', upd: now - 91 * h, updBy: 'patient' }),
    M('demo-p-2', 'patient', 3, { kind: 'marks', marks: [{ fdi: 38, status: 'pain', sym: ['gum', 'ache'], text: 'Десна опухла за зубом мудрости' }] }),
    M('demo-p-2', 'patient', 2.9, { kind: 'text', text: 'Добрый день. Нужно ли удалять восьмёрку?' }),
    M('demo-p-4', 'patient', 48, { kind: 'marks', marks: [{ fdi: 11, status: 'question', sym: [], text: 'Откололся кусочек эмали' }] }),
    M('demo-p-4', 'doctor', 30, { kind: 'text', text: 'Это небольшой скол эмали, нерв не задет. Восстановим за один визит.' }),
    M('demo-p-4', 'doctor', 29.9, { kind: 'visit', when: at(1, 15, 0), status: 'proposed', note: '' }),
    // Алия, 12 лет: папа отметил зуб, врач ответил, приём прошёл, после приёма — рекомендации
    M(DEMO.child.id, 'patient', 26 * 24, { kind: 'marks', marks: [{ fdi: 46, status: 'question', sym: ['cold'], text: 'Дочь жалуется, когда пьёт холодное' }] }),
    M(DEMO.child.id, 'doctor', 25 * 24, { kind: 'diagnosis', teeth: [46], dx: 'caries', plan: 'Начальный кариес: запечатать бороздки и покрыть фтор-лаком, без бормашины, около 30 минут.', urgency: 'planned' }),
    M(DEMO.child.id, 'doctor', 25 * 24 - 0.1, { kind: 'visit', when: at(-18, 16, 0), status: 'confirmed', note: '', upd: now - 24 * 24 * h, updBy: 'patient' }),
    M(DEMO.child.id, 'doctor', 18 * 24 - 3, { kind: 'aftercare', done: 'Запечатали бороздки на 46-м и 36-м, покрыли зубы фтор-лаком.', recs: 'Два часа не есть, сегодня не чистить зубы. Дальше — щётка дважды в день, сладкое — только после еды.', next: localDate(now + 160 * DAY) }),
  ];
  return {
    v: 2, clinics, staff, patients, msgs,
    read: {
      'patient:demo-p-1': now - 90 * h, 'doctor:demo-p-1': now - 90 * h, 'doctor:demo-p-4': now - 47 * h, 'patient:demo-p-4': now - 40 * h,
      'patient:demo-p-6': now - 17 * 24 * h, 'doctor:demo-p-6': now - 17 * 24 * h,
    },
    fails: {}, sms: {},
    fam: { [DEMO.child.phone]: [{ pid: 'demo-p-1', cv: now - 6 * DAY }, { pid: DEMO.child.id, cv: now - 26 * DAY }] },
  };
}
