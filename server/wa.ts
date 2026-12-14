/**
 * WhatsApp через Meta Cloud API — общая часть серверных функций (api/wa/*).
 *
 * Пилот на тестовом номере Meta: только фейковые данные, без настоящих пациентов.
 * Все ключи — в переменных окружения Vercel, в коде и в репозитории их нет:
 *   WA_TOKEN         — ключ доступа Meta (WhatsApp → API Setup)
 *   WA_PHONE_ID      — Phone number ID отправителя
 *   WA_APP_SECRET    — App Secret приложения Meta: им подписан каждый webhook
 *   WA_VERIFY_TOKEN  — придуманная строка для подтверждения webhook в Meta
 *   WA_STAFF_KEY     — пароль, который сотрудник вводит в приложении клиники
 *   WA_ALLOWED_TO    — (необязательно) номера через запятую, на которые можно писать
 *   WA_GRAPH_VERSION — (необязательно) версия Graph API, по умолчанию v26.0
 *   BLOB_READ_WRITE_TOKEN — хранилище Vercel Blob (подставляет сам Vercel)
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

export const env = (k: string): string => (process.env[k] ?? '').trim();

/** Ответ JSON без кэша: в ответах номера телефонов и тексты */
export const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });

const eq = (a: string, b: string) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/** Подпись Meta: X-Hub-Signature-256 = sha256=HMAC(App Secret, тело как пришло) */
export function signatureOk(raw: string, header: string | null, secret: string): boolean {
  if (!secret || !header || !header.startsWith('sha256=')) return false;
  const want = 'sha256=' + createHmac('sha256', secret).update(raw, 'utf8').digest('hex');
  return eq(header, want);
}

/** Сотрудник клиники: пароль WA_STAFF_KEY в заголовке x-jv-key. Короткий пароль не принимается вовсе */
export function staffOk(req: Request): boolean {
  const key = env('WA_STAFF_KEY'), got = req.headers.get('x-jv-key') ?? '';
  return key.length >= 12 && eq(got, key);
}

/** Номер для Meta: только цифры, 8–15 знаков (без «+») */
export function cleanPhone(v: unknown): string | null {
  const d = String(v ?? '').replace(/[\s()+-]/g, '');
  return /^\d{8,15}$/.test(d) ? d : null;
}

/** Если задан список WA_ALLOWED_TO — писать можно только на эти номера */
export function allowedTo(to: string, list = env('WA_ALLOWED_TO')): boolean {
  if (!list) return true;
  return list.split(',').map(cleanPhone).includes(to);
}

export const MAX_TEXT = 1000;
export const cleanText = (v: unknown): string => String(v ?? '').replace(/\r\n?/g, '\n').trim().slice(0, MAX_TEXT);

export interface InMsg { id: string; from: string; name: string; text: string; at: number }

/** Входящие сообщения из webhook Meta. Статусы доставки и прочие события пропускаются */
export function parseInbound(body: unknown): InMsg[] {
  const out: InMsg[] = [];
  const entries = (body as { object?: string; entry?: unknown[] })?.entry;
  if ((body as { object?: string })?.object !== 'whatsapp_business_account' || !Array.isArray(entries)) return out;
  for (const e of entries) {
    for (const ch of ((e as { changes?: unknown[] })?.changes ?? [])) {
      const v = (ch as { field?: string; value?: Record<string, unknown> });
      if (v?.field !== 'messages' || !v.value) continue;
      const names = new Map<string, string>();
      for (const c of (v.value.contacts as { wa_id?: string; profile?: { name?: string } }[] | undefined) ?? []) {
        if (c?.wa_id) names.set(String(c.wa_id), String(c.profile?.name ?? '').slice(0, 80));
      }
      for (const m of (v.value.messages as Record<string, unknown>[] | undefined) ?? []) {
        const from = cleanPhone(m?.from), id = String(m?.id ?? '');
        if (!from || !/^[\w.:=+/-]{1,200}$/.test(id)) continue;
        const type = String(m.type ?? '');
        const text = type === 'text' ? cleanText((m.text as { body?: string })?.body)
          : type === 'button' ? cleanText((m.button as { text?: string })?.text)
          : `[${type.replace(/\W/g, '').slice(0, 20) || 'message'}]`;
        if (!text) continue;
        const ts = Number(m.timestamp) * 1000;
        out.push({ id, from, name: names.get(from) ?? '', text, at: Number.isFinite(ts) && ts > 0 ? ts : Date.now() });
      }
    }
  }
  return out;
}

/** Ключ в хранилище: время с нулями впереди — список по имени идёт по времени */
export const inKey = (m: InMsg) => `wa/in/${String(m.at).padStart(13, '0')}-${m.id.replace(/[^\w-]/g, '_').slice(-60)}.json`;
export const KEEP_MS = 7 * 24 * 3600 * 1000;
export const atOfKey = (key: string) => Number(key.slice(6, 19));

/** Тело запроса к Meta: текст или шаблон hello_world (первое сообщение вне 24-часового окна) */
export function graphBody(to: string, text: string, hello: boolean) {
  return hello
    ? { messaging_product: 'whatsapp', to, type: 'template', template: { name: 'hello_world', language: { code: 'en_US' } } }
    : { messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'text', text: { body: text, preview_url: true } };
}

/** Ошибка Meta → короткий код для приложения (подробности остаются в логах Vercel) */
export function graphErr(code: unknown): string {
  const c = Number(code);
  if (c === 131047) return 'window';      // прошло больше 24 часов: сначала шаблон
  if (c === 131030) return 'not-allowed';  // тестовый номер: получатель не добавлен в список Meta
  if (c === 190) return 'token';           // ключ Meta истёк (временный живёт сутки)
  if (c === 131026) return 'no-wa';        // у получателя нет WhatsApp
  return 'meta';
}

/** Что настроено на сервере — без значений, только да/нет */
export const config = () => ({
  token: !!env('WA_TOKEN'), phone: !!env('WA_PHONE_ID'), secret: !!env('WA_APP_SECRET'),
  verify: !!env('WA_VERIFY_TOKEN'), store: !!env('BLOB_READ_WRITE_TOKEN'),
});
