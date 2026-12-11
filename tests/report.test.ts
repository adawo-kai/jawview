// Отчёт для врача собирается строкой HTML и вставляется через innerHTML. Всё, что приходит из файла
// снимка (имя, даты, аппарат), из заметок пациента и из данных клиники, — чужой текст: ни один тег
// оттуда не должен попасть в разметку. CSP офлайн-файла разрешает 'unsafe-inline', поэтому
// <img onerror=…> из «даты» в испорченном DICOM выполнился бы.
import { beforeAll, describe, expect, it } from 'vitest';
import type { Viewer as ViewerT } from '../src/viewer/core';
import type { Volume } from '../src/viewer/volume';

const EVIL = '<img src=x onerror="alert(1)">';
let buildReport: typeof import('../src/viewer/report').buildReport;
let Viewer: typeof import('../src/viewer/core').Viewer;

beforeAll(async () => {
  // i18n при загрузке смотрит язык в адресе страницы
  (globalThis as unknown as { location: { search: string } }).location ??= { search: '' };
  ({ buildReport } = await import('../src/viewer/report'));
  ({ Viewer } = await import('../src/viewer/core'));
});

function viewerWith(meta: Partial<Volume['meta']>): ViewerT {
  const v = new Viewer();
  v.vol = {
    dims: [4, 4, 4], spacing: [0.3, 0.3, 0.3], data: new Int16Array(64), min: 0, max: 1,
    pct: { p1: 0, p50: 0, p99: 1, p995: 1, p999: 1 }, hu: false,
    meta: { warnings: [], ...meta },
  };
  v.notes.set(46, { fdi: 46, status: 'pain', text: EVIL, sym: [], updated: 0 });
  v.notes.set(21, { fdi: 21, status: 'question', text: 'a & b "c"', updated: 0 });
  return v;
}

const SHOTS = { axial: 'data:image/png;base64,AA==', coronal: 'data:image/png;base64,AA==', sagittal: 'data:image/png;base64,AA==', d3: null, pano: null };

/** Теги, которые реально попали бы в DOM: всё, кроме разметки самого отчёта */
const injected = (html: string) => /<img[^>]*onerror|<script|javascript:|<svg[^>]*onload/i.test(html);

describe('отчёт для врача: чужой текст экранируется', () => {
  it('даты, имя и аппарат из файла снимка', () => {
    const v = viewerWith({ patientName: EVIL, birthDate: EVIL, studyDate: EVIL, manufacturer: EVIL, model: EVIL });
    const html = buildReport(v, SHOTS, true);
    expect(injected(html)).toBe(false);
    expect(html).toContain('&lt;img src=x onerror=&quot;alert(1)&quot;&gt;');
  });

  it('дата из 8 символов с тегом тоже экранируется (раньше резалась на части как ГГГГММДД)', () => {
    const v = viewerWith({ studyDate: '<b>1234<', birthDate: '"><x a=' });
    const html = buildReport(v, SHOTS, true);
    // «<b>1234<» нарезается как ГГГГММДД в «4<.23.<b>1» — тег <b>1 не должен остаться тегом
    expect(html).not.toMatch(/<b>1|<x a=/);
  });

  it('заметки пациента и данные клиники', () => {
    const v = viewerWith({});
    const html = buildReport(v, SHOTS, false, { name: EVIL, contact: EVIL });
    expect(injected(html)).toBe(false);
    expect(html).toContain('a &amp; b &quot;c&quot;');
  });

  it('без галочки «указать имя» имени и даты рождения в отчёте нет', () => {
    const v = viewerWith({ patientName: 'Иванов^Иван', birthDate: '19800101', studyDate: '20240102' });
    const html = buildReport(v, SHOTS, false);
    expect(html).not.toContain('Иванов');
    expect(html).not.toContain('01.01.1980');
    expect(html).toContain('02.01.2024'); // дата снимка нужна врачу
  });
});
