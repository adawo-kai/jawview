// Прототип платформы «клиника — пациент». Настоящего сервера нет: «сервер» — это localStorage
// этого браузера. Так прототип работает без сети (CSP сайта запрещает любые запросы), а два окна
// одного браузера — пациент и врач — видят изменения друг друга сразу (событие storage).
//
// Всё, что читается из хранилища, проверяется (parseDb): данные могли испортиться или быть
// подменены, а показываем мы их людям. Выводятся они только как текст (см. dom.ts).

export type Role = 'clinic' | 'doctor' | 'patient';
export type MarkStatus = 'pain' | 'question' | 'planned' | 'treated' | 'missing' | 'note';
export const MARK_STATUSES: readonly MarkStatus[] = ['pain', 'question', 'planned', 'treated', 'missing', 'note'];
export const SYMPTOMS = ['cold', 'hot', 'bite', 'ache', 'gum', 'loose'] as const;
export type Symptom = (typeof SYMPTOMS)[number];
export const DIAGNOSES = ['caries', 'pulpitis', 'periodontitis', 'impacted', 'gingivitis', 'healthy', 'other'] as const;
export type Diagnosis = (typeof DIAGNOSES)[number];
export type Urgency = 'urgent' | 'soon' | 'planned';
export const URGENCIES: readonly Urgency[] = ['urgent', 'soon', 'planned'];

export interface Clinic { id: string; name: string; city: string; address: string; phone: string; license: string; status: 'review' | 'active'; createdAt: number }
export interface Doctor { id: string; clinicId: string; name: string; spec: string }
export interface Patient {
  id: string; clinicId: string; doctorId: string; name: string; phone: string;
  /** Код со флешки: по нему пациент находит свою клинику */
  code: string;
  /** Номер исследования из DICOM — по нему отметки пациента ложатся на копию снимка у врача */
  studyUid: string;
  scanDate: string; createdAt: number; joinedAt?: number;
}
export interface Mark { fdi: number; status: MarkStatus; sym: Symptom[]; text: string }
interface MsgBase { id: string; patientId: string; from: 'patient' | 'doctor'; at: number }
type DistOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type Msg =
  | (MsgBase & { kind: 'text'; text: string })
  | (MsgBase & { kind: 'marks'; marks: Mark[] })
  | (MsgBase & { kind: 'diagnosis'; teeth: number[]; dx: Diagnosis; plan: string; urgency: Urgency })
  | (MsgBase & { kind: 'visit'; when: string; status: 'proposed' | 'confirmed' });

/** Содержимое сообщения без служебных полей — что передаёт отправитель */
export type MsgBody = DistOmit<Msg, keyof MsgBase>;

export interface Db {
  v: 1;
  clinics: Clinic[]; doctors: Doctor[]; patients: Patient[]; msgs: Msg[];
  /** До какого момента прочитана переписка: ключ `${'doctor'|'patient'}:${patientId}` */
  read: Record<string, number>;
  /** Неверные попытки входа по коду: ключ — нормализованный код */
  fails: Record<string, { n: number; until: number }>;
  /** Сколько SMS-кодов пациент запросил с начала окна since: настоящие SMS стоят денег и подбираются */
  sms: Record<string, { n: number; since: number }>;
}
export interface Session { role: Role; clinicId?: string; doctorId?: string; patientId?: string }

export const DB_KEY = 'jv:proto:v1';
export const SESSION_KEY = 'jv:proto:session';
export const LIMITS = { name: 80, short: 120, text: 2000, plan: 1000, marks: 32, msgs: 2000, patients: 500, clinics: 50, doctors: 200, fails: 200 } as const;
export const MAX_TRIES = 5;
export const LOCK_MS = 60_000;
export const SMS_MAX = 3;
export const SMS_WINDOW = 10 * 60_000;

// ---------- Проверка того, что лежит в хранилище ----------
const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const str = (x: unknown, max: number): x is string => typeof x === 'string' && x.length <= max;
const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const id = (x: unknown): x is string => typeof x === 'string' && /^[a-z0-9-]{1,40}$/i.test(x);
export const isFdi = (x: unknown): x is number => num(x) && Number.isInteger(x) && [1, 2, 3, 4].includes(Math.floor(x / 10)) && x % 10 >= 1 && x % 10 <= 8;
const oneOf = <T extends string>(list: readonly T[], x: unknown): x is T => typeof x === 'string' && (list as readonly string[]).includes(x);

function validMark(x: unknown): x is Mark {
  return isObj(x) && isFdi(x.fdi) && oneOf(MARK_STATUSES, x.status) && Array.isArray(x.sym) && x.sym.length <= SYMPTOMS.length
    && x.sym.every((s) => oneOf(SYMPTOMS, s)) && str(x.text, LIMITS.text);
}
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

function validMsg(x: unknown): x is Msg {
  if (!isObj(x) || !id(x.id) || !id(x.patientId) || !(x.from === 'patient' || x.from === 'doctor') || !num(x.at)) return false;
  switch (x.kind) {
    case 'text': return str(x.text, LIMITS.text) && x.text.trim().length > 0;
    case 'marks': return Array.isArray(x.marks) && x.marks.length <= LIMITS.marks && x.marks.every(validMark);
    case 'diagnosis': return Array.isArray(x.teeth) && x.teeth.length <= 32 && x.teeth.every(isFdi) && oneOf(DIAGNOSES, x.dx) && str(x.plan, LIMITS.plan) && oneOf(URGENCIES, x.urgency);
    case 'visit': return str(x.when, 40) && !Number.isNaN(Date.parse(x.when)) && (x.status === 'proposed' || x.status === 'confirmed');
    default: return false;
  }
}
const validClinic = (x: unknown): x is Clinic => isObj(x) && id(x.id) && str(x.name, LIMITS.name) && str(x.city, LIMITS.name) && str(x.address, LIMITS.short)
  && str(x.phone, 40) && str(x.license, LIMITS.name) && (x.status === 'review' || x.status === 'active') && num(x.createdAt);
const validDoctor = (x: unknown): x is Doctor => isObj(x) && id(x.id) && id(x.clinicId) && str(x.name, LIMITS.name) && str(x.spec, LIMITS.name);
const validPatient = (x: unknown): x is Patient => isObj(x) && id(x.id) && id(x.clinicId) && id(x.doctorId) && str(x.name, LIMITS.name) && str(x.phone, 40)
  && typeof x.code === 'string' && /^JV-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(x.code) && str(x.studyUid, 128) && str(x.scanDate, 10)
  && num(x.createdAt) && (x.joinedAt === undefined || num(x.joinedAt));

// Запись из хранилища собирается заново только из известных полей: лишнее (100 КБ «мусора»
// в сообщении) в базу не возвращается и пределы LIMITS не обходит
const pickMark = (m: Mark): Mark => ({ fdi: m.fdi, status: m.status, sym: [...m.sym], text: m.text });
function pickMsg(m: Msg): Msg {
  const b = { id: m.id, patientId: m.patientId, from: m.from, at: m.at };
  switch (m.kind) {
    case 'text': return { ...b, kind: 'text', text: m.text };
    case 'marks': return { ...b, kind: 'marks', marks: m.marks.map(pickMark) };
    case 'diagnosis': return { ...b, kind: 'diagnosis', teeth: [...m.teeth], dx: m.dx, plan: m.plan, urgency: m.urgency };
    case 'visit': return { ...b, kind: 'visit', when: m.when, status: m.status };
  }
}
const pickClinic = (c: Clinic): Clinic => ({ id: c.id, name: c.name, city: c.city, address: c.address, phone: c.phone, license: c.license, status: c.status, createdAt: c.createdAt });
const pickDoctor = (d: Doctor): Doctor => ({ id: d.id, clinicId: d.clinicId, name: d.name, spec: d.spec });
const pickPatient = (p: Patient): Patient => ({ id: p.id, clinicId: p.clinicId, doctorId: p.doctorId, name: p.name, phone: p.phone, code: p.code, studyUid: p.studyUid, scanDate: p.scanDate, createdAt: p.createdAt, ...(p.joinedAt !== undefined ? { joinedAt: p.joinedAt } : {}) });

/** Разобрать сохранённую базу. Испорченные записи отбрасываются по одной, а не вся база */
export function parseDb(raw: string | null): Db | null {
  if (!raw) return null;
  let x: unknown;
  try { x = JSON.parse(raw); } catch { return null; }
  if (!isObj(x) || x.v !== 1) return null;
  const arr = (a: unknown) => (Array.isArray(a) ? a : []);
  const clinics = arr(x.clinics).slice(0, LIMITS.clinics).filter(validClinic).map(pickClinic);
  const clinicIds = new Set(clinics.map((c) => c.id));
  const doctors = arr(x.doctors).slice(0, LIMITS.doctors).filter(validDoctor).filter((d) => clinicIds.has(d.clinicId)).map(pickDoctor);
  const doctorClinic = new Map(doctors.map((d) => [d.id, d.clinicId]));
  const patients = arr(x.patients).slice(0, LIMITS.patients).filter(validPatient)
    .filter((p) => clinicIds.has(p.clinicId) && doctorClinic.get(p.doctorId) === p.clinicId).map(pickPatient);
  const patientIds = new Set(patients.map((p) => p.id));
  const msgs = arr(x.msgs).slice(-LIMITS.msgs).filter(validMsg).filter((m) => patientIds.has(m.patientId)).map(pickMsg);
  const read: Db['read'] = {};
  if (isObj(x.read)) for (const [k, v] of Object.entries(x.read)) if (/^(doctor|patient):[a-z0-9-]{1,40}$/i.test(k) && patientIds.has(k.split(':')[1]) && num(v)) read[k] = v;
  const fails: Db['fails'] = {};
  if (isObj(x.fails)) for (const [k, v] of Object.entries(x.fails).slice(-LIMITS.fails)) if (/^[A-Z0-9]{8}$/.test(k) && isObj(v) && num(v.n) && num(v.until)) fails[k] = { n: v.n, until: v.until };
  const sms: Db['sms'] = {};
  if (isObj(x.sms)) for (const [k, v] of Object.entries(x.sms)) if (patientIds.has(k) && isObj(v) && num(v.n) && num(v.since)) sms[k] = { n: v.n, since: v.since };
  return { v: 1, clinics, doctors, patients, msgs, read, fails, sms };
}

export function parseSession(raw: string | null): Session | null {
  if (!raw) return null;
  try {
    const x: unknown = JSON.parse(raw);
    if (!isObj(x) || !oneOf(['clinic', 'doctor', 'patient'] as const, x.role)) return null;
    const s: Session = { role: x.role };
    if (id(x.clinicId)) s.clinicId = x.clinicId;
    if (id(x.doctorId)) s.doctorId = x.doctorId;
    if (id(x.patientId)) s.patientId = x.patientId;
    return s;
  } catch { return null; }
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
export const clip = (s: string, max: number) => s.trim().slice(0, max);

// ---------- Хранилище ----------
export interface Backend { get(k: string): string | null; set(k: string, v: string): void; del(k: string): void }
export const browserBackend = (s: Storage): Backend => ({ get: (k) => s.getItem(k), set: (k, v) => s.setItem(k, v), del: (k) => s.removeItem(k) });

export class Store {
  db: Db;
  constructor(private back: Backend, private now: () => number = Date.now) {
    this.db = parseDb(back.get(DB_KEY)) ?? seed(now());
    if (!back.get(DB_KEY)) this.trySave();
  }
  /** Перечитать (другое окно что-то изменило) */
  reload() { this.db = parseDb(this.back.get(DB_KEY)) ?? seed(this.now()); }
  /**
   * Записать базу. Не поместилось (хранилище браузера общее с 3D-просмотрщиком и переполнено) —
   * изменения в памяти откатываются к последнему сохранённому и бросается FormError('storage'):
   * на экране не должно быть того, чего нет в базе.
   */
  save() {
    try { this.back.set(DB_KEY, JSON.stringify(this.db)); }
    catch { this.reload(); throw new FormError('storage'); }
  }
  /** Сохранить, если получится: для служебных отметок (прочитано), которые не жалко потерять */
  private trySave() { try { this.save(); } catch { /* не страшно */ } }
  reset() { this.db = seed(this.now()); this.save(); }

  clinic(id?: string) { return this.db.clinics.find((c) => c.id === id); }
  doctor(id?: string) { return this.db.doctors.find((d) => d.id === id); }
  patient(id?: string) { return this.db.patients.find((p) => p.id === id); }
  doctorsOf(clinicId: string) { return this.db.doctors.filter((d) => d.clinicId === clinicId); }
  patientsOf(clinicId: string) { return this.db.patients.filter((p) => p.clinicId === clinicId).sort((a, b) => b.createdAt - a.createdAt); }
  thread(patientId: string) { return this.db.msgs.filter((m) => m.patientId === patientId).sort((a, b) => a.at - b.at); }

  registerClinic(f: { name: string; city: string; address: string; phone: string; license: string; doctor: string; spec: string }): Clinic {
    if (this.db.clinics.length >= LIMITS.clinics || this.db.doctors.length >= LIMITS.doctors) throw new FormError('full');
    const name = clip(f.name, LIMITS.name), doctor = clip(f.doctor, LIMITS.name);
    const phone = normPhone(f.phone);
    if (!name || !doctor) throw new FormError('required');
    if (!phone) throw new FormError('phone');
    const c: Clinic = { id: newId(), name, city: clip(f.city, LIMITS.name), address: clip(f.address, LIMITS.short), phone, license: clip(f.license, LIMITS.name), status: 'review', createdAt: this.now() };
    this.db.clinics.push(c);
    this.db.doctors.push({ id: newId(), clinicId: c.id, name: doctor, spec: clip(f.spec, LIMITS.name) });
    this.save();
    return c;
  }
  /** В прототипе проверка клиники — мгновенная; в настоящей версии — вручную, по лицензии */
  approveClinic(id: string) { const c = this.clinic(id); if (c) { c.status = 'active'; this.save(); } }

  addDoctor(clinicId: string, f: { name: string; spec: string }): Doctor {
    if (!this.clinic(clinicId)) throw new FormError('clinic');
    if (this.doctorsOf(clinicId).length >= 50 || this.db.doctors.length >= LIMITS.doctors) throw new FormError('full');
    const name = clip(f.name, LIMITS.name);
    if (!name) throw new FormError('required');
    const d: Doctor = { id: newId(), clinicId, name, spec: clip(f.spec, LIMITS.name) };
    this.db.doctors.push(d);
    this.save();
    return d;
  }

  addPatient(clinicId: string, f: { name: string; phone: string; doctorId: string; scanDate: string; studyUid: string }): Patient {
    const c = this.clinic(clinicId);
    if (!c || c.status !== 'active') throw new FormError('clinic');
    if (this.db.patients.length >= LIMITS.patients) throw new FormError('full');
    const name = clip(f.name, LIMITS.name);
    const phone = normPhone(f.phone);
    if (!name) throw new FormError('required');
    if (!phone) throw new FormError('phone');
    const d = this.doctor(f.doctorId);
    if (!d || d.clinicId !== clinicId) throw new FormError('doctor');
    const scanDate = /^\d{4}-\d{2}-\d{2}$/.test(f.scanDate) ? f.scanDate : new Date(this.now()).toISOString().slice(0, 10);
    // по номеру исследования отметки пациента ложатся на снимок у врача: два пациента с одним
    // номером увидели бы отметки друг друга
    const studyUid = clip(f.studyUid, 128);
    if (!/^[\w.-]{1,128}$/.test(studyUid)) throw new FormError('study');
    if (this.db.patients.some((x) => x.clinicId === clinicId && x.studyUid === studyUid)) throw new FormError('study');
    const p: Patient = { id: newId(), clinicId, doctorId: d.id, name, phone, code: newCode(this.db.patients.map((x) => x.code)), studyUid, scanDate, createdAt: this.now() };
    this.db.patients.push(p);
    this.save();
    return p;
  }

  /**
   * Первый шаг входа пациента: код с карточки + телефон, который клиника записала.
   * Ответ одинаковый, если не подошёл код или телефон: по ответу нельзя узнать, что код существует.
   * После MAX_TRIES неверных попыток код блокируется на LOCK_MS. Перебор кодов это не останавливает,
   * но он и так бесполезен: 31^8 ≈ 8·10^11 кодов, и к коду нужен ещё телефон. На настоящем сервере
   * сюда добавится общий лимит попыток с одного устройства и SMS-код.
   */
  checkLogin(codeInput: string, phoneInput: string): { ok: true; patient: Patient } | { ok: false; reason: 'format' | 'wrong' | 'locked'; wait?: number } {
    const code = normCode(codeInput), phone = normPhone(phoneInput);
    if (!code || !phone) return { ok: false, reason: 'format' };
    const now = this.now();
    // истёкшие блокировки больше не нужны; таблица не растёт без предела от перебора разных кодов
    for (const [k, v] of Object.entries(this.db.fails)) if (v.until > 0 && v.until <= now) delete this.db.fails[k];
    const keys = Object.keys(this.db.fails);
    if (keys.length >= LIMITS.fails) for (const k of keys.slice(0, keys.length - LIMITS.fails + 1)) delete this.db.fails[k];
    const f = this.db.fails[code];
    if (f && f.until > now) return { ok: false, reason: 'locked', wait: Math.ceil((f.until - now) / 1000) };
    const p = this.db.patients.find((x) => normCode(x.code) === code);
    if (!p || p.phone !== phone) {
      // счёт ошибок идёт заново после того, как блокировка кончилась
      const n = (f && f.until === 0 ? f.n : 0) + 1;
      const lock = n >= MAX_TRIES;
      this.db.fails[code] = lock ? { n: 0, until: now + LOCK_MS } : { n, until: 0 };
      this.trySave();
      return lock ? { ok: false, reason: 'locked', wait: Math.ceil(LOCK_MS / 1000) } : { ok: false, reason: 'wrong' };
    }
    delete this.db.fails[code];
    this.trySave();
    return { ok: true, patient: p };
  }
  /** Можно ли отправить пациенту ещё один SMS-код: не больше SMS_MAX за SMS_WINDOW */
  requestSms(patientId: string): { ok: true } | { ok: false; wait: number } {
    const now = this.now();
    const r = this.db.sms[patientId];
    const cur = r && now - r.since < SMS_WINDOW ? r : { n: 0, since: now };
    if (cur.n >= SMS_MAX) return { ok: false, wait: Math.ceil((cur.since + SMS_WINDOW - now) / 1000) };
    this.db.sms[patientId] = { n: cur.n + 1, since: cur.since };
    this.save();
    return { ok: true };
  }
  join(patientId: string) { const p = this.patient(patientId); if (p && !p.joinedAt) { p.joinedAt = this.now(); this.save(); } }

  send(patientId: string, from: 'patient' | 'doctor', body: MsgBody): Msg {
    if (!this.patient(patientId)) throw new FormError('patient');
    const m = { ...body, id: newId(), patientId, from, at: this.now() } as Msg;
    if (m.kind === 'text') m.text = clip(m.text, LIMITS.text);
    if (m.kind === 'diagnosis') { m.plan = clip(m.plan, LIMITS.plan); m.teeth = [...new Set(m.teeth)].filter(isFdi).sort((a, b) => a - b); }
    if (m.kind === 'marks') m.marks = m.marks.slice(0, LIMITS.marks).map((k) => ({ ...k, text: clip(k.text, LIMITS.text) }));
    if (!validMsg(m)) throw new FormError('message');
    this.db.msgs.push(m);
    if (this.db.msgs.length > LIMITS.msgs) this.db.msgs.splice(0, this.db.msgs.length - LIMITS.msgs);
    this.db.read[`${from}:${patientId}`] = this.now();
    this.save();
    return m;
  }
  confirmVisit(msgId: string, patientId: string) {
    const m = this.db.msgs.find((x) => x.id === msgId && x.patientId === patientId);
    if (m?.kind === 'visit' && m.status === 'proposed') { m.status = 'confirmed'; this.save(); }
  }
  markRead(patientId: string, who: 'doctor' | 'patient') { this.db.read[`${who}:${patientId}`] = this.now(); this.trySave(); }
  unread(patientId: string, who: 'doctor' | 'patient') {
    const since = this.db.read[`${who}:${patientId}`] ?? 0;
    return this.thread(patientId).filter((m) => m.from !== who && m.at > since).length;
  }
  /** Где пациент в пути: для таблицы клиники */
  stage(p: Patient): 'invited' | 'joined' | 'waiting' | 'answered' | 'diagnosed' {
    const th = this.thread(p.id);
    if (th.some((m) => m.kind === 'diagnosis')) return 'diagnosed';
    const last = th.at(-1);
    if (last?.from === 'patient') return 'waiting';
    if (last?.from === 'doctor') return 'answered';
    return p.joinedAt ? 'joined' : 'invited';
  }
}

export class FormError extends Error {
  constructor(public code: 'required' | 'phone' | 'doctor' | 'clinic' | 'full' | 'patient' | 'message' | 'storage' | 'study' | 'sms') { super(code); }
}

// ---------- Демо-данные: выдуманная клиника и пациенты ----------
/** Номер исследования демо-снимка в просмотрщике (sample.ts: `tish-sample-${id}`) */
export const DEMO_STUDY = 'tish-sample-2';
export const DEMO_CLINIC = 'demo-clinic';
export const DEMO_DOCTORS = ['demo-dr-1', 'demo-dr-2'] as const;

export function seed(now: number): Db {
  const day = 86_400_000, h = 3_600_000;
  const date = (d: number) => new Date(now - d * day).toISOString().slice(0, 10);
  const clinics: Clinic[] = [{ id: DEMO_CLINIC, name: 'Демо-стоматология «Тиш»', city: 'Бишкек', address: 'ул. Примерная, 1', phone: '+996700000100', license: 'демо', status: 'active', createdAt: now - 60 * day }];
  const doctors: Doctor[] = [
    { id: DEMO_DOCTORS[0], clinicId: DEMO_CLINIC, name: 'Айбек Токтогулов', spec: 'стоматолог-терапевт' },
    { id: DEMO_DOCTORS[1], clinicId: DEMO_CLINIC, name: 'Нурия Абдыкадырова', spec: 'хирург-имплантолог' },
  ];
  const P = (pid: string, name: string, phone: string, code: string, dr: number, ago: number, joined?: number): Patient =>
    ({ id: pid, clinicId: DEMO_CLINIC, doctorId: DEMO_DOCTORS[dr], name, phone, code, studyUid: pid === 'demo-p-1' ? DEMO_STUDY : `demo-study-${pid}`, scanDate: date(ago), createdAt: now - ago * day, ...(joined !== undefined ? { joinedAt: now - joined * h } : {}) });
  const patients: Patient[] = [
    P('demo-p-1', 'Бакыт Иванов', '+996700000001', 'JV-7K3M-Q9XA', 0, 6, 120),
    P('demo-p-2', 'Айгуль Маматова', '+996700000002', 'JV-H4PD-2RWE', 1, 2, 20),
    P('demo-p-3', 'Эрлан Сыдыков', '+996700000003', 'JV-M8TC-5ZNB', 0, 0),
  ];
  const M = (pid: string, from: 'patient' | 'doctor', hoursAgo: number, body: Record<string, unknown>) => ({ id: newId(), patientId: pid, from, at: now - hoursAgo * h, ...body }) as Msg;
  const msgs: Msg[] = [
    M('demo-p-1', 'patient', 118, { kind: 'marks', marks: [{ fdi: 36, status: 'pain', sym: ['cold', 'bite'], text: 'Болит третий день, особенно от холодного' }, { fdi: 47, status: 'question', sym: [], text: '' }] }),
    M('demo-p-1', 'patient', 117.9, { kind: 'text', text: 'Здравствуйте! Отметил, где болит. Это срочно?' }),
    M('demo-p-1', 'doctor', 96, { kind: 'text', text: 'Здравствуйте, Бакыт. Посмотрел снимок: в 36-м глубокий кариес, нерв пока не задет. 47-й в порядке.' }),
    M('demo-p-1', 'doctor', 95.9, { kind: 'diagnosis', teeth: [36], dx: 'caries', plan: 'Лечение кариеса и пломба, один визит ~1 час. До визита не жевать на этой стороне.', urgency: 'soon' }),
    M('demo-p-1', 'doctor', 95.8, { kind: 'visit', when: new Date(now + 2 * day).toISOString().slice(0, 10) + 'T10:30', status: 'confirmed' }),
    M('demo-p-2', 'patient', 3, { kind: 'marks', marks: [{ fdi: 38, status: 'pain', sym: ['gum', 'ache'], text: 'Десна опухла за зубом мудрости' }] }),
    M('demo-p-2', 'patient', 2.9, { kind: 'text', text: 'Добрый день. Нужно ли удалять восьмёрку?' }),
  ];
  return { v: 1, clinics, doctors, patients, msgs, read: { 'patient:demo-p-1': now - 90 * h, 'doctor:demo-p-1': now - 95 * h }, fails: {}, sms: {} };
}
