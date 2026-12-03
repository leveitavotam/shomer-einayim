// שומר עיניים – סינון טקסט בדף (D29).
// סורק טקסט שנוסף לדף (לפני שהוא מוצג, בתוך MutationObserver), ואם הוא עומד בכללים –
// מסתיר את כל הכתבה/הכרטיס ומציג במקומו הודעה, עם כפתור "דווח על חסימה שגויה".
// שימו לב: בניגוד לתמונות, כאן "מציגים עד שנמצא" (אי אפשר להסתיר את כל הטקסט באינטרנט).
// כל ההחלטות (כולל "שוחרר בגלל חריג/סגנון תורני") נרשמות ביומן מקומי לייצוא (D30).
(() => {
  'use strict';
  if (globalThis.__shomerTextLoaded || !globalThis.__shomerText) return;
  globalThis.__shomerTextLoaded = true;
  const T = globalThis.__shomerText;

  const HIDDEN = 'data-shomer-text-hidden';
  const PH = 'data-shomer-text-ph';
  const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA', 'INPUT', 'TEMPLATE', 'SVG', 'CODE', 'PRE']);

  let compiled = T.compile(T.DEFAULTS);
  const host = location.hostname;
  const gmail = location.protocol === 'https:' && host === 'mail.google.com';
  let enabled = !gmail;
  let gmailText = true;
  let settings = T.DEFAULTS;
  let debugMode = true;

  // ---------------------------------------------------------------- יומן מקומי (נכתב באצוות)
  let pendingLog = [];
  let logTimer = null;
  function logDecision(d, container) {
    pendingLog.push({
      t: Date.now(), url: location.href.slice(0, 300), host, group: d.group, action: d.action, why: d.why || '',
      cat: d.cat || '', term: d.term || '', exception: d.exception || '', torah: d.torah || 0,
      snippet: textOf(container, 240).trim()
    });
    if (!logTimer) logTimer = setTimeout(flushLog, 2000);
  }
  function flushLog() {
    logTimer = null;
    const batch = pendingLog; pendingLog = [];
    if (!batch.length) return;
    try {
      chrome.storage.local.get({ textLog: [] }).then((v) => {
        const all = (v.textLog || []).concat(batch).slice(-1500);
        chrome.storage.local.set({ textLog: all });
      }, () => {});
    } catch (_) { /* ignore */ }
  }

  // ---------------------------------------------------------------- איתור "הכתבה" סביב הטקסט
  const CARD = 'li,[class*="card" i],[class*="item" i],[class*="teaser" i],[class*="story" i],[class*="post" i],[class*="article" i]';
  function containerFor(el) {
    const art = el.closest('article,[role="article"],[itemtype*="Article"]');
    if (art) return art;
    // כותרת ראשית של הדף ← כל התוכן הראשי
    if (el.closest('h1')) {
      const main = el.closest('main,[role="main"]') || document.querySelector('main,[role="main"]');
      if (main) return main;
    }
    let best = el.closest('p,li,h1,h2,h3,h4,h5,h6,blockquote,td,dd,figcaption') || el;
    for (let n = best, i = 0; n && n !== document.body && n !== document.documentElement && i < 8; n = n.parentElement, i++) {
      if (textLenOver(n, 4000)) break;
      best = n;
      if (n !== el && n.matches(CARD)) return n;
    }
    return best;
  }

  // האם יש באלמנט יותר מ-limit תווי טקסט? עוצר מוקדם (textContent של אב גדול עולה מאות אלפי תווים בכל קריאה)
  function textLenOver(el, limit) {
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let len = 0, n;
    while ((n = w.nextNode())) { len += n.nodeValue.length; if (len > limit) return true; }
    return false;
  }

  // טקסט של מכולה, עם רווח בין חלקים (textContent מדביק כותרת ופסקה: "המפתהמשנה")
  function textOf(el, max = 6000) {
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let out = '', n;
    while ((n = w.nextNode()) && out.length < max) {
      const p = n.parentElement;
      if (p && SKIP_TAGS.has(p.tagName)) continue;
      out += n.nodeValue + ' ';
    }
    return out.replace(/\s+/g, ' ').slice(0, max);
  }

  // ---------------------------------------------------------------- ההודעה במקום הכתבה
  function placeholder(d, container, r) {
    const ph = document.createElement('div');
    ph.setAttribute(PH, '');
    const h = Math.min(Math.max(r.height || 0, 48), 240);
    const w = r.width > 40 ? `width:${Math.round(r.width)}px;max-width:100%;` : '';
    ph.style.cssText = `display:block;box-sizing:border-box;${w}min-height:${Math.round(h)}px;margin:4px 0;`;
    const root = ph.attachShadow({ mode: 'open' });
    root.innerHTML = `
      <style>
        .box{box-sizing:border-box;height:100%;min-height:inherit;display:flex;flex-direction:column;align-items:center;justify-content:center;
          gap:4px;padding:10px;background:#f4f5f7;border:1px solid #e3e6ea;border-radius:6px;color:#6b7280;
          font:13px/1.4 system-ui,"Segoe UI",Arial,sans-serif;direction:rtl;text-align:center}
        b{color:#4b5563} .cat{color:#b42318;font-size:12px}
        button{font:inherit;font-size:12px;color:#6b7280;background:none;border:1px solid #d0d5dd;border-radius:4px;padding:2px 8px;cursor:pointer}
        button[disabled]{cursor:default;opacity:.7}
      </style>
      <div class="box">
        <div>🚫 <b>התוכן הוסתר</b> · שומר עיניים</div>
        ${debugMode && d.cat ? `<div class="cat">נושא: ${d.cat}</div>` : ''}
        <button type="button">דווח על חסימה שגויה</button>
      </div>`;
    const btn = root.querySelector('button');
    btn.addEventListener('click', (e) => {
      e.preventDefault(); e.stopPropagation();
      report(d, container);
      btn.textContent = 'דווח ✓ (ממתין לבדיקה בהגדרות)';
      btn.disabled = true;
    });
    // לחיצה על ההודעה לא תפעיל קישור של הכרטיס (בשלב ה-bubble, אחרי שהכפתור כבר קיבל את הלחיצה)
    ph.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); });
    return ph;
  }

  function report(d, container) {
    const item = {
      t: Date.now(), url: location.href.slice(0, 300), host, group: d.group, cat: d.cat || '', term: d.term || '',
      torah: d.torah || 0, snippet: textOf(container, 400).trim(), status: 'pending'
    };
    try {
      chrome.storage.local.get({ textReports: [] }).then((v) => {
        chrome.storage.local.set({ textReports: (v.textReports || []).concat([item]).slice(-500) });
      }, () => {});
    } catch (_) { /* ignore */ }
  }

  // הגנה מלולאה: אתרים (React וכו') שבונים מחדש רכיב שהוספנו לידו הודעה, שוב ושוב.
  // אחרי 3 פעמים לאותו טקסט, או אחרי 300 הודעות בדף – מסתירים בלי להוסיף הודעה (רק התכונה; עדיין מוסתר).
  const hideCounts = new Map();
  let placeholders = 0;
  // קודם אוספים, ואז מודדים את כולם יחד ורק אחר כך משנים את הדף: מדידה אחרי כל שינוי מכריחה את הדפדפן
  // לחשב מחדש את כל הפריסה (בדף גדול: מאות פעמים ← קיפאון)
  let toHide = [];
  let toHideSet = new Set();
  function hide(container, d, text) {
    if (container.hasAttribute(HIDDEN) || toHideSet.has(container)) return;
    toHideSet.add(container);
    toHide.push({ container, d, text });
  }
  function flushHides() {
    const list = toHide; toHide = []; toHideSet = new Set();
    const rects = list.map((x) => x.container.getBoundingClientRect());   // קריאות בלבד ← חישוב פריסה אחד
    list.forEach(({ container, d, text }, i) => {
      if (container.hasAttribute(HIDDEN)) return;
      const key = (text || '').slice(0, 200);
      const n = (hideCounts.get(key) || 0) + 1;
      if (hideCounts.size < 5000) hideCounts.set(key, n);
      if (n <= 3 && placeholders < 300 && container.parentNode) {
        container.parentNode.insertBefore(placeholder(d, container, rects[i]), container);
        placeholders++;
      }
      container.setAttribute(HIDDEN, '');
    });
  }

  // ---------------------------------------------------------------- סריקה
  function inOurUi(n) {
    const el = n.nodeType === 1 ? n : n.parentElement;
    return !el || !!el.closest(`[${PH}],[${HIDDEN}]`);
  }

  // מכולה שכבר נבדקה עם אותו טקסט – לא בודקים שוב (בכתבה יש עשרות צמתי טקסט עם אותה מכולה)
  let decided = new WeakMap();   // מתאפס כשההגדרות משתנות

  function checkTextNode(tn) {
    const p = tn.parentElement;
    if (!p || SKIP_TAGS.has(p.tagName) || inOurUi(tn)) return;
    const txt = tn.nodeValue;
    if (!txt || txt.length < 3 || !compiled.any.test(txt)) return;   // מסלול מהיר
    const container = containerFor(p);
    const text = textOf(container);
    if (decided.get(container) === text) return;
    decided.set(container, text);
    const d = T.decide(text, host, compiled);
    if (d.action === 'none') return;
    logDecision(d, container);
    if (d.action === 'hide') hide(container, d, text);
  }

  // תור עם תקציב זמן: לא חוסמים את הדף. עד ~20 מ"ש ברצף, והשאר בהמשך (בלי לקפוא בדפים גדולים)
  let queue = [];
  let qTimer = null;
  const BUDGET_MS = 20;
  function enqueue(node) { queue.push(node); }
  function drain() {
    qTimer = null;
    const t0 = performance.now();
    while (queue.length) {
      const root = queue.shift();
      if (!enabled || !root || !root.isConnected) continue;
      if (root.nodeType === 3) checkTextNode(root);
      else if (root.nodeType === 1 || root.nodeType === 9 || root.nodeType === 11) {
        const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        let n;
        while ((n = w.nextNode())) {
          checkTextNode(n);
          if (performance.now() - t0 > BUDGET_MS) {
            // ממשיכים מהצומת הבא בפעם הבאה: מכניסים את שאר הצמתים של העץ הזה לראש התור
            const rest = [];
            while ((n = w.nextNode())) rest.push(n);
            queue = rest.concat(queue);
            break;
          }
        }
      }
      if (performance.now() - t0 > BUDGET_MS) break;
    }
    if (toHide.length) flushHides();
    if (queue.length && !qTimer) qTimer = setTimeout(drain, 0);
  }
  function scan(root) {
    if (!enabled || !root) return;
    enqueue(root);
    drain();
  }

  const observer = new MutationObserver((muts) => {
    if (!enabled) return;
    for (const m of muts) {
      if (m.type === 'characterData') enqueue(m.target);
      else for (const n of m.addedNodes) enqueue(n);
    }
    drain();
  });

  function start() {
    if (T.siteGroup(host, compiled.sites) === 'torah') {
      // אתר לימוד: לא מסננים בכלל (אבל כן רושמים ביומן שהאתר פטור – פעם אחת)
      return;
    }
    observer.observe(document, { subtree: true, childList: true, characterData: true });
    scan(document.documentElement);
    document.addEventListener('DOMContentLoaded', () => scan(document.body), { once: true });
  }

  function applySettings() {
    compiled = T.compile(settings);
    const wasEnabled = enabled;
    enabled = settings.enabled !== false && (!gmail || gmailText);
    decided = new WeakMap();
    if (gmail && wasEnabled && !enabled) {
      for (const el of document.querySelectorAll(`[${HIDDEN}]`)) el.removeAttribute(HIDDEN);
      for (const el of document.querySelectorAll(`[${PH}]`)) el.remove();
      hideCounts.clear();
      placeholders = 0;
      pendingLog = [];
    }
    if (enabled) scan(document.documentElement);
  }

  try {
    chrome.storage.local.get({ textFilter: null, debug: true, gmailFilters: {} }).then((v) => {
      debugMode = v.debug !== false;
      settings = v.textFilter || T.DEFAULTS;
      gmailText = v.gmailFilters.text !== false;
      applySettings();
    }, () => {});
    chrome.storage.onChanged.addListener((ch, area) => {
      if (area !== 'local') return;
      if (ch.debug) debugMode = ch.debug.newValue !== false;
      if (ch.textFilter) settings = ch.textFilter.newValue || T.DEFAULTS;
      if (gmail && ch.gmailFilters) gmailText = ch.gmailFilters.newValue?.text !== false;
      if (ch.textFilter || (gmail && ch.gmailFilters)) applySettings();
    });
  } catch (_) { /* ignore */ }

  start();
})();
