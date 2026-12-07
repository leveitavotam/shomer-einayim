// שומר עיניים פלוס – מנוע הבדיקה. רץ במסמך נסתר (offscreen document) של התוסף.
// מקבל כתובת תמונה, מוריד אותה, בודק אותה במודלים מקומיים (MediaPipe),
// ומחזיר {ok, dataUrl} – dataUrl הוא בדיוק הבייטים שנבדקו.
// כל שגיאה בכל שלב => ok:false (חסימה).

import { FilesetResolver, ObjectDetector, FaceDetector } from './vendor/mediapipe/vision_bundle.mjs';
import { sniffFormat, isAnimated } from './lib/formats.js';
import { POLICY, LEVELS, DETECTOR_FLOOR, tilesFor, decide, displayBucket, levelThresholds, normalizeLevel } from './lib/policy.js';

import { readImageDecision, writeImageDecision } from './lib/image-decisions.js';
import { isMidSize, isFlat } from './lib/artsites.js';
import { ART_SITE } from './lib/policy.js';

const diskModelVersion = fetch(chrome.runtime.getURL('vendor/ASSETS.json'))
  .then((response) => response.ok ? response.json() : null)
  .then((assets) => {
    const object = assets?.modelHashes?.['object_detector.tflite'];
    const face = assets?.modelHashes?.['face_detector.tflite'];
    if (![object, face].every((hash) => typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash)) ||
        !assets.mediapipeTasksVision || !assets.extensionVersion) return null;
    return [assets.extensionVersion, assets.mediapipeTasksVision, object, face];
  }).catch(() => null);

// MediaPipe כותב הודעות מידע פנימיות (למשל "OpenGL error checking is disabled")
// שמופיעות בדף השגיאות של התוסף ומבלבלות. מסננים רק אותן.
const FEEDBACK_WARNING = /inference_feedback_manager[.]cc:\d+\] Feedback manager requires a model with a single signature inference[.] Disabling support for feedback tensors[.]/;
const NOISE = /gl_context\.cc|OpenGL error checking is disabled|Created TensorFlow Lite XNNPACK delegate/;
for (const level of ['warn', 'error', 'log', 'info']) {
  const orig = console[level].bind(console);
  console[level] = (...args) => {
    if (args.length && typeof args[0] === 'string' && (NOISE.test(args[0]) || FEEDBACK_WARNING.test(args[0]))) return;
    orig(...args);
  };
}

const state = {
  modelReady: false,
  error: null,
  checked: 0,
  approved: 0,
  blocked: 0,
  reasons: {},
  delegate: null,
  totalMs: 0,
  timed: 0,
  persistentHits: 0,
  relaxed: 0,        // אושרו רק בזכות דרגה מקלה (D41)
  reported: 0        // נחסמו כי המשתמש דיווח עליהן (D42)
};

let objectDetector = null;
let faceDetector = null;

const ready = (async () => {
  try {
    const fileset = await FilesetResolver.forVisionTasks(chrome.runtime.getURL('vendor/mediapipe/wasm'));
    const create = async (delegate) => {
      const obj = await ObjectDetector.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: chrome.runtime.getURL('models/object_detector.tflite'), delegate },
        runningMode: 'IMAGE',
        scoreThreshold: DETECTOR_FLOOR,      // D41: ההחלטה לפי הדרגה, ב-decide()
        maxResults: 25,
        categoryAllowlist: ['person']
      });
      const face = await FaceDetector.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: chrome.runtime.getURL('models/face_detector.tflite'), delegate },
        runningMode: 'IMAGE',
        minDetectionConfidence: DETECTOR_FLOOR
      });
      return [obj, face];
    };
    // בוחרים את המהיר מבין כרטיס מסך (GPU) למעבד (CPU) לפי מדידה בפועל:
    // יש מחשבים (ושרתי בדיקה) שבהם ה-GPU הוא אמולציה איטית בהרבה מה-CPU.
    let gpu = null;
    try {
      gpu = await create('GPU');
      state.benchGpuMs = benchmark(gpu);
    } catch (e) {
      console.info('[shomer-einayim] GPU delegate unavailable', e);
      gpu = null;
    }
    let cpu = null;
    try {
      cpu = await create('CPU');
      state.benchCpuMs = benchmark(cpu);
    } catch (e) {
      console.info('[shomer-einayim] CPU delegate unavailable', e);
      cpu = null;
    }
    const useGpu = gpu && (!cpu || state.benchGpuMs <= state.benchCpuMs);
    const [chosen, other] = useGpu ? [gpu, cpu] : [cpu, gpu];
    if (!chosen) throw new Error('no delegate works');
    [objectDetector, faceDetector] = chosen;
    state.delegate = useGpu ? 'GPU' : 'CPU';
    if (other) for (const d of other) { try { d.close(); } catch (_) { /* ignore */ } }
    state.modelReady = true;
  } catch (e) {
    state.error = 'טעינת המודלים נכשלה: ' + (e && e.message ? e.message : String(e));
    console.error('[shomer-einayim]', e);
  }
})();

// מדידה: זמן ממוצע (מ"ש) של בדיקה אחת בשני המודלים, על תמונה בגודל טיפוסי.
// זורק שגיאה אם ההרצה לא עובדת – כך מוודאים שהמעבד שנבחר באמת פועל.
function benchmark([obj, face]) {
  const c = document.createElement('canvas');
  c.width = 480; c.height = 360;
  const g = c.getContext('2d');
  for (let i = 0; i < 24; i++) {                // רעש צבעוני, לא משטח אחיד
    g.fillStyle = `hsl(${i * 37 % 360} 50% ${30 + (i * 13) % 50}%)`;
    g.fillRect((i * 53) % 480, (i * 31) % 360, 120, 90);
  }
  obj.detect(c); face.detect(c);                // חימום (קומפילציה ראשונה)
  const t0 = performance.now();
  for (let i = 0; i < 3; i++) { obj.detect(c); face.detect(c); }
  return Math.round((performance.now() - t0) / 3);
}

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
  cacheBytes -= cache.get(url)?.size || 0;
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

// הגבלת הורדות במקביל: כך זמן ההמתנה בתור לא נספר בתוך זמן ההורדה (timeout).
const MAX_FETCHES = 6;
let activeFetches = 0;
const fetchWaiters = [];
async function withFetchSlot(fn) {
  if (activeFetches >= MAX_FETCHES) await new Promise((r) => fetchWaiters.push(r));
  activeFetches++;
  try {
    return await fn();
  } finally {
    activeFetches--;
    const next = fetchWaiters.shift();
    if (next) next();
  }
}

function fetchBytes(url, reload) {
  return withFetchSlot(() => fetchBytesNow(url, reload));
}

async function fetchBytesNow(url, reload) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), POLICY.fetchTimeoutMs);
  try {
    const resp = await fetch(url, { credentials: 'include', signal: ctrl.signal, redirect: 'follow', cache: reload ? 'reload' : 'default' });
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

// מצב אבחון (רק לבודק האתרים האוטומטי, D37): בודקים את כל האריחים בשני הגלאים בלי לעצור מוקדם,
// ורושמים כל זיהוי (ציון, גודל יחסי, אריח). ההחלטה עצמה זהה: חסום אם יש אדם או פנים באחד האריחים.
let diagDetail = false;
// D64: מדידה בלבד (בודק האתרים). ציון ציור לכל תמונה שאושרה, בלי לשנות את ההחלטה.
let artProbe = false;
let artImported = false;

// D67 (מדידה בלבד): האם התמונה "גרפיקה שטוחה" – מעט צבעים או רקע שקוף.
// מוקטנים ל-64×64, וסופרים צבעים אחרי כימות ל-5 ביטים לערוץ.
function colorStats(source) {
  try {
    const c = new OffscreenCanvas(64, 64);
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(source, 0, 0, 64, 64);
    const d = g.getImageData(0, 0, 64, 64).data;
    const seen = new Set();
    let clear = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] < 250) { clear++; continue; }
      seen.add(((d[i] >> 3) << 10) | ((d[i + 1] >> 3) << 5) | (d[i + 2] >> 3));
    }
    return { colors: seen.size, alphaPct: Math.round(clear / 40.96) };
  } catch (_) {
    return null;
  }
}

// thr: ספי הדרגה. עוצרים מוקדם רק כשיש זיהוי שחוסם; לתמונה שתאושר כל האריחים נבדקים בכל מקרה,
// ולכן maxPerson/maxFace הם הציונים הגבוהים ביותר בתמונה כולה (D41).
function detectOn(source, w, h, displayPx, thr) {
  const found = { maxPerson: 0, maxFace: 0 };
  const det = diagDetail ? [] : null;
  const S = LEVELS.strict;
  const tiles = tilesFor(w, h, displayPx);
  found.tilesN = tiles.length;
  for (let ti = 0; ti < tiles.length; ti++) {
    const t = tiles[ti];
    const c = drawTile(source, t);
    const area = Math.max(1, c.width * c.height);
    const obj = objectDetector.detect(c);
    for (const d of obj.detections || []) {
      for (const cat of d.categories || []) {
        if (cat.categoryName !== 'person' || !(cat.score >= DETECTOR_FLOOR)) continue;
        found.maxPerson = Math.max(found.maxPerson, cat.score);
        // ביומן האבחון נרשמים זיהויים מהסף המחמיר ומעלה (כמו קודם), כדי שהניתוח יישאר בר-השוואה
        if (det && det.length < 40 && cat.score >= S.personScore) {
          const b = d.boundingBox || {};
          det.push({ k: 'p', t: ti, s: Math.round(cat.score * 1000) / 1000, a: Math.round((b.width || 0) * (b.height || 0) / area * 1000) / 1000 });
        }
      }
    }
    if (!det && found.maxPerson >= thr.personScore) return found;
    const faces = faceDetector.detect(c);
    for (const d of faces.detections || []) {
      const sc = d.categories && d.categories[0] ? d.categories[0].score : 0;
      if (!(sc >= DETECTOR_FLOOR)) continue;
      found.maxFace = Math.max(found.maxFace, sc);
      if (det && det.length < 40 && sc >= S.faceScore) {
        const b = d.boundingBox || {};
        det.push({ k: 'f', t: ti, s: Math.round(sc * 1000) / 1000, a: Math.round((b.width || 0) * (b.height || 0) / area * 1000) / 1000,
          fw: Math.round((b.width || 0) / c.width * 1000) / 1000 });
      }
    }
    if (!det && found.maxFace >= thr.faceScore) return found;
  }
  if (det) { found.det = det; found.tiles = tiles.map((t) => [t.w, t.h]); }
  return found;
}

// ------------------------------------------------------------------ תמונות שהמשתמש דיווח עליהן (D42)
// הרקע שולח את הרשימה (טביעות SHA-256 של הבייטים). תמונה שנמצאת בה – נחסמת, גם מכתובת אחרת.
let blockedHashes = new Set();

async function sha256(bytes) {
  const d = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('');
}

function toDataUrl(bytes, mime) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result);
    fr.onerror = () => reject(fr.error);
    fr.readAsDataURL(new Blob([bytes], { type: mime }));
  });
}

async function checkedResult(verdict, bytes, mime, url, hash, level, thr) {
  if (hash && blockedHashes.has(hash)) return blocked('reported');
  if (!verdict.ok) return verdict;
  const dataUrl = url.startsWith('data:') ? url : await toDataUrl(bytes, mime);
  if (hash && blockedHashes.has(hash)) return blocked('reported');
  return { ...verdict, dataUrl, hash, level, thr, relaxed: !!verdict.relaxed };
}

// mode: 'filter' – בדיקה מלאה; 'block-all' – רק מידות (לתמונה החלופית), תמיד חסום.
// כל תשובת חסימה כוללת w/h כשהם ידועים, כדי שהתמונה החלופית תהיה באותו גודל.
async function check(url, mode, displayPx, level, reload, artwork) {
  if (mode !== 'block-all') {
    await ready;
    if (!state.modelReady) return blocked('model-not-ready');
  }

  let bytes;
  try {
    bytes = await fetchBytes(url, reload);
  } catch (e) {
    return blocked('fetch:' + (e && e.name === 'AbortError' ? 'timeout' : (e && e.message) || 'error'));
  }

  let hash = '';
  try { hash = await sha256(bytes); } catch (_) { /* בלי טביעה – ממשיכים; ההחלטה לפי המודל */ }
  if (hash && blockedHashes.has(hash)) return blocked('reported');

  const fmt = sniffFormat(bytes);
  if (fmt.kind === 'unknown') return blocked('unknown-format');

  const thr = levelThresholds(level);
  const version = hash && mode === 'filter' && !reload && !diagDetail ? await diskModelVersion : null;
  const diskKey = version ? JSON.stringify([version, state.delegate, level, thr, displayBucket(displayPx), artwork, hash]) : null;
  if (diskKey) {
    const saved = await readImageDecision(diskKey);
    if (saved) {
      state.persistentHits++;
      return checkedResult({ ...saved, cached: 'indexeddb' }, bytes, fmt.mime, url, hash, level, thr);
    }
  }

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
      const t0 = performance.now();
      const found = await enqueue(() => detectOn(decoded.source, decoded.w, decoded.h, displayPx, thr));
      state.totalMs += performance.now() - t0;
      state.timed++;
      verdict = { ...decide(found, thr), tilesN: found.tilesN };
      if (found.det) verdict = { ...verdict, det: found.det, tiles: found.tiles, pmax: found.maxPerson, fmax: found.maxFace };
    } catch (e) {
      console.error('[shomer-einayim] detect', e);
      verdict = blocked('detect-error');
    }
  }
  if (artwork === 'full' && verdict.ok && verdict.reason !== 'tiny') {
    try {
      const artworkScore = await enqueue(async () => {
        artImported = true;
        const { scoreArtwork } = await import('./lib/artwork.mjs');
        return scoreArtwork(decoded.source, decoded.w, decoded.h);
      });
      verdict = artworkScore >= 0.40
        ? { ...blocked('artwork'), score: artworkScore, artworkScore }
        : { ...verdict, artworkScore };
      if (artProbe) verdict = { ...verdict, ...colorStats(decoded.source) };
    } catch (_) {
      verdict = blocked('artwork-check-error');
    }
  }
  // D68: דגימה לזיהוי "אתר ציורים". רק תמונה בינונית ומעלה שאינה גרפיקה שטוחה נבדקת;
  // ציון מעל סף החסימה חוסם גם אותה, כמו ב-Gordon. שגיאה בבדיקה = חסימה (חסום אלא אם אושר).
  if (artwork === 'sample' && verdict.ok && verdict.reason !== 'tiny') {
    const stats = colorStats(decoded.source);
    if (!isMidSize(decoded.w, decoded.h) || isFlat(stats)) {
      verdict = { ...verdict, artSample: { eligible: false } };
    } else {
      try {
        const score = await enqueue(async () => {
          artImported = true;
          const { scoreArtwork } = await import('./lib/artwork.mjs');
          return scoreArtwork(decoded.source, decoded.w, decoded.h);
        });
        const artSample = { eligible: true, score };
        verdict = score >= ART_SITE.BLOCK_SCORE
          ? { ...blocked('artwork'), score, artworkScore: score, artSample }
          : { ...verdict, artworkScore: score, artSample };
        if (artProbe) verdict = { ...verdict, ...stats };
      } catch (_) {
        verdict = { ...blocked('artwork-check-error'), artSample: { eligible: false } };
      }
    }
  }
  if (artProbe && !artwork && verdict.ok && verdict.reason !== 'tiny') {
    const t1 = performance.now();
    try {
      const probe = await enqueue(async () => {
        artImported = true;
        const { scoreArtwork } = await import('./lib/artwork.mjs');
        return scoreArtwork(decoded.source, decoded.w, decoded.h);
      });
      verdict = { ...verdict, artProbe: probe, artMs: performance.now() - t1, ...colorStats(decoded.source) };
    } catch (_) {
      verdict = { ...verdict, artProbe: -1 };
    }
  }
  const result = done(verdict);
  if (diskKey && ['no-person', 'tiny', 'person', 'face', 'artwork'].includes(result.reason)) {
    await writeImageDecision(diskKey, { ...result, thr });
  }
  return checkedResult(result, bytes, fmt.mime, url, hash, level, thr);
}

async function handleVerify(url, mode, displayPx, level, partition = '', artwork = false) {
  if (typeof url !== 'string' || !url) return blocked('bad-url');
  mode = mode === 'block-all' ? 'block-all' : 'filter';
  level = normalizeLevel(level);
  displayPx = Number(displayPx) || 0;
  const bucket = displayBucket(displayPx);
  // תמונה שנבדקה בלי חלוקה (מוצגת קטנה) לא נחשבת בדוקה עבור תצוגה גדולה
  if (bucket === 'L') displayPx = 0;
  // הדרגה במפתח: תמונה שאושרה בדרגה מקלה לא נחשבת מאושרת בדרגה מחמירה
  const key = partition + '|' + mode + '|' + level + '|' + bucket + '|' + artwork + '|' + url;
  const hit = cacheGet(key);
  if (hit) return hit;
  if (inflight.has(key)) return inflight.get(key);
  const p = check(url, mode, displayPx, level, !!partition, artwork).then((res) => {
    state.checked++;
    if (res.ok) state.approved++; else state.blocked++;
    if (res.ok && res.relaxed) state.relaxed++;
    if (res.reason === 'reported') state.reported++;
    const reasonGroup = res.reason.split(':')[0];
    state.reasons[reasonGroup] = (state.reasons[reasonGroup] || 0) + 1;
    // שגיאות זמניות (רשת, מודל לא מוכן) לא נשמרות במטמון
    if (res.ok || ['person', 'face', 'artwork', 'animated', 'unknown-format', 'block-all', 'reported'].includes(res.reason)) cachePut(key, res);
    return res;
  }).finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

// ------------------------------------------------------------------ יומן החלטות (לבדיקות אוטומטיות ולאבחון)
// נשמר רק בזיכרון, רק כתובות ותוצאות (לא תמונות), ונמחק בסגירת הדפדפן.
const LOG_MAX = 3000;
const verdictLog = [];
function logVerdict(msg, res, ms) {
  const url = String(msg.url || '');
  verdictLog.push({
    t: Date.now(),
    url: url.startsWith('data:') ? url.slice(0, 40) + '…' : url.slice(0, 500),
    page: String(msg.page || '').slice(0, 300),
    ok: !!res.ok,
    reason: res.reason,
    score: typeof res.score === 'number' ? Math.round(res.score * 1000) / 1000 : undefined,
    w: res.w, h: res.h,
    displayPx: Number(msg.displayPx) || 0,
    ms: Math.round(ms),
    cached: res.cached,
    level: normalizeLevel(msg.level),
    ...(res.ok && typeof res.pmax === 'number' ? { pmax: res.pmax, fmax: res.fmax, relaxed: !!res.relaxed } : {}),
    ...(res.det ? { det: res.det, tiles: res.tiles, pmax: res.pmax, fmax: res.fmax } : {}),
    ...(typeof res.artProbe === 'number' ? { art: Math.round(res.artProbe * 1000) / 1000, artMs: Math.round(res.artMs || 0) } : {}),
    ...(typeof res.artworkScore === 'number' ? { art: Math.round(res.artworkScore * 1000) / 1000 } : {}),
    ...(typeof res.colors === 'number' ? { colors: res.colors, alphaPct: res.alphaPct } : {})
  });
  if (verdictLog.length > LOG_MAX) verdictLog.splice(0, verdictLog.length - LOG_MAX);
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || msg.target !== 'offscreen') return false;
  if (msg.type === 'log') {
    sendResponse(verdictLog.slice());
    if (msg.clear) verdictLog.length = 0;
    return false;
  }
  if (msg.type === 'diag') {
    diagDetail = !!msg.detail;
    artProbe = !!msg.artProbe;
    cache.clear();
    sendResponse({ diagDetail, artProbe });
    return false;
  }
  if (msg.type === 'blocklist') {
    blockedHashes = new Set(Array.isArray(msg.hashes) ? msg.hashes : []);
    cache.clear();                       // תמונות שאושרו קודם ונמצאות עכשיו ברשימה – ייבדקו מחדש
    sendResponse({ n: blockedHashes.size });
    return false;
  }
  if (msg.type === 'verify') {
    const t0 = performance.now();
    const art = msg.artwork === 'sample' ? 'sample' : (msg.artwork === true || msg.artwork === 'full') ? 'full' : false;
    handleVerify(msg.url, msg.mode, msg.displayPx, msg.level, msg.partition, art).then(
      (res) => (logVerdict(msg, res, performance.now() - t0), sendResponse({
        ok: res.ok,
        reason: res.reason,
        dataUrl: res.ok ? res.dataUrl : undefined,
        w: res.w,
        h: res.h,
        score: res.score,
        artSample: res.artSample,
        // D41: פרטי האישור (רק לתמונה שאושרה)
        ...(res.ok ? { hash: res.hash, level: res.level, thr: res.thr, pmax: res.pmax, fmax: res.fmax, relaxed: res.relaxed, tilesN: res.tilesN } : {})
      })),
      () => sendResponse(blocked('error'))
    );
    return true;
  }
  if (msg.type === 'status') {
    Promise.all([ready, diskModelVersion]).then(async ([, version]) => {
      // המודל לא נטען רק בשביל הדיווח: מייבאים את המודול רק אם כבר נטען קודם
      let art = null;
      if (artImported) art = { ...(await import('./lib/artwork.mjs')).artStats };
      const heap = performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null;
      sendResponse({ ...state, cacheEntries: cache.size, persistentCacheReady: !!version, art, heapMB: heap });
    });
    return true;
  }
  return false;
});
