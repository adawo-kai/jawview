/**
 * Новые входящие из WhatsApp для приложения клиники.
 * GET /api/wa/inbox?after=<ключ последнего полученного>, заголовок x-jv-key = WA_STAFF_KEY.
 * Ответ: { cfg, msgs, last }. cfg — что настроено на сервере (да/нет, без значений).
 * Сообщения старше 7 дней удаляются из хранилища.
 */
import { list, get, del } from '@vercel/blob';
import { json, staffOk, config, atOfKey, KEEP_MS, type InMsg } from '../../server/wa.js';

export default {
  async fetch(req: Request): Promise<Response> {
    if (req.method !== 'GET') return json({ ok: false, code: 'method' }, 405);
    if (!staffOk(req)) return json({ ok: false, code: 'key' }, 401);
    const cfg = config();
    if (!cfg.store) return json({ ok: true, cfg, msgs: [], last: '' });

    const after = new URL(req.url).searchParams.get('after') ?? '';
    const keys: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await list({ prefix: 'wa/in/', limit: 1000, cursor });
      keys.push(...page.blobs.map((b) => b.pathname));
      cursor = page.hasMore ? page.cursor : undefined;
    } while (cursor);
    keys.sort();

    const old = keys.filter((k) => atOfKey(k) < Date.now() - KEEP_MS);
    if (old.length) await del(old).catch(() => undefined);

    const fresh = keys.filter((k) => k > after && !old.includes(k)).slice(0, 50);
    const msgs: InMsg[] = [];
    for (const k of fresh) {
      const r = await get(k, { access: 'private', useCache: false });
      if (r?.statusCode !== 200) continue;
      try { msgs.push(JSON.parse(await new Response(r.stream).text()) as InMsg); } catch { /* битый файл пропускаем */ }
    }
    return json({ ok: true, cfg, msgs, last: fresh.at(-1) ?? after });
  },
};
