import '@fontsource-variable/golos-text';
import '@fontsource-variable/unbounded';
import '../styles/base.css';
import '../styles/landing.css';
import { initI18n, onLang, t } from '../shared/i18n';
import { initPwa } from '../shared/pwa';
import { makePhantom } from '../viewer/phantom';
import { VolumeRenderer, anchors } from '../viewer/render3d';
import { buildPanorama } from '../viewer/panorama';
import { loadSample, SAMPLE_LITE, teethFromLabels, archFromTeeth } from '../viewer/sample';
import type { Plane, Volume } from '../viewer/volume';

initI18n();
initPwa();

const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
let WL = { center: 700, width: 3000 };

/** Что показываем на лендинге: настоящий снимок (облегчённый) или запасная синтетическая модель */
interface Scene { vol: Volume; tooth: [number, number, number]; zOcc: number; arch: [number, number][]; real: boolean; center?: [number, number, number] }

async function loadScene(): Promise<Scene> {
  try {
    const vol = await loadSample(SAMPLE_LITE);
    const { teeth, zOcc } = teethFromLabels(vol);
    const t = teeth.get(36) ?? teeth.get(46) ?? [...teeth.values()][0];
    const arch = archFromTeeth(teeth);
    if (!t || zOcc === null || arch.length < 4) throw new Error('labels');
    const a = anchors(vol);
    const lo = a.soft - (a.bone - a.soft), hi = a.enamel + (a.enamel - a.dentin) * 0.3;
    WL = { center: (lo + hi) / 2, width: hi - lo };
    // камеру наводим на середину зубного ряда, а не на центр всего объёма
    const all = [...teeth.values()];
    const center = [0, 1, 2].map((i) => all.reduce((s, x) => s + x.center[i], 0) / all.length) as [number, number, number];
    return { vol, tooth: t.center, zOcc, arch, real: true, center };
  } catch (e) {
    console.warn('демо-снимок не загрузился, показываю модель', e);
    const ph = await makePhantom('lite');
    return { vol: ph, tooth: ph.teeth.find((x) => x.fdi === 36)!.pos as [number, number, number], zOcc: 35, arch: ph.arch.lower.map((q) => [q[0], q[1] + 1.5] as [number, number]), real: false };
  }
}

/** Срез фантома в канвас (без интерактива — на лендинге колесо листает страницу) */
function paintSlice(c: HTMLCanvasElement, ph: Volume, plane: Plane, coord: number, level?: number) {
  const [nx, ny, nz] = ph.dims;
  const [sx, sy, sz] = ph.spacing;
  const w = plane === 'sagittal' ? ny : nx;
  const h = plane === 'axial' ? ny : nz;
  const img = new ImageData(w, h);
  const out = new Uint32Array(img.data.buffer);
  const lo = WL.center - WL.width / 2, k = 255 / WL.width;
  const d = ph.data;
  for (let r = 0; r < h; r++) for (let q = 0; q < w; q++) {
    let v: number;
    if (plane === 'axial') v = d[Math.floor(coord / sz) * nx * ny + r * nx + q];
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
  c.width = Math.round(W * dpr); c.height = Math.round(H * dpr);
  const ctx = c.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const mmW = w * (plane === 'sagittal' ? sy : sx), mmH = h * (plane === 'axial' ? sy : sz);
  const s = Math.max(W / mmW, H / mmH) * 1.06;
  const ox = (W - mmW * s) / 2, oy = (H - mmH * s) / 2;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(off, ox, oy, mmW * s, mmH * s);
  // линия уровня аксиального среза
  if (level !== undefined && plane !== 'axial') {
    const y = oy + (nz * sz - level) * s;
    ctx.strokeStyle = 'rgba(226,52,63,.9)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(0, y + 0.5); ctx.lineTo(W, y + 0.5); ctx.stroke();
  }
}

function paintPanorama(c: HTMLCanvasElement, sc: Scene) {
  const p = buildPanorama(sc.vol, sc.arch, sc.real ? 10 : 16);
  if (!p) return;
  // обрезаем по высоте: от подбородка до пазух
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
  c.width = Math.round(W * dpr); c.height = Math.round(H * dpr);
  const ctx = c.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const mmW = p.w * p.step, mmH = p.h * p.sz;
  // вся ширина дуги, по высоте — центр на линии смыкания зубов
  const s = W / mmW;
  const ox = 0, oy = H / 2 - (mmH - sc.zOcc) * s;
  ctx.drawImage(off, ox, oy, mmW * s, mmH * s);
}

async function start() {
  const hero = document.getElementById('hero3d') as HTMLCanvasElement;
  await new Promise((r) => setTimeout(r, 60)); // дать странице отрисоваться
  const sc = await loadScene();
  const ph = sc.vol;
  document.body.classList.toggle('demo-real', sc.real);
  const renderer = new VolumeRenderer(hero);
  const loading = document.getElementById('heroLoading')!;
  if (renderer.ok) {
    await renderer.setVolume(ph, 'normal');
    if (sc.real) renderer.setGlass(0.55);
    renderer.yaw = 0.62; renderer.pitch = 0.16; renderer.dist = sc.real ? 1.95 : 2.05;
    if (sc.center) renderer.focus(sc.center, 1.95);
    renderer.autoRotate = !reduced;
    renderer.invalidate();
    let drag: { x: number; y: number } | null = null;
    hero.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY }; hero.setPointerCapture(e.pointerId); renderer.autoRotate = false; });
    hero.addEventListener('pointermove', (e) => { if (drag) { renderer.orbit(e.clientX - drag.x, e.clientY - drag.y); drag = { x: e.clientX, y: e.clientY }; } });
    hero.addEventListener('pointerup', () => { drag = null; });
    // не тратим видеокарту, когда героя не видно
    new IntersectionObserver(([en]) => { renderer.autoRotate = en.isIntersecting && !reduced && !drag; }).observe(hero);
  }
  loading.hidden = true;
  hero.closest('.film')!.classList.add('ready');

  const films = Array.from(document.querySelectorAll<HTMLCanvasElement>('[data-film]'));
  const tooth = sc.tooth;
  const zOcc = sc.zOcc;
  let level = zOcc - 4;
  const draw = () => {
    for (const c of films) {
      const plane = c.dataset.film as Plane;
      const coord = plane === 'axial' ? level : plane === 'coronal' ? tooth[1] : tooth[0];
      paintSlice(c, ph, plane, coord, level);
    }
  };
  draw();
  document.querySelectorAll('.film-small').forEach((f) => f.classList.add('ready'));
  const pano = document.getElementById('panoFilm') as HTMLCanvasElement;
  paintPanorama(pano, sc);
  pano.closest('.film')!.classList.add('ready');

  // Единственное «живое» движение: аксиальный срез медленно проходит через зубы
  if (!reduced) {
    let visible = true;
    new IntersectionObserver(([en]) => { visible = en.isIntersecting; }).observe(films[0]);
    let t0 = performance.now(), last = 0;
    const tick = (now: number) => {
      requestAnimationFrame(tick);
      if (!visible || now - last < 80) return;
      last = now;
      level = zOcc + Math.sin((now - t0) / 2600) * 15;
      draw();
    };
    requestAnimationFrame(tick);
    void t0;
  }
  let rt = 0;
  addEventListener('resize', () => { clearTimeout(rt); rt = window.setTimeout(() => { draw(); paintPanorama(pano, sc); }, 120); });
}

onLang(() => { /* тексты обновляет applyI18n */ void t; });
start();
