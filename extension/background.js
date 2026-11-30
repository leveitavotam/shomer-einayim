// שומר עיניים – service worker.
// תפקידים:
//  1. לנתב בקשות בדיקה מסקריפטי התוכן אל המסמך הנסתר (offscreen) שבו רצים המודלים.
//  2. להזריק את כללי ההסתרה גם כ"גיליון משתמש" (USER origin), שגובר אפילו על !important של האתר.
//  3. בהתקנה – להחיל את הסינון גם על לשוניות שכבר פתוחות.

const OFFSCREEN_PATH = 'offscreen.html';
let creating = null;

async function ensureOffscreen() {
  if (await chrome.offscreen.hasDocument()) return;
  if (!creating) {
    creating = chrome.offscreen.createDocument({
      url: OFFSCREEN_PATH,
      reasons: ['WORKERS', 'BLOBS'],
      justification: 'בדיקת תמונות במחשב המשתמש באמצעות מודל מקומי'
    }).finally(() => { creating = null; });
  }
  await creating;
}

async function getMode() {
  const { mode } = await chrome.storage.local.get({ mode: 'filter' });
  return mode === 'block-all' ? 'block-all' : 'filter';
}

async function handleVerify(url, displayPx, page) {
  // גם במצב "חסימה מלאה" פונים למנוע – רק כדי לקבל את מידות התמונה לתמונה החלופית.
  const mode = await getMode();
  await ensureOffscreen();
  const res = await chrome.runtime.sendMessage({ target: 'offscreen', type: 'verify', url, mode, displayPx, page });
  if (res && mode === 'block-all') { res.ok = false; delete res.dataUrl; }   // חגורת ביטחון
  return res && typeof res === 'object' ? res : { ok: false, reason: 'no-response' };
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || msg.target === 'offscreen') return false;

  if (msg.type === 'shomer:verify') {
    handleVerify(msg.url, msg.displayPx, _sender && (_sender.url || (_sender.tab && _sender.tab.url))).then(sendResponse, () => sendResponse({ ok: false, reason: 'error' }));
    return true;
  }

  if (msg.type === 'shomer:status') {
    (async () => {
      await ensureOffscreen();
      const status = await chrome.runtime.sendMessage({ target: 'offscreen', type: 'status' });
      return { ...(status || {}), mode: await getMode(), searchSuggestions: await searchSuggestionsStatus() };
    })().then(sendResponse, (e) => sendResponse({ error: String(e) }));
    return true;
  }

  if (msg.type === 'shomer:setMode') {
    const mode = msg.mode === 'block-all' ? 'block-all' : 'filter';
    chrome.storage.local.set({ mode }).then(() => sendResponse({ mode }));
    return true;
  }

  return false;
});

// שכבת הגנה נוספת: אותו CSS כגיליון ברמת "משתמש".
chrome.webNavigation.onCommitted.addListener(({ tabId, frameId }) => {
  chrome.scripting.insertCSS({
    target: { tabId, frameIds: [frameId] },
    files: ['content/hide.css'],
    origin: 'USER'
  }).catch(() => { /* דפים שאסור להזריק אליהם (chrome:// וכו') */ });
});

async function protectOpenTabs() {
  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    if (!tab.id || !tab.url || !/^(https?|file):/.test(tab.url)) continue;
    const target = { tabId: tab.id, allFrames: true };
    chrome.scripting.insertCSS({ target, files: ['content/hide.css'], origin: 'USER' }).catch(() => {});
    chrome.scripting.executeScript({ target, files: ['content/placeholder.js', 'content/content.js', 'content/textfilter-lib.js', 'content/text.js'] }).catch(() => {});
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
