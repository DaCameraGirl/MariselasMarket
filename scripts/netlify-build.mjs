import { cp, mkdir, readdir, copyFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

const publish = 'dist/netlify';
await cp('public', publish, { recursive: true });
const vendorFiles = {
  'vendor/ocr/tesseract.min.js': 'tesseract.js/dist/tesseract.min.js',
  'vendor/ocr/worker.min.js': 'tesseract.js/dist/worker.min.js',
  'vendor/ocr/language/eng.traineddata.gz': '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz',
  'vendor/barcode.js': '@zxing/library/umd/index.min.js',
};
for (const name of await readdir('node_modules/tesseract.js-core')) {
  if (/^tesseract-core.*\.wasm(?:\.js)?$/.test(name)) {
    vendorFiles['vendor/ocr/core/' + name] = 'tesseract.js-core/' + name;
  }
}
for (const [destination, source] of Object.entries(vendorFiles)) {
  const path = join(publish, destination);
  await mkdir(dirname(path), { recursive: true });
  await copyFile(join('node_modules', source), path);
}
