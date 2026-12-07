// שומר עיניים פלוס – בדיקת האתר בניווט ראשי (D31).
// מסתיר את הדף עד שהרקע מחליט. אם האתר חסום, הרקע מעביר את הלשונית לדף החסימה.
// אם אין תשובה תוך זמן קצר, מציגים (החלטת בעל הפרויקט: שירות שלא עונה ← האתר נפתח;
// סינון התמונות והטקסט ממשיך כרגיל בכל מקרה).
(() => {
  'use strict';
  if (window.top !== window || globalThis.__shomerSiteLoaded) return;
  globalThis.__shomerSiteLoaded = true;
  if (!/^https?:$/.test(location.protocol)) return;

  const ATTR = 'data-shomer-site-pending';
  const root = document.documentElement;
  if (root) root.setAttribute(ATTR, '');
  const reveal = () => { const r = document.documentElement; if (r) r.removeAttribute(ATTR); };
  const safety = setTimeout(reveal, 4000);

  try {
    chrome.runtime.sendMessage({ type: 'shomer:siteCheck', host: location.hostname, url: location.href }).then((res) => {
      if (res && res.verdict === 'block') return;        // הרקע מעביר לדף החסימה; הדף נשאר מוסתר
      clearTimeout(safety);
      reveal();
    }, () => { clearTimeout(safety); reveal(); });
  } catch (_) {
    clearTimeout(safety);
    reveal();
  }
})();
