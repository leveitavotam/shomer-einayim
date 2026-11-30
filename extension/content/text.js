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
  let enabled = true;
  let debugMode = true;
  const host = location.hostname;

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
      if ((n.textContent || '').length > 4000) break;
      best = n;
      if (n !== el && n.matches(CARD)) return n;
    }
    return best;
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
  function placeholder(d, container) {
    const ph = document.createElement('div');
    ph.setAttribute(PH, '');
    const r = container.getBoundingClientRect();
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

  function hide(container, d) {
    if (container.hasAttribute(HIDDEN)) return;
    const ph = placeholder(d, container);
    container.parentNode && container.parentNode.insertBefore(ph, container);
    container.setAttribute(HIDDEN, '');
  }

  // ---------------------------------------------------------------- סריקה
  function inOurUi(n) {
    const el = n.nodeType === 1 ? n : n.parentElement;
    return !el || !!el.closest(`[${PH}],[${HIDDEN}]`);
  }

  function checkTextNode(tn) {
    const p = tn.parentElement;
    if (!p || SKIP_TAGS.has(p.tagName) || inOurUi(tn)) return;
    const txt = tn.nodeValue;
    if (!txt || txt.length < 3 || !compiled.any.test(txt)) return;   // מסלול מהיר
    const container = containerFor(p);
    const d = T.decide(textOf(container), host, compiled);
    if (d.action === 'none') return;
    logDecision(d, container);
    if (d.action === 'hide') hide(container, d);
  }

  function scan(root) {
    if (!enabled || !root) return;
    if (root.nodeType === 3) { checkTextNode(root); return; }
    if (root.nodeType !== 1 && root.nodeType !== 9 && root.nodeType !== 11) return;
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = w.nextNode())) checkTextNode(n);
  }

  const observer = new MutationObserver((muts) => {
    if (!enabled) return;
    for (const m of muts) {
      if (m.type === 'characterData') checkTextNode(m.target);
      else for (const n of m.addedNodes) scan(n);
    }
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

  // הגדרות: מתחילים מיד עם ברירת המחדל, ומעדכנים כשההגדרות השמורות נטענות
  try {
    chrome.storage.local.get({ textFilter: null, debug: true }).then((v) => {
      debugMode = v.debug !== false;
      if (v.textFilter) {
        enabled = v.textFilter.enabled !== false;
        compiled = T.compile(v.textFilter);
        if (enabled) scan(document.documentElement);
      }
    }, () => {});
    chrome.storage.onChanged.addListener((ch) => {
      if (ch.debug) debugMode = ch.debug.newValue !== false;
      if (ch.textFilter && ch.textFilter.newValue) {
        enabled = ch.textFilter.newValue.enabled !== false;
        compiled = T.compile(ch.textFilter.newValue);
      }
    });
  } catch (_) { /* ignore */ }

  start();
})();
