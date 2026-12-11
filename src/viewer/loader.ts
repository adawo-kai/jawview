import { DicomError, DicomFile, parseDicom, TAG, tsName } from './dicom';
import { finalizeVolume, type Volume, type VolumeMeta } from './volume';
import { isNifti, loadNifti, NiftiTooLarge } from './nifti';
import { isZip, unzip } from './unzip';

export type LoadStage = 'scan' | 'headers' | 'pixels' | 'finish';
export type Progress = (stage: LoadStage, done: number, total: number) => void;

export class LoadError extends Error {
  constructor(
    public code: 'empty' | 'no-dicom' | 'compressed' | 'big-endian' | 'memory' | 'no-pixels',
    public detail = '',
    public skipped = 0,
  ) {
    super(code);
  }
}

/**
 * Сколько вокселей держим в памяти без уменьшения (int16: 2 байта на воксель).
 * На компьютере — до ~1 ГБ. На устройствах с малой памятью (navigator.deviceMemory, Chrome/Edge
 * на Android и ПК) вкладку при нехватке памяти браузер просто закрывает, поэтому порог ниже.
 */
export function voxelBudget(): number {
  const mem = (globalThis.navigator as { deviceMemory?: number } | undefined)?.deviceMemory;
  if (!mem) return 520_000_000;
  if (mem <= 2) return 130_000_000;
  if (mem <= 4) return 260_000_000;
  return 520_000_000;
}

// Файлы, которые клиники кладут на диск рядом со снимком (программы, справка)
const SKIP_EXT = /\.(exe|dll|ini|inf|txt|html?|css|js|json|xml|pdf|jpe?g|png|gif|bmp|ico|zip|rar|7z|msi|cab|bat|cmd|chm|hlp|sys|ocx|lnk|cfg|log|dat\.lock|mp4|avi|ttf|otf|manifest|config|pak|bin)$/i;

export function filterCandidates(files: File[]): File[] {
  return files.filter((f) => f.size > 256 && !SKIP_EXT.test(f.name) && !/^dicomdir$/i.test(f.name));
}

/**
 * Любой выбор пользователя: папка DICOM, отдельные файлы, ZIP-архив или NIfTI (.nii / .nii.gz;
 * файл со словом mask/label/seg рядом — разметка зубов).
 */
export async function openAny(files: File[], onProgress: Progress): Promise<Volume> {
  let list = files;
  if (list.some(isZip)) {
    onProgress('scan', 0, 1);
    const out: File[] = [];
    for (const f of list) {
      if (!isZip(f)) { out.push(f); continue; }
      try { out.push(...(await unzip(f, (n) => SKIP_EXT.test(n)))); } catch { /* битый архив — пропускаем */ }
    }
    list = out;
  }
  const nii = list.filter((f) => isNifti(f.name));
  if (nii.length) {
    onProgress('pixels', 0, 1);
    const isLab = (f: File) => /mask|label|seg|teeth/i.test(f.name);
    const img = nii.find((f) => !isLab(f)) ?? nii[0];
    const lab = nii.find((f) => f !== img && isLab(f));
    try {
      return await loadNifti(img, img.name, lab, voxelBudget());
    } catch (e) {
      if (e instanceof NiftiTooLarge) throw new LoadError('memory', String(e.voxels));
      throw e;
    }
  }
  return loadVolume(list, onProgress);
}

/** Рекурсивно достаём файлы из перетаскивания (папки тоже) */
export async function filesFromDataTransfer(dt: DataTransfer): Promise<File[]> {
  const entries: FileSystemEntry[] = [];
  for (const item of Array.from(dt.items)) {
    const e = item.webkitGetAsEntry?.();
    if (e) entries.push(e);
  }
  if (!entries.length) return Array.from(dt.files);
  const out: File[] = [];
  const walk = async (e: FileSystemEntry): Promise<void> => {
    if (e.isFile) {
      out.push(await new Promise<File>((res, rej) => (e as FileSystemFileEntry).file(res, rej)));
    } else if (e.isDirectory) {
      const reader = (e as FileSystemDirectoryEntry).createReader();
      for (;;) {
        const batch = await new Promise<FileSystemEntry[]>((res, rej) => reader.readEntries(res, rej));
        if (!batch.length) break;
        for (const c of batch) await walk(c);
      }
    }
  };
  for (const e of entries) await walk(e);
  return out;
}

interface Slice {
  file: File;
  frame: number;
  pos: number;
  instance: number;
}

const tick = () => new Promise<void>((r) => setTimeout(r, 0));

export async function loadVolume(files: File[], onProgress: Progress): Promise<Volume> {
  const all = files;
  const candidates = filterCandidates(all);
  if (!candidates.length) throw new LoadError('empty');
  let skipped = all.length - candidates.length;

  // ---- 1. Заголовки ----
  interface H { file: File; dcm: DicomFile; series: string }
  const headers: H[] = [];
  let firstUnsupported: string | null = null;
  let bigEndian = false;
  for (let i = 0; i < candidates.length; i++) {
    const file = candidates[i];
    if (i % 16 === 0) { onProgress('headers', i, candidates.length); await tick(); }
    try {
      const head = new Uint8Array(await file.slice(0, 262_144).arrayBuffer());
      let dcm = await parseDicom(head, true);
      if (!dcm.hasPixels && file.size > head.length) {
        dcm = await parseDicom(new Uint8Array(await file.arrayBuffer()), true);
      }
      if (!dcm.hasPixels || !dcm.rows || !dcm.cols) { skipped++; continue; }
      if (!dcm.supported) { firstUnsupported ??= tsName(dcm.ts); skipped++; continue; }
      headers.push({ file, dcm, series: dcm.str(TAG.SeriesUid) ?? 'default' });
    } catch (e) {
      if (e instanceof DicomError && e.code === 'big-endian') bigEndian = true;
      skipped++;
    }
  }
  onProgress('headers', candidates.length, candidates.length);
  if (!headers.length) {
    if (firstUnsupported) throw new LoadError('compressed', firstUnsupported, skipped);
    if (bigEndian) throw new LoadError('big-endian', '', skipped);
    throw new LoadError('no-dicom', '', skipped);
  }

  // ---- 2. Серия с наибольшим числом кадров ----
  const groups = new Map<string, H[]>();
  for (const h of headers) {
    const g = groups.get(h.series) ?? [];
    g.push(h);
    groups.set(h.series, g);
  }
  const frameCount = (g: H[]) => g.reduce((a, h) => a + h.dcm.frames, 0);
  const series = [...groups.values()].sort((a, b) => frameCount(b) - frameCount(a))[0];
  const warnings: string[] = [];
  if (groups.size > 1) warnings.push('multi-series');

  // самый частый размер кадра
  const sizeKey = (h: H) => `${h.dcm.rows}x${h.dcm.cols}`;
  const sizes = new Map<string, number>();
  for (const h of series) sizes.set(sizeKey(h), (sizes.get(sizeKey(h)) ?? 0) + h.dcm.frames);
  const mainSize = [...sizes.entries()].sort((a, b) => b[1] - a[1])[0][0];
  const good = series.filter((h) => sizeKey(h) === mainSize);
  if (good.length !== series.length) warnings.push('mixed-size');

  const ref = good[0].dcm;
  const rows = ref.rows, cols = ref.cols;
  const iop = ref.iop ?? [1, 0, 0, 0, 1, 0];
  const rowDir = iop.slice(0, 3), colDir = iop.slice(3, 6);
  const normal = [
    rowDir[1] * colDir[2] - rowDir[2] * colDir[1],
    rowDir[2] * colDir[0] - rowDir[0] * colDir[2],
    rowDir[0] * colDir[1] - rowDir[1] * colDir[0],
  ];
  const dominant = normal.map(Math.abs).indexOf(Math.max(...normal.map(Math.abs)));
  if (dominant !== 2) warnings.push('non-axial');
  // хотим k ↑ = к макушке
  const sign = normal[2] < 0 ? -1 : 1;

  // ещё до списка срезов: снимок, которому и уменьшение ×8 не поможет, не открываем
  const declared = good.reduce((s, h) => s + h.dcm.frames, 0) * rows * cols;
  if (declared / 8 > voxelBudget()) throw new LoadError('memory', String(declared), skipped);

  const slices: Slice[] = [];
  for (const h of good) {
    const inst = h.dcm.us(TAG.InstanceNumber) ?? h.dcm.num(TAG.InstanceNumber) ?? 0;
    // многокадровый файл без позиций каждого кадра — порядок по номеру кадра
    const p0 = h.dcm.ipp(0), p1 = h.dcm.frames > 1 ? h.dcm.ipp(1) : undefined;
    const noFramePos = h.dcm.frames > 1 && (!p1 || (p0 && p0.every((x, i) => x === p1[i])));
    for (let f = 0; f < h.dcm.frames; f++) {
      const p = noFramePos ? undefined : h.dcm.ipp(f);
      const pos = p ? (p[0] * normal[0] + p[1] * normal[1] + p[2] * normal[2]) * sign : NaN;
      slices.push({ file: h.file, frame: f, pos, instance: inst * 10000 + f });
    }
  }
  const hasPos = slices.every((s) => Number.isFinite(s.pos));
  if (hasPos) slices.sort((a, b) => a.pos - b.pos);
  else {
    slices.sort((a, b) => a.instance - b.instance);
    warnings.push('no-position');
  }

  // дубликаты позиций
  const uniq: Slice[] = [];
  for (const s of slices) {
    if (hasPos && uniq.length && Math.abs(uniq[uniq.length - 1].pos - s.pos) < 1e-4) continue;
    uniq.push(s);
  }
  if (uniq.length !== slices.length) warnings.push('duplicates');

  // шаг между срезами
  const ps = ref.pixelSpacing;
  if (!ps) warnings.push('no-spacing');
  const sx = ps?.[1] ?? 1, sy = ps?.[0] ?? 1;
  let sz = ref.spacingBetween ?? ref.sliceThickness ?? sx;
  if (hasPos && uniq.length > 1) {
    const diffs = uniq.slice(1).map((s, i) => s.pos - uniq[i].pos).sort((a, b) => a - b);
    sz = diffs[Math.floor(diffs.length / 2)];
    const irregular = diffs.some((d) => Math.abs(d - sz) > sz * 0.2);
    if (irregular) warnings.push('irregular');
  }

  // ---- 3. Память ----
  const nz0 = uniq.length;
  const voxels = cols * rows * nz0;
  // больше бюджета — уменьшаем вдвое по каждой оси (×8 меньше памяти)
  const f = voxels > voxelBudget() ? 2 : 1;
  if (voxels / 8 > voxelBudget()) throw new LoadError('memory', String(voxels), skipped);
  const nx = Math.floor(cols / f), ny = Math.floor(rows / f), nz = Math.floor(nz0 / f) || 1;
  let data: Int16Array, frameBuf: Int16Array, acc: Float32Array | null;
  try {
    data = new Int16Array(nx * ny * nz);
    frameBuf = new Int16Array(rows * cols);
    acc = f > 1 ? new Float32Array(nx * ny * nz) : null;
  } catch {
    throw new LoadError('memory', String(voxels), skipped);
  }
  if (f > 1) warnings.push('downsampled');

  // ---- 4. Пиксели: по одному файлу, буфер сразу освобождаем ----
  const flipX = rowDir[0] < 0;
  const flipY = colDir[1] < 0;
  const byFile = new Map<File, { s: Slice; k: number }[]>();
  uniq.forEach((s, k) => {
    const l = byFile.get(s.file) ?? [];
    l.push({ s, k });
    byFile.set(s.file, l);
  });
  let done = 0;
  for (const [file, list] of byFile) {
    const dcm = await parseDicom(new Uint8Array(await file.arrayBuffer()));
    for (const { s, k } of list) {
      dcm.frame(s.frame, frameBuf);
      if (f === 1) {
        const base = k * nx * ny;
        for (let j = 0; j < ny; j++) {
          const sj = flipY ? rows - 1 - j : j;
          for (let i = 0; i < nx; i++) {
            const si = flipX ? cols - 1 - i : i;
            data[base + j * nx + i] = frameBuf[sj * cols + si];
          }
        }
      } else {
        const kk = Math.floor(k / f);
        if (kk >= nz) continue;
        const base = kk * nx * ny;
        const w = 1 / (f * f * f);
        for (let j = 0; j < ny; j++) {
          for (let i = 0; i < nx; i++) {
            let sum = 0;
            for (let dj = 0; dj < f; dj++) {
              const sj0 = j * f + dj, sj = flipY ? rows - 1 - sj0 : sj0;
              for (let di = 0; di < f; di++) {
                const si0 = i * f + di, si = flipX ? cols - 1 - si0 : si0;
                sum += frameBuf[sj * cols + si];
              }
            }
            acc![base + j * nx + i] += sum * w;
          }
        }
      }
      done++;
    }
    if (done % 8 === 0 || done === uniq.length) { onProgress('pixels', done, uniq.length); await tick(); }
  }
  if (acc) for (let i = 0; i < acc.length; i++) data[i] = Math.max(-32768, Math.min(32767, Math.round(acc[i])));

  onProgress('finish', 1, 1);
  await tick();

  const resc = ref.rescale;
  const modality = ref.str(TAG.Modality);
  const meta: VolumeMeta = {
    patientName: ref.str(TAG.PatientName)?.replace(/\^+/g, ' ').trim(),
    patientId: ref.str(TAG.PatientId),
    birthDate: ref.str(TAG.BirthDate),
    studyDate: ref.str(TAG.StudyDate),
    studyUid: ref.str(TAG.StudyUid),
    modality,
    manufacturer: ref.str(TAG.Manufacturer),
    model: ref.str(TAG.Model),
    seriesDescription: ref.str(TAG.SeriesDescription),
    transferSyntax: tsName(ref.ts),
    fileCount: good.length,
    warnings,
  };
  const hu = resc.present && (modality === 'CT' || resc.intercept <= -500);
  return finalizeVolume(data, [nx, ny, nz], [sx * f, sy * f, sz * f], hu, meta);
}
