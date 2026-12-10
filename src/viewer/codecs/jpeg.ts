// JPEG с потерями для DICOM: Baseline (процесс 1, 8 бит, 1.2.840.10008.1.2.4.50) и
// Extended (процессы 2/4, 8 и 12 бит, …4.51) — последовательный DCT с кодами Хаффмана.
// Только одна компонента (оттенки серого — так хранят КТ и КЛКТ). Прогрессивный и
// арифметический JPEG, а также цвет — понятная ошибка.
// Чистый JS и синхронно: работает из file:// и под строгой CSP.

export class JpegError extends Error {}
/** Внутри JPEG без потерь (SOF3): его раскодирует другой декодер */
export class JpegLosslessError extends JpegError {}

export interface JpegImage {
  width: number;
  height: number;
  precision: number;
  data: Uint8Array | Uint16Array;
}

// порядок «зигзаг» → индекс в блоке 8×8
const ZIGZAG = Uint8Array.from([
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21,
  28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61,
  54, 47, 55, 62, 63,
]);

// косинусы для обратного DCT: C[x*8+u] = c(u)/2 · cos((2x+1)uπ/16)
const COS = new Float64Array(64);
for (let x = 0; x < 8; x++) {
  for (let u = 0; u < 8; u++) COS[x * 8 + u] = (u === 0 ? Math.SQRT1_2 : 1) * 0.5 * Math.cos(((2 * x + 1) * u * Math.PI) / 16);
}

interface Huffman { maxCode: Int32Array; valPtr: Int32Array; minCode: Int32Array; values: Uint8Array }

function buildHuffman(counts: Uint8Array, values: Uint8Array): Huffman {
  const maxCode = new Int32Array(18).fill(-1), valPtr = new Int32Array(17), minCode = new Int32Array(17);
  let code = 0, k = 0;
  for (let len = 1; len <= 16; len++) {
    valPtr[len] = k;
    minCode[len] = code;
    code += counts[len - 1];
    k += counts[len - 1];
    maxCode[len] = counts[len - 1] ? code - 1 : -1;
    code <<= 1;
  }
  maxCode[17] = 0x7fffffff;
  if (k > values.length) throw new JpegError('jpeg: bad Huffman table');
  return { maxCode, valPtr, minCode, values };
}

/** Чтение битов энтропийного потока: FF 00 → FF; на маркере дальше идут нули — но немного:
 * поток, который кончился раньше картинки, — ошибка, а не картинка из нулей */
class Bits {
  private buf = 0;
  private n = 0;
  private over = 0;
  marker = -1;
  constructor(private d: Uint8Array, public pos: number) {}
  private fill() {
    while (this.n <= 24) {
      let b = 0;
      if (this.marker >= 0 || this.pos >= this.d.length) {
        if (++this.over > 64) throw new JpegError('jpeg: truncated scan');
      } else {
        b = this.d[this.pos];
        if (b === 0xff) {
          const nx = this.d[this.pos + 1];
          if (nx === 0) this.pos += 2;
          else if (nx === 0xff) { this.pos++; continue; } // байты-заполнители перед маркером
          else { this.marker = nx; b = 0; } // маркер: биты кончились, позицию не двигаем
        } else this.pos++;
      }
      this.buf = ((this.buf << 8) | b) >>> 0;
      this.n += 8;
    }
  }
  bit(): number {
    if (this.n === 0) this.fill();
    this.n--;
    return (this.buf >>> this.n) & 1;
  }
  bits(k: number): number {
    if (k === 0) return 0;
    if (this.n < k) this.fill();
    this.n -= k;
    return (this.buf >>> this.n) & ((1 << k) - 1);
  }
  /** перейти через маркер RSTm: сбросить остаток байта и найти сам маркер */
  restart(expect: number) {
    this.n = 0; this.buf = 0; this.over = 0;
    if (this.marker < 0) {
      // поток мог кончиться ровно на границе байта: ищем ближайший маркер
      while (this.pos + 1 < this.d.length && !(this.d[this.pos] === 0xff && this.d[this.pos + 1] !== 0 && this.d[this.pos + 1] !== 0xff)) this.pos++;
      if (this.pos + 1 >= this.d.length) throw new JpegError('jpeg: missing restart marker');
      this.marker = this.d[this.pos + 1];
    }
    if (this.marker !== expect) throw new JpegError('jpeg: unexpected marker in restart interval');
    this.pos += 2;
    this.marker = -1;
  }
}

function decodeHuff(b: Bits, h: Huffman): number {
  let code = b.bit();
  let len = 1;
  while (code > h.maxCode[len]) {
    code = (code << 1) | b.bit();
    if (++len > 16) throw new JpegError('jpeg: bad Huffman code');
  }
  return h.values[h.valPtr[len] + code - h.minCode[len]];
}
/** расширение знака для значения из s бит (F.12) */
const extend = (v: number, s: number) => (s && v < 1 << (s - 1) ? v - (1 << s) + 1 : v);

/** expect — размер кадра из заголовка DICOM: несовпадение ловим до выделения памяти и декодирования */
export function decodeJpeg(data: Uint8Array, expect?: { width: number; height: number }): JpegImage {
  const d = data;
  if (d[0] !== 0xff || d[1] !== 0xd8) throw new JpegError('jpeg: no SOI marker');
  const qt: (Uint16Array | null)[] = [null, null, null, null];
  const dcT: (Huffman | null)[] = [null, null, null, null];
  const acT: (Huffman | null)[] = [null, null, null, null];
  let frame: { precision: number; width: number; height: number; comp: { id: number; tq: number } } | null = null;
  let restartInterval = 0;
  let pos = 2;
  const u16 = (o: number) => (d[o] << 8) | d[o + 1];

  while (pos + 4 <= d.length) {
    if (d[pos] !== 0xff) { pos++; continue; } // мусор между сегментами — терпим
    const m = d[pos + 1];
    if (m === 0xff) { pos++; continue; } // заполнитель
    pos += 2;
    if (m === 0xd9) break; // EOI
    if (m >= 0xd0 && m <= 0xd7) continue; // одиночный RST вне скана
    const len = u16(pos);
    const end = pos + len;
    if (len < 2 || end > d.length) throw new JpegError('jpeg: truncated segment');
    const p = pos + 2;
    switch (m) {
      case 0xdb: { // DQT
        for (let o = p; o < end;) {
          const pq = d[o] >> 4, tq = d[o] & 15;
          if (tq > 3 || pq > 1) throw new JpegError('jpeg: bad quantization table');
          if (o + 1 + (pq ? 128 : 64) > end) throw new JpegError('jpeg: truncated quantization table');
          o++;
          const t = new Uint16Array(64);
          for (let i = 0; i < 64; i++) { t[ZIGZAG[i]] = pq ? u16(o + 2 * i) : d[o + i]; }
          o += pq ? 128 : 64;
          qt[tq] = t;
        }
        break;
      }
      case 0xc4: { // DHT
        for (let o = p; o < end;) {
          const tc = d[o] >> 4, th = d[o] & 15;
          if (th > 3 || tc > 1) throw new JpegError('jpeg: bad Huffman table id');
          const counts = d.subarray(o + 1, o + 17);
          if (o + 17 > end) throw new JpegError('jpeg: truncated Huffman table');
          let n = 0;
          for (let i = 0; i < 16; i++) n += counts[i];
          if (o + 17 + n > end) throw new JpegError('jpeg: truncated Huffman table');
          const values = d.slice(o + 17, o + 17 + n);
          (tc ? acT : dcT)[th] = buildHuffman(counts, values);
          o += 17 + n;
        }
        break;
      }
      case 0xc0: case 0xc1: { // SOF0 baseline, SOF1 extended (Хаффман)
        const precision = d[p], height = u16(p + 1), width = u16(p + 3), nf = d[p + 5];
        if (precision !== 8 && precision !== 12) throw new JpegError(`jpeg: ${precision}-bit precision is not supported`);
        if (nf !== 1) throw new JpegError('jpeg: colour images are not supported');
        if (!width || !height) throw new JpegError('jpeg: image size is missing (DNL is not supported)');
        if (width * height > 1 << 26) throw new JpegError('jpeg: image is too large');
        if (expect && (width !== expect.width || height !== expect.height)) throw new JpegError('jpeg: size mismatch');
        if (frame) throw new JpegError('jpeg: more than one frame header');
        frame = { precision, width, height, comp: { id: d[p + 6], tq: d[p + 8] & 15 } };
        break;
      }
      case 0xc2: case 0xc6: case 0xca: case 0xce:
        throw new JpegError('jpeg: progressive JPEG is not supported');
      case 0xc3: case 0xc7: case 0xcb: case 0xcf:
        throw new JpegLosslessError('jpeg: lossless JPEG is decoded by another decoder');
      case 0xc5: case 0xc9: case 0xcd: case 0xc8:
        throw new JpegError('jpeg: arithmetic or hierarchical JPEG is not supported');
      case 0xdd: // DRI
        restartInterval = u16(p);
        break;
      case 0xda: { // SOS
        if (!frame) throw new JpegError('jpeg: scan before frame header');
        if (d[p] !== 1) throw new JpegError('jpeg: bad scan');
        const td = d[p + 2] >> 4, ta = d[p + 2] & 15;
        const dc = dcT[td], ac = acT[ta], q = qt[frame.comp.tq];
        if (!dc || !ac) throw new JpegError('jpeg: missing Huffman table');
        if (!q) throw new JpegError('jpeg: missing quantization table');
        // у одной компоненты в последовательном режиме ровно один скан: дальше не читаем
        // (иначе сотня коротких SOS заставила бы декодировать кадр сотню раз)
        const out = decodeScan(d, end, frame, dc, ac, q, restartInterval);
        return { width: frame.width, height: frame.height, precision: frame.precision, data: out };
      }
      default: // APPn, COM и прочее — пропускаем
    }
    pos = end;
  }
  throw new JpegError('jpeg: no image data');
}

function decodeScan(d: Uint8Array, start: number, f: { precision: number; width: number; height: number },
  dcH: Huffman, acH: Huffman, q: Uint16Array, ri: number): Uint8Array | Uint16Array {
  const { width: W, height: H, precision: P } = f;
  const bw = Math.ceil(W / 8), bh = Math.ceil(H / 8);
  const out = P > 8 ? new Uint16Array(W * H) : new Uint8Array(W * H);
  const maxV = (1 << P) - 1, shift = 1 << (P - 1);
  const b = new Bits(d, start);
  const coef = new Float64Array(64), tmp = new Float64Array(64);
  let pred = 0, left = ri, rst = 0;
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      if (ri) {
        if (left === 0) { b.restart(0xd0 + rst); rst = (rst + 1) & 7; pred = 0; left = ri; }
        left--;
      }
      coef.fill(0);
      let rows = 1; // сколько строк коэффициентов не пустые: в КТ у большинства блоков 1–3
      // DC
      const t = decodeHuff(b, dcH);
      if (t > 16) throw new JpegError('jpeg: bad DC difference');
      pred += extend(b.bits(t), t);
      coef[0] = pred * q[0];
      // AC
      for (let k = 1; k < 64;) {
        const rs = decodeHuff(b, acH);
        const r = rs >> 4, s = rs & 15;
        if (s === 0) {
          if (r === 15) { k += 16; continue; }
          break; // EOB
        }
        k += r;
        if (k > 63) throw new JpegError('jpeg: AC coefficient out of range');
        const z = ZIGZAG[k];
        coef[z] = extend(b.bits(s), s) * q[z];
        if ((z >> 3) >= rows) rows = (z >> 3) + 1;
        k++;
      }
      // обратное DCT: сначала по строкам, потом по столбцам
      // пустые строки пропускаем: их вклад — точные нули, результат тот же до бита
      for (let v = 0; v < rows; v++) {
        const r = v * 8;
        for (let x = 0; x < 8; x++) {
          let s = 0;
          const c = x * 8;
          for (let u = 0; u < 8; u++) s += COS[c + u] * coef[r + u];
          tmp[r + x] = s;
        }
      }
      const x0 = bx * 8, y0 = by * 8;
      for (let x = 0; x < 8; x++) {
        const px = x0 + x;
        if (px >= W) break;
        for (let y = 0; y < 8; y++) {
          const py = y0 + y;
          if (py >= H) break;
          let s = 0;
          const c = y * 8;
          for (let v = 0; v < rows; v++) s += COS[c + v] * tmp[v * 8 + x];
          // +1e-6: сумма косинусов в float даёт 7.4999999 вместо 7.5 — округляем, как libjpeg (вверх)
          const val = Math.floor(s + 0.5 + 1e-6) + shift;
          out[py * W + px] = val < 0 ? 0 : val > maxV ? maxV : val;
        }
      }
    }
  }
  return out;
}
