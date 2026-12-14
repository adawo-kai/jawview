// Сервер WhatsApp (api/wa/*): подпись Meta, пароль сотрудника, разбор webhook, отправка.
// Хранилище Vercel Blob и сеть Meta подменены — тест ничего никуда не отправляет.
import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const blobs = new Map<string, string>();
vi.mock('@vercel/blob', () => ({
  put: vi.fn(async (k: string, v: string) => { blobs.set(k, v); return { pathname: k }; }),
  list: vi.fn(async ({ prefix }: { prefix: string }) => ({ blobs: [...blobs.keys()].filter((k) => k.startsWith(prefix)).map((pathname) => ({ pathname })), hasMore: false })),
  get: vi.fn(async (k: string) => (blobs.has(k) ? { statusCode: 200, stream: new Response(blobs.get(k)).body } : null)),
  del: vi.fn(async (ks: string[]) => { for (const k of ks) blobs.delete(k); }),
}));

import { allowedTo, atOfKey, cleanPhone, graphBody, graphErr, inKey, parseInbound, signatureOk } from '../server/wa';
import hook from '../api/wa/hook';
import send from '../api/wa/send';
import inbox from '../api/wa/inbox';

const SECRET = 'app-secret-test', KEY = 'staff-key-123456';
const sign = (raw: string, s = SECRET) => 'sha256=' + createHmac('sha256', s).update(raw).digest('hex');
const payload = (msgs: unknown[], contacts: unknown[] = []) => ({
  object: 'whatsapp_business_account',
  entry: [{ id: '1', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', contacts, messages: msgs } }] }],
});
const textMsg = (id: string, from = '996700000011', body = 'Здравствуйте', ts = 1_800_000_000) =>
  ({ from, id, timestamp: String(ts), type: 'text', text: { body } });

beforeEach(() => {
  blobs.clear();
  vi.stubEnv('WA_APP_SECRET', SECRET);
  vi.stubEnv('WA_VERIFY_TOKEN', 'verify-me');
  vi.stubEnv('WA_STAFF_KEY', KEY);
  vi.stubEnv('WA_TOKEN', 'tok');
  vi.stubEnv('WA_PHONE_ID', '123456789012');
  vi.stubEnv('WA_ALLOWED_TO', '');
  vi.stubEnv('BLOB_READ_WRITE_TOKEN', 'blob');
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('server/wa', () => {
  it('подпись: верная проходит, чужая, пустая и без секрета — нет', () => {
    const raw = '{"a":1}';
    expect(signatureOk(raw, sign(raw), SECRET)).toBe(true);
    expect(signatureOk(raw, sign(raw, 'other'), SECRET)).toBe(false);
    expect(signatureOk(raw + ' ', sign(raw), SECRET)).toBe(false);
    expect(signatureOk(raw, null, SECRET)).toBe(false);
    expect(signatureOk(raw, sign(raw), '')).toBe(false);
    expect(signatureOk(raw, 'sha1=abc', SECRET)).toBe(false);
  });
  it('номер: только цифры 8–15, плюс и пробелы убираются', () => {
    expect(cleanPhone('+996 700 000-011')).toBe('996700000011');
    expect(cleanPhone('123')).toBeNull();
    expect(cleanPhone('9967000000111234')).toBeNull();
    expect(cleanPhone('99670000001a')).toBeNull();
    expect(allowedTo('996700000011', '')).toBe(true);
    expect(allowedTo('996700000011', '+996 700 000 011, 996555')).toBe(true);
    expect(allowedTo('996700000012', '996700000011')).toBe(false);
  });
  it('webhook: текст, кнопка и вложение разбираются; статусы и чужие объекты — нет', () => {
    const p = payload([textMsg('wamid.A'), { from: '996700000012', id: 'wamid.B', timestamp: '1800000001', type: 'image', image: {} },
      { from: 'bad', id: 'wamid.C', timestamp: '1', type: 'text', text: { body: 'x' } }], [{ wa_id: '996700000011', profile: { name: 'Бакыт' } }]);
    const m = parseInbound(p);
    expect(m).toHaveLength(2);
    expect(m[0]).toMatchObject({ id: 'wamid.A', from: '996700000011', name: 'Бакыт', text: 'Здравствуйте', at: 1_800_000_000_000 });
    expect(m[1].text).toBe('[image]');
    expect(parseInbound({ object: 'page', entry: [] })).toEqual([]);
    expect(parseInbound(null)).toEqual([]);
    expect(parseInbound({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: { statuses: [{}] } }] }] })).toEqual([]);
  });
  it('ключ в хранилище: по нему видно время и сортировка идёт по времени', () => {
    const a = inKey({ id: 'x/y', from: '1', name: '', text: 't', at: 5 }), b = inKey({ id: 'z', from: '1', name: '', text: 't', at: 1_800_000_000_000 });
    expect(a < b).toBe(true);
    expect(atOfKey(b)).toBe(1_800_000_000_000);
    expect(a).not.toContain('x/y');
  });
  it('тело для Meta и коды ошибок', () => {
    expect(graphBody('996', 'hi', false)).toMatchObject({ type: 'text', to: '996', text: { body: 'hi' } });
    expect(graphBody('996', '', true)).toMatchObject({ type: 'template', template: { name: 'hello_world' } });
    expect(graphErr(131047)).toBe('window');
    expect(graphErr(131030)).toBe('not-allowed');
    expect(graphErr(190)).toBe('token');
    expect(graphErr(1)).toBe('meta');
  });
});

describe('api/wa/hook', () => {
  const url = 'https://x.test/api/wa/hook';
  it('GET: подтверждение только с верным токеном', async () => {
    const ok = await hook.fetch(new Request(`${url}?hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=12345`));
    expect(ok.status).toBe(200);
    expect(await ok.text()).toBe('12345');
    expect((await hook.fetch(new Request(`${url}?hub.mode=subscribe&hub.verify_token=no&hub.challenge=1`))).status).toBe(403);
    expect((await hook.fetch(new Request(`${url}?hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=<script>`))).status).toBe(403);
    vi.stubEnv('WA_VERIFY_TOKEN', '');
    expect((await hook.fetch(new Request(`${url}?hub.mode=subscribe&hub.verify_token=&hub.challenge=1`))).status).toBe(403);
  });
  it('POST: без подписи — 401 и ничего не сохраняется; с подписью — сообщение в хранилище, повтор не дублирует', async () => {
    const raw = JSON.stringify(payload([textMsg('wamid.A')]));
    expect((await hook.fetch(new Request(url, { method: 'POST', body: raw }))).status).toBe(401);
    expect((await hook.fetch(new Request(url, { method: 'POST', body: raw, headers: { 'x-hub-signature-256': sign(raw, 'x') } }))).status).toBe(401);
    expect(blobs.size).toBe(0);
    for (let i = 0; i < 2; i++) {
      const r = await hook.fetch(new Request(url, { method: 'POST', body: raw, headers: { 'x-hub-signature-256': sign(raw) } }));
      expect(r.status).toBe(200);
    }
    expect(blobs.size).toBe(1);
  });
});

describe('api/wa/send и inbox', () => {
  const post = (body: unknown, key: string | null = KEY) => new Request('https://x.test/api/wa/send', {
    method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', ...(key ? { 'x-jv-key': key } : {}) },
  });
  it('без пароля, с чужим или коротким паролем — 401, Meta не вызывается', async () => {
    const f = vi.fn(); vi.stubGlobal('fetch', f);
    expect((await send.fetch(post({ to: '996700000011', text: 'hi' }, null))).status).toBe(401);
    expect((await send.fetch(post({ to: '996700000011', text: 'hi' }, 'wrong-key-123456'))).status).toBe(401);
    vi.stubEnv('WA_STAFF_KEY', 'short');
    expect((await send.fetch(post({ to: '996700000011', text: 'hi' }, 'short'))).status).toBe(401);
    expect(f).not.toHaveBeenCalled();
  });
  it('плохой номер, пустой текст, номер не из списка — отказ', async () => {
    const f = vi.fn(); vi.stubGlobal('fetch', f);
    expect((await send.fetch(post({ to: '12', text: 'hi' }))).status).toBe(400);
    expect((await send.fetch(post({ to: '996700000011', text: '  ' }))).status).toBe(400);
    vi.stubEnv('WA_ALLOWED_TO', '996700000012');
    expect((await send.fetch(post({ to: '996700000011', text: 'hi' }))).status).toBe(403);
    expect(f).not.toHaveBeenCalled();
  });
  it('отправка: правильный адрес и ключ Meta; ошибка Meta превращается в короткий код', async () => {
    const f = vi.fn(async () => Response.json({ messages: [{ id: 'wamid.OUT' }] }));
    vi.stubGlobal('fetch', f);
    const r = await send.fetch(post({ to: '+996 700 000 011', text: 'Ответ врача' }));
    expect(await r.json()).toEqual({ ok: true, id: 'wamid.OUT' });
    const [u, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(u).toBe('https://graph.facebook.com/v26.0/123456789012/messages');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer tok');
    expect(JSON.parse(String(init.body))).toMatchObject({ to: '996700000011', text: { body: 'Ответ врача' } });

    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: { code: 131047, message: 'Re-engagement' } }, { status: 400 })));
    const e = await send.fetch(post({ to: '996700000011', text: 'x' }));
    expect(e.status).toBe(502);
    expect(await e.json()).toEqual({ ok: false, code: 'window' });
  });
  it('inbox: только с паролем; отдаёт новые после курсора и чистит старше 7 дней', async () => {
    const get = (after = '', key: string | null = KEY) => inbox.fetch(new Request(`https://x.test/api/wa/inbox?after=${encodeURIComponent(after)}`, { headers: key ? { 'x-jv-key': key } : {} }));
    expect((await get('', null)).status).toBe(401);
    const now = Date.now();
    const old = { id: 'o', from: '996700000011', name: '', text: 'старое', at: now - 8 * 86_400_000 };
    const m1 = { id: 'a', from: '996700000011', name: '', text: 'раз', at: now - 1000 };
    const m2 = { id: 'b', from: '996700000011', name: '', text: 'два', at: now };
    for (const m of [old, m1, m2]) blobs.set(inKey(m), JSON.stringify(m));
    const r1 = await (await get()).json() as { msgs: { id: string }[]; last: string; cfg: Record<string, boolean> };
    expect(r1.msgs.map((m) => m.id)).toEqual(['a', 'b']);
    expect(blobs.has(inKey(old))).toBe(false);
    expect(r1.cfg).toEqual({ token: true, phone: true, secret: true, verify: true, store: true });
    const r2 = await (await get(r1.last)).json() as { msgs: unknown[] };
    expect(r2.msgs).toEqual([]);
  });
});
