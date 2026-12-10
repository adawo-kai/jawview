// Расширение маски металла: быстрый алгоритм совпадает с прямым перебором окна.
import { describe, expect, it } from 'vitest';
import { dilateBox } from '../src/viewer/render3d';

function reference(src: Uint8Array, nx: number, ny: number, nz: number, r: number) {
  const out = new Uint8Array(src.length);
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    let m = 0;
    for (let c = Math.max(0, k - r); c <= Math.min(nz - 1, k + r) && !m; c++)
      for (let b = Math.max(0, j - r); b <= Math.min(ny - 1, j + r) && !m; b++)
        for (let a = Math.max(0, i - r); a <= Math.min(nx - 1, i + r) && !m; a++) m = src[(c * ny + b) * nx + a];
    out[(k * ny + j) * nx + i] = m ? 1 : 0;
  }
  return out;
}

describe('dilateBox', () => {
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32);
  for (const [nx, ny, nz, r, p] of [[9, 7, 5, 1, 0.03], [12, 10, 8, 2, 0.01], [6, 6, 6, 9, 0.02], [1, 5, 3, 1, 0.2], [20, 3, 11, 3, 0.005]] as const) {
    it(`${nx}×${ny}×${nz}, r=${r}`, () => {
      const src = new Uint8Array(nx * ny * nz);
      for (let i = 0; i < src.length; i++) src[i] = rnd() < p ? 1 : 0;
      src[0] = 1;
      expect(Array.from(dilateBox(src.slice(), nx, ny, nz, r))).toEqual(Array.from(reference(src, nx, ny, nz, r)));
    });
  }
});
