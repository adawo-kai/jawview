// Упаковывает демо-снимок (NIfTI + разметка зубов) в обычный JS-файл.
// Просмотрщик подключает его тегом <script> с того же сайта: CSP остаётся с connect-src 'none',
// то есть странице по-прежнему запрещены fetch/XHR.
//
//   node scripts/pack-sample.mjs <dir с cbct.nii.gz и teeth.nii.gz> <out.js> [название] [глобальная переменная]
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [dir, out, name = 'STS-3D-Tooth Integrity_L_001', global = '__tishSample'] = process.argv.slice(2);
if (!dir || !out) {
  console.error('node scripts/pack-sample.mjs <dir> <out.js> [name]');
  process.exit(1);
}
// base64 разбит пробелом через каждые 16 знаков: сплошные куски случайных букв иногда совпадают
// с форматом чужих ключей (например, Tencent Cloud), и GitHub не принимает такой файл. atob пробелы пропускает.
const b64 = (f) => readFileSync(join(dir, f)).toString('base64').replace(/.{16}/g, '$& ').trimEnd();
const data = { name, cbct: b64('cbct.nii.gz'), teeth: b64('teeth.nii.gz') };
const head =
  '/* Демо-снимок для Jawview. Источник: открытый набор STS-3D-Tooth — Wang et al., «A multi-modal dental dataset\n' +
  '   for semi-supervised deep learning image segmentation», Scientific Data 12, 117 (2025), doi:10.1038/s41597-024-04306-9.\n' +
  '   Лицензия CC BY 4.0. Изменения: обрезка, уменьшение, автоматическое разделение и нумерация зубов. */\n';
writeFileSync(out, head + 'window.' + global + '=' + JSON.stringify(data) + ';\n');
console.log(out, (Buffer.byteLength(JSON.stringify(data)) / 1e6).toFixed(1), 'MB');
