import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { deflateSync } from 'node:zlib';
import { chromium } from 'playwright-core';

const original = path.resolve('extension');
const work = await mkdtemp(path.join(os.tmpdir(), 'viewport-perf-'));
const candidate = path.join(work, 'candidate');
const variants = { baseline: original, visibleFirst: candidate };
const timeout = 45000;
const attempts = [];
const gates = [];

function png(number) {
  const chunk = (name, bytes) => {
    const type = Buffer.from(name);
    let crc = 0xffffffff;
    for (const byte of Buffer.concat([type, bytes])) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    const header = Buffer.alloc(4);
    header.writeUInt32BE(bytes.length);
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
    return Buffer.concat([header, type, bytes, tail]);
  };
  const side = 224;
  const header = Buffer.alloc(13);
  header.writeUInt32BE(side, 0); header.writeUInt32BE(side, 4);
  header[8] = 8; header[9] = 2;
  const pixels = Buffer.alloc((side * 3 + 1) * side);
  for (let row = 0; row < side; row++) {
    pixels.fill((number * 13 + row) % 255, row * (side * 3 + 1) + 1, (row + 1) * (side * 3 + 1));
  }
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header), chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]);
}

const pictures = Array.from({ length: 33 }, (_, n) => png(n));
let counts = {};
const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname.startsWith('/asset/')) {
    const key = url.pathname;
    counts[key] = (counts[key] || 0) + 1;
    const send = () => {
      const img = key === '/asset/regression' ? regression.bytes : pictures[Number(key.split('/').at(-1))];
      if (!img) { res.writeHead(404).end(); return; }
      res.writeHead(200, { 'Content-Type': key === '/asset/regression' ? regression.type : 'image/png', 'Cache-Control': 'no-store' });
      res.end(img);
    };
    setTimeout(send, 40);
    return;
  }
  const image = (id, n, left, top, extra = '') =>
    `<img id="${id}" src="/asset/${n}" width="208" height="180" style="left:${left}px;top:${top}px" ${extra}>`;
  const near = Array.from({ length: 24 }, (_, n) => image('near' + n, n, (n % 5) * 218, 910 + Math.floor(n / 5) * 95));
  const visible = Array.from({ length: 8 }, (_, n) => image('visible' + n, url.pathname === '/duplicates' ? 32 : n + 24,
    (n % 4) * 223, 10 + Math.floor(n / 4) * 193));
  const item = regression.bytes ? image('regression', 'regression', 900, 10) : '';
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(`<!doctype html><html><title>Viewport performance fixture</title><style>body{height:3800px}img{position:absolute;object-fit:contain}</style>${near.join('')}${visible.join('')}${item}</html>`);
});

let regression = {};
try {
  const saved = JSON.parse(await readFile(process.env.REGRESSION_SCORES, 'utf8'));
  const target = saved.find(row => row.sha === 'c9c7dda9e587ee0fd09d60776230c8ba3cc0abb107f3af6ee663bb0430735a81');
  const res = await fetch(target.urls[0], { signal: AbortSignal.timeout(12000) });
  if (res.ok && res.headers.get('content-type')?.startsWith('image/')) {
    regression = { type: res.headers.get('content-type'), bytes: Buffer.from(await res.arrayBuffer()) };
  }
} catch {}

async function prepare() {
  await cp(original, candidate, { recursive: true });
  const file = path.join(candidate, 'content/content.js');
  const source = await readFile(file, 'utf8');
  const start = source.indexOf('  const nearViewport = new WeakSet();');
  const end = source.indexOf("\n\n", start);
  assert(start >= 0 && end > start && source.slice(start, end).includes("rootMargin: '800px 800px'"));
  const scheduler = `  const nearViewport = new WeakSet();
  function scheduleImage(target) {
    if (!target.isConnected || nearViewport.has(target)) return;
    nearViewport.add(target);
    viewportObserver.unobserve(target);
    visibleObserver.unobserve(target);
    checkImg(target);
  }
  const visibleObserver = new IntersectionObserver((entries) => {
    for (const entry of entries) if (entry.isIntersecting) scheduleImage(entry.target);
  });
  const viewportObserver = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const target = entry.target;
      visibleObserver.observe(target);
      viewportObserver.unobserve(target);
      setTimeout(() => scheduleImage(target), 180);
    }
  }, { rootMargin: '800px 800px' });`;
  await writeFile(file, source.slice(0, start) + scheduler + source.slice(end));
}

async function capture(page, address, kind) {
  await page.addInitScript(() => {
    window.bench = { decisions: {}, exposed: [] };
    const scan = () => {
      for (const img of document.images) {
        if (!img.id || document.visibilityState === 'hidden') continue;
        const approved = img.hasAttribute('data-shomer-ok');
        const src = img.getAttribute('src') || '';
        if (approved && src.startsWith('data:') && !img.hasAttribute('data-shomer-ph')) {
          window.bench.decisions[img.id] ??= { ms: performance.now(), state: 'allowed' };
        } else if (approved && img.hasAttribute('data-shomer-title')) {
          window.bench.decisions[img.id] ??= { ms: performance.now(), state: 'blocked', reason: img.title };
        } else if (!approved && img.complete && img.naturalWidth > 0 && getComputedStyle(img).visibility === 'visible') {
          if (!window.bench.exposed.includes(img.id)) window.bench.exposed.push(img.id);
        }
      }
      requestAnimationFrame(scan);
    };
    requestAnimationFrame(scan);
  });
  await page.goto(address, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => Array.from({ length: 8 }, (_, i) => 'visible' + i)
    .every(id => window.bench.decisions[id]), null, { timeout });
  if (regression.bytes) await page.waitForFunction(() => window.bench.decisions.regression, null, { timeout });
  let scroll = null;
  if (kind === 'cold') {
    const t = await page.evaluate(() => performance.now());
    await page.evaluate(() => scrollTo(0, 901));
    await page.waitForFunction(() => Array.from({ length: 24 }, (_, i) => 'near' + i)
      .every(id => window.bench.decisions[id]), null, { timeout });
    scroll = await page.evaluate(t => Math.max(0, ...Object.entries(window.bench.decisions)
      .filter(([id]) => id.startsWith('near')).map(([, d]) => d.ms - t)), t);
  }
  const data = await page.evaluate(() => window.bench);
  const times = Object.entries(data.decisions).filter(([id]) => id.startsWith('visible')).map(([, d]) => d.ms).sort((a, b) => a - b);
  return { kind, firstMs: times[0], p90Ms: times[Math.ceil(times.length * .9) - 1], scrollLastMs: scroll, ...data };
}

async function trial(name, round) {
  const downloads = {};
  const ext = variants[name];
  const ctx = await chromium.launchPersistentContext(path.join(work, name + '-' + round), {
    headless: true, viewport: { width: 1366, height: 900 },
    args: ['--headless=new', '--no-sandbox', `--disable-extensions-except=${ext}`, `--load-extension=${ext}`]
  });
  const origin = 'http://127.0.0.1:' + server.address().port;
  try {
    const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker', { timeout: 20000 });
    await sw.evaluate(() => chrome.storage.local.set({ imageLevel: 'lenient', debug: true }));
    const page = ctx.pages()[0] || await ctx.newPage();
    const measurements = [];
    for (const [kind, route] of [['cold', '/'], ['warm', '/'], ['duplicates', '/duplicates']]) {
      counts = {};
      measurements.push(await capture(page, origin + route, kind));
      downloads[kind] = { ...counts };
    }
    attempts.push({ name, round, measurements, downloads });
  } finally {
    await ctx.close();
  }
}

try {
  await prepare();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  for (let round = 0; round < 3; round++) {
    const order = round % 2 ? ['visibleFirst', 'baseline'] : ['baseline', 'visibleFirst'];
    for (const name of order) {
      try { await trial(name, round); }
      catch (error) { gates.push({ name, round, failure: String(error) }); }
    }
  }
  for (const trial of attempts) {
    for (const m of trial.measurements) {
      if (m.exposed.length) gates.push({ variant: trial.name, kind: m.kind, exposed: m.exposed });
      if (regression.bytes && m.decisions.regression?.state !== 'blocked') {
        gates.push({ variant: trial.name, kind: m.kind, regression: m.decisions.regression });
      }
    }
  }
  for (let round = 0; round < 3; round++) {
    const a = attempts.find(x => x.round === round && x.name === 'baseline');
    const b = attempts.find(x => x.round === round && x.name === 'visibleFirst');
    if (!a || !b) continue;
    for (const m of a.measurements) {
      const n = b.measurements.find(x => x.kind === m.kind);
      for (const id of new Set([...Object.keys(m.decisions), ...Object.keys(n.decisions)])) {
        if (!id.startsWith('near') && m.decisions[id]?.state !== n.decisions[id]?.state) {
          gates.push({ round, kind: m.kind, differingDecision: id });
        }
      }
    }
  }
  const median = values => {
    const ordered = [...values].sort((a, b) => a - b);
    return ordered.length ? ordered[Math.floor(ordered.length / 2)] : null;
  };
  const summary = Object.fromEntries(Object.keys(variants).map(name => [name,
    Object.fromEntries(['cold', 'warm', 'duplicates'].map(kind => {
      const samples = attempts.filter(a => a.name === name).flatMap(a => a.measurements.filter(m => m.kind === kind));
      return [kind, { runs: samples.length, firstMs: median(samples.map(x => x.firstMs)),
        p90Ms: median(samples.map(x => x.p90Ms)), scrollLastMs: median(samples.map(x => x.scrollLastMs).filter(x => x !== null)) }];
    }))]));
  console.log(JSON.stringify({ regressionDownloaded: !!regression.bytes, gates, summary, attempts }, null, 2));
  if (gates.length) process.exitCode = 1;
} finally {
  if (server.listening) await new Promise(resolve => server.close(resolve));
  await rm(work, { recursive: true, force: true });
}
