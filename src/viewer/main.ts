import '@fontsource-variable/golos-text';
import '@fontsource-variable/unbounded';
import '../styles/base.css';
import '../styles/viewer.css';
import { initI18n, onLang, t, lang } from '../shared/i18n';
import { SYMPTOMS, Viewer, type Tool, type ToothNote, type ToothStatus } from './core';
import { SliceView } from './mpr';
import { VolumeRenderer, anchors, type Mode3D, type Quality, type TFPreset } from './render3d';
import { PanoView } from './panoview';
import { autoArch } from './panorama';
import { filesFromDataTransfer, openAny, LoadError, type LoadStage } from './loader';
import { diagReport } from './diag';
import { makePhantom, type Phantom } from './phantom';
import { loadSample, SAMPLES, teethFromLabels, type ToothInfo } from './sample';
import { wlPreset, type Plane, type Volume, type WLPreset } from './volume';
import { buildReport } from './report';
import { analyzeTooth, estimateOcclusal, type ToothRegion, type V3 } from './teeth3d';
import { autoNumber, autoThreshold, isUpperFdi } from './autonum';
import { regionFromLabels, toothFindings, type Finding } from './findings';
import { archSvg } from './archchart';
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
  $('modeBtn').hidden = !has || !renderer.ok;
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
if (!renderer.ok) { $('noGl').hidden = false; document.body.classList.add('no-gl'); }
// шейдер собирается в фоне, и о неудаче мы узнаём позже — прячем всё, что требует 3D
// Сообщает рендер синхронно изнутри того, кто ждал шейдер (отчёт, снимок экрана) — перестраиваем
// интерфейс после, чтобы не сбить их временную раскладку окон
renderer.onFail = () => setTimeout(() => {
  $('noGl').hidden = false;
  document.body.classList.add('no-gl');
  for (const id of ['compareBtn', 'modeBtn', 'recordBtn']) $(id).hidden = true;
  closeCompare();
  $<HTMLDialogElement>('compareDialog').close();
  applyMode(); // простой вид без 3D не имеет смысла — переходим в подробный (срезы работают)
  if (v.vol && layout === '3d') setLayout('grid');
});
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
type LoadStep = 'read' | 'build' | 'teeth';
/** Шаг загрузки: прошедшие отмечены галочкой, текущий — с полосой прогресса */
function loadStep(step: LoadStep) {
  const order: LoadStep[] = ['read', 'build', 'teeth'];
  const k = order.indexOf(step);
  $$('#loadSteps li').forEach((li, i) => { li.dataset.state = i < k ? 'done' : i === k ? 'on' : ''; });
  $<HTMLElement>('loadBar').style.width = '0%';
  $('loadStage').textContent = '';
  $('loadCount').textContent = '';
}
function progress(stage: LoadStage | 'phantom' | 'sample' | '3d', done: number, total: number) {
  if ($('loadSteps').querySelector('[data-state="on"]')?.getAttribute('data-step') !== 'read' && stage !== '3d') loadStep('read');
  $('loadStage').textContent = stage === '3d' ? '' : t(stage in stageText ? stageText[stage as LoadStage] : `load.${stage}`);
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

/** что пытались открыть последним — для технического отчёта при ошибке */
let lastFiles: File[] = [];
async function openFiles(files: File[]) {
  if (!files.length) return;
  lastFiles = files;
  show('loading');
  progress('scan', 0, files.length);
  try {
    const vol = await openAny(files, progress);
    lastFiles = []; // открылся — сведения для отчёта об ошибке больше не нужны
    diagFor = null;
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
    lastFiles = [];
    const vol = await loadSample(SAMPLES[id] ?? SAMPLES['1']);
    progress('finish', 80, 100);
    phantom = null;
    await useVolume(vol);
  } catch (e) {
    console.error(e);
    // демо-снимок грузится с сайта и в кэш установленной версии не входит: без интернета
    // показываем синтетическую модель (как в офлайн-файле), а не «снимок не открылся»
    if (e instanceof Error && e.message === 'sample') { await openPhantom(); toast(t('demo.offline')); return; }
    showError(e);
  }
}

async function openDemo(id = '1') {
  if (!__OFFLINE__) return openSample(id);
  return openPhantom();
}

async function openPhantom() {
  show('loading');
  progress('phantom', 0, 1);
  await new Promise((r) => setTimeout(r, 30));
  phantom = await makePhantom(quality === 'lite' ? 'lite' : 'normal', (f) => progress('phantom', Math.round(f * 100), 100));
  const ph = phantom;
  await useVolume(ph);
  if (v.vol !== ph) return; // пока готовилось, открыли другой снимок — демо-заметки ему не нужны
  seedDemoNotes();
}

async function useVolume(vol: Volume) {
  // новый снимок (перетащили папку поверх отчёта) — отчёт прежнего закрываем, иначе в нём
  // смешались бы снимки одного человека и имя, заметки другого
  if (!$('reportOverlay').hidden) closeReport();
  closeCompare();
  v.setVolume(vol);
  updateStudy();
  syncWLInputs();
  show('views');
  setLayout(!renderer.ok && layout === '3d' ? 'grid' : layout); // без 3D — сразу срезы
  // шаги загрузки остаются поверх, пока собирается 3D и находятся зубы
  const over = $('loading');
  over.hidden = false;
  over.classList.add('over');
  loadStep('build');
  // аксиальный срез — на уровне зубов, если это демо
  if (phantom) v.setCursor([v.cursor[0], v.cursor[1], 33]);
  computeTeethInfo(vol);
  clearSelection();
  // новый снимок — с исходного вида: приближение, поворот и сдвиг срезов прежнего к нему не относятся
  if (renderer.isolate) setIsolate(false);
  renderer.setOpen(false, true);
  renderer.resetView();
  views.forEach((x) => x.resetView());
  try {
    await prepare3D();
    if (v.vol === vol) $$('#loadSteps li').forEach((li) => (li.dataset.state = 'done'));
  } finally {
    if (v.vol === vol) {
      over.hidden = true;
      over.classList.remove('over');
    }
  }
  // пока готовилось 3D, открыли другой снимок: остальное (вступление камеры, карта, экскурсия)
  // сделает его вызов — иначе камера получила бы два вступления, а загрузка скрылась бы раньше времени
  if (v.vol !== vol) return;
  setJaw('both');
  // один заметный момент: модель поворачивается к человеку
  if (renderer.ok && layout === '3d' && !reduceMotion()) renderer.intro();
  renderChart();
  // новичку — экскурсия; кто уже видел (или пропустил), тому не показываем
  wiz = null;
  syncMouth();
  renderSimple();
  if (!tourSeen(simple ? SIMPLE_TOUR : undefined)) setTimeout(runTour, 600);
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

let cmpGen = 0;
async function openCompare(load: () => Promise<Volume>) {
  if (!renderer.ok) return; // сравнение — только в 3D
  const prog = $('cmpProgress');
  prog.textContent = t('cmp.loading');
  // пока грузится и готовится второй снимок, сравнение могли закрыть, открыть заново или открыть
  // другой основной снимок — тогда эта загрузка устарела, а её рендер освобождается
  let g = ++cmpGen;
  try {
    const vol = await load();
    if (g !== cmpGen) return;
    if (!renderer.ok) { prog.textContent = t('cmp.fail'); return; } // 3D отказало, пока грузился снимок
    closeCompare();
    g = ++cmpGen;
    // контекст прежнего окна потерян — каждый раз новый canvas
    const cv = document.createElement('canvas');
    figB.querySelector('canvas')!.replaceWith(cv);
    const r = new VolumeRenderer(cv);
    if (!r.ok) throw new Error('webgl');
    bindOrbit(cv);
    figB.hidden = false;
    // сначала раскладка: setLayout переписывает классы окна и стёр бы «comparing»
    if (layout !== '3d') setLayout('3d');
    $('views').classList.add('comparing');
    $<HTMLDialogElement>('compareDialog').close();
    prog.textContent = '';
    await r.setVolume(vol, quality, (f) => { $('q3dB').textContent = f < 1 ? t('3d.preparing', { p: Math.round(f * 100) }) : ''; });
    if (g !== cmpGen || !renderer.ok) { r.dispose(); if (g === cmpGen) closeCompare(); return; }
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
  cmpGen++; // готовящееся сравнение (если есть) устарело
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
  r.setGlass(glassVal());
  r.setSee(renderer.see);
  if (r.mouthOpen !== renderer.mouthOpen) r.setOpen(renderer.mouthOpen, reduceMotion());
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
const SIMPLE_TOUR = 'tish:tour:simple:v1';
function runTour() {
  if (!v.vol) return;
  if (simple) {
    const home = () => { if (wiz || selActive) { wiz = null; clearSelection(); } };
    startTour([
      { target: () => document.querySelector('[data-view="3d"]'), text: 'stour.1' },
      { target: () => $('sAsk'), text: 'stour.2', before: home },
      { target: () => $('mouthBtn'), text: 'stour.3' },
      { target: () => $('reportBtn'), text: 'stour.4' },
      { target: () => $('modeBtn'), text: 'stour.5' },
    ], undefined, SIMPLE_TOUR);
    return;
  }
  // без 3D (нет WebGL2, шейдер не собрался) экскурсия не переключает на пустое 3D-окно
  const in3d = () => { if (renderer.ok && layout !== '3d') setLayout('3d'); openTab('teeth'); };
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
  const vol = v.vol;
  const q = $('q3d');
  await renderer.setVolume(vol, quality, (f) => {
    q.textContent = f < 1 ? t('3d.preparing', { p: Math.round(f * 100) }) : '';
    $<HTMLElement>('loadBar').style.width = `${Math.round(f * 100)}%`;
  });
  // пока готовилось, открыли другой снимок или сменили качество — остальное сделает тот вызов
  if (v.vol !== vol || renderer.busy) return;
  renderer.setWindow(v.wl.center, v.wl.width);
  loadStep('teeth');
  await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
  if (phantom) zOcc = 35;
  else if (!v.vol.labels) zOcc = estimateOcclusal(v.vol, renderer.toothThr);
  renderer.setGlass(glassVal());
  syncIso();
  applyClip();
  setHinge();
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
  diagFor = { files: lastFiles, error: e, text: null };
  $<HTMLDetailsElement>('errDiag').open = false;
  $('diagText').textContent = '';
  show('error');
}

// ---------- Технический отчёт «снимок не открылся» ----------
let diagFor: { files: File[]; error: unknown; text: Promise<string> | null } | null = null;
function diagText(): Promise<string> {
  const d = diagFor!;
  d.text ??= diagReport(d.files, d.error, {
    build: __OFFLINE__ ? 'offline file' : 'site',
    userAgent: navigator.userAgent,
    lang: lang(),
    memoryGb: (navigator as { deviceMemory?: number }).deviceMemory,
    cores: navigator.hardwareConcurrency,
  });
  return d.text;
}
$<HTMLDetailsElement>('errDiag').addEventListener('toggle', async () => {
  if (!$<HTMLDetailsElement>('errDiag').open || !diagFor) return;
  const pre = $('diagText');
  if (!pre.textContent) pre.textContent = t('diag.building');
  const mine = diagFor;
  try {
    const s = await diagText();
    if (diagFor === mine) pre.textContent = s;
  } catch (e) {
    console.error(e);
    if (diagFor === mine) pre.textContent = String(e);
  }
});
$('diagCopy').onclick = async () => {
  if (!diagFor) return;
  const s = await diagText();
  try {
    await navigator.clipboard.writeText(s);
    toast(t('diag.copied'));
  } catch {
    // нет доступа к буферу (например, файл открыт с диска) — выделяем текст, чтобы скопировать вручную
    const r = document.createRange();
    r.selectNodeContents($('diagText'));
    const sel = getSelection();
    sel?.removeAllRanges();
    sel?.addRange(r);
    toast(t('diag.selected'));
  }
};
$('diagSave').onclick = async () => {
  if (!diagFor) return;
  const url = URL.createObjectURL(new Blob([await diagText()], { type: 'text/plain;charset=utf-8' }));
  download(url, 'jawview-report.txt');
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
};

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
    openTab(simple ? 'simple' : l === '3d' ? 'teeth' : 'study');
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
  const shot3d = layout === '3d' && renderer.ok ? renderer.snapshot() : null;
  if (shot3d) return download(shot3d, `tish-3d-${stamp}.png`);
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
  syncMouth();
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
glassIn.addEventListener('input', () => { renderer.setGlass(glassVal()); syncCompare(); });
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
  const sp = $('rotateBtn').querySelector('span')!;
  sp.dataset.i18n = on ? '3d.stop' : '3d.rotate';
  sp.textContent = t(sp.dataset.i18n);
}
$('rotateBtn').onclick = () => setRotate(!renderer.autoRotate);

// ---------- Видео: один полный оборот ----------
let recAbort: AbortController | null = null;
const recBtn = $<HTMLButtonElement>('recordBtn');
recBtn.hidden = !renderer.ok || !VolumeRenderer.canRecord();
function recLabel(p: number | null) {
  const sp = recBtn.querySelector('span')!;
  if (p === null) {
    sp.dataset.i18n = '3d.record';
    sp.textContent = t('3d.record');
    recBtn.title = t('3d.recordTitle');
    recBtn.setAttribute('aria-label', recBtn.title);
    recBtn.setAttribute('aria-pressed', 'false');
  } else {
    delete sp.dataset.i18n; // проценты обновляются сами, перевод их не трогает
    sp.textContent = t('3d.recording', { p: String(Math.round(p * 100)) });
    recBtn.title = t('3d.recordCancel');
    recBtn.setAttribute('aria-label', recBtn.title);
    recBtn.setAttribute('aria-pressed', 'true');
  }
}
recBtn.onclick = async () => {
  if (recAbort) { recAbort.abort(); return; }
  if (!v.vol || renderer.busy) return; // 3D ещё готовится — записывать нечего
  const wasRotating = renderer.autoRotate;
  setRotate(false);
  recAbort = new AbortController();
  recLabel(0);
  const host = canvas3d.closest('.view') as HTMLElement | null;
  const bg = host ? getComputedStyle(host).backgroundColor : '';
  try {
    const { blob, ext } = await renderer.recordTurn({
      seconds: 10,
      background: bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent' ? bg : '#0b1418',
      onProgress: recLabel,
      signal: recAbort.signal,
    });
    const url = URL.createObjectURL(blob);
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
    download(url, `jawview-3d-${stamp}.${ext}`);
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
    toast(t('rec.saved'));
  } catch (e) {
    if (!(e instanceof DOMException && e.name === 'AbortError')) { console.error(e); toast(t('rec.fail')); }
  } finally {
    recAbort = null;
    recLabel(null);
    setRotate(wasRotating); // кнопку «Вращать» могли нажать во время записи — возвращаем как было
  }
};
$('reset3d').onclick = () => {
  if (simple) return startOver();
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
let selFind: Finding[] | null = null; // «что видно на снимке» у выбранного зуба (null — не знаем)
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
const isPin = (n: ToothNote) => n.status === 'note' && !n.text.trim() && !n.sym?.length;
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

function setJaw(j: typeof jaw, opts: { view?: boolean } = {}) {
  jaw = j;
  press('jaw3d', 'jaw', j);
  renderer.setJaw(j === 'both' ? 0 : j === 'upper' ? 1 : 2, zOcc);
  // жевательную поверхность видно сверху (нижние) или снизу (верхние)
  if (opts.view === false) { /* камерой управляет вызывающий */ }
  else if (j === 'upper') renderer.view('bottom');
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

function selectTooth(fdi: number, opts: { point?: V3; from3d?: boolean; fly?: boolean } = {}) {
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
      if (p && renderer.labeled) selPoint = p; // зуба нет на снимке — показываем его место
      if (fdi && !renderer.labeled) assignFdi = fdi; // номер есть, места на снимке нет — ждём клика
    }
  }
  selFind = computeFindings();
  if (selPoint) v.setCursor([...selPoint]);
  if (renderer.isolate) {
    if (selPoint) focusTooth(); else setIsolate(false);
  } else if (opts.fly !== false) flyToSelected();
  if (wiz && opts.from3d && wiz.step !== 'what' && wiz.step !== 'done' && !wiz.assign) wizAdopt();
  renderCard();
  renderSimple();
  renderChart();
  updateLabels();
  syncCompare();
  if (!simple) requestAnimationFrame(() => $('toothEditor').scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }));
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
  const seen = $('toothSeen');
  seen.hidden = !selFind;
  if (selFind) { seen.innerHTML = findingsHtml(); bindInside(seen); }
  const canShow = !!selPoint;
  $<HTMLButtonElement>('tcIsolate').disabled = !canShow || (!!selFdi && isAbsent(selFdi));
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
  $('toothDelete').hidden = !note || isPin(note);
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
  if (insideOn) { insideOn = false; setSee(false); }
  const wasIso = renderer.isolate;
  selActive = false;
  selFdi = 0;
  selRegion = null;
  selPoint = null;
  selFind = null;
  assignFdi = 0;
  renumber = false;
  renderer.setSelection(null);
  renderer.setSelId(0);
  renderer.setIsolate(false);
  if (wasIso || flown) renderer.focus(null, 2.3);
  flown = false;
  renderCard();
  renderChart();
  updateLabels();
  syncCompare();
  renderSimple();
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
  const on = (showLabels || simple) && !!v.vol && renderer.ok && layout === '3d' && (simple || canvas3d.clientWidth >= 420);
  labelsEl.classList.toggle('off', !on);
  labelsEl.classList.toggle('named', simple);
  if (!on) return;
  const marked = (fdi: number) => { const n = v.notes.get(fdi); return !!n && !isPin(n); };
  const list = simple ? labelEntries().filter((x) => (selActive && x.fdi === selFdi) || marked(x.fdi)) : labelEntries();
  const key = `${simple ? `${lang()}:${selFdi}` : ''}|${selActive ? (selFind ?? []).map((x) => x.kind).join('+') + lang() : ''}|` + list.map((x) => `${x.fdi}:${v.notes.get(x.fdi)?.status ?? ''}`).join(',');
  if (key !== labelKey) {
    labelKey = key;
    const sel = (fdi: number) => selActive && fdi === selFdi;
    // в подробном виде номера на модели дублируют схему зубов справа: с клавиатуры (Tab) туда
    // ведёт схема, по порядку, а не 28 ярлыков вразброс по экрану
    labelsEl.innerHTML = list.map((x) => `<button type="button"${simple ? '' : ' tabindex="-1"'} data-fdi="${x.fdi}" data-st="${escapeHtml(v.notes.get(x.fdi)?.status ?? '')}" class="${simple ? (sel(x.fdi) ? 'name' : 'dot') : ''} ${isUpperFdi(x.fdi) ? 'up' : 'down'}">${simple ? (sel(x.fdi) ? escapeHtml(toothPlain(x.fdi)) : '') : x.fdi}</button>`).join('')
      + (selActive ? (selFind ?? []).map((fd) => `<span class="callout" data-kind="${fd.kind}" hidden>${t(`f.${fd.kind}.s`)}</span>`).join('') : '');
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
    const dot = b.classList.contains('dot');
    b.classList.toggle('hidden-behind', !pr || (!pr.visible && !dot));
    b.classList.toggle('behind', !!pr && !pr.visible && dot);
    b.setAttribute('aria-current', String(selActive && x.fdi === selFdi));
    b.title = `${t('teeth.tooth')} ${x.fdi}: ${fdiName(x.fdi)}`;
    if (pr) { b.style.left = `${pr.x}px`; b.style.top = `${pr.y}px`; }
  });
  placeCallouts();
}
/** Выноски «пломба в канале?»: точка на месте находки, ярлык справа — не на названии зуба и не друг на друге */
function placeCallouts() {
  const cs = $$('.callout', labelsEl);
  if (!cs.length) return;
  const box = labelsEl.getBoundingClientRect();
  const name = labelsEl.querySelector<HTMLElement>('button[aria-current="true"]:not(.hidden-behind)');
  const nr = name ? name.getBoundingClientRect() : null;
  let lastBottom = -Infinity;
  cs.map((el, i) => {
    const fd = selFind?.[i];
    return { el, pr: fd && selActive ? renderer.project(fd.pos, 0) : null };
  })
    .sort((a, b) => (a.pr?.y ?? 0) - (b.pr?.y ?? 0))
    .forEach(({ el, pr }) => {
      el.hidden = !pr;
      if (!pr) return;
      const h = el.offsetHeight || 22;
      let y = Math.max(pr.y, lastBottom + h / 2 + 4);
      // узкий экран: название почти во всю ширину — ярлык под ним
      const w0 = el.offsetWidth;
      if (nr && box.top + y + h / 2 > nr.top - 2 && box.top + y - h / 2 < nr.bottom + 2
        && nr.right + 8 + w0 > box.right - 6 && nr.left - 8 - w0 < box.left + 4) y = nr.bottom - box.top + h / 2 + 6;
      let lead = 16;
      if (nr) {
        const top = box.top + y - h / 2, bot = top + h;
        if (bot > nr.top - 2 && top < nr.bottom + 2 && box.left + pr.x + lead < nr.right + 8) lead = nr.right + 8 - box.left - pr.x;
      }
      lastBottom = y + h / 2;
      const w = el.offsetWidth;
      let x = pr.x + lead, ox = 0; // ox — от какого края ярлыка идёт линия: 0 — левый, w — правый
      if (x + w > box.width - 6) {
        // справа не помещается (телефон) — ярлык слева от точки и от названия
        const right = Math.min(pr.x - 16, nr && box.top + y + h / 2 > nr.top - 2 && box.top + y - h / 2 < nr.bottom + 2 ? nr.left - box.left - 8 : Infinity);
        x = Math.max(4, right - w);
        ox = w;
      }
      el.style.left = `${x}px`;
      el.style.top = `${y}px`;
      // линия от точки находки к ярлыку
      const dx = pr.x - (x + ox), dy = pr.y - y;
      el.style.setProperty('--ox', `${ox}px`);
      el.style.setProperty('--dx', `${dx}px`);
      el.style.setProperty('--dy', `${dy}px`);
      el.style.setProperty('--len', `${Math.hypot(dx, dy)}px`);
      el.style.setProperty('--ang', `${Math.atan2(dy, dx)}rad`);
    });
}
renderer.onFrame = () => { updateLabels(); syncCam(); };
v.on('notes', () => { labelKey = ''; refreshAuto(true); renderChart(); updateLabels(); syncSimpleCard(); renderSimpleMarks(); });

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
  // схема перерисовывается целиком: зуб, на котором стоял фокус (выбор с клавиатуры), получает его снова
  const focusFdi = el.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.fdi : undefined;
  queueMicrotask(() => { if (focusFdi) el.querySelector<HTMLElement>(`.tooth[data-fdi="${focusFdi}"]`)?.focus({ preventScroll: true }); });
  const row = (list: number[], upper: boolean) =>
    `<div class="tooth-row ${upper ? 'up' : 'down'}${jaw !== 'both' && (jaw === 'upper') !== upper ? ' dim' : ''}">${list
      .map((fdi, i) => {
        const s = toothShape(fdi, upper);
        const nt = v.notes.get(fdi);
        const note = nt && !isPin(nt) ? nt : undefined;
        const absent = renderer.labeled && !teethInfo.has(fdi);
        const known = !!toothPos(fdi);
        return `<button type="button" class="tooth${i === 8 ? ' mid' : ''}${absent ? ' absent' : ''}" data-fdi="${fdi}" data-status="${escapeHtml(note?.status ?? '')}" aria-pressed="${selActive && selFdi === fdi}" ${known ? 'data-known' : ''} title="${t('teeth.tooth')} ${fdi}: ${fdiName(fdi)}${absent ? ` (${t('t3.notOnScan')})` : ''}">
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
    .map((n) => `<li><button type="button" data-fdi="${n.fdi}" aria-pressed="${selActive && selFdi === n.fdi}"><b>${n.fdi}</b><span class="st st-${escapeHtml(n.status)}">${escapeHtml(t(`ts.${n.status}`))}</span><small>${escapeHtml(n.text || fdiName(n.fdi))}</small></button></li>`)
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

// ---------- Простой режим ----------
// По умолчанию человек видит только 3D, два больших действия и карточку зуба простыми словами.
// Срезы, панорама, измерения и настройки — в «Подробно (для врача)».
const MODE_KEY = 'tish:mode';
let simple = (() => { try { return localStorage.getItem(MODE_KEY) !== 'full'; } catch { return true; } })();
let flown = false; // камера подлетела к зубу — при снятии выбора отлетает обратно
const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Прозрачность кости: в простом виде бледнее, чтобы главными были зубы */
function glassVal() { return (Number(glassIn.value) / 100) * (simple ? 0.5 : 1); }
function applyMode() {
  if (!renderer.ok) simple = false; // без WebGL простой режим не имеет смысла
  const on = simple;
  document.body.classList.toggle('simple', on);
  const b = $('modeBtn');
  b.querySelector('.long')!.textContent = t(on ? 'mode.full' : 'mode.simple');
  b.querySelector('.short')!.textContent = t(on ? 'mode.fullShort' : 'mode.simpleShort');
  b.title = on ? t('mode.fullTitle') : '';
  const r = $('reset3d').querySelector('span')!;
  r.dataset.i18n = on ? '3d.startOver' : '3d.reset';
  r.textContent = t(r.dataset.i18n);
  const rl = $('reportBtn').querySelector<HTMLElement>('.long')!;
  rl.dataset.i18n = on ? 's.doctor' : 'viewer.report';
  rl.textContent = t(rl.dataset.i18n);
  $('hint3d').dataset.i18n = on ? '3d.howtoSimple' : '3d.howto';
  $('hint3d').textContent = t($('hint3d').dataset.i18n!);
  if (v.vol) {
    if (on) {
      if (layout !== '3d') setLayout('3d');
      closeCompare();
      if (v.tool !== 'pointer') v.setTool('pointer');
      // в простом виде переключателя челюстей нет — «только нижние» из подробного вида не должны застрять
      if (jaw !== 'both' && !wiz) setJaw('both', { view: false });
      openTab('simple');
    } else {
      wiz = null;
      openTab(layout === '3d' ? 'teeth' : 'study');
    }
  }
  if (renderer.ok && v.vol) renderer.setGlass(glassVal());
  labelKey = '';
  updateLabels();
  renderSimple();
}
$('modeBtn').onclick = () => {
  simple = !document.body.classList.contains('simple');
  try { localStorage.setItem(MODE_KEY, simple ? 'simple' : 'full'); } catch { /* ignore */ }
  applyMode();
};
$('sMore').onclick = () => $('modeBtn').click();
$('sAsk').onclick = () => startWizard();
$('sDoctor').onclick = () => openReport();

// «Открыть рот»
function syncMouth() {
  const b = $<HTMLButtonElement>('mouthBtn');
  const can = renderer.ok && renderer.mode === 'teeth';
  b.disabled = !can;
  const open = can && renderer.mouthOpen;
  b.setAttribute('aria-pressed', String(open));
  const sp = b.querySelector('span')!;
  sp.dataset.i18n = open ? '3d.mouthClose' : '3d.mouthOpen';
  sp.textContent = t(sp.dataset.i18n);
}
$('mouthBtn').onclick = () => {
  const open = !renderer.mouthOpen;
  renderer.setOpen(open, reduceMotion());
  // чтобы было видно, как челюсти расходятся, смотрим спереди и чуть сбоку, если камера не у зуба
  if (open && !selActive && !flown) renderer.flyTo(center(), 2.3, [-0.45, -1], 0.12, reduceMotion());
  syncMouth();
  syncCompare();
};

// Ось открывания рта — у суставов: за последними зубами и выше плоскости смыкания
function physMm(): V3 {
  const vol = v.vol!;
  return [vol.dims[0] * vol.spacing[0], vol.dims[1] * vol.spacing[1], vol.dims[2] * vol.spacing[2]];
}
function setHinge() {
  if (!v.vol) return;
  const ph = physMm();
  let maxY = -Infinity;
  teethInfo.forEach((x) => { maxY = Math.max(maxY, x.center[1]); });
  phantom?.teeth.forEach((x) => { maxY = Math.max(maxY, x.pos[1]); });
  renderer.setHinge(Number.isFinite(maxY) ? Math.min(ph[1], maxY + 12) : ph[1] * 0.85, Math.min(ph[2], zOcc + 18));
}

// Облёт: камера подлетает к зубу или группе зубов и смотрит на них снаружи дуги
function toothCenter(fdi: number): V3 | undefined {
  return (teethInfo.get(fdi)?.center ?? toothPos(fdi)) as V3 | undefined;
}
function center(): V3 {
  const ph = physMm();
  return [ph[0] / 2, ph[1] / 2, zOcc];
}
function archCenter(): [number, number] {
  let x = 0, y = 0, n = 0;
  for (const f of [...UPPER, ...LOWER]) {
    const p = toothCenter(f);
    if (p) { x += p[0]; y += p[1]; n++; }
  }
  if (n >= 3) return [x / n, y / n];
  const c = center();
  return [c[0], c[1]];
}
/** span — сколько миллиметров должно поместиться в кадр */
function flyToward(p: V3, upper: boolean, span: number, dir?: [number, number]) {
  if (!v.vol || !renderer.ok) return;
  const w = viewToward(p, upper, span, dir);
  renderer.flyTo(p, w.dist, w.dir, w.pitch, reduceMotion());
}
/** Вид на зуб снаружи дуги: расстояние, направление и наклон камеры */
function viewToward(p: V3, upper: boolean, span: number, dir?: [number, number]) {
  const maxMm = Math.max(...physMm());
  let d = dir;
  if (!d) {
    const c = archCenter();
    let dx = p[0] - c[0], dy = p[1] - c[1];
    const l = Math.hypot(dx, dy) || 1;
    dx /= l; dy = dy / l - 0.45; // чуть спереди: так зуб не загораживает щека дуги
    const l2 = Math.hypot(dx, dy) || 1;
    d = [dx / l2, dy / l2];
  }
  const dist = Math.max(0.45, Math.min(2.6, span / (0.536 * maxMm)));
  return { dist, dir: d, pitch: upper ? -0.28 : 0.28 };
}
function flyToSelected() {
  if (!selPoint || !renderer.ok) return;
  let p: V3 = selPoint;
  const info = selFdi ? teethInfo.get(selFdi) : undefined;
  if (info) p = info.center;
  else if (selRegion) {
    const r = selRegion, m = (r.t0 + r.t1) / 2;
    p = [r.c[0] + r.axis[0] * m, r.c[1] + r.axis[1] * m, r.c[2] + r.axis[2] * m];
  }
  const upper = selFdi ? isUpperFdi(selFdi) : selRegion ? selRegion.upper : p[2] > zOcc;
  flyToward(p, upper, 64);
  flown = true;
}

function startOver() {
  wiz = null;
  setRotate(false);
  clearSelection();
  renderer.setOpen(false, reduceMotion());
  renderer.resetView();
  setJaw('both');
  flown = false;
  syncMouth();
  renderSimple();
}

// ---------- «Что видно на снимке» ----------
let insideOn = false; // «Показать изнутри» включили из карточки — при снятии выбора выключаем
function computeFindings(): Finding[] | null {
  if (!selActive) return null;
  return findingsFor(selFdi, undefined, selRegion);
}
/** Находки у зуба: по разметке, по уже найденной оси или по точке на зубе */
function findingsFor(fdi: number, pos?: V3, region?: ToothRegion | null): Finding[] | null {
  const vol = v.vol;
  if (!vol) return null;
  const metal = anchors(vol).metal;
  if (metal > vol.max) return null; // металл по яркости не отличить (нет HU и нет пометки) — молчим
  let reg = renderer.labeled && fdi ? regionFromLabels(vol, fdi) : region ?? null;
  if (!reg && !renderer.labeled && pos) reg = analyzeTooth(vol, pos, renderer.toothThr, zOcc);
  if (!reg) return null;
  return toothFindings(vol, reg, metal, renderer.toothThr, renderer.labeled ? fdi : 0);
}
function findingsHtml() {
  const f = selFind ?? [];
  const items = f.length ? f.map((x) => `<li data-kind="${x.kind}">${t(`f.${x.kind}`)}</li>`).join('') : `<li data-kind="none">${t('f.none')}</li>`;
  return `<h4>${t('f.title')}</h4><ul class="seen-list">${items}</ul><p class="seen-note">${t('f.note')}</p>`
    + (f.length && renderer.mode === 'teeth' ? `<button type="button" class="btn btn-ghost btn-sm" data-act="inside" aria-pressed="${renderer.see}">${t(renderer.see ? 'f.outside' : 'f.inside')}</button>` : '');
}
/** «Показать изнутри»: зуб один и полупрозрачный — металл внутри виден золотом */
function bindInside(root: HTMLElement) {
  root.querySelector<HTMLElement>('[data-act="inside"]')?.addEventListener('click', () => {
    const on = !renderer.see;
    insideOn = on;
    setSee(on);
    if (on !== renderer.isolate && selPoint) setIsolate(on);
    if (!on) flyToSelected();
    renderCard();
    syncSimpleCard();
  });
}

// ---------- Названия зубов простыми словами ----------
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const toothKind = (fdi: number) => cap(t(`fdiN.${fdi % 10}`));
/** «Первый моляр, внизу справа» */
const toothPlain = (fdi: number) => `${toothKind(fdi)}, ${t(`tn.where.${Math.floor(fdi / 10)}`)}`;
const descKey = (n: number) => (n <= 2 ? 1 : n === 3 ? 3 : n <= 5 ? 4 : n <= 7 ? 6 : 8);
function toothSub(fdi: number) {
  const nick = t(`tn.nick.${fdi % 10}`);
  return nick ? t('s.subNick', { nick, n: fdi }) : t('s.subPlain', { n: fdi });
}

// ---------- Помощник «Где беспокоит?» ----------
type Zone = 'r' | 'f' | 'l';
type WizStep = 'pick' | 'jaw' | 'side' | 'tooth' | 'what' | 'done';
// created/prev — зуб, выбранный в помощнике, и его отметка до этого: «Не тот зуб» возвращает всё как было
let wiz: { step: WizStep; upper: boolean; zone: Zone; assign: V3 | null; created: number; prev: ToothNote | null } | null = null;
const ZONES: Record<'up' | 'down', Record<Zone, number[]>> = {
  up: { r: [14, 15, 16, 17, 18], f: [13, 12, 11, 21, 22, 23], l: [24, 25, 26, 27, 28] },
  down: { r: [44, 45, 46, 47, 48], f: [43, 42, 41, 31, 32, 33], l: [34, 35, 36, 37, 38] },
};
const zoneTeeth = (upper: boolean, z: Zone) => ZONES[upper ? 'up' : 'down'][z];
const STEP_N: Record<WizStep, number> = { jaw: 1, side: 2, tooth: 3, pick: 3, what: 4, done: 4 };
const ARCH_UP = '<svg viewBox="0 0 44 34" aria-hidden="true"><path class="arch" d="M7 15C7 4 37 4 37 15"/><path class="arch off" d="M7 19c0 11 30 11 30 0"/></svg>';
const ARCH_DOWN = '<svg viewBox="0 0 44 34" aria-hidden="true"><path class="arch off" d="M7 15C7 4 37 4 37 15"/><path class="arch" d="M7 19c0 11 30 11 30 0"/></svg>';

function startWizard() {
  wiz = { step: 'jaw', upper: true, zone: 'f', assign: null, created: 0, prev: null };
  setRotate(false);
  if (selActive) clearSelection();
  if (renderer.isolate) setIsolate(false);
  if (jaw !== 'both') setJaw('both', { view: false });
  renderer.flyTo(center(), 2.3, [0, -1], 0.08, reduceMotion());
  renderSimple();
  focusWizard();
}
/** Номер для зуба, который человек нажал на модели, но Jawview не знает какой это */
function startAssign() {
  if (!selPoint) return;
  const upper = selRegion ? selRegion.upper : selPoint[2] > zOcc;
  wiz = { step: 'side', upper, zone: 'f', assign: [...selPoint] as V3, created: 0, prev: null };
  renderSimple();
  focusWizard();
}
function closeWizard() {
  const w = wiz;
  wiz = null;
  if (w && w.created && w.step === 'what') {
    const n = v.notes.get(w.created);
    // «Болит» помощник поставил сам — если человек ничего не менял, × значит «отмена»
    const untouched = n && n.status === 'pain' && !n.sym?.length && !n.text.trim() && (!w.prev || isPin(w.prev));
    if (untouched) v.saveNote(w.prev, w.created);
    else if (n && !isPin(n)) toast(t('w.saved'));
  }
  if (jaw !== 'both') setJaw('both', { view: false });
  if (w && !w.assign) clearSelection();
  renderSimple();
}
function focusWizard() {
  requestAnimationFrame(() => $('sWiz').querySelector<HTMLElement>('.w-opts button:not(:disabled), .s-status button')?.focus({ preventScroll: true }));
}
function wizGo(step: WizStep) {
  if (!wiz) return;
  if (renderer.labeled && !selActive) renderer.setSelId(0);
  wiz.step = step;
  renderSimple();
  focusWizard();
}
function wizBack() {
  if (!wiz) return;
  const s = wiz.step;
  if (s === 'jaw' || (s === 'side' && wiz.assign)) return closeWizard();
  if (s === 'side') {
    setJaw('both', { view: false });
    renderer.flyTo(center(), 2.3, [0, -1], 0.08, reduceMotion());
    return wizGo('jaw');
  }
  if (s === 'tooth') return wizGo('side');
  if (s === 'pick') return wizGo('tooth');
  if (s === 'what') return wizWrongTooth();
}
function wizPickJaw(upper: boolean) {
  if (!wiz) return;
  wiz.upper = upper;
  setJaw(upper ? 'upper' : 'lower', { view: false });
  const pts = [...UPPER, ...LOWER].filter((f) => isUpperFdi(f) === upper).map(toothCenter).filter(Boolean) as V3[];
  const c = center();
  const p: V3 = pts.length ? [pts.reduce((a, q) => a + q[0], 0) / pts.length, pts.reduce((a, q) => a + q[1], 0) / pts.length, pts.reduce((a, q) => a + q[2], 0) / pts.length] : [c[0], c[1], zOcc + (upper ? 8 : -8)];
  const maxMm = Math.max(...physMm());
  renderer.flyTo(p, Math.min(2.3, 95 / (0.536 * maxMm)), [0, -1], upper ? -0.5 : 0.5, reduceMotion());
  wizGo('side');
}
function wizPickZone(z: Zone) {
  if (!wiz) return;
  wiz.zone = z;
  if (!wiz.assign) {
    const pts = zoneTeeth(wiz.upper, z).map(toothCenter).filter(Boolean) as V3[];
    const dir: [number, number] = z === 'f' ? [0, -1] : z === 'r' ? [-0.92, -0.4] : [0.92, -0.4];
    const c = center();
    const p: V3 = pts.length
      ? [pts.reduce((a, q) => a + q[0], 0) / pts.length, pts.reduce((a, q) => a + q[1], 0) / pts.length, pts.reduce((a, q) => a + q[2], 0) / pts.length]
      : [c[0], c[1], zOcc + (wiz.upper ? 8 : -8)];
    flyToward(p, wiz.upper, 62, dir);
  }
  wizGo('tooth');
}
function wizPickTooth(fdi: number) {
  if (!wiz) return;
  const w = wiz;
  const before = v.notes.get(fdi);
  w.created = fdi;
  w.prev = before ? { ...before } : null;
  if (w.assign) {
    // номер закрепляется за зубом, который человек нажал на модели
    const prev = v.notes.get(fdi);
    v.saveNote({ fdi, status: 'note', text: '', ...prev, pos: w.assign, updated: Date.now() }, fdi);
    selectTooth(fdi, { point: w.assign });
  } else if (isAbsent(fdi)) {
    const gap = v.notes.get(fdi)?.pos ?? gapPos(fdi);
    if (gap && !v.notes.get(fdi)?.pos) v.saveNote({ fdi, status: 'pain', text: '', ...v.notes.get(fdi), pos: gap, updated: Date.now() }, fdi);
    selectTooth(fdi, { point: gap });
  } else selectTooth(fdi);
  const n = v.notes.get(fdi);
  // помощник — про то, что беспокоит: отметка «Болит или беспокоит» сразу, её можно поменять
  if (!n || isPin(n)) saveTooth({ status: 'pain' });
  wizGo('what');
}
/** Человек нажал зуб на модели посреди помощника — сразу к вопросу «Что с ним?» */
function wizAdopt() {
  const w = wiz!;
  if (!selFdi) { wiz = null; return; }
  w.upper = isUpperFdi(selFdi);
  const n = v.notes.get(selFdi);
  w.created = selFdi;
  w.prev = n ? { ...n } : null;
  if (!n || isPin(n)) saveTooth({ status: 'pain' });
  w.step = 'what';
}
/** «Не тот зуб»: убрать только что поставленную отметку и вернуться к выбору */
function wizWrongTooth() {
  if (!wiz) return;
  const fdi = selFdi;
  // всё, что человек успел отметить у неверного зуба, убираем: отметка становится такой, какой была
  if (fdi && wiz.created === fdi) v.saveNote(wiz.prev, fdi);
  wiz.created = 0;
  wiz.prev = null;
  if (!wiz.assign) { selActive = false; selFdi = 0; selRegion = null; selPoint = null; renderer.setSelection(null); renderer.setSelId(0); renderChart(); updateLabels(); }
  wizPickZone(wiz.zone);
}

// ---------- Отрисовка простой панели ----------
const S_STATUSES: ToothStatus[] = ['pain', 'question', 'treated', 'planned', 'missing'];
// SYMPTOMS — из core.ts (там же проверка заметок из хранилища)

function renderSimple() {
  if (!document.body.classList.contains('simple')) return;
  const home = $('sHome'), wz = $('sWiz'), card = $('sCard');
  // выбор сняли (нажали мимо зуба) — помощник возвращается на шаг назад
  if (wiz?.step === 'what' && !selActive) wiz.step = 'tooth';
  if (wiz?.step === 'done' && !selActive) wiz = null;
  const showCard = selActive && (!wiz || wiz.step === 'what');
  home.hidden = !!wiz || selActive;
  wz.hidden = !wiz;
  card.hidden = !showCard;
  $('sMore').hidden = !!wiz;
  if (wiz) renderWizard();
  if (showCard) renderSimpleCard();
  renderSimpleMarks();
}

function wizHead(title: string, hint = '') {
  const w = wiz!;
  return `<div class="w-head"><button type="button" class="w-back" data-act="back"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M12.5 4.5L7 10l5.5 5.5"/></svg>${t('w.back')}</button><span class="w-count">${t('w.step', { n: STEP_N[w.step], total: 4 })}</span><button type="button" class="tc-x" data-act="close" title="${t('w.close')}" aria-label="${t('w.close')}">×</button></div>
    <div class="w-dots" aria-hidden="true">${[1, 2, 3, 4].map((i) => `<i class="${i <= STEP_N[w.step] ? 'on' : ''}"></i>`).join('')}</div>
    ${title ? `<h2 class="s-title">${title}</h2>` : ''}${hint ? `<p class="w-hint">${hint}</p>` : ''}`;
}

/** Зуба нет на размеченном снимке */
const isAbsent = (fdi: number) => renderer.labeled && !teethInfo.has(fdi);
/** Где должен стоять зуб, которого нет: по соседям в той же четверти */
function gapPos(fdi: number): V3 | undefined {
  const q = Math.floor(fdi / 10) * 10, k = fdi % 10;
  const at = (n: number) => (n >= 1 && n <= 8 && !isAbsent(q + n) ? (teethInfo.get(q + n)?.crown as V3 | undefined) : undefined);
  let a = 0, b = 0;
  for (let n = k - 1; n >= 1 && !a; n--) if (at(n)) a = n;
  for (let n = k + 1; n <= 8 && !b; n++) if (at(n)) b = n;
  const mix = (p: V3, r: V3, f: number): V3 => [p[0] + (r[0] - p[0]) * f, p[1] + (r[1] - p[1]) * f, p[2] + (r[2] - p[2]) * f];
  if (a && b) return mix(at(a)!, at(b)!, (k - a) / (b - a));
  // с краю — продолжаем шаг двух соседних зубов
  const [n1, dir] = a ? [a, -1] : b ? [b, 1] : [0, 0];
  if (!n1) return undefined;
  const p1 = at(n1)!;
  let n2 = 0;
  for (let n = n1 + dir; n >= 1 && n <= 8 && !n2; n += dir) if (at(n)) n2 = n;
  if (!n2) return p1;
  return mix(p1, at(n2)!, (k - n1) / (n2 - n1));
}
const archStatus = (fdi: number) => { const n = v.notes.get(fdi); return n && !isPin(n) ? n.status : undefined; };
/** «Первый моляр, внизу справа — «шестёрка»» */
function archName(fdi: number) {
  const nick = t(`tn.nick.${fdi % 10}`);
  return `${toothPlain(fdi)}${nick ? ` — «${nick}»` : ''}`;
}
function renderWizard() {
  const w = wiz!, el = $('sWiz');
  let html = '';
  if (w.step === 'jaw') {
    html = wizHead(t('w.jaw')) + `<div class="w-opts w-opts-2">
      <button type="button" data-jaw="up">${ARCH_UP}<b>${t('w.upper')}</b></button>
      <button type="button" data-jaw="down">${ARCH_DOWN}<b>${t('w.lower')}</b></button></div>`;
  } else if (w.step === 'side') {
    // схема дуги: сторона выбирается пальцем, подписи — как на модели спереди
    html = wizHead(t('w.side'), t('w.sideHint')) + `<div class="arch-wrap">${archSvg({
      upper: w.upper, mode: 'zones', status: archStatus,
      sides: { r: t('w.right'), f: t('w.front'), l: t('w.left') },
    })}</div><p class="arch-note">${t('w.mirror')}</p>`;
  } else if (w.step === 'tooth') {
    html = wizHead(t('w.tooth'), t('w.toothHint')) + `<div class="arch-wrap">${archSvg({
      upper: w.upper, mode: 'teeth', zone: w.zone, status: archStatus,
      absent: (fdi) => isAbsent(fdi) && !w.assign,
      label: (fdi) => (isAbsent(fdi) && !w.assign ? `${archName(fdi)} — ${t('w.absentCap')}` : archName(fdi)),
      sides: { r: t('w.right'), f: '', l: t('w.left') },
    })}</div><p class="arch-cap" id="archCap" aria-live="polite">${t('w.archCap')}</p>`
      + (!w.assign && zoneTeeth(w.upper, w.zone).some(isAbsent) ? `<p class="arch-note">${t('w.absentHint')}</p>` : '')
      + (w.assign ? '' : `<button type="button" class="btn btn-link btn-sm w-unsure" data-act="unsure">${t('w.notSure')}</button>`);
  } else if (w.step === 'pick') {
    html = wizHead(t('w.notSureToast'), t('w.pickHint')) + `<div class="w-pick" aria-hidden="true"><svg viewBox="0 0 48 48"><path d="M19 27V12.5a3.5 3.5 0 0 1 7 0V24l8.2 1.6a4 4 0 0 1 3.2 4.6L35.6 40H20.5L13 31.5a3.2 3.2 0 0 1 4.7-4.3z"/></svg></div>
      <button type="button" class="btn btn-ghost w-unsure" data-act="back">${t('w.pickList')}</button>`;
  } else if (w.step === 'what') {
    html = wizHead('');
  } else {
    const n = selFdi ? v.notes.get(selFdi) : undefined;
    html = `<div class="w-done"><svg viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="17"/><path d="M12.5 20.5l5 5 10-11"/></svg>
      <h2 class="s-title">${t('w.saved')}</h2>
      <p>${selFdi && n ? escapeHtml(t('w.savedText', { tooth: toothPlain(selFdi), status: t(`sts.${n.status}`).toLowerCase() })) : ''}</p></div>
      <div class="w-final">
        <button type="button" class="btn btn-primary" data-act="report">${t('s.doctor')}</button>
        <button type="button" class="btn btn-ghost" data-act="again">${t('w.another')}</button>
        <button type="button" class="btn btn-link" data-act="close">${t('w.close')}</button>
      </div>`;
  }
  el.innerHTML = html;
  el.dataset.step = w.step;
  $$('[data-act="back"]', el).forEach((b) => (b.onclick = wizBack));
  $$('[data-act="close"]', el).forEach((b) => (b.onclick = () => { if (wiz?.step === 'done') { wiz = null; setJaw('both', { view: false }); clearSelection(); } else closeWizard(); }));
  $$('[data-jaw]', el).forEach((b) => (b.onclick = () => wizPickJaw(b.dataset.jaw === 'up')));
  $$('[data-zone]', el).forEach((b) => (b.onclick = () => wizPickZone(b.dataset.zone as Zone)));
  $$('[data-fdi]', el).forEach((b) => (b.onclick = () => wizPickTooth(Number(b.dataset.fdi))));
  // зубы и стороны на схеме — элементы SVG: Enter и пробел нажимают их, наведение показывает зуб на модели
  el.onkeydown = (e) => {
    const g = (e.target as Element).closest?.('[role="button"]') as HTMLElement | null;
    if (g && g.tagName !== 'BUTTON' && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); g.dispatchEvent(new MouseEvent('click', { bubbles: true })); }
  };
  const cap = el.querySelector<HTMLElement>('#archCap');
  const hover = (fdi: number) => {
    if (cap) cap.textContent = fdi ? (isAbsent(fdi) ? `${archName(fdi)} — ${t('w.absentCap')}` : archName(fdi)) : t('w.archCap');
    if (renderer.labeled && !selActive) renderer.setSelId(fdi);
  };
  $$('.arch .tooth[role="button"]', el).forEach((g) => {
    const fdi = Number(g.dataset.fdi);
    g.onpointerenter = () => hover(fdi);
    g.onpointerleave = () => hover(0);
    g.onfocus = () => hover(fdi);
    g.onblur = () => hover(0);
  });
  $$('[data-act="unsure"]', el).forEach((b) => (b.onclick = () => wizGo('pick')));
  $$('[data-act="report"]', el).forEach((b) => (b.onclick = () => openReport()));
  $$('[data-act="again"]', el).forEach((b) => (b.onclick = () => startWizard()));
}

function renderSimpleCard() {
  const el = $('sCard');
  const fdi = selFdi;
  const inWiz = wiz?.step === 'what';
  let hint = '';
  if (!fdi) hint = t('s.unknown');
  else if (assignFdi) hint = t('s.assignHint');
  else if (renderer.labeled && !teethInfo.has(fdi)) hint = t('s.notOnScan');
  else if (isAuto(fdi)) hint = t('t3.auto', { name: toothPlain(fdi) });
  const statuses = S_STATUSES.map((st) => `<button type="button" data-st="${st}"><i class="sw" data-status="${st}"></i>${t(`sts.${st}`)}</button>`).join('');
  const syms = SYMPTOMS.map((k) => `<button type="button" data-sym="${k}">${t(`sym.${k}`)}</button>`).join('');
  el.innerHTML = `<div class="s-card">
    <div class="s-card-head"><div><h3>${fdi ? escapeHtml(toothPlain(fdi)) : t('s.unknownTitle')}</h3>${fdi ? `<p class="s-sub">${escapeHtml(toothSub(fdi))}</p>` : ''}</div>${inWiz ? '' : `<button type="button" class="tc-x" data-act="close" title="${t('w.close')}" aria-label="${t('w.close')}">×</button>`}</div>
    ${inWiz ? `<button type="button" class="btn btn-link btn-sm s-wrong" data-act="wrong">${t('w.wrong')}</button>` : ''}
    ${fdi ? `<p class="s-desc">${t(`tn.desc.${descKey(fdi % 10)}`)}</p>` : ''}
    ${selFind ? `<div class="s-seen">${findingsHtml()}</div>` : ''}
    ${hint ? `<p class="s-hint">${escapeHtml(hint)}</p>` : ''}
    ${!fdi && selPoint ? `<button type="button" class="btn btn-primary s-wide" data-act="assign">${t('s.unknownGo')}</button>` : ''}
    ${fdi ? `<h4>${t('s.what')}</h4><div class="s-status">${statuses}</div>
      <h4>${t('s.symTitle')}</h4><div class="s-sym">${syms}</div>
      <textarea id="sText" rows="2" maxlength="5000" placeholder="${escapeHtml(t('s.textPh'))}"></textarea>` : ''}
    ${fdi ? `<button type="button" class="btn btn-link btn-sm s-remove" data-act="remove" hidden>${t('s.remove')}</button>` : ''}
    <div class="s-actions">
      ${selPoint && !(fdi && isAbsent(fdi)) ? `<button type="button" class="btn btn-ghost btn-sm" data-act="iso" aria-pressed="false">${t('s.isolate')}</button>` : '<span></span>'}
      ${fdi ? `<button type="button" class="btn btn-primary" data-act="done">${t('s.done')}</button>` : ''}
    </div>
  </div>`;
  el.querySelector<HTMLElement>('[data-act="close"]')?.addEventListener('click', clearSelection);
  el.querySelector<HTMLElement>('[data-act="assign"]')?.addEventListener('click', startAssign);
  el.querySelector<HTMLElement>('[data-act="wrong"]')?.addEventListener('click', wizWrongTooth);
  bindInside(el);
  el.querySelector<HTMLElement>('[data-act="remove"]')?.addEventListener('click', () => {
    const n = v.notes.get(fdi);
    if (!n) return;
    // место зуба на снимке (по нему считаются номера) оставляем, убираем только отметку
    if (n.pos && !renderer.labeled && !phantom) v.saveNote({ ...n, status: 'note', text: '', sym: [], updated: Date.now() }, fdi);
    else v.saveNote(null, fdi);
    toast(t('s.removed'));
  });
  el.querySelector<HTMLElement>('[data-act="iso"]')?.addEventListener('click', () => { setIsolate(!renderer.isolate); syncSimpleCard(); });
  el.querySelector<HTMLElement>('[data-act="done"]')?.addEventListener('click', () => {
    if (wiz) { setIsolate(false); setJaw('both', { view: false }); wizGo('done'); flyToSelected(); return; }
    const n = v.notes.get(fdi);
    if (n && !isPin(n)) toast(t('w.saved'));
    clearSelection();
  });
  $$('[data-st]', el).forEach((b) => (b.onclick = () => { saveTooth({ status: b.dataset.st as ToothStatus }); }));
  $$('[data-sym]', el).forEach((b) => (b.onclick = () => toggleSymptom(b.dataset.sym!)));
  const ta = el.querySelector<HTMLTextAreaElement>('#sText');
  if (ta) {
    ta.value = v.notes.get(fdi)?.text ?? '';
    ta.addEventListener('input', () => { saveTooth({ text: ta.value }); });
  }
  syncSimpleCard();
}
/** Обновить состояние кнопок карточки, не перерисовывая её (чтобы не терять фокус в поле текста) */
function syncSimpleCard() {
  const el = $('sCard');
  if (el.hidden || !selFdi) return;
  const n = v.notes.get(selFdi);
  const sym = n?.sym ?? [];
  $$('[data-st]', el).forEach((b) => b.setAttribute('aria-pressed', String(!!n && !isPin(n) && n.status === b.dataset.st)));
  $$('[data-sym]', el).forEach((b) => b.setAttribute('aria-pressed', String(sym.includes(b.dataset.sym!))));
  const ins = el.querySelector('[data-act="inside"]');
  if (ins) { ins.setAttribute('aria-pressed', String(renderer.see)); ins.textContent = t(renderer.see ? 'f.outside' : 'f.inside'); }
  const ta = el.querySelector<HTMLTextAreaElement>('#sText');
  if (ta && document.activeElement !== ta && ta.value !== (n?.text ?? '')) ta.value = n?.text ?? '';
  el.querySelector('[data-act="iso"]')?.setAttribute('aria-pressed', String(renderer.isolate));
  const rm = el.querySelector<HTMLElement>('[data-act="remove"]');
  if (rm) rm.hidden = !n || isPin(n);
}
function toggleSymptom(k: string) {
  if (!selFdi) return;
  const n = v.notes.get(selFdi);
  const sym = (n?.sym ?? []).filter((x) => x !== k);
  if (sym.length === (n?.sym ?? []).length) sym.push(k);
  // симптом без статуса — значит, беспокоит
  saveTooth({ sym, ...(!n || isPin(n) ? { status: 'pain' as ToothStatus } : {}) });
}

function renderSimpleMarks() {
  if (!document.body.classList.contains('simple')) return;
  const marks = [...v.notes.values()].filter((n) => !isPin(n)).sort((a, b) => ST_ORDER.indexOf(a.status) - ST_ORDER.indexOf(b.status) || a.fdi - b.fdi);
  $('sMarks').hidden = !marks.length;
  $('sMarksList').innerHTML = marks.map((n) => `<li><button type="button" data-fdi="${n.fdi}"><i class="sw" data-status="${escapeHtml(n.status)}"></i><span><b>${escapeHtml(toothPlain(n.fdi))}</b><small>${escapeHtml(t(`sts.${n.status}`))}${n.sym?.length ? ` — ${escapeHtml(n.sym.map((k) => t(`sym.${k}`)).join(', '))}` : ''}${n.text.trim() ? ` — ${escapeHtml(n.text.trim())}` : ''}</small></span></button></li>`).join('');
  $$('#sMarksList button').forEach((b) => (b.onclick = () => selectTooth(Number(b.dataset.fdi))));
}
onLang(renderSimple);

// ---------- Отчёт ----------
$('reportBtn').onclick = openReport;
function openReport() {
  if (!v.vol) return;
  // снимки — про главный отмеченный зуб («Беспокоит» первым), а не про последний нажатый
  const marks = [...v.notes.values()].filter((n) => !isPin(n) && n.status !== 'missing')
    .sort((a, b) => ST_ORDER.indexOf(a.status) - ST_ORDER.indexOf(b.status) || a.fdi - b.fdi);
  const main = marks.map((n) => ({ n, p: toothCenter(n.fdi) ?? n.pos })).find((x) => x.p);
  const panoShot = pano.snapshot(); // до перестановки окон: в сетке панорамы нет
  // скрытые окна (срезы в «Зубах в 3D», 3D в «Панораме») пусты — на миг раскладываем все окна сеткой
  const viewsEl = $('views');
  const prevClass = viewsEl.className;
  if (!viewOf('axial').canvas.clientWidth || (renderer.ok && !document.querySelector<HTMLCanvasElement>('[data-view="3d"] canvas')?.clientWidth)) viewsEl.className = 'views layout-grid';
  let d3: string | null = null;
  if (renderer.ok) {
    if (main) {
      const w = viewToward(main.p as V3, isUpperFdi(main.n.fdi), 95);
      d3 = renderer.snapshotView(main.p as V3, w.dist, w.dir, w.pitch);
    } else d3 = renderer.snapshotView(null, 2.3, [0, -1], 0.08);
  }
  const keepCursor = [...v.cursor] as V3;
  if (main) v.setCursor([...main.p as V3]);
  const shots = {
    axial: viewOf('axial').snapshot(),
    coronal: viewOf('coronal').snapshot(),
    sagittal: viewOf('sagittal').snapshot(),
    d3,
    pano: panoShot,
  };
  if (viewsEl.className !== prevClass) { viewsEl.className = prevClass; renderer.invalidate(); }
  if (main) v.setCursor(keepCursor);
  // что видно на снимке у отмеченных зубов — врачу и пациенту в одной строке
  const seen = new Map<number, string[]>();
  for (const n of marks) { const f = findingsFor(n.fdi, n.pos); if (f?.length) seen.set(n.fdi, f.map((x) => x.kind)); }
  const repVol = v.vol;
  const render = () => {
    if (v.vol !== repVol) return closeReport(); // снимки отчёта — от прежнего снимка
    $('report').innerHTML = buildReport(v, shots, $<HTMLInputElement>('repName').checked, clinic, seen, new Set([...v.notes.keys()].filter(isAbsent)));
  };
  $<HTMLInputElement>('repName').onchange = render;
  render();
  $('reportOverlay').hidden = false;
  document.body.classList.add('report-open');
  // окно поверх всего: страница под ним недоступна с клавиатуры и для экранного диктора,
  // фокус — на главном действии; после закрытия возвращается туда, откуда открыли
  repOpener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  $('app').inert = true;
  $('repPrint').focus();
}
let repOpener: HTMLElement | null = null;
function closeReport() {
  $('reportOverlay').hidden = true;
  document.body.classList.remove('report-open');
  $('app').inert = false;
  repOpener?.focus();
  repOpener = null;
}
$('repClose').onclick = closeReport;
window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('reportOverlay').hidden) { e.stopImmediatePropagation(); closeReport(); } }, true);
$('repPrint').onclick = () => window.print();

// ---------- Клавиатура ----------
window.addEventListener('keydown', (e) => {
  const tag = (e.target as HTMLElement).tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA') return;
  // поверх открыт отчёт: клавиши просмотрщика (Delete стирает измерения, стрелки листают срезы)
  // не должны действовать на скрытую под ним страницу
  if (!$('reportOverlay').hidden) return;
  if (!v.vol) return;
  const k = e.key.toLowerCase();
  if (simple) {
    if (k === 'escape') { if (wiz) closeWizard(); else if (selActive) clearSelection(); }
    else if (k === 'g') setRotate(!renderer.autoRotate);
    else if (k === '?' || (k === '/' && e.shiftKey)) $<HTMLDialogElement>('helpDialog').showModal();
    return;
  }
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
  applyMode();
  syncMouth();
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
applyMode();
show('start');
const params = new URLSearchParams(location.search);
if (params.has('demo')) openDemo(params.get('demo') === '2' ? '2' : '1');
void lang;

// Только для разработки: открыть файлы из автотеста
if (import.meta.env.DEV) (window as unknown as { __tishOpen: typeof openFiles }).__tishOpen = openFiles;

// только для разработки: доступ к состоянию из консоли браузера
if (import.meta.env.DEV) Object.assign(window, { __tish: { v, renderer, analyzeTooth, get autoTeeth() { return autoTeeth; }, get zOcc() { return zOcc; } } });
