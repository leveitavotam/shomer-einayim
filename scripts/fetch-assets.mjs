// מוריד את מה שהתוסף צריך ואינו נשמר בגיט:
//  * ספריית MediaPipe (קובצי JS + WASM) מתוך node_modules (אחרי npm install)
//  * מודלי הזיהוי (tflite)
// רץ ב-GitHub Actions (שיש לו אינטרנט), או אצלך במחשב: npm install && npm run fetch-assets

import { createHash } from 'node:crypto';
import { cp, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ext = path.join(root, 'extension');
const vendorDir = path.join(ext, 'vendor', 'mediapipe');
const modelsDir = path.join(ext, 'models');

const MODELS = [
  {
    file: 'object_detector.tflite',
    name: 'EfficientDet-Lite0 (float32)',
    urls: [
      'https://huggingface.co/litert-community/MediaPipe-ObjectDetector-EfficientDet-Lite0/resolve/main/efficientdet_lite0_float32.tflite',
      'https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/float32/latest/efficientdet_lite0.tflite'
    ]
  },
  {
    file: 'face_detector.tflite',
    name: 'BlazeFace short range',
    urls: [
      'https://huggingface.co/litert-community/MediaPipe-FaceDetector-BlazeFace-Short-Range/resolve/main/blaze_face_short_range.tflite',
      'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/latest/blaze_face_short_range.tflite'
    ]
  }
];

async function copyMediapipe() {
  const pkg = path.join(root, 'node_modules', '@mediapipe', 'tasks-vision');
  if (!existsSync(pkg)) throw new Error('חסר node_modules/@mediapipe/tasks-vision – הרץ קודם npm install');
  await mkdir(vendorDir, { recursive: true });
  const files = await readdir(pkg);
  const bundle = files.find((f) => f === 'vision_bundle.mjs') || files.find((f) => /^vision_bundle.*\.mjs$/.test(f));
  if (!bundle) throw new Error('לא נמצא vision_bundle.mjs בחבילה. קבצים: ' + files.join(', '));
  await cp(path.join(pkg, bundle), path.join(vendorDir, 'vision_bundle.mjs'));
  await cp(path.join(pkg, 'wasm'), path.join(vendorDir, 'wasm'), { recursive: true });
  // נוסח רישיון Apache-2.0 של MediaPipe – חובה לצרף בהפצה
  const lic = files.find((f) => /^LICENSE/i.test(f));
  if (lic) await cp(path.join(pkg, lic), path.join(ext, 'vendor', 'LICENSE-Apache-2.0.txt'));
  else console.warn('אזהרה: לא נמצא קובץ LICENSE בחבילת MediaPipe');
  const { version } = JSON.parse(await readFile(path.join(pkg, 'package.json'), 'utf8'));
  console.log(`MediaPipe tasks-vision ${version}: copied ${bundle} + wasm/ (${(await readdir(path.join(vendorDir, 'wasm'))).join(', ')})`);
  return version;
}

async function download(model) {
  await mkdir(modelsDir, { recursive: true });
  const dest = path.join(modelsDir, model.file);
  let lastErr;
  for (const url of model.urls) {
    try {
      const resp = await fetch(url, { redirect: 'follow' });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const buf = Buffer.from(await resp.arrayBuffer());
      if (buf.length < 50 * 1024) throw new Error(`קובץ קטן מדי (${buf.length} bytes)`);
      await writeFile(dest, buf);
      console.log(`${model.name}: ${(buf.length / 1024 / 1024).toFixed(2)} MB  <- ${url}`);
      return url;
    } catch (e) {
      lastErr = e;
      console.warn(`נכשל ${url}: ${e.message}`);
    }
  }
  throw new Error(`הורדת ${model.name} נכשלה: ${lastErr && lastErr.message}`);
}

const { version: extensionVersion } = JSON.parse(await readFile(path.join(ext, 'manifest.json'), 'utf8'));
const mpVersion = await copyMediapipe();
const sources = {};
const modelHashes = {};
for (const m of MODELS) {
  sources[m.file] = await download(m);
  modelHashes[m.file] = createHash('sha256').update(await readFile(path.join(modelsDir, m.file))).digest('hex');
}
await writeFile(
  path.join(ext, 'vendor', 'ASSETS.json'),
  JSON.stringify({ extensionVersion, mediapipeTasksVision: mpVersion, models: sources, modelHashes, fetchedAt: new Date().toISOString() }, null, 2)
);
for (const m of MODELS) await stat(path.join(modelsDir, m.file));
console.log('כל הקבצים מוכנים.');
