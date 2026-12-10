import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { validNote } from '../src/viewer/core';
import { loadNifti, NiftiTooLarge } from '../src/viewer/nifti';
import { makeNifti } from './make';

describe('заметки из хранилища (в Chromium все file://-страницы делят одно localStorage)', () => {
  const good = { fdi: 46, status: 'pain', text: 'болит на холодное', updated: 1 };
  it('свою заметку принимает', () => {
    expect(validNote(good)).toBe(true);
    expect(validNote({ ...good, sym: ['cold', 'bite'], pos: [1, 2.5, -3] })).toBe(true);
  });
  it('разметку в статусе и прочий мусор отбрасывает', () => {
    expect(validNote({ ...good, status: 'pain"><img src=x onerror=alert(1)>' })).toBe(false);
    expect(validNote({ ...good, fdi: '46"><b>1' })).toBe(false);
    expect(validNote({ ...good, fdi: 49 })).toBe(false);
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
function header(dims: [number, number, number]): Uint8Array {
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
