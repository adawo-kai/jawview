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
export const TOOTH_STATUSES: readonly ToothStatus[] = ['note', 'question', 'treated', 'planned', 'pain', 'missing'];
/** «Когда беспокоит»: ключи sym.* */
export const SYMPTOMS = ['cold', 'hot', 'bite', 'ache', 'gum', 'loose'] as const;

/**
 * Заметка из хранилища — чужие данные: в Chromium все страницы file:// делят одно localStorage,
 * и любой открытый с диска HTML-файл может туда записать. Берём только то, что могли записать мы сами:
 * номер зуба FDI, известный статус, текст, известные симптомы, точку из трёх чисел.
 */
export function validNote(n: unknown): n is ToothNote {
  if (!n || typeof n !== 'object') return false;
  const x = n as Record<string, unknown>;
  const fdi = x.fdi;
  // номер — целое число (в разметке NIfTI бывают и молочные 51–85, и свои номера до 255)
  if (typeof fdi !== 'number' || !Number.isInteger(fdi) || fdi < 1 || fdi > 255) return false;
  if (!TOOTH_STATUSES.includes(x.status as ToothStatus)) return false;
  if (typeof x.text !== 'string' || x.text.length > 100_000) return false;
  if (typeof x.updated !== 'number' || !Number.isFinite(x.updated)) return false;
  if (x.sym !== undefined && !(Array.isArray(x.sym) && x.sym.every((s) => (SYMPTOMS as readonly unknown[]).includes(s)))) return false;
  if (x.pos !== undefined && !(Array.isArray(x.pos) && x.pos.length === 3 && x.pos.every((c) => typeof c === 'number' && Number.isFinite(c)))) return false;
  return true;
}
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
  // Без UID исследования снимки не различить: общий ключ показал бы заметки одного человека на
  // снимке другого — такие заметки живут только до закрытия вкладки
  private notesKey() { const id = this.vol?.meta.studyUid; return id ? `tish:notes:${id}` : null; }
  loadNotes() {
    this.notes.clear();
    const key = this.notesKey();
    try {
      const store = notesStore();
      let raw = key ? store.getItem(key) : null;
      // откуда ещё могут прийти заметки этого снимка: прежний ключ (NIfTI: имя файла + размеры)
      // и — в офлайн-файле — общее localStorage, где они лежали раньше. Переносим и удаляем там
      const from: [Storage, string][] = [];
      const legacy = this.vol?.meta.legacyNotesId && `tish:notes:${this.vol.meta.legacyNotesId}`;
      if (legacy) from.push([store, legacy]);
      if (store !== globalThis.localStorage && key) {
        from.push([localStorage, key]);
        if (legacy) from.push([localStorage, legacy]);
      }
      for (const [s, k] of from) {
        if (!key || raw) break;
        raw = s.getItem(k);
        // хранилище переполнено — заметки всё равно показываем, перенесём при следующем открытии
        if (raw) try { store.setItem(key, raw); s.removeItem(k); } catch { /* позже */ }
      }
      // в общем хранилище file:// заметок оставаться не должно — и от других снимков тоже
      if (store !== globalThis.localStorage) purgeSharedNotes();
      const list: unknown = raw ? JSON.parse(raw) : [];
      if (Array.isArray(list)) for (const n of list) if (validNote(n)) this.notes.set(n.fdi, n);
    } catch { /* хранилище недоступно или испорчено — работаем без сохранения */ }
    this.emit('notes');
  }
  saveNote(n: ToothNote | null, fdi: number) {
    if (n) this.notes.set(fdi, n); else this.notes.delete(fdi);
    const key = this.notesKey();
    try { if (key) notesStore().setItem(key, JSON.stringify([...this.notes.values()])); } catch { /* ignore */ }
    this.emit('notes');
  }
}

/**
 * Где хранить заметки. На сайте — localStorage (отдельное у сайта). Офлайн-файл открыт с диска
 * (file://): в Chromium все такие страницы делят одно localStorage, и любой другой HTML-файл с диска
 * прочитал бы заметки пациентов. Поэтому там — sessionStorage: у каждой вкладки своё, заметки живут
 * до закрытия вкладки (переживают перезагрузку страницы).
 */
/** Офлайн-файл: убрать из общего localStorage file:// все заметки, оставленные прежними версиями */
function purgeSharedNotes() {
  try {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k?.startsWith('tish:notes:')) keys.push(k); }
    keys.forEach((k) => localStorage.removeItem(k));
  } catch { /* хранилище недоступно */ }
}

export function notesStore(): Storage {
  const fileUrl = typeof location !== 'undefined' && location.protocol === 'file:';
  return fileUrl ? sessionStorage : localStorage;
}

export const uid = () => Math.random().toString(36).slice(2, 10);
