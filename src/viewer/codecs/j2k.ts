// JPEG 2000 через OpenJPEG (эталонный декодер стандарта, BSD-2-Clause), собранный Emscripten
// в чистый JavaScript без WebAssembly — пакет @cornerstonejs/codec-openjpeg (MIT), файл
// openjpegjs_decode.js. Без WASM: страница остаётся под CSP без 'wasm-unsafe-eval' и работает из file://.
// Модуль большой (~0.5 МБ), поэтому подгружается только когда встретился файл JPEG 2000.

interface FrameInfo { width: number; height: number; bitsPerSample: number; componentCount: number; isSigned: boolean }
interface J2KDecoder {
  getEncodedBuffer(length: number): Uint8Array;
  getDecodedBuffer(): Uint8Array;
  decode(): void;
  getFrameInfo(): FrameInfo;
}
interface OpenJpegModule { J2KDecoder: new () => J2KDecoder }

let mod: OpenJpegModule | null = null;
let decoder: J2KDecoder | null = null;
let loading: Promise<void> | null = null;

/** Загрузить декодер (один раз). До этого decodeJ2k бросает ошибку. */
export function initJ2k(): Promise<void> {
  loading ??= import('@cornerstonejs/codec-openjpeg/decode').then(async (m) => {
    const factory = ((m as { default?: unknown }).default ?? m) as () => Promise<OpenJpegModule>;
    mod = await factory();
  });
  return loading;
}

export interface J2kImage { width: number; height: number; bits: number; signed: boolean; data: Int32Array }

export function decodeJ2k(data: Uint8Array): J2kImage {
  if (!mod) throw new Error('jpeg2000 decoder is not loaded');
  decoder ??= new mod.J2KDecoder();
  decoder.getEncodedBuffer(data.length).set(data);
  decoder.decode();
  const info = decoder.getFrameInfo();
  if (info.componentCount !== 1) throw new Error(`jpeg2000: ${info.componentCount} components`);
  const raw = decoder.getDecodedBuffer(); // вид на память модуля: копируем сразу
  const n = info.width * info.height;
  const out = new Int32Array(n);
  if (info.bitsPerSample <= 8) {
    if (info.isSigned) for (let i = 0; i < n; i++) out[i] = (raw[i] << 24) >> 24;
    else for (let i = 0; i < n; i++) out[i] = raw[i];
  } else {
    const dv = new DataView(raw.buffer, raw.byteOffset, n * 2);
    if (info.isSigned) for (let i = 0; i < n; i++) out[i] = dv.getInt16(i * 2, true);
    else for (let i = 0; i < n; i++) out[i] = dv.getUint16(i * 2, true);
  }
  return { width: info.width, height: info.height, bits: info.bitsPerSample, signed: info.isSigned, data: out };
}
