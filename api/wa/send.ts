/**
 * Отправить сообщение в WhatsApp от номера клиники.
 * POST /api/wa/send, заголовок x-jv-key = WA_STAFF_KEY, тело { to, text } или { to, hello: true }.
 */
import { env, json, staffOk, cleanPhone, cleanText, allowedTo, graphBody, graphErr } from '../../server/wa.js';

export default {
  async fetch(req: Request): Promise<Response> {
    if (req.method !== 'POST') return json({ ok: false, code: 'method' }, 405);
    if (!staffOk(req)) return json({ ok: false, code: 'key' }, 401);
    const token = env('WA_TOKEN'), phoneId = env('WA_PHONE_ID');
    if (!token || !/^\d{5,25}$/.test(phoneId)) return json({ ok: false, code: 'setup' }, 503);

    let b: { to?: unknown; text?: unknown; hello?: unknown };
    try { b = (await req.json()) as typeof b; } catch { return json({ ok: false, code: 'bad' }, 400); }
    const to = cleanPhone(b?.to), hello = b?.hello === true, text = cleanText(b?.text);
    if (!to || (!hello && !text)) return json({ ok: false, code: 'bad' }, 400);
    if (!allowedTo(to)) return json({ ok: false, code: 'not-allowed' }, 403);

    const ver = /^v\d{2}\.\d$/.test(env('WA_GRAPH_VERSION')) ? env('WA_GRAPH_VERSION') : 'v26.0';
    let res: Response;
    try {
      res = await fetch(`https://graph.facebook.com/${ver}/${phoneId}/messages`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify(graphBody(to, text, hello)),
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      return json({ ok: false, code: 'network' }, 502);
    }
    const data = await res.json().catch(() => ({})) as { messages?: { id?: string }[]; error?: { code?: number; message?: string } };
    if (!res.ok) {
      // текст ошибки Meta — только в логи: в нём бывают номера
      console.error('wa send', res.status, data?.error?.code, data?.error?.message);
      return json({ ok: false, code: graphErr(data?.error?.code) }, 502);
    }
    return json({ ok: true, id: data?.messages?.[0]?.id ?? '' });
  },
};
