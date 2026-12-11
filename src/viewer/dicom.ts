// Минимальный, но честный парсер DICOM для КЛКТ/КТ.
// Поддержка: Implicit/Explicit VR Little Endian, Deflated, RLE Lossless, JPEG Lossless,
// JPEG-LS, JPEG 2000, JPEG с потерями 8/12 бит (декодеры в ./codecs), одиночные срезы и
// Enhanced multi-frame. HTJ2K, прогрессивный JPEG и цвет — понятная ошибка.

export const TS = {
  implicitLE: '1.2.840.10008.1.2',
  explicitLE: '1.2.840.10008.1.2.1',
  deflated: '1.2.840.10008.1.2.1.99',
  explicitBE: '1.2.840.10008.1.2.2',
  rle: '1.2.840.10008.1.2.5',
} as const;

const TS_NAMES: Record<string, string> = {
  '1.2.840.10008.1.2': 'Implicit VR Little Endian',
  '1.2.840.10008.1.2.1': 'Explicit VR Little Endian',
  '1.2.840.10008.1.2.1.99': 'Deflated Explicit VR LE',
  '1.2.840.10008.1.2.2': 'Explicit VR Big Endian',
  '1.2.840.10008.1.2.5': 'RLE Lossless',
  '1.2.840.10008.1.2.4.50': 'JPEG Baseline',
  '1.2.840.10008.1.2.4.51': 'JPEG Extended',
  '1.2.840.10008.1.2.4.57': 'JPEG Lossless',
  '1.2.840.10008.1.2.4.70': 'JPEG Lossless SV1',
  '1.2.840.10008.1.2.4.80': 'JPEG-LS Lossless',
  '1.2.840.10008.1.2.4.81': 'JPEG-LS Near-lossless',
  '1.2.840.10008.1.2.4.90': 'JPEG 2000 Lossless',
  '1.2.840.10008.1.2.4.91': 'JPEG 2000',
  '1.2.840.10008.1.2.4.92': 'JPEG 2000 Part 2 Lossless',
  '1.2.840.10008.1.2.4.93': 'JPEG 2000 Part 2',
  '1.2.840.10008.1.2.4.201': 'HTJ2K Lossless',
  '1.2.840.10008.1.2.4.203': 'HTJ2K',
};
import { CODEC_SUPPORTED, decodeFrame, frameStartMarker, prepareCodec } from './codecs';
export const tsName = (uid: string) => (Object.hasOwn(TS_NAMES, uid) ? TS_NAMES[uid] : uid);
/** Больше кадров в одном файле КЛКТ не бывает (обычно 300–1000) */
export const MAX_FRAMES = 16384;
/** Синтаксис передачи для технического отчёта: известное имя, UID из цифр и точек или «(invalid)» — никакого произвольного текста */
export function tsSafe(s: string): string {
  if (Object.hasOwn(TS_NAMES, s)) return `${s} ${TS_NAMES[s]}`;
  if (Object.values(TS_NAMES).includes(s)) return s;
  return /^[0-9.]{1,64}$/.test(s) ? s : '(invalid)';
}
const SUPPORTED_TS = new Set<string>([TS.implicitLE, TS.explicitLE, TS.deflated, TS.rle, ...CODEC_SUPPORTED]);

const UNDEF = 0xffffffff;
const T = (g: number, e: number) => ((g << 16) | e) >>> 0;

export const TAG = {
  TransferSyntax: T(0x0002, 0x0010),
  CharSet: T(0x0008, 0x0005),
  StudyDate: T(0x0008, 0x0020),
  Modality: T(0x0008, 0x0060),
  Manufacturer: T(0x0008, 0x0070),
  Model: T(0x0008, 0x1090),
  SeriesDescription: T(0x0008, 0x103e),
  PatientName: T(0x0010, 0x0010),
  PatientId: T(0x0010, 0x0020),
  BirthDate: T(0x0010, 0x0030),
  SliceThickness: T(0x0018, 0x0050),
  SpacingBetween: T(0x0018, 0x0088),
  StudyUid: T(0x0020, 0x000d),
  SeriesUid: T(0x0020, 0x000e),
  InstanceNumber: T(0x0020, 0x0013),
  IPP: T(0x0020, 0x0032),
  IOP: T(0x0020, 0x0037),
  SamplesPerPixel: T(0x0028, 0x0002),
  Photometric: T(0x0028, 0x0004),
  NumberOfFrames: T(0x0028, 0x0008),
  Rows: T(0x0028, 0x0010),
  Columns: T(0x0028, 0x0011),
  PixelSpacing: T(0x0028, 0x0030),
  BitsAllocated: T(0x0028, 0x0100),
  BitsStored: T(0x0028, 0x0101),
  PixelRepresentation: T(0x0028, 0x0103),
  Intercept: T(0x0028, 0x1052),
  Slope: T(0x0028, 0x1053),
  SharedFG: T(0x5200, 0x9229),
  PerFrameFG: T(0x5200, 0x9230),
  PixelMeasuresSeq: T(0x0028, 0x9110),
  PlanePositionSeq: T(0x0020, 0x9113),
  PlaneOrientationSeq: T(0x0020, 0x9116),
  PixelValueTransformSeq: T(0x0028, 0x9145),
  PixelData: T(0x7fe0, 0x0010),
} as const;

// Теги-последовательности, которые надо распознать в Implicit VR
const IMPLICIT_SQ = new Set<number>([
  TAG.SharedFG, TAG.PerFrameFG, TAG.PixelMeasuresSeq, TAG.PlanePositionSeq,
  TAG.PlaneOrientationSeq, TAG.PixelValueTransformSeq,
  T(0x0020, 0x9111), T(0x0028, 0x9132), T(0x0008, 0x1115), T(0x0008, 0x1140),
  T(0x0008, 0x1250), T(0x0040, 0x0275), T(0x0008, 0x2112), T(0x0008, 0x1032),
  T(0x0018, 0x9118), T(0x0020, 0x9071), T(0x0018, 0x9117), T(0x0020, 0x9221),
]);
const LONG_VR = new Set(['OB', 'OD', 'OF', 'OL', 'OV', 'OW', 'SQ', 'SV', 'UC', 'UN', 'UR', 'UT', 'UV']);

export interface El {
  vr: string;
  off: number;
  len: number;
  items?: DataSet[];
  fragments?: { off: number; len: number }[];
}
export type DataSet = Map<number, El>;

export class DicomError extends Error {
  constructor(public code: 'not-dicom' | 'unsupported-ts' | 'no-pixels' | 'big-endian' | 'truncated' | 'decode', public detail = '') {
    super(code + (detail ? `: ${detail}` : ''));
  }
}

class Reader {
  v: DataView;
  constructor(public buf: Uint8Array, public explicit: boolean) {
    this.v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  u16(o: number) { return this.v.getUint16(o, true); }
  u32(o: number) { return this.v.getUint32(o, true); }

  /** Разбор набора элементов. stopAtPixel — для быстрого чтения заголовка. */
  dataset(start: number, end: number, stopAtPixel = false, depth = 0): { ds: DataSet; next: number; pixelSeen: boolean } {
    const ds: DataSet = new Map();
    if (depth > 16) return { ds, next: end, pixelSeen: false }; // так глубоко вложенных последовательностей в снимках не бывает
    let off = start;
    const max = Math.min(end, this.buf.length);
    while (off + 8 <= max) {
      const g = this.u16(off);
      const e = this.u16(off + 2);
      const tag = ((g << 16) | e) >>> 0;
      if (g === 0xfffe) {
        // разделитель элемента последовательности
        if (e === 0xe00d || e === 0xe0dd) return { ds, next: off + 8, pixelSeen: false };
        off += 8;
        continue;
      }
      let vr: string;
      let len: number;
      let hdr: number;
      if (this.explicit || g === 0x0002) {
        vr = String.fromCharCode(this.buf[off + 4], this.buf[off + 5]);
        if (!/^[A-Z]{2}$/.test(vr)) {
          // кривой файл: VR не похож на VR — пробуем как implicit
          vr = 'UN';
          len = this.u32(off + 4);
          hdr = 8;
        } else if (LONG_VR.has(vr)) {
          if (off + 12 > this.buf.length) break;
          len = this.u32(off + 8);
          hdr = 12;
        } else {
          len = this.u16(off + 6);
          hdr = 8;
        }
      } else {
        len = this.u32(off + 4);
        hdr = 8;
        vr = IMPLICIT_SQ.has(tag) ? 'SQ' : 'UN';
      }
      const valOff = off + hdr;

      if (tag === TAG.PixelData) {
        const el: El = { vr, off: valOff, len };
        ds.set(tag, el);
        if (stopAtPixel) return { ds, next: valOff, pixelSeen: true };
        if (len === UNDEF) {
          el.fragments = [];
          let p = valOff;
          while (p + 8 <= this.buf.length) {
            const ig = this.u16(p), ie = this.u16(p + 2), il = this.u32(p + 4);
            if (ig !== 0xfffe) break;
            if (ie === 0xe0dd) { p += 8; break; }
            el.fragments.push({ off: p + 8, len: il });
            p += 8 + il;
          }
          off = p;
        } else {
          off = valOff + len;
        }
        continue;
      }

      const isSeq = vr === 'SQ' || (len === UNDEF && vr === 'UN');
      if (isSeq) {
        const items: DataSet[] = [];
        let p = valOff;
        const seqEnd = len === UNDEF ? this.buf.length : Math.min(this.buf.length, valOff + len);
        while (p + 8 <= seqEnd) {
          const ig = this.u16(p), ie = this.u16(p + 2), il = this.u32(p + 4);
          if (ig !== 0xfffe) break;
          if (ie === 0xe0dd) { p += 8; break; }
          if (ie === 0xe000) {
            const itemEnd = il === UNDEF ? this.buf.length : p + 8 + il;
            const r = this.dataset(p + 8, itemEnd, false, depth + 1);
            items.push(r.ds);
            p = il === UNDEF ? r.next : itemEnd;
          } else {
            p += 8;
          }
        }
        ds.set(tag, { vr: 'SQ', off: valOff, len, items });
        off = len === UNDEF ? p : valOff + len;
        continue;
      }

      if (len === UNDEF) break; // неизвестная конструкция — дальше не читаем
      if (valOff + len > this.buf.length) {
        // заголовок обрезан (быстрое чтение) — то, что успели, годится
        break;
      }
      ds.set(tag, { vr, off: valOff, len });
      off = valOff + len;
    }
    return { ds, next: off, pixelSeen: false };
  }
}

function decoderFor(charset: string | undefined): TextDecoder {
  const cs = (charset ?? '').toUpperCase();
  try {
    if (cs.includes('192')) return new TextDecoder('utf-8');
    if (cs.includes('144')) return new TextDecoder('iso-8859-5');
    if (cs.includes('100')) return new TextDecoder('windows-1252');
  } catch { /* fallthrough */ }
  return new TextDecoder('utf-8', { fatal: true });
}

export interface DicomHeader {
  ts: string;
  explicit: boolean;
  bodyStart: number;
  ds: DataSet;
  buf: Uint8Array;
  pixelOffset: number | null;
}

export class DicomFile {
  constructor(private h: DicomHeader) {}
  private dec?: TextDecoder;

  get ts() { return this.h.ts; }
  get supported() { return SUPPORTED_TS.has(this.h.ts); }
  get hasPixels() { return this.h.ds.has(TAG.PixelData) || this.h.pixelOffset !== null; }

  private raw(tag: number, ds = this.h.ds): Uint8Array | null {
    const el = ds.get(tag);
    if (!el || el.len === UNDEF || el.vr === 'SQ') return null;
    return this.h.buf.subarray(el.off, el.off + el.len);
  }
  str(tag: number, ds = this.h.ds): string | undefined {
    const b = this.raw(tag, ds);
    if (!b) return undefined;
    let s: string;
    if (!this.dec) this.dec = decoderFor(this.strAscii(TAG.CharSet));
    try {
      s = this.dec.decode(b);
    } catch {
      // кириллица без указанной кодировки — частый случай на местных аппаратах
      s = new TextDecoder('windows-1251').decode(b);
    }
    return s.replace(/[\0\s]+$/g, '').trim() || undefined;
  }
  private strAscii(tag: number): string | undefined {
    const b = this.raw(tag);
    if (!b) return undefined;
    let s = '';
    for (const c of b) s += String.fromCharCode(c);
    return s.replace(/[\0\s]+$/g, '').trim();
  }
  us(tag: number, ds = this.h.ds): number | undefined {
    const b = this.raw(tag, ds);
    if (!b || b.length < 2) return undefined;
    const el = ds.get(tag)!;
    // В implicit VR US-поля тоже двухбайтовые; IS — строка
    if (el.vr === 'IS' || el.vr === 'DS') return this.num(tag, ds);
    return b[0] | (b[1] << 8);
  }
  nums(tag: number, ds = this.h.ds): number[] | undefined {
    const b = this.raw(tag, ds);
    if (!b) return undefined;
    let s = '';
    for (const c of b) s += String.fromCharCode(c);
    const out = s.split('\\').map((x) => parseFloat(x.trim())).filter((x) => Number.isFinite(x));
    return out.length ? out : undefined;
  }
  num(tag: number, ds = this.h.ds): number | undefined {
    return this.nums(tag, ds)?.[0];
  }
  seq(tag: number, ds = this.h.ds): DataSet[] | undefined {
    return ds.get(tag)?.items;
  }
  get ds() { return this.h.ds; }

  // ---------- Геометрия и пиксели ----------
  get rows() { return this.us(TAG.Rows) ?? 0; }
  get cols() { return this.us(TAG.Columns) ?? 0; }
  /** Число кадров из файла — чужие данные: «200000000» или «1e300» не должны вешать вкладку */
  get frames() { const n = Math.round(this.num(TAG.NumberOfFrames) ?? 1); return Number.isFinite(n) ? Math.min(Math.max(1, n), MAX_FRAMES) : 1; }
  get bitsAllocated() { return this.us(TAG.BitsAllocated) ?? 16; }
  get bitsStored() { return this.us(TAG.BitsStored) ?? this.bitsAllocated; }
  get signed() { return (this.us(TAG.PixelRepresentation) ?? 0) === 1; }
  get samples() { return this.us(TAG.SamplesPerPixel) ?? 1; }
  get mono1() { return (this.strAscii(TAG.Photometric) ?? '').includes('MONOCHROME1'); }

  private shared(seqTag: number, tag: number): number[] | undefined {
    const sh = this.seq(TAG.SharedFG)?.[0];
    const inner = sh && this.seq(seqTag, sh)?.[0];
    return inner ? this.nums(tag, inner) : undefined;
  }
  private perFrame(f: number, seqTag: number, tag: number): number[] | undefined {
    const pf = this.seq(TAG.PerFrameFG)?.[f];
    const inner = pf && this.seq(seqTag, pf)?.[0];
    return inner ? this.nums(tag, inner) : undefined;
  }

  get pixelSpacing(): [number, number] | undefined {
    const ps = this.nums(TAG.PixelSpacing) ?? this.shared(TAG.PixelMeasuresSeq, TAG.PixelSpacing)
      ?? this.perFrame(0, TAG.PixelMeasuresSeq, TAG.PixelSpacing);
    return ps && ps.length >= 2 ? [ps[0], ps[1]] : undefined;
  }
  get sliceThickness(): number | undefined {
    return this.num(TAG.SliceThickness) ?? this.shared(TAG.PixelMeasuresSeq, TAG.SliceThickness)?.[0];
  }
  get spacingBetween(): number | undefined {
    return this.num(TAG.SpacingBetween) ?? this.shared(TAG.PixelMeasuresSeq, TAG.SpacingBetween)?.[0];
  }
  get iop(): number[] | undefined {
    const v = this.nums(TAG.IOP) ?? this.shared(TAG.PlaneOrientationSeq, TAG.IOP)
      ?? this.perFrame(0, TAG.PlaneOrientationSeq, TAG.IOP);
    return v && v.length === 6 ? v : undefined;
  }
  ipp(frame = 0): number[] | undefined {
    if (this.frames > 1) {
      const v = this.perFrame(frame, TAG.PlanePositionSeq, TAG.IPP);
      if (v && v.length === 3) return v;
    }
    const v = this.nums(TAG.IPP);
    return v && v.length === 3 ? v : undefined;
  }
  get rescale(): { slope: number; intercept: number; present: boolean } {
    let slope = this.num(TAG.Slope);
    let intercept = this.num(TAG.Intercept);
    if (slope === undefined) slope = this.shared(TAG.PixelValueTransformSeq, TAG.Slope)?.[0];
    if (intercept === undefined) intercept = this.shared(TAG.PixelValueTransformSeq, TAG.Intercept)?.[0];
    return { slope: slope ?? 1, intercept: intercept ?? 0, present: intercept !== undefined };
  }

  /** Сжатые данные кадра f: по таблице смещений, по фрагменту на кадр или по маркеру начала кадра */
  private frameData(frags: { off: number; len: number }[], f: number): Uint8Array {
    const buf = this.h.buf;
    // длины из файла: битый или обрезанный файл не должен давать RangeError
    const fit = (q: { off: number; len: number }) => ({ off: q.off, len: Math.max(0, Math.min(q.len, buf.length - q.off)) });
    const items = frags.slice(1).map(fit); // первый — таблица смещений (Basic Offset Table)
    if (!items.length) throw new DicomError('no-pixels');
    const join = (list: { off: number; len: number }[]) => {
      if (list.length === 1) return buf.subarray(list[0].off, list[0].off + list[0].len);
      const out = new Uint8Array(list.reduce((s, q) => s + q.len, 0));
      let o = 0;
      for (const q of list) { out.set(buf.subarray(q.off, q.off + q.len), o); o += q.len; }
      return out;
    };
    const frames = this.frames;
    if (frames === 1) return join(items);
    const bot = fit(frags[0]);
    if (bot.len >= frames * 4) {
      const dv = new DataView(buf.buffer, buf.byteOffset + bot.off, bot.len);
      const base = items[0].off - 8; // смещения считаются от начала первого элемента
      const at = (i: number) => (i < frames ? dv.getUint32(i * 4, true) : Infinity);
      const list = items.filter((q) => { const rel = q.off - 8 - base; return rel >= at(f) && rel < at(f + 1); });
      if (list.length) return join(list);
    }
    if (items.length === frames) return join([items[f]]);
    // без таблицы и фрагментов больше, чем кадров: новый кадр начинается с маркера SOI/SOC
    const mk = frameStartMarker(this.h.ts);
    const starts = (q: { off: number; len: number }) => q.len >= mk.length && mk.every((b, i) => buf[q.off + i] === b);
    let frame = -1;
    const list: { off: number; len: number }[] = [];
    for (const q of items) {
      if (starts(q) || frame < 0) frame++;
      if (frame === f) list.push(q);
      else if (frame > f) break;
    }
    if (!list.length) throw new DicomError('truncated');
    return join(list);
  }

  /** Кадр в виде значений (с учётом slope/intercept), обрезанных в int16 */
  frame(f: number, out: Int16Array, outOffset = 0) {
    const n = this.rows * this.cols;
    const el = this.h.ds.get(TAG.PixelData);
    if (!el) throw new DicomError('no-pixels');
    if (this.samples !== 1) throw new DicomError('unsupported-ts', 'RGB');
    let bytes: Uint8Array;
    const bpp = this.bitsAllocated / 8;
    if (bpp !== 1 && bpp !== 2 && bpp !== 4) throw new DicomError('decode', `BitsAllocated ${this.bitsAllocated}`);
    if (el.fragments) {
      if (!this.supported) throw new DicomError('unsupported-ts', tsName(this.h.ts));
      const data = this.frameData(el.fragments, f);
      if (this.h.ts === TS.rle) bytes = decodeRle(data, n, bpp);
      else {
        try {
          bytes = decodeFrame(this.h.ts, data, { rows: this.rows, cols: this.cols, bitsAllocated: this.bitsAllocated });
        } catch (e) {
          // декодер на Emscripten бросает не Error, а число — пишем понятное «данные повреждены»
          throw new DicomError('decode', `${tsName(this.h.ts)}: ${e instanceof Error ? e.message : 'corrupt data'}`);
        }
      }
    } else {
      const start = el.off + f * n * bpp;
      if (start + n * bpp > this.h.buf.length) throw new DicomError('truncated');
      bytes = this.h.buf.subarray(start, start + n * bpp);
    }
    // испорченный заголовок (BitsAllocated не совпадает с данными) — не RangeError, а понятная ошибка
    if (bytes.length < n * bpp) throw new DicomError('decode', `${tsName(this.h.ts)}: corrupt data`);
    const { slope, intercept } = this.rescale;
    const bs = this.bitsStored;
    const signed = this.signed;
    const mono1 = this.mono1;
    const maxStored = (1 << bs) - 1;
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const identity = slope === 1 && Number.isInteger(intercept);
    for (let i = 0; i < n; i++) {
      let raw: number;
      if (bpp === 2) {
        raw = dv.getUint16(i * 2, true);
        if (bs < 16) raw &= maxStored;
        if (signed) raw = bs < 16 ? (raw << (32 - bs)) >> (32 - bs) : (raw << 16) >> 16;
      } else if (bpp === 1) {
        raw = bytes[i];
        if (signed) raw = (raw << 24) >> 24;
      } else {
        raw = signed ? dv.getInt32(i * 4, true) : dv.getUint32(i * 4, true);
      }
      if (mono1) raw = (signed ? 0 : maxStored) - raw;
      let v = identity ? raw + intercept : Math.round(raw * slope + intercept);
      if (v > 32767) v = 32767; else if (v < -32768) v = -32768;
      out[outOffset + i] = v;
    }
  }
}

function decodeRle(src: Uint8Array, n: number, bpp: number): Uint8Array {
  // заголовок RLE — 16 чисел по 4 байта (PS3.5 G.5)
  if (src.length < 64) throw new DicomError('decode', 'RLE: corrupt data');
  const dv = new DataView(src.buffer, src.byteOffset, src.byteLength);
  const segs = dv.getUint32(0, true);
  const out = new Uint8Array(n * bpp);
  for (let s = 0; s < segs && s < bpp; s++) {
    const start = dv.getUint32(4 + s * 4, true);
    const end = s + 1 < segs ? dv.getUint32(8 + s * 4, true) : src.length;
    // сегмент 0 — старший байт (big-endian порядок сегментов)
    const byteIndex = bpp - 1 - s;
    let p = start;
    let o = 0;
    while (p < end && o < n) {
      const c = (src[p++] << 24) >> 24;
      if (c >= 0) {
        for (let k = 0; k <= c && o < n; k++) out[(o++) * bpp + byteIndex] = src[p++];
      } else if (c !== -128) {
        const b = src[p++];
        for (let k = 0; k < 1 - c && o < n; k++) out[(o++) * bpp + byteIndex] = b;
      }
    }
  }
  return out;
}
/** Deflated DICOM в 1 ГБ распакованного — уже очень большой снимок; «бомба» в несколько мегабайт без этой
 * границы развернулась бы в десятки гигабайт. Пик памяти — в несколько раз больше границы (буферы
 * потока, arrayBuffer, склейка с заголовком), поэтому 1 ГБ, а не 2–4 */
const INFLATE_LIMIT = 1024 ** 3;

const tooLarge = () => new DicomError('decode', 'Deflate: too large');

async function inflateOnce(data: Uint8Array): Promise<Uint8Array> {
  // о превышении узнаём по флагу, а не по классу ошибки: Chrome подменяет ошибку потока
  // в Response.arrayBuffer() на «Failed to fetch»
  let n = 0, over = false;
  const cap = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, ctl) {
      n += chunk.byteLength;
      if (n > INFLATE_LIMIT) { over = true; ctl.error(tooLarge()); } else ctl.enqueue(chunk);
    },
  });
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw')).pipeThrough(cap);
  try {
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch (e) {
    throw over ? tooLarge() : e;
  }
}

/**
 * Байты после конца сжатого потока (выравнивание до чётной длины, мусор записывающей программы)
 * браузер считает ошибкой и при этом выбрасывает уже распакованное. Тогда распаковываем заново,
 * отрезая хвост по байту (обычно хватает одного). По-настоящему обрезанный поток так и не
 * распакуется — остаётся исходная ошибка. Каждый повтор — полная распаковка, поэтому у большого
 * файла пробуем только 1–2 байта: иначе обрезанный файл в сотни мегабайт разбирался бы минуты.
 */
async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  try {
    return await inflateOnce(data);
  } catch (e) {
    if (e instanceof DicomError) throw e;
    const tries = data.length > 32 * 1024 ** 2 ? 2 : 16;
    for (let k = 1; k <= tries && k < data.length; k++) {
      try { return await inflateOnce(data.subarray(0, data.length - k)); } catch (e2) { if (e2 instanceof DicomError) throw e2; }
    }
    // испорченный поток: браузер даёт TypeError без текста — отвечаем как остальные кодеки
    throw new DicomError('decode', `Deflate: corrupt data (${e instanceof Error ? e.message || e.name : String(e)})`.slice(0, 120));
  }
}

/** Быстрая проверка: похоже ли на DICOM */
export function looksLikeDicom(buf: Uint8Array): boolean {
  if (buf.length >= 132 && buf[128] === 0x44 && buf[129] === 0x49 && buf[130] === 0x43 && buf[131] === 0x4d) return true;
  // старый формат без преамбулы: первая группа 0008 или 0002
  if (buf.length >= 8) {
    const g = buf[0] | (buf[1] << 8);
    return g === 0x0008 || g === 0x0002;
  }
  return false;
}

/** Разбор файла. headerOnly — остановиться на пиксельных данных. */
export async function parseDicom(input: Uint8Array, headerOnly = false): Promise<DicomFile> {
  if (!looksLikeDicom(input)) throw new DicomError('not-dicom');
  let buf = input;
  let ts: string = TS.implicitLE;
  let bodyStart = 0;
  const metaDs: DataSet = new Map();
  if (buf.length >= 132 && buf[128] === 0x44 && buf[131] === 0x4d) {
    const r = new Reader(buf, true);
    let off = 132;
    // группа 0002 всегда Explicit VR LE — читаем вручную по одному элементу
    while (off + 8 <= buf.length && r.u16(off) === 0x0002) {
      const e = r.u16(off + 2);
      const vr = String.fromCharCode(buf[off + 4], buf[off + 5]);
      let len: number, hdr: number;
      if (LONG_VR.has(vr)) {
        if (off + 12 > buf.length) break;
        len = r.u32(off + 8); hdr = 12;
      } else { len = r.u16(off + 6); hdr = 8; }
      if (off + hdr + len > buf.length) break; // битая длина: дальше группы 0002 не читаем
      metaDs.set(T(0x0002, e), { vr, off: off + hdr, len });
      off += hdr + len;
    }
    bodyStart = off;
    const tsEl = metaDs.get(TAG.TransferSyntax);
    if (tsEl) {
      let s = '';
      for (let i = 0; i < Math.min(tsEl.len, 64); i++) s += String.fromCharCode(buf[tsEl.off + i]);
      ts = s.replace(/[\0\s]+$/g, '');
    }
  }
  if (ts === TS.explicitBE) throw new DicomError('big-endian', tsName(ts));
  if (ts === TS.deflated) {
    const body = await inflateRaw(buf.subarray(bodyStart));
    const merged = new Uint8Array(bodyStart + body.length);
    merged.set(buf.subarray(0, bodyStart));
    merged.set(body, bodyStart);
    buf = merged;
  }
  const explicit = ts !== TS.implicitLE;
  const r = new Reader(buf, explicit);
  const res = r.dataset(bodyStart, buf.length, headerOnly);
  for (const [k, v] of metaDs) res.ds.set(k, v);
  const pixelOffset = res.pixelSeen ? res.next : null;
  // декодер, которому нужна асинхронная загрузка (JPEG 2000), готовим здесь: frame() синхронный.
  // Если загрузка не удалась, frame() бросит понятную ошибку 'decode'.
  if (!headerOnly && CODEC_SUPPORTED.has(ts)) await prepareCodec(ts).catch(() => undefined);
  return new DicomFile({ ts, explicit, bodyStart, ds: res.ds, buf, pixelOffset });
}
