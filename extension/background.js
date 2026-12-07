import { detectNetFree } from './lib/netfree.js';
import { filterScripts } from './lib/filter-scripts.js';
// שומר עיניים פלוס – service worker.
// תפקידים:
//  1. לנתב בקשות בדיקה מסקריפטי התוכן אל המסמך הנסתר (offscreen) שבו רצים המודלים.
//  2. להזריק את כללי ההסתרה גם כ"גיליון משתמש" (USER origin), שגובר אפילו על !important של האתר.
//  3. בהתקנה – להחיל את הסינון גם על לשוניות שכבר פתוחות.

import { SITE_DEFAULTS, normalizeHost, baseDomain, localDecision, dohBlocked } from './lib/sites.js';
import { DEFAULT_LEVEL, normalizeLevel, isMoreLenient, levelThresholds, NETFREE_LEASE, leaseFresh, ART_SITE } from './lib/policy.js';
import { ArtSampler, artModeFor, siteKey } from './lib/artsites.js';
import './content/textfilter-lib.js';   // מגדיר את globalThis.__shomerText (לחסימת חיפושים, D34)
const T = globalThis.__shomerText;

const OFFSCREEN_PATH = 'offscreen.html';
let creating = null;

async function ensureOffscreen() {
  if (await chrome.offscreen.hasDocument() || paused) return;
  if (!creating) {
    blocklistSent = null;                 // מסמך חדש – צריך לשלוח לו שוב את רשימת החסימה (D42)
    creating = chrome.offscreen.createDocument({
      url: OFFSCREEN_PATH,
      reasons: ['WORKERS', 'BLOBS'],
      justification: 'בדיקת תמונות במחשב המשתמש באמצעות מודל מקומי'
    }).finally(() => { creating = null; });
  }
  await creating;
}

// ---- תמונות שהמשתמש דיווח שהיו צריכות להיחסם (D42)
// imageBlock: {urls: [...], hashes: [...]} – נשמר מקומית בלבד. כתובת ← נחסמת כאן; טביעה ← נחסמת במנוע.
let blocklistSent = null;
let blockedUrls = new Set();
async function loadImageBlock() {
  const { imageBlock } = await chrome.storage.local.get({ imageBlock: { urls: [], hashes: [] } });
  blockedUrls = new Set(imageBlock.urls || []);
  return imageBlock;
}
function syncBlocklist() {
  if (!blocklistSent) {
    blocklistSent = loadImageBlock().then((b) =>
      chrome.runtime.sendMessage({ target: 'offscreen', type: 'blocklist', hashes: b.hashes || [] })
    ).catch((e) => { blocklistSent = null; throw e; });
  }
  return blocklistSent;
}

async function getLevel() {
  const { imageLevel } = await chrome.storage.local.get({ imageLevel: DEFAULT_LEVEL });
  return normalizeLevel(imageLevel);
}

async function getMode() {
  const { mode } = await chrome.storage.local.get({ mode: 'filter' });
  return mode === 'block-all' ? 'block-all' : 'filter';
}

const GMAIL_IMAGE_ALLOW_RULE = 103;

function isGmailDocument(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && parsed.hostname === 'mail.google.com';
  } catch { return false; }
}

// כלל הרשת מתעדכן לפני שדפי Gmail מקבלים את שינוי ההגדרה ומשחזרים כתובות תמונה.
function applyGmailNetworkRule(images) {
  const addRules = images ? [] : [{
    id: GMAIL_IMAGE_ALLOW_RULE,
    priority: 2,
    action: { type: 'allow' },
    condition: { initiatorDomains: ['mail.google.com'], resourceTypes: ['image'] }
  }];
  return chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: [GMAIL_IMAGE_ALLOW_RULE], addRules });
}

let gmailSettingsQueue = Promise.resolve();
function saveGmailFilters(change) {
  const task = gmailSettingsQueue.then(async () => {
    const { gmailFilters } = await chrome.storage.local.get({ gmailFilters: {} });
    const next = { images: typeof change?.images === 'boolean' ? change.images : gmailFilters.images !== false };
    if (next.images !== (gmailFilters.images !== false)) await applyGmailNetworkRule(next.images);
    try {
      await chrome.storage.local.set({ gmailFilters: next });
    } catch (error) {
      if (next.images !== (gmailFilters.images !== false)) await applyGmailNetworkRule(gmailFilters.images !== false);
      throw error;
    }
    return next;
  });
  gmailSettingsQueue = task.catch(() => {});
  return task;
}

const pausedVerification = { ok: false, reason: 'netfree-paused' };

async function verifyImage(url, displayPx, page, partition, artwork, signal) {
  // גם במצב "חסימה מלאה" פונים למנוע – רק כדי לקבל את מידות התמונה לתמונה החלופית.
  const mode = await getMode();
  const level = await getLevel();
  if (signal.aborted) return pausedVerification;
  await ensureOffscreen();
  if (signal.aborted) return pausedVerification;
  await syncBlocklist();          // חובה לפני בדיקה: אחרת תמונה מדווחת עלולה לעבור (fail-closed)
  if (signal.aborted) return pausedVerification;
  if (blockedUrls.has(url)) return { ok: false, reason: 'reported' };
  const res = await chrome.runtime.sendMessage({ target: 'offscreen', type: 'verify', url, mode, displayPx, page, level, partition, artwork });
  if (res && mode === 'block-all') { res.ok = false; delete res.dataUrl; }   // חגורת ביטחון
  return res && typeof res === 'object' ? res : { ok: false, reason: 'no-response' };
}

// D68: אתרים שסומנו אוטומטית כ"אתרי ציורים" (נשמר ל-FLAG_DAYS), ודגימה לכל אתר (בזיכרון בלבד)
const artSampler = new ArtSampler();
let artFlags = null;
async function getArtFlags() {
  if (artFlags) return artFlags;
  const { artSites } = await chrome.storage.local.get({ artSites: {} });
  const now = Date.now();
  artFlags = {};
  for (const [k, t] of Object.entries(artSites || {})) if (now - t < ART_SITE.FLAG_DAYS * 864e5) artFlags[k] = t;
  return artFlags;
}
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.artSites) artFlags = null;
});
async function flagArtSite(key) {
  const flags = await getArtFlags();
  flags[key] = Date.now();
  await chrome.storage.local.set({ artSites: flags });
}

async function artModeForPage(page) {
  let u;
  try { u = new URL(page); } catch (_) { return { mode: false }; }
  if (!/^https?:$/.test(u.protocol)) return { mode: false };
  const key = siteKey(u.hostname);
  const flags = await getArtFlags();
  let mode = artModeFor({ https: u.protocol === 'https:', hostname: u.hostname, level: await getLevel(), flagged: !!flags[key], canSample: true });
  if (mode === 'sample' && !artSampler.take(key)) mode = false;
  return { mode, key };
}

async function handleVerify(url, displayPx, page, partition, artwork) {
  if (await currentPause()) return pausedVerification;
  const { signal } = activeChecks;
  let cancel;
  const cancelled = new Promise((resolve) => {
    cancel = () => resolve(pausedVerification);
    signal.addEventListener('abort', cancel, { once: true });
  });
  try {
    return await Promise.race([cancelled, verifyImage(url, displayPx, page, partition, artwork, signal)]);
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || msg.target === 'offscreen') return false;

  if (msg.type === 'shomer:newTabPolicy') {
    if (_sender.url !== chrome.runtime.getURL('newtab/newtab.html')) return false;
    refreshNetworkPolicy().then(({ paused }) => sendResponse({ paused }), () => sendResponse({ paused: false }));
    return true;
  }
  if (msg.type === 'shomer:networkPause') {
    // D61: התשובה כוללת את גיל האישור, והדף משחרר תוכן רק בתוך תקופת האישור.
    (msg.force === true ? refreshNetworkPolicy(true).catch(() => {}) : Promise.resolve())
      .then(() => currentPause())
      .then(() => sendResponse(pauseState()), () => sendResponse({ paused: false }));
    return true;
  }

  if (msg.type === 'shomer:setGmailFilters') {
    if (_sender.url !== chrome.runtime.getURL('popup/popup.html')) return false;
    saveGmailFilters(msg.change).then(sendResponse, (e) => sendResponse({ error: String(e) }));
    return true;
  }

  if (msg.type === 'shomer:setFilterOnNetFree') {
    if (_sender.url !== chrome.runtime.getURL('popup/popup.html') || typeof msg.enabled !== 'boolean') return false;
    updateNetworkPolicy(msg.enabled).then(sendResponse, (e) => sendResponse({ error: String(e) }));
    return true;
  }

  if (msg.type === 'shomer:verify') {
    const page = _sender.url || _sender.tab?.url;
    const partition = isGmailDocument(_sender.origin || page) &&
      typeof msg.partition === 'string' && /^[a-f0-9-]{36}$/.test(msg.partition) ? msg.partition : '';
    // D65/D68: מודל הציורים נקבע כאן לפי כתובת הדף והדרגה, לא לפי מה שהדף מבקש
    artModeForPage(page).then(async ({ mode, key }) => {
      let res;
      try {
        res = await handleVerify(msg.url, msg.displayPx, page, partition, mode);
      } finally {
        if (mode === 'sample' && artSampler.record(key, msg.url, res?.artSample)) await flagArtSite(key).catch(() => {});
      }
      const { artSample: _omit, ...out } = res || {};
      return out;
    }).then(sendResponse, () => sendResponse({ ok: false, reason: 'error' }));
    return true;
  }

  if (msg.type === 'shomer:status') {
    (async () => {
      const network = await refreshNetworkPolicy();
      if (network.paused) return { ...network, mode: await getMode(), level: await getLevel() };
      await ensureOffscreen();
      const status = await chrome.runtime.sendMessage({ target: 'offscreen', type: 'status' });
      return { ...(status || {}), ...network, mode: await getMode(), level: await getLevel(), searchSuggestions: await searchSuggestionsStatus() };
    })().then(sendResponse, (e) => sendResponse({ error: String(e) }));
    return true;
  }

  if (msg.type === 'shomer:setLevel') {
    // D43: הקלה (מעבר לדרגה מקלה יותר) רק עם אישור מפורש מחלון התוסף. החמרה – מיידית.
    (async () => {
      const level = normalizeLevel(msg.level);
      const cur = await getLevel();
      if (isMoreLenient(cur, level) && msg.confirmed !== true) return { level: cur, needConfirm: true };
      await chrome.storage.local.set({ imageLevel: level });
      return { level };
    })().then(sendResponse, (e) => sendResponse({ error: String(e) }));
    return true;
  }

  if (msg.type === 'shomer:missReport') {
    saveMissReport(msg.report, _sender).then(sendResponse, (e) => sendResponse({ ok: false, error: String(e) }));
    return true;
  }

  if (msg.type === 'shomer:setMode') {
    const mode = msg.mode === 'block-all' ? 'block-all' : 'filter';
    chrome.storage.local.set({ mode }).then(() => sendResponse({ mode }));
    return true;
  }

  return false;
});

// אותם תחומי URL שבהם ה-manifest אינו מזריק את סקריפטי הסינון.
const captchaScopes = filterScripts[0].excludeMatches
  .map((pattern) => new URL(pattern.slice(0, -1)));

function isCaptchaDocument(url) {
  let target;
  try { target = new URL(url); } catch { return false; }
  return captchaScopes.some(({ protocol, hostname, pathname }) =>
    target.protocol === protocol && target.hostname === hostname && target.pathname.startsWith(pathname));
}

// שכבת הגנה נוספת: אותו CSS כגיליון ברמת "משתמש".
chrome.webNavigation.onCommitted.addListener(async ({ tabId, documentId, url }) => {
  // D61: שכבת ההסתרה מוזרקת גם בזמן השהיה. היא מתבטלת רק כשהדף עצמו קיבל אישור נטפרי טרי.
  if (isCaptchaDocument(url) || isGmailDocument(url)) return;
  chrome.scripting.insertCSS({
    target: { tabId, documentIds: [documentId] },
    files: ['content/hide.css'],
    origin: 'USER'
  }).catch(() => { /* דפים שאסור להזריק אליהם (chrome:// וכו') */ });
});

async function protectOpenTabs() {
  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    if (!tab.id || !tab.url || !/^(https?|file):/.test(tab.url)) continue;
    const frames = await chrome.webNavigation.getAllFrames({ tabId: tab.id }).catch(() => []);
    const documents = (frames || []).filter(({ documentId, url }) => documentId && !isCaptchaDocument(url));
    if (!documents.length) continue;
    const visualIds = documents.filter(({ url }) => !isGmailDocument(url)).map(({ documentId }) => documentId);
    if (visualIds.length) chrome.scripting.insertCSS({
      target: { tabId: tab.id, documentIds: visualIds }, files: ['content/hide.css'], origin: 'USER'
    }).catch(() => {});
    const target = { tabId: tab.id, documentIds: documents.map(({ documentId }) => documentId) };
    await chrome.scripting.executeScript({ target, files: filterScripts[0].js, world: 'MAIN' }).catch(() => {});
    await chrome.scripting.executeScript({ target, files: filterScripts[1].js }).catch(() => {});
    if (isGmailDocument(tab.url) && new URL(tab.url).pathname.startsWith('/mail/')) {
      await chrome.scripting.insertCSS({ target: { tabId: tab.id }, files: filterScripts[3].css }).catch(() => {});
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: filterScripts[3].js }).catch(() => {});
    }
  }
}

// הצעות החיפוש של גוגל בשורת הכתובת מציגות תמונות (ממשק של כרום – התוסף לא יכול לסנן אותן).
// לכן מכבים אותן. כל עוד התוסף מותקן, ההגדרה נשלטת ע"י התוסף ולא ניתנת לשינוי ידני.
async function disableSearchSuggestions() {
  try {
    await chrome.privacy.services.searchSuggestEnabled.set({ value: false });
  } catch (e) {
    console.warn('[shomer-einayim] searchSuggestEnabled', e);
  }
}

async function searchSuggestionsStatus() {
  try {
    const d = await chrome.privacy.services.searchSuggestEnabled.get({});
    return { off: d.value === false, controlled: d.levelOfControl === 'controlled_by_this_extension' };
  } catch (_) {
    return { off: false, controlled: false };
  }
}

// כלל זמני: עם סגירת הדפדפן הוא נמחק וכללי החסימה חוזרים לפעול.
const NETFREE_ALLOW_RULE = 9100;
const NETFREE_ALARM = 'check-netfree';
const scriptIds = filterScripts.map(({ id }) => id);
let paused = false;
// D61: זמן האישור החיובי האחרון מנטפרי. 0 = אין אישור. לא נשמר: אחרי הפעלה מחדש של ה-worker בודקים שוב.
let confirmedAt = 0;
let activeChecks = new AbortController();
let policyQueue = Promise.resolve();
let networkStatus;
let checkedAt = 0;
let refreshInFlight;

async function updateToolbar() {
  const { action, icons } = chrome.runtime.getManifest();
  await Promise.allSettled([
    chrome.action.setIcon({ path: paused ? { 16: icons[16], 32: icons[32] } : action.default_icon }),
    chrome.action.setTitle({ title: paused ? 'שומר עיניים פלוס – מושהה בנטפרי' : 'שומר עיניים פלוס – הסינון פעיל' })
  ]);
}

// כאשר ה-worker מתעורר מחדש, כלל הרשת הזמני מייצג את המצב שכבר הוחל.
const readPolicy = chrome.declarativeNetRequest.getSessionRules().then((rules) => {
  paused = rules.some(({ id }) => id === NETFREE_ALLOW_RULE);
  return updateToolbar();
}).catch(() => {});

function pauseState() {
  const now = Date.now();
  const fresh = paused && leaseFresh(confirmedAt, now);
  return fresh
    ? { paused: true, age: now - confirmedAt, leaseMs: NETFREE_LEASE.LEASE_MS, renewMs: NETFREE_LEASE.RENEW_MS }
    : { paused: false };
}

// D61: האם מותר לשחרר עכשיו. השהיה בלי אישור טרי אינה השהיה: בודקים שוב, ובכל ספק מסננים.
async function currentPause() {
  await readPolicy;
  if (!paused) return false;
  const age = Date.now() - confirmedAt;
  if (!leaseFresh(confirmedAt, Date.now())) {
    await refreshNetworkPolicy(true).catch(() => {});
    return pauseState().paused;
  }
  if (age >= NETFREE_LEASE.RENEW_MS) checkNetwork();
  return true;
}

async function applyNetworkPolicy(nextPaused) {
  const registered = await chrome.scripting.getRegisteredContentScripts({ ids: scriptIds });
  const registeredIds = new Set(registered.map(({ id }) => id));
  const dnr = chrome.declarativeNetRequest;
  const missing = filterScripts.filter(({ id }) => !registeredIds.has(id));
  // D61: סקריפטי הסינון נשארים רשומים תמיד. הם מחליטים בכל דף אם מותר לשחרר.
  if (missing.length) await chrome.scripting.registerContentScripts(missing);
  if (nextPaused) {
    if (!paused) {
      await dnr.updateSessionRules({
        addRules: [{
          id: NETFREE_ALLOW_RULE,
          priority: 1000,
          action: { type: 'allow' },
          condition: { resourceTypes: Object.values(dnr.ResourceType) }
        }]
      });
    }
    paused = true;
    activeChecks.abort();
    await Promise.all([
      updateToolbar(),
      notifyNetworkPause(),
      chrome.privacy.services.searchSuggestEnabled.clear({}).catch(() => {}),
      closeVerifier()
    ]);
    return;
  }
  const wasPaused = paused;
  const needsProtection = missing.length > 0;
  if (paused) await dnr.updateSessionRules({ removeRuleIds: [NETFREE_ALLOW_RULE] });
  paused = false;
  if (wasPaused) {
    activeChecks = new AbortController();
    await Promise.all([updateToolbar(), notifyNetworkPause()]);
  }
  await disableSearchSuggestions();
  ensureOffscreen().catch(() => {});
  if (needsProtection) protectOpenTabs().catch(() => {});
}

async function ensureFilterScripts() {
  const registered = await chrome.scripting.getRegisteredContentScripts({ ids: scriptIds });
  const ids = new Set(registered.map(({ id }) => id));
  const missing = filterScripts.filter(({ id }) => !ids.has(id));
  if (missing.length) await chrome.scripting.registerContentScripts(missing);
}

async function closeVerifier() {
  await creating?.catch(() => {});
  if (await chrome.offscreen.hasDocument()) await chrome.offscreen.closeDocument().catch(() => {});
}

async function notifyNetworkPause() {
  const state = pauseState();
  const tabs = await chrome.tabs.query({}).catch(() => []);
  await Promise.allSettled(tabs.filter((tab) => tab.id != null && !tab.discarded)
    .map((tab) => chrome.tabs.sendMessage(tab.id, { type: 'shomer:networkPauseChanged', ...state })));
}

async function reloadOpenWebTabs() {
  const tabs = await chrome.tabs.query({ url: ['http://*/*', 'https://*/*'] });
  await Promise.allSettled(tabs.filter((tab) => !tab.discarded && tab.id != null)
    .map((tab) => chrome.tabs.reload(tab.id)));
}

function updateNetworkPolicy(override) {
  const task = policyQueue.then(async () => {
    await readPolicy;
    if (typeof override === 'boolean') await chrome.storage.local.set({ filterOnNetFree: override });
    const { filterOnNetFree, reloadAfterNetFree } = await chrome.storage.local.get({
      filterOnNetFree: false, reloadAfterNetFree: false
    });
    // משחזרים את סקריפטי הסינון בהפעלה לפני שניגשים לרשת.
    if (!paused && !networkStatus) await applyNetworkPolicy(false);
    // גרסאות קודמות הסירו את הסקריפטים בזמן השהיה. מחזירים אותם גם כשהמצב השמור הוא השהיה.
    if (paused && !networkStatus) await ensureFilterScripts();
    const started = Date.now();
    const nextPaused = !filterOnNetFree && await detectNetFree();
    // הזמן נמדד מתחילת הבדיקה: האישור לא נחשב חדש יותר ממה שבאמת נבדק.
    confirmedAt = nextPaused ? started : 0;
    const shouldReload = paused && !nextPaused && !filterOnNetFree && reloadAfterNetFree === true;
    if (nextPaused !== paused) await applyNetworkPolicy(nextPaused);
    else if (paused) await notifyNetworkPause();   // חידוש האישור בכל הלשוניות
    if (shouldReload) await reloadOpenWebTabs().catch((e) => console.warn('[shomer-einayim] reload tabs', e));
    networkStatus = { paused, filterOnNetFree };
    checkedAt = Date.now();
    return networkStatus;
  });
  policyQueue = task.catch(() => {});
  return task;
}

function refreshNetworkPolicy(force = false) {
  if (refreshInFlight) return refreshInFlight;
  if (!force && networkStatus && Date.now() - checkedAt < 2000) return Promise.resolve(networkStatus);
  refreshInFlight = updateNetworkPolicy().finally(() => { refreshInFlight = null; });
  return refreshInFlight;
}

function checkNetwork() {
  refreshNetworkPolicy().catch((e) => console.warn('[shomer-einayim] NetFree', e));
}

async function startNetworkChecks() {
  checkNetwork();
  if (!await chrome.alarms.get(NETFREE_ALARM)) {
    await chrome.alarms.create(NETFREE_ALARM, { periodInMinutes: 1 });
  }
}
chrome.runtime.onInstalled.addListener(startNetworkChecks);
chrome.runtime.onStartup.addListener(startNetworkChecks);
chrome.alarms.onAlarm.addListener(({ name }) => { if (name === NETFREE_ALARM) checkNetwork(); });

// ======================================================================= חסימת אתרים (D31)
// בניווט ראשי סקריפט התוכן מסתיר את הדף ושואל כאן. כאן מחליטים: רשימות אישיות ← שם חשוד ←
// שאלה לשירות DNS משפחתי (DoH). אם השירות לא ענה, מאשרים (החלטת בעל הפרויקט), ושואלים שוב בפעם הבאה.
// אתר שנחסם נכנס גם לכלל רשת דינמי, כך שבפעם הבאה הוא נחסם עוד לפני שהדף מתחיל להיטען.

const SITE_ALLOW_TTL = 7 * 24 * 3600e3;
const SITE_BLOCK_TTL = 30 * 24 * 3600e3;
const RULE_BLOCK = 9001;
const RULE_ALLOW = 9002;
const siteMem = new Map();
let siteCfg = null;

async function siteSettings() {
  if (!siteCfg) {
    const { siteFilter } = await chrome.storage.local.get({ siteFilter: null });
    siteCfg = { ...SITE_DEFAULTS, ...(siteFilter || {}) };
  }
  return siteCfg;
}

async function dohQuery(url, name, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const u = `${url}${url.includes('?') ? '&' : '?'}name=${encodeURIComponent(name)}&type=A`;
    const r = await fetch(u, { headers: { accept: 'application/dns-json' }, signal: ctrl.signal, cache: 'no-store', credentials: 'omit' });
    if (!r.ok) throw new Error('doh ' + r.status);
    return dohBlocked(await r.json());
  } finally {
    clearTimeout(timer);
  }
}

async function cacheGet(host) {
  const m = siteMem.get(host);
  if (m && Date.now() - m.t < (m.verdict === 'block' ? SITE_BLOCK_TTL : SITE_ALLOW_TTL)) return m;
  const { siteCache } = await chrome.storage.local.get({ siteCache: {} });
  const c = siteCache[host];
  if (c && Date.now() - c.t < (c.verdict === 'block' ? SITE_BLOCK_TTL : SITE_ALLOW_TTL)) { siteMem.set(host, c); return c; }
  return null;
}

async function cachePut(host, entry) {
  siteMem.set(host, entry);
  const { siteCache } = await chrome.storage.local.get({ siteCache: {} });
  siteCache[host] = entry;
  const keys = Object.keys(siteCache);
  if (keys.length > 5000) for (const k of keys.sort((a, b) => siteCache[a].t - siteCache[b].t).slice(0, keys.length - 5000)) delete siteCache[k];
  await chrome.storage.local.set({ siteCache });
}

async function checkSite(rawHost) {
  const host = normalizeHost(rawHost);
  const s = await siteSettings();
  if (!host || s.enabled === false || host === 'localhost') return { verdict: 'allow', reason: 'skip' };
  const local = localDecision(host, s);
  if (local.verdict !== 'ask') return local;
  const cached = await cacheGet(host);
  if (cached) return cached;
  const names = Array.from(new Set([host, baseDomain(host)]));
  const jobs = [];
  for (const url of s.doh || []) for (const n of names) jobs.push(dohQuery(url, n, s.timeoutMs || 2500));
  const res = await Promise.allSettled(jobs);
  let entry;
  if (res.some((r) => r.status === 'fulfilled' && r.value === true)) entry = { verdict: 'block', reason: 'family-dns', t: Date.now() };
  else if (res.some((r) => r.status === 'fulfilled')) entry = { verdict: 'allow', reason: 'family-dns', t: Date.now() };
  else return { verdict: 'allow', reason: 'unverified' };       // לא נשמר במטמון – נבדק שוב בפעם הבאה
  await cachePut(host, entry);
  if (entry.verdict === 'block') await syncSiteRules();
  return entry;
}

function blockedPage(url, reason) {
  return chrome.runtime.getURL(`blocked/blocked.html?r=${encodeURIComponent(reason)}&u=${encodeURIComponent(url || '')}`);
}

// כללי רשת דינמיים: (1) הפניה לדף החסימה – רשימה אישית + אתרים שכבר נחסמו; (2) שחרור – רשימה אישית
async function syncSiteRules() {
  const s = await siteSettings();
  const { siteCache } = await chrome.storage.local.get({ siteCache: {} });
  const learned = Object.entries(siteCache).filter(([, v]) => v.verdict === 'block').map(([h]) => h);
  const blockDomains = Array.from(new Set([...(s.block || []), ...learned].map(normalizeHost).filter(Boolean)));
  const allowDomains = Array.from(new Set((s.allow || []).map(normalizeHost).filter(Boolean)));
  const addRules = [];
  if (s.enabled !== false && blockDomains.length) {
    addRules.push({
      id: RULE_BLOCK, priority: 5,
      action: { type: 'redirect', redirect: { regexSubstitution: chrome.runtime.getURL('blocked/blocked.html') + '?r=list&u=\\0' } },
      condition: { regexFilter: '^.*$', requestDomains: blockDomains, resourceTypes: ['main_frame', 'sub_frame'] }
    });
  }
  if (allowDomains.length) {
    addRules.push({ id: RULE_ALLOW, priority: 6, action: { type: 'allow' },
      condition: { requestDomains: allowDomains, resourceTypes: ['main_frame'] } });
  }
  try {
    await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: [RULE_BLOCK, RULE_ALLOW], addRules });
  } catch (e) {
    console.warn('[shomer-einayim] dynamic rules', e);
  }
}

chrome.storage.onChanged.addListener((ch) => {
  if (ch.siteFilter) { siteCfg = null; siteMem.clear(); syncSiteRules(); }
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.type !== 'shomer:siteCheck') return false;
  (async () => {
    if (await currentPause()) return { verdict: 'allow', reason: 'netfree-paused' };
    const { signal } = activeChecks;
    const decision = await ((sender.frameId === 0 && searchBlocked(msg.url)) || checkSite(msg.host));
    return signal.aborted ? { verdict: 'allow', reason: 'netfree-paused' } : decision;
  })().then(async (d) => {
    if (d.verdict === 'block' && pauseState().paused) d = { verdict: 'allow', reason: 'netfree-paused' };
    sendResponse({ verdict: d.verdict, reason: d.reason });
    if (d.verdict === 'block' && sender.tab && sender.tab.id != null && sender.frameId === 0) {
      await chrome.tabs.update(sender.tab.id, { url: blockedPage(msg.url, d.reason) });
    }
  }, () => sendResponse({ verdict: 'allow', reason: 'error' }));
  return true;
});

chrome.runtime.onInstalled.addListener(() => { syncSiteRules(); });
chrome.runtime.onStartup.addListener(() => { syncSiteRules(); });

// ---- חסימת חיפושים (D34) ----
// חיפוש שמכיל מילה מובהקת (או "מין" במשמעות מינית) ← דף החסימה, לפני שהתוצאות נטענות.
// שלוש נקודות בדיקה: לפני הניווט, שינוי כתובת בלי טעינה (גוגל/יוטיוב), והבדיקה של site.js (הדף מוסתר עד התשובה).
let textCompiled = T.compile(T.DEFAULTS);
function loadTextSettings(v) {
  try {
    textCompiled = T.compile(v || T.DEFAULTS);
  } catch (_) { textCompiled = T.compile(T.DEFAULTS); }
}
chrome.storage.local.get('textFilter').then((v) => loadTextSettings(v.textFilter), () => {});
chrome.storage.onChanged.addListener((ch) => { if (ch.textFilter) loadTextSettings(ch.textFilter.newValue); });

function searchBlocked(url) {
  if (!url) return null;
  const q = T.searchQuery(url);
  if (!q) return null;
  const d = T.decideQuery(q, textCompiled);
  return d.action === 'hide' ? { verdict: 'block', reason: 'search' } : null;
}

async function onSearchNav({ tabId, frameId, url }) {
  if (frameId !== 0) return;
  if (/^https?:/.test(url)) checkNetwork();
  if (!searchBlocked(url) || await currentPause()) return;
  chrome.tabs.update(tabId, { url: blockedPage(url, 'search') }).catch(() => {});
}
chrome.webNavigation.onBeforeNavigate.addListener(onSearchNav);
chrome.webNavigation.onHistoryStateUpdated.addListener(onSearchNav);
chrome.webNavigation.onReferenceFragmentUpdated.addListener(onSearchNav);

// בעדכון גרסה: מסירים עותקים ישנים של מילים מובנות מההגדרות האישיות.
chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  if (reason !== 'update') return;
  // D63: יומן הטקסט הופסק. מוחקים את מה שנשמר בגרסאות קודמות.
  chrome.storage.local.remove('textLog').catch(() => {});
  try {
    const { textFilter } = await chrome.storage.local.get('textFilter');
    if (textFilter) await chrome.storage.local.set({ textFilter: T.mergeSettings(textFilter, T.DEFAULTS) });
  } catch (_) { /* ignore */ }
});

// ======================================================================= דיווח על פספוס (D42)
// קליק ימני על תמונה ← "הייתה צריכה להיחסם". סקריפט התוכן יודע איזו תמונה (הכתובת המקורית, הציונים),
// מחליף אותה מיד בתמונה חלופית ושולח לכאן את הדיווח. כאן: שמירה מקומית + רשימת חסימה.
const MENU_ID = 'shomer-report-miss';
function createMenu() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: MENU_ID, title: 'שומר עיניים פלוס: התמונה הזו הייתה צריכה להיחסם', contexts: ['image'] }, () => void chrome.runtime.lastError);
  });
}
chrome.runtime.onInstalled.addListener(createMenu);
chrome.runtime.onStartup.addListener(createMenu);

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== MENU_ID || !tab || tab.id == null) return;
  chrome.tabs.sendMessage(tab.id, { type: 'shomer:reportMiss' }, { frameId: info.frameId || 0 }).catch(() => {});
});

const MAX_IMAGE_REPORTS = 1000;
const MAX_BLOCKED = 5000;
async function saveMissReport(r, sender) {
  if (!r || typeof r !== 'object') return { ok: false };
  const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 1000) / 1000 : undefined);
  const url = str(r.url, 2000);
  const hash = /^[0-9a-f]{64}$/.test(r.hash || '') ? r.hash : '';
  const page = str(sender && (sender.url || (sender.tab && sender.tab.url)), 500);
  let host = '';
  try { host = new URL(page).hostname; } catch (_) { /* ignore */ }
  const report = {
    t: Date.now(), url: url.startsWith('data:') ? url.slice(0, 40) + '…' : url, page, host, hash,
    w: num(r.w), h: num(r.h), displayPx: num(r.displayPx), reason: str(r.reason, 30),
    pmax: num(r.pmax), fmax: num(r.fmax), level: normalizeLevel(r.level), relaxed: !!r.relaxed,
    thr: levelThresholds(r.level), tilesN: num(r.tilesN), version: chrome.runtime.getManifest().version
  };
  const v = await chrome.storage.local.get({ imageReports: [], imageBlock: { urls: [], hashes: [] } });
  const reports = v.imageReports.concat([report]).slice(-MAX_IMAGE_REPORTS);
  const add = (arr, x) => (x && !arr.includes(x) ? arr.concat([x]).slice(-MAX_BLOCKED) : arr);
  const imageBlock = {
    urls: url && !url.startsWith('data:') ? add(v.imageBlock.urls || [], url) : (v.imageBlock.urls || []),
    hashes: add(v.imageBlock.hashes || [], hash)
  };
  await chrome.storage.local.set({ imageReports: reports, imageBlock });
  return { ok: true };
}

chrome.storage.onChanged.addListener((ch) => {
  if (ch.imageBlock) {
    blockedUrls = new Set((ch.imageBlock.newValue && ch.imageBlock.newValue.urls) || []);
    blocklistSent = null;
    chrome.offscreen.hasDocument().then((has) => has && syncBlocklist()).catch(() => {});
  }
});
