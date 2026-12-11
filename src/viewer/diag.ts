// «Снимок не открылся» — технический отчёт для клиники или разработчика.
// Только технические сведения: форматы, размеры, количество файлов, браузер.
// Никогда не попадают: имя, ID и дата рождения пациента, даты исследования, название клиники,
// имена файлов и папок, UID исследований и серий. Отчёт никуда не отправляется — человек сам
// копирует или скачивает его и решает, кому показать.
import { DicomError, parseDicom, TAG, tsSafe } from './dicom';
import { filterCandidates, LoadError } from './loader';

export interface DiagEnv {
  build: string;
  userAgent: string;
  lang: string;
  memoryGb?: number;
  cores?: number;
}

/** Сколько файлов читаем (только заголовки): на больших дисках — равномерная выборка */
const MAX_CHECK = 400;
const INSTITUTION = 0x00080080, STATION = 0x00081010;
const HEAD = 262_144;

type Hist = Map<string, number>;
const add = (h: Hist, k: string) => h.set(k, (h.get(k) ?? 0) + 1);
function fmt(h: Hist, max = 8): string {
  if (!h.size) return '—';
  const rows = [...h].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  const s = rows.slice(0, max).map(([k, n]) => `${k} × ${n}`).join('; ');
  return rows.length > max ? `${s}; … +${rows.length - max}` : s;
}
/** Строка из заголовка (производитель, модель): без управляющих символов и не длиннее 40 */
const clean = (s: string | undefined) => (s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
const mb = (n: number) => `${(n / 1048576).toFixed(1)} MB`;
/**
 * Расширение — только из известного списка. Иначе в отчёт попали бы куски имён: на дисках
 * файлы бывают названы UID (1.2.840….12), фамилией (IVANOV.BAKYT) или датой (scan.240115)
 */
const KNOWN_EXT = new Set(['dcm', 'dicom', 'dic', 'ima', 'img', 'raw', 'nii', 'gz', 'zip', 'rar', '7z', 'exe', 'dll', 'ini', 'inf', 'txt', 'htm', 'html', 'css', 'js', 'json', 'xml', 'pdf', 'jpg', 'jpeg', 'png', 'gif', 'bmp', 'ico', 'msi', 'cab', 'bat', 'cmd', 'chm', 'hlp', 'sys', 'ocx', 'lnk', 'cfg', 'log', 'dat', 'mp4', 'avi', 'ttf', 'otf', 'bin', 'pak', 'config', 'manifest', 'tif', 'tiff', 'jp2', 'j2k', 'stl', 'obj', 'ply']);
function extOf(name: string): string {
  const m = /\.([^./\\]{1,12})$/.exec(name);
  if (!m) return '(none)';
  const e = m[1].toLowerCase();
  if (KNOWN_EXT.has(e)) return e;
  return /^\d+$/.test(e) ? '(numeric)' : '(other)';
}

function errorLine(e: unknown): string {
  if (e instanceof LoadError) {
    // detail бывает только числом вокселей или названием формата сжатия — и то проверяем
    const detail = !e.detail ? '' : e.code === 'memory' ? (/^\d+$/.test(e.detail) ? `${e.detail} voxels` : '') : e.code === 'compressed' ? tsSafe(e.detail) : '';
    return [e.code, detail, e.skipped ? `skipped ${e.skipped}` : ''].filter(Boolean).join(' · ');
  }
  if (e instanceof DicomError) return `dicom ${e.code}`; // detail может содержать текст из файла — не выводим
  if (e instanceof Error) return `${e.name}: ${e.message}`.slice(0, 160);
  return e === undefined ? '—' : String(e).slice(0, 160);
}

/** Равномерная выборка не больше max элементов */
function sample<T>(list: T[], max: number): T[] {
  if (list.length <= max) return list;
  return Array.from({ length: max }, (_, i) => list[Math.floor((i * list.length) / max)]);
}

export async function diagReport(files: File[], error: unknown, env: DiagEnv): Promise<string> {
  const L: string[] = [];
  L.push('Jawview — technical report (no personal data)');
  L.push(`build: ${env.build} · lang: ${env.lang}`);
  L.push(`browser: ${env.userAgent}`);
  if (env.memoryGb || env.cores) L.push(`device: ${env.memoryGb ? env.memoryGb + ' GB memory' : ''}${env.memoryGb && env.cores ? ', ' : ''}${env.cores ? env.cores + ' cores' : ''}`);
  L.push(`error: ${errorLine(error)}`);

  if (!files.length) { L.push('files: none (demo or nothing selected)'); return L.join('\n'); }

  const total = files.reduce((s, f) => s + f.size, 0);
  const ext: Hist = new Map();
  let depth = 0, dicomdir = false, zips = 0, nifti = 0;
  for (const f of files) {
    add(ext, extOf(f.name));
    const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath ?? '';
    if (rel) depth = Math.max(depth, rel.split('/').length - 1);
    if (/^dicomdir$/i.test(f.name)) dicomdir = true;
    if (/\.zip$/i.test(f.name)) zips++;
    if (/\.nii(\.gz)?$/i.test(f.name)) nifti++;
  }
  L.push(`files: ${files.length}, ${mb(total)} · DICOMDIR: ${dicomdir ? 'yes' : 'no'} · folder depth: ${depth}${zips ? ` · zip: ${zips}` : ''}${nifti ? ` · nifti: ${nifti}` : ''}`);
  L.push(`extensions: ${fmt(ext, 10)}`);

  const cand = filterCandidates(files);
  const checked = sample(cand, MAX_CHECK);
  L.push(`checked: ${checked.length} of ${cand.length} candidate files (headers only)`);

  const kind: Hist = new Map(), ts: Hist = new Map(), mod: Hist = new Map(), dev: Hist = new Map();
  const size: Hist = new Map(), bits: Hist = new Map(), photo: Hist = new Map(), spp: Hist = new Map(), frames: Hist = new Map();
  const series = new Map<string, number>();
  for (const f of checked) {
    try {
      const head = new Uint8Array(await f.slice(0, HEAD).arrayBuffer());
      let d = await parseDicom(head, true);
      if (!d.hasPixels && f.size > head.length && f.size < 16 * 1048576) d = await parseDicom(new Uint8Array(await f.arrayBuffer()), true);
      add(kind, d.hasPixels ? 'DICOM image' : 'DICOM without image');
      add(ts, (d.ts ? tsSafe(d.ts) : '(none)') + (d.supported ? '' : ' [not supported]'));
      const modality = clean(d.str(TAG.Modality));
      add(mod, /^[A-Z0-9]{1,8}$/.test(modality) ? modality : modality ? '(other)' : '(none)');
      // производитель и модель — свободный текст; некоторые программы пишут туда название клиники
      let device = [clean(d.str(TAG.Manufacturer)), clean(d.str(TAG.Model))].filter(Boolean).join(' / ');
      const place = [d.str(INSTITUTION), d.str(STATION)].map((x) => clean(x).toLowerCase()).filter((x) => x.length >= 3);
      if (device && place.some((x) => device.toLowerCase().includes(x) || x.includes(device.toLowerCase()))) device = '(hidden)';
      add(dev, device || '(none)');
      if (d.hasPixels) {
        add(size, `${d.cols}×${d.rows}`);
        add(bits, `${d.us(TAG.BitsAllocated) ?? '?'}/${d.us(TAG.BitsStored) ?? '?'} ${d.us(TAG.PixelRepresentation) === 1 ? 'signed' : 'unsigned'}`);
        const pi = clean(d.str(TAG.Photometric));
        add(photo, /^[A-Z0-9_ ]{1,24}$/.test(pi) ? pi : pi ? '(other)' : '(none)');
        add(spp, String(d.us(TAG.SamplesPerPixel) ?? 1));
        add(frames, String(d.frames));
      }
      const s = d.str(TAG.SeriesUid) ?? '';
      series.set(s, (series.get(s) ?? 0) + 1); // UID не выводим — только сколько серий и файлов в них
    } catch (e) {
      add(kind, e instanceof DicomError ? `not read: ${e.code}` : 'not read: error');
    }
  }
  L.push(`result: ${fmt(kind)}`);
  L.push(`transfer syntax: ${fmt(ts, 5)}`);
  L.push(`modality: ${fmt(mod, 5)}`);
  L.push(`device: ${fmt(dev, 4)}`);
  L.push(`image size: ${fmt(size, 5)}`);
  L.push(`bits allocated/stored: ${fmt(bits, 4)}`);
  L.push(`photometric: ${fmt(photo, 4)} · samples/pixel: ${fmt(spp, 3)}`);
  L.push(`frames per file: ${fmt(frames, 5)}`);
  L.push(`series: ${series.size}${series.size ? ` (files: ${[...series.values()].sort((a, b) => b - a).slice(0, 6).join(', ')})` : ''}`);
  return L.join('\n');
}
