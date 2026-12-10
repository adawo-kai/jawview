// Упаковщик WebM: структура EBML, длительность, кластеры с ключевыми кадрами и индекс Cues,
// который указывает точно на начало кластеров (иначе в плеерах не работает перемотка).
// Реальный файл из браузера дополнительно проверялся ffprobe: VP9, 300 кадров, 10.000 с.
import { describe, expect, it } from 'vitest';
import { muxWebm, type EncodedFrame } from '../src/viewer/video';

interface Node { id: number; start: number; dataStart: number; end: number }

function readVint(b: Uint8Array, o: number, keepMarker: boolean): { v: number; len: number } {
  const first = b[o];
  let len = 1;
  while (len <= 8 && !(first & (0x80 >> (len - 1)))) len++;
  if (len > 8) throw new Error('bad vint at ' + o);
  let v = keepMarker ? first : first & (0xff >> len);
  for (let i = 1; i < len; i++) v = v * 256 + b[o + i];
  return { v, len };
}
function children(b: Uint8Array, from: number, to: number): Node[] {
  const out: Node[] = [];
  for (let o = from; o < to;) {
    const id = readVint(b, o, true);
    const sz = readVint(b, o + id.len, false);
    const dataStart = o + id.len + sz.len;
    const end = dataStart + sz.v;
    if (end > to) throw new Error('element overflows parent at ' + o);
    out.push({ id: id.v, start: o, dataStart, end });
    o = end;
  }
  return out;
}
const uintOf = (b: Uint8Array, n: Node) => { let v = 0; for (let i = n.dataStart; i < n.end; i++) v = v * 256 + b[i]; return v; };
const strOf = (b: Uint8Array, n: Node) => String.fromCharCode(...b.subarray(n.dataStart, n.end));
const one = (list: Node[], id: number) => { const r = list.filter((n) => n.id === id); expect(r.length).toBe(1); return r[0]; };

function frames(n: number, fps: number, gop: number): EncodedFrame[] {
  return Array.from({ length: n }, (_, i) => ({
    data: Uint8Array.from({ length: 10 + (i % 7) }, (_, k) => (i * 31 + k) & 0xff),
    ts: Math.round((i * 1000) / fps),
    key: i % gop === 0,
  }));
}

describe('muxWebm', () => {
  const fs = frames(300, 30, 60);
  const b = muxWebm(fs, { codecId: 'V_VP9', width: 1280, height: 952, fps: 30 });
  const top = children(b, 0, b.length);

  it('EBML-заголовок webm и один сегмент на весь файл', () => {
    expect(top.map((n) => n.id)).toEqual([0x1a45dfa3, 0x18538067]);
    const h = children(b, top[0].dataStart, top[0].end);
    expect(strOf(b, one(h, 0x4282))).toBe('webm');
    expect(top[1].end).toBe(b.length);
  });

  const seg = children(b, top[1].dataStart, top[1].end);
  const segData = top[1].dataStart;

  it('длительность и шкала времени', () => {
    const info = children(b, one(seg, 0x1549a966).dataStart, one(seg, 0x1549a966).end);
    expect(uintOf(b, one(info, 0x2ad7b1))).toBe(1_000_000);
    const d = one(info, 0x4489);
    const dur = new DataView(b.buffer, b.byteOffset + d.dataStart, 8).getFloat64(0);
    expect(dur).toBeCloseTo(10_000, 0); // 300 кадров по 1/30 с
  });

  it('дорожка: VP9, размер кадра, 30 кадров/с', () => {
    const tracks = one(seg, 0x1654ae6b);
    const te = children(b, one(children(b, tracks.dataStart, tracks.end), 0xae).dataStart, tracks.end);
    expect(strOf(b, one(te, 0x86))).toBe('V_VP9');
    expect(uintOf(b, one(te, 0xd7))).toBe(1);
    expect(uintOf(b, one(te, 0x23e383))).toBe(33_333_333);
    const video = one(te, 0xe0);
    const vv = children(b, video.dataStart, video.end);
    expect(uintOf(b, one(vv, 0xb0))).toBe(1280);
    expect(uintOf(b, one(vv, 0xba))).toBe(952);
  });

  const clusters = seg.filter((n) => n.id === 0x1f43b675);

  it('все кадры на месте, по кластеру на ключевой кадр, кластер начинается с ключевого', () => {
    expect(clusters.length).toBe(5);
    let count = 0;
    for (const c of clusters) {
      const ch = children(b, c.dataStart, c.end);
      const ctc = uintOf(b, one(ch, 0xe7));
      const blocks = ch.filter((n) => n.id === 0xa3);
      blocks.forEach((blk, k) => {
        expect(b[blk.dataStart]).toBe(0x81); // дорожка 1
        const rel = (b[blk.dataStart + 1] << 8) | b[blk.dataStart + 2];
        const f = fs[count];
        expect(ctc + rel).toBe(f.ts);
        expect(!!(b[blk.dataStart + 3] & 0x80)).toBe(f.key);
        expect(k === 0 ? f.key : !f.key).toBe(true);
        expect([...b.subarray(blk.dataStart + 4, blk.end)]).toEqual([...f.data]);
        count++;
      });
    }
    expect(count).toBe(fs.length);
  });

  it('Cues указывают точно на кластеры (перемотка)', () => {
    const cues = one(seg, 0x1c53bb6b);
    expect(cues.start).toBeLessThan(clusters[0].start); // индекс до кластеров — плееру не нужно искать его в конце
    const points = children(b, cues.dataStart, cues.end);
    expect(points.length).toBe(clusters.length);
    points.forEach((p, i) => {
      const pc = children(b, p.dataStart, p.end);
      const pos = one(pc, 0xb7);
      const tp = children(b, pos.dataStart, pos.end);
      expect(uintOf(b, one(tp, 0xf7))).toBe(1);
      expect(segData + uintOf(b, one(tp, 0xf1))).toBe(clusters[i].start);
      expect(uintOf(b, one(pc, 0xb3))).toBe(uintOf(b, one(children(b, clusters[i].dataStart, clusters[i].end), 0xe7)));
    });
  });

  it('ошибки: нет кадров, первый кадр не ключевой', () => {
    const t = { codecId: 'V_VP8' as const, width: 2, height: 2, fps: 30 };
    expect(() => muxWebm([], t)).toThrow();
    expect(() => muxWebm([{ data: new Uint8Array(1), ts: 0, key: false }], t)).toThrow();
  });

  it('длинный отрезок без ключевых кадров делится на кластеры (время блока — 16 бит)', () => {
    const long = Array.from({ length: 80 }, (_, i) => ({ data: new Uint8Array(3), ts: i * 1000, key: i === 0 }));
    const out = muxWebm(long, { codecId: 'V_VP8', width: 2, height: 2, fps: 1 });
    const tt = children(out, 0, out.length);
    const s2 = children(out, tt[1].dataStart, tt[1].end);
    expect(s2.filter((n) => n.id === 0x1f43b675).length).toBeGreaterThan(2);
    // перемотка — только на ключевой кадр: точка Cues одна, на первом кластере
    const cues = s2.find((n) => n.id === 0x1c53bb6b)!;
    expect(children(out, cues.dataStart, cues.end).length).toBe(1);
  });
});
