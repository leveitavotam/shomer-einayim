// שומר עיניים – service worker.
// תפקידים:
//  1. לנתב בקשות בדיקה מסקריפטי התוכן אל המסמך הנסתר (offscreen) שבו רצים המודלים.
//  2. להזריק את כללי ההסתרה גם כ"גיליון משתמש" (USER origin), שגובר אפילו על !important של האתר.
//  3. בהתקנה – להחיל את הסינון גם על לשוניות שכבר פתוחות.

import { SITE_DEFAULTS, normalizeHost, baseDomain, localDecision, dohBlocked } from './lib/sites.js';
import { DEFAULT_LEVEL, normalizeLevel, isMoreLenient, levelThresholds, experimentThresholds } from './lib/policy.js';
import './content/textfilter-lib.js';   // מגדיר את globalThis.__shomerText (לחסימת חיפושים, D34)
const T = globalThis.__shomerText;

const OFFSCREEN_PATH = 'offscreen.html';
let creating = null;

async function ensureOffscreen() {
  if (await chrome.offscreen.hasDocument()) return;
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
    const next = { images: gmailFilters.images !== false, text: gmailFilters.text !== false };
    for (const key of ['images', 'text']) {
      if (typeof change?.[key] === 'boolean') next[key] = change[key];
    }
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

async function handleVerify(url, displayPx, page, partition) {
  // גם במצב "חסימה מלאה" פונים למנוע – רק כדי לקבל את מידות התמונה לתמונה החלופית.
  const mode = await getMode();
  const level = await getLevel();
  const { imageThresholdExperiment } = await chrome.storage.local.get('imageThresholdExperiment');
  const experiment = experimentThresholds(imageThresholdExperiment);
  await ensureOffscreen();
  await syncBlocklist();          // חובה לפני בדיקה: אחרת תמונה מדווחת עלולה לעבור (fail-closed)
  if (blockedUrls.has(url)) return { ok: false, reason: 'reported' };
  const res = await chrome.runtime.sendMessage({ target: 'offscreen', type: 'verify', url, mode, displayPx, page, level, partition, experiment });
  if (res && mode === 'block-all') { res.ok = false; delete res.dataUrl; }   // חגורת ביטחון
  return res && typeof res === 'object' ? res : { ok: false, reason: 'no-response' };
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || msg.target === 'offscreen') return false;

  if (msg.type === 'shomer:setGmailFilters') {
    if (_sender.url !== chrome.runtime.getURL('options/options.html')) return false;
    saveGmailFilters(msg.change).then(sendResponse, (e) => sendResponse({ error: String(e) }));
    return true;
  }

  if (msg.type === 'shomer:thresholdReport') {
    if (_sender.url !== chrome.runtime.getURL('options/options.html')) return false;
    (async () => {
      await ensureOffscreen();
      const [decisions, { imageThresholdExperiment, thresholdLabels = [] }] = await Promise.all([
        chrome.runtime.sendMessage({ target: 'offscreen', type: 'thresholdLog' }),
        chrome.storage.local.get(['imageThresholdExperiment', 'thresholdLabels'])
      ]);
      return { settings: experimentThresholds(imageThresholdExperiment), decisions, labels: thresholdLabels };
    })().then(sendResponse, (e) => sendResponse({ error: String(e) }));
    return true;
  }
  if (msg.type === 'shomer:thresholdLabel') {
    const report = msg.report;
    if (!report?.experiment || !['show', 'block'].includes(msg.label)) return false;
    thresholdLabelsQueue = thresholdLabelsQueue.catch(() => {}).then(async () => {
      const { thresholdLabels = [] } = await chrome.storage.local.get('thresholdLabels');
      const url = typeof report.url === 'string' && /^https?:/.test(report.url) ? report.url.slice(0, 1000) : '';
      const entry = { t: Date.now(), url, page: _sender.url, label: msg.label, experiment: report.experiment };
      await chrome.storage.local.set({ thresholdLabels: [...thresholdLabels, entry].slice(-1000) });
    });
    thresholdLabelsQueue.then(() => sendResponse({ ok: true }), () => sendResponse({ ok: false }));
    return true;
  }

  if (msg.type === 'shomer:verify') {
    const page = _sender.url || _sender.tab?.url;
    const partition = isGmailDocument(_sender.origin || page) &&
      typeof msg.partition === 'string' && /^[a-f0-9-]{36}$/.test(msg.partition) ? msg.partition : '';
    handleVerify(msg.url, msg.displayPx, page, partition).then(sendResponse, () => sendResponse({ ok: false, reason: 'error' }));
    return true;
  }

  if (msg.type === 'shomer:status') {
    (async () => {
      await ensureOffscreen();
      const status = await chrome.runtime.sendMessage({ target: 'offscreen', type: 'status' });
      return { ...(status || {}), mode: await getMode(), level: await getLevel(), searchSuggestions: await searchSuggestionsStatus() };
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
const captchaScopes = chrome.runtime.getManifest().content_scripts[0].exclude_matches
  .map((pattern) => new URL(pattern.slice(0, -1)));

function isCaptchaDocument(url) {
  let target;
  try { target = new URL(url); } catch { return false; }
  return captchaScopes.some(({ protocol, hostname, pathname }) =>
    target.protocol === protocol && target.hostname === hostname && target.pathname.startsWith(pathname));
}

// שכבת הגנה נוספת: אותו CSS כגיליון ברמת "משתמש".
chrome.webNavigation.onCommitted.addListener(({ tabId, documentId, url }) => {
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
    chrome.scripting.executeScript({ target, files: ['content/placeholder.js', 'content/audio-controls.js', 'content/content.js', 'content/textfilter-lib.js', 'content/text.js'] }).catch(() => {});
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

chrome.runtime.onInstalled.addListener(() => {
  disableSearchSuggestions();
  ensureOffscreen().catch(() => {});
  protectOpenTabs().catch(() => {});
});

chrome.runtime.onStartup.addListener(() => {
  disableSearchSuggestions();
  ensureOffscreen().catch(() => {});
});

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
  const search = sender.frameId === 0 ? searchBlocked(msg.url) : null;
  (search ? Promise.resolve(search) : checkSite(msg.host)).then(async (d) => {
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
let textEnabled = true;
function loadTextSettings(v) {
  try {
    textCompiled = T.compile(v || T.DEFAULTS);
    textEnabled = !v || v.enabled !== false;
  } catch (_) { textCompiled = T.compile(T.DEFAULTS); textEnabled = true; }
}
chrome.storage.local.get('textFilter').then((v) => loadTextSettings(v.textFilter), () => {});
chrome.storage.onChanged.addListener((ch) => { if (ch.textFilter) loadTextSettings(ch.textFilter.newValue); });

function searchBlocked(url) {
  if (!textEnabled || !url) return null;
  const q = T.searchQuery(url);
  if (!q) return null;
  const d = T.decideQuery(q, textCompiled);
  return d.action === 'hide' ? { verdict: 'block', reason: 'search' } : null;
}

function onSearchNav({ tabId, frameId, url }) {
  if (frameId !== 0 || !searchBlocked(url)) return;
  chrome.tabs.update(tabId, { url: blockedPage(url, 'search') }).catch(() => {});
}
chrome.webNavigation.onBeforeNavigate.addListener(onSearchNav);
chrome.webNavigation.onHistoryStateUpdated.addListener(onSearchNav);
chrome.webNavigation.onReferenceFragmentUpdated.addListener(onSearchNav);

// בעדכון גרסה: מסירים עותקים ישנים של מילים מובנות מההגדרות האישיות.
chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  if (reason !== 'update') return;
  try {
    const { textFilter } = await chrome.storage.local.get('textFilter');
    if (textFilter) await chrome.storage.local.set({ textFilter: T.mergeSettings(textFilter, T.DEFAULTS) });
  } catch (_) { /* ignore */ }
});

// ======================================================================= דיווח על פספוס (D42)
// קליק ימני על תמונה ← "הייתה צריכה להיחסם". סקריפט התוכן יודע איזו תמונה (הכתובת המקורית, הציונים),
// מחליף אותה מיד בתמונה חלופית ושולח לכאן את הדיווח. כאן: שמירה מקומית + רשימת חסימה.
let thresholdLabelsQueue = Promise.resolve();
const EXPERIMENT_MENU = 'shomer-threshold-experiment';
const MENU_ID = 'shomer-report-miss';
function createMenu() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: EXPERIMENT_MENU, title: 'ניסוי ספים: סימון תמונה', contexts: ['image'] }, () => {
      if (chrome.runtime.lastError) return;
      for (const [key, title] of [['show', 'צריכה להופיע'], ['block', 'צריכה להיחסם']]) {
        chrome.contextMenus.create({ id: EXPERIMENT_MENU + '-' + key, parentId: EXPERIMENT_MENU, title, contexts: ['image'] }, () => void chrome.runtime.lastError);
      }
    });
    chrome.contextMenus.create({ id: MENU_ID, title: 'שומר עיניים: התמונה הזו הייתה צריכה להיחסם', contexts: ['image'] }, () => void chrome.runtime.lastError);
  });
}
chrome.runtime.onInstalled.addListener(createMenu);
chrome.runtime.onStartup.addListener(createMenu);

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (tab?.id == null) return;
  if (info.menuItemId === EXPERIMENT_MENU + '-show' || info.menuItemId === EXPERIMENT_MENU + '-block') {
    const label = info.menuItemId.slice(EXPERIMENT_MENU.length + 1);
    chrome.tabs.sendMessage(tab.id, { type: 'shomer:labelThresholdImage', label }, { frameId: info.frameId || 0 }).catch(() => {});
    return;
  }
  if (info.menuItemId !== MENU_ID) return;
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

