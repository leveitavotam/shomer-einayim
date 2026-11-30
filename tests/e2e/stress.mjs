// בדיקת עומס לסינון הטקסט: דף עם 1500 כתבות, שבונה את עצמו מחדש כשמוסיפים לו הודעה (כמו React).
// הרצה: node tests/e2e/stress.mjs --playwright=<path> --chrome=<path>
// נכשל אם הדף לא מגיב, או אם המשימה הארוכה ביותר עוברת 3 שניות (בגרסה 0.9.2 הדף קפא ~68 שניות).
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os';
const require = createRequire(import.meta.url);
const arg = (k, d) => { const a = process.argv.find((x) => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3) : d; };
const here = path.dirname(fileURLToPath(import.meta.url));
const { chromium } = require(arg('playwright', 'playwright-core'));
const ext = path.join(here, '..', '..', 'extension');
// לא headless-shell (לא טוען תוספים): כרום מלא, כמו ב-run.mjs
let chromePath = arg('chrome', process.env.CHROME_PATH || '');
if (!chromePath) { try { chromePath = chromium.executablePath(); } catch (_) { /* ignore */ } }
const html = fs.readFileSync(path.join(here, 'stress.html'));
const server = http.createServer((q, r) => { r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); r.end(html); });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), 'st-')), { executablePath: chromePath || undefined, headless: true,
  args: ['--headless=new', `--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--no-sandbox'] });
const page = await ctx.newPage();
const t0 = Date.now();
await page.goto(`http://127.0.0.1:${server.address().port}/`, { timeout: 60000 }).catch((e) => console.log('goto', e.message));
await page.waitForTimeout(4000);
const r = await Promise.race([page.evaluate(() => ({ lt: Math.round(window.__lt), ltMax: Math.round(window.__ltMax), renders: window.__renders(),
  hidden: document.querySelectorAll('[data-shomer-text-hidden]').length, ph: document.querySelectorAll('[data-shomer-text-ph]').length })),
  new Promise((res) => setTimeout(() => res('NO RESPONSE in 30s'), 30000))]);
console.log(JSON.stringify(r), 'elapsed', Date.now() - t0, 'ms');
await ctx.close(); server.close();
const ok = typeof r === 'object' && r.ltMax < 3000 && r.hidden > 0;
console.log(ok ? 'STRESS PASSED' : 'STRESS FAILED');
process.exit(ok ? 0 : 1);
