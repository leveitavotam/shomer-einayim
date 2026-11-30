// בדיקה מקצה לקצה: טוען את התוסף בכרום אמיתי (headless) עם מודל מזויף,
// פותח דף בדיקה מקומי ומוודא את מצב כל תמונה.
// שימוש: node tests/e2e/run.mjs [--chrome=/path/to/chrome] [--playwright=/path/to/playwright-core] [--shot=out.png]
// דורש: Chrome / Chrome for Testing (שמאפשר --load-extension), playwright-core, python3 + Pillow.

import http from 'node:http';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const arg = (name, def) => (process.argv.find((a) => a.startsWith(`--${name}=`)) || '').split('=')[1] || def;

const pwPath = arg('playwright', process.env.PLAYWRIGHT_CORE || 'playwright-core');
const shot = arg('shot', '');
const require = createRequire(import.meta.url);
const { chromium } = require(pwPath);
// כרום ממותג (Google Chrome 137+) מתעלם מ---load-extension; צריך Chromium / Chrome for Testing.
let chromePath = arg('chrome', process.env.CHROME_PATH || '');
if (!chromePath) {
  try { chromePath = chromium.executablePath(); } catch (_) { /* ignore */ }
  if (!chromePath || !existsSync(chromePath)) chromePath = 'google-chrome';
}

// ---- הכנה: עותק של התוסף עם מודל מזויף
const tmp = mkdtempSync(path.join(os.tmpdir(), 'shomer-e2e-'));
const ext = path.join(tmp, 'ext');
cpSync(path.join(root, 'extension'), ext, { recursive: true });
rmSync(path.join(ext, 'vendor'), { recursive: true, force: true });
mkdirSync(path.join(ext, 'vendor', 'mediapipe', 'wasm'), { recursive: true });
cpSync(path.join(here, 'fake-vision_bundle.mjs'), path.join(ext, 'vendor', 'mediapipe', 'vision_bundle.mjs'));
mkdirSync(path.join(ext, 'models'), { recursive: true });
writeFileSync(path.join(ext, 'models', 'object_detector.tflite'), 'fake');
writeFileSync(path.join(ext, 'models', 'face_detector.tflite'), 'fake');

const fixtures = path.join(tmp, 'fixtures');
execFileSync('python3', [path.join(here, 'make-fixtures.py'), fixtures], { stdio: 'inherit' });

// ---- שרת מקומי
const types = { '.png': 'image/png', '.jpg': 'image/jpeg', '.gif': 'image/gif', '.html': 'text/html; charset=utf-8' };
const server = http.createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const file = p === '/' ? path.join(here, 'page.html') : path.join(fixtures, path.basename(p));
  if (!existsSync(file)) { res.writeHead(404); res.end('nope'); return; }
  res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' });
  res.end(readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}/`;

// ---- כרום
const ctx = await chromium.launchPersistentContext(path.join(tmp, 'profile'), {
  executablePath: chromePath,
  headless: true,
  args: [
    '--headless=new',
    `--disable-extensions-except=${ext}`,
    `--load-extension=${ext}`,
    '--no-sandbox',
    '--no-first-run'
  ],
  viewport: { width: 1300, height: 1000 }
});

let failures = 0;
try {
  // מחכים שה-service worker של התוסף יעלה
  let sw = ctx.serviceWorkers()[0];
  if (!sw) sw = await ctx.waitForEvent('serviceworker', { timeout: 15000 });

  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') console.log('[page error]', m.text()); });
  await page.goto(base);
  await page.waitForTimeout(6000);

  const state = await page.evaluate(() => {
    const dec = (s) => { try { return decodeURIComponent(s); } catch { return s; } };
    const info = (el) => {
      if (!el) return null;
      const src = el.getAttribute('src') || '';
      const svg = src.startsWith('data:image/svg') ? dec(src) : '';
      return {
        ok: el.hasAttribute('data-shomer-ok'),
        kind: !src ? 'none'
          : src.startsWith('data:image/svg') ? (svg.includes('ממתינה') ? 'pending' : svg.includes('נחסמה') ? 'blocked' : 'svg')
          : src.startsWith('data:image/') ? 'image' : 'original',
        note: (svg.match(/font-weight="600" fill="#b42318">([^<]*)</) || [])[1] || '',
        title: el.getAttribute('title') || '',
        outline: getComputedStyle(el).outlineStyle,
        opacity: getComputedStyle(el).opacity
      };
    };
    const out = {};
    for (const el of document.querySelectorAll('img[id], input[id]')) out[el.id] = info(el);
    out.sh = info(window.__shadowImg);
    out.bg = { bg: getComputedStyle(document.getElementById('bg')).backgroundImage };
    out.vid = { opacity: getComputedStyle(document.getElementById('vid')).opacity };
    return out;
  });

  const expect = {
    ok: { kind: 'image', ok: true, outline: 'solid' },
    person: { kind: 'blocked', note: /דמות אדם/, outline: 'none' },
    face: { kind: 'blocked', note: /פנים/ },
    low: { kind: 'blocked', note: /דמות אדם \(ודאות 20%\)/ },
    anim: { kind: 'blocked', note: /מונפשת/ },
    srcset: { kind: 'blocked' },
    picimg: { kind: 'blocked' },
    inp: { kind: 'image', ok: true },
    tiny: { kind: 'image', ok: true },
    bigshown: { kind: 'blocked' },
    bigsmall: { kind: 'blocked' },          // D25: מ-120px בודקים גם בחלקים
    missing: { kind: 'blocked', note: /להוריד/ },
    nosrc: { kind: 'none', ok: false, opacity: '0' },
    lazy: { kind: 'image', ok: true },
    swap: { kind: 'blocked' },
    blob: { kind: 'image', ok: true },
    titled: { kind: 'blocked', title: /^כותרת מקורית$/ },
    sh: { kind: 'blocked' },
    far: { kind: 'pending', outline: 'none' },
    bg: { bg: 'none' },
    vid: { opacity: '0' }
  };

  for (const [id, exp] of Object.entries(expect)) {
    const got = state[id];
    const problems = [];
    if (!got) problems.push('missing element');
    else {
      for (const [k, v] of Object.entries(exp)) {
        const ok = v instanceof RegExp ? v.test(got[k]) : got[k] === v;
        if (!ok) problems.push(`${k}: expected ${v}, got ${JSON.stringify(got[k])}`);
      }
    }
    if (problems.length) { failures++; console.log(`✗ ${id}: ${problems.join('; ')}   ${JSON.stringify(got)}`); }
    else console.log(`✓ ${id}`);
  }

  if (shot) await page.screenshot({ path: shot, fullPage: false });

  // דף לשונית חדשה + הגדרת הצעות החיפוש
  const status = await sw.evaluate(async () => {
    const d = await chrome.privacy.services.searchSuggestEnabled.get({});
    return { suggest: d.value, control: d.levelOfControl };
  });
  if (status.suggest !== false) { failures++; console.log('✗ searchSuggestEnabled', JSON.stringify(status)); }
  else console.log('✓ searchSuggestEnabled=false');

  // יומן ההחלטות (משמש את בודק האתרים)
  const log = await sw.evaluate(() => chrome.runtime.sendMessage({ target: 'offscreen', type: 'log' }));
  const red = Array.isArray(log) && log.find((e) => e.url.includes('/red.png') && e.reason === 'person');
  if (!red || !red.page.startsWith('http://127.0.0.1')) { failures++; console.log('✗ verdict log', JSON.stringify(log && log.slice(0, 3))); }
  else console.log(`✓ verdict log (${log.length} entries)`);
} finally {
  await ctx.close();
  server.close();
  rmSync(tmp, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
process.exit(failures ? 1 : 0);
