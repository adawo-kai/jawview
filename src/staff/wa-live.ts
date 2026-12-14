// Настоящий WhatsApp (пилот на тестовом номере Meta): приложение клиники говорит с сервером /api/wa.
// Включается в этой вкладке паролем сотрудника (WA_STAFF_KEY на Vercel) — пароль живёт в
// sessionStorage и пропадает при закрытии вкладки. Всё остальное приложение остаётся прототипом:
// данные пациентов — в браузере, на сервер уходят только номер и текст сообщения WhatsApp.
import { t } from '../shared/i18n';
import type { Msg, Patient } from '../platform/store';
import { L, toast } from '../platform/ui';
import { actor, ctx, go, store } from './ctx';

const KEY = 'jv:wa:key', CURSOR = 'jv:wa:cursor', SEEN = 'jv:wa:seen';
const POLL_MS = 8000;

export interface WaCfg { token: boolean; phone: boolean; secret: boolean; verify: boolean; store: boolean }
interface InMsg { id: string; from: string; name: string; text: string; at: number }

const ss = {
  get: (k: string) => { try { return sessionStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string | null) => { try { if (v === null) sessionStorage.removeItem(k); else sessionStorage.setItem(k, v); } catch { /* без хранилища — до перезагрузки */ } },
};
const ls = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* ничего */ } },
};

let memKey: string | null = ss.get(KEY);
export let waCfg: WaCfg | null = null;
export const waLiveOn = () => !!memKey;

async function call(path: string, init: RequestInit = {}): Promise<{ status: number; data: Record<string, unknown> }> {
  const res = await fetch(path, { ...init, headers: { ...(init.headers ?? {}), 'x-jv-key': memKey ?? '' }, cache: 'no-store' });
  const data = await res.json().catch(() => ({})) as Record<string, unknown>;
  return { status: res.status, data };
}

/** Включить: пароль проверяется сервером. Ответ — код ошибки или null */
export async function waConnect(key: string): Promise<string | null> {
  memKey = key.trim();
  try {
    const r = await call(`/api/wa/inbox?after=${encodeURIComponent(startCursor())}`);
    if (r.status === 401) { memKey = null; return 'key'; }
    if (r.status !== 200 || r.data.ok !== true) { memKey = null; return 'server'; }
    ss.set(KEY, memKey);
    waCfg = r.data.cfg as WaCfg;
    // старое из хранилища не тащим в переписку: читаем с этой минуты
    if (!ls.get(CURSOR)) ls.set(CURSOR, startCursor());
    startPoll();
    return null;
  } catch { memKey = null; return 'network'; }
}
export function waDisconnect() { memKey = null; waCfg = null; ss.set(KEY, null); stopPoll(); }

const startCursor = () => `wa/in/${String(Date.now() - 60_000).padStart(13, '0')}`;

/** Текст для WhatsApp: обычное сообщение — как есть, остальное — коротко и ссылка в кабинет */
function outText(m: Msg): string {
  const link = new URL('../account.html', location.href).href;
  if (m.kind === 'text') return m.text;
  const k = m.kind === 'diagnosis' ? 'dx' : m.kind === 'visit' ? 'visit' : m.kind === 'aftercare' ? 'after' : 'other';
  return `${t(`st.wl.out.${k}`)}\n${link}`;
}

export async function waSend(p: Patient, text: string): Promise<void> {
  if (!memKey) return;
  try {
    const r = await call('/api/wa/send', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ to: p.phone, text }) });
    if (r.status === 200 && r.data.ok) { toast(t('st.wl.sent', { n: L(p.name) }), { kind: 'ok' }); return; }
    const code = String(r.data.code ?? 'meta');
    toast(t(`st.wl.e.${['window', 'not-allowed', 'token', 'no-wa', 'setup', 'key'].includes(code) ? code : 'meta'}`), { kind: 'err' });
  } catch { toast(t('st.wl.e.network'), { kind: 'err' }); }
}

// ---------- Входящие ----------
let timer: number | undefined, busy = false;
function seen(): string[] { try { const v = JSON.parse(ls.get(SEEN) ?? '[]'); return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []; } catch { return []; } }

export async function waPull(): Promise<void> {
  const a = actor();
  if (!memKey || busy || !a || document.visibilityState === 'hidden') return;
  const c = store.staffMe(a).c;
  if (!c.wa) return;
  busy = true;
  try {
    const r = await call(`/api/wa/inbox?after=${encodeURIComponent(ls.get(CURSOR) ?? startCursor())}`);
    if (r.status === 401) { waDisconnect(); toast(t('st.wl.e.key'), { kind: 'err' }); ctx.render(); return; }
    if (r.status !== 200 || r.data.ok !== true) return;
    waCfg = r.data.cfg as WaCfg;
    const done = seen(), msgs = (r.data.msgs as InMsg[]) ?? [];
    let opened: string | null = null;
    for (const m of msgs) {
      if (!m?.id || done.includes(m.id)) continue;
      done.push(m.id);
      const pid = store.waInbound(c.id, `+${m.from}`, m.text);
      if (pid) opened = pid;
      else toast(t('st.wl.unknown', { p: `+${m.from}` }), { kind: 'info' });
    }
    ls.set(SEEN, JSON.stringify(done.slice(-300)));
    if (typeof r.data.last === 'string' && r.data.last) ls.set(CURSOR, r.data.last);
    if (opened) {
      const id = opened, mine = store.rows(a, { mine: true }).some((x) => x.p.id === id);
      toast(t('st.wl.in'), { action: [t('st.open'), () => go(mine ? `#/inbox/${id}` : `#/p/${id}`)] });
      ctx.render();
    }
  } catch { /* нет сети — попробуем в следующий раз */ } finally { busy = false; }
}
function startPoll() { stopPoll(); timer = window.setInterval(() => { void waPull(); }, POLL_MS); void waPull(); }
function stopPoll() { if (timer !== undefined) clearInterval(timer); timer = undefined; }

/** Подключение при загрузке приложения: ответы врача с пометкой WhatsApp уходят на сервер */
export function waInit() {
  store.onWaOut = (m, p) => { if (memKey) void waSend(p, outText(m)); };
  if (memKey) startPoll();
}
