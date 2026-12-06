// בדיקה מקצה לקצה: טוען את התוסף בכרום אמיתי (headless) עם מודל מזויף,
// פותח דף בדיקה מקומי ומוודא את מצב כל תמונה.
// שימוש: node tests/e2e/run.mjs [--chrome=/path/to/chrome] [--playwright=/path/to/playwright-core] [--shot=out.png]
// דורש: Chrome / Chrome for Testing (שמאפשר --load-extension), playwright-core, python3 + Pillow.

import http from 'node:http';
import https from 'node:https';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import os from 'node:os';
import vm from 'node:vm';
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
const testManifestPath = path.join(ext, 'manifest.json');
const testManifest = JSON.parse(readFileSync(testManifestPath, 'utf8'));
testManifest.permissions.push('declarativeNetRequestFeedback');
writeFileSync(testManifestPath, JSON.stringify(testManifest));
rmSync(path.join(ext, 'vendor'), { recursive: true, force: true });
mkdirSync(path.join(ext, 'vendor', 'mediapipe', 'wasm'), { recursive: true });
cpSync(path.join(here, 'fake-vision_bundle.mjs'), path.join(ext, 'vendor', 'mediapipe', 'vision_bundle.mjs'));
mkdirSync(path.join(ext, 'models'), { recursive: true });
writeFileSync(path.join(ext, 'vendor', 'ASSETS.json'), JSON.stringify({
  extensionVersion: testManifest.version, mediapipeTasksVision: 'fake',
  modelHashes: { 'object_detector.tflite': 'a'.repeat(64), 'face_detector.tflite': 'b'.repeat(64) }
}));
writeFileSync(path.join(ext, 'models', 'object_detector.tflite'), 'fake');
writeFileSync(path.join(ext, 'models', 'face_detector.tflite'), 'fake');
cpSync(path.join(here, 'fake-artwork.mjs'), path.join(ext, 'lib', 'artwork.mjs'));

const fixtures = path.join(tmp, 'fixtures');
execFileSync('python3', [path.join(here, 'make-fixtures.py'), fixtures], { stdio: 'inherit' });

// ---- שרת מקומי
const types = { '.wav': 'audio/wav', '.png': 'image/png', '.jpg': 'image/jpeg', '.gif': 'image/gif', '.html': 'text/html; charset=utf-8' };
let diskImage = 'disk-gray.png';
let netFreeAnswer = 'unavailable';
let rejectTransientImage = true;
let delayedImageStarted;
let releaseDelayedImage;
const delayedImage = new Promise((resolve) => { releaseDelayedImage = resolve; });
const delayedImageRequested = new Promise((resolve) => { delayedImageStarted = resolve; });
const server = http.createServer(async (req, res) => {
  const u0 = new URL(req.url, 'http://x');
  const hostHdr = (req.headers.host || '').split(':')[0];
  if (u0.pathname === '/isnew') {
    res.writeHead(200, { 'cache-control': 'no-store' });
    res.end(netFreeAnswer);
    return;
  }
  // שירות DNS משפחתי מדומה (D31): adult-test ← 0.0.0.0
  if (u0.pathname === '/dns-query') {
    const name = u0.searchParams.get('name') || '';
    res.writeHead(200, { 'content-type': 'application/dns-json' });
    res.end(JSON.stringify({ Answer: [{ data: name.includes('adult-test') ? '0.0.0.0' : '127.0.0.1' }] }));
    return;
  }
  if (hostHdr !== '127.0.0.1') {            // אתרים "חיצוניים" בבדיקה (ממופים ל-127.0.0.1)
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<html><body><h1 id="orig">ORIGINAL ${hostHdr}</h1><div id="url">${req.url.replace(/</g, '')}</div></body></html>`);
    return;
  }
  const p = decodeURIComponent(u0.pathname);
  if (p === '/transient.png' || p === '/pause-pending.png') {
    if (p === '/transient.png' && rejectTransientImage) {
      res.writeHead(503, { 'cache-control': 'no-store' });
      res.end();
      return;
    }
    if (p === '/pause-pending.png') {
      delayedImageStarted();
      await delayedImage;
    }
    res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' });
    res.end(readFileSync(path.join(fixtures, 'red.png')));
    return;
  }
  if (p === '/disk-cache.png') {
    res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' });
    res.end(readFileSync(path.join(fixtures, diskImage)));
    return;
  }
  const file = p === '/' ? path.join(here, 'page.html')
    : p === '/news.html' ? path.join(here, 'news.html')
    : p === '/art.html' ? path.join(here, 'art.html')
    : path.join(fixtures, path.basename(p));
  if (!existsSync(file)) { res.writeHead(404); res.end('nope'); return; }
  const headers = { 'content-type': types[path.extname(file)] || 'application/octet-stream' };
  if (p === '/') headers['permissions-policy'] = 'camera=()';
  const bytes = readFileSync(file);
  if (p === '/tone.wav') {
    headers['accept-ranges'] = 'bytes';
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
    if (range) {
      const start = Number(range[1]);
      const end = Math.min(range[2] ? Number(range[2]) : bytes.length - 1, bytes.length - 1);
      if (start > end) {
        res.writeHead(416, { 'content-range': `bytes */${bytes.length}` });
        res.end();
        return;
      }
      const chunk = bytes.subarray(start, end + 1);
      res.writeHead(206, { ...headers, 'content-range': `bytes ${start}-${end}/${bytes.length}`, 'content-length': chunk.length });
      res.end(chunk);
      return;
    }
    headers['content-length'] = bytes.length;
  }
  res.writeHead(200, headers);
  res.end(bytes);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}/`;

const netFreeModule = path.join(ext, 'lib/netfree.js');
writeFileSync(netFreeModule, readFileSync(netFreeModule, 'utf8')
  .replace('https://api.internal.netfree.link/isnew', base + 'isnew'));

// מסמכי HTTPS מקומיים עם שמות הספקים, ללא בקשות לספקים או כניסה לחשבון.
const cert = path.join(tmp, 'compat-cert.pem');
const key = path.join(tmp, 'compat-key.pem');
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
  '-subj', '/CN=browser-compatibility-test', '-keyout', key, '-out', cert], { stdio: 'ignore' });
let gmailFixtureColor = 'gray';
const gmailAsset = 'https://ssl.gstatic.com/ui/v1/icons/mail/gm3/1x/refresh_baseline_nv700_20dp.png';
const compatServer = https.createServer({ cert: readFileSync(cert), key: readFileSync(key) }, (req, res) => {
  const { pathname } = new URL(req.url, 'https://test.example');
  if (pathname.endsWith('/images/cleardot.gif')) {
    res.writeHead(200, { 'content-type': 'image/gif' });
    res.end(Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64'));
    return;
  }
  if (pathname.endsWith('/mutable.png')) {
    res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' });
    res.end(readFileSync(path.join(fixtures, gmailFixtureColor + '.png')));
    return;
  }
  if (pathname.endsWith('/fixture.png')) {
    res.writeHead(200, { 'content-type': 'image/png' });
    res.end(readFileSync(path.join(fixtures, 'red.png')));
    return;
  }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  if (pathname.startsWith('/mail/')) {
    res.end(`<div class="G-atb" role="toolbar">
      <button id="archive" aria-label="Archive" style="width:32px;height:32px;background-image:url(fixture.png)"></button>
      <button id="gmail-refresh" aria-label="רענון" style="width:32px;height:32px">
        <span id="gmail-original" class="T-I-J3" style="display:block;width:20px;height:20px;background-image:url(${gmailAsset})"></span>
      </button>
      <button id="gmail-spacer-button" aria-label="ישן יותר"><img class="T-I-J3" id="gmail-spacer" src="/mail/u/0/images/cleardot.gif"></button>
      <button id="gmail-help" aria-label="תמיכה" style="width:32px;height:32px"><svg width="16" height="16" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6"/></svg></button>
      <button id="text-action" aria-label="Visible action">Visible action</button>
      </div><article class="a3s"><div class="G-atb"><button id="mail-body" aria-label="Mail content" style="background-image:url(${gmailAsset})"></button></div></article>
      <video id="mail-video"></video><video id="mail-video-native" disablepictureinpicture></video>
      <article id="mail-text"><p>נעצר חשוד באונס</p></article>
      <img id="mail-image" width="160" height="120" src="fixture.png">
      <picture><source srcset="mutable.png"><img id="mail-mutable" width="160" height="120" src="mutable.png"></picture>`);
    return;
  }
  res.end('<img id="challenge" width="160" height="120" src="fixture.png">');
});
await new Promise((resolve) => compatServer.listen(0, '127.0.0.1', resolve));
const compatOrigin = (host) => `https://${host}:${compatServer.address().port}`;

// ---- כרום
const ctx = await chromium.launchPersistentContext(path.join(tmp, 'profile'), {
  executablePath: chromePath,
  headless: true,
  args: [
    '--headless=new',
    `--disable-extensions-except=${ext}`,
    `--load-extension=${ext}`,
    '--no-sandbox',
    '--no-first-run',
    '--ignore-certificate-errors',
    '--host-resolver-rules=MAP adult-test.example 127.0.0.1, MAP normal-test.example 127.0.0.1, MAP normal2-test.example 127.0.0.1, MAP xxx-test.example 127.0.0.1, MAP personal-block.example 127.0.0.1, MAP www.google.com 127.0.0.1, MAP newassets.hcaptcha.com 127.0.0.1, MAP challenges.cloudflare.com 127.0.0.1, MAP mail.google.com 127.0.0.1'
  ],
  viewport: { width: 1300, height: 1000 }
});

let failures = 0;
try {
  // מחכים שה-service worker של התוסף יעלה
  let sw = ctx.serviceWorkers()[0];
  if (!sw) sw = await ctx.waitForEvent('serviceworker', { timeout: 15000 });

  // ההתקנה רושמת את הסקריפטים באופן אסינכרוני. בודקים ניווט אחרי שההתקנה הושלמה.
  await sw.evaluate(async () => {
    for (let i = 0; i < 100; i++) {
      const scripts = await chrome.scripting.getRegisteredContentScripts({ ids: ['shomer-main'] });
      if (scripts.length) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('Filtering content scripts were not registered at installation');
  });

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
        outlineColor: getComputedStyle(el).outlineColor,
        relaxed: el.hasAttribute('data-shomer-relaxed'),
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
    ok: { kind: 'image', ok: true, outline: 'solid', title: '', relaxed: false },
    midface: { kind: 'blocked', note: /פנים \(ודאות 50%\)/ },
    person: { kind: 'blocked', note: /דמות אדם/, outline: 'none' },
    face: { kind: 'blocked', note: /פנים/ },
    low: { kind: 'blocked', note: /דמות אדם \(ודאות 20%\)/ },
    anim: { kind: 'blocked', note: /מונפשת/ },
    srcset: { kind: 'blocked' },
    picimg: { kind: 'blocked' },
    inp: { kind: 'image', ok: true },
    tiny: { kind: 'image', ok: true, title: '' },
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

  // D50: מדיניות הדפדפן, נגן שנוסף אחרי הטעינה והגנה בתוך Shadow DOM.
  const pip = await page.evaluate(async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const root = host.attachShadow({ mode: 'open' });
    const video = document.createElement('video');
    root.append(video);
    await new Promise(requestAnimationFrame);
    const marked = video.disablePictureInPicture;
    video.removeAttribute('disablepictureinpicture');
    await new Promise(requestAnimationFrame);
    const reapplied = video.disablePictureInPicture;
    let rejection = '';
    try { await video.requestPictureInPicture(); } catch (error) { rejection = error.name; }
    const cameraAllowed = (document.permissionsPolicy || document.featurePolicy).allowsFeature('camera');
    host.remove();
    return { enabled: document.pictureInPictureEnabled, cameraAllowed, marked, reapplied, rejection };
  });
  if (pip.enabled || pip.cameraAllowed || !pip.marked || !pip.reapplied || pip.rejection !== 'SecurityError') {
    failures++; console.log('✗ video PiP policy or video protection', pip);
  } else console.log('D50: browser PiP denied, existing response policy preserved, dynamic shadow video protected');

  // D51: נגן עם פקדים מובנים ונגן אתר עם כפתור הפעלה נפרד וכתוביות HTML.
  await page.evaluate(() => {
    const holder = document.createElement('section');
    holder.id = 'audio-test';
    holder.innerHTML = `<video id="native-audio" controls preload="auto" src="/tone.wav" width="240" height="135"></video>
      <div id="custom-player" style="position:relative;width:240px;height:135px">
        <video id="custom-audio" preload="auto" src="/tone.wav" width="240" height="135"></video>
        <button id="site-play" style="position:absolute;bottom:0;left:0">הפעלה של האתר</button>
        <span id="site-captions" style="position:absolute;bottom:25px;left:0">כתוביות של האתר</span>
      </div>`;
    holder.querySelector('#site-play').addEventListener('click', () => holder.querySelector('#custom-audio').play());
    document.body.prepend(holder);
  });
  const native = page.locator('#native-audio + [data-shomer-audio]');
  const custom = page.locator('#custom-audio + [data-shomer-audio]');
  await native.getByText('מצב שמע בלבד', { exact: false }).waitFor();
  await custom.locator('details:not([open])').waitFor();
  await native.getByRole('button', { name: 'הפעלה', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('#native-audio').currentTime > 0);
  await native.getByRole('button', { name: 'השהיה', exact: true }).click();
  const beforeSeek = await page.locator('#native-audio').evaluate((video) => video.currentTime);
  await native.getByRole('button', { name: '10 שניות קדימה' }).click();
  await page.waitForFunction((start) => {
    const video = document.querySelector('#native-audio');
    return video.paused && !video.seeking && Math.abs(video.currentTime - start - 10) < 0.5 &&
      getComputedStyle(video).opacity === '0';
  }, beforeSeek);
  await native.getByRole('button', { name: 'השתקה', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('#native-audio').muted);
  await page.locator('#site-play').click();
  await page.waitForFunction(() => document.querySelector('#custom-audio').currentTime > 0);
  if (!await page.locator('#site-captions').isVisible()) { failures++; console.log('✗ separate captions hidden'); }
  await custom.locator('summary').click();
  await custom.getByRole('button', { name: 'השהיה', exact: true }).click();
  await page.locator('#custom-audio').evaluate((video) => { video.src = '/tone.wav?next'; });
  await custom.getByRole('button', { name: 'הפעלה', exact: true }).click();
  await page.waitForFunction(() => {
    const video = document.querySelector('#custom-audio');
    return !video.paused && video.currentTime > 0 && video.currentTime < 5 && getComputedStyle(video).opacity === '0';
  });
  await page.locator('#audio-test').evaluate((el) => el.remove());
  console.log('D51: audio controls play, pause, seek, mute and handle source changes; site controls and captions remain usable');

  // G15/G16: הסינון פעיל ב-Gmail ובדף המארח, והאתגר נשאר מוצג בתוך מסגרת הספק.
  {
    const gmail = await ctx.newPage();
    await gmail.route(gmailAsset, (route) => route.fulfill({ path: path.join(fixtures, 'gray.png'), contentType: 'image/png' }));
    const ruleIds = await sw.evaluate(async (url) => {
      const getRules = async (image, initiator) => {
        const result = await chrome.declarativeNetRequest.testMatchOutcome({ url: image, initiator, type: 'image' });
        return result.matchedRules.map((rule) => rule.ruleId);
      };
      return {
        original: await getRules(url, 'https://mail.google.com'),
        otherAsset: await getRules(url + '?changed', 'https://mail.google.com'),
        otherSite: await getRules(url, 'https://example.com')
      };
    }, gmailAsset);
    if (!ruleIds.original.includes(13) || !ruleIds.otherAsset.includes(1) || !ruleIds.otherSite.includes(1)) {
      failures++; console.log('✗ Gmail original icon network rule scope', ruleIds);
    }
    const legacyContext = vm.createContext({});
    vm.runInContext(readFileSync(path.join(root, 'extension/content/textfilter-lib.js'), 'utf8'), legacyContext);
    const legacyText = { ...legacyContext.__shomerText.DEFAULTS, enabled: false };
    await sw.evaluate((textFilter) => chrome.storage.local.set({
      textFilter, gmailFilters: { images: true, text: false }
    }), legacyText);
    await gmail.goto(compatOrigin('mail.google.com') + '/mail/u/0/');
    await gmail.locator('#archive[data-shomer-gmail-icon="⇩"]').waitFor();
    await gmail.locator('#gmail-original[data-shomer-gmail-native-icon]').waitFor();
    await gmail.waitForFunction(() => document.querySelector('#gmail-spacer').naturalWidth === 1);
    await gmail.locator('#gmail-help svg[data-shomer-ok]').waitFor();
    await gmail.locator('#gmail-help:not([data-shomer-gmail-icon])').waitFor();
    const labels = await gmail.evaluate(() => ({
      archive: getComputedStyle(document.querySelector('#archive'), '::after').content,
      refresh: document.querySelector('#gmail-refresh').getAttribute('data-shomer-gmail-icon'),
      original: getComputedStyle(document.querySelector('#gmail-original')).backgroundImage,
      bodyBackground: getComputedStyle(document.querySelector('#mail-body')).backgroundImage,
      width: document.querySelector('#archive').getBoundingClientRect().width,
      help: document.querySelector('#gmail-help').hasAttribute('data-shomer-gmail-icon'),
      background: getComputedStyle(document.querySelector('#archive')).backgroundImage,
      text: document.querySelector('#text-action').hasAttribute('data-shomer-gmail-icon'),
      body: document.querySelector('#mail-body').hasAttribute('data-shomer-gmail-icon')
    }));
    if (labels.archive !== '"⇩"' || labels.refresh !== null || labels.width !== 32 || labels.help ||
        labels.original !== `url("${gmailAsset}")` || labels.bodyBackground !== 'none' ||
        labels.background !== 'none' || labels.text || labels.body) {
      failures++; console.log('✗ Gmail toolbar scope', labels);
    }
    await gmail.locator('#archive').evaluate((el) => el.setAttribute('aria-label', 'Move'));
    await gmail.locator('#archive[data-shomer-gmail-icon="↪"]').waitFor();
    await gmail.waitForFunction(() => document.querySelector('#mail-image').hasAttribute('data-shomer-ph') &&
      (document.querySelector('#mail-image').getAttribute('title') || '').includes('דמות אדם'));
    console.log('G15: original Gmail asset restored only in the toolbar; mail backgrounds blocked and missing icons have compact fallbacks');
    const gmailOptions = await ctx.newPage();
    await gmailOptions.goto(`chrome-extension://${new URL(sw.url()).host}/popup/popup.html`);
    await gmail.locator('#mail-text[data-shomer-text-hidden]').waitFor({ state: 'attached' });
    await gmail.locator('#mail-mutable[data-shomer-ok]:not([data-shomer-ph])').waitFor();

    if (await gmailOptions.locator('#gmail-text, #enabled').count()) {
      failures++; console.log('✗ obsolete text-disabling controls are visible');
    }
    await gmail.locator('#mail-image[data-shomer-ph]').waitFor();
    await gmail.locator('#mail-video[disablepictureinpicture]').waitFor({ state: 'attached' });
    await gmailOptions.locator('#gmail-images').uncheck();
    await gmail.locator('#mail-video:not([disablepictureinpicture])').waitFor({ state: 'attached' });
    await gmail.locator('#mail-video-native[disablepictureinpicture]').waitFor({ state: 'attached' });
    await gmail.waitForFunction(async () => {
      const img = document.querySelector('#mail-image');
      const mutable = document.querySelector('#mail-mutable');
      if (img.getAttribute('src') !== 'fixture.png' || img.hasAttribute('data-shomer-ph') ||
          getComputedStyle(img).visibility !== 'visible' ||
          mutable.previousElementSibling.getAttribute('srcset') !== 'mutable.png') return false;
      await img.decode().catch(() => {});
      return img.naturalWidth > 0;
    });
    await gmail.locator('#archive[data-shomer-gmail-icon]').waitFor({ state: 'detached' });
    await gmail.reload();
    await gmail.locator('#mail-text[data-shomer-text-hidden]').waitFor({ state: 'attached' });
    await gmail.waitForFunction(() => document.querySelector('#mail-image').naturalWidth > 0);

    // אותה כתובת שאושרה בעבר מחזירה עכשיו תמונה אחרת.
    gmailFixtureColor = 'red';
    await gmailOptions.locator('#gmail-images').check();
    await gmail.locator('#mail-video[disablepictureinpicture]').waitFor({ state: 'attached' });
    await gmail.locator('#mail-mutable[data-shomer-ph][title*="דמות אדם"]').waitFor();
    await gmail.locator('#mail-image[data-shomer-ph][title*="דמות אדם"]').waitFor();
    await gmail.locator('#mail-text[data-shomer-text-hidden]').waitFor({ state: 'attached' });
    await gmail.locator('#mail-text[data-shomer-text-hidden]').waitFor({ state: 'attached' });
    console.log('G18: Gmail images toggle independently while legacy text-disable settings are ignored');
    await gmailOptions.close();
    await gmail.close();

    const cases = [
      ['www.google.com', '/recaptcha/api2/anchor'],
      ['newassets.hcaptcha.com', '/captcha/v1/hcaptcha.html'],
      ['challenges.cloudflare.com', '/cdn-cgi/challenge-platform/test'],
      ['www.google.com', '/recaptcha-lookalike/test']
    ];
    for (const [i, [host, route]] of cases.entries()) {
      await page.evaluate(({ id, url }) => {
        const frame = document.createElement('iframe');
        frame.id = id;
        frame.src = url;
        document.body.prepend(frame);
      }, { id: 'challenge-' + i, url: compatOrigin(host) + route });
      const frame = page.frameLocator('#challenge-' + i);
      if (i === cases.length - 1) {
        await frame.locator('#challenge[data-shomer-ph][title*="דמות אדם"]').waitFor();
      } else {
        await frame.locator('#challenge').waitFor({ state: 'attached' });
        const shown = await frame.locator('#challenge').evaluate(async (img) => {
          await img.decode().catch(() => {});
          return { width: img.naturalWidth, visibility: getComputedStyle(img).visibility,
            opacity: getComputedStyle(img).opacity, src: img.getAttribute('src'), url: location.href };
        });
        if (!shown.width || shown.visibility !== 'visible' || shown.opacity !== '1' || shown.src !== 'fixture.png') {
          failures++; console.log('✗ CAPTCHA frame', host, shown);
        }
      }
      await page.locator('#challenge-' + i).evaluate((el) => el.remove());
    }
    console.log('G16: CAPTCHA frame visibility and ordinary-path filtering checked');
  }

  // דף לשונית חדשה + הגדרת הצעות החיפוש
  const status = await sw.evaluate(async () => {
    const d = await chrome.privacy.services.searchSuggestEnabled.get({});
    return { suggest: d.value, control: d.levelOfControl };
  });
  if (status.suggest !== false) { failures++; console.log('✗ searchSuggestEnabled', JSON.stringify(status)); }
  else console.log('✓ searchSuggestEnabled=false');

  // ---------------- דרגות חסימה + שקיפות + דיווח על פספוס (D41–D43)
  {
    const extId0 = new URL(sw.url()).host;
    const ctl = await ctx.newPage();
    await ctl.goto(`chrome-extension://${extId0}/popup/popup.html`);
    const send = (m) => ctl.evaluate((mm) => chrome.runtime.sendMessage(mm), m);
    const r1 = await send({ type: 'shomer:setLevel', level: 'normal' });
    const r2 = await send({ type: 'shomer:setLevel', level: 'normal', confirmed: true });
    if (!r1.needConfirm || r2.level !== 'normal') { failures++; console.log('✗ setLevel confirm', JSON.stringify([r1, r2])); }
    else console.log('✓ lenient level needs confirmation');
    const lp = await ctx.newPage();
    await lp.goto(base + '?level-test');      // כתובת ייחודית, כדי למצוא את הלשונית
    await lp.waitForTimeout(5000);
    const lv = await lp.evaluate(() => {
      const g = (id) => { const el = document.getElementById(id); const src = el.getAttribute('src') || '';
        return { kind: src.startsWith('data:image/svg') ? 'svg' : src.startsWith('data:image/') ? 'image' : 'other',
          relaxed: el.hasAttribute('data-shomer-relaxed'), title: el.getAttribute('title') || '', color: getComputedStyle(el).outlineColor }; };
      return { midface: g('midface'), ok: g('ok'), person: g('person'), low: g('low') };
    });
    const lvOk = lv.midface.kind === 'image' && lv.midface.relaxed && /247, 144, 9/.test(lv.midface.color) &&
      lv.midface.title === '' &&
      lv.ok.kind === 'image' && !lv.ok.relaxed && lv.person.kind === 'svg' && lv.low.kind === 'svg';
    if (!lvOk) { failures++; console.log('✗ normal level', JSON.stringify(lv)); }
    else console.log('✓ normal level: orange frame, no approval tooltip');
    if (await lp.locator('[data-shomer-image-info]').count()) {
      failures++; console.log('✗ labels are visible before opt-in');
    }
    await lp.evaluate(() => {
      const wrapper = document.createElement('div');
      wrapper.id = 'clipped-product';
      wrapper.style.cssText = 'overflow:hidden;width:160px;height:120px';
      const img = document.createElement('img');
      img.width = 160;
      img.height = 120;
      img.src = '/gray.png?product-card';
      wrapper.append(img);
      document.body.prepend(wrapper);
    });
    await lp.locator('#clipped-product img[data-shomer-ok]:not([data-shomer-ph])').waitFor();
    await ctl.getByText('פרטים לאבחון', { exact: true }).click();
    const infoToggle = ctl.locator('#show-image-info');
    await infoToggle.check();
    const badge = lp.locator('#midface + [data-shomer-image-info]');
    await badge.filter({ hasText: 'פנים 50% (סף 70%)' }).waitFor();
    await badge.filter({ hasText: 'בדרגה המחמירה הייתה נחסמת' }).waitFor();
    const clippedBadge = lp.locator('#clipped-product + [data-shomer-image-info]');
    await clippedBadge.filter({ hasText: 'סף 18%' }).waitFor();
    const clipping = await lp.evaluate(() =>
      document.querySelector('#clipped-product + [data-shomer-image-info]').getBoundingClientRect().top >=
      document.querySelector('#clipped-product').getBoundingClientRect().bottom);
    if (!clipping) { failures++; console.log('✗ image information overlaps the clipped wrapper'); }
    await lp.locator('#tiny + [data-shomer-image-info]').filter({ hasText: 'תמונה זעירה' }).waitFor();
    if (await lp.locator('#person + [data-shomer-image-info]').count()) {
      failures++; console.log('✗ approval label shown under blocked image');
    }
    await infoToggle.uncheck();
    await badge.waitFor({ state: 'detached' });
    await clippedBadge.waitFor({ state: 'detached' });
    console.log('D55: opt-in image information appears and disappears on open tabs');
    if (shot) await lp.screenshot({ path: shot.replace(/\.png$/, '-level.png') });

    // G14: עמוד דינמי יוצר מחדש רכיב שנעלם בגלילה, עם אותו מקור וגודל.
    const diagnostics = (type) => send({ target: 'offscreen', type });
    const replay = async (file, width = 160, reuse = false) => lp.evaluate(async ({ file, width, reuse }) => {
      const previous = document.getElementById('scroll-image');
      window.scrollTo(0, document.documentElement.scrollHeight);
      if (!reuse) previous?.remove();
      await new Promise(requestAnimationFrame);
      window.scrollTo(0, 0);
      const img = reuse ? previous : document.createElement('img');
      img.id = 'scroll-image';
      img.width = width;
      img.height = width;
      img.style.width = img.style.height = `${width}px`;
      const started = performance.now();
      img.src = file;
      if (!reuse) document.body.prepend(img);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { observer.disconnect(); reject(new Error('Image did not settle')); }, 5000);
        const observer = new MutationObserver(() => {
          const src = img.getAttribute('src') || '';
          if (!img.hasAttribute('data-shomer-ok') || !src.startsWith('data:image/')) return;
          // תמונה חלופית קטנה מציגה שעון חול וצבע רקע גם כשהכיתוב לא נכנס.
          if (src.startsWith('data:image/svg') && decodeURIComponent(src).includes('fill="#eef4fb"')) return;
          clearTimeout(timer);
          observer.disconnect();
          resolve({ shown: !img.hasAttribute('data-shomer-ph'), ms: Math.round(performance.now() - started), src });
        });
        observer.observe(img, { attributes: true });
      });
    }, { file, width, reuse });

    const scrollUrl = '/gray.png?scroll-replay';
    const first = await replay(scrollUrl);
    const before = await diagnostics('status');
    const repeats = [];
    for (let i = 0; i < 5; i++) repeats.push(await replay(scrollUrl));
    repeats.push(await replay(scrollUrl, 160, true));
    const after = await diagnostics('status');
    const checks = after.checked - before.checked;
    const messages = (await diagnostics('log')).filter((entry) => entry.url.endsWith(scrollUrl)).length;
    console.log(`G14: ${messages - 1} repeat verifier requests, ${checks} new engine checks, settle times ${repeats.map((r) => r.ms).join(', ')} ms`);
    if (!first.shown || repeats.some((r) => !r.shown || r.src !== first.src) || messages !== 1 || checks !== 0) {
      failures++;
      console.log('✗ scroll recreation/source reset reuses only the previously checked bytes');
    }
    const resized = await replay(scrollUrl, 48);
    const resizedRequests = (await diagnostics('log')).filter((entry) => entry.url.endsWith(scrollUrl));
    if (!resized.shown || !resizedRequests.slice(messages).some((entry) => entry.displayPx === 48)) {
      failures++;
      console.log('✗ a different display size must be verified', resizedRequests.map((entry) => entry.displayPx));
    }
    const normalReplay = await replay('/magenta.png');
    if (!normalReplay.shown) { failures++; console.log('✗ normal approval before level change'); }
    await send({ type: 'shomer:setLevel', level: 'strict' });
    const strictReplay = await replay('/magenta.png');
    if (strictReplay.shown) { failures++; console.log('✗ stale approval after level change'); }
    await send({ type: 'shomer:setLevel', level: 'normal', confirmed: true });
    await replay('/magenta.png');

    // דיווח: קליק ימני על התמונה ← (כמו לחיצה בתפריט) הודעה ללשונית
    await lp.click('#midface', { button: 'right' });
    const sent = await sw.evaluate(async (u) => {
      const tabs = await chrome.tabs.query({});
      const t = tabs.find((x) => x.url === u);
      return chrome.tabs.sendMessage(t.id, { type: 'shomer:reportMiss' }, { frameId: 0 });
    }, lp.url());
    await lp.waitForTimeout(800);
    const afterRep = await lp.evaluate(() => (document.getElementById('midface').getAttribute('src') || '').slice(0, 20));
    const st = await sw.evaluate(async () => chrome.storage.local.get({ imageReports: [], imageBlock: {} }));
    const rep0 = st.imageReports[0] || {};
    if (!sent.ok || !afterRep.startsWith('data:image/svg') || st.imageReports.length !== 1 || !/magenta\.png$/.test(rep0.url) ||
        rep0.level !== 'normal' || !rep0.relaxed || rep0.fmax !== 0.5 || (st.imageBlock.hashes || []).length !== 1) {
      failures++; console.log('✗ miss report', JSON.stringify({ sent, afterRep, st }));
    } else console.log('✓ miss report: hidden immediately, saved with scores, blocklisted');
    const blockedReplay = await replay('/magenta.png');
    if (blockedReplay.shown) { failures++; console.log('✗ stale approval after miss report'); }
    // אותה תמונה מכתובת אחרת (אותם בייטים) ← נחסמת לפי הטביעה; ובטעינה מחדש – לפי הכתובת
    await lp.evaluate(() => { document.getElementById('ok').src = '/magenta.png?copy=1'; });
    await lp.reload();
    await lp.waitForTimeout(4000);
    const rel = await lp.evaluate(() => ['midface'].map((id) => { const el = document.getElementById(id);
      return (el.getAttribute('title') || '') + '|' + (el.getAttribute('src') || '').slice(0, 15); }));
    await lp.evaluate(() => { document.getElementById('ok').src = '/magenta.png?copy=1'; });
    await lp.waitForTimeout(3000);
    const copy = await lp.evaluate(() => { const el = document.getElementById('ok'); return (el.getAttribute('title') || '') + '|' + (el.getAttribute('src') || '').slice(0, 15); });
    if (!/דווחה/.test(rel[0]) || !/דווחה/.test(copy)) { failures++; console.log('✗ reported stays blocked', JSON.stringify({ rel, copy })); }
    else console.log('✓ reported image blocked after reload and from another URL (hash)');
    const r3 = await send({ type: 'shomer:setLevel', level: 'strict' });
    if (r3.level !== 'strict') { failures++; console.log('✗ back to strict', JSON.stringify(r3)); } else console.log('✓ stricter level needs no confirmation');
    await sw.evaluate(() => chrome.storage.local.set({ imageReports: [], imageBlock: { urls: [], hashes: [] } }));
    await lp.close(); await ctl.close();
  }

  // ---------------- חסימת אתרים + חיפוש בטוח (D31)
  const port = server.address().port;
  await sw.evaluate(async (cfg) => { await chrome.storage.local.set({ siteFilter: cfg, siteCache: {} }); },
    { enabled: true, doh: [`http://127.0.0.1:${port}/dns-query`], block: ['personal-block.example'], allow: [], timeoutMs: 1500 });
  await new Promise((r) => setTimeout(r, 500));
  const sp = await ctx.newPage();
  const visit = async (host, pathq = '/') => {
    await sp.goto(`http://${host}:${port}${pathq}`).catch(() => {});
    await sp.waitForTimeout(2000);
    const url = sp.url();
    const pending = await sp.evaluate(() => document.documentElement.hasAttribute('data-shomer-site-pending')).catch(() => null);
    return { blocked: url.startsWith('chrome-extension://') && url.includes('/blocked/'), url, pending };
  };
  const siteExp = [
    ['adult-test.example', true, 'family-dns'], ['normal-test.example', false], ['xxx-test.example', true, 'name'],
    ['personal-block.example', true], ['adult-test.example', true, 'list']
  ];
  for (const [h, want, why] of siteExp) {
    const r = await visit(h);
    const okWhy = !why || r.url.includes('r=' + why);
    if (r.blocked !== want || !okWhy || (!want && r.pending)) { failures++; console.log(`✗ site ${h}: ${JSON.stringify(r)}`); }
    else console.log(`✓ site ${h} ${want ? 'blocked' + (why ? ' (' + why + ')' : '') : 'allowed'}`);
  }
  // השירות לא עונה ← מותר (החלטת בעל הפרויקט)
  await sw.evaluate(async () => { const { siteFilter } = await chrome.storage.local.get('siteFilter'); siteFilter.doh = ['http://127.0.0.1:1/dns-query']; await chrome.storage.local.set({ siteFilter }); });
  await new Promise((r) => setTimeout(r, 500));
  const un = await visit('normal2-test.example');
  if (un.blocked || un.pending) { failures++; console.log('✗ site unverified should open', JSON.stringify(un)); } else console.log('✓ site unverified opens');
  // חיפוש בטוח
  const gs = await visit('www.google.com', '/search?q=test');
  const echoed = await sp.textContent('#url').catch(() => '');
  if (!echoed.includes('safe=active')) { failures++; console.log('✗ safe search', echoed, gs.url); } else console.log('✓ safe search (safe=active)');
  // חסימת חיפושים (D34)
  const qExp = [['פורנו', true], ['xxx videos', true], ['סרטון מין', true], ['האונס והמפתה', false], ['כל מיני מאכלים', false], ['מזג אוויר', false]];
  for (const [q, want] of qExp) {
    const r = await visit('www.google.com', '/search?q=' + encodeURIComponent(q));
    const okWhy = !want || r.url.includes('r=search');
    if (r.blocked !== want || !okWhy || (!want && r.pending)) { failures++; console.log(`✗ search "${q}": ${JSON.stringify(r)}`); }
    else console.log(`✓ search "${q}" ${want ? 'blocked' : 'allowed'}`);
  }
  // בתוך דף התוצאות, שינוי כתובת בלי טעינה (כמו בגוגל/יוטיוב)
  await visit('www.google.com', '/search?q=test');
  await sp.evaluate(() => history.pushState({}, '', '/search?q=' + encodeURIComponent('porn')));
  await sp.waitForTimeout(1500);
  if (!sp.url().includes('/blocked/')) { failures++; console.log('✗ search via pushState not blocked', sp.url()); } else console.log('✓ search via pushState blocked');
  // דיווח מדף החסימה ← דיווחי טקסט
  await sp.click('#report').catch(() => {});
  await sp.waitForTimeout(500);
  const trep = await sw.evaluate(async () => (await chrome.storage.local.get({ textReports: [] })).textReports);
  if (!trep.some((r) => r.group === 'search' && r.status === 'pending')) { failures++; console.log('✗ search report', JSON.stringify(trep)); }
  else console.log('✓ search report saved to text reports');
  await sp.close();

  // ---------------- סינון טקסט (D29/D30)
  // 127.0.0.1 מוגדר כ"חדשות כלליות" כדי לבדוק גם את הרשימה המחמירה
  const vmctx = vm.createContext({});
  vm.runInContext(readFileSync(path.join(root, 'extension/content/textfilter-lib.js'), 'utf8'), vmctx);
  const tset = JSON.parse(JSON.stringify(vmctx.__shomerText.DEFAULTS));
  tset.sites.general.push('127.0.0.1');
  tset.words.regular['אישי'] = ['ביטוי אישי לבדיקה'];
  await sw.evaluate(async (s) => { await chrome.storage.local.set({ textFilter: s, textReports: [] }); }, tset);
  const news = await ctx.newPage();
  await news.goto(base + 'news.html');
  await news.waitForTimeout(2500);
  const tstate = await news.evaluate(() => {
    const out = {};
    for (const id of ['a-crime', 'a-mishna', 'a-halacha', 'a-strict', 'a-ok', 'li-crime', 'li-ok', 'a-late']) {
      const el = document.getElementById(id);
      out[id] = el ? (el.hasAttribute('data-shomer-text-hidden') ? 'hidden' : 'shown') : 'missing';
    }
    out.placeholders = document.querySelectorAll('[data-shomer-text-ph]').length;
    return out;
  });
  const texp = { 'a-crime': 'hidden', 'a-mishna': 'shown', 'a-halacha': 'shown', 'a-strict': 'hidden', 'a-ok': 'shown',
    'li-crime': 'hidden', 'li-ok': 'shown', 'a-late': 'hidden' };
  for (const [id, want] of Object.entries(texp)) {
    if (tstate[id] !== want) { failures++; console.log(`✗ text ${id}: expected ${want}, got ${tstate[id]}`); }
    else console.log(`✓ text ${id} ${want}`);
  }
  if (tstate.placeholders !== 4) { failures++; console.log('✗ text placeholders', tstate.placeholders); } else console.log('✓ text placeholders 4');
  if (shot) await news.screenshot({ path: shot.replace(/\.png$/, '-news.png') });

  // כפתור "דווח" ← דיווח נשמר ← מופיע בדף ההגדרות
  await news.evaluate(() => document.querySelector('[data-shomer-text-ph]').shadowRoot.querySelector('button').click());
  await news.waitForTimeout(500);
  const reps = await sw.evaluate(async () => (await chrome.storage.local.get({ textReports: [] })).textReports);
  if (reps.length !== 1 || reps[0].status !== 'pending') { failures++; console.log('✗ text report', JSON.stringify(reps)); } else console.log('✓ text report saved');
  const extId = new URL(sw.url()).host;
  const opt = await ctx.newPage();
  await opt.goto(`chrome-extension://${extId}/popup/popup.html`);
  await opt.locator('#gmail-images:not([disabled])').waitFor();
  if (await opt.locator('#open-options, #words-regular, #words-strict').count()) {
    failures++; console.log('✗ removed options page controls found in popup');
  }
  // D63: אין יומן טקסט
  const hasLog = await sw.evaluate(async () => 'textLog' in await chrome.storage.local.get('textLog'));
  if (hasLog) { failures++; console.log('✗ text log is still written (D63)'); } else console.log('✓ no text log is stored (D63)');
  if (shot) await opt.screenshot({ path: shot.replace(/\.png$/, '-options.png'), fullPage: true });

  // יומן ההחלטות (משמש את בודק האתרים)
  const log = await sw.evaluate(() => chrome.runtime.sendMessage({ target: 'offscreen', type: 'log' }));
  const red = Array.isArray(log) && log.find((e) => e.url.includes('/red.png') && e.reason === 'person');
  if (!red || !red.page.startsWith('http://127.0.0.1')) { failures++; console.log('✗ verdict log', JSON.stringify(log && log.slice(0, 3))); }
  else console.log(`✓ verdict log (${log.length} entries)`);

  // מצב אבחון (D37): כל הזיהויים נרשמים, וההחלטות לא משתנות
  await sw.evaluate(() => chrome.runtime.sendMessage({ target: 'offscreen', type: 'diag', detail: true }));
  await sw.evaluate(() => chrome.runtime.sendMessage({ target: 'offscreen', type: 'log', clear: true }));
  const dpage = await ctx.newPage();
  await dpage.goto(base);
  await dpage.waitForTimeout(5000);
  const dlog = await sw.evaluate(() => chrome.runtime.sendMessage({ target: 'offscreen', type: 'log' }));
  const dred = dlog.find((e) => e.url.includes('/red.png'));
  const dblue = dlog.find((e) => /blue/.test(e.url) && !e.ok);
  const dsame = dlog.every((e) => { const o = log.find((x) => x.url === e.url); return !o || o.ok === e.ok; });
  if (!dred || !Array.isArray(dred.det) || !dred.det.some((d) => d.k === 'p') || typeof dred.pmax !== 'number' || !dsame) {
    failures++; console.log('✗ diag log', JSON.stringify(dred), 'same verdicts:', dsame);
  } else console.log(`✓ diag log (det ${JSON.stringify(dred.det.slice(0, 2))}, verdicts unchanged${dblue ? ', face entry ok' : ''})`);
  await sw.evaluate(() => chrome.runtime.sendMessage({ target: 'offscreen', type: 'diag', detail: false }));
  await dpage.close();

  // D57: בדיקה חוזרת במסמך מנוע חדש, לפי אותם בייטים גם בכתובת אחרת.
  const diskControl = await ctx.newPage();
  await diskControl.goto(`chrome-extension://${new URL(sw.url()).host}/popup/popup.html`);
  const request = (message) => diskControl.evaluate((m) => chrome.runtime.sendMessage(m), message);
  const diskUrl = base + 'disk-cache.png';
  const verifyDisk = (suffix) => request({ type: 'shomer:verify', url: diskUrl + suffix, displayPx: 160 });
  const firstDisk = await verifyDisk('?first');
  const firstDiskStatus = await request({ type: 'shomer:status' });
  const diskCount = await diskControl.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.open('shomer-image-decisions');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      if (!db.objectStoreNames.contains('decisions')) { db.close(); resolve(0); return; }
      const count = db.transaction('decisions').objectStore('decisions').count();
      count.onsuccess = () => { db.close(); resolve(count.result); };
      count.onerror = () => { db.close(); reject(count.error); };
    };
  }));
  await sw.evaluate(() => chrome.offscreen.closeDocument());
  const secondDisk = await verifyDisk('?other-address');
  const cachedStats = await request({ type: 'shomer:status' });
  if (!firstDiskStatus.persistentCacheReady || !diskCount || !firstDisk.ok || !secondDisk.ok || firstDisk.hash !== secondDisk.hash ||
      firstDisk.dataUrl !== secondDisk.dataUrl || secondDisk.thr.personScore !== 0.12 ||
      cachedStats.persistentHits !== 1 || cachedStats.timed !== 0) {
    failures++; console.log('✗ persisted decision was not reused after restarting the engine', { cachedStats, firstDiskStatus, diskCount });
  }
  await request({ type: 'shomer:setLevel', level: 'normal', confirmed: true });
  const normalDisk = await verifyDisk('?normal');
  const normalStats = await request({ type: 'shomer:status' });
  if (normalDisk.thr?.personScore !== 0.18 || normalStats.timed !== 1) {
    failures++; console.log('✗ a saved decision was reused for another threshold', normalStats);
  }
  diskImage = 'red.png';
  await sw.evaluate(() => chrome.offscreen.closeDocument());
  const changedDisk = await verifyDisk('?other-address');
  if (changedDisk.ok || changedDisk.reason !== 'person') {
    failures++; console.log('✗ changed image bytes reused an approval', changedDisk.reason);
  }
  diskImage = 'disk-gray.png';
  await sw.evaluate(async (hash) => chrome.storage.local.set({ imageBlock: { urls: [], hashes: [hash] } }), firstDisk.hash);
  await sw.evaluate(() => chrome.offscreen.closeDocument());
  const blockedDisk = await verifyDisk('?blocklist');
  if (blockedDisk.reason !== 'reported') { failures++; console.log('✗ report did not override disk cache'); }
  else console.log('D57: disk reuse after engine restart, threshold isolation, changed bytes and report precedence verified');
  const toggle = diskControl.locator('#filter-on-netfree');
  await toggle.waitFor();
  const openGmail = await ctx.newPage();
  await openGmail.goto(compatOrigin('mail.google.com') + '/mail/u/0/');
  await openGmail.locator('#mail-image[data-shomer-ph]').waitFor();
  await openGmail.locator('#mail-text[data-shomer-text-hidden]').waitFor({ state: 'attached' });
  await openGmail.evaluate(() => { window.shomerGmailTestMarker = true; });
  const transient = () => request({ type: 'shomer:verify', url: base + 'transient.png', displayPx: 200 });
  const failure = await transient();
  if (failure?.ok !== false || !failure.reason.startsWith('fetch:')) {
    throw new Error('Expected a temporary fetch error: ' + JSON.stringify(failure));
  }
  rejectTransientImage = false;
  if ((await transient())?.reason !== 'person') throw new Error('Temporary error was cached');

  const newTabUrl = `chrome-extension://${extId}/newtab/newtab.html`;
  const newTab = await ctx.newPage();
  await newTab.goto(newTabUrl);
  await newTab.locator('#q').waitFor();
  const activePage = await ctx.newPage();
  await activePage.goto(base);
  await activePage.locator('#person[data-shomer-ph][data-shomer-title]').waitFor();
  await activePage.evaluate((frameUrl) => {
    window.netFreeMarker = true;
    const frame = document.createElement('iframe');
    frame.id = 'pause-frame';
    frame.src = frameUrl;
    document.body.prepend(frame);
    const image = document.createElement('img');
    image.id = 'pause-pending';
    image.width = 200;
    image.height = 150;
    image.src = '/pause-pending.png';
    document.body.prepend(image);
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('id', 'pause-svg');
    svg.setAttribute('width', '16');
    svg.setAttribute('height', '16');
    document.body.prepend(svg);
  }, compatOrigin('www.google.com') + '/recaptcha-lookalike/test');
  await activePage.locator('#pause-svg[data-shomer-ok]').waitFor();
  const subframe = activePage.frameLocator('#pause-frame');
  await subframe.locator('#challenge[data-shomer-ph][data-shomer-title]').waitFor();
  await activePage.locator('#pause-pending[data-shomer-ph]').waitFor();
  await delayedImageRequested;
  const pendingVerification = request({ type: 'shomer:verify', url: base + 'pause-pending.png', displayPx: 200 });

  netFreeAnswer = '1';
  const paused = await request({ type: 'shomer:setFilterOnNetFree', enabled: false });
  if (!paused?.paused) throw new Error('NetFree did not pause filtering: ' + JSON.stringify(paused));
  const cancelled = await pendingVerification;
  if (cancelled?.reason !== 'netfree-paused') {
    throw new Error('Expected the outstanding verification to be cancelled: ' + JSON.stringify(cancelled));
  }
  releaseDelayedImage();
  await activePage.waitForFunction(() => {
    const restored = (image, src) => image.naturalWidth && image.getAttribute('src') === src &&
      !image.hasAttribute('data-shomer-ph') && getComputedStyle(image).opacity === '1';
    return window.netFreeMarker &&
      restored(document.querySelector('#person'), '/red.png') &&
      restored(document.querySelector('#pause-pending'), '/pause-pending.png') &&
      restored(window.__shadowImg, '/red.png?shadow') &&
      !document.querySelector('#person').hasAttribute('title') &&
      document.querySelector('#pic source').getAttribute('srcset') === '/red.png' &&
      getComputedStyle(document.querySelector('#bg')).backgroundImage !== 'none';
  });
  await subframe.locator('#challenge:not([data-shomer-ph])[src="fixture.png"]').waitFor();
  const toolbarTitle = () => sw.evaluate(() => chrome.action.getTitle({}));
  if (!(await toolbarTitle()).includes('מושהה בנטפרי')) throw new Error('Toolbar should indicate NetFree pause');
  await openGmail.locator('#mail-text').waitFor({ state: 'visible' });
  await openGmail.waitForFunction(() => {
    const image = document.querySelector('#mail-image');
    return window.shomerGmailTestMarker && image.naturalWidth && image.getAttribute('src') === 'fixture.png';
  });
  await openGmail.locator('#archive[data-shomer-gmail-icon]').waitFor({ state: 'detached' });
  await newTab.route('https://www.google.com/', (route) => route.fulfill({ body: 'Google fixture' }));
  await Promise.all([newTab.waitForURL('https://www.google.com/'), newTab.reload({ waitUntil: 'commit' })]);
  await newTab.close();
  const netFreePage = await ctx.newPage();
  await netFreePage.goto(base);
  await netFreePage.waitForFunction(() => {
    const image = document.querySelector('#person');
    return image.naturalWidth && image.getAttribute('src') === '/red.png' && getComputedStyle(image).opacity === '1';
  });
  await toggle.check();
  await diskControl.locator('#filter-on-netfree:checked:not([disabled])').waitFor();
  if (!(await toolbarTitle()).includes('הסינון פעיל')) throw new Error('Toolbar should indicate active filtering');
  await openGmail.locator('#mail-image[data-shomer-ph]').waitFor();
  await openGmail.locator('#mail-text[data-shomer-text-hidden]').waitFor({ state: 'attached' });
  if (!await openGmail.evaluate(() => window.shomerGmailTestMarker)) throw new Error('Gmail was reloaded');
  await activePage.locator('#pause-pending[data-shomer-ph][data-shomer-title]').waitFor();
  await activePage.locator('#pause-svg[data-shomer-ok]').waitFor();
  await subframe.locator('#challenge[data-shomer-ph][data-shomer-title]').waitFor();
  if (!await activePage.evaluate(() => window.netFreeMarker)) throw new Error('Ordinary tab was reloaded');
  await activePage.close();
  await openGmail.close();
  await netFreePage.reload();
  await netFreePage.locator('#person[data-shomer-ph]').waitFor();
  netFreeAnswer = 'error';
  await toggle.uncheck();
  await diskControl.locator('#engine').filter({ hasText: 'מושהה' }).waitFor();
  const autoReload = diskControl.locator('#reload-after-netfree:not([disabled])');
  if (await autoReload.isChecked()) throw new Error('NetFree auto-reload should default to off');
  await netFreePage.evaluate(() => { window.netFreeTestMarker = true; });
  netFreeAnswer = 'unavailable';
  const waitForResume = () => diskControl.waitForFunction(
    () => !document.querySelector('#engine').textContent.includes('מושהה'), {}, { timeout: 12000 }
  );
  await waitForResume();
  if (!await netFreePage.evaluate(() => window.netFreeTestMarker)) {
    throw new Error('Tab was reloaded with automatic reload disabled');
  }
  await autoReload.check();
  netFreeAnswer = '1';
  const pausedAgain = await request({ type: 'shomer:setFilterOnNetFree', enabled: false });
  if (!pausedAgain?.paused || !await netFreePage.evaluate(() => window.netFreeTestMarker)) {
    throw new Error('Pausing on NetFree should not reload the tab');
  }
  netFreeAnswer = 'unavailable';
  await Promise.all([
    netFreePage.waitForEvent('framenavigated', {
      predicate: (frame) => frame === netFreePage.mainFrame(), timeout: 15000
    }),
    waitForResume()
  ]);
  await netFreePage.locator('#person[data-shomer-ph]').waitFor();
  await netFreePage.close();
  console.log('D58: NetFree detection, override and automatic resumption verified');

  // D61: השהיה היא אישור זמני. יציאה מנטפרי בלי ניווט, אירוע רשת וניסיון של הדף לסמן השהיה בעצמו.
  netFreeAnswer = '1';
  await request({ type: 'shomer:setFilterOnNetFree', enabled: false });
  const leasePage = await ctx.newPage();
  await leasePage.goto(base);
  const revealedOriginal = () => leasePage.waitForFunction(() => {
    const image = document.querySelector('#person');
    return document.documentElement.hasAttribute('data-shomer-paused') && image.naturalWidth &&
      image.getAttribute('src') === '/red.png' && getComputedStyle(image).opacity === '1';
  }, {}, { timeout: 10000 });
  await revealedOriginal();
  const visibility = await leasePage.evaluate(() => document.visibilityState);
  netFreeAnswer = 'unavailable';
  const leftAt = Date.now();
  await leasePage.locator('#person[data-shomer-ph]').waitFor({ timeout: 15000 });
  const resumeMs = Date.now() - leftAt;
  if (resumeMs > 9000) { failures++; console.log('✗ D61: filtering resumed too late after leaving NetFree', { resumeMs, visibility }); }
  if (await leasePage.evaluate(() => document.documentElement.hasAttribute('data-shomer-paused'))) {
    failures++; console.log('✗ D61: page still marked as paused after leaving NetFree');
  }
  await leasePage.evaluate(() => {
    const image = document.createElement('img');
    image.id = 'late';
    image.width = 120;
    image.height = 90;
    image.src = '/red.png?late';
    document.body.append(image);
  });
  await leasePage.locator('#late[data-shomer-ph]').waitFor();
  await leasePage.evaluate(() => document.documentElement.setAttribute('data-shomer-paused', ''));
  await leasePage.waitForFunction(() => !document.documentElement.hasAttribute('data-shomer-paused'));

  // אירוע רשת: מסתירים מיד, לפני תשובה מהרקע. עם אישור טרי – חוזרים להציג.
  netFreeAnswer = '1';
  await request({ type: 'shomer:setFilterOnNetFree', enabled: false });
  await revealedOriginal();
  // בודקים מיד אחרי האירוע, באותה משימה. תשובת אישור מהירה מהרקע עשויה להחזיר את התצוגה עוד לפני הפריים הבא.
  const hiddenOnOffline = await leasePage.evaluate(() => {
    window.dispatchEvent(new Event('offline'));
    return !document.documentElement.hasAttribute('data-shomer-paused') &&
      getComputedStyle(document.querySelector('#person')).opacity === '0';
  });
  if (!hiddenOnOffline) { failures++; console.log('✗ D61: content was not hidden immediately on a network change'); }
  await revealedOriginal();
  netFreeAnswer = 'unavailable';
  await leasePage.evaluate(() => window.dispatchEvent(new Event('online')));
  await leasePage.locator('#person[data-shomer-ph]').waitFor({ timeout: 6000 });
  await leasePage.close();
  // D68: בדרגה מקלה, אתר שבו 2 מתוך התמונות הבינוניות הראשונות מקבלות ציון ציור גבוה מסומן כ"אתר ציורים"
  {
    const artCtl = await ctx.newPage();
    await artCtl.goto(`chrome-extension://${new URL(sw.url()).host}/popup/popup.html`);
    const send = (m) => artCtl.evaluate((mm) => chrome.runtime.sendMessage(mm), m);
    await send({ type: 'shomer:setLevel', level: 'lenient', confirmed: true });
    await sw.evaluate(() => chrome.storage.local.remove('artSites'));
    const art = await ctx.newPage();
    await art.goto(base + 'art.html');
    const artState = () => art.evaluate(() => {
      globalThis.__artKind = (el) => {
        const s = el.getAttribute('src') || '';
        if (!s.startsWith('data:image/')) return 'original';
        if (!s.startsWith('data:image/svg')) return 'shown';
        const body = s.slice(s.indexOf(',') + 1);
        const text = s.includes(';base64,') ? atob(body) : decodeURIComponent(body);
        return text.includes('#eef4fb') ? 'pending' : 'blocked';
      };
    });
    await artState();
    await art.waitForFunction(() => ['paint1', 'calm', 'paint2'].every((id) =>
      ['shown', 'blocked'].includes(globalThis.__artKind(document.getElementById(id)))), {}, { timeout: 20000 });
    const kinds = await art.evaluate(() => Object.fromEntries(['paint1', 'calm', 'paint2'].map((id) =>
      [id, globalThis.__artKind(document.getElementById(id))])));
    const flags = await sw.evaluate(async () => (await chrome.storage.local.get({ artSites: {} })).artSites);
    if (kinds.paint1 !== 'blocked' || kinds.paint2 !== 'blocked' || kinds.calm !== 'shown' || !flags['127.0.0.1']) {
      failures++; console.log('✗ D68 sampling', JSON.stringify({ kinds, flags, reasons: (await send({ type: 'shomer:status' })).reasons }));
    } else console.log('✓ D68: sampled paintings blocked, plain image shown, site marked as an art site');
    // אחרי הסימון: גם גרפיקה שטוחה נבדקת במודל הציורים
    await art.evaluate(() => {
      const img = document.createElement('img');
      img.id = 'flat';
      img.width = 240; img.height = 240;
      img.src = '/flat-yellow.png';
      document.body.append(img);
    });
    await art.waitForFunction(() => ['shown', 'blocked'].includes(globalThis.__artKind(document.getElementById('flat'))), {}, { timeout: 15000 });
    const flatKind = await art.evaluate(() => globalThis.__artKind(document.getElementById('flat')));
    if (flatKind !== 'blocked') { failures++; console.log('✗ D68: flagged site did not check every image', flatKind); }
    else console.log('✓ D68: on a flagged site every image goes through the artwork check');
    // החזרת המצב לבדיקות הבאות
    await sw.evaluate(() => chrome.storage.local.remove('artSites'));
    await send({ type: 'shomer:setLevel', level: 'strict' });
    await art.close();
    await artCtl.close();
  }

  console.log(`D61: NetFree lease – resumed ${resumeMs} ms after leaving NetFree (${visibility}), immediate hold on network change, page cannot mark itself paused`);
  await diskControl.close();
} finally {
  await ctx.close();
  server.close();
  compatServer.close();
  rmSync(tmp, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
process.exit(failures ? 1 : 0);
