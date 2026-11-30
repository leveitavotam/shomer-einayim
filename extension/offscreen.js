// שומר עיניים – מנוע הבדיקה. רץ במסמך נסתר (offscreen document) של התוסף.
// מקבל כתובת תמונה, מוריד אותה, בודק אותה במודלים מקומיים (MediaPipe),
// ומחזיר {ok, dataUrl} – dataUrl הוא בדיוק הבייטים שנבדקו.
// כל שגיאה בכל שלב => ok:false (חסימה).

import { FilesetResolver, ObjectDetector, FaceDetector } from './vendor/mediapipe/vision_bundle.mjs';
import { sniffFormat, isAnimated } from './lib/formats.js';
import { POLICY, tilesFor, decide } from './lib/policy.js';

// MediaPipe כותב הודעות מידע פנימיות (למשל "OpenGL error checking is disabled")
// שמופיעות בדף השגיאות של התוסף ומבלבלות. מסננים רק אותן.
const NOISE = /gl_context\.cc|OpenGL error checking is disabled|Created TensorFlow Lite XNNPACK delegate/;
for (const level of ['warn', 'error', 'log', 'info']) {
  const orig = console[level].bind(console);
  console[level] = (...args) => {
    if (args.length && typeof args[0] === 'string' && NOISE.test(args[0])) return;
    orig(...args);
  };
}

const state = {
  modelReady: false,
  error: null,
  checked: 0,
  approved: 0,
  blocked: 0,
  reasons: {}
};

let objectDetector = null;
let faceDetector = null;

const ready = (async () => {
  try {
    const fileset = await FilesetResolver.forVisionTasks(chrome.runtime.getURL('vendor/mediapipe/wasm'));
    objectDetector = await ObjectDetector.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: chrome.runtime.getURL('models/object_detector.tflite'), delegate: 'CPU' },
      runningMode: 'IMAGE',
      scoreThreshold: POLICY.personScore,
      maxResults: 25,
      categoryAllowlist: ['person']
    });
    faceDetector = await FaceDetector.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: chrome.runtime.getURL('models/face_detector.tflite'), delegate: 'CPU' },
      runningMode: 'IMAGE',
      minDetectionConfidence: POLICY.faceScore
    });
    state.modelReady = true;
  } catch (e) {
    state.error = 'טעינת המודלים נכשלה: ' + (e && e.message ? e.message : String(e));
    console.error('[shomer-einayim]', e);
  }
})();

// ------------------------------------------------------------------ מטמון

const CACHE_MAX_BYTES = 64 * 1024 * 1024;
const cache = new Map();        // url -> {ok, dataUrl, reason, size}
let cacheBytes = 0;
const inflight = new Map();     // url -> Promise

function cacheGet(url) {
  const v = cache.get(url);
  if (v) { cache.delete(url); cache.set(url, v); }
  return v;
}

function cachePut(url, v) {
  const size = (v.dataUrl ? v.dataUrl.length : 0) + url.length + 64;
  v.size = size;
  cache.set(url, v);
  cacheBytes += size;
  for (const [k, old] of cache) {
    if (cacheBytes <= CACHE_MAX_BYTES) break;
    cache.delete(k);
    cacheBytes -= old.size;
  }
}

// ------------------------------------------------------------------ תור הרצה (המודלים סינכרוניים)

let chain = Promise.resolve();
function enqueue(fn) {
  const p = chain.then(fn, fn);
  chain = p.catch(() => {});
  return p;
}

// ------------------------------------------------------------------ בדיקה

function blocked(reason) {
  return { ok: false, reason };
}

async function fetchBytes(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), POLICY.fetchTimeoutMs);
  try {
    const resp = await fetch(url, { credentials: 'include', signal: ctrl.signal, redirect: 'follow' });
    if (!resp.ok) throw new Error('http ' + resp.status);
    const len = Number(resp.headers.get('content-length') || 0);
    if (len > POLICY.maxBytes) throw new Error('too-big');
    const buf = await resp.arrayBuffer();
    if (buf.byteLength > POLICY.maxBytes) throw new Error('too-big');
    return new Uint8Array(buf);
  } finally {
    clearTimeout(timer);
  }
}

async function decode(bytes, mime) {
  const blob = new Blob([bytes], { type: mime });
  if (mime === 'image/svg+xml') {
    const url = URL.createObjectURL(blob);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      const w = img.naturalWidth || 300, h = img.naturalHeight || 150;
      return { source: img, w, h };
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  }
  const bmp = await createImageBitmap(blob);
  return { source: bmp, w: bmp.width, h: bmp.height };
}

const canvas = document.getElementById('work');
const ctx = canvas.getContext('2d', { willReadFrequently: true });

function drawTile(source, t) {
  const scale = Math.min(1, POLICY.maxDrawSidePx / Math.max(t.w, t.h));
  const cw = Math.max(1, Math.round(t.w * scale));
  const ch = Math.max(1, Math.round(t.h * scale));
  canvas.width = cw;
  canvas.height = ch;
  ctx.fillStyle = '#ffffff';                    // רקע לבן לתמונות שקופות
  ctx.fillRect(0, 0, cw, ch);
  ctx.drawImage(source, t.x, t.y, t.w, t.h, 0, 0, cw, ch);
  return canvas;
}

function detectOn(source, w, h) {
  const found = { persons: 0, faces: 0 };
  for (const t of tilesFor(w, h)) {
    const c = drawTile(source, t);
    const obj = objectDetector.detect(c);
    for (const d of obj.detections || []) {
      for (const cat of d.categories || []) {
        if (cat.categoryName === 'person' && cat.score >= POLICY.personScore) found.persons++;
      }
    }
    if (found.persons) return found;
    const faces = faceDetector.detect(c);
    found.faces += (faces.detections || []).length;
    if (found.faces) return found;
  }
  return found;
}

function toDataUrl(bytes, mime) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result);
    fr.onerror = () => reject(fr.error);
    fr.readAsDataURL(new Blob([bytes], { type: mime }));
  });
}

// mode: 'filter' – בדיקה מלאה; 'block-all' – רק מידות (לתמונה החלופית), תמיד חסום.
// כל תשובת חסימה כוללת w/h כשהם ידועים, כדי שהתמונה החלופית תהיה באותו גודל.
async function check(url, mode) {
  if (mode !== 'block-all') {
    await ready;
    if (!state.modelReady) return blocked('model-not-ready');
  }

  let bytes;
  try {
    bytes = await fetchBytes(url);
  } catch (e) {
    return blocked('fetch:' + (e && e.message ? e.message : 'error'));
  }

  const fmt = sniffFormat(bytes);
  if (fmt.kind === 'unknown') return blocked('unknown-format');

  let decoded;
  try {
    decoded = await decode(bytes, fmt.mime);   // לתמונה מונפשת – הפריים הראשון, רק לצורך מידות
  } catch (_) {
    return blocked('decode');
  }
  const dims = { w: decoded.w, h: decoded.h };
  const done = (v) => {
    if (decoded.source.close) decoded.source.close();
    return { ...v, ...dims };
  };

  if (mode === 'block-all') return done(blocked('block-all'));
  if (isAnimated(bytes, fmt.kind)) return done(blocked('animated'));

  let verdict;
  if (decoded.w <= POLICY.tinySizePx && decoded.h <= POLICY.tinySizePx) {
    verdict = { ok: true, reason: 'tiny' };
  } else {
    try {
      const found = await enqueue(() => detectOn(decoded.source, decoded.w, decoded.h));
      verdict = decide(found);
    } catch (e) {
      console.error('[shomer-einayim] detect', e);
      verdict = blocked('detect-error');
    }
  }
  if (!verdict.ok) return done(verdict);

  const dataUrl = url.startsWith('data:') ? url : await toDataUrl(bytes, fmt.mime);
  return done({ ok: true, reason: verdict.reason, dataUrl });
}

async function handleVerify(url, mode) {
  if (typeof url !== 'string' || !url) return blocked('bad-url');
  mode = mode === 'block-all' ? 'block-all' : 'filter';
  const key = mode + '|' + url;
  const hit = cacheGet(key);
  if (hit) return hit;
  if (inflight.has(key)) return inflight.get(key);
  const p = check(url, mode).then((res) => {
    state.checked++;
    if (res.ok) state.approved++; else state.blocked++;
    const key = res.reason.split(':')[0];
    state.reasons[key] = (state.reasons[key] || 0) + 1;
    // שגיאות זמניות (רשת, מודל לא מוכן) לא נשמרות במטמון
    if (res.ok || ['person', 'face', 'animated', 'unknown-format', 'block-all'].includes(res.reason)) cachePut(key, res);
    return res;
  }).finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || msg.target !== 'offscreen') return false;
  if (msg.type === 'verify') {
    handleVerify(msg.url, msg.mode).then(
      (res) => sendResponse({
        ok: res.ok,
        reason: res.reason,
        dataUrl: res.ok ? res.dataUrl : undefined,
        w: res.w,
        h: res.h
      }),
      () => sendResponse(blocked('error'))
    );
    return true;
  }
  if (msg.type === 'status') {
    ready.then(() => sendResponse({ ...state, cacheEntries: cache.size }));
    return true;
  }
  return false;
});
