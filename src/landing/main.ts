import '@fontsource-variable/golos-text';
import '@fontsource-variable/unbounded';
import '../styles/base.css';
import '../styles/home.css';
import { initI18n, onLang, t } from '../shared/i18n';
import { initPwa } from '../shared/pwa';
import { makePhantom } from '../viewer/phantom';
import { VolumeRenderer, anchors } from '../viewer/render3d';
import { buildPanorama } from '../viewer/panorama';
import { loadSample, SAMPLE_LITE, teethFromLabels, archFromTeeth, type ToothInfo } from '../viewer/sample';
import type { Plane, Volume } from '../viewer/volume';

type V3 = [number, number, number];

initI18n();
initPwa();

const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const clamp = (x: number, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
const smooth = (x: number) => x * x * (3 - 2 * x);
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

// ---------- Текст: слова для анимаций ----------
function splitText() {
  document.querySelectorAll<HTMLElement>('[data-split]').forEach((el) => {
    const text = (el.textContent ?? '').trim();
    el.setAttribute('aria-label', text);
    el.innerHTML = text.split(/\s+/).map((w, i) => `<span class="w" aria-hidden="true"><span style="--i:${i}">${esc(w)}</span></span>`).join(' ');
  });
  document.querySelectorAll<HTMLElement>('[data-words]').forEach((el) => {
    const text = (el.textContent ?? '').trim();
    el.innerHTML = text.split(/\s+/).map((w) => `<span class="wd">${esc(w)}</span>`).join(' ');
  });
}
splitText();
onLang(() => { splitText(); words = [...document.querySelectorAll<HTMLElement>('#quoteText .wd')]; lastTag = 0; });

// заголовок первого экрана поднимается сразу
requestAnimationFrame(() => document.querySelector('.ch-hero h1')?.classList.add('in'));

// ---------- Шапка: тёмная или светлая по разделу под ней ----------
const hd = $('hd');
const themeIO = new IntersectionObserver((ents) => {
  for (const en of ents) if (en.isIntersecting) hd.classList.toggle('light', (en.target as HTMLElement).dataset.theme === 'light');
}, { rootMargin: '-34px 0px -96% 0px' });
document.querySelectorAll('[data-theme]').forEach((s) => themeIO.observe(s));

// ---------- Появление блоков ----------
const revealIO = new IntersectionObserver((ents) => {
  for (const en of ents) {
    if (!en.isIntersecting) continue;
    en.target.classList.add('in');
    revealIO.unobserve(en.target);
  }
}, { threshold: 0.18, rootMargin: '0px 0px -8% 0px' });
document.querySelectorAll<HTMLElement>('[data-reveal], .title[data-split], #net').forEach((el) => {
  const sib = el.parentElement ? [...el.parentElement.children].filter((c) => c.hasAttribute('data-reveal')) : [];
  const i = sib.indexOf(el);
  if (i > 0) el.style.setProperty('--rd', `${i * 0.09}s`);
  revealIO.observe(el);
});

// «connect-src 'none'» печатается, когда схема сети видна
const netIO = new IntersectionObserver(([en]) => {
  if (!en.isIntersecting) return;
  netIO.disconnect();
  const code = "connect-src 'none';", out = $('cspType');
  if (reduced) { out.textContent = code; return; }
  let i = 0;
  const timer = setInterval(() => { out.textContent = code.slice(0, ++i); if (i >= code.length) clearInterval(timer); }, 55);
}, { threshold: 0.5 });
netIO.observe($('net'));

// ---------- Снимок ----------
let WL = { center: 700, width: 3000 };
interface Scene { vol: Volume; teeth: Map<number, ToothInfo>; zOcc: number; arch: [number, number][]; real: boolean; center?: V3 }

async function loadScene(): Promise<Scene> {
  try {
    const vol = await loadSample(SAMPLE_LITE);
    const { teeth, zOcc } = teethFromLabels(vol);
    const arch = archFromTeeth(teeth);
    if (!teeth.size || zOcc === null || arch.length < 4) throw new Error('labels');
    const a = anchors(vol);
    const lo = a.soft - (a.bone - a.soft), hi = a.enamel + (a.enamel - a.dentin) * 0.3;
    WL = { center: (lo + hi) / 2, width: hi - lo };
    const all = [...teeth.values()];
    const center = [0, 1, 2].map((i) => all.reduce((s, x) => s + x.center[i], 0) / all.length) as V3;
    return { vol, teeth, zOcc, arch, real: true, center };
  } catch (e) {
    console.warn('демо-снимок не загрузился, показываю модель', e);
    const ph = await makePhantom('lite');
    const teeth = new Map<number, ToothInfo>(ph.teeth.map((x) => [x.fdi, { fdi: x.fdi, crown: x.pos as V3, center: x.pos as V3, n: 1 }]));
    return { vol: ph, teeth, zOcc: 35, arch: ph.arch.lower.map((q) => [q[0], q[1] + 1.5] as [number, number]), real: false };
  }
}

/** Срез в канвас: на лендинге без интерактива */
function paintSlice(c: HTMLCanvasElement, vol: Volume, plane: Plane, coord: number) {
  const [nx, ny, nz] = vol.dims;
  const [sx, sy, sz] = vol.spacing;
  const w = plane === 'sagittal' ? ny : nx;
  const h = plane === 'axial' ? ny : nz;
  const img = new ImageData(w, h);
  const out = new Uint32Array(img.data.buffer);
  const lo = WL.center - WL.width / 2, k = 255 / WL.width;
  const d = vol.data;
  const kk = Math.max(0, Math.min(nz - 1, Math.floor(coord / sz)));
  for (let r = 0; r < h; r++) for (let q = 0; q < w; q++) {
    let v: number;
    if (plane === 'axial') v = d[kk * nx * ny + r * nx + q];
    else if (plane === 'coronal') v = d[(nz - 1 - r) * nx * ny + Math.floor(coord / sy) * nx + q];
    else v = d[(nz - 1 - r) * nx * ny + q * nx + Math.floor(coord / sx)];
    let g = (v - lo) * k;
    g = g < 0 ? 0 : g > 255 ? 255 : g | 0;
    out[r * w + q] = 0xff000000 | (g << 16) | (g << 8) | g;
  }
  const off = document.createElement('canvas');
  off.width = w; off.height = h;
  off.getContext('2d')!.putImageData(img, 0, 0);
  const dpr = Math.min(devicePixelRatio || 1, 2);
  const W = c.clientWidth, H = c.clientHeight;
  if (!W || !H) return;
  if (c.width !== Math.round(W * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
  const ctx = c.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);
  const mmW = w * (plane === 'sagittal' ? sy : sx), mmH = h * (plane === 'axial' ? sy : sz);
  const s = Math.max(W / mmW, H / mmH) * 1.04;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(off, (W - mmW * s) / 2, (H - mmH * s) / 2, mmW * s, mmH * s);
}

function paintPanorama(c: HTMLCanvasElement, sc: Scene) {
  const p = buildPanorama(sc.vol, sc.arch, sc.real ? 10 : 16);
  if (!p) return;
  const img = new ImageData(p.w, p.h);
  const out = new Uint32Array(img.data.buffer);
  const lo = WL.center - WL.width / 2, k = 255 / WL.width;
  for (let i = 0; i < p.values.length; i++) {
    let g = (p.values[i] - lo) * k;
    g = g < 0 ? 0 : g > 255 ? 255 : g | 0;
    out[i] = 0xff000000 | (g << 16) | (g << 8) | g;
  }
  const off = document.createElement('canvas');
  off.width = p.w; off.height = p.h;
  off.getContext('2d')!.putImageData(img, 0, 0);
  const dpr = Math.min(devicePixelRatio || 1, 2);
  const W = c.clientWidth, H = c.clientHeight;
  if (!W || !H) return;
  c.width = Math.round(W * dpr); c.height = Math.round(H * dpr);
  const ctx = c.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const mmW = p.w * p.step, mmH = p.h * p.sz;
  const s = W / mmW;
  ctx.drawImage(off, 0, H / 2 - (mmH - sc.zOcc) * s, mmW * s, mmH * s);
}

// ---------- Сцена, которой управляет прокрутка ----------
// Отрезки прокрутки: 0 — первый экран, 1 — срезы, 2 — рот, 3 — имена зубов, 4 — панорама
const SEG = [0, 0.12, 0.42, 0.6, 0.82, 1];
/** Ключевые положения камеры по прокрутке */
const KEYS: { p: number; yaw: number; pitch: number; dist: number; open: number }[] = [
  { p: 0, yaw: 0.62, pitch: 0.16, dist: 2.3, open: 0 },
  { p: 0.12, yaw: 1.0, pitch: 0.14, dist: 2.2, open: 0 },
  { p: 0.2, yaw: 1.5, pitch: 0.12, dist: 2.1, open: 0 },
  { p: 0.38, yaw: 1.62, pitch: 0.12, dist: 2.1, open: 0 },
  { p: 0.47, yaw: 0.6, pitch: 0.04, dist: 2.1, open: 0 },
  { p: 0.56, yaw: 0.55, pitch: 0.04, dist: 2.1, open: 0.3 },
  { p: 0.63, yaw: 0.3, pitch: 0.1, dist: 1.7, open: 0.3 },
  { p: 0.79, yaw: -0.3, pitch: 0.12, dist: 1.7, open: 0.3 },
  { p: 0.88, yaw: 0, pitch: 0.1, dist: 2.45, open: 0 },
  { p: 1, yaw: 0, pitch: 0.1, dist: 2.6, open: 0 },
];
function keyAt(p: number) {
  let i = 0;
  while (i < KEYS.length - 2 && p > KEYS[i + 1].p) i++;
  const a = KEYS[i], b = KEYS[i + 1];
  const f = smooth(clamp((p - a.p) / (b.p - a.p)));
  const mix = (x: number, y: number) => x + (y - x) * f;
  return { yaw: mix(a.yaw, b.yaw), pitch: mix(a.pitch, b.pitch), dist: mix(a.dist, b.dist), open: mix(a.open, b.open) };
}
/** Зубы, которые по очереди называет третья глава */
const NAMED = [11, 13, 36];
const BEAM = { from: 0.16, to: 0.37, back: 0.45 };

/** При «меньше движения» прокрутка переключает готовые кадры глав */
const SNAP = [0, 0.34, 0.56, 0.7, 1];
const chapterOf = (p: number) => { let i = 0; while (i < SEG.length - 2 && p >= SEG[i + 1]) i++; return i; };

const stage = $('top');
const chEls = [...document.querySelectorAll<HTMLElement>('.ch')];
const railEls = [...document.querySelectorAll<HTMLElement>('.rail li')];
let words = [...document.querySelectorAll<HTMLElement>('#quoteText .wd')];
let lastTag = 0;

function stageProgress() {
  const r = stage.getBoundingClientRect();
  const total = r.height - innerHeight;
  return total > 0 ? clamp(-r.top / total) : 0;
}

function toothLabel(fdi: number) {
  const k = fdi % 10, q = Math.floor(fdi / 10);
  const kind = t(`fdiN.${k}`);
  const nick = t(`tn.nick.${k}`);
  return {
    name: `${kind.charAt(0).toUpperCase()}${kind.slice(1)}, ${t(`tn.where.${q}`)}`,
    meta: [nick && nick !== `tn.nick.${k}` ? `«${nick}»` : '', t('l.ch.tooth', { n: fdi })].filter(Boolean).join(' · '),
  };
}

async function start() {
  const canvas = $<HTMLCanvasElement>('jaw');
  await new Promise((r) => setTimeout(r, 40));
  const sc = await loadScene();
  const vol = sc.vol;
  const phys: V3 = [0, 1, 2].map((i) => vol.dims[i] * vol.spacing[i]) as V3;
  const renderer = new VolumeRenderer(canvas);
  const ok = renderer.ok;
  const mobile = matchMedia('(max-width: 1020px)').matches;
  if (ok) {
    await renderer.setVolume(vol, mobile ? 'lite' : 'normal');
    renderer.setGlass(sc.real ? 0.5 : 0.8);
    // ось открывания рта — за последними зубами и выше них
    let maxY = -Infinity;
    sc.teeth.forEach((x) => { maxY = Math.max(maxY, x.center[1]); });
    renderer.setHinge(Math.min(phys[1], maxY + 12), Math.min(phys[2], sc.zOcc + 18));
    if (sc.real) renderer.setJaw(0, sc.zOcc);
  } else canvas.hidden = true;

  $('heroLoading').hidden = true;
  document.body.classList.add('ready');
  const pano = $<HTMLCanvasElement>('panoCv');
  paintPanorama(pano, sc);
  const sliceCv = $<HTMLCanvasElement>('sliceCv');

  // перетаскивание поворачивает модель поверх прокрутки (вертикальный жест остаётся прокруткой)
  let userYaw = 0, userPitch = 0, drag: { x: number; y: number } | null = null, dragT = 0;
  canvas.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY }; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag) return;
    userYaw += (e.clientX - drag.x) * 0.008;
    userPitch = clamp(userPitch + (e.clientY - drag.y) * 0.006, -0.6, 0.6);
    drag = { x: e.clientX, y: e.clientY };
    dragT = performance.now();
  });
  const endDrag = () => { drag = null; dragT = performance.now(); };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

  let visible = true;
  new IntersectionObserver(([en]) => { visible = en.isIntersecting; }).observe(stage);

  // заход: луч сверху вниз «проявляет» снимок
  const introStart = performance.now(), INTRO = reduced || !ok ? 0 : 1900;
  let sp = stageProgress(), spin = 0, lastT = performance.now(), lastSliceZ = -1, lastPose = '', curCh = -1;
  const beamEl = $('beam'), beamMm = $('beamMm'), ruler = document.querySelector<HTMLElement>('.ruler')!, mark = $('rulerMark');
  const tag = $('toothTag'), pin = stage.querySelector<HTMLElement>('.stage-pin')!;
  const zStop = clamp((sc.zOcc + 1.5) / phys[2], 0.05, 0.95);

  const frame = (now: number) => {
    requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - lastT) / 1000);
    lastT = now;
    const target = stageProgress();
    if (reduced) sp = SNAP[chapterOf(target)];
    else sp += (target - sp) * (1 - Math.pow(0.0008, dt)); // мягкий догон прокрутки
    const p = sp;

    // главы и рельс
    const ch = reduced ? chapterOf(target) : p < 0.065 ? 0 : chapterOf(p + 0.02);
    if (ch !== curCh) {
      curCh = ch;
      chEls.forEach((el, i) => el.classList.toggle('on', i === ch && (i !== 0 || p < 0.065 || reduced)));
      railEls.forEach((el, i) => el.classList.toggle('on', i === ch));
    }
    pin.style.setProperty('--hint-o', String(clamp(1 - p * 25)));
    hd.classList.toggle('scrolled', scrollY > 10);

    if (!visible || !ok) return;

    // поза камеры: прокрутка + перетаскивание + лёгкое вращение на первом экране
    const k = keyAt(p);
    const idle = !reduced && p < 0.03 && !drag;
    if (idle) spin += dt * 0.16;
    else spin = Math.atan2(Math.sin(spin), Math.cos(spin)) * Math.pow(0.02, dt);
    if (!drag && now - dragT > 2500) { userYaw *= Math.pow(0.25, dt); userPitch *= Math.pow(0.25, dt); }
    const intro = INTRO ? clamp((now - introStart) / INTRO) : 1;
    // срез: луч идёт сверху до линии смыкания, потом снимок снова целый
    const down = smooth(clamp((p - BEAM.from) / (BEAM.to - BEAM.from)));
    const up = smooth(clamp((p - BEAM.to - 0.015) / (BEAM.back - BEAM.to - 0.015)));
    const cut = 1 - down * (1 - zStop) * (1 - up);
    const introMin = 1 - smooth(intro);
    const pose = { yaw: k.yaw + spin + userYaw, pitch: k.pitch + userPitch, dist: k.dist + (1 - smooth(intro)) * 0.25, target: sc.center ?? null, open: k.open };
    const key = [pose.yaw, pose.pitch, pose.dist, pose.open, cut, introMin].map((x) => x.toFixed(4)).join();
    if (key !== lastPose) {
      lastPose = key;
      renderer.autoRotate = idle; // качество «вращения», а не «перетаскивания»
      renderer.pose(pose);
      renderer.setClip({ min: [0, 0, introMin * 0.999], max: [1, 1, Math.max(cut, introMin + 0.001)] });
    }

    // луч: при заходе и в главе срезов
    const beamOn = intro < 1 ? 1 - smooth(clamp((intro - 0.85) / 0.15)) : clamp((p - BEAM.from + 0.02) / 0.03) * (1 - clamp((p - BEAM.to) / 0.03));
    const zBeam = (intro < 1 ? 1 - smooth(intro) : cut) * phys[2];
    pin.style.setProperty('--beam-o', beamOn.toFixed(3));
    if (beamOn > 0.01 && sc.center) {
      const pr = renderer.project([sc.center[0], sc.center[1], zBeam]);
      if (pr) {
        const y = pr.y + canvas.offsetTop;
        beamEl.style.setProperty('--beam-y', `${y.toFixed(1)}px`);
        const rt = ruler.offsetTop;
        mark.style.top = `${clamp(y - rt, 0, ruler.offsetHeight).toFixed(1)}px`;
      }
      beamMm.textContent = `${zBeam.toFixed(1)} ${t('mm')}`;
    }
    // карточка среза
    const sliceO = intro < 1 ? 0 : beamOn;
    pin.style.setProperty('--slice-o', sliceO.toFixed(3));
    if (sliceO > 0.01 && Math.abs(zBeam - lastSliceZ) > vol.spacing[2] * 0.5) {
      lastSliceZ = zBeam;
      paintSlice(sliceCv, vol, 'axial', Math.min(zBeam, phys[2] - vol.spacing[2]));
      $('sliceN').textContent = t('l.ch.slice', { n: Math.max(1, Math.round(zBeam / vol.spacing[2])), total: vol.dims[2] });
      $('sliceZ').textContent = `${zBeam.toFixed(1)} ${t('mm')}`;
    }

    // имена зубов: по очереди подсвечиваем три зуба
    const nameT = (p - SEG[3]) / (SEG[4] - SEG[3]);
    const inNames = nameT >= 0 && nameT < 1;
    const fdi = inNames ? NAMED[Math.min(NAMED.length - 1, Math.floor(nameT * NAMED.length))] : 0;
    const info = fdi ? sc.teeth.get(fdi) : undefined;
    if (fdi !== lastTag) {
      lastTag = fdi;
      renderer.setSelId(info && sc.real ? fdi : 0);
      if (info) { const l = toothLabel(fdi); $('tagName').textContent = l.name; $('tagMeta').textContent = l.meta; }
    }
    if (info) {
      const pr = renderer.project(info.crown, sc.real ? fdi : 0);
      if (pr) {
        const tx = pr.x + canvas.offsetLeft;
        const tw = tag.offsetWidth, vw = document.documentElement.clientWidth;
        const left = tx - tw - 44 >= 12, right = tx + tw + 44 <= vw - 24;
        const up = !left && !right;
        tag.classList.toggle('flip', !left && right);
        tag.classList.toggle('up', up);
        const ux = up ? Math.min(Math.max(tx, tw / 2 + 12), vw - tw / 2 - 24) : tx;
        tag.style.setProperty('--tx', ux.toFixed(1) + 'px');
        tag.style.setProperty('--ty', `${(pr.y + canvas.offsetTop).toFixed(1)}px`);
      }
      tag.style.setProperty('--tag-o', '1');
    } else tag.style.setProperty('--tag-o', '0');

    // панорама вместо модели
    const pn = reduced ? (ch === 4 ? 1 : 0) : smooth(clamp((p - 0.85) / 0.12));
    pin.style.setProperty('--pano', pn.toFixed(3));
    canvas.style.setProperty('--jaw-o', (1 - pn * 0.92).toFixed(3));
  };
  requestAnimationFrame(frame);

  let rt = 0;
  addEventListener('resize', () => { clearTimeout(rt); rt = window.setTimeout(() => { paintPanorama(pano, sc); lastSliceZ = -1; }, 150); });
}

// ---------- Прокрутка: линия шагов и слова цитаты ----------
const stepsWrap = document.querySelector<HTMLElement>('.steps-wrap')!;
const stepsLine = $('stepsLine');
const stepLis = [...document.querySelectorAll<HTMLElement>('.steps li')];
const quote = $('quoteText');
function onScroll() {
  const vh = innerHeight;
  const r = stepsWrap.getBoundingClientRect();
  const sp = reduced ? (r.top < vh * 0.8 ? 1 : 0) : clamp((vh * 0.78 - r.top) / (r.height * 0.9));
  stepsLine.parentElement!.style.setProperty('--p', sp.toFixed(3));
  stepLis.forEach((li, i) => li.classList.toggle('lit', sp >= i / (stepLis.length - 1) - 0.02));
  const q = quote.getBoundingClientRect();
  const qp = reduced ? 1 : clamp((vh * 0.82 - q.top) / (q.height + vh * 0.25));
  const n = Math.round(qp * words.length);
  words.forEach((w, i) => w.classList.toggle('lit', i < n));
  hd.classList.toggle('scrolled', scrollY > 10);
}
addEventListener('scroll', onScroll, { passive: true });
onScroll();

start();
