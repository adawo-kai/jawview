// Общее состояние просмотрщика и простая шина событий.
import type { Plane, Volume, WindowLevel } from './volume';
import { sizeMm, wlPreset } from './volume';

export type Tool = 'pointer' | 'wl' | 'pan' | 'ruler' | 'angle' | 'arch';
export type Pt = [number, number];

export interface Measurement {
  id: string;
  type: 'ruler' | 'angle';
  plane: Plane;
  slice: number;
  pts: Pt[]; // координаты плоскости в мм
}

export type ToothStatus = 'note' | 'question' | 'treated' | 'planned' | 'pain' | 'missing';
export interface ToothNote {
  fdi: number;
  status: ToothStatus;
  text: string;
  /** когда беспокоит: ключи sym.* («от холодного», «когда жую»…) */
  sym?: string[];
  pos?: [number, number, number];
  updated: number;
}

type Ev = 'volume' | 'cursor' | 'wl' | 'measure' | 'arch' | 'tool' | 'notes' | 'probe' | 'display';

export class Viewer {
  vol: Volume | null = null;
  cursor: [number, number, number] = [0, 0, 0];
  wl: WindowLevel = { center: 0, width: 1 };
  invert = false;
  smooth = true;
  hideName = true;
  tool: Tool = 'pointer';
  measurements: Measurement[] = [];
  arch: Pt[] = [];
  archThickness = 12;
  notes = new Map<number, ToothNote>();
  probe: { mm: [number, number, number]; value: number | null } | null = null;
  private listeners = new Map<Ev, Set<() => void>>();

  on(ev: Ev, fn: () => void) {
    const s = this.listeners.get(ev) ?? new Set();
    s.add(fn);
    this.listeners.set(ev, s);
    return () => s.delete(fn);
  }
  emit(ev: Ev) { this.listeners.get(ev)?.forEach((f) => f()); }

  setVolume(v: Volume) {
    this.vol = v;
    const s = sizeMm(v);
    this.cursor = [s[0] / 2, s[1] / 2, s[2] / 2];
    this.wl = wlPreset(v, 'bone');
    this.measurements = [];
    this.arch = [];
    this.loadNotes();
    this.emit('volume');
    this.emit('cursor');
    this.emit('wl');
  }

  setCursor(c: [number, number, number]) {
    if (!this.vol) return;
    const s = sizeMm(this.vol);
    const e = 1e-3;
    this.cursor = [
      Math.min(s[0] - e, Math.max(0, c[0])),
      Math.min(s[1] - e, Math.max(0, c[1])),
      Math.min(s[2] - e, Math.max(0, c[2])),
    ];
    this.emit('cursor');
  }

  setWL(wl: WindowLevel) {
    this.wl = { center: wl.center, width: Math.max(1, wl.width) };
    this.emit('wl');
  }

  setTool(t: Tool) { this.tool = t; this.emit('tool'); }

  sliceIndex(plane: Plane): number {
    const v = this.vol!;
    const ax = plane === 'axial' ? 2 : plane === 'coronal' ? 1 : 0;
    return Math.min(v.dims[ax] - 1, Math.max(0, Math.floor(this.cursor[ax] / v.spacing[ax])));
  }
  sliceCount(plane: Plane): number {
    const ax = plane === 'axial' ? 2 : plane === 'coronal' ? 1 : 0;
    return this.vol!.dims[ax];
  }
  stepSlice(plane: Plane, d: number) {
    const v = this.vol!;
    const ax = plane === 'axial' ? 2 : plane === 'coronal' ? 1 : 0;
    // аксиальный: прокрутка вниз = к подбородку (меньше z)
    const c = [...this.cursor] as [number, number, number];
    const i = this.sliceIndex(plane) + d;
    c[ax] = (Math.min(v.dims[ax] - 1, Math.max(0, i)) + 0.5) * v.spacing[ax];
    this.setCursor(c);
  }

  addMeasurement(m: Measurement) { this.measurements.push(m); this.emit('measure'); }
  removeMeasurement(id: string) { this.measurements = this.measurements.filter((m) => m.id !== id); this.emit('measure'); }
  clearMeasurements() { this.measurements = []; this.emit('measure'); }

  // ---------- Заметки по зубам: хранятся локально, по UID исследования ----------
  private notesKey() { return `tish:notes:${this.vol?.meta.studyUid ?? 'none'}`; }
  loadNotes() {
    this.notes.clear();
    try {
      const raw = localStorage.getItem(this.notesKey());
      if (raw) for (const n of JSON.parse(raw) as ToothNote[]) this.notes.set(n.fdi, n);
    } catch { /* хранилище недоступно (file://) — работаем без сохранения */ }
    this.emit('notes');
  }
  saveNote(n: ToothNote | null, fdi: number) {
    if (n) this.notes.set(fdi, n); else this.notes.delete(fdi);
    try { localStorage.setItem(this.notesKey(), JSON.stringify([...this.notes.values()])); } catch { /* ignore */ }
    this.emit('notes');
  }
}

export const uid = () => Math.random().toString(36).slice(2, 10);
