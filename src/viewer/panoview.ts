// Окно панорамы + лента поперечных срезов.
import type { Viewer } from './core';
import { buildPanorama, crossSection, type PanoramaImage } from './panorama';
import { t } from '../shared/i18n';

function paint(ctx: CanvasRenderingContext2D, values: Float32Array, w: number, h: number, v: Viewer, cache: { img?: ImageData; off?: HTMLCanvasElement }) {
  if (!cache.img || cache.img.width !== w || cache.img.height !== h) {
    cache.img = new ImageData(w, h);
    cache.off = document.createElement('canvas');
    cache.off.width = w; cache.off.height = h;
  }
  const out = new Uint32Array(cache.img.data.buffer);
  const lo = v.wl.center - v.wl.width / 2;
  const k = 255 / v.wl.width;
  for (let i = 0; i < values.length; i++) {
    let g = (values[i] - lo) * k;
    g = g < 0 ? 0 : g > 255 ? 255 : g | 0;
    if (v.invert) g = 255 - g;
    out[i] = 0xff000000 | (g << 16) | (g << 8) | g;
  }
  cache.off!.getContext('2d')!.putImageData(cache.img, 0, 0);
  return cache.off!;
}

function fitCanvas(c: HTMLCanvasElement) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const W = c.clientWidth, H = c.clientHeight;
  if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) {
    c.width = Math.round(W * dpr); c.height = Math.round(H * dpr);
  }
  const ctx = c.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, W, H };
}

export class PanoView {
  pano: PanoramaImage | null = null;
  selected = -1;
  private cache = {};
  private timer = 0;
  private pending = false;
  private crossCanvases: HTMLCanvasElement[] = [];
  private crossCache: object[] = [];
  readonly offsets = [-4, -2, 0, 2, 4]; // мм вдоль дуги

  constructor(private canvas: HTMLCanvasElement, private strip: HTMLElement, private v: Viewer, private onInfo: (has: boolean) => void) {
    v.on('arch', () => this.schedule());
    v.on('volume', () => { this.pano = null; this.selected = -1; this.schedule(); });
    v.on('wl', () => this.request());
    v.on('display', () => this.request());
    v.on('cursor', () => this.request());
    new ResizeObserver(() => this.request()).observe(canvas);
    new ResizeObserver(() => this.request()).observe(strip);
    for (let i = 0; i < this.offsets.length; i++) {
      const fig = document.createElement('div');
      fig.className = 'cross';
      const c = document.createElement('canvas');
      const lab = document.createElement('span');
      lab.className = 'cross-label';
      fig.append(c, lab);
      strip.appendChild(fig);
      this.crossCanvases.push(c);
      this.crossCache.push({});
    }
    this.bind();
  }

  schedule() {
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.rebuild(), 60);
  }
  rebuild() {
    const vol = this.v.vol;
    this.pano = vol ? buildPanorama(vol, this.v.arch, this.v.archThickness) : null;
    if (this.pano && (this.selected < 0 || this.selected >= this.pano.w)) this.selected = Math.floor(this.pano.w / 2);
    this.onInfo(!!this.pano);
    this.request();
  }
  request() {
    if (this.pending) return;
    this.pending = true;
    requestAnimationFrame(() => { this.pending = false; this.render(); });
  }

  private layout() {
    const p = this.pano!;
    const W = this.canvas.clientWidth, H = this.canvas.clientHeight;
    const mmW = p.w * p.step, mmH = p.h * p.sz;
    const scale = Math.min(W / mmW, (H - 44) / mmH) * 0.96;
    const ox = (W - mmW * scale) / 2, oy = (H - 44 - mmH * scale) / 2 + 4;
    return { scale, ox, oy, mmW, mmH };
  }

  render() {
    const { ctx, W, H } = fitCanvas(this.canvas);
    ctx.fillStyle = '#05090c';
    ctx.fillRect(0, 0, W, H);
    if (!this.pano || !this.v.vol) { this.renderCross(); return; }
    const p = this.pano;
    const img = paint(ctx, p.values, p.w, p.h, this.v, this.cache);
    const { scale, ox, oy, mmW, mmH } = this.layout();
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(img, ox, oy, mmW * scale, mmH * scale);
    // положение выбранного поперечного среза
    const x = ox + this.selected * p.step * scale;
    ctx.strokeStyle = 'rgba(127,216,232,.9)';
    ctx.lineWidth = 1;
    for (const o of this.offsets) {
      const xx = x + o * scale;
      ctx.globalAlpha = o === 0 ? 0.95 : 0.35;
      ctx.beginPath(); ctx.moveTo(xx + 0.5, oy); ctx.lineTo(xx + 0.5, oy + mmH * scale); ctx.stroke();
    }
    ctx.globalAlpha = 1;
    // уровень аксиального среза
    const Hz = this.v.vol.dims[2] * this.v.vol.spacing[2];
    const y = oy + (Hz - this.v.cursor[2]) * scale;
    ctx.strokeStyle = 'rgba(226,52,63,.8)';
    ctx.beginPath(); ctx.moveTo(ox, y + 0.5); ctx.lineTo(ox + mmW * scale, y + 0.5); ctx.stroke();
    ctx.fillStyle = 'rgba(214,226,232,.55)';
    ctx.font = '600 11px "Golos Text Variable", system-ui';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left'; ctx.fillText('R', ox + 6, oy + 14);
    ctx.textAlign = 'right'; ctx.fillText('L', ox + mmW * scale - 6, oy + 14);
    this.renderCross();
  }

  private renderCross() {
    const vol = this.v.vol;
    this.crossCanvases.forEach((c, i) => {
      const { ctx, W, H } = fitCanvas(c);
      ctx.fillStyle = '#05090c';
      ctx.fillRect(0, 0, W, H);
      const label = c.nextElementSibling as HTMLElement;
      if (!this.pano || !vol) { label.textContent = ''; return; }
      const p = this.pano;
      const idx = Math.round(this.selected + this.offsets[i] / p.step);
      const a = p.arc[Math.max(0, Math.min(p.arc.length - 1, idx))];
      const cs = crossSection(vol, a);
      const img = paint(ctx, cs.values, cs.w, cs.h, this.v, this.crossCache[i] as { img?: ImageData; off?: HTMLCanvasElement });
      const mmW = cs.w * cs.step, mmH = cs.h * cs.sz;
      const scale = Math.min(W / mmW, H / mmH);
      const ox = (W - mmW * scale) / 2, oy = (H - mmH * scale) / 2;
      ctx.drawImage(img, ox, oy, mmW * scale, mmH * scale);
      // ось дуги
      ctx.strokeStyle = 'rgba(127,216,232,.35)';
      ctx.setLineDash([3, 3]);
      ctx.beginPath(); ctx.moveTo(W / 2 + 0.5, oy); ctx.lineTo(W / 2 + 0.5, oy + mmH * scale); ctx.stroke();
      ctx.setLineDash([]);
      label.textContent = `${this.offsets[i] > 0 ? '+' : ''}${this.offsets[i]} ${t('mm')}`;
    });
  }

  private bind() {
    let down = false;
    const pick = (e: PointerEvent) => {
      if (!this.pano || !this.v.vol) return;
      const r = this.canvas.getBoundingClientRect();
      const { scale, ox, oy, mmH } = this.layout();
      const p = this.pano;
      const col = Math.round((e.clientX - r.left - ox) / scale / p.step);
      const zmm = mmH - (e.clientY - r.top - oy) / scale;
      this.selected = Math.max(0, Math.min(p.w - 1, col));
      const a = p.arc[this.selected];
      this.v.setCursor([a.p[0], a.p[1], Math.max(0, Math.min(mmH, zmm))]);
    };
    this.canvas.addEventListener('pointerdown', (e) => { down = true; this.canvas.setPointerCapture(e.pointerId); pick(e); });
    this.canvas.addEventListener('pointermove', (e) => { if (down) pick(e); });
    this.canvas.addEventListener('pointerup', () => { down = false; });
    this.canvas.addEventListener('wheel', (e) => {
      if (!this.pano) return;
      e.preventDefault();
      this.selected = Math.max(0, Math.min(this.pano.w - 1, this.selected + Math.sign(e.deltaY) * Math.round(1 / this.pano.step)));
      const a = this.pano.arc[this.selected];
      this.v.setCursor([a.p[0], a.p[1], this.v.cursor[2]]);
    }, { passive: false });
  }

  snapshot(): string | null {
    if (!this.pano) return null;
    this.render();
    return this.canvas.toDataURL('image/png');
  }
}
