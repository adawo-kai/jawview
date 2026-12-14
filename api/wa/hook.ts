/**
 * Webhook для Meta: адрес https://<сайт>/api/wa/hook
 * GET — подтверждение адреса (hub.verify_token = WA_VERIFY_TOKEN).
 * POST — входящие сообщения. Принимаются только с верной подписью App Secret.
 */
import { put } from '@vercel/blob';
import { env, signatureOk, parseInbound, inKey } from '../../server/wa.js';

const text = (body: string, status: number) =>
  new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });

export default {
  async fetch(req: Request): Promise<Response> {
    if (req.method === 'GET') {
      const q = new URL(req.url).searchParams, want = env('WA_VERIFY_TOKEN');
      const challenge = q.get('hub.challenge') ?? '';
      if (want && q.get('hub.mode') === 'subscribe' && q.get('hub.verify_token') === want && /^[\w-]{1,200}$/.test(challenge)) {
        return text(challenge, 200);
      }
      return text('Forbidden', 403);
    }
    if (req.method !== 'POST') return text('Method Not Allowed', 405);

    const raw = await req.text();
    if (raw.length > 1_000_000) return text('Too Large', 413);
    if (!signatureOk(raw, req.headers.get('x-hub-signature-256'), env('WA_APP_SECRET'))) return text('Unauthorized', 401);
    let body: unknown;
    try { body = JSON.parse(raw); } catch { return text('Bad Request', 400); }

    // повтор доставки от Meta перезапишет тот же файл (allowOverwrite) — дубля не будет
    for (const m of parseInbound(body)) {
      await put(inKey(m), JSON.stringify(m), {
        access: 'private', contentType: 'application/json', addRandomSuffix: false, allowOverwrite: true,
      });
    }
    return text('OK', 200);
  },
};
