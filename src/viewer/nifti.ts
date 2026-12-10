// Чтение NIfTI-1 (.nii / .nii.gz) — формат исследовательских наборов КЛКТ.
// Ориентацию берём из sform/qform и приводим к осям LPS, как у DICOM.
import { finalizeVolume, type Volume, type VolumeMeta } from './volume';

export const isNifti = (name: string) => /\.nii(\.gz)?$/i.test(name);

async function gunzipIfNeeded(buf: ArrayBuffer): Promise<ArrayBuffer> {
  const u = new Uint8Array(buf, 0, 2);
  if (u[0] !== 0x1f || u[1] !== 0x8b) return buf;
  const ds = new DecompressionStream('gzip');
  return new Response(new Blob([buf]).stream().pipeThrough(ds)).arrayBuffer();
}

interface Raw {
  dims: [number, number, number];
  spacing: [number, number, number];
  /** для каждой оси массива: в какую ось LPS она идёт и с каким знаком */
  map: { w: number; s: number }[];
  read: (i: number) => number;
  n: number;
}

function parse(buf: ArrayBuffer): Raw {
  const dv = new DataView(buf);
  let le = true;
  if (dv.getInt32(0, true) !== 348) {
    if (dv.getInt32(0, false) !== 348) throw new Error('not NIfTI-1');
    le = false;
  }
  const dim = [1, 2, 3].map((i) => Math.max(1, dv.getInt16(40 + i * 2, le)));
  const dt = dv.getInt16(70, le);
  const pix = [1, 2, 3].map((i) => Math.abs(dv.getFloat32(76 + i * 4, le)) || 1);
  const off = Math.max(352, Math.round(dv.getFloat32(108, le)));
  let slope = dv.getFloat32(112, le);
  const inter = dv.getFloat32(116, le) || 0;
  if (!slope || !Number.isFinite(slope)) slope = 1;
  const qcode = dv.getInt16(252, le), scode = dv.getInt16(254, le);

  // матрица «индекс → мир (RAS)»
  let M: number[][];
  if (scode > 0) {
    M = [0, 1, 2].map((r) => [0, 1, 2].map((c) => dv.getFloat32(280 + r * 16 + c * 4, le)));
  } else if (qcode > 0) {
    const b = dv.getFloat32(256, le), c = dv.getFloat32(260, le), d = dv.getFloat32(264, le);
    const a = Math.sqrt(Math.max(0, 1 - b * b - c * c - d * d));
    const qfac = dv.getFloat32(76, le) < 0 ? -1 : 1;
    const R = [
      [a * a + b * b - c * c - d * d, 2 * (b * c - a * d), 2 * (b * d + a * c)],
      [2 * (b * c + a * d), a * a + c * c - b * b - d * d, 2 * (c * d - a * b)],
      [2 * (b * d - a * c), 2 * (c * d + a * b), a * a + d * d - c * c - b * b],
    ];
    M = R.map((row) => [row[0] * pix[0], row[1] * pix[1], row[2] * pix[2] * qfac]);
  } else {
    // без ориентации считаем, что оси уже RAS
    M = [[pix[0], 0, 0], [0, pix[1], 0], [0, 0, pix[2]]];
  }
  // RAS → LPS: меняем знак X и Y
  const L = [M[0].map((v) => -v), M[1].map((v) => -v), M[2]];
  const map = [0, 1, 2].map((a) => {
    let w = 0;
    for (let r = 1; r < 3; r++) if (Math.abs(L[r][a]) > Math.abs(L[w][a])) w = r;
    return { w, s: L[w][a] < 0 ? -1 : 1 };
  });
  if (new Set(map.map((m) => m.w)).size !== 3) throw new Error('bad orientation');
  const dims = [0, 0, 0] as [number, number, number];
  const spacing = [1, 1, 1] as [number, number, number];
  map.forEach((m, a) => {
    dims[m.w] = dim[a];
    spacing[m.w] = Math.hypot(L[0][a], L[1][a], L[2][a]) || pix[a];
  });

  const getters: Record<number, (o: number) => number> = {
    2: (o) => dv.getUint8(o), 256: (o) => dv.getInt8(o),
    4: (o) => dv.getInt16(o, le), 512: (o) => dv.getUint16(o, le),
    8: (o) => dv.getInt32(o, le), 768: (o) => dv.getUint32(o, le),
    16: (o) => dv.getFloat32(o, le), 64: (o) => dv.getFloat64(o, le),
  };
  const bytes: Record<number, number> = { 2: 1, 256: 1, 4: 2, 512: 2, 8: 4, 768: 4, 16: 4, 64: 8 };
  const g = getters[dt];
  if (!g) throw new Error(`NIfTI datatype ${dt} is not supported`);
  const bpv = bytes[dt];
  const n = dim[0] * dim[1] * dim[2];
  if (off + n * bpv > buf.byteLength) throw new Error('NIfTI file is truncated');
  return { dims, spacing, map, n, read: (i) => g(off + i * bpv) * slope + inter };
}

/** Переставить массив в порядок LPS (x быстрее всех) */
function reorder<T extends Int16Array | Uint8Array>(raw: Raw, out: T, conv: (v: number) => number) {
  const src = [raw.dims[raw.map[0].w], raw.dims[raw.map[1].w], raw.dims[raw.map[2].w]];
  const [nx, ny] = raw.dims;
  const stride = [1, nx, nx * ny];
  let p = 0;
  for (let c = 0; c < src[2]; c++) for (let b = 0; b < src[1]; b++) for (let a = 0; a < src[0]; a++, p++) {
    const idx = [a, b, c];
    let o = 0;
    for (let ax = 0; ax < 3; ax++) {
      const m = raw.map[ax];
      const v = m.s > 0 ? idx[ax] : src[ax] - 1 - idx[ax];
      o += v * stride[m.w];
    }
    out[o] = conv(raw.read(p));
  }
  return out;
}

export async function loadNifti(file: Blob, name = 'volume.nii.gz', labelsFile?: Blob): Promise<Volume> {
  const raw = parse(await gunzipIfNeeded(await file.arrayBuffer()));
  // диапазон: float 0..1 (нормированные наборы) растягиваем до 0..3000
  let mn = Infinity, mx = -Infinity;
  for (let i = 0; i < raw.n; i += 97) { const v = raw.read(i); if (v < mn) mn = v; if (v > mx) mx = v; }
  const k = mx <= 2 ? 3000 : 1;
  const data = reorder(raw, new Int16Array(raw.n), (v) => Math.max(-32768, Math.min(32767, Math.round(v * k))));
  const hu = k === 1 && mn < -500 && mn > -1100 && mx > 1000;
  const meta: VolumeMeta = { modality: 'CT', seriesDescription: name, fileCount: 1, warnings: [], studyUid: `nifti:${name}:${raw.dims.join('x')}` };
  const vol = finalizeVolume(data, raw.dims, raw.spacing, hu, meta);
  if (labelsFile) {
    const lr = parse(await gunzipIfNeeded(await labelsFile.arrayBuffer()));
    if (lr.dims.join() === raw.dims.join()) vol.labels = reorder(lr, new Uint8Array(lr.n), (v) => v);
  }
  return vol;
}
