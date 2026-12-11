import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const output = join(root, 'dist');
const files = [
  'index.html', 'styles.css', 'review.css', 'app.js', 'runtime-config.js',
  'manifest.webmanifest', 'sw.js', 'icon.svg', 'icon-180.png', 'icon-192.png', 'icon-512.png',
  'vendor/tesseract/tesseract.min.js', 'vendor/tesseract/worker.min.js',
  'vendor/tesseract/core/tesseract-core-simd-lstm.wasm.js',
  'vendor/tesseract/core/tesseract-core-relaxedsimd-lstm.wasm.js',
  'vendor/tesseract/core/tesseract-core-lstm.wasm.js',
  'vendor/tesseract/lang/4.0.0_best_int/jpn.traineddata.gz'
];

await mkdir(output, { recursive: true });
for (const file of files) {
  const target = join(output, file);
  await mkdir(dirname(target), { recursive: true });
  await copyFile(join(root, file), target);
}
await writeFile(join(output, 'runtime-config.js'), 'window.ENISHI_CONFIG = Object.freeze({ allowCloudOcr: false });\n', 'utf8');
console.log(`Static distribution prepared at ${output}`);
