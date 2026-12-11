import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateRawSync, gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { validNote } from '../src/viewer/core';
import { DicomError, MAX_FRAMES, parseDicom } from '../src/viewer/dicom';
import { openAny } from '../src/viewer/loader';
import { loadNifti, NiftiTooLarge } from '../src/viewer/nifti';
import { makeNifti, makeZip } from './make';

describe('заметки из хранилища (в Chromium все file://-страницы делят одно localStorage)', () => {
  const good = { fdi: 46, status: 'pain', text: 'болит на холодное', updated: 1 };
  it('свою заметку принимает', () => {
    expect(validNote(good)).toBe(true);
    expect(validNote({ ...good, sym: ['cold', 'bite'], pos: [1, 2.5, -3] })).toBe(true);
  });
  it('разметку в статусе и прочий мусор отбрасывает', () => {
    expect(validNote({ ...good, status: 'pain"><img src=x onerror=alert(1)>' })).toBe(false);
    expect(validNote({ ...good, fdi: '46"><b>1' })).toBe(false);
    expect(validNote({ ...good, fdi: 256 })).toBe(false);
    expect(validNote({ ...good, fdi: 0 })).toBe(false);
    expect(validNote({ ...good, fdi: 75 })).toBe(true); // молочный зуб из разметки NIfTI
    expect(validNote({ ...good, text: 'а'.repeat(6000) })).toBe(true); // длинная заметка не теряется
    expect(validNote({ ...good, fdi: 46.5 })).toBe(false);
    expect(validNote({ ...good, text: { toString: 1 } })).toBe(false);
    expect(validNote({ ...good, sym: ['cold', '<i>'] })).toBe(false);
    expect(validNote({ ...good, pos: [1, 2] })).toBe(false);
    expect(validNote({ ...good, pos: [1, 2, Infinity] })).toBe(false);
    expect(validNote(null)).toBe(false);
    expect(validNote('note')).toBe(false);
  });
});

/** Заголовок NIfTI-1 с заданными размерами (uint8), без данных */
function header(dims: [number, number, number]): Uint8Array<ArrayBuffer> {
  const h = new Uint8Array(352);
  const dv = new DataView(h.buffer);
  dv.setInt32(0, 348, true);
  dv.setInt16(40, 3, true);
  dims.forEach((d, i) => dv.setInt16(42 + i * 2, d, true));
  dv.setInt16(70, 2, true); // uint8
  dv.setInt16(72, 8, true);
  for (let i = 0; i < 3; i++) dv.setFloat32(80 + i * 4, 1, true);
  dv.setFloat32(108, 352, true);
  return h;
}

describe('NIfTI: «бомба» в .nii.gz', () => {
  it('заголовок обещает больше вокселей, чем помещается в память, — отказ до распаковки данных', async () => {
    // 1024³ нулей сжимаются примерно в мегабайт, а развернулись бы в гигабайт
    const gz = gzipSync(Buffer.concat([header([1024, 1024, 1024]), Buffer.alloc(16 << 20)]));
    const t = performance.now();
    await expect(loadNifti(new Blob([gz]), 'bomb.nii.gz')).rejects.toBeInstanceOf(NiftiTooLarge);
    await expect(loadNifti(new Blob([gzipSync(header([512, 512, 512]))]), 'b.nii.gz', undefined, 1e6)).rejects.toBeInstanceOf(NiftiTooLarge);
    expect(performance.now() - t).toBeLessThan(2000);
  });
  it('без сжатия — та же граница', async () => {
    const raw = header([600, 600, 600]);
    await expect(loadNifti(new Blob([raw]), 'b.nii', undefined, 1e6)).rejects.toBeInstanceOf(NiftiTooLarge);
  });
  it('лишние данные после конца снимка не распаковываются', async () => {
    const nii = makeNifti([8, 8, 8], (i, j, k) => i + j + k);
    const gz = gzipSync(Buffer.concat([Buffer.from(nii), Buffer.alloc(64 << 20)]));
    const t = performance.now();
    const vol = await loadNifti(new Blob([gz]), 'tail.nii.gz');
    expect(vol.dims).toEqual([8, 8, 8]);
    expect(performance.now() - t).toBeLessThan(2000);
  });
  it('испорченная или «раздутая» разметка зубов не мешает открыть снимок', async () => {
    const nii = makeNifti([8, 8, 8], () => 100);
    const bigLabels = gzipSync(Buffer.concat([header([1024, 1024, 1024]), Buffer.alloc(1 << 20)]));
    const vol = await loadNifti(new Blob([nii]), 'x.nii', new Blob([bigLabels]));
    expect(vol.dims).toEqual([8, 8, 8]);
    expect(vol.labels).toBeUndefined();
  });
});

describe('Deflated DICOM', () => {
  // Из готового среза Explicit VR LE делаем Deflated: тот же набор данных, сжатый deflate, а после
  // сжатого потока — лишний байт (выравнивание до чётной длины; так пишет, например, pydicom-пример
  // image_dfl.dcm). Браузерный DecompressionStream считает хвост ошибкой — снимок не открывался.
  const src = new Uint8Array(readFileSync(join(__dirname, '..', 'testdata', 'explicit', 'I0000')));
  const dv = new DataView(src.buffer, src.byteOffset);
  const metaEnd = 144 + dv.getUint32(140, true); // (0002,0000) UL — длина группы 0002
  const body = src.subarray(metaEnd);
  const ts = '1.2.840.10008.1.2.1.99';
  const el = (g: number, e: number, vr: string, v: Uint8Array) => {
    const h = Buffer.alloc(8);
    h.writeUInt16LE(g, 0); h.writeUInt16LE(e, 2); h.write(vr, 4, 'latin1'); h.writeUInt16LE(v.length, 6);
    return Buffer.concat([h, v]);
  };
  const tsEl = el(2, 0x10, 'UI', Buffer.from(ts.length % 2 ? ts + '\0' : ts, 'latin1'));
  const len = Buffer.alloc(4); len.writeUInt32LE(tsEl.length);
  const head = Buffer.concat([Buffer.alloc(128), Buffer.from('DICM'), el(2, 0, 'UL', len), tsEl]);

  for (const tail of [0, 1, 7]) {
    it(`распаковывается${tail ? ` с ${tail} лишними байтами после сжатого потока` : ''}`, async () => {
      const file = new Uint8Array(Buffer.concat([head, deflateRawSync(body), Buffer.alloc(tail, 0)]));
      const [a, b] = await Promise.all([parseDicom(src), parseDicom(file)]);
      expect(b.ts).toBe(ts);
      expect([b.rows, b.cols]).toEqual([a.rows, a.cols]);
      const pa = new Int16Array(a.rows * a.cols), pb = new Int16Array(b.rows * b.cols);
      a.frame(0, pa, 0); b.frame(0, pb, 0);
      expect(pb).toEqual(pa);
    });
  }
  it('по-настоящему обрезанный поток — ошибка, а не «пустой» снимок', async () => {
    const z = deflateRawSync(body);
    const file = new Uint8Array(Buffer.concat([head, z.subarray(0, z.length >> 1)]));
    await expect((async () => { const d = await parseDicom(file); d.frame(0, new Int16Array(d.rows * d.cols), 0); })()).rejects.toBeInstanceOf(DicomError);
  });
});

describe('найдено второй проверкой', () => {
  it('NIfTI: огромное или нечисловое смещение данных — отказ без распаковки всего потока', async () => {
    for (const off of [1e30, NaN, 64 * 1024 ** 2]) {
      const h = header([1, 1, 1]);
      new DataView(h.buffer).setFloat32(108, off, true);
      const gz = gzipSync(Buffer.concat([h, Buffer.alloc(8 << 20)]));
      await expect(loadNifti(new Blob([gz]), 'off.nii.gz')).rejects.toThrow(/offset/);
    }
  });
  it('Deflated DICOM: «бомба» отвергается понятной ошибкой с первой попытки', async () => {
    const parse = parseDicom;
    const ts = '1.2.840.10008.1.2.1.99';
    const el = (e: number, vr: string, v: Buffer) => { const h = Buffer.alloc(8); h.writeUInt16LE(2, 0); h.writeUInt16LE(e, 2); h.write(vr, 4, 'latin1'); h.writeUInt16LE(v.length, 6); return Buffer.concat([h, v]); };
    const tsEl = el(0x10, 'UI', Buffer.from(ts, 'latin1'));
    const len = Buffer.alloc(4); len.writeUInt32LE(tsEl.length);
    // 1 ГБ + 1 МБ нулей: deflate сжимает их примерно в мегабайт
    const z = deflateRawSync(Buffer.alloc((1024 + 1) * 1024 ** 2), { level: 9 });
    const file = new Uint8Array(Buffer.concat([Buffer.alloc(128), Buffer.from('DICM'), el(0, 'UL', len), tsEl, z]));
    const err = await parse(file).catch((e) => e);
    expect(err).toBeInstanceOf(DicomError);
    expect(String(err.message)).toMatch(/too large/);
  }, 60000);
  it('ZIP64: запись с испорченным огромным размером пропускается, архив читается', async () => {
    const z = makeZip(['a', 'b', 'c'].map((n) => ({ name: n + '.dcm', data: new Uint8Array(100).fill(9) })), true);
    // в поле ZIP64 первой записи (deflate) — «размер без сжатия» 2^40
    const buf = Buffer.from(z);
    const x = buf.indexOf(Buffer.from([0x01, 0x00, 0x18, 0x00]));
    new DataView(z.buffer).setBigUint64(x + 4, 2n ** 40n, true);
    const { unzip } = await import('../src/viewer/unzip');
    const out = await unzip(new File([z], 'x.zip'));
    expect(out.map((f) => f.name)).toEqual(['b.dcm', 'c.dcm']);
  });
});

describe('ключ заметок NIfTI — отпечаток содержимого, а не имя файла', () => {
  const store = new Map<string, string>();
  const ls = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, String(v)), removeItem: (k: string) => void store.delete(k) };
  it('два разных снимка с одним именем и размером — разные ключи; одинаковые — один', async () => {
    const { fingerprint } = await import('../src/viewer/nifti');
    const a = await loadNifti(new Blob([makeNifti([8, 8, 8], (i, j, k) => i + j + k)]), 'scan.nii');
    const b = await loadNifti(new Blob([makeNifti([8, 8, 8], (i, j, k) => i + j + k + 1)]), 'scan.nii');
    const a2 = await loadNifti(new Blob([makeNifti([8, 8, 8], (i, j, k) => i + j + k)]), 'other-name.nii');
    expect(a.meta.studyUid).not.toBe(b.meta.studyUid);
    expect(a.meta.studyUid).toBe(a2.meta.studyUid);
    expect(a.meta.studyUid).not.toContain('scan');
    expect(fingerprint(a.data, a.dims, a.spacing)).toMatch(/^[0-9a-f]{16}$/);
  });
  it('заметки под прежним ключом (имя + размеры) переносятся один раз', async () => {
    const { Viewer } = await import('../src/viewer/core');
    const g = globalThis as { localStorage?: unknown };
    const prev = g.localStorage;
    g.localStorage = ls;
    try {
      const vol = await loadNifti(new Blob([makeNifti([8, 8, 8], () => 5)]), 'Ivanov.nii');
      store.set('tish:notes:nifti:Ivanov.nii:8x8x8', JSON.stringify([{ fdi: 36, status: 'pain', text: 'старая', updated: 1 }]));
      const v = new Viewer();
      v.setVolume(vol);
      expect(v.notes.get(36)?.text).toBe('старая');
      expect(store.has('tish:notes:nifti:Ivanov.nii:8x8x8')).toBe(false);
      expect([...store.keys()]).toEqual([`tish:notes:${vol.meta.studyUid}`]);
    } finally {
      g.localStorage = prev;
    }
  });
});

describe('офлайн-файл (file://): заметки — в sessionStorage вкладки, не в общем localStorage', () => {
  const mk = () => { const m = new Map<string, string>(); return { m, s: { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, String(v)), removeItem: (k: string) => void m.delete(k), key: (i: number) => [...m.keys()][i] ?? null, get length() { return m.size; } } }; };
  it('сохраняет во вкладку, а прежние заметки из localStorage переносит и там удаляет', async () => {
    const { Viewer } = await import('../src/viewer/core');
    const g = globalThis as Record<string, unknown>;
    const keep = { location: g.location, localStorage: g.localStorage, sessionStorage: g.sessionStorage };
    const local = mk(), session = mk();
    g.location = { protocol: 'file:' };
    g.localStorage = local.s;
    g.sessionStorage = session.s;
    try {
      const vol = await loadNifti(new Blob([makeNifti([8, 8, 8], () => 7)]), 'a.nii');
      const key = `tish:notes:${vol.meta.studyUid}`;
      local.m.set(key, JSON.stringify([{ fdi: 11, status: 'note', text: 'раньше', updated: 1 }]));
      local.m.set('tish:notes:другой-снимок', JSON.stringify([{ fdi: 12, status: 'note', text: 'чужое', updated: 1 }]));
      local.m.set('tish:lang', 'ky');
      const v = new Viewer();
      v.setVolume(vol);
      expect(v.notes.get(11)?.text).toBe('раньше');
      expect(local.m.has(key)).toBe(false);
      // заметки других снимков из общего хранилища тоже убраны, остальные настройки — на месте
      expect([...local.m.keys()]).toEqual(['tish:lang']);
      v.saveNote({ fdi: 21, status: 'pain', text: 'новая', updated: 2 }, 21);
      expect([...local.m.keys()]).toEqual(['tish:lang']);
      expect(JSON.parse(session.m.get(key)!)).toHaveLength(2);
    } finally {
      Object.assign(g, keep);
    }
  });
});

describe('третья проверка: поддельное число кадров', () => {
  // (0028,0008) NumberOfFrames — текст из файла. «200000000» в файле на 768 байт вешал вкладку:
  // загрузчик строил объект на каждый кадр ещё до проверки памяти
  const src = Buffer.from(readFileSync(join(__dirname, '..', 'testdata', 'explicit', 'I0000')));
  const withFrames = (n: string) => {
    const at = src.indexOf(Buffer.from([0x28, 0, 0x10, 0, 0x55, 0x53])); // (0028,0010) Rows US
    const v = Buffer.from(n.length % 2 ? n + ' ' : n, 'latin1');
    const h = Buffer.alloc(8); h.writeUInt16LE(0x28, 0); h.writeUInt16LE(8, 2); h.write('IS', 4, 'latin1'); h.writeUInt16LE(v.length, 6);
    return new Uint8Array(Buffer.concat([src.subarray(0, at), h, v, src.subarray(at)]));
  };
  it.each([['200000000', MAX_FRAMES], ['1e300', MAX_FRAMES], ['1e999', 1], ['-5', 1], ['abc', 1]])('NumberOfFrames=%s → %i', async (n, want) => {
    expect((await parseDicom(withFrames(n))).frames).toBe(want);
  });
  it('такой файл не вешает загрузку — быстро понятная ошибка', async () => {
    const t = Date.now();
    await expect(openAny([new File([withFrames('200000000')], 'IM1')], () => {})).rejects.toBeInstanceOf(Error);
    expect(Date.now() - t).toBeLessThan(5000);
  });
  it('снимок, которому не поможет и уменьшение ×8, — ошибка памяти до выделения', async () => {
    const files = Array.from({ length: 200 }, (_, i) => new File([withFrames('16384')], 'IM' + i));
    await expect(openAny(files, () => {})).rejects.toMatchObject({ code: 'memory' });
  });
});
