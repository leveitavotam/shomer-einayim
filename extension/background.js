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

async function handleVerify(url) {
  if ((await getMode()) === 'block-all') return { ok: false, reason: 'block-all' };
  await ensureOffscreen();
  const res = await chrome.runtime.sendMessage({ target: 'offscreen', type: 'verify', url });
  return res && typeof res === 'object' ? res : { ok: false, reason: 'no-response' };
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || msg.target === 'offscreen') return false;

  if (msg.type === 'shomer:verify') {
    handleVerify(msg.url).then(sendResponse, () => sendResponse({ ok: false, reason: 'error' }));
    return true;
  }

  if (msg.type === 'shomer:status') {
    (async () => {
      await ensureOffscreen();
      const status = await chrome.runtime.sendMessage({ target: 'offscreen', type: 'status' });
      return { ...(status || {}), mode: await getMode() };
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
    chrome.scripting.executeScript({ target, files: ['content/content.js'] }).catch(() => {});
  }
}

chrome.runtime.onInstalled.addListener(() => {
  ensureOffscreen().catch(() => {});
  protectOpenTabs().catch(() => {});
});

chrome.runtime.onStartup.addListener(() => {
  ensureOffscreen().catch(() => {});
});
