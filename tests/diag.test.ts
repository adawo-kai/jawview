// Технический отчёт «снимок не открылся»: полезные сведения есть, личных данных нет.
// Серия из scripts/make-test-dicom.mjs содержит имя «пациента», ID, дату и UID —
// ни одно из них, как и имена файлов и папок, не должно попасть в отчёт.
import { beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { diagReport, type DiagEnv } from '../src/viewer/diag';
import { LoadError, openAny } from '../src/viewer/loader';
import { parseDicom, TAG } from '../src/viewer/dicom';

const ROOT = join(__dirname, '..');
const ENV: DiagEnv = { build: 'site', userAgent: 'TestBrowser/1.0', lang: 'ru', memoryGb: 8, cores: 4 };
let dir = '';

/** Файл с путём внутри выбранной папки, как при «Выбрать папку» в браузере */
function withPath(data: Uint8Array, name: string, rel: string): File {
  const f = new File([data as Uint8Array<ArrayBuffer>], name);
  Object.defineProperty(f, 'webkitRelativePath', { value: rel });
  return f;
}

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'jawview-diag-'));
  execFileSync(process.execPath, [join(ROOT, 'scripts/make-test-dicom.mjs'), dir, 'explicit']);
});

describe('diagReport', () => {
  it('без личных данных: имя, ID, дата, UID, имена файлов и папок', async () => {
    const names = readdirSync(dir).sort();
    const secret = 'Асанов_Бакыт_2026';
    const files = names.map((n, i) => withPath(Uint8Array.from(readFileSync(join(dir, n))), `${secret}_${i}.dcm`, `${secret}/DICOM/${secret}_${i}.dcm`));
    files.push(withPath(new Uint8Array(4096).fill(1), 'Viewer.exe', `${secret}/Viewer.exe`));
    const first = await parseDicom(Uint8Array.from(readFileSync(join(dir, names[0]))), true);
    const uids = [first.str(TAG.StudyUid)!, first.str(TAG.SeriesUid)!];
    expect(uids.every(Boolean)).toBe(true);

    const r = await diagReport(files, new LoadError('compressed', 'JPEG Baseline', 3), ENV);
    for (const bad of ['Асанов', 'Бакыт', 'TEST-001', '20261201', secret, ...uids]) expect(r).not.toContain(bad);

    // а полезное — есть
    expect(r).toContain('error: compressed · JPEG Baseline · skipped 3');
    expect(r).toContain('browser: TestBrowser/1.0');
    expect(r).toContain(`files: ${files.length}`);
    expect(r).toMatch(/extensions: dcm × \d+; exe × 1/);
    expect(r).toContain('folder depth: 2');
    expect(r).toContain('modality: CT');
    expect(r).toContain('device: TestVendor / CBCT-Synth');
    expect(r).toContain('photometric: MONOCHROME2');
    expect(r).toMatch(/series: 1 \(files: \d+\)/);
    expect(r).toMatch(/transfer syntax: 1\.2\.840\.10008\.1\.2\.1 /);
  });

  it('неподдерживаемое сжатие видно в отчёте', async () => {
    const buf = Uint8Array.from(readFileSync(join(ROOT, 'testdata/codecs/jll-s16.dcm')));
    const s = Buffer.from(buf).toString('latin1');
    buf.set(Buffer.from('1.2.840.10008.1.2.4.92', 'latin1'), s.indexOf('1.2.840.10008.1.2.4.70'));
    const files = [new File([buf], 'IM1')];
    const err = await openAny(files, () => undefined).catch((e) => e);
    const r = await diagReport(files, err, ENV);
    expect(r).toContain('error: compressed · JPEG 2000 Part 2 Lossless');
    expect(r).toContain('1.2.840.10008.1.2.4.92 JPEG 2000 Part 2 Lossless [not supported]');
    expect(r).toContain('result: DICOM image × 1');
  });

  it('не DICOM и пустой выбор', async () => {
    const junk = [new File([new Uint8Array(4096).fill(7)], 'IM0001'), new File([new Uint8Array(4096).fill(7)], 'IM0002')];
    const r = await diagReport(junk, new LoadError('no-dicom', '', 2), ENV);
    expect(r).toContain('result: not read: not-dicom × 2');
    expect(r).toContain('extensions: (none) × 2');
    const none = await diagReport([], new Error('boom'), ENV);
    expect(none).toContain('error: Error: boom');
    expect(none).toContain('files: none');
  });

  it('расширения не выдают куски имён: UID, фамилия, дата', async () => {
    const files = [
      new File([new Uint8Array(4096).fill(7)], '1.2.840.113619.2.55.3.604688119.968.1324548732.12'),
      new File([new Uint8Array(4096).fill(7)], 'IVANOV.BAKYT'),
      new File([new Uint8Array(4096).fill(7)], 'scan.240115'),
      new File([new Uint8Array(4096).fill(7)], 'IM0001.dcm'),
    ];
    const r = await diagReport(files, undefined, ENV);
    for (const bad of ['113619', '1324548732', 'bakyt', 'BAKYT', 'ivanov', '240115']) expect(r).not.toContain(bad);
    expect(r).toContain('(numeric) × 2');
    expect(r).toContain('(other) × 1');
    expect(r).toContain('dcm × 1');
  });

  it('произвольный текст в синтаксисе передачи не попадает в отчёт', async () => {
    const buf = Uint8Array.from(readFileSync(join(dir, readdirSync(dir).sort()[0])));
    const s = Buffer.from(buf).toString('latin1');
    // синтаксис передачи заменяем текстом той же длины — в отчёте он должен стать «(invalid)»
    const at = s.indexOf('1.2.840.10008.1.2.1');
    expect(at).toBeGreaterThan(0);
    const fake = Uint8Array.from(buf);
    fake.set(Buffer.from('IVANOV^BAKYT^1990^', 'latin1').subarray(0, 19), at);
    const r = await diagReport([new File([fake], 'IM1')], new LoadError('compressed', 'IVANOV^BAKYT'), ENV);
    expect(r).not.toContain('IVANOV');
    expect(r).not.toContain('BAKYT');
    expect(r).toContain('error: compressed · (invalid)');
  });

  it('большая папка: читаем не больше 400 заголовков', async () => {
    const many = Array.from({ length: 1000 }, (_, i) => new File([new Uint8Array(1024).fill(7)], `IM${i}`));
    const r = await diagReport(many, undefined, ENV);
    expect(r).toContain('checked: 400 of 1000');
  });
});
