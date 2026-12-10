// Окно среза (MPR): аксиальный / корональный / сагиттальный.
// Рисуем срез через LUT в ImageData, сверху — перекрестие, измерения, дуга.
import type { Plane } from './volume';
import type { Measurement, Pt, Viewer } from './core';
import { uid } from './core';
import { catmullRom } from './panorama';
import { t } from '../shared/i18n';

export const PLANE_COLOR: Record<Plane, string> = {
  axial: '#E2343F', // красный — как на флаге
  coronal: '#3FBF7F',
  sagittal: '#F2B705', // золото солнца
};
const MEASURE = '#7FD8E8';

interface Geo { w: number; h: number; su: number; sv: number; uMm: number; vMm: number }

export class SliceView {
  readonly ctx: CanvasRenderingContext2D;
  private img: ImageData | null = null;
  private off = document.createElement('canvas');
  private offCtx = this.off.getContext('2d')!;
  private lut: Uint8ClampedArray | null = null;
  private lutKey = '';
  zoom = 1;
  panX = 0;
  panY = 0;
  private pending = false;
  private draft: { type: 'ruler' | 'angle'; pts: Pt[] } | null = null;
  private hover: Pt | null = null;
  private dragArch = -1;

  constructor(readonly canvas: HTMLCanvasElement, readonly plane: Plane, readonly v: Viewer) {
    this.ctx = canvas.getContext('2d')!;
    const req = () => this.request();
    for (const ev of ['volume', 'cursor', 'wl', 'measure', 'arch', 'display', 'notes'] as const) v.on(ev, req);
    v.on('volume', () => { this.zoom = 1; this.panX = 0; this.panY = 0; });
    new ResizeObserver(req).observe(canvas);
    this.bind();
  }

  request() {
    if (this.pending) return;
    this.pending = true;
    requestAnimationFrame(() => { this.pending = false; this.render(); });
  }

  // ---------- Геометрия плоскости ----------
  geo(): Geo {
    const vol = this.v.vol!;
    const [nx, ny, nz] = vol.dims;
    const [sx, sy, sz] = vol.spacing;
    if (this.plane === 'axial') return { w: nx, h: ny, su: sx, sv: sy, uMm: nx * sx, vMm: ny * sy };
    if (this.plane === 'coronal') return { w: nx, h: nz, su: sx, sv: sz, uMm: nx * sx, vMm: nz * sz };
    return { w: ny, h: nz, su: sy, sv: sz, uMm: ny * sy, vMm: nz * sz };
  }
  private layout() {
    const g = this.geo();
    const W = this.canvas.clientWidth, H = this.canvas.clientHeight;
    const fit = Math.min(W / g.uMm, H / g.vMm) * 0.94;
    const scale = fit * this.zoom;
    const ox = (W - g.uMm * scale) / 2 + this.panX;
    const oy = (H - g.vMm * scale) / 2 + this.panY;
    return { g, W, H, scale, ox, oy };
  }
  toPlane(sx: number, sy: number): Pt {
    const { scale, ox, oy } = this.layout();
    return [(sx - ox) / scale, (sy - oy) / scale];
  }
  toScreen(p: Pt): Pt {
    const { scale, ox, oy } = this.layout();
    return [ox + p[0] * scale, oy + p[1] * scale];
  }
  /** Плоскость (u,v) → точка мира (мм) на текущем срезе */
  toWorld(p: Pt): [number, number, number] {
    const c = this.v.cursor;
    const Hz = this.v.vol!.dims[2] * this.v.vol!.spacing[2];
    if (this.plane === 'axial') return [p[0], p[1], c[2]];
    if (this.plane === 'coronal') return [p[0], c[1], Hz - p[1]];
    return [c[0], p[0], Hz - p[1]];
  }
  /** Мир → плоскость */
  fromWorld(w: [number, number, number]): Pt {
    const Hz = this.v.vol!.dims[2] * this.v.vol!.spacing[2];
    if (this.plane === 'axial') return [w[0], w[1]];
    if (this.plane === 'coronal') return [w[0], Hz - w[2]];
    return [w[1], Hz - w[2]];
  }
  private worldSliceCoord(w: [number, number, number]) {
    return this.plane === 'axial' ? w[2] : this.plane === 'coronal' ? w[1] : w[0];
  }

  // ---------- Рендер ----------
  private buildLut() {
    const vol = this.v.vol!;
    const { center, width } = this.v.wl;
    const key = `${vol.min}:${vol.max}:${center}:${width}:${this.v.invert}`;
    if (key === this.lutKey && this.lut) return this.lut;
    const n = vol.max - vol.min + 1;
    const lut = new Uint8ClampedArray(n);
    const lo = center - width / 2;
    for (let i = 0; i < n; i++) {
      let g = ((vol.min + i - lo) / width) * 255;
      if (this.v.invert) g = 255 - g;
      lut[i] = g;
    }
    this.lut = lut;
    this.lutKey = key;
    return lut;
  }

  private fillImage() {
    const vol = this.v.vol!;
    const g = this.geo();
    if (!this.img || this.img.width !== g.w || this.img.height !== g.h) {
      this.img = new ImageData(g.w, g.h);
      this.off.width = g.w;
      this.off.height = g.h;
    }
    const lut = this.buildLut();
    const out = new Uint32Array(this.img.data.buffer);
    const d = vol.data;
    const [nx, ny, nz] = vol.dims;
    const min = vol.min;
    const s = this.v.sliceIndex(this.plane);
    if (this.plane === 'axial') {
      const base = s * nx * ny;
      for (let p = 0; p < nx * ny; p++) {
        const q = lut[d[base + p] - min];
        out[p] = 0xff000000 | (q << 16) | (q << 8) | q;
      }
    } else if (this.plane === 'coronal') {
      for (let r = 0; r < nz; r++) {
        const k = nz - 1 - r;
        const base = k * nx * ny + s * nx;
        const ob = r * nx;
        for (let i = 0; i < nx; i++) {
          const q = lut[d[base + i] - min];
          out[ob + i] = 0xff000000 | (q << 16) | (q << 8) | q;
        }
      }
    } else {
      for (let r = 0; r < nz; r++) {
        const k = nz - 1 - r;
        const base = k * nx * ny + s;
        const ob = r * ny;
        for (let j = 0; j < ny; j++) {
          const q = lut[d[base + j * nx] - min];
          out[ob + j] = 0xff000000 | (q << 16) | (q << 8) | q;
        }
      }
    }
    this.offCtx.putImageData(this.img, 0, 0);
  }

  render() {
    const c = this.canvas;
    const ctx = this.ctx;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = c.clientWidth, H = c.clientHeight;
    if (!W || !H) return;
    if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) {
      c.width = Math.round(W * dpr);
      c.height = Math.round(H * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#05090c';
    ctx.fillRect(0, 0, W, H);
    if (!this.v.vol) return;
    this.fillImage();
    const { g, scale, ox, oy } = this.layout();
    ctx.imageSmoothingEnabled = this.v.smooth;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(this.off, ox, oy, g.uMm * scale, g.vMm * scale);
    this.drawOverlay();
  }

  private drawOverlay() {
    const ctx = this.ctx;
    const vol = this.v.vol!;
    const { g, W, H, scale } = this.layout();
    const cur = this.fromWorld(this.v.cursor);
    const [cx, cy] = this.toScreen(cur);

    // Перекрестие: вертикальная и горизонтальная линии цвета «чужих» плоскостей
    const vertPlane: Plane = this.plane === 'sagittal' ? 'coronal' : 'sagittal';
    const horPlane: Plane = this.plane === 'axial' ? 'coronal' : 'axial';
    const gap = 14;
    ctx.lineWidth = 1;
    ctx.globalAlpha = 0.85;
    ctx.strokeStyle = PLANE_COLOR[vertPlane];
    ctx.beginPath();
    ctx.moveTo(cx + 0.5, 0); ctx.lineTo(cx + 0.5, cy - gap);
    ctx.moveTo(cx + 0.5, cy + gap); ctx.lineTo(cx + 0.5, H);
    ctx.stroke();
    ctx.strokeStyle = PLANE_COLOR[horPlane];
    ctx.beginPath();
    ctx.moveTo(0, cy + 0.5); ctx.lineTo(cx - gap, cy + 0.5);
    ctx.moveTo(cx + gap, cy + 0.5); ctx.lineTo(W, cy + 0.5);
    ctx.stroke();
    ctx.globalAlpha = 1;

    // Дуга для панорамы (только на аксиальном)
    if (this.plane === 'axial' && this.v.arch.length) this.drawArch();

    // Заметки по зубам рядом с текущим срезом
    const sc = this.worldSliceCoord(this.v.cursor);
    for (const n of this.v.notes.values()) {
      if (!n.pos) continue;
      if (Math.abs(this.worldSliceCoord(n.pos) - sc) > 3) continue;
      const [px, py] = this.toScreen(this.fromWorld(n.pos));
      ctx.fillStyle = '#F2B705';
      ctx.beginPath(); ctx.arc(px, py, 9, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#10181f';
      ctx.font = '600 9px "Golos Text Variable", system-ui';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(String(n.fdi), px, py + 0.5);
    }

    // Измерения
    const slice = this.v.sliceIndex(this.plane);
    for (const m of this.v.measurements) {
      if (m.plane !== this.plane || m.slice !== slice) continue;
      this.drawMeasure(m.type, m.pts);
    }
    if (this.draft) {
      const pts = [...this.draft.pts];
      if (this.hover && (this.draft.type === 'angle' ? pts.length < 3 : pts.length < 2)) pts.push(this.hover);
      this.drawMeasure(this.draft.type, pts);
    }

    // Подписи ориентации
    const o = { axial: ['R', 'L', 'A', 'P'], coronal: ['R', 'L', 'S', 'I'], sagittal: ['A', 'P', 'S', 'I'] }[this.plane];
    ctx.font = '600 11px "Golos Text Variable", system-ui';
    ctx.fillStyle = 'rgba(214,226,232,.55)';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left'; ctx.fillText(o[0], 10, H / 2);
    ctx.textAlign = 'right'; ctx.fillText(o[1], W - 10, H / 2);
    ctx.textAlign = 'center'; ctx.fillText(o[2], W / 2, 14); ctx.fillText(o[3], W / 2, H - 12);

    // Линейка масштаба
    const target = 80 / scale; // мм на ~80 px
    const nice = [1, 2, 5, 10, 20, 50, 100].find((x) => x >= target) ?? 100;
    const len = nice * scale;
    ctx.strokeStyle = 'rgba(214,226,232,.6)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(12, H - 30); ctx.lineTo(12, H - 26); ctx.lineTo(12 + len, H - 26); ctx.lineTo(12 + len, H - 30);
    ctx.stroke();
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(214,226,232,.7)';
    ctx.font = '500 10px "Golos Text Variable", system-ui';
    ctx.fillText(`${nice} ${t('mm')}`, 12, H - 40);
    void g; void vol;
  }

  private drawArch() {
    const ctx = this.ctx;
    const pts = this.v.arch;
    const curve = pts.length >= 2 ? catmullRom(pts, 16) : pts;
    ctx.save();
    ctx.strokeStyle = 'rgba(127,216,232,.95)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    curve.forEach((p, i) => {
      const [x, y] = this.toScreen(p);
      if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
    });
    ctx.stroke();
    // толщина слоя панорамы — пунктир по обе стороны
    if (curve.length > 2) {
      ctx.setLineDash([3, 4]);
      ctx.strokeStyle = 'rgba(127,216,232,.35)';
      for (const side of [-1, 1]) {
        ctx.beginPath();
        curve.forEach((p, i) => {
          const a = curve[Math.max(0, i - 1)], b = curve[Math.min(curve.length - 1, i + 1)];
          const tx = b[0] - a[0], ty = b[1] - a[1];
          const l = Math.hypot(tx, ty) || 1;
          const q: Pt = [p[0] + (-ty / l) * side * this.v.archThickness / 2, p[1] + (tx / l) * side * this.v.archThickness / 2];
          const [x, y] = this.toScreen(q);
          if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
        });
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }
    for (const p of pts) {
      const [x, y] = this.toScreen(p);
      ctx.fillStyle = '#0b1419';
      ctx.strokeStyle = '#7FD8E8';
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(x, y, 4.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }
    ctx.restore();
  }

  private drawMeasure(type: 'ruler' | 'angle', pts: Pt[]) {
    const ctx = this.ctx;
    if (!pts.length) return;
    const sp = pts.map((p) => this.toScreen(p));
    ctx.save();
    ctx.strokeStyle = MEASURE;
    ctx.fillStyle = MEASURE;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    sp.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.stroke();
    for (const [x, y] of sp) { ctx.beginPath(); ctx.arc(x, y, 3, 0, Math.PI * 2); ctx.fill(); }
    let label = '';
    let at: Pt = sp[sp.length - 1];
    if (type === 'ruler' && pts.length === 2) {
      label = `${Math.hypot(pts[1][0] - pts[0][0], pts[1][1] - pts[0][1]).toFixed(1)} ${t('mm')}`;
      at = [(sp[0][0] + sp[1][0]) / 2, (sp[0][1] + sp[1][1]) / 2];
    } else if (type === 'angle' && pts.length === 3) {
      const a = Math.atan2(pts[0][1] - pts[1][1], pts[0][0] - pts[1][0]);
      const b = Math.atan2(pts[2][1] - pts[1][1], pts[2][0] - pts[1][0]);
      let deg = Math.abs(((a - b) * 180) / Math.PI);
      if (deg > 180) deg = 360 - deg;
      label = `${deg.toFixed(1)}°`;
      at = sp[1];
    }
    if (label) {
      ctx.font = '600 11px "Golos Text Variable", system-ui';
      const w = ctx.measureText(label).width + 12;
      ctx.fillStyle = 'rgba(8,14,18,.85)';
      ctx.beginPath();
      ctx.roundRect(at[0] + 8, at[1] - 22, w, 18, 4);
      ctx.fill();
      ctx.fillStyle = MEASURE;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, at[0] + 14, at[1] - 13);
    }
    ctx.restore();
  }

  // ---------- Взаимодействие ----------
  private bind() {
    const c = this.canvas;
    let drag: { kind: 'tool' | 'wl' | 'pan' | 'cursor'; x: number; y: number; wl0?: { center: number; width: number } } | null = null;

    // Пальцы: один — как мышь (выбранный инструмент), два — щипок приближает, движение сдвигает.
    // Если второй палец пришёл вскоре после первого, действие первого (перекрестие, контраст,
    // точка дуги или угла) отменяется: человек хотел приблизить, а не поставить точку.
    const touches = new Map<number, { x: number; y: number }>();
    let pinch: { ids: [number, number]; d0: number; zoom0: number; anchor: Pt } | null = null;
    let undo: { fn: () => void; t: number } | null = null;
    const touchUndo = (e: PointerEvent, fn: () => void) => { if (e.pointerType === 'touch') undo = { t: performance.now(), fn }; };
    const mid = (ids: number[]) => {
      const a = ids.map((id) => touches.get(id)!);
      return { x: (a[0].x + a[1].x) / 2, y: (a[0].y + a[1].y) / 2, d: Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y) };
    };
    /** начать (или продолжить с другой парой пальцев) щипок: приближение считается от текущего состояния */
    const startPinch = () => {
      const ids = [...touches.keys()].slice(0, 2) as [number, number];
      const m = mid(ids);
      pinch = { ids, d0: Math.max(1, m.d), zoom0: this.zoom, anchor: this.toPlane(m.x, m.y) };
    };

    c.addEventListener('contextmenu', (e) => e.preventDefault());
    c.addEventListener('pointerdown', (e) => {
      if (!this.v.vol) return;
      c.setPointerCapture(e.pointerId);
      const r = c.getBoundingClientRect();
      const x = e.clientX - r.left, y = e.clientY - r.top;
      if (e.pointerType === 'touch') {
        // первый палец нового касания: всё, что могло «застрять» от прошлого жеста, сбрасываем
        if (e.isPrimary) { touches.clear(); pinch = null; }
        touches.set(e.pointerId, { x, y });
        if (touches.size >= 2) {
          if (touches.size === 2) {
            if (undo && performance.now() - undo.t < 500) undo.fn();
            undo = null;
            drag = null;
            this.dragArch = -1;
            if (this.draft?.type === 'ruler') this.draft = null;
            startPinch();
            this.request();
          }
          return;
        }
      }
      undo = null;
      const p = this.toPlane(x, y);
      const tool = this.v.tool;
      if (e.button === 2 || (e.button === 0 && tool === 'wl')) {
        const wl0 = { ...this.v.wl };
        drag = { kind: 'wl', x, y, wl0 };
        touchUndo(e, () => this.v.setWL(wl0));
        return;
      }
      if (e.button === 1 || (e.button === 0 && (tool === 'pan' || e.shiftKey))) {
        drag = { kind: 'pan', x, y };
        return;
      }
      if (e.button !== 0) return;
      if (tool === 'ruler') {
        this.draft = { type: 'ruler', pts: [p] };
        drag = { kind: 'tool', x, y };
        return;
      }
      if (tool === 'angle') {
        if (!this.draft || this.draft.type !== 'angle') this.draft = { type: 'angle', pts: [] };
        this.draft.pts.push(p);
        if (this.draft.pts.length === 3) this.commit();
        else {
          const d = this.draft;
          touchUndo(e, () => { if (this.draft === d) { d.pts.pop(); if (!d.pts.length) this.draft = null; } });
        }
        this.request();
        return;
      }
      if (tool === 'arch' && this.plane === 'axial') {
        const near = e.pointerType === 'touch' ? 20 : 9; // палец толще курсора
        const hit = this.v.arch.findIndex((q) => {
          const [sx, sy] = this.toScreen(q);
          return Math.hypot(sx - x, sy - y) < near;
        });
        if (hit >= 0) {
          this.dragArch = hit;
          drag = { kind: 'tool', x, y };
          const was = this.v.arch[hit];
          touchUndo(e, () => { if (this.v.arch[hit]) { this.v.arch[hit] = was; this.v.emit('arch'); } });
          return;
        }
        this.insertArchPoint(p);
        this.dragArch = -1;
        touchUndo(e, () => { const i = this.v.arch.indexOf(p); if (i >= 0) { this.v.arch.splice(i, 1); this.v.emit('arch'); } });
        return;
      }
      drag = { kind: 'cursor', x, y };
      const cur0 = [...this.v.cursor] as [number, number, number];
      touchUndo(e, () => this.v.setCursor(cur0));
      this.v.setCursor(this.toWorld(p));
    });
    c.addEventListener('pointermove', (e) => {
      if (!this.v.vol) return;
      const r = c.getBoundingClientRect();
      const x = e.clientX - r.left, y = e.clientY - r.top;
      if (e.pointerType === 'touch' && touches.has(e.pointerId)) {
        touches.set(e.pointerId, { x, y });
        if (pinch) {
          if (!pinch.ids.every((id) => touches.has(id))) return;
          const m = mid(pinch.ids);
          this.zoom = Math.max(0.5, Math.min(16, (pinch.zoom0 * m.d) / pinch.d0));
          const after = this.toScreen(pinch.anchor); // точка между пальцами остаётся под пальцами
          this.panX += m.x - after[0];
          this.panY += m.y - after[1];
          this.request();
          return;
        }
      }
      const p = this.toPlane(x, y);
      // зонд: значение под курсором
      const w = this.toWorld(p);
      const vol = this.v.vol;
      const i = Math.floor(w[0] / vol.spacing[0]), j = Math.floor(w[1] / vol.spacing[1]), k = Math.floor(w[2] / vol.spacing[2]);
      const inside = i >= 0 && j >= 0 && k >= 0 && i < vol.dims[0] && j < vol.dims[1] && k < vol.dims[2];
      this.v.probe = { mm: w, value: inside ? vol.data[i + vol.dims[0] * (j + vol.dims[1] * k)] : null };
      this.v.emit('probe');
      if (this.draft) { this.hover = p; this.request(); }
      if (!drag) return;
      const dx = x - drag.x, dy = y - drag.y;
      if (drag.kind === 'wl' && drag.wl0) {
        const range = vol.max - vol.min;
        const k2 = range / 600;
        this.v.setWL({ center: drag.wl0.center - dy * k2, width: Math.max(1, drag.wl0.width + dx * k2 * 2) });
      } else if (drag.kind === 'pan') {
        this.panX += dx; this.panY += dy;
        drag.x = x; drag.y = y;
        this.request();
      } else if (drag.kind === 'cursor') {
        this.v.setCursor(w);
      } else if (drag.kind === 'tool') {
        if (this.v.tool === 'ruler' && this.draft) { this.hover = p; this.request(); }
        if (this.v.tool === 'arch' && this.dragArch >= 0) {
          this.v.arch[this.dragArch] = p;
          this.v.emit('arch');
        }
      }
    });
    const end = (e: PointerEvent) => {
      if (e.pointerType === 'touch') {
        touches.delete(e.pointerId);
        if (pinch) {
          // после щипка оставшийся палец ничего не рисует; было три пальца — продолжаем с новой парой
          if (!touches.size) pinch = null;
          else if (pinch.ids.includes(e.pointerId) && touches.size >= 2) startPinch();
          drag = null;
          return;
        }
      }
      if (drag?.kind === 'tool' && this.v.tool === 'ruler' && this.draft) {
        const r = c.getBoundingClientRect();
        this.draft.pts.push(this.toPlane(e.clientX - r.left, e.clientY - r.top));
        const [a, b] = this.draft.pts;
        if (Math.hypot(b[0] - a[0], b[1] - a[1]) * this.layout().scale > 6) this.commit();
        else { this.draft = null; this.request(); }
      }
      this.dragArch = -1;
      drag = null;
    };
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', end);
    // окно спрятали посреди касания — pointerup не придёт, палец не должен «застрять» в списке
    c.addEventListener('lostpointercapture', (e) => {
      if (e.pointerType !== 'touch' || !touches.has(e.pointerId)) return;
      touches.delete(e.pointerId);
      if (!touches.size) { pinch = null; drag = null; this.dragArch = -1; }
    });
    c.addEventListener('pointerleave', () => { this.v.probe = null; this.v.emit('probe'); });
    c.addEventListener('dblclick', (e) => {
      if (this.v.tool === 'arch' && this.plane === 'axial') {
        // двойной клик по точке — удалить её
        const r = c.getBoundingClientRect();
        const x = e.clientX - r.left, y = e.clientY - r.top;
        const hit = this.v.arch.findIndex((q) => { const [sx, sy] = this.toScreen(q); return Math.hypot(sx - x, sy - y) < 9; });
        if (hit >= 0) { this.v.arch.splice(hit, 1); this.v.emit('arch'); }
        e.stopPropagation();
      }
    });
    c.addEventListener('wheel', (e) => {
      if (!this.v.vol) return;
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) {
        const r = c.getBoundingClientRect();
        const x = e.clientX - r.left, y = e.clientY - r.top;
        const before = this.toPlane(x, y);
        this.zoom = Math.max(0.5, Math.min(16, this.zoom * Math.exp(-e.deltaY * 0.0022)));
        const after = this.toScreen(before);
        this.panX += x - after[0];
        this.panY += y - after[1];
        this.request();
        return;
      }
      const d = Math.sign(e.deltaY) * (e.shiftKey ? 5 : 1);
      this.v.stepSlice(this.plane, this.plane === 'axial' ? -d : d);
    }, { passive: false });
  }

  private insertArchPoint(p: Pt) {
    const a = this.v.arch;
    // вставляем так, чтобы точки шли слева направо (от правой стороны пациента)
    let i = a.findIndex((q) => q[0] > p[0]);
    if (i < 0) i = a.length;
    a.splice(i, 0, p);
    this.v.emit('arch');
  }

  private commit() {
    if (!this.draft) return;
    const m: Measurement = { id: uid(), type: this.draft.type, plane: this.plane, slice: this.v.sliceIndex(this.plane), pts: this.draft.pts };
    this.draft = null;
    this.hover = null;
    this.v.addMeasurement(m);
  }

  cancelDraft() { this.draft = null; this.hover = null; this.request(); }
  resetView() { this.zoom = 1; this.panX = 0; this.panY = 0; this.request(); }

  /** Снимок окна в PNG (без имени пациента — на канвасе его нет) */
  snapshot(): string { this.render(); return this.canvas.toDataURL('image/png'); }
}
