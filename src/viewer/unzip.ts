// Чтение ZIP прямо в браузере, без библиотек: снимок часто присылают архивом
// (мессенджер, почта), а на телефоне папку не выбрать. Распаковка — DecompressionStream.
// Поддержано: «stored» и «deflate», без шифрования; ZIP64 (архивы больше 4 ГБ или 65 535 файлов).

const u16 = (d: DataView, o: number) => d.getUint16(o, true);
const u32 = (d: DataView, o: number) => d.getUint32(o, true);
const u64 = (d: DataView, o: number) => Number(d.getBigUint64(o, true));
const FULL32 = 0xffffffff;

/** Больше этого в сумме не распаковываем: снимок КЛКТ редко больше 2 ГБ, а «zip-бомба» из
 * нескольких мегабайт иначе развернулась бы в десятки гигабайт и уронила вкладку */
export const UNZIP_LIMIT = 4 * 1024 ** 3;

/** Поток, который обрывается, если распакованных байт больше, чем заявлено в каталоге архива */
function capped(limit: number): TransformStream<Uint8Array, Uint8Array> {
  let n = 0;
  return new TransformStream({
    transform(chunk, ctl) {
      n += chunk.byteLength;
      if (n > limit) ctl.error(new Error('zip: entry is larger than declared'));
      else ctl.enqueue(chunk);
    },
  });
}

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
  let count = u16(tail, eocd + 10);
  let cdSize = u32(tail, eocd + 12);
  let cdOff = u32(tail, eocd + 16);
  // ZIP64: настоящие числа — в отдельной записи конца каталога, на неё указывает «локатор» перед EOCD.
  // Без локатора 0xFFFF — это просто ровно 65 535 файлов
  const loc = eocd - 20;
  if ((count === 0xffff || cdSize === FULL32 || cdOff === FULL32) && loc >= 0 && u32(tail, loc) === 0x07064b50) {
    const at = u64(tail, loc + 8);
    const e64 = new DataView(await zip.slice(at, at + 56).arrayBuffer());
    if (e64.byteLength < 56 || u32(e64, 0) !== 0x06064b50) throw new Error('zip64: no end record');
    count = u64(e64, 32); cdSize = u64(e64, 40); cdOff = u64(e64, 48);
  }
  // каталог больше 256 МБ у снимка не бывает — это испорченный архив
  if (cdSize > 256 * 1024 ** 2 || cdOff + cdSize > zip.size) throw new Error('zip: bad directory');
  const cd = new DataView(await zip.slice(cdOff, cdOff + cdSize).arrayBuffer());
  const dec = new TextDecoder();
  const out: File[] = [];
  let p = 0, total = 0;
  for (let n = 0; n < count && p + 46 <= cd.byteLength; n++) {
    if (u32(cd, p) !== 0x02014b50) break;
    const flags = u16(cd, p + 8), method = u16(cd, p + 10);
    let csize = u32(cd, p + 20), usize = u32(cd, p + 24);
    const nlen = u16(cd, p + 28), elen = u16(cd, p + 30), clen = u16(cd, p + 32);
    if (p + 46 + nlen > cd.byteLength) break; // запись выходит за каталог — дальше каталог испорчен
    let local = u32(cd, p + 42);
    const name = dec.decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nlen));
    if (usize === FULL32 || csize === FULL32 || local === FULL32) {
      // настоящие числа — в поле ZIP64 (0x0001), по порядку и только для полей, равных 0xFFFFFFFF
      let z = -1, end = -1;
      const xEnd = Math.min(p + 46 + nlen + elen, cd.byteLength);
      for (let q = p + 46 + nlen; q + 4 <= xEnd; q += 4 + u16(cd, q + 2)) {
        if (u16(cd, q) === 0x0001) { z = q + 4; end = Math.min(z + u16(cd, q + 2), xEnd); break; }
      }
      // нет поля или оно короче нужного — -1, и запись пропускается ниже
      const next = () => { if (z < 0 || z + 8 > end) return -1; const v = u64(cd, z); z += 8; return v; };
      if (usize === FULL32) usize = next();
      if (csize === FULL32) csize = next();
      if (local === FULL32) local = next();
    }
    p += 46 + nlen + elen + clen;
    const base = name.split('/').pop() ?? name;
    if (!base || name.endsWith('/') || flags & 1 || /^__MACOSX\//.test(name) || base.startsWith('._') || skip(base)) continue;
    if (method !== 0 && method !== 8) continue;
    // поле ZIP64 испорчено или его нет — пропускаем только эту запись
    if (csize < 0 || usize < 0 || local < 0 || local + 30 > zip.size) continue;
    // запись больше всей границы — испорченное поле размера: пропускаем только её
    if ((method === 0 ? csize : usize) > UNZIP_LIMIT) continue;
    total += method === 0 ? csize : usize;
    if (total > UNZIP_LIMIT) throw new Error('zip: archive is too large');
    const lh = new DataView(await zip.slice(local, local + 30).arrayBuffer());
    if (u32(lh, 0) !== 0x04034b50) continue;
    const start = local + 30 + u16(lh, 26) + u16(lh, 28);
    const raw = zip.slice(start, start + csize);
    let blob: Blob = raw;
    if (method === 8) {
      try {
        blob = await new Response(raw.stream().pipeThrough(new DecompressionStream('deflate-raw')).pipeThrough(capped(usize))).blob();
      } catch {
        continue; // битая или «раздутая» запись — пропускаем, остальные файлы архива читаем
      }
    }
    out.push(new File([blob], base, { lastModified: zip.lastModified }));
  }
  return out;
}
