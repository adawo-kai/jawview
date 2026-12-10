// Видео вращения снимка: кадры кодирует сам браузер (WebCodecs, VP9/VP8), а в файл WebM
// их складывает этот маленький упаковщик. Всё происходит на компьютере пользователя —
// в сеть ничего не уходит (страница и не может: connect-src 'none').
//
// Почему не MediaRecorder: он пишет в реальном времени, и на слабой видеокарте видео выходит
// рваным, а Chrome не записывает длительность — в плеере не работает перемотка. Здесь каждый
// кадр рисуется и кодируется по очереди, поэтому видео всегда ровно 30 кадров/с.

export interface EncodedFrame {
  data: Uint8Array;
  /** время кадра, мс */
  ts: number;
  key: boolean;
}

export interface WebmTrack {
  codecId: 'V_VP9' | 'V_VP8';
  width: number;
  height: number;
  fps: number;
}

// ---------- EBML ----------
function concat(parts: Uint8Array[]): Uint8Array {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
/** ID элемента записывается как есть (маркер длины уже входит в ID) */
function idBytes(id: number): Uint8Array {
  const b: number[] = [];
  for (let v = id; v > 0; v = Math.floor(v / 256)) b.unshift(v & 0xff);
  return Uint8Array.from(b);
}
/** размер — всегда 8 байт: так размеры элементов известны заранее и их легко пересчитать */
function size8(n: number): Uint8Array {
  const b = new Uint8Array(8);
  b[0] = 0x01;
  for (let i = 7, v = n; i >= 1; i--, v = Math.floor(v / 256)) b[i] = v & 0xff;
  return b;
}
function el(id: number, ...body: Uint8Array[]): Uint8Array {
  const data = concat(body);
  return concat([idBytes(id), size8(data.length), data]);
}
function uint(id: number, v: number, len = 0): Uint8Array {
  const b: number[] = [];
  for (let x = v; x > 0; x = Math.floor(x / 256)) b.unshift(x & 0xff);
  while (b.length < Math.max(1, len)) b.unshift(0);
  return el(id, Uint8Array.from(b));
}
function str(id: number, s: string): Uint8Array {
  return el(id, Uint8Array.from(s, (c) => c.charCodeAt(0) & 0x7f));
}
function f64(id: number, v: number): Uint8Array {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setFloat64(0, v);
  return el(id, b);
}

/**
 * Упаковать закодированные кадры одной видеодорожки в WebM с длительностью и индексом
 * для перемотки (Cues). Новый кластер начинается с каждого ключевого кадра.
 */
export function muxWebm(frames: EncodedFrame[], t: WebmTrack): Uint8Array {
  if (!frames.length) throw new Error('no frames');
  if (!frames[0].key) throw new Error('first frame must be a key frame');
  const frameMs = 1000 / t.fps;

  // кластеры
  const clusters: { ts: number; key: boolean; bytes: Uint8Array }[] = [];
  let cur: { ts: number; key: boolean; blocks: Uint8Array[] } | null = null;
  const flush = () => { if (cur) clusters.push({ ts: cur.ts, key: cur.key, bytes: el(0x1f43b675, uint(0xe7, cur.ts), ...cur.blocks) }); };
  for (const f of frames) {
    if (!cur || f.key || f.ts - cur.ts > 30_000) { flush(); cur = { ts: f.ts, key: f.key, blocks: [] }; }
    const rel = f.ts - cur.ts;
    const head = Uint8Array.from([0x81, (rel >> 8) & 0xff, rel & 0xff, f.key ? 0x80 : 0x00]); // дорожка 1, время, флаги
    cur.blocks.push(el(0xa3, head, f.data));
  }
  flush();

  const duration = frames[frames.length - 1].ts + frameMs;
  const info = el(0x1549a966,
    uint(0x2ad7b1, 1_000_000), // TimecodeScale: 1 мс
    f64(0x4489, duration),
    str(0x4d80, 'Jawview'),
    str(0x5741, 'Jawview'),
  );
  const tracks = el(0x1654ae6b, el(0xae,
    uint(0xd7, 1), // TrackNumber
    uint(0x73c5, 1), // TrackUID
    uint(0x83, 1), // TrackType: видео
    uint(0x9c, 0), // FlagLacing
    str(0x86, t.codecId),
    uint(0x23e383, Math.round(1e9 / t.fps)), // DefaultDuration, нс
    el(0xe0, uint(0xb0, t.width), uint(0xba, t.height)),
  ));
  // Cues стоят перед кластерами; поля фиксированной длины, поэтому размер известен до позиций.
  // Точки перемотки — только кластеры, которые начинаются с ключевого кадра
  const cues = (pos: number[]) => el(0x1c53bb6b, ...clusters.flatMap((c, i) => c.key ? [el(0xbb,
    uint(0xb3, c.ts, 8),
    el(0xb7, uint(0xf7, 1), uint(0xf1, pos[i], 8)),
  )] : []));
  const first = info.length + tracks.length + cues(clusters.map(() => 0)).length;
  const pos: number[] = [];
  for (let i = 0, o = first; i < clusters.length; o += clusters[i].bytes.length, i++) pos.push(o);

  const header = el(0x1a45dfa3,
    uint(0x4286, 1), uint(0x42f7, 1), uint(0x42f2, 4), uint(0x42f3, 8),
    str(0x4282, 'webm'), uint(0x4287, 4), uint(0x4285, 2),
  );
  const segment = el(0x18538067, info, tracks, cues(pos), ...clusters.map((c) => c.bytes));
  return concat([header, segment]);
}

// ---------- Кодирование ----------
export interface WebmCodec { codec: string; codecId: WebmTrack['codecId'] }

/** Какой кодек WebM браузер умеет кодировать в таком размере (null — WebCodecs нет) */
export async function pickWebmCodec(width: number, height: number, fps: number): Promise<WebmCodec | null> {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') return null;
  const opts: [string, WebmCodec['codecId']][] = [['vp09.00.40.08', 'V_VP9'], ['vp8', 'V_VP8']]; // VP9 profile 0, level 4 (до 2048×1088), 8 бит
  for (const [codec, codecId] of opts) {
    try {
      const s = await VideoEncoder.isConfigSupported({ codec, width, height, bitrate: 8_000_000, framerate: fps });
      if (s.supported) return { codec, codecId };
    } catch { /* следующий кодек */ }
  }
  return null;
}

/** Следующий кадр экрана — или раньше, если нажали «Стоп»: пока видеокарта занята кадрами видео,
 * браузер может не давать кадр десятки секунд (без видеокарты — ~10 с на кадр), и отмена ждала бы его */
const nextFrame = (signal?: AbortSignal) => new Promise<void>((r) => {
  if (signal?.aborted) return r();
  const done = () => { cancelAnimationFrame(id); signal?.removeEventListener('abort', done); r(); };
  const id = requestAnimationFrame(done);
  signal?.addEventListener('abort', done, { once: true });
});

/**
 * Нарисовать и закодировать seconds·fps кадров. paint(p) рисует кадр на canvas для доли
 * оборота p ∈ [0, 1): последний кадр не повторяет первый, и видео зацикливается без рывка.
 */
export async function encodeWebm(canvas: HTMLCanvasElement, paint: (p: number) => void, o: {
  codec: WebmCodec; seconds: number; fps: number; onProgress?: (p: number) => void; signal?: AbortSignal;
}): Promise<Blob> {
  const { width, height } = canvas;
  const n = Math.max(1, Math.round(o.seconds * o.fps));
  const frames: EncodedFrame[] = [];
  let failed: unknown = null;
  const enc = new VideoEncoder({
    output: (chunk) => {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      frames.push({ data, ts: Math.round(chunk.timestamp / 1000), key: chunk.type === 'key' });
    },
    error: (e) => { failed = e; },
  });
  const cancelled = () => new DOMException('Recording cancelled', 'AbortError');
  // «Стоп» закрывает кодировщик сразу: очередь кадров выбрасывается, а ожидающий flush()
  // отклоняется — иначе отмена на последнем кадре ждала бы всю очередь (без видеокарты — до минуты)
  const onAbort = () => { if (enc.state !== 'closed') enc.close(); };
  o.signal?.addEventListener('abort', onAbort, { once: true });
  try {
    enc.configure({ codec: o.codec.codec, width, height, bitrate: 8_000_000, framerate: o.fps });
    for (let i = 0; i < n; i++) {
      if (o.signal?.aborted) throw cancelled();
      if (failed) throw failed;
      paint(i / n);
      const frame = new VideoFrame(canvas, { timestamp: Math.round((i * 1e6) / o.fps), duration: Math.round(1e6 / o.fps) });
      try { enc.encode(frame, { keyFrame: i % (o.fps * 2) === 0 }); } finally { frame.close(); }
      o.onProgress?.((i + 1) / n);
      await nextFrame(o.signal); // экран успевает обновиться, кнопка «Стоп» отвечает
      // очередь кодировщика полна — ждём; «Стоп» прерывает ожидание сразу (close() ниже выбросит
      // очередь). Без видеокарты кадр кодируется ~10 с, и отмена ждала бы всю очередь — до минуты
      while (enc.encodeQueueSize > 4 && !failed && !o.signal?.aborted) await new Promise((r) => setTimeout(r, 4));
    }
    if (o.signal?.aborted) throw cancelled();
    try { await enc.flush(); } catch (e) { throw o.signal?.aborted ? cancelled() : e; }
    if (failed) throw failed;
    if (o.signal?.aborted) throw cancelled(); // «Стоп» на последнем кадре
  } finally {
    o.signal?.removeEventListener('abort', onAbort);
    if (enc.state !== 'closed') enc.close();
  }
  frames.sort((a, b) => a.ts - b.ts);
  const bytes = muxWebm(frames, { codecId: o.codec.codecId, width, height, fps: o.fps });
  return new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'video/webm' });
}
