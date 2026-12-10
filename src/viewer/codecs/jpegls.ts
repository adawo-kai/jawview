// Декодер JPEG-LS (ITU-T T.87 / ISO 14495-1) для DICOM: 1.2.840.10008.1.2.4.80 (без потерь)
// и 1.2.840.10008.1.2.4.81 (почти без потерь, NEAR > 0).
// Поддержано: одна компонента (КЛКТ всегда монохромный), 2–16 бит, параметры LSE (тип 1),
// маркеры рестарта. Не поддержано: таблицы отображения (LSE 2/3), точечное преобразование (Pt > 0),
// несколько компонент — для них понятная ошибка.
// Структура повторяет справочный алгоритм стандарта (A.2–A.7) и CharLS.

export interface JlsImage { width: number; height: number; bits: number; data: Uint16Array }

export class JlsError extends Error {}

const J = [0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 9, 10, 11, 12, 13, 14, 15];

/** Битовый поток JPEG-LS: после байта 0xFF следующий байт несёт только 7 бит */
class Bits {
  private val = 0; // младшие cnt бит — ещё не прочитанные
  private cnt = 0;
  private lastFF = false;
  /** где начались данные (начало интервала рестарта) */
  readonly start: number;
  constructor(private d: Uint8Array, public pos: number, private end: number) { this.start = pos; }

  private fill() {
    while (this.cnt <= 24) {
      if (this.pos >= this.end) { this.val = (this.val << 8) >>> 0; this.cnt += 8; continue; } // за концом — нули
      const b = this.d[this.pos];
      if (this.lastFF) {
        if (b & 0x80) { this.val = (this.val << 8) >>> 0; this.cnt += 8; continue; } // маркер: дальше данных нет
        this.pos++;
        this.val = ((this.val << 7) | b) >>> 0;
        this.cnt += 7;
        this.lastFF = false;
      } else {
        if (b === 0xff && this.pos + 1 < this.end && this.d[this.pos + 1] & 0x80) {
          // маркер: не съедаем, дальше идут нули
          this.val = (this.val << 8) >>> 0; this.cnt += 8; this.end = this.pos; continue;
        }
        this.pos++;
        this.val = ((this.val << 8) | b) >>> 0;
        this.cnt += 8;
        this.lastFF = b === 0xff;
      }
    }
  }
  read(n: number): number {
    if (n === 0) return 0;
    if (this.cnt < n) this.fill();
    this.cnt -= n;
    return (this.val >>> this.cnt) & ((1 << n) - 1);
  }
  bit(): number { return this.read(1); }
  /** Число нулей до первой единицы (единица съедается) */
  zeros(): number {
    let z = 0;
    for (;;) {
      if (this.cnt === 0) this.fill();
      const top = (this.val << (32 - this.cnt)) >>> 0;
      if (top !== 0) {
        const q = Math.clz32(top);
        if (q < this.cnt) { this.cnt -= q + 1; return z + q; }
      }
      z += this.cnt;
      this.cnt = 0;
      if (z > 65536) throw new JlsError('jpeg-ls: corrupt data');
    }
  }
}

interface Params { maxval: number; t1: number; t2: number; t3: number; reset: number }

function defaults(maxval: number, near: number): Params {
  const clamp = (i: number, j: number) => (i > maxval || i < j ? j : i);
  let t1: number, t2: number, t3: number;
  if (maxval >= 128) {
    const f = Math.floor((Math.min(maxval, 4095) + 128) / 256);
    t1 = clamp(f * (3 - 2) + 2 + 3 * near, near + 1);
    t2 = clamp(f * (7 - 3) + 3 + 5 * near, t1);
    t3 = clamp(f * (21 - 4) + 4 + 7 * near, t2);
  } else {
    const f = Math.floor(256 / (maxval + 1));
    t1 = clamp(Math.max(2, Math.floor(3 / f) + 3 * near), near + 1);
    t2 = clamp(Math.max(3, Math.floor(7 / f) + 5 * near), t1);
    t3 = clamp(Math.max(4, Math.floor(21 / f) + 7 * near), t2);
  }
  return { maxval, t1, t2, t3, reset: 64 };
}

/** В правильном потоке k не больше разрядности (≤ 16). Больше — данные испорчены: накопители
 * контекста раздуваются, сдвиг nt <<= 1 переполняется и цикл подбора k становится вечным */
const K_MAX = 24;

/** expect — размер кадра из заголовка DICOM: несовпадение ловим до декодирования */
export function decodeJpegLs(d: Uint8Array, expect?: { width: number; height: number }): JlsImage {
  const u16 = (p: number) => (d[p] << 8) | d[p + 1];
  if (u16(0) !== 0xffd8) throw new JlsError('jpeg-ls: no SOI');
  let p = 2;
  let width = 0, height = 0, bits = 0, comps = 0;
  let lse: Partial<Params> = {};
  let restart = 0;
  for (;;) {
    if (p + 4 > d.length) throw new JlsError('jpeg-ls: no scan');
    const m = u16(p);
    if ((m & 0xff00) !== 0xff00) throw new JlsError('jpeg-ls: bad marker');
    if (m === 0xffff) { p++; continue; } // заполнитель
    const len = u16(p + 2);
    const seg = p + 4;
    if (m === 0xfff7) { // SOF55
      bits = d[seg];
      height = u16(seg + 1);
      width = u16(seg + 3);
      comps = d[seg + 5];
    } else if (m === 0xfff8) { // LSE
      const id = d[seg];
      if (id === 1) lse = { maxval: u16(seg + 1), t1: u16(seg + 3), t2: u16(seg + 5), t3: u16(seg + 7), reset: u16(seg + 9) };
      else throw new JlsError('jpeg-ls: mapping tables are not supported');
    } else if (m === 0xffdd) { // DRI
      restart = 0; // Ri — 2, 3 или 4 байта (длина сегмента 4, 5 или 6)
      for (let i = 0; i < len - 2; i++) restart = restart * 256 + d[seg + i];
    } else if (m === 0xffda) { // SOS
      const ns = d[seg];
      const near = d[seg + 1 + ns * 2];
      const ilv = d[seg + 2 + ns * 2];
      const pt = d[seg + 3 + ns * 2] & 0x0f;
      if (comps !== 1 || ns !== 1) throw new JlsError(`jpeg-ls: ${comps} components are not supported`);
      if (!width || !height || bits < 2 || bits > 16) throw new JlsError('jpeg-ls: bad frame header');
      if (pt) throw new JlsError('jpeg-ls: point transform is not supported');
      if (expect && (width !== expect.width || height !== expect.height)) throw new JlsError('jpeg-ls: size mismatch');
      void ilv;
      const data = decodeScan(d, seg + len - 2, width, height, bits, near, lse, restart);
      return { width, height, bits, data };
    } else if (m === 0xffd9) {
      throw new JlsError('jpeg-ls: no scan');
    }
    p = seg + len - 2;
  }
}

function decodeScan(d: Uint8Array, start: number, W: number, H: number, P: number, NEAR: number,
  lse: Partial<Params>, restart: number): Uint16Array {
  const MAXVAL = lse.maxval || (1 << P) - 1;
  if (NEAR > Math.min(255, Math.floor(MAXVAL / 2))) throw new JlsError('jpeg-ls: bad NEAR');
  const def = defaults(MAXVAL, NEAR);
  const T1 = lse.t1 || def.t1, T2 = lse.t2 || def.t2, T3 = lse.t3 || def.t3, RESET = lse.reset || def.reset;
  const Q2N = 2 * NEAR + 1;
  const RANGE = Math.floor((MAXVAL + 2 * NEAR) / Q2N) + 1;
  const qbpp = Math.ceil(Math.log2(RANGE));
  const bpp = Math.max(2, Math.ceil(Math.log2(MAXVAL + 1)));
  const LIMIT = 2 * (bpp + Math.max(8, bpp));

  // контексты обычного режима (A, B, C, N) и двух контекстов прерывания серии
  const A = new Int32Array(365), B = new Int32Array(365), C = new Int32Array(365), N = new Int32Array(365);
  const rA = new Int32Array(2), rN = new Int32Array(2), rNn = new Int32Array(2);
  let RUNindex = 0;
  const A0 = Math.max(2, Math.floor((RANGE + 32) / 64));
  const resetCtx = () => {
    A.fill(A0); B.fill(0); C.fill(0); N.fill(1);
    rA.fill(A0); rN.fill(1); rNn.fill(0);
    RUNindex = 0;
  };
  resetCtx();

  const quant = (g: number) => {
    if (g <= -T3) return -4;
    if (g <= -T2) return -3;
    if (g <= -T1) return -2;
    if (g < -NEAR) return -1;
    if (g <= NEAR) return 0;
    if (g < T1) return 1;
    if (g < T2) return 2;
    if (g < T3) return 3;
    return 4;
  };
  const fix = (v: number) => {
    if (v < -NEAR) v += RANGE * Q2N;
    else if (v > MAXVAL + NEAR) v -= RANGE * Q2N;
    return v < 0 ? 0 : v > MAXVAL ? MAXVAL : v;
  };

  let bits = new Bits(d, start, d.length);
  const decodeValue = (k: number, limit: number) => {
    const hi = bits.zeros();
    if (hi >= limit - (qbpp + 1)) return bits.read(qbpp) + 1;
    if (k === 0) return hi;
    return hi * (1 << k) + bits.read(k);
  };

  const out = new Uint16Array(W * H);
  // строки с полем по краям: [0] — Rc/Ra слева, [W+1] — Rd справа
  let prev = new Int32Array(W + 2), cur = new Int32Array(W + 2);

  for (let y = 0; y < H; y++) {
    if (restart && y > 0 && y % restart === 0) {
      // рестарт: ищем маркер RSTm от начала текущего интервала (в данных «FF» с байтом ≥ 0x80
      // не встречается — это гарантирует вставка битов), сбрасываем контексты и «первую строку»
      let q = bits.start;
      while (q + 1 < d.length && !(d[q] === 0xff && d[q + 1] >= 0xd0 && d[q + 1] <= 0xd7)) q++;
      if (q + 1 >= d.length) throw new JlsError('jpeg-ls: restart marker not found');
      bits = new Bits(d, q + 2, d.length);
      resetCtx();
      prev = new Int32Array(W + 2);
    }
    prev[W + 1] = prev[W];
    cur[0] = prev[1];
    let x = 1;
    while (x <= W) {
      const Ra = cur[x - 1], Rb = prev[x], Rc = prev[x - 1], Rd = prev[x + 1];
      const D1 = Rd - Rb, D2 = Rb - Rc, D3 = Rc - Ra;
      if (Math.abs(D1) <= NEAR && Math.abs(D2) <= NEAR && Math.abs(D3) <= NEAR) {
        // ---- режим серии ----
        const left = W - x + 1;
        let idx = 0;
        while (bits.bit()) {
          const cnt = Math.min(1 << J[RUNindex], left - idx);
          idx += cnt;
          if (cnt === 1 << J[RUNindex] && RUNindex < 31) RUNindex++;
          if (idx === left) break;
        }
        if (idx !== left) idx += J[RUNindex] > 0 ? bits.read(J[RUNindex]) : 0;
        if (idx > left) throw new JlsError('jpeg-ls: run overflow');
        for (let i = 0; i < idx; i++) cur[x + i] = Ra;
        x += idx;
        if (x > W) break;
        // прерывание серии
        const rb = prev[x];
        const ri = Math.abs(Ra - rb) <= NEAR ? 1 : 0;
        const temp = rA[ri] + (rN[ri] >> 1) * ri;
        let k = 0;
        for (let nt = rN[ri]; nt < temp; nt <<= 1) if (++k > K_MAX) throw new JlsError('jpeg-ls: corrupt data');
        const em = decodeValue(k, LIMIT - J[RUNindex] - 1);
        const t = em + ri;
        const map = t & 1;
        const abs = (t + map) >> 1;
        const err = ((k !== 0 || 2 * rNn[ri] >= rN[ri]) ? 1 : 0) === map ? -abs : abs;
        if (err < 0) rNn[ri]++;
        rA[ri] += (em + 1 - ri) >> 1;
        if (rN[ri] === RESET) { rA[ri] >>= 1; rN[ri] >>= 1; rNn[ri] >>= 1; }
        rN[ri]++;
        if (ri) cur[x] = fix(Ra + err * Q2N);
        else cur[x] = fix(rb + err * Q2N * (rb - Ra >= 0 ? 1 : -1));
        if (RUNindex > 0) RUNindex--;
        x++;
        continue;
      }
      // ---- обычный режим ----
      let q1 = quant(D1), q2 = quant(D2), q3 = quant(D3);
      let sign = 1;
      if (q1 < 0 || (q1 === 0 && (q2 < 0 || (q2 === 0 && q3 < 0)))) { q1 = -q1; q2 = -q2; q3 = -q3; sign = -1; }
      const Q = 81 * q1 + 9 * q2 + q3;
      let Px: number;
      const mx = Ra > Rb ? Ra : Rb, mn = Ra > Rb ? Rb : Ra;
      if (Rc >= mx) Px = mn; else if (Rc <= mn) Px = mx; else Px = Ra + Rb - Rc;
      Px += sign * C[Q];
      if (Px < 0) Px = 0; else if (Px > MAXVAL) Px = MAXVAL;
      let k = 0;
      for (let nt = N[Q]; nt < A[Q]; nt <<= 1) if (++k > K_MAX) throw new JlsError('jpeg-ls: corrupt data');
      const m = decodeValue(k, LIMIT);
      let err = (m >> 1) ^ -(m & 1);
      if (k === 0 && NEAR === 0 && 2 * B[Q] + N[Q] - 1 < 0) err = ~err;
      // обновление контекста (A.12, A.13)
      B[Q] += err * Q2N;
      A[Q] += Math.abs(err);
      if (N[Q] === RESET) { A[Q] >>= 1; B[Q] >>= 1; N[Q] >>= 1; }
      N[Q]++;
      if (B[Q] <= -N[Q]) {
        B[Q] += N[Q];
        if (C[Q] > -128) C[Q]--;
        if (B[Q] <= -N[Q]) B[Q] = -N[Q] + 1;
      } else if (B[Q] > 0) {
        B[Q] -= N[Q];
        if (C[Q] < 127) C[Q]++;
        if (B[Q] > 0) B[Q] = 0;
      }
      cur[x] = fix(Px + sign * err * Q2N);
      x++;
    }
    out.set(cur.subarray(1, W + 1), y * W);
    const t = prev; prev = cur; cur = t;
  }
  return out;
}
