import '@fontsource-variable/golos-text';
import '@fontsource-variable/unbounded';
import '../styles/base.css';
import '../styles/viewer.css';
import { initI18n, onLang, t, lang } from '../shared/i18n';
import { Viewer, type Tool, type ToothNote, type ToothStatus } from './core';
import { SliceView } from './mpr';
import { VolumeRenderer, anchors, type Mode3D, type Quality, type TFPreset } from './render3d';
import { PanoView } from './panoview';
import { autoArch } from './panorama';
import { filesFromDataTransfer, openAny, LoadError, type LoadStage } from './loader';
import { makePhantom, type Phantom } from './phantom';
import { loadSample, SAMPLES, teethFromLabels, type ToothInfo } from './sample';
import { wlPreset, type Plane, type Volume, type WLPreset } from './volume';
import { buildReport } from './report';
import { analyzeTooth, estimateOcclusal, type ToothRegion, type V3 } from './teeth3d';
import { autoNumber, autoThreshold, isUpperFdi } from './autonum';
import { startTour, tourSeen, type TourStep } from './tour';
import { readClinic } from '../shared/clinic';
import { initPwa } from '../shared/pwa';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const $$ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => Array.from(root.querySelectorAll<T>(sel));

initI18n();

const v = new Viewer();
let phantom: Phantom | null = null;
const weak = (navigator.hardwareConcurrency ?? 4) <= 4 || ((navigator as { deviceMemory?: number }).deviceMemory ?? 8) <= 4 || matchMedia('(pointer: coarse)').matches;
let quality: Quality = weak ? 'lite' : 'normal';
let layout: 'grid' | 'pano' | '3d' = '3d';
let activePlane: Plane = 'axial';

// ---------- Экранные состояния ----------
type Screen = 'start' | 'loading' | 'error' | 'views';
function show(s: Screen) {
  $('start').hidden = s !== 'start';
  $('loading').hidden = s !== 'loading';
  $('error').hidden = s !== 'error';
  $('views').hidden = s !== 'views';
  const has = s === 'views';
  $('toolbar').hidden = !has;
  $('side').hidden = !has;
  $('layoutSwitch').hidden = !has;
  $('reportBtn').hidden = !has;
  $('openAnother').hidden = !has;
  $('compareBtn').hidden = !has || !renderer.ok;
  $('study').hidden = !has;
  document.body.classList.toggle('has-volume', has);
  if (has) requestAnimationFrame(() => { views.forEach((x) => x.request()); renderer.invalidate(); pano.request(); });
}

function toast(msg: string) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('on');
  clearTimeout((toast as unknown as { t: number }).t);
  (toast as unknown as { t: number }).t = window.setTimeout(() => el.classList.remove('on'), 2600);
}

// ---------- Окна ----------
const views = (['axial', 'coronal', 'sagittal'] as Plane[]).map((p) => {
  const fig = document.querySelector<HTMLElement>(`[data-view="${p}"]`)!;
  const sv = new SliceView(fig.querySelector('canvas')!, p, v);
  fig.addEventListener('pointerenter', () => { activePlane = p; });
  fig.addEventListener('dblclick', (e) => {
    if (v.tool === 'arch' || layout !== 'grid') return;
    if ((e.target as HTMLElement).tagName !== 'CANVAS') return;
    fig.classList.toggle('maximized');
    $('views').classList.toggle('has-max', fig.classList.contains('maximized'));
    sv.request();
  });
  return sv;
});
const viewOf = (p: Plane) => views.find((x) => x.plane === p)!;

function updateSliceNums() {
  if (!v.vol) return;
  for (const sv of views) {
    const fig = sv.canvas.parentElement!;
    const n = v.sliceIndex(sv.plane) + 1;
    fig.querySelector('.slice-num')!.textContent = `${n} / ${v.sliceCount(sv.plane)}`;
  }
}
v.on('cursor', updateSliceNums);
v.on('volume', updateSliceNums);

// 3D
const canvas3d = document.querySelector<HTMLCanvasElement>('[data-view="3d"] canvas')!;
const renderer = new VolumeRenderer(canvas3d);
if (!renderer.ok) $('noGl').hidden = false;
/**
 * Поворот, приближение и касание для 3D-окна. Мышь: тянуть — повернуть, колесо — приблизить.
 * Палец: один — повернуть, два — приблизить (щипок). Управляет всегда основной камерой:
 * второе окно сравнения повторяет её.
 */
function bindOrbit(cv: HTMLCanvasElement, onTap?: (x: number, y: number) => void) {
  const pts = new Map<number, { x: number; y: number }>();
  let x0 = 0, y0 = 0, moved = false, pinch = 0;
  const spread = () => {
    const [a, b] = [...pts.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  cv.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    cv.setPointerCapture(e.pointerId);
    if (pts.size === 1) { x0 = e.clientX; y0 = e.clientY; moved = false; }
    else if (pts.size === 2) { pinch = spread(); moved = true; }
  });
  cv.addEventListener('pointermove', (e) => {
    const prev = pts.get(e.pointerId);
    if (!prev) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size >= 2) {
      const d = spread();
      if (pinch && d) renderer.zoom(pinch / d);
      pinch = d;
      return;
    }
    if (!moved && Math.hypot(e.clientX - x0, e.clientY - y0) < 6) return;
    moved = true;
    renderer.orbit(e.clientX - prev.x, e.clientY - prev.y);
  });
  const end = (e: PointerEvent) => {
    if (!pts.delete(e.pointerId)) return;
    if (pts.size < 2) pinch = 0;
    if (!pts.size && !moved && e.type === 'pointerup' && onTap) {
      const r = cv.getBoundingClientRect();
      onTap(e.clientX - r.left, e.clientY - r.top);
    }
  };
  cv.addEventListener('pointerup', end);
  cv.addEventListener('pointercancel', end);
  cv.addEventListener('wheel', (e) => { e.preventDefault(); renderer.zoom(Math.exp(e.deltaY * 0.0012)); }, { passive: false });
}
bindOrbit(canvas3d, (x, y) => pick3d(x, y));
canvas3d.addEventListener('dblclick', () => { if (layout === 'grid') setLayout('3d'); });
v.on('wl', () => renderer.setWindow(v.wl.center, v.wl.width));

// Панорама
const pano = new PanoView(
  document.querySelector<HTMLCanvasElement>('[data-view="pano"] canvas')!,
  $('crossStrip'),
  v,
  (has) => {
    $('panoEmpty').hidden = has;
    $('panoInfo').textContent = has && pano.pano ? `${(pano.pano.w * pano.pano.step).toFixed(0)} ${t('mm')}` : '';
  },
);

// ---------- Загрузка ----------
const stageText: Record<LoadStage, string> = { scan: 'load.scan', headers: 'load.headers', pixels: 'load.pixels', finish: 'load.finish' };
function progress(stage: LoadStage | 'phantom' | 'sample' | '3d', done: number, total: number) {
  $('loadStage').textContent = t(stage in stageText ? stageText[stage as LoadStage] : `load.${stage}`);
  $<HTMLElement>('loadBar').style.width = `${total ? Math.round((done / total) * 100) : 0}%`;
  $('loadCount').textContent = total > 1 ? t('load.count', { done, total }) : '';
}

// Установка как приложение; в установленном Тише файлы снимка открываются двойным щелчком
initPwa();
type LaunchParams = { files?: { getFile(): Promise<File> }[] };
const launchQueue = (window as unknown as { launchQueue?: { setConsumer(f: (p: LaunchParams) => void): void } }).launchQueue;
launchQueue?.setConsumer(async (p) => {
  if (!p.files?.length) return;
  const files = await Promise.all(p.files.map((h) => h.getFile()));
  void openFiles(files);
});

async function openFiles(files: File[]) {
  if (!files.length) return;
  show('loading');
  progress('scan', 0, files.length);
  try {
    const vol = await openAny(files, progress);
    phantom = null;
    await useVolume(vol);
  } catch (e) {
    console.error(e);
    showError(e);
  }
}

/** Демо: настоящий открытый снимок КЛКТ (STS-3D-Tooth, CC BY 4.0). В офлайн-файле — синтетическая модель. */
async function openSample(id = '1') {
  show('loading');
  progress('sample', 10, 100);
  try {
    const vol = await loadSample(SAMPLES[id] ?? SAMPLES['1']);
    progress('finish', 80, 100);
    phantom = null;
    await useVolume(vol);
  } catch (e) {
    console.error(e);
    showError(e);
  }
}

async function openDemo(id = '1') {
  if (!__OFFLINE__) return openSample(id);
  show('loading');
  progress('phantom', 0, 1);
  await new Promise((r) => setTimeout(r, 30));
  phantom = await makePhantom(quality === 'lite' ? 'lite' : 'normal', (f) => progress('phantom', Math.round(f * 100), 100));
  await useVolume(phantom);
  seedDemoNotes();
}

async function useVolume(vol: Volume) {
  closeCompare();
  v.setVolume(vol);
  updateStudy();
  syncWLInputs();
  show('views');
  setLayout(layout);
  // аксиальный срез — на уровне зубов, если это демо
  if (phantom) v.setCursor([v.cursor[0], v.cursor[1], 33]);
  computeTeethInfo(vol);
  clearSelection();
  await prepare3D();
  setJaw('both');
  renderChart();
  // новичку — экскурсия; кто уже видел (или пропустил), тому не показываем
  if (!tourSeen()) setTimeout(runTour, 600);
}

// ---------- Сравнение двух снимков ----------
// Второй снимок показывается только в 3D, рядом с первым. Камера общая: второе окно повторяет
// поворот и приближение первого, а также челюсть, кость, просвет и выбранный зуб (если он размечен).
let cmp: { r: VolumeRenderer; vol: Volume; zOcc: number; teeth: Map<number, ToothInfo> } | null = null;
const figB = document.querySelector<HTMLElement>('[data-view="3db"]')!;

function volName(vol: Volume) {
  const m = vol.meta;
  if (m.synthetic) return t('demo.title');
  if (m.sample) return t(`sample.${m.sampleId ?? '1'}.title`);
  const who = v.hideName ? '' : m.patientName ?? '';
  return [fmtDate(m.studyDate), who].filter(Boolean).join(', ') || t('cmp.scan');
}
function renderCompareNames() {
  $('cmpNameA').textContent = cmp && v.vol ? volName(v.vol) : '';
  $('cmpNameB').textContent = cmp ? volName(cmp.vol) : '';
}

async function openCompare(load: () => Promise<Volume>) {
  const prog = $('cmpProgress');
  prog.textContent = t('cmp.loading');
  try {
    const vol = await load();
    closeCompare();
    // контекст прежнего окна потерян — каждый раз новый canvas
    const cv = document.createElement('canvas');
    figB.querySelector('canvas')!.replaceWith(cv);
    const r = new VolumeRenderer(cv);
    if (!r.ok) throw new Error('webgl');
    bindOrbit(cv);
    figB.hidden = false;
    $('views').classList.add('comparing');
    if (layout !== '3d') setLayout('3d');
    $<HTMLDialogElement>('compareDialog').close();
    prog.textContent = '';
    await r.setVolume(vol, quality, (f) => { $('q3dB').textContent = f < 1 ? t('3d.preparing', { p: Math.round(f * 100) }) : ''; });
    const wl = wlPreset(vol, 'bone');
    r.setWindow(wl.center, wl.width);
    const info = teethFromLabels(vol);
    const zO = vol.meta.synthetic ? 35 : info.zOcc ?? estimateOcclusal(vol, r.toothThr);
    cmp = { r, vol, zOcc: zO, teeth: info.teeth };
    renderCompareNames();
    syncCompare();
    renderer.invalidate();
  } catch (e) {
    console.error(e);
    prog.textContent = e instanceof LoadError ? t(`err.${e.code}.title`) : t('cmp.fail');
  }
}
function closeCompare() {
  if (cmp) cmp.r.dispose();
  cmp = null;
  figB.hidden = true;
  $('views').classList.remove('comparing');
  renderCompareNames();
  renderer.invalidate();
}
function syncCompare() {
  if (!cmp) return;
  const r = cmp.r;
  r.setJaw(jaw === 'both' ? 0 : jaw === 'upper' ? 1 : 2, cmp.zOcc);
  r.setGlass(Number(glassIn.value) / 100);
  r.setSee(renderer.see);
  const tooth = selActive && selFdi && r.labeled ? cmp.teeth.get(selFdi) : undefined;
  r.setSelId(tooth ? selFdi : 0);
  const iso = renderer.isolate && !!tooth;
  if (iso !== r.isolate) {
    r.setIsolate(iso);
    // отдельный зуб: второе окно смотрит на тот же зуб своего снимка
    if (iso) r.focus(tooth!.center, renderer.dist); else r.focus(null, renderer.dist);
  }
  syncCam(true);
}
function syncCam(force = false) {
  if (!cmp) return;
  const a = renderer, b = cmp.r;
  const same = b.yaw === a.yaw && b.pitch === a.pitch && b.dist === a.dist && (b.isolate || b.target.every((x, i) => x === a.target[i]));
  if (same && !force) return;
  b.yaw = a.yaw;
  b.pitch = a.pitch;
  b.dist = a.dist;
  if (!b.isolate) b.target = [...a.target];
  b.poke();
}

$('compareBtn').onclick = () => {
  const d = $<HTMLButtonElement>('cmpDemo');
  // на сайте можно сравнить с другим демо-снимком
  const other = v.vol?.meta.sampleId === '2' ? '1' : '2';
  d.hidden = __OFFLINE__;
  d.textContent = t('cmp.demo', { name: t(`sample.${other}.name`) });
  d.onclick = () => openCompare(() => loadSample(SAMPLES[other]));
  $('cmpProgress').textContent = '';
  $<HTMLDialogElement>('compareDialog').showModal();
};
for (const id of ['cmpFolder', 'cmpFiles']) {
  $<HTMLInputElement>(id).addEventListener('change', (e) => {
    const input = e.target as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    input.value = '';
    if (!files.length) return;
    openCompare(() => openAny(files, (stage, done, total) => {
      $('cmpProgress').textContent = `${t(stageText[stage])}${total > 1 ? ` · ${t('load.count', { done, total })}` : ''}`;
    }));
  });
}
$('cmpClose').onclick = closeCompare;

// ---------- Экскурсия ----------
function runTour() {
  if (!v.vol) return;
  const in3d = () => { if (layout !== '3d') setLayout('3d'); openTab('teeth'); };
  const steps: TourStep[] = [
    { target: () => document.querySelector('[data-view="3d"]'), text: 'tour.s1', before: in3d },
    { target: () => $('jaw3d'), text: 'tour.s2', before: in3d },
    { target: () => $('glassVal').closest('label'), text: 'tour.s3', before: in3d },
    { target: () => $('toothChart'), text: 'tour.s4', before: in3d },
    { target: () => $('layoutSwitch'), text: 'tour.s5' },
    { target: () => $('compareBtn'), text: 'tour.s6' },
    { target: () => $('reportBtn'), text: 'tour.s7' },
  ];
  startTour(steps);
}
$('tourAgain').onclick = runTour;

async function prepare3D() {
  if (!v.vol || !renderer.ok) return;
  const q = $('q3d');
  await renderer.setVolume(v.vol, quality, (f) => { q.textContent = f < 1 ? t('3d.preparing', { p: Math.round(f * 100) }) : ''; });
  renderer.setWindow(v.wl.center, v.wl.width);
  if (phantom) zOcc = 35;
  else if (!v.vol.labels) zOcc = estimateOcclusal(v.vol, renderer.toothThr);
  renderer.setGlass(Number(glassIn.value) / 100);
  syncIso();
  applyClip();
  autoVol = v.vol;
  autoKey = '';
  refreshAuto();
}

function showError(e: unknown) {
  let title = t('err.generic.title');
  let text = t('err.generic.text');
  if (e instanceof LoadError) {
    title = t(`err.${e.code}.title`);
    text = t(`err.${e.code}.text`, { detail: e.detail, skipped: e.skipped });
  }
  $('errTitle').textContent = title;
  $('errText').textContent = text;
  show('error');
}

// выбор файлов
for (const id of ['pickFolder', 'pickFiles']) {
  $<HTMLInputElement>(id).addEventListener('change', (e) => {
    const input = e.target as HTMLInputElement;
    openFiles(Array.from(input.files ?? []));
    input.value = '';
  });
}
$('openDemo').onclick = () => openDemo();
$('errDemo').onclick = () => openDemo();
// на сайте — выбор из двух настоящих снимков, в офлайн-файле — одна синтетическая модель
if (!__OFFLINE__) {
  $('demoPick').hidden = false;
  $('openDemo').hidden = true;
  $$('#demoPick [data-sample]').forEach((b) => (b.onclick = () => openDemo(b.dataset.sample)));
}
$('errBack').onclick = () => show('start');
$('openAnother').onclick = () => { show('start'); };

// перетаскивание — на всё окно
let dragDepth = 0;
window.addEventListener('dragenter', (e) => { e.preventDefault(); dragDepth++; document.body.classList.add('dragging'); });
window.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; document.body.classList.remove('dragging'); } });
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', async (e) => {
  e.preventDefault();
  dragDepth = 0;
  document.body.classList.remove('dragging');
  if (!e.dataTransfer) return;
  const files = await filesFromDataTransfer(e.dataTransfer);
  openFiles(files);
});

// ---------- Шапка: исследование ----------
function fmtDate(d?: string) {
  if (!d || d.length !== 8) return d ?? '';
  return `${d.slice(6, 8)}.${d.slice(4, 6)}.${d.slice(0, 4)}`;
}
function updateStudy() {
  const vol = v.vol;
  if (!vol) return;
  const m = vol.meta;
  if (m.synthetic) {
    $('studyTitle').textContent = t('demo.title');
    $('studySub').textContent = t('demo.sub');
  } else if (m.sample) {
    $('studyTitle').textContent = t(`sample.${m.sampleId ?? '1'}.title`);
    $('studySub').textContent = t('sample.sub');
  } else {
    $('studyTitle').textContent = v.hideName || !m.patientName ? t('study.patientHidden') : m.patientName;
    $('studySub').textContent = [fmtDate(m.studyDate), [m.manufacturer, m.model].filter(Boolean).join(' ')].filter(Boolean).join('  ·  ');
  }
  const rows: [string, string][] = [];
  if (m.synthetic) rows.push([t('meta.source'), t('demo.source')]);
  else if (m.sample) rows.push([t('meta.source'), 'STS-3D-Tooth, CC BY 4.0']);
  else {
    rows.push([t('meta.patient'), v.hideName ? '••••••' : m.patientName ?? '—']);
    if (m.studyDate) rows.push([t('meta.date'), fmtDate(m.studyDate)]);
    if (m.manufacturer || m.model) rows.push([t('meta.device'), [m.manufacturer, m.model].filter(Boolean).join(' ')]);
    if (m.modality) rows.push([t('meta.modality'), m.modality]);
  }
  rows.push([t('meta.size'), vol.dims.join(' × ')]);
  rows.push([t('meta.voxel'), `${vol.spacing.map((s) => s.toFixed(s < 1 ? 3 : 2)).join(' × ')} ${t('mm')}`]);
  rows.push([t('meta.extent'), `${vol.dims.map((d, i) => (d * vol.spacing[i]).toFixed(0)).join(' × ')} ${t('mm')}`]);
  if (m.fileCount) rows.push([t('meta.files'), String(m.fileCount)]);
  if (m.transferSyntax) rows.push([t('meta.format'), m.transferSyntax]);
  rows.push([t('meta.units'), vol.hu ? 'HU' : t('meta.raw')]);
  $('meta').innerHTML = rows.map(([k, val]) => `<dt>${k}</dt><dd>${escapeHtml(val)}</dd>`).join('');
  $('warnings').innerHTML = (m.sample ? [`<li>${t('sample.credit')}</li>`] : []).concat(m.warnings.map((w) => `<li>${t(`warn.${w}`)}</li>`)).join('');
}
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

$<HTMLInputElement>('optHideName').addEventListener('change', (e) => {
  v.hideName = (e.target as HTMLInputElement).checked;
  updateStudy();
});

// ---------- Раскладка ----------
function setLayout(l: typeof layout) {
  const changed = layout !== l;
  layout = l;
  document.body.dataset.layout = l;
  if (changed || !document.body.dataset.tabInit) {
    document.body.dataset.tabInit = '1';
    openTab(l === '3d' ? 'teeth' : 'study');
  }
  const el = $('views');
  el.className = `views layout-${l}`;
  $$('[data-view]').forEach((f) => f.classList.remove('maximized'));
  $$('#layoutSwitch button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.layout === l)));
  if (l === 'pano') {
    if (!v.arch.length) suggestArch(false);
    v.setTool('arch');
  } else if (v.tool === 'arch') v.setTool('pointer');
  requestAnimationFrame(() => { views.forEach((x) => x.request()); renderer.invalidate(); pano.rebuild(); updateLabels(); });
}
$$('#layoutSwitch button').forEach((b) => (b.onclick = () => setLayout(b.dataset.layout as typeof layout)));

function suggestArch(explicit: boolean) {
  const vol = v.vol;
  if (!vol) return;
  if (phantom) {
    // у демо-модели дуга известна: берём ту, что ближе к текущему срезу
    v.arch = (v.cursor[2] > 38 ? phantom.arch.upper : phantom.arch.lower).map((p) => [p[0], p[1]] as [number, number]);
  } else {
    const a = anchors(vol);
    const pts = autoArch(vol, v.sliceIndex('axial'), (a.cortical + a.dentin) / 2);
    if (pts.length < 3) {
      if (explicit) toast(t('pano.autoFail'));
      return;
    }
    v.arch = pts;
  }
  v.emit('arch');
}
$('autoArch').onclick = () => suggestArch(true);
$('autoArch2').onclick = () => suggestArch(true);
$('clearArch').onclick = () => { v.arch = []; v.emit('arch'); };
$<HTMLInputElement>('panoThick').addEventListener('input', (e) => {
  v.archThickness = Number((e.target as HTMLInputElement).value);
  $('panoThickOut').textContent = String(v.archThickness);
  v.emit('arch');
});

// ---------- Инструменты ----------
function setTool(tool: Tool) {
  v.setTool(tool);
}
v.on('tool', () => {
  $$('#toolbar [data-tool]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tool === v.tool)));
  document.body.dataset.tool = v.tool;
  views.forEach((x) => x.cancelDraft());
});
$$('#toolbar [data-tool]').forEach((b) => (b.onclick = () => {
  const tool = b.dataset.tool as Tool;
  if (tool === 'arch' && layout !== 'pano') setLayout('pano');
  setTool(tool);
}));
$('actReset').onclick = () => { views.forEach((x) => x.resetView()); renderer.resetView(); };
$('actInvert').onclick = () => {
  v.invert = !v.invert;
  $('actInvert').setAttribute('aria-pressed', String(v.invert));
  v.emit('display');
  views.forEach((x) => x.request());
};
$('actShot').onclick = screenshot;
$('actClear').onclick = () => { v.clearMeasurements(); toast(t('measure.cleared')); };
$('actHelp').onclick = () => $<HTMLDialogElement>('helpDialog').showModal();

function download(dataUrl: string, name: string) {
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
}
function screenshot() {
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  if (layout === '3d' && renderer.ok) return download(renderer.snapshot(), `tish-3d-${stamp}.png`);
  download(viewOf(activePlane).snapshot(), `tish-${activePlane}-${stamp}.png`);
  toast(t('shot.saved'));
}

// ---------- Контраст ----------
const wlC = $<HTMLInputElement>('wlCenter'), wlW = $<HTMLInputElement>('wlWidth');
function syncWLInputs() {
  const vol = v.vol;
  if (!vol) return;
  wlC.min = String(vol.min); wlC.max = String(vol.max);
  wlW.min = '1'; wlW.max = String(Math.max(2, vol.max - vol.min));
  wlC.value = String(Math.round(v.wl.center));
  wlW.value = String(Math.round(v.wl.width));
  $('wlCenterOut').textContent = String(Math.round(v.wl.center));
  $('wlWidthOut').textContent = String(Math.round(v.wl.width));
  $('wlInfo').textContent = `${t('wl.short')} ${Math.round(v.wl.center)} / ${Math.round(v.wl.width)}`;
}
v.on('wl', syncWLInputs);
wlC.addEventListener('input', () => v.setWL({ center: Number(wlC.value), width: v.wl.width }));
wlW.addEventListener('input', () => v.setWL({ center: v.wl.center, width: Number(wlW.value) }));
function applyPreset(p: WLPreset) {
  if (!v.vol) return;
  v.setWL(wlPreset(v.vol, p));
  $$('#wlPresets button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.wl === p)));
}
$$('#wlPresets button').forEach((b) => (b.onclick = () => applyPreset(b.dataset.wl as WLPreset)));
$<HTMLInputElement>('optSmooth').addEventListener('change', (e) => {
  v.smooth = (e.target as HTMLInputElement).checked;
  views.forEach((x) => x.request());
});

// ---------- Зонд ----------
v.on('probe', () => {
  const p = v.probe;
  if (!p) { $('probe').textContent = ''; return; }
  const val = p.value === null ? '—' : `${p.value}${v.vol?.hu ? ' HU' : ''}`;
  $('probe').textContent = `x ${p.mm[0].toFixed(1)}  y ${p.mm[1].toFixed(1)}  z ${p.mm[2].toFixed(1)} ${t('mm')}   ${t('probe.value')} ${val}`;
});

// ---------- Измерения ----------
function renderMeasures() {
  const ul = $('measures');
  ul.innerHTML = '';
  $('measureEmpty').hidden = v.measurements.length > 0;
  v.measurements.forEach((m, i) => {
    const li = document.createElement('li');
    let val = '';
    if (m.type === 'ruler') val = `${Math.hypot(m.pts[1][0] - m.pts[0][0], m.pts[1][1] - m.pts[0][1]).toFixed(1)} ${t('mm')}`;
    else {
      const a = Math.atan2(m.pts[0][1] - m.pts[1][1], m.pts[0][0] - m.pts[1][0]);
      const b = Math.atan2(m.pts[2][1] - m.pts[1][1], m.pts[2][0] - m.pts[1][0]);
      let d = Math.abs(((a - b) * 180) / Math.PI);
      if (d > 180) d = 360 - d;
      val = `${d.toFixed(1)}°`;
    }
    li.innerHTML = `<button type="button" class="m-go"><span class="m-n">${i + 1}</span><span>${t(m.type === 'ruler' ? 'tool.ruler' : 'tool.angle')}</span><small>${t(`plane.${m.plane}`)}, ${t('slice')} ${m.slice + 1}</small><b>${val}</b></button><button type="button" class="m-del" aria-label="${t('teeth.delete')}">×</button>`;
    li.querySelector<HTMLButtonElement>('.m-go')!.onclick = () => {
      // перейти к срезу измерения
      const vol = v.vol!;
      const ax = m.plane === 'axial' ? 2 : m.plane === 'coronal' ? 1 : 0;
      const c = [...v.cursor] as [number, number, number];
      c[ax] = (m.slice + 0.5) * vol.spacing[ax];
      v.setCursor(c);
    };
    li.querySelector<HTMLButtonElement>('.m-del')!.onclick = () => v.removeMeasurement(m.id);
    ul.appendChild(li);
  });
}
v.on('measure', renderMeasures);

// ---------- 3D: вид и «Дополнительно» ----------
function press(group: string, attr: string, val: string) {
  $$(`#${group} button`).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset[attr] === val)));
}
$$('#mode3d button').forEach((b) => (b.onclick = () => {
  const m = b.dataset.mode as Mode3D;
  renderer.setMode(m);
  press('mode3d', 'mode', m);
  $('isoRow').hidden = m !== 'iso' && !(m === 'teeth' && !renderer.labeled);
  $('tf3d').hidden = m !== 'dvr';
  syncIso();
  updateLabels();
}));
$$('#tf3d button').forEach((b) => (b.onclick = () => {
  renderer.setPreset(b.dataset.tf as TFPreset);
  press('tf3d', 'tf', b.dataset.tf!);
}));
const isoIn = $<HTMLInputElement>('isoVal');
function syncIso() {
  const vol = v.vol;
  if (!vol) return;
  const { lo, hi } = renderer.range;
  const teeth = renderer.mode === 'teeth';
  $('isoRow').hidden = renderer.mode !== 'iso' && !(teeth && !renderer.labeled);
  const key = teeth ? '3d.toothThreshold' : '3d.threshold';
  $('isoLabel').dataset.i18n = key;
  $('isoLabel').textContent = t(key);
  const val = teeth ? renderer.toothThr : renderer.iso;
  isoIn.min = String(lo); isoIn.max = String(hi);
  isoIn.value = String(Math.round(val));
  $('isoOut').textContent = String(Math.round(val));
}
isoIn.addEventListener('input', () => {
  const val = Number(isoIn.value);
  if (renderer.mode === 'teeth') renderer.setToothThreshold(val); else renderer.setIso(val);
  $('isoOut').textContent = isoIn.value;
});
$<HTMLInputElement>('optSee').addEventListener('change', (e) => setSee((e.target as HTMLInputElement).checked));
const glassIn = $<HTMLInputElement>('glassVal');
glassIn.addEventListener('input', () => { renderer.setGlass(Number(glassIn.value) / 100); syncCompare(); });
$$('#jaw3d button').forEach((b) => (b.onclick = () => setJaw(b.dataset.jaw as typeof jaw)));
$$('#views3d button').forEach((b) => (b.onclick = () => { renderer.view(b.dataset.v as 'front'); }));
const clipInputs = $$<HTMLInputElement>('[data-clip]');
function applyClip() {
  const g = (k: string) => Number(clipInputs.find((i) => i.dataset.clip === k)!.value) / 100;
  renderer.setClip({
    min: [g('x0'), g('y0'), g('z0')],
    max: [Math.max(g('x0') + 0.01, g('x1')), Math.max(g('y0') + 0.01, g('y1')), Math.max(g('z0') + 0.01, g('z1'))],
  });
  updateLabels();
}
clipInputs.forEach((i) => i.addEventListener('input', applyClip));
$('clipReset').onclick = () => {
  clipInputs.forEach((i) => (i.value = i.dataset.clip!.endsWith('0') ? '0' : '100'));
  applyClip();
};
$$('#quality3d button').forEach((b) => (b.onclick = async () => {
  quality = b.dataset.q as Quality;
  press('quality3d', 'q', quality);
  await prepare3D();
}));
press('quality3d', 'q', quality);
function setRotate(on: boolean) {
  renderer.autoRotate = on;
  $('rotateBtn').setAttribute('aria-pressed', String(on));
}
$('rotateBtn').onclick = () => setRotate(!renderer.autoRotate);
$('reset3d').onclick = () => {
  setRotate(false);
  if (renderer.isolate) setIsolate(false);
  renderer.resetView();
};

// ---------- Зубы ----------
let zOcc = 35;
let teethInfo = new Map<number, ToothInfo>(); // из разметки (демо-снимок)
let selFdi = 0; // выбранный номер FDI (0 — номер неизвестен)
let selActive = false; // есть ли выбранный зуб
let selRegion: ToothRegion | null = null; // область зуба на снимке без разметки
let selPoint: V3 | null = null;
let assignFdi = 0; // ждём клика по 3D, чтобы отметить этот зуб на снимке
let jaw: 'both' | 'upper' | 'lower' = 'both';
let showLabels = true;
// Полуавтоматические номера на снимке без разметки: по двум отмеченным зубам челюсти
let autoTeeth = new Map<number, V3>();
let autoKey = '';
let autoOff = false; // человек убрал авто-номера
let autoFailed = { upper: false, lower: false };
let renumber = false; // ждём правильный номер на схеме для выбранного зуба
/** Отметка без статуса и текста — просто «этот зуб такой-то»: в списке и отчёте не нужна */
const isPin = (n: ToothNote) => n.status === 'note' && !n.text.trim();
const isAuto = (fdi: number) => autoTeeth.has(fdi) && !v.notes.get(fdi)?.pos;
let autoVol: Volume | null = null; // объём, для которого 3D готово и известна плоскость смыкания
const autoAllowed = () => !!v.vol && v.vol === autoVol && renderer.ok && !renderer.labeled && !phantom && !v.vol.meta.synthetic;

/** Для размеченного снимка: центр и коронка каждого зуба, плоскость смыкания */
function computeTeethInfo(vol: Volume) {
  const r = teethFromLabels(vol);
  teethInfo = r.teeth;
  if (r.zOcc !== null) zOcc = r.zOcc;
}

function fdiName(fdi: number) {
  return `${t(`fdi.${Math.floor(fdi / 10)}`)}, ${t(`fdiN.${fdi % 10}`)}`;
}
function toothPos(fdi: number): V3 | undefined {
  return (teethInfo.get(fdi)?.crown ?? v.notes.get(fdi)?.pos ?? autoTeeth.get(fdi) ?? phantom?.teeth.find((x) => x.fdi === fdi)?.pos) as V3 | undefined;
}
/** Номер зуба по точке: у демо-модели и у отмеченных зубов */
function guessFdi(p: V3): number {
  // на настоящем снимке сравниваем ось зуба под курсором, а не точку на поверхности:
  // точка на губной стороне коронки бывает ближе к соседу, чем к своему центру
  const vol = v.vol;
  if (vol && !phantom && !renderer.labeled) {
    const r = analyzeTooth(vol, p, renderer.toothThr, zOcc);
    const m = (r.t0 + r.t1) / 2;
    const axisAt = (z: number): V3 => {
      const tt = Math.abs(r.axis[2]) > 0.2 ? (z - r.c[2]) / r.axis[2] : m;
      return [r.c[0] + r.axis[0] * tt, r.c[1] + r.axis[1] * tt, z];
    };
    const own: { fdi: number; pos: V3 }[] = [];
    v.notes.forEach((n) => { if (n.pos) own.push({ fdi: n.fdi, pos: n.pos as V3 }); });
    autoTeeth.forEach((pos, fdi) => { if (!v.notes.get(fdi)?.pos) own.push({ fdi, pos }); });
    let best = 0, bd = 4.5;
    for (const c of own) {
      if (isUpperFdi(c.fdi) !== r.upper) continue;
      const q = axisAt(c.pos[2]);
      const d = Math.hypot(q[0] - c.pos[0], q[1] - c.pos[1]);
      if (d < bd) { bd = d; best = c.fdi; }
    }
    return best;
  }
  const cand: { fdi: number; pos: V3 }[] = [];
  if (phantom) cand.push(...phantom.teeth.map((x) => ({ fdi: x.fdi, pos: x.pos as V3 })));
  v.notes.forEach((n) => { if (n.pos) cand.push({ fdi: n.fdi, pos: n.pos as V3 }); });
  autoTeeth.forEach((pos, fdi) => { if (!v.notes.get(fdi)?.pos) cand.push({ fdi, pos }); });
  let best = 0, bd = 7.5;
  for (const c of cand) {
    const d = Math.hypot(c.pos[0] - p[0], c.pos[1] - p[1], c.pos[2] - p[2]);
    if (d < bd) { bd = d; best = c.fdi; }
  }
  return best;
}

function setJaw(j: typeof jaw) {
  jaw = j;
  press('jaw3d', 'jaw', j);
  renderer.setJaw(j === 'both' ? 0 : j === 'upper' ? 1 : 2, zOcc);
  // жевательную поверхность видно сверху (нижние) или снизу (верхние)
  if (j === 'upper') renderer.view('bottom');
  else if (j === 'lower') renderer.view('top');
  else renderer.view('front');
  // выбранный зуб из другой челюсти снимаем
  if (selActive && selFdi && j !== 'both' && (selFdi < 30) !== (j === 'upper')) clearSelection();
  renderChart();
  updateLabels();
  syncCompare();
}
function setSee(on: boolean) {
  renderer.setSee(on);
  $<HTMLInputElement>('optSee').checked = on;
  syncCompare();
}

function pick3d(x: number, y: number) {
  if (!v.vol || !renderer.ok) return;
  const hit = renderer.pick(x, y);
  if (!hit) {
    if (selActive) clearSelection(); else toast(t('3d.missed'));
    return;
  }
  if (hit.id) return selectTooth(hit.id, { point: hit.p, from3d: true });
  if (assignFdi) {
    // пользователь выбрал номер на схеме и теперь показал зуб на модели
    const fdi = assignFdi;
    assignFdi = 0;
    // сначала находим ось зуба: отметку ставим на неё, а не на точку поверхности
    selectTooth(fdi, { point: hit.p, from3d: true });
    const prev = v.notes.get(fdi);
    toast(t('t3.assigned', { n: fdi }));
    v.saveNote({ fdi, status: prev?.status ?? 'note', text: prev?.text ?? '', ...prev, pos: selPoint ?? hit.p, updated: Date.now() }, fdi);
    renderCard();
    return;
  }
  selectTooth(guessFdi(hit.p), { point: hit.p, from3d: true });
}

function selectTooth(fdi: number, opts: { point?: V3; from3d?: boolean } = {}) {
  const vol = v.vol;
  selActive = true;
  selFdi = fdi;
  assignFdi = 0;
  renumber = false;
  selRegion = null;
  selPoint = null;
  if (vol && renderer.labeled && fdi && teethInfo.has(fdi)) {
    renderer.setSelection(null);
    renderer.setSelId(fdi);
    selPoint = teethInfo.get(fdi)!.crown;
  } else {
    renderer.setSelId(0);
    const p = opts.point ?? (fdi ? toothPos(fdi) : undefined);
    if (vol && p && !renderer.labeled) {
      selRegion = analyzeTooth(vol, p, renderer.toothThr, zOcc);
      renderer.setSelection(selRegion);
      const r = selRegion;
      const d = [p[0] - r.c[0], p[1] - r.c[1], p[2] - r.c[2]];
      const tt = Math.max(r.t0, Math.min(r.t1, d[0] * r.axis[0] + d[1] * r.axis[1] + d[2] * r.axis[2]));
      selPoint = [r.c[0] + r.axis[0] * tt, r.c[1] + r.axis[1] * tt, r.c[2] + r.axis[2] * tt];
    } else {
      renderer.setSelection(null);
      if (fdi && !renderer.labeled) assignFdi = fdi; // номер есть, места на снимке нет — ждём клика
    }
  }
  if (selPoint) v.setCursor([...selPoint]);
  if (renderer.isolate) {
    if (selPoint) focusTooth(); else setIsolate(false);
  }
  renderCard();
  renderChart();
  updateLabels();
  syncCompare();
  requestAnimationFrame(() => $('toothEditor').scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }));
}

function renderCard() {
  const ed = $('toothEditor');
  ed.hidden = !selActive;
  if (!selActive) return;
  const note = selFdi ? v.notes.get(selFdi) : undefined;
  $('toothTitle').textContent = selFdi ? `${t('teeth.tooth')} ${selFdi}` : t('3d.picked');
  let sub = '';
  if (!selFdi) sub = t('t3.unknown');
  else if (renumber) sub = t('t3.renumberHint');
  else if (assignFdi) sub = `${fdiName(selFdi)}. ${t('t3.assign')}`;
  else if (renderer.labeled && !teethInfo.has(selFdi)) sub = `${fdiName(selFdi)}: ${t('t3.notOnScan')}.`;
  else if (isAuto(selFdi)) sub = t('t3.auto', { name: fdiName(selFdi) });
  else sub = t('t3.onScan', { name: fdiName(selFdi) });
  $('toothSub').textContent = sub;
  const canShow = !!selPoint;
  $<HTMLButtonElement>('tcIsolate').disabled = !canShow;
  $<HTMLButtonElement>('tcSlices').disabled = !canShow;
  $('tcRenumber').hidden = !(selFdi && canShow && !renderer.labeled && !phantom);
  $('tcRenumber').setAttribute('aria-pressed', String(renumber));
  const iso = renderer.isolate && canShow;
  $('tcIsolate').setAttribute('aria-pressed', String(iso));
  $('tcIsolate').dataset.i18n = iso ? '3d.showAll' : '3d.isolate';
  $('tcIsolate').textContent = t(iso ? '3d.showAll' : '3d.isolate');
  // заметка — только для зуба с номером
  const notesOn = !!selFdi;
  $$('#toothStatus, #toothText, #toothEditor .row-actions, #toothEditor h4').forEach((x) => (x.hidden = !notesOn));
  $<HTMLTextAreaElement>('toothText').value = note?.text ?? '';
  $$('#toothStatus button').forEach((b) => b.setAttribute('aria-pressed', String(note?.status === b.dataset.st)));
}

function focusTooth() {
  const vol = v.vol;
  if (!vol || !selPoint) return;
  const maxMm = Math.max(vol.dims[0] * vol.spacing[0], vol.dims[1] * vol.spacing[1], vol.dims[2] * vol.spacing[2]);
  let target: V3 = selPoint, len = 24;
  const info = selFdi ? teethInfo.get(selFdi) : undefined;
  if (info) target = info.center;
  else if (selRegion) {
    const r = selRegion, m = (r.t0 + r.t1) / 2;
    target = [r.c[0] + r.axis[0] * m, r.c[1] + r.axis[1] * m, r.c[2] + r.axis[2] * m];
    len = r.t1 - r.t0;
  }
  renderer.focus(target, Math.max(0.35, (len * 2.6) / maxMm));
}
function setIsolate(on: boolean) {
  if (on && !selPoint) return;
  renderer.setIsolate(on);
  setRotate(false);
  if (on) focusTooth(); else renderer.focus(null, 2.3);
  renderCard();
  updateLabels();
  syncCompare();
}
function clearSelection() {
  const wasIso = renderer.isolate;
  selActive = false;
  selFdi = 0;
  selRegion = null;
  selPoint = null;
  assignFdi = 0;
  renumber = false;
  renderer.setSelection(null);
  renderer.setSelId(0);
  renderer.setIsolate(false);
  if (wasIso) renderer.focus(null, 2.3);
  renderCard();
  renderChart();
  updateLabels();
  syncCompare();
}
$('tcClose').onclick = clearSelection;
$('tcRenumber').onclick = () => { renumber = !renumber; renderCard(); };
$('tcIsolate').onclick = () => setIsolate(!renderer.isolate);
$('tcSlices').onclick = () => {
  if (selPoint) v.setCursor([...selPoint]);
  setLayout('grid');
};
$('labelsBtn').onclick = () => {
  showLabels = !showLabels;
  $('labelsBtn').setAttribute('aria-pressed', String(showLabels));
  updateLabels();
};

// Заметки к выбранному зубу
function saveTooth(patch: Partial<ToothNote>) {
  if (!selFdi) return;
  const prev = v.notes.get(selFdi);
  const n: ToothNote = { fdi: selFdi, status: 'note', text: '', ...prev, ...patch, updated: Date.now() };
  v.saveNote(n, selFdi);
}
$$('#toothStatus button').forEach((b) => (b.onclick = () => {
  saveTooth({ status: b.dataset.st as ToothStatus });
  $$('#toothStatus button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
}));
$<HTMLTextAreaElement>('toothText').addEventListener('input', (e) => saveTooth({ text: (e.target as HTMLTextAreaElement).value }));
$('toothBind').onclick = () => { saveTooth({ pos: [...v.cursor] }); toast(t('teeth.bound')); };
$('toothDelete').onclick = () => {
  if (!selFdi) return;
  v.saveNote(null, selFdi);
  renderCard();
};

// Номера зубов поверх 3D
const labelsEl = $('toothLabels');
let labelKey = '';
function labelEntries(): { fdi: number; pos: V3 }[] {
  const m = new Map<number, V3>();
  phantom?.teeth.forEach((x) => m.set(x.fdi, x.pos as V3));
  autoTeeth.forEach((pos, fdi) => m.set(fdi, pos));
  v.notes.forEach((n) => { if (n.pos) m.set(n.fdi, n.pos as V3); });
  teethInfo.forEach((x) => m.set(x.fdi, x.crown));
  return [...m].map(([fdi, pos]) => ({ fdi, pos }));
}
function updateLabels() {
  const on = showLabels && !!v.vol && renderer.ok && layout === '3d' && canvas3d.clientWidth >= 420;
  labelsEl.classList.toggle('off', !on);
  if (!on) return;
  const list = labelEntries();
  const key = list.map((x) => `${x.fdi}:${v.notes.get(x.fdi)?.status ?? ''}`).join(',');
  if (key !== labelKey) {
    labelKey = key;
    labelsEl.innerHTML = list.map((x) => `<button type="button" data-fdi="${x.fdi}" data-st="${v.notes.get(x.fdi)?.status ?? ''}">${x.fdi}</button>`).join('');
    $$('button', labelsEl).forEach((b) => (b.onclick = (e) => { e.stopPropagation(); selectTooth(Number(b.dataset.fdi)); }));
  }
  const vol = v.vol!;
  const phys = [vol.dims[0] * vol.spacing[0], vol.dims[1] * vol.spacing[1], vol.dims[2] * vol.spacing[2]];
  const c = renderer.clip;
  const btns = $$('button', labelsEl);
  list.forEach((x, i) => {
    const b = btns[i];
    if (!b) return;
    const inClip = [0, 1, 2].every((a) => x.pos[a] >= c.min[a] * phys[a] - 1 && x.pos[a] <= c.max[a] * phys[a] + 1);
    const jawOk = jaw === 'both' || (jaw === 'upper') === (x.fdi < 30);
    const isoOk = !renderer.isolate || x.fdi === selFdi;
    const pr = inClip && jawOk && isoOk ? renderer.project(x.pos, renderer.labeled ? x.fdi : 0) : null;
    b.classList.toggle('hidden-behind', !pr || !pr.visible);
    b.setAttribute('aria-current', String(selActive && x.fdi === selFdi));
    b.title = `${t('teeth.tooth')} ${x.fdi}: ${fdiName(x.fdi)}`;
    if (pr) { b.style.left = `${pr.x}px`; b.style.top = `${pr.y}px`; }
  });
}
renderer.onFrame = () => { updateLabels(); syncCam(); };
v.on('notes', () => { labelKey = ''; refreshAuto(true); renderChart(); updateLabels(); });

// ---------- Вкладки ----------
function openTab(name: string) {
  $$('.tabs [role="tab"]').forEach((x) => x.setAttribute('aria-selected', String(x.dataset.tab === name)));
  $$('.tab-panel').forEach((p) => (p.hidden = p.dataset.panel !== name));
}
$$('.tabs [role="tab"]').forEach((b) => (b.onclick = () => openTab(b.dataset.tab!)));

// ---------- Схема зубов ----------
const UPPER = [18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28];
const LOWER = [48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38];

function toothShape(fdi: number, upper: boolean) {
  const n = fdi % 10;
  const w = n >= 6 ? 26 : n >= 4 ? 20 : n === 3 ? 18 : 16;
  const crown = upper
    ? `M${-w / 2} 22 Q${-w / 2} 34 0 35 Q${w / 2} 34 ${w / 2} 22 Z`
    : `M${-w / 2} 18 Q${-w / 2} 6 0 5 Q${w / 2} 6 ${w / 2} 18 Z`;
  const roots = n >= 6 ? 2 : 1;
  let r = '';
  for (let i = 0; i < roots; i++) {
    const x = roots === 1 ? 0 : (i ? 1 : -1) * w * 0.22;
    r += upper ? `M${x - 4} 22 L${x} 3 L${x + 4} 22` : `M${x - 4} 18 L${x} 38 L${x + 4} 18`;
  }
  return { crown, roots: r, w };
}

function renderChart() {
  const el = $('toothChart');
  const row = (list: number[], upper: boolean) =>
    `<div class="tooth-row ${upper ? 'up' : 'down'}${jaw !== 'both' && (jaw === 'upper') !== upper ? ' dim' : ''}">${list
      .map((fdi, i) => {
        const s = toothShape(fdi, upper);
        const nt = v.notes.get(fdi);
        const note = nt && !isPin(nt) ? nt : undefined;
        const absent = renderer.labeled && !teethInfo.has(fdi);
        const known = !!toothPos(fdi);
        return `<button type="button" class="tooth${i === 8 ? ' mid' : ''}${absent ? ' absent' : ''}" data-fdi="${fdi}" data-status="${note?.status ?? ''}" aria-pressed="${selActive && selFdi === fdi}" ${known ? 'data-known' : ''} title="${t('teeth.tooth')} ${fdi}: ${fdiName(fdi)}${absent ? ` (${t('t3.notOnScan')})` : ''}">
          <svg viewBox="-15 0 30 40" aria-hidden="true"><path class="root" d="${s.roots}"/><path class="crown" d="${s.crown}"/></svg>
          <span>${fdi}</span></button>`;
      })
      .join('')}</div>`;
  el.innerHTML = `<div class="chart-jaw">${t('teeth.upperJaw')}</div>${row(UPPER, true)}<div class="chart-axis"><span>${t('teeth.right')}</span><span>${t('teeth.left')}</span></div>${row(LOWER, false)}<div class="chart-jaw">${t('teeth.lowerJaw')}</div>`;
  $$('.tooth', el).forEach((b) => (b.onclick = () => {
    const fdi = Number(b.dataset.fdi);
    // «Другой номер»: выбранный зуб получает номер, который нажали на схеме
    if (renumber && selActive && selPoint) {
      const old = selFdi ? v.notes.get(selFdi) : undefined;
      const prev = v.notes.get(fdi);
      const p = selPoint;
      // старая отметка стояла на этом же зубе — переносим её на новый номер
      const same = old?.pos && Math.hypot(old.pos[0] - p[0], old.pos[1] - p[1], old.pos[2] - p[2]) < 4;
      if (same && old && selFdi !== fdi) v.saveNote(null, selFdi);
      toast(t('t3.assigned', { n: fdi }));
      v.saveNote({ fdi, status: 'note', text: '', ...(same ? old : {}), ...prev, pos: p, updated: Date.now() }, fdi);
      return selectTooth(fdi, { point: p });
    }
    // выбрали зуб на модели без номера — номер закрепляется за ним
    if (selActive && !selFdi && selPoint && !renderer.labeled) {
      const prev = v.notes.get(fdi);
      toast(t('t3.assigned', { n: fdi }));
      v.saveNote({ fdi, status: prev?.status ?? 'note', text: prev?.text ?? '', ...prev, pos: selPoint, updated: Date.now() }, fdi);
      return selectTooth(fdi, { point: selPoint });
    }
    if (selActive && selFdi === fdi) return clearSelection();
    selectTooth(fdi);
  }));
  renderAbsent();
  renderMarks();
}

/** Строка под схемой: каких зубов нет на снимке (только когда это точно известно — по разметке) */
function renderAbsent() {
  const el = $('chartAbsent');
  const list = renderer.labeled && v.vol ? [...UPPER, ...LOWER].filter((f) => !teethInfo.has(f)).sort((a, b) => a - b) : [];
  el.hidden = !list.length;
  if (!list.length) return;
  const wisdom = list.filter((f) => f % 10 === 8);
  el.textContent = t('teeth.absent', { list: list.join(', ') }) + (wisdom.length ? ' ' + t(wisdom.length > 1 ? 'teeth.absentWisdom' : 'teeth.absentWisdom1', { list: wisdom.join(', ') }) : '');
}
v.on('volume', () => { autoTeeth = new Map(); autoKey = ''; autoOff = false; autoVol = null; clearSelection(); renderChart(); renderAuto(); });

/** Пересчитать авто-номера, если изменились отмеченные зубы */
function refreshAuto(announce = false) {
  const vol = v.vol;
  if (!vol || !autoAllowed() || autoOff) {
    if (autoTeeth.size) { autoTeeth = new Map(); labelKey = ''; }
    autoKey = '';
    renderAuto();
    return;
  }
  const anchorsList = [...v.notes.values()].filter((n) => n.pos).map((n) => ({ fdi: n.fdi, pos: n.pos as V3 }));
  const key = `${zOcc.toFixed(2)}|` + anchorsList.map((a) => `${a.fdi}:${a.pos.map((x) => x.toFixed(1)).join(',')}`).sort().join(';');
  if (key === autoKey) return;
  autoKey = key;
  const before = autoTeeth.size;
  const thr = autoThreshold(vol);
  const next = new Map<number, V3>();
  for (const upper of [true, false]) {
    const own = anchorsList.filter((a) => isUpperFdi(a.fdi) === upper);
    const r = autoNumber(vol, thr, zOcc, upper, anchorsList);
    r.teeth.forEach((p, fdi) => next.set(fdi, p));
    autoFailed[upper ? 'upper' : 'lower'] = own.length >= 2 && !r.teeth.size;
  }
  autoTeeth = next;
  labelKey = '';
  renderChart();
  updateLabels();
  if (selActive) renderCard();
  renderAuto();
  const added = [...next.keys()].filter((f) => !v.notes.get(f)?.pos).length;
  if (announce && next.size > before && added) toast(t('auto.toast', { n: added }));
}

/** Подсказка над схемой: как получить номера и что уже сделано */
function renderAuto() {
  const box = $('autoNum');
  box.hidden = !autoAllowed();
  if (box.hidden) return;
  const pinned = (upper: boolean) => [...v.notes.values()].filter((n) => n.pos && isUpperFdi(n.fdi) === upper).length;
  const autoCount = (upper: boolean) => [...autoTeeth.keys()].filter((f) => isUpperFdi(f) === upper && !v.notes.get(f)?.pos).length;
  const toggle = $('autoToggle');
  const prog = $('autoProgress');
  if (autoOff) {
    $('autoText').textContent = t('auto.offText');
    prog.innerHTML = '';
    toggle.hidden = false;
    toggle.textContent = t('auto.on');
    return;
  }
  const items: string[] = [];
  for (const upper of [true, false]) {
    const n = autoCount(upper), p = pinned(upper), key = upper ? 'upper' : 'lower';
    const text = autoFailed[key] ? t('auto.fail') : n ? t('auto.count', { n }) : t('auto.need', { n: Math.min(p, 2) });
    items.push(`<li class="${n ? 'done' : autoFailed[key] ? 'fail' : ''}"><b>${t(`auto.${key}`)}</b> ${text}</li>`);
  }
  prog.innerHTML = items.join('');
  const any = autoTeeth.size > 0;
  $('autoText').textContent = any ? t('auto.done') : t('auto.how');
  toggle.hidden = !any;
  toggle.textContent = t('auto.off');
}
$('autoToggle').onclick = () => {
  autoOff = !autoOff;
  autoKey = '';
  refreshAuto();
  labelKey = '';
  renderChart();
  updateLabels();
  if (selActive) renderCard();
};
onLang(renderAuto);

// Легенда схемы и список отметок пациента
const ST_ORDER: ToothStatus[] = ['pain', 'question', 'planned', 'treated', 'missing', 'note'];
function renderMarks() {
  const marks = [...v.notes.values()].filter((n) => !isPin(n));
  const used = new Set(marks.map((n) => n.status));
  const lg = $('chartLegend');
  lg.setAttribute('aria-label', t('marks.legend'));
  lg.innerHTML = ST_ORDER.map((s) => `<li class="${used.has(s) ? 'used' : ''}"><i class="sw" data-status="${s}"></i>${t(`ts.${s}`)}</li>`).join('');
  const list = marks.sort((a, b) => ST_ORDER.indexOf(a.status) - ST_ORDER.indexOf(b.status) || a.fdi - b.fdi);
  $('myMarks').hidden = !list.length;
  $('marksList').innerHTML = list
    .map((n) => `<li><button type="button" data-fdi="${n.fdi}" aria-pressed="${selActive && selFdi === n.fdi}"><b>${n.fdi}</b><span class="st st-${n.status}">${t(`ts.${n.status}`)}</span><small>${escapeHtml(n.text || fdiName(n.fdi))}</small></button></li>`)
    .join('');
  $$('#marksList button').forEach((b) => (b.onclick = () => selectTooth(Number(b.dataset.fdi))));
}
$('marksReport').onclick = () => openReport();

function seedDemoNotes() {
  if (v.notes.size) return;
  const seed: [number, ToothStatus, string][] = [
    [36, 'treated', t('demo.note36')],
    [46, 'question', t('demo.note46')],
    [47, 'treated', t('demo.note47')],
    [26, 'treated', t('demo.note26')],
  ];
  for (const [fdi, status, text] of seed) {
    v.saveNote({ fdi, status, text, pos: phantom?.teeth.find((x) => x.fdi === fdi)?.pos, updated: Date.now() }, fdi);
  }
}

// ---------- Отчёт ----------
$('reportBtn').onclick = openReport;
function openReport() {
  if (!v.vol) return;
  const shots = {
    axial: viewOf('axial').snapshot(),
    coronal: viewOf('coronal').snapshot(),
    sagittal: viewOf('sagittal').snapshot(),
    d3: renderer.ok ? renderer.snapshot() : null,
    pano: pano.snapshot(),
  };
  const render = () => {
    $('report').innerHTML = buildReport(v, shots, $<HTMLInputElement>('repName').checked, clinic);
  };
  $<HTMLInputElement>('repName').onchange = render;
  render();
  $('reportOverlay').hidden = false;
  document.body.classList.add('report-open');
}
$('repClose').onclick = () => { $('reportOverlay').hidden = true; document.body.classList.remove('report-open'); };
$('repPrint').onclick = () => window.print();

// ---------- Клавиатура ----------
window.addEventListener('keydown', (e) => {
  const tag = (e.target as HTMLElement).tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA') return;
  if (!v.vol) return;
  const k = e.key.toLowerCase();
  const map: Record<string, Tool> = { v: 'pointer', w: 'wl', h: 'pan', l: 'ruler', a: 'angle', d: 'arch' };
  if (map[k] && !e.ctrlKey && !e.metaKey) {
    if (map[k] === 'arch' && layout !== 'pano') setLayout('pano');
    setTool(map[k]);
    return;
  }
  if (['1', '2', '3', '4', '5'].includes(k)) return applyPreset((['bone', 'teeth', 'soft', 'auto', 'full'] as WLPreset[])[Number(k) - 1]);
  if (k === 'arrowup' || k === 'arrowdown') {
    e.preventDefault();
    const d = (k === 'arrowup' ? 1 : -1) * (e.shiftKey ? 5 : 1);
    v.stepSlice(activePlane, activePlane === 'axial' ? d : -d);
    return;
  }
  if (k === 'r') return $('actReset').click();
  if (k === 'i') return $('actInvert').click();
  if (k === 's' && !e.ctrlKey) return screenshot();
  if (k === 'delete' || k === 'backspace') return $('actClear').click();
  if (k === 'escape' && selActive) { clearSelection(); return; }
  if (k === 'escape') { views.forEach((x) => x.cancelDraft()); if (v.tool !== 'pointer' && layout !== 'pano') setTool('pointer'); return; }
  if (k === '?' || (k === '/' && e.shiftKey)) return $<HTMLDialogElement>('helpDialog').showModal();
  if (k === 'g') setRotate(!renderer.autoRotate);
});

// ---------- Язык ----------
onLang(() => {
  updateStudy();
  renderChart();
  renderMeasures();
  syncWLInputs();
  renderCard();
  labelKey = '';
  updateLabels();
  views.forEach((x) => x.request());
  pano.request();
});

// ---------- Клиника (офлайн-файл с флешки клиники) ----------
const clinic = readClinic();
function renderClinic() {
  // подсказка «откройте папку рядом» — для файла с флешки
  $('usbHint').hidden = !(__OFFLINE__ && (clinic || location.protocol === 'file:'));
  if (!clinic) return;
  $('clinicBadge').hidden = false;
  $('clinicName').textContent = clinic.name;
  $('clinicHello').hidden = false;
  $('clinicHelloText').textContent = t('clinic.hello', { name: clinic.name });
  for (const id of ['clinicLogo', 'clinicHelloLogo']) {
    const img = $<HTMLImageElement>(id);
    if (clinic.logo) { img.src = clinic.logo; img.hidden = false; }
  }
  $('clinicBadge').title = clinic.contact ? `${clinic.name} · ${clinic.contact}` : clinic.name;
}
renderClinic();
onLang(renderClinic);

// ---------- Старт ----------
if (matchMedia('(pointer: coarse)').matches) {
  document.body.classList.add('touch');
  $('startTitle').dataset.i18n = 'start.titleTouch';
  $('startLead').dataset.i18n = 'start.leadTouch';
  $('startTitle').textContent = t('start.titleTouch');
  $('startLead').textContent = t('start.leadTouch');
}
if (__OFFLINE__) document.querySelectorAll<HTMLElement>('[data-home]').forEach((a) => a.removeAttribute('href'));
renderChart();
show('start');
const params = new URLSearchParams(location.search);
if (params.has('demo')) openDemo(params.get('demo') === '2' ? '2' : '1');
void lang;

// Только для разработки: открыть файлы из автотеста
if (import.meta.env.DEV) (window as unknown as { __tishOpen: typeof openFiles }).__tishOpen = openFiles;

// только для разработки: доступ к состоянию из консоли браузера
if (import.meta.env.DEV) Object.assign(window, { __tish: { v, renderer, analyzeTooth, get autoTeeth() { return autoTeeth; }, get zOcc() { return zOcc; } } });
