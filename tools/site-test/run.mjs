// בודק אתרים אוטומטי: כרום (Chromium) עם התוסף **והמודלים האמיתיים**, על אתרים אמיתיים.
// רץ ב-GitHub Actions של מאגר התוצאות הפרטי (ראו README שם), כי לשם יש אינטרנט.
//
// לכל אתר: גלילה לטעינת תמונות, המתנה לסיום הבדיקות, צילום מסך **אחרי סינון**,
// ספירת מצבי תמונות בדף, ויומן החלטות המנוע (כתובת, סיבה, ודאות, מידות, זמן).
// לא נשמרת אף תמונה מקורית.
//
// שימוש: node tools/site-test/run.mjs --out=DIR [--sites-file=FILE] [--sites="url1 url2"] [--ext=extension]

import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const arg = (name, def = '') => {
  const a = process.argv.find((x) => x.startsWith(`--${name}=`));
  return a ? a.slice(name.length + 3) : def;
};

const out = path.resolve(arg('out', 'site-test-out'));
const ext = path.resolve(arg('ext', path.join(root, 'extension')));
const require = createRequire(import.meta.url);
const { chromium } = require(arg('playwright', process.env.PLAYWRIGHT_CORE || 'playwright-core'));
const chromePath = arg('chrome', process.env.CHROME_PATH || '') || chromium.executablePath();

let sites = arg('sites').split(/\s+/).filter(Boolean);
const sitesFile = arg('sites-file');
if (!sites.length && sitesFile && existsSync(sitesFile)) {
  sites = readFileSync(sitesFile, 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
}
// תמונות רגרסיה (D38): פספוסים שנמצאו בעבר, בגודל התצוגה שבו פוספסו. קובץ במאגר הפרטי: "כתובת רוחב [גובה]" בכל שורה.
// מוגשות מדף מקומי, כדי שייבדקו גם אם האתר המקורי כבר החליף אותן.
const regressFile = arg('regress-file');
let regressServer = null;
if (regressFile && existsSync(regressFile)) {
  const items = readFileSync(regressFile, 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))
    .map((l) => { const [u, w, h] = l.split(/\s+/); return { u, w: Number(w) || 200, h: Number(h) || 0 }; }).filter((x) => /^https?:\/\//.test(x.u));
  if (items.length) {
    const esc = (x) => x.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
    const html = `<!doctype html><meta charset="utf-8"><title>regress</title><body style="display:flex;flex-wrap:wrap;gap:8px">` +
      items.map((x) => `<img src="${esc(x.u)}" style="width:${x.w}px;height:${x.h ? x.h + 'px' : 'auto'};flex:none">`).join('') + '</body>';
    regressServer = http.createServer((_q, r) => { r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); r.end(html); });
    await new Promise((r) => regressServer.listen(0, '127.0.0.1', r));
    sites.unshift(`http://127.0.0.1:${regressServer.address().port}/regress`);
    console.log(`regression page: ${items.length} images`);
  }
}
if (!sites.length) { console.error('אין אתרים לבדיקה'); process.exit(2); }
if (!existsSync(path.join(ext, 'models', 'object_detector.tflite'))) {
  console.error('חסרים מודלים – להריץ קודם npm run fetch-assets'); process.exit(2);
}

mkdirSync(path.join(out, 'shots'), { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36';
const ctx = await chromium.launchPersistentContext(path.join(os.tmpdir(), 'shomer-site-test-profile'), {
  executablePath: chromePath,
  headless: true,
  args: ['--headless=new', `--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--no-sandbox', '--no-first-run', '--lang=he-IL'],
  viewport: { width: 1366, height: 900 },
  userAgent: UA,
  locale: 'he-IL',
  timezoneId: 'Asia/Jerusalem'
});

let sw = ctx.serviceWorkers()[0];
if (!sw) sw = await ctx.waitForEvent('serviceworker', { timeout: 20000 });
const offscreen = (msg) => sw.evaluate((m) => chrome.runtime.sendMessage({ target: 'offscreen', ...m }), msg);
const status = () => sw.evaluate(() => new Promise((res) => {
  // אותה תשובה שחלון התוסף מקבל
  chrome.runtime.sendMessage({ target: 'offscreen', type: 'status' }).then(res, () => res(null));
}));

// מחכים שהמנוע יעלה (טעינת מודלים)
let engine = null;
for (let i = 0; i < 60; i++) {
  try { engine = await status(); } catch (_) { engine = null; }
  if (engine && (engine.modelReady || engine.error)) break;
  // המסמך הנסתר נוצר רק בבקשה הראשונה – יוצרים אותו בעזרת דף ריק
  if (i === 2) { const p = await ctx.newPage(); await p.goto('about:blank'); await p.close(); }
  await sleep(1000);
}
console.log('engine:', JSON.stringify(engine && { modelReady: engine.modelReady, error: engine.error, delegate: engine.delegate }));

async function pageCounts(page) {
  return page.evaluate(() => {
    const dec = (s) => { try { return decodeURIComponent(s); } catch { return s; } };
    const counts = { approved: 0, blocked: 0, pending: 0, hiddenNoSrc: 0, other: 0 };
    const reasons = {};
    const walk = (root) => {
      for (const el of root.querySelectorAll('img, input[type=image i]')) {
        const src = el.getAttribute('src') || '';
        if (!src) { counts.hiddenNoSrc++; continue; }
        if (src.startsWith('data:image/svg')) {
          const svg = dec(src);
          if (svg.includes('ממתינה')) counts.pending++;
          else if (svg.includes('נחסמה') || svg.includes('#f4f5f7')) {
            counts.blocked++;
            const t = (el.getAttribute('title') || '').replace('שומר עיניים: ', '');
            reasons[t] = (reasons[t] || 0) + 1;
          } else counts.approved++;
        } else if (src.startsWith('data:image/') && el.hasAttribute('data-shomer-ok')) counts.approved++;
        else counts.other++;
      }
      for (const e of root.querySelectorAll('*')) if (e.shadowRoot) walk(e.shadowRoot);
    };
    walk(document);
    return { counts, reasons };
  });
}

// דרגת החסימה (D42) לכל הריצה. ברירת מחדל: מחמירה, כמו בתוסף.
const level = ['strict', 'normal', 'lenient'].includes(arg('level')) ? arg('level') : 'strict';
await sw.evaluate((l) => chrome.storage.local.set({ imageLevel: l }), level);
const maxWait = Math.min(Math.max(Number(arg('wait', '30')) || 30, 10), 300);
console.log('level:', level, 'wait:', maxWait);
// D66: זיכרון התוסף = סכום ה-RSS של תהליכי ההרחבה של כרום (מסמך נסתר ו-service worker). לינוקס בלבד.
function extensionRssMB() {
  try {
    const out = execFileSync('ps', ['-eo', 'rss=,args='], { encoding: 'utf8', maxBuffer: 1 << 24 });
    let kb = 0;
    for (const line of out.split('\n')) if (line.includes('--type=renderer') && line.includes('--extension-process')) kb += Number(line.trim().split(/\s+/)[0]) || 0;
    return Math.round(kb / 1024);
  } catch { return null; }
}
// מודל הציורים בכל תמונה שאושרה (probe) או כבוי (off), להשוואת עומס
const artMode = arg('art', 'probe') === 'off' ? 'off' : 'probe';
const report = { startedAt: new Date().toISOString(), engine, level, artMode, sites: [] };
report.rssStartMB = extensionRssMB();
// מצב אבחון (D37): כל הזיהויים בכל האריחים נרשמים ביומן (ציון, גודל, אריח) – לניתוח חסימות שגויות
report.diag = await offscreen({ type: 'diag', detail: true, artProbe: artMode === 'probe' }).catch((e) => ({ error: String(e).slice(0, 100) }));
console.log('diag:', JSON.stringify(report.diag));

for (let i = 0; i < sites.length; i++) {
  const url = sites[i];
  const host = (() => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return 'site'; } })();
  const entry = { url, host, ok: false };
  console.log(`\n[${i + 1}/${sites.length}] ${url}`);
  await offscreen({ type: 'log', clear: true }).catch(() => {});
  const page = await ctx.newPage();
  const t0 = Date.now();
  try {
    const resp = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    entry.httpStatus = resp ? resp.status() : null;
    entry.title = await page.title().catch(() => '');
    await sleep(4000);
    // גלילה למטה בשלבים כדי להפעיל טעינה עצלה, ואז חזרה למעלה
    for (let s = 0; s < 10; s++) { await page.mouse.wheel(0, 800); await sleep(700); }
    await page.evaluate(() => window.scrollTo(0, 0));
    const settleStart = Date.now();
    // מחכים שהבדיקות יסתיימו (אין "ממתינה" בחלק העליון, או עד maxWait שניות)
    let last = null;
    for (let w = 0; w < maxWait; w++) {
      last = await pageCounts(page);
      if (last.counts.pending === 0) break;
      await sleep(1000);
    }
    // D66: כמה זמן אחרי הגלילה עד שלא נשארו תמונות ממתינות (או עד סוף ההמתנה)
    entry.settleSec = Math.round((Date.now() - settleStart) / 1000);
    entry.settled = !!last && last.counts.pending === 0;
    entry.dom = await pageCounts(page);
    const shot = `shots/${String(i + 1).padStart(2, '0')}-${host}.jpg`;
    await page.screenshot({ path: path.join(out, shot), type: 'jpeg', quality: 70 });
    const full = `shots/${String(i + 1).padStart(2, '0')}-${host}-full.jpg`;
    const height = await page.evaluate(() => document.documentElement.scrollHeight);
    await page.screenshot({ path: path.join(out, full), type: 'jpeg', quality: 55, fullPage: true, clip: { x: 0, y: 0, width: 1366, height: Math.min(height, 5000) } });
    entry.shots = [shot, full];
    entry.ok = true;
  } catch (e) {
    entry.error = String(e && e.message || e).split('\n')[0];
    console.log('  error:', entry.error);
  }
  entry.seconds = Math.round((Date.now() - t0) / 1000);
  entry.rssMB = extensionRssMB();
  entry.log = await offscreen({ type: 'log' }).catch(() => []);
  console.log(`  dom: ${JSON.stringify(entry.dom && entry.dom.counts)}  verdicts: ${entry.log.length}`);
  report.sites.push(entry);
  await page.close().catch(() => {});
}

report.engineEnd = await status().catch(() => null);
// D68: אילו אתרים סומנו כאתרי ציורים
report.artSites = await sw.evaluate(async () => Object.keys((await chrome.storage.local.get({ artSites: {} })).artSites)).catch(() => null);
report.rssMaxMB = Math.max(...report.sites.map((s) => s.rssMB || 0), report.rssStartMB || 0);
report.finishedAt = new Date().toISOString();
writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
await ctx.close();
if (regressServer) regressServer.close();
console.log('\nreport:', path.join(out, 'report.json'));
