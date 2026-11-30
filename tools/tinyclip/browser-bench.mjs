// מדידת TinyCLIP בכרום אמיתי, עם onnxruntime-web (WASM) – כמו שירוץ בתוסף.
// לכל מודל (tinyclip*_{fp32,int8}.onnx): זמן טעינה, זמן ממוצע לתמונה (1 ו-4 תהליכונים),
// ובדיקת התאמה לתוצאה מפייתון (sample.json) – כדי לוודא שכל הפעולות נתמכות ונותנות אותה תוצאה.
// הפלט: מספרים בלבד (נכתב ל---out/tinyclip-browser.json ומודפס).
//
// שימוש: node tools/tinyclip/browser-bench.mjs --models=extension/models --ort=node_modules/onnxruntime-web/dist --out=../out
import { createRequire } from 'node:module';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const arg = (k, d) => { const a = process.argv.find((x) => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3) : d; };
const modelsDir = path.resolve(arg('models', 'extension/models'));
const ortDir = path.resolve(arg('ort', 'node_modules/onnxruntime-web/dist'));
const outDir = path.resolve(arg('out', 'out'));
const require = createRequire(import.meta.url);
const { chromium } = require(arg('playwright', 'playwright-core'));
let chromePath = arg('chrome', '');
if (!chromePath) { try { chromePath = chromium.executablePath(); } catch (_) { /* ignore */ } }

const models = fs.readdirSync(modelsDir).filter((f) => /^tinyclip.*_(fp32|int8)\.onnx$/.test(f)).sort();
if (!models.length) { console.log('no tinyclip models'); process.exit(0); }

const PAGE = `<!doctype html><meta charset="utf-8"><script src="/ort/ort.min.js"></script><script>
window.run = async (model, sampleName, threads, runs) => {
  ort.env.wasm.wasmPaths = '/ort/';
  ort.env.wasm.numThreads = threads;
  const t0 = performance.now();
  const sess = await ort.InferenceSession.create('/models/' + model, { executionProviders: ['wasm'] });
  const loadMs = performance.now() - t0;
  const sample = await (await fetch('/models/' + sampleName + '_sample.json')).json();
  const buf = await (await fetch('/models/' + sampleName + '_sample_input.f32')).arrayBuffer();
  const n = sample.size;
  const input = new ort.Tensor('float32', new Float32Array(buf), [1, 3, n, n]);
  const first = (await sess.run({ image: input })).p_person.data[0];
  for (let i = 0; i < 3; i++) await sess.run({ image: input });       // חימום
  const t1 = performance.now();
  for (let i = 0; i < runs; i++) await sess.run({ image: input });
  const ms = (performance.now() - t1) / runs;
  const expect = model.includes('int8') ? sample.onnx_int8 : sample.onnx_fp32;
  return { loadMs: Math.round(loadMs), ms: Math.round(ms * 10) / 10, out: first, expect, diff: Math.abs(first - expect),
    isolated: self.crossOriginIsolated, threads: ort.env.wasm.numThreads };
};
</script>`;

const types = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  const u = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  // COOP/COEP: מאפשרים ריבוי תהליכונים (SharedArrayBuffer), כמו שאפשר להגדיר לדפי התוסף
  const h = { 'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'require-corp' };
  let file = null;
  if (u === '/') { res.writeHead(200, { ...h, 'content-type': 'text/html' }); res.end(PAGE); return; }
  if (u.startsWith('/ort/')) file = path.join(ortDir, path.basename(u));
  if (u.startsWith('/models/')) file = path.join(modelsDir, path.basename(u));
  if (!file || !fs.existsSync(file)) { res.writeHead(404, h); res.end(); return; }
  res.writeHead(200, { ...h, 'content-type': types[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}/`;

const browser = await chromium.launch({ executablePath: chromePath || undefined, headless: true, args: ['--no-sandbox'] });
const results = { cpus: os.cpus().length, cpu: os.cpus()[0] && os.cpus()[0].model, models: {} };
for (const m of models) {
  const sampleName = m.replace(/_(fp32|int8)\.onnx$/, '');
  results.models[m] = { mb: Math.round(fs.statSync(path.join(modelsDir, m)).size / 1e5) / 10 };
  for (const threads of [1, 4]) {
    const page = await browser.newPage();
    try {
      await page.goto(base);
      results.models[m]['t' + threads] = await page.evaluate(([a, b, c]) => window.run(a, b, c, 20), [m, sampleName, threads]);
    } catch (e) {
      results.models[m]['t' + threads] = { error: String(e.message || e).slice(0, 200) };
    }
    await page.close();
  }
  console.log(m, JSON.stringify(results.models[m]));
}
await browser.close();
server.close();
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'tinyclip-browser.json'), JSON.stringify(results, null, 1));
