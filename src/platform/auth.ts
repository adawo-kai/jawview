// Вход: одноразовые SMS-коды и сеансы.
//
// Настоящих SMS прототип не отправляет — код показывается на экране. Но правила те же, что будут
// на сервере: код из 6 цифр, живёт 5 минут, три попытки, сравнение без раннего выхода. Код
// выдаётся и для номера, которого в клинике нет, — он просто никогда не подойдёт: по ответу нельзя
// узнать, зарегистрирован ли номер.

export const OTP_LEN = 6;
export const OTP_TTL = 5 * 60_000;
export const OTP_TRIES = 3;

export interface Otp {
  code: string;
  /** Есть ли человек с этим номером: если нет — код не подойдёт никогда */
  valid: boolean;
  until: number;
  tries: number;
}

/** 6 случайных цифр без перекоса распределения */
function digits(n: number): string {
  const lim = 4_294_000_000; // кратно 10^6, меньше 2^32
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    if (buf[0] < lim) return String(buf[0] % 10 ** n).padStart(n, '0');
  }
}

export const newOtp = (valid: boolean, now: number): Otp => ({ code: digits(OTP_LEN), valid, until: now + OTP_TTL, tries: 0 });

/** Сравнение строк одинаковой длины без раннего выхода */
function same(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

export type OtpResult = 'ok' | 'wrong' | 'expired' | 'spent';
export function checkOtp(o: Otp, input: string, now: number): OtpResult {
  if (now > o.until) return 'expired';
  if (o.tries >= OTP_TRIES) return 'spent';
  const v = input.replace(/\D/g, '');
  if (o.valid && same(v, o.code)) return 'ok';
  o.tries++;
  return o.tries >= OTP_TRIES ? 'spent' : 'wrong';
}

// ---------- Сеансы ----------
// Сотрудник: сеанс общий для вкладок приложения (localStorage) и кончается после 30 минут без
// действий и не позже чем через 12 часов — компьютер в регистратуре общий; выход в одной вкладке
// закрывает все. Пациент: во вкладке — тоже 30 минут без действий (закрытую вкладку браузер
// восстанавливает вместе с хранилищем), а если он сам попросил «не выходить на этом
// устройстве» — в localStorage на 30 дней. Перевыпуск кода клиникой закрывает все сеансы
// пациента, начатые раньше (карточку потеряли — старый вход больше не действует).

export const STAFF_SESSION_KEY = 'jv:staff:session';
export const PATIENT_SESSION_KEY = 'jv:patient:session';
export const IDLE_MS = 30 * 60_000;
export const STAFF_MAX_MS = 12 * 3_600_000;
export const PATIENT_MAX_MS = 12 * 3_600_000;
export const PATIENT_KEEP_MS = 30 * 86_400_000;

export interface StaffSession { sid: string; at: number; seen: number }
/**
 * Кабинет по номеру телефона, подтверждённому SMS. pid — открытое лечение (карточка), '' — в кабинете
 * ещё нет карточек; cv — «версия» её кода: перевыпуск кода её меняет; seen — последнее действие.
 */
export interface PatientSession { phone: string; pid: string; at: number; seen: number; keep: boolean; cv: number }

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const id = (x: unknown): x is string => typeof x === 'string' && /^[a-z0-9-]{1,40}$/i.test(x);
const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

export function parseStaffSession(raw: string | null): StaffSession | null {
  if (!raw) return null;
  try {
    const x: unknown = JSON.parse(raw);
    return isObj(x) && id(x.sid) && num(x.at) && num(x.seen) ? { sid: x.sid, at: x.at, seen: x.seen } : null;
  } catch { return null; }
}
export function parsePatientSession(raw: string | null): PatientSession | null {
  if (!raw) return null;
  try {
    const x: unknown = JSON.parse(raw);
    return isObj(x) && typeof x.phone === 'string' && /^\+996[1-9]\d{8}$/.test(x.phone) && (x.pid === '' || id(x.pid)) && num(x.at) && num(x.seen) && typeof x.keep === 'boolean' && num(x.cv)
      ? { phone: x.phone, pid: x.pid, at: x.at, seen: x.seen, keep: x.keep, cv: x.cv } : null;
  } catch { return null; }
}

/** Сеанс сотрудника ещё действует: были действия за последние 30 минут и не дольше 12 часов */
export const staffAlive = (s: StaffSession, now: number) =>
  s.at <= now + 60_000 && s.seen <= now + 60_000 && now - s.seen < IDLE_MS && now - s.at < STAFF_MAX_MS;

/** Сеанс пациента: открытая карточка всё ещё в кабинете с тем же кодом, срок не истёк, во вкладке — были действия за 30 минут */
export const patientAlive = (s: PatientSession, cardOk: boolean, now: number) =>
  (s.pid === '' || cardOk) && s.at <= now + 60_000 && s.seen <= now + 60_000
  && now - s.at < (s.keep ? PATIENT_KEEP_MS : PATIENT_MAX_MS) && (s.keep || now - s.seen < IDLE_MS);
