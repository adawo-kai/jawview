// Чтение ZIP прямо в браузере, без библиотек: снимок часто присылают архивом
// (мессенджер, почта), а на телефоне папку не выбрать. Распаковка — DecompressionStream.
// Поддержано: «stored» и «deflate», без шифрования; ZIP64 — нет (архивы больше 4 ГБ).

const u16 = (d: DataView, o: number) => d.getUint16(o, true);
const u32 = (d: DataView, o: number) => d.getUint32(o, true);

export const isZip = (f: File) => /\.zip$/i.test(f.name) || f.type === 'application/zip' || f.type === 'application/x-zip-compressed';

/**
 * Файлы из архива. skip(name) — не распаковывать (программы, картинки и т. п.), чтобы не тратить память.
 */
export async function unzip(zip: File, skip: (name: string) => boolean = () => false): Promise<File[]> {
  // конец центрального каталога: в последних 64 КБ + 22 байта
  const tailLen = Math.min(zip.size, 65_557);
  const tail = new DataView(await zip.slice(zip.size - tailLen).arrayBuffer());
  let eocd = -1;
  for (let i = tailLen - 22; i >= 0; i--) if (u32(tail, i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('zip: no directory');
  const count = u16(tail, eocd + 10);
  const cdSize = u32(tail, eocd + 12);
  const cdOff = u32(tail, eocd + 16);
  if (cdOff === 0xffffffff || count === 0xffff) throw new Error('zip64');
  const cd = new DataView(await zip.slice(cdOff, cdOff + cdSize).arrayBuffer());
  const dec = new TextDecoder();
  const out: File[] = [];
  let p = 0;
  for (let n = 0; n < count && p + 46 <= cd.byteLength; n++) {
    if (u32(cd, p) !== 0x02014b50) break;
    const flags = u16(cd, p + 8), method = u16(cd, p + 10);
    const csize = u32(cd, p + 20);
    const nlen = u16(cd, p + 28), elen = u16(cd, p + 30), clen = u16(cd, p + 32);
    const local = u32(cd, p + 42);
    const name = dec.decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nlen));
    p += 46 + nlen + elen + clen;
    const base = name.split('/').pop() ?? name;
    if (!base || name.endsWith('/') || flags & 1 || /^__MACOSX\//.test(name) || base.startsWith('._') || skip(base)) continue;
    if (method !== 0 && method !== 8) continue;
    const lh = new DataView(await zip.slice(local, local + 30).arrayBuffer());
    if (u32(lh, 0) !== 0x04034b50) continue;
    const start = local + 30 + u16(lh, 26) + u16(lh, 28);
    const raw = zip.slice(start, start + csize);
    const blob = method === 0 ? raw : await new Response(raw.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
    out.push(new File([blob], base, { lastModified: zip.lastModified }));
  }
  return out;
}
