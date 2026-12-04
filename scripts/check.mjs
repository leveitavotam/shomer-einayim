// בדיקת שלמות: כל קובץ שה-manifest מפנה אליו קיים, וה-JSON תקין.
// עם --no-assets מדלגים על הבדיקה של קבצים שמורדים בבנייה (vendor/models).

import { filterScripts } from '../extension/lib/filter-scripts.js';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ext = path.join(root, 'extension');
const skipAssets = process.argv.includes('--no-assets');
const errors = [];

const manifest = JSON.parse(await readFile(path.join(ext, 'manifest.json'), 'utf8'));
const refs = new Set();
refs.add(manifest.background.service_worker);
refs.add(manifest.action.default_popup);
for (const icon of Object.values(manifest.icons || {})) refs.add(icon);
for (const icon of Object.values(manifest.action.default_icon || {})) refs.add(icon);
for (const cs of filterScripts) for (const f of [...(cs.js || []), ...(cs.css || [])]) refs.add(f);
for (const r of manifest.declarative_net_request.rule_resources) refs.add(r.path);
for (const f of Object.values(manifest.chrome_url_overrides || {})) refs.add(f);
if (manifest.options_page) refs.add(manifest.options_page);
refs.add('offscreen.html');
refs.add('offscreen.js');
if (!skipAssets) {
  refs.add('vendor/mediapipe/vision_bundle.mjs');
  refs.add('vendor/mediapipe/wasm');
  refs.add('models/object_detector.tflite');
  refs.add('models/face_detector.tflite');
}
for (const f of refs) if (!existsSync(path.join(ext, f))) errors.push('חסר קובץ: ' + f);

for (const r of manifest.declarative_net_request.rule_resources) {
  try {
    const rules = JSON.parse(await readFile(path.join(ext, r.path), 'utf8'));
    const ids = new Set();
    for (const rule of rules) {
      if (ids.has(rule.id)) errors.push(`${r.path}: id כפול ${rule.id}`);
      ids.add(rule.id);
    }
  } catch (e) {
    errors.push(`${r.path}: ${e.message}`);
  }
}

if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
console.log(`OK – ${refs.size} קבצים נבדקו`);
