// Сжатые кадры DICOM → несжатые байты (little-endian, BitsAllocated на отсчёт).
// Дальше их разбирает обычный код DicomFile.frame(): знак, BitsStored, slope/intercept.
// Все декодеры — чистый JS и синхронные: работают из file:// и под CSP без 'wasm-unsafe-eval'.
// JPEG 2000 (OpenJPEG) подгружается заранее: prepareCodec(ts) вызывает parseDicom.
import { Decoder as LosslessDecoder } from 'jpeg-lossless-decoder-js';
import { decodeJpegLs } from './jpegls';
import { decodeJ2k, initJ2k } from './j2k';
import { decodeJpeg } from './jpeg';

export const CODEC_TS = {
  jpegBaseline: '1.2.840.10008.1.2.4.50',
  jpegExtended: '1.2.840.10008.1.2.4.51',
  jpegLossless: '1.2.840.10008.1.2.4.57',
  jpegLosslessSV1: '1.2.840.10008.1.2.4.70',
  jpegLs: '1.2.840.10008.1.2.4.80',
  jpegLsNear: '1.2.840.10008.1.2.4.81',
  j2kLossless: '1.2.840.10008.1.2.4.90',
  j2k: '1.2.840.10008.1.2.4.91',
  htj2kLossless: '1.2.840.10008.1.2.4.201',
  htj2kRpcl: '1.2.840.10008.1.2.4.202',
} as const;

export const CODEC_SUPPORTED = new Set<string>([
  CODEC_TS.jpegBaseline, CODEC_TS.jpegExtended, CODEC_TS.jpegLossless, CODEC_TS.jpegLosslessSV1, CODEC_TS.jpegLs, CODEC_TS.jpegLsNear, CODEC_TS.j2kLossless, CODEC_TS.j2k,
]);

/** Подготовить декодер для синтаксиса передачи (асинхронная загрузка там, где она нужна) */
export async function prepareCodec(ts: string): Promise<void> {
  if (ts === CODEC_TS.j2kLossless || ts === CODEC_TS.j2k) await initJ2k();
}

/** Какой маркер начинает кадр — чтобы разрезать фрагменты без таблицы смещений */
export function frameStartMarker(ts: string): number[] {
  if (ts === CODEC_TS.j2kLossless || ts === CODEC_TS.j2k) return [0xff, 0x4f, 0xff, 0x51]; // SOC + SIZ
  return [0xff, 0xd8]; // SOI
}

export interface FrameInfo { rows: number; cols: number; bitsAllocated: number }

export class CodecError extends Error {}

function toBytes(src: ArrayLike<number>, n: number, bpp: number): Uint8Array {
  if (src.length < n) throw new CodecError('decoded frame is too small');
  const out = new Uint8Array(n * bpp);
  if (bpp === 1) for (let i = 0; i < n; i++) out[i] = src[i];
  else if (bpp === 2) for (let i = 0; i < n; i++) { const v = src[i]; out[2 * i] = v & 0xff; out[2 * i + 1] = (v >> 8) & 0xff; }
  else {
    const dv = new DataView(out.buffer);
    for (let i = 0; i < n; i++) dv.setInt32(4 * i, src[i], true);
  }
  return out;
}

/** Какой маркер SOFn у потока JPEG (−1, если не нашли) */
function jpegSof(d: Uint8Array): number {
  for (let p = 2; p + 4 <= d.length;) {
    if (d[p] !== 0xff) return -1;
    const m = d[p + 1];
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return m;
    if (m === 0xda) return -1;
    p += 2 + ((d[p + 2] << 8) | d[p + 3]);
  }
  return -1;
}

export function decodeFrame(ts: string, data: Uint8Array, f: FrameInfo): Uint8Array {
  const n = f.rows * f.cols;
  const bpp = f.bitsAllocated / 8;
  switch (ts) {
    case CODEC_TS.jpegBaseline:
    case CODEC_TS.jpegExtended: {
      // встречаются файлы с неверной меткой: синтаксис «Baseline», а внутри JPEG без потерь (SOF3)
      if (jpegSof(data) === 0xc3) return decodeFrame(CODEC_TS.jpegLossless, data, f);
      const img = decodeJpeg(data);
      if (img.width !== f.cols || img.height !== f.rows) throw new CodecError('jpeg: size mismatch');
      return toBytes(img.data, n, bpp);
    }
    case CODEC_TS.jpegLossless:
    case CODEC_TS.jpegLosslessSV1: {
      const copy = data.slice(); // декодер хранит ссылку на буфер
      const dec = new LosslessDecoder();
      const px = dec.decode(copy.buffer, 0, copy.byteLength, bpp === 1 ? 1 : 2);
      // библиотека читает Pt, но не применяет его — такие файлы честно не поддерживаем
      if (dec.scan.al) throw new CodecError('jpeg lossless: point transform is not supported');
      if (dec.xDim !== f.cols || dec.yDim !== f.rows) throw new CodecError('jpeg lossless: size mismatch');
      return toBytes(px, n, bpp);
    }
    case CODEC_TS.jpegLs:
    case CODEC_TS.jpegLsNear: {
      const img = decodeJpegLs(data);
      if (img.width !== f.cols || img.height !== f.rows) throw new CodecError('jpeg-ls: size mismatch');
      return toBytes(img.data, n, bpp);
    }
    case CODEC_TS.j2kLossless:
    case CODEC_TS.j2k: {
      const img = decodeJ2k(data);
      if (img.width !== f.cols || img.height !== f.rows) throw new CodecError('jpeg2000: size mismatch');
      return toBytes(img.data, n, bpp);
    }
  }
  throw new CodecError('unsupported transfer syntax ' + ts);
}
