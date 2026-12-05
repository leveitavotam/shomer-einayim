// שומר עיניים – סקריפט התוכן (isolated world).
//
// עיקרון היסוד: "חסום אלא אם אושר" (fail-closed).
//  * hide.css מסתיר כל תמונה / svg / וידאו / canvas מהרגע הראשון.
//  * כללי הרשת (rules/block-images.json) מונעים מהדף לטעון תמונות בעצמו.
//  * הסקריפט הזה מוצא כל תמונה, שולח את הכתובת שלה לבדיקה (background -> offscreen),
//    ואם אושרה – "נועץ" (pin) בתמונה את הבייטים שנבדקו בפועל (data: URL),
//    כך שמה שמוצג הוא בדיוק מה שנבדק, ורק אז מסמן אותה כמאושרת.
//  * כל שינוי בתמונה מאושרת (src / srcset / תוכן svg) מבטל את האישור ושולח לבדיקה מחדש.
(() => {
  'use strict';
  if (globalThis.__shomerEinayimLoaded) return;
  globalThis.__shomerEinayimLoaded = true;

  const OK_ATTR = 'data-shomer-ok';
  const SMALL_SVG_PX = 24;          // svg קטן מזה (בשני הממדים) = אייקון, מאושר בלי בדיקה
  const MAX_REPROCESS = 8;          // הגנה מלולאה אינסופית מול אתרים שמשנים src שוב ושוב

  // חייב להיות זהה לכללים ב-hide.css (יש בדיקה אוטומטית שמוודאת זאת).
  const SHADOW_CSS = `
img:not([data-shomer-ok]),
input[type="image" i]:not([data-shomer-ok]),
svg:not([data-shomer-ok]):not(svg svg) {
  opacity: 0 !important;
  visibility: hidden !important;
}
video,
canvas,
embed,
object {
  opacity: 0 !important;
  visibility: hidden !important;
}
*,
*::before,
*::after {
  background-image: none !important;
  border-image-source: none !important;
  list-style-image: none !important;
}
html[data-shomer-mark] img[data-shomer-ok]:not([data-shomer-ph]),
html[data-shomer-mark] input[data-shomer-ok]:not([data-shomer-ph]) {
  outline: 3px solid #22a06b !important;
  outline-offset: -3px !important;
}
html[data-shomer-mark] img[data-shomer-ok][data-shomer-relaxed]:not([data-shomer-ph]),
html[data-shomer-mark] input[data-shomer-ok][data-shomer-relaxed]:not([data-shomer-ph]) {
  outline: 3px solid #f79009 !important;
  outline-offset: -3px !important;
}
[data-shomer-text-hidden] {
  display: none !important;
}
html[data-shomer-site-pending] {
  opacity: 0 !important;
}
`;

  const gmail = location.protocol === 'https:' && location.hostname === 'mail.google.com';
  let paused = false;
  let held = false;              // D61: השהיה שהאישור שלה פג – מסתירים הכול עד תשובה טרייה
  let imagesEnabled = true;
  let gmailReady = !gmail;
  let partition = '';
  const originals = new WeakMap();
  const textRules = SHADOW_CSS.indexOf('[data-shomer-text-hidden]');
  const shadowCss = new CSSStyleSheet();
  shadowCss.replaceSync(SHADOW_CSS);
  const gmailImagesCss = gmail ? new CSSStyleSheet() : null;
  const gmailTextCss = gmail ? new CSSStyleSheet() : null;
  if (gmail) {
    gmailTextCss.replaceSync(SHADOW_CSS.slice(textRules));
    gmailImagesCss.replaceSync(SHADOW_CSS.slice(0, textRules));
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, gmailTextCss, gmailImagesCss];
    globalThis.__shomerReadGmailBackgrounds = (elements) => {
      const rule = [...gmailImagesCss.cssRules].find((entry) => entry.style?.getPropertyValue('background-image'));
      if (!rule) return [];
      const style = rule.style;
      const value = style.getPropertyValue('background-image');
      const priority = style.getPropertyPriority('background-image');
      style.removeProperty('background-image');
      try {
        return elements.map((element) => getComputedStyle(element).backgroundImage);
      } finally {
        style.setProperty('background-image', value, priority);
      }
    };
  }

  /** @type {WeakMap<Element, {pinned: string|null, kind: string}>} */
  const approved = new WeakMap();
  const requestTokens = new WeakMap();
  const reprocessCount = new WeakMap();
  const knownRoots = new WeakSet();

  // מטמון מוגבל למסגרת הנוכחית. אישור כולל את הבייטים שנבדקו בפועל.
  const IMAGE_CACHE_MAX_BYTES = 16 * 1024 * 1024;
  const IMAGE_CACHE_MAX_ENTRIES = 256;
  const imageCache = new Map();
  let imageCacheBytes = 0;
  let imagePolicyRevision = 0;
  let pendingReport = null;
  const CACHEABLE_BLOCKS = new Set(['artwork', 'person', 'face', 'animated', 'unknown-format']);

  function invalidateImageCache() {
    imagePolicyRevision++;
    imageCache.clear();
    imageCacheBytes = 0;
  }

  function isArtwork(img) {
    if (location.protocol !== 'https:' || !['gordonart.co.il', 'www.gordonart.co.il'].includes(location.hostname)) return false;
    const gallery = img.closest('.woocommerce-product-gallery, .product-gallery');
    if (gallery) return true;
    return location.pathname.startsWith('/product-category/') &&
      !!img.closest('.products .product');
  }

  function cacheKey(url, displayPx, artwork) {
    // אותו מקור ואותו גודל תצוגה. מקורות מקומיים ודינמיים נבדקים במסלול הרגיל.
    return /^https?:\/\//.test(url) ? `${displayPx}|${artwork ? 1 : 0}|${url}` : null;
  }

  function cachedImage(key) {
    if (!key || pendingReport) return null;
    const entry = imageCache.get(key);
    if (!entry) return null;
    imageCache.delete(key);
    imageCache.set(key, entry);
    return entry.res;
  }

  function rememberImage(key, res) {
    if (!key || pendingReport || !res) return;
    if (res.ok !== true && !CACHEABLE_BLOCKS.has(res.reason)) return;
    const size = 2 * (key.length + (res.dataUrl?.length || 0));
    if (size > IMAGE_CACHE_MAX_BYTES) return;
    imageCacheBytes -= imageCache.get(key)?.size || 0;
    imageCache.delete(key);
    imageCache.set(key, { res, size });
    imageCacheBytes += size;
    while (imageCacheBytes > IMAGE_CACHE_MAX_BYTES || imageCache.size > IMAGE_CACHE_MAX_ENTRIES) {
      const [oldKey, entry] = imageCache.entries().next().value;
      imageCache.delete(oldKey);
      imageCacheBytes -= entry.size;
    }
  }

  // ---------------------------------------------------------------- אישור / ביטול

  function approve(el, pinned, kind) {
    approved.set(el, { pinned, kind });
    if (!el.hasAttribute(OK_ATTR)) el.setAttribute(OK_ATTR, '');
  }

  function revoke(el) {
    clearImageInfo(el);
    approved.delete(el);
    if (el.hasAttribute(OK_ATTR)) el.removeAttribute(OK_ATTR);
    if (el.hasAttribute('data-shomer-relaxed')) el.removeAttribute('data-shomer-relaxed');
  }

  function bump(el) {
    const n = (reprocessCount.get(el) || 0) + 1;
    reprocessCount.set(el, n);
    return n <= MAX_REPROCESS;
  }

  // ---------------------------------------------------------------- תקשורת עם הרקע

  async function blobUrlToDataUrl(url) {
    // כתובות blob: שייכות לדף; רק סקריפט התוכן יכול לקרוא אותן.
    const resp = await fetch(url);
    const blob = await resp.blob();
    return await new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(fr.result);
      fr.onerror = () => reject(fr.error);
      fr.readAsDataURL(blob);
    });
  }

  async function verify(url, displayPx = 0, artwork = false) {
    const revision = imagePolicyRevision;
    try {
      if (url.startsWith('blob:')) url = await blobUrlToDataUrl(url);
      if (!imagesEnabled || revision !== imagePolicyRevision) return null;
      const res = await chrome.runtime.sendMessage({ type: 'shomer:verify', url, displayPx, partition, artwork });
      return res && typeof res === 'object' ? res : null;
    } catch (_) {
      return null; // כל תקלה = לא מאושר
    }
  }

  // ---------------------------------------------------------------- תמונות <img>

  function parseSrcset(srcset) {
    // מחזיר את המועמד הגדול ביותר מתוך srcset
    // לפי תקן HTML: כתובת = רצף ללא רווחים (יכולה להכיל פסיקים), ואחריה תיאור עד פסיק.
    let best = null;
    let bestScore = -1;
    let i = 0;
    const s = srcset;
    while (i < s.length) {
      while (i < s.length && /[\s,]/.test(s[i])) i++;
      if (i >= s.length) break;
      let j = i;
      while (j < s.length && !/\s/.test(s[j])) j++;
      let url = s.slice(i, j);
      let desc = '';
      if (url.endsWith(',')) {
        url = url.replace(/,+$/, '');
        i = j;
      } else {
        let k = j;
        while (k < s.length && s[k] !== ',') k++;
        desc = s.slice(j, k).trim();
        i = k + 1;
      }
      if (!url) continue;
      const num = parseFloat(desc) || 1;
      const score = /w$/i.test(desc) ? num : num * 1000;
      if (score > bestScore) { bestScore = score; best = url; }
    }
    return best;
  }

  function abs(u) {
    try { return new URL(u, document.baseURI).href; } catch (_) { return null; }
  }

  // סדר עדיפות: המאפיינים עצמם (שמשתנים מיד), ורק בסוף currentSrc.
  // currentSrc מתעדכן באיחור: אחרי שהאתר מחליף src הוא עדיין מצביע על התמונה הקודמת.
  function imageUrlOf(img) {
    const parent = img.parentElement;
    if (parent && parent.tagName === 'PICTURE') {
      for (const s of parent.querySelectorAll(':scope > source[srcset]')) {
        const c = parseSrcset(s.getAttribute('srcset'));
        if (c) return abs(c);
      }
    }
    const ss = img.getAttribute('srcset');
    if (ss) {
      const c = parseSrcset(ss);
      if (c) return abs(c);
    }
    const src = img.getAttribute('src');
    if (src) return abs(src);
    if (img.currentSrc && !img.currentSrc.startsWith('data:,')) return img.currentSrc;
    return null;
  }

  function isStillPinned(img) {
    const st = approved.get(img);
    if (!st || !st.pinned) return false;
    if (img.getAttribute('src') !== st.pinned) return false;
    if (img.hasAttribute('srcset')) return false;
    const parent = img.parentElement;
    if (parent && parent.tagName === 'PICTURE' &&
        parent.querySelector(':scope > source[srcset]')) return false;
    return true;
  }

  // תמונות נבדקות רק כשהן קרובות לחלון התצוגה – כך התמונות שרואים נבדקות ראשונות,
  // ולא מחכות בתור מאחורי עשרות תמונות בתחתית הדף. עד אז הן פשוט נשארות מוסתרות.
  const nearViewport = new WeakSet();
  const viewportObserver = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      viewportObserver.unobserve(e.target);
      nearViewport.add(e.target);
      checkImg(e.target);
    }
  }, { rootMargin: '800px 800px' });

  // מצב אבחון: סיבת החסימה כתובה על התמונה החלופית עצמה (ברירת מחדל: פעיל בשלב הבדיקות)
  let debugMode = true;
  // מסגרת ירוקה סביב תמונות שאושרו (ברירת מחדל: פעיל בשלב הבדיקות)
  function setMark(on) {
    const root = document.documentElement;
    if (!root) return;
    if (on) root.setAttribute('data-shomer-mark', '');
    else root.removeAttribute('data-shomer-mark');
  }
  try {
    chrome.storage.local.get({ debug: true, markApproved: true, showImageInfo: false }).then((v) => {
      debugMode = v.debug !== false;
      setMark(v.markApproved !== false);
      setImageInfo(v.showImageInfo === true);
    }, () => {});
    chrome.storage.onChanged.addListener((ch, area) => {
      if (area !== 'local') return;
      if (ch.imageLevel || ch.mode || ch.imageBlock) invalidateImageCache();
      if (ch.debug) debugMode = ch.debug.newValue !== false;
      if (ch.markApproved) setMark(ch.markApproved.newValue !== false);
      if (ch.showImageInfo) setImageInfo(ch.showImageInfo.newValue === true);
    });
  } catch (_) { /* ignore */ }

  globalThis.__shomerNetworkPolicy?.(({ paused: nextPaused, held: nextHeld, images }) => {
    paused = nextPaused;
    held = nextPaused && nextHeld === true;
    syncDocumentStyle();
    gmailTextCss?.replaceSync(revealed() ? '' : SHADOW_CSS.slice(textRules));
    const firstUpdate = !gmailReady;
    gmailReady = true;
    setImagesEnabled(images);
    syncHeldCss();
    if (firstUpdate && images) scan(document);
  });

  const pendingUrl = new WeakMap();
  const checking = new WeakSet();             // בקשת בדיקה בדרך – לא לשלוח שוב

  function attrSize(img) {
    const w = parseInt(img.getAttribute('width'), 10);
    const h = parseInt(img.getAttribute('height'), 10);
    return w > 0 && h > 0 ? [w, h] : [0, 0];
  }

  function isGmailToolbarSpacer(img) {
    if (!gmail || !img.matches('.G-atb img.T-I-J3:not(.a3s *)') || img.hasAttribute('srcset') ||
        img.closest('picture')) return false;
    const url = imageUrlOf(img);
    if (!url) return false;
    const parsed = new URL(url);
    return parsed.origin === location.origin && !parsed.search && !parsed.hash &&
      /^\/mail\/u\/\d+\/images\/cleardot[.]gif$/.test(parsed.pathname);
  }

  // כל תמונה שיש לה מקור מקבלת מיד תמונה חלופית "ממתינה לבדיקה",
  // כך שרואים את ההבדל בין "אין כאן תמונה", "ממתינה" ו"נבדקה".
  function processImg(img) {
    if (!gmailReady || !imagesEnabled) return;
    if (isGmailToolbarSpacer(img)) {
      requestTokens.delete(img);
      checking.delete(img);
      revoke(img);
      approve(img, img.getAttribute('src'), 'gmail-spacer');
      return;
    }
    const st = approved.get(img);
    if (!(st && st.kind === 'pending' && isStillPinned(img))) {
      if (isStillPinned(img)) {
        if (imageInfoEnabled) updateImageInfo(img);
        return;
      }
      const url = imageUrlOf(img);
      requestTokens.delete(img);              // תוצאה של בדיקה ישנה (למקור קודם) תתעלם
      checking.delete(img);
      if (!url || (reprocessCount.get(img) || 0) >= MAX_REPROCESS) { revoke(img); return; }
      img.removeAttribute(OK_ATTR);
      img.removeAttribute('data-shomer-relaxed');
      const displayPx = imageDisplayPx(img);
      const hit = cachedImage(cacheKey(url, displayPx, isArtwork(img)));
      if (hit) {
        bump(img);
        applyImageResult(img, url, displayPx, hit);
        return;
      }
      pendingUrl.set(img, url);
      const [w, h] = attrSize(img);
      pin(img, globalThis.__shomerPlaceholder(w, h, { kind: 'pending' }), 'pending');
    }
    if (checking.has(img) && approved.get(img)?.kind === 'pending') return;
    if (nearViewport.has(img)) checkImg(img);
    else viewportObserver.observe(img);
  }

  const REASON_TEXT = {
    artwork: 'זוהתה דמות בציור',
    'artwork-check-error': 'בדיקת ציור לא זמינה',
    person: 'זוהתה דמות אדם',
    face: 'זוהו פנים',
    animated: 'תמונה מונפשת',
    fetch: 'לא ניתן היה להוריד את התמונה לבדיקה',
    'fetch:timeout': 'ההורדה לבדיקה ארכה יותר מדי',
    decode: 'לא ניתן היה לפענח את התמונה',
    'unknown-format': 'סוג קובץ לא מוכר',
    'model-not-ready': 'מנוע הבדיקה לא פעיל',
    'detect-error': 'שגיאה בבדיקה',
    'block-all': 'מצב חסימה מלאה',
    reported: 'דווחה כתמונה שצריך לחסום'
  };

  const LEVEL_TEXT = { strict: 'מחמירה', normal: 'רגילה', lenient: 'מקלה' };
  const pct = (v) => Math.round(v * 100) + '%';
  // D55: למה תמונה אושרה – מוצג מתחת לתמונה כשהמשתמש הפעיל את החיווי.
  function approvedText(res) {
    if (res.reason === 'tiny') return 'אושרה: תמונה זעירה (עד 24 פיקסלים), בלי בדיקה';
    if (typeof res.pmax !== 'number' || !res.thr) return 'אושרה: לא זוהתה דמות';
    let t = `אושרה · דמות אדם ${pct(res.pmax)} (סף ${pct(res.thr.personScore)}) · פנים ${pct(res.fmax)} (סף ${pct(res.thr.faceScore)})`;
    if (typeof res.artworkScore === 'number') t += ` · דמות בציור ${pct(res.artworkScore)} (סף 40%)`;
    if (res.tilesN > 1) t += ` · ${res.tilesN} חלקים`;
    t += ` · דרגה ${LEVEL_TEXT[res.level] || res.level}`;
    if (res.relaxed) t += ' · ⚠ בדרגה המחמירה הייתה נחסמת';
    return t;
  }
  // פרטי האישור של כל תמונה מוצגת – לדיווח על פספוס (D42)
  const imgMeta = new WeakMap();

  let imageInfoEnabled = false;
  const imageInfo = new WeakMap();

  function clearImageInfo(img) {
    imageInfo.get(img)?.remove();
    imageInfo.delete(img);
  }

  function imageInfoAnchor(img) {
    let anchor = img.parentElement?.tagName === 'PICTURE' ? img.parentElement : img;
    const bottom = img.getBoundingClientRect().bottom;
    for (let parent = anchor.parentElement, depth = 0; parent && depth < 5 &&
        parent !== document.body && parent !== document.documentElement; parent = parent.parentElement, depth++) {
      if (!/^(hidden|clip)$/.test(getComputedStyle(parent).overflowY)) continue;
      if (parent.getBoundingClientRect().bottom >= bottom + 32) continue;
      // לצאת רק מעטיפות של תמונה אחת, לא ממסגרת של גלריה או מעמוד שלם.
      if (parent.querySelectorAll('img, input[type="image" i]').length !== 1) break;
      anchor = parent;
    }
    return anchor;
  }

  function updateImageInfo(img) {
    const meta = imgMeta.get(img);
    if (!imageInfoEnabled || !meta || approved.get(img)?.kind !== 'img' || !isStillPinned(img)) {
      clearImageInfo(img);
      return;
    }
    const anchor = imageInfoAnchor(img);
    let label = imageInfo.get(img);
    if (!label) {
      label = document.createElement('span');
      label.setAttribute('data-shomer-image-info', '');
      label.dir = 'rtl';
      label.style.cssText = 'display:block;font:12px/1.4 system-ui,sans-serif;color:#fff;background:#263238;padding:2px 5px;overflow-wrap:anywhere';
      label.textContent = approvedText(meta.res);
      imageInfo.set(img, label);
    }
    if (anchor.nextSibling !== label) anchor.after(label);
  }

  function setImageInfo(enabled) {
    if (imageInfoEnabled === enabled) return;
    imageInfoEnabled = enabled;
    function visit(root) {
      for (const img of root.querySelectorAll('img, input[type="image" i]')) updateImageInfo(img);
      for (const el of root.querySelectorAll('*')) if (el.shadowRoot) visit(el.shadowRoot);
    }
    visit(document);
  }

  function reasonText(res) {
    if (!res) return 'אין תשובה ממנוע הבדיקה';
    const key = String(res.reason || '').split(':')[0];
    let t = REASON_TEXT[res.reason] || REASON_TEXT[key] || ('חסום (' + key + ')');
    if (typeof res.score === 'number') t += ` (ודאות ${Math.round(res.score * 100)}%)`;
    return t;
  }

  const MAX_RETRIES = 2;
  const retries = new WeakMap();
  const retryTimers = new Set();
  function isTransient(res) {
    if (!res) return true;                                   // אין תשובה (למשל התוסף נטען מחדש)
    const r = String(res.reason || '');
    return r === 'fetch:timeout' || r === 'model-not-ready' || r === 'detect-error' ||
      r === 'error' || r === 'no-response' || r.startsWith('fetch:Failed to fetch');
  }

  function imageDisplayPx(img) {
    const rect = img.getBoundingClientRect();
    return Math.round(Math.max(rect.width, rect.height) * (globalThis.devicePixelRatio || 1));
  }

  async function checkImg(img) {
    if (!gmailReady || !imagesEnabled) return;
    let url;
    const st = approved.get(img);
    if (isStillPinned(img)) {
      if (st.kind !== 'pending') return;      // כבר נבדקה
      url = pendingUrl.get(img);
    } else {
      revoke(img);
      url = imageUrlOf(img);
    }
    if (!url) return;                 // אין עדיין מקור – נחכה לשינוי
    if (!bump(img)) return;           // יותר מדי שינויים – נשאר מוסתר
    const token = {};
    requestTokens.set(img, token);
    const displayPx = imageDisplayPx(img);
    const artwork = isArtwork(img);
    const key = cacheKey(url, displayPx, artwork);
    const hit = cachedImage(key);
    if (hit) {
      applyImageResult(img, url, displayPx, hit);
      return;
    }
    const revision = imagePolicyRevision;
    checking.add(img);
    let res;
    try {
      if (pendingReport) await pendingReport;
      if (requestTokens.get(img) === token && revision === imagePolicyRevision) {
        res = await verify(url, displayPx, artwork);
      }
    } finally {
      if (requestTokens.get(img) === token) checking.delete(img);
    }
    if (!imagesEnabled || requestTokens.get(img) !== token || res?.reason === 'netfree-paused') return;   // בינתיים התמונה השתנתה
    if (revision !== imagePolicyRevision) {
      reprocessCount.set(img, Math.max(0, (reprocessCount.get(img) || 0) - 1));
      checkImg(img);
      return;
    }
    if (isTransient(res) && (retries.get(img) || 0) < MAX_RETRIES) {
      const n = (retries.get(img) || 0) + 1;
      retries.set(img, n);
      reprocessCount.set(img, Math.max(0, (reprocessCount.get(img) || 0) - 1));
      const timer = setTimeout(() => {
        retryTimers.delete(timer);
        if (requestTokens.get(img) === token) checkImg(img);
      }, 2500 * n);
      retryTimers.add(timer);
      return;
    }
    rememberImage(key, res);
    applyImageResult(img, url, displayPx, res);
  }

  function applyImageResult(img, url, displayPx, res) {
    if (res && res.ok === true && typeof res.dataUrl === 'string') {
      pin(img, res.dataUrl, 'img');
      imgMeta.set(img, { url, displayPx, res: { ...res, dataUrl: undefined } });
      if (res.relaxed) img.setAttribute('data-shomer-relaxed', '');
      if (imageInfoEnabled) updateImageInfo(img);
    } else {
      // נחסמה (או שהבדיקה נכשלה): תמונה חלופית שלנו, באותו גודל טבעי של המקור
      let w = res && Number(res.w), h = res && Number(res.h);
      if (!(w > 0 && h > 0)) [w, h] = attrSize(img);
      const note = debugMode ? reasonText(res) : '';
      pin(img, globalThis.__shomerPlaceholder(w, h, { kind: 'blocked', note }), 'placeholder');
      // הסיבה מופיעה כשמרחפים מעל התמונה החלופית (לאבחון)
      if (!img.hasAttribute('title') || img.hasAttribute('data-shomer-title')) {
        img.setAttribute('title', 'שומר עיניים: ' + reasonText(res));
        img.setAttribute('data-shomer-title', '');
      }
    }
  }

  const ORIGINAL_ATTRIBUTES = ['src', 'srcset', 'sizes'];

  function pin(img, src, kind) {
    clearImageInfo(img);
    const parent = img.parentElement;
    const sources = parent?.tagName === 'PICTURE' ? parent.querySelectorAll(':scope > source[srcset]') : [];
    if (!isStillPinned(img)) {
      const previous = originals.get(img);
      const oldPin = approved.get(img)?.pinned;
      const attributes = ORIGINAL_ATTRIBUTES.map((name, index) => {
        const value = img.getAttribute(name);
        return previous && (name === 'src' ? value === oldPin : value === null) ? previous.attributes[index] : value;
      });
      const sourceAttrs = new Map(previous?.sources);
      for (const source of sources) sourceAttrs.set(source, source.getAttribute('srcset'));
      originals.set(img, { attributes, sources: sourceAttrs });
    }
    for (const source of sources) source.removeAttribute('srcset');
    img.removeAttribute('srcset');
    img.removeAttribute('sizes');
    img.setAttribute('src', src);
    if (kind === 'img') img.removeAttribute('data-shomer-ph');
    else { img.setAttribute('data-shomer-ph', ''); img.removeAttribute('data-shomer-relaxed'); imgMeta.delete(img); }
    if (kind === 'img' && img.hasAttribute('data-shomer-title')) {
      img.removeAttribute('title');
      img.removeAttribute('data-shomer-title');
    }
    approve(img, src, kind);
  }

  // ---------------------------------------------------------------- svg בתוך הדף

  const svgTimers = new WeakMap();

  function svgToDataUrl(svg, w, h) {
    const clone = svg.cloneNode(true);
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.setAttribute('width', String(Math.max(1, Math.round(w))));
    clone.setAttribute('height', String(Math.max(1, Math.round(h))));
    const text = new XMLSerializer().serializeToString(clone);
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(text);
  }

  async function processSvg(svg) {
    if (!gmailReady || !imagesEnabled) return;
    if (svg.parentElement && svg.parentElement.closest('svg')) return; // svg פנימי – מטופל ע"י החיצוני
    const r = svg.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) { revoke(svg); return; }  // לא מוצג; ResizeObserver יחזיר אותנו
    if (r.width <= SMALL_SVG_PX && r.height <= SMALL_SVG_PX) {
      approve(svg, null, 'svg-small');
      return;
    }
    const st = approved.get(svg);
    if (st && st.kind === 'svg' && st.w === Math.round(r.width) && st.h === Math.round(r.height)) return;
    revoke(svg);
    if (!bump(svg)) return;
    const token = {};
    const revision = imagePolicyRevision;
    requestTokens.set(svg, token);
    const res = await verify(svgToDataUrl(svg, r.width, r.height));
    if (!imagesEnabled || imagePolicyRevision !== revision || requestTokens.get(svg) !== token) return;
    if (res && res.ok === true) {
      approve(svg, null, 'svg');
      const cur = approved.get(svg);
      cur.w = Math.round(r.width);
      cur.h = Math.round(r.height);
    }
  }

  function scheduleSvg(svg, delay = 0) {
    clearTimeout(svgTimers.get(svg));
    svgTimers.set(svg, setTimeout(() => processSvg(svg), delay));
  }

  const resizeObserver = new ResizeObserver((entries) => {
    for (const e of entries) {
      const svg = e.target;
      const st = approved.get(svg);
      const w = e.contentRect.width, h = e.contentRect.height;
      if (st && st.kind === 'svg-small' && (w > SMALL_SVG_PX || h > SMALL_SVG_PX)) revoke(svg);
      scheduleSvg(svg);
    }
  });

  // CSS מסתיר וידאו בדף בלבד. חלון הצף של הדפדפן דורש הגנה נפרדת.
  const pipDisabledByUs = new WeakSet();

  function closeVideoPictureInPicture(video) {
    if (!imagesEnabled || !gmailReady || video.localName !== 'video') return;
    try {
      if (document.pictureInPictureElement || video.getRootNode().pictureInPictureElement) {
        document.exitPictureInPicture().catch(() => {});
      }
    } catch (_) { /* ייתכן שהחלון כבר נסגר */ }
  }

  function guardVideo(video) {
    if (!imagesEnabled || !gmailReady) return;
    if (!video.disablePictureInPicture) {
      pipDisabledByUs.add(video);
      video.disablePictureInPicture = true;
    }
    closeVideoPictureInPicture(video);
    globalThis.__shomerAudio?.watch(video);
  }

  function onPictureInPicture(event) {
    closeVideoPictureInPicture(event.target);
  }

  // ---------------------------------------------------------------- סריקה

  function handleElement(el) {
    const tag = el.localName;
    if (tag === 'video') { guardVideo(el); return; }
    if (tag === 'img') { processImg(el); return; }
    if (tag === 'input' && (el.getAttribute('type') || '').toLowerCase() === 'image') { processImg(el); return; }
    if (tag === 'svg' && el.namespaceURI === 'http://www.w3.org/2000/svg') {
      if (!(el.parentElement && el.parentElement.closest('svg'))) resizeObserver.observe(el);
    }
  }

  function scan(root) {
    if (root.nodeType === 1) {
      handleElement(root);
      if (root.shadowRoot) attachRoot(root.shadowRoot);
    }
    if (!root.querySelectorAll) return;
    for (const el of root.querySelectorAll('img, input[type="image" i], svg, video')) handleElement(el);
    // shadow roots פתוחים שנוצרו לפני שהסקריפט רץ (למשל declarative shadow DOM)
    for (const el of root.querySelectorAll('*')) if (el.shadowRoot) attachRoot(el.shadowRoot);
  }

  const SVG_NS = 'http://www.w3.org/2000/svg';

  function svgOwner(node) {
    const el = node.nodeType === 1 ? node : node.parentElement;
    if (!el) return null;
    if (el.namespaceURI !== SVG_NS) return null;   // מהיר: רוב השינויים בדף אינם בתוך svg
    let svg = el.closest && el.closest('svg');
    if (!svg) return null;
    // מחפשים את ה-svg החיצוני ביותר
    while (svg.parentElement && svg.parentElement.closest('svg')) svg = svg.parentElement.closest('svg');
    return svg;
  }

  function onMutations(mutations) {
    // רק התוסף מסמן השהיה, ורק כשיש אישור טרי.
    for (const m of mutations) {
      if (m.type === 'attributes' && m.attributeName === 'data-shomer-paused' && m.target === document.documentElement &&
          !revealed() && m.target.hasAttribute('data-shomer-paused')) m.target.removeAttribute('data-shomer-paused');
    }
    if (!imagesEnabled) {
      for (const m of mutations) {
        for (const node of m.addedNodes) {
          if (node.nodeType === 1) resetImages(node);
        }
      }
    }
    if (!gmailReady || !imagesEnabled) return;
    for (const m of mutations) {
      const t = m.target;
      if (m.type === 'attributes') {
        if (m.attributeName === 'data-shomer-paused' && t === document.documentElement) {
          if (t.hasAttribute('data-shomer-paused')) t.removeAttribute('data-shomer-paused');
          continue;
        }
        if (m.attributeName === OK_ATTR) {
          // רק התוסף מוסיף את הסימון; אם מישהו אחר הוסיף אותו – מסירים.
          if (t.hasAttribute(OK_ATTR) && !approved.has(t)) t.removeAttribute(OK_ATTR);
          continue;
        }
        const tag = t.localName;
        if (tag === 'video' && m.attributeName === 'disablepictureinpicture') {
          guardVideo(t);
        } else if (tag === 'img' || tag === 'input') {
          if (!isStillPinned(t)) processImg(t);
        } else if (tag === 'source' && t.parentElement && t.parentElement.tagName === 'PICTURE') {
          const img = t.parentElement.querySelector(':scope > img');
          if (img && !isStillPinned(img)) processImg(img);
        } else {
          const svg = svgOwner(t);
          if (svg) onSvgChanged(svg);
        }
      } else if (m.type === 'characterData') {
        const svg = svgOwner(t);
        if (svg) onSvgChanged(svg);
      } else if (m.type === 'childList') {
        if (imageInfoEnabled) {
          for (const n of m.removedNodes) {
            if (n.nodeType !== 1 || n.isConnected) continue;
            clearImageInfo(n);
            for (const img of n.querySelectorAll('img, input[type="image" i]')) clearImageInfo(img);
          }
        }
        for (const n of m.addedNodes) {
          if (n.nodeType === 1) {
            const svg = n.localName !== 'svg' ? svgOwner(n) : (n.parentElement && svgOwner(n.parentElement));
            if (svg && svg !== n) onSvgChanged(svg);
            scan(n);
          }
        }
        if (t.localName === 'picture') {
          const img = t.querySelector(':scope > img');
          if (img && !isStillPinned(img)) processImg(img);
        }
        const svg = svgOwner(t);
        if (svg && m.removedNodes.length) onSvgChanged(svg);
      }
    }
  }

  function onSvgChanged(svg) {
    const st = approved.get(svg);
    if (st && st.kind === 'svg-small') return;   // אייקון קטן – התוכן לא משנה
    if (st) revoke(svg);
    scheduleSvg(svg, 150);
  }

  const observer = new MutationObserver(onMutations);
  const OBSERVE_OPTS = { subtree: true, childList: true, attributes: true, characterData: true };

  function attachRoot(root) {
    if (knownRoots.has(root)) return;
    knownRoots.add(root);
    root.adoptedStyleSheets = [...root.adoptedStyleSheets, gmail ? gmailImagesCss : shadowCss];
    observer.observe(root, OBSERVE_OPTS);
    root.addEventListener('error', onLoadOrError, true);
    root.addEventListener('load', onLoadOrError, true);
    root.addEventListener('contextmenu', onContextMenu, true);
    root.addEventListener('enterpictureinpicture', onPictureInPicture, true);
    scan(root);
  }

  function onLoadOrError(e) {
    const t = e.target;
    if (t && (t.localName === 'img' || t.localName === 'input') && !isStillPinned(t)) processImg(t);
  }

  function restoreImage(img) {
    const original = originals.get(img);
    const pinned = approved.get(img)?.pinned;
    if (original) {
      ORIGINAL_ATTRIBUTES.forEach((name, index) => {
        if (name === 'src' ? img.getAttribute(name) !== pinned : img.hasAttribute(name)) return;
        const value = original.attributes[index];
        if (value === null) img.removeAttribute(name);
        else img.setAttribute(name, value);
      });
      for (const [source, srcset] of original.sources) {
        if (source.parentElement === img.parentElement && !source.hasAttribute('srcset')) {
          source.setAttribute('srcset', srcset);
        }
      }
    }
    originals.delete(img);
    imgMeta.delete(img);
    pendingUrl.delete(img);
    checking.delete(img);
    img.removeAttribute('data-shomer-ph');
    if (img.hasAttribute('data-shomer-title')) {
      img.removeAttribute('title');
      img.removeAttribute('data-shomer-title');
    }
  }

  function resetImages(root) {
    const elements = root.querySelectorAll('*');
    if (root.nodeType === 1) resetElement(root);
    for (const el of elements) resetElement(el);
  }

  function resetElement(el) {
    if (el.localName === 'video') {
      if (imagesEnabled) guardVideo(el);
      else {
        globalThis.__shomerAudio?.unwatch(el);
        if (pipDisabledByUs.delete(el)) el.disablePictureInPicture = false;
      }
    }
    if (el.matches('img, input[type="image" i], svg')) {
      if (!imagesEnabled) restoreImage(el);
      revoke(el);
      requestTokens.delete(el);
      reprocessCount.delete(el);
      retries.delete(el);
      if (imagesEnabled) {
        if (el.localName === 'svg') resizeObserver.unobserve(el);
        handleElement(el);
      }
    }
    if (el.shadowRoot) {
      attachRoot(el.shadowRoot);
      resetImages(el.shadowRoot);
    }
  }

  // D61: הדף מוצג בלי סינון רק כשיש אישור נטפרי טרי.
  function revealed() {
    return paused && !held;
  }

  function syncDocumentStyle() {
    document.documentElement?.toggleAttribute('data-shomer-paused', revealed());
    if (revealed()) document.documentElement?.removeAttribute('data-shomer-site-pending');
  }

  // בהמתנה התמונות לא עוברות בדיקה, אבל שכבת ההסתרה חלה גם בתוך Shadow DOM וב-Gmail.
  function syncHeldCss() {
    if (imagesEnabled) return;
    const hide = held && paused;
    shadowCss.replaceSync(hide ? SHADOW_CSS : '');
    gmailImagesCss?.replaceSync(hide ? SHADOW_CSS.slice(0, textRules) : '');
  }

  function setImagesEnabled(enabled) {
    if (imagesEnabled === enabled) return;
    imagesEnabled = enabled;
    invalidateImageCache();
    for (const timer of retryTimers) clearTimeout(timer);
    retryTimers.clear();
    if (enabled && gmail) partition = crypto.randomUUID();
    shadowCss.replaceSync(enabled ? SHADOW_CSS : '');
    gmailImagesCss?.replaceSync(enabled ? SHADOW_CSS.slice(0, textRules) : '');
    resetImages(document);
  }

  // ---------------------------------------------------------------- דיווח על פספוס (D42)
  // הרקע לא יודע על איזו תמונה לחצו (כתובת התמונה אצלו היא ה-data: שנעצנו), ולכן זוכרים את יעד הקליק הימני.
  let lastCtx = null;
  function onContextMenu(e) {
    const t = e.composedPath ? e.composedPath()[0] : e.target;
    lastCtx = t && (t.localName === 'img' || t.localName === 'input') ? t : null;
  }

  function reportMiss() {
    if (!imagesEnabled) return { ok: false };
    const img = lastCtx;
    const meta = img && imgMeta.get(img);
    const st = img && approved.get(img);
    if (!img || !meta || !st || st.kind !== 'img' || !isStillPinned(img)) return { ok: false };
    // קודם מסתירים (מיד), אחר כך שומרים את הדיווח
    let [w, h] = [Number(meta.res.w), Number(meta.res.h)];
    if (!(w > 0 && h > 0)) [w, h] = attrSize(img);
    pin(img, globalThis.__shomerPlaceholder(w, h, { kind: 'blocked', note: debugMode ? REASON_TEXT.reported : '' }), 'placeholder');
    if (!img.hasAttribute('title') || img.hasAttribute('data-shomer-title')) {
      img.setAttribute('title', 'שומר עיניים: ' + REASON_TEXT.reported);
      img.setAttribute('data-shomer-title', '');
    }
    const r = meta.res;
    invalidateImageCache();
    const sending = chrome.runtime.sendMessage({ type: 'shomer:missReport', report: {
      url: meta.url, hash: r.hash, w: r.w, h: r.h, displayPx: meta.displayPx, reason: r.reason,
      pmax: r.pmax, fmax: r.fmax, level: r.level, relaxed: r.relaxed, tilesN: r.tilesN
    } }).catch(() => {});
    const reports = Promise.all([pendingReport, sending]);
    pendingReport = reports;
    reports.then(() => { if (pendingReport === reports) pendingReport = null; });
    return { ok: true };
  }

  try {
    chrome.runtime.onMessage.addListener((msg, _s, sendResponse) => {
      if (!msg || msg.type !== 'shomer:reportMiss') return false;
      sendResponse(reportMiss());
      return false;
    });
  } catch (_) { /* ignore */ }

  // ---------------------------------------------------------------- הפעלה

  document.addEventListener('shomer-einayim-shadow', (e) => {
    const host = e.composedPath()[0];
    if (host && host.shadowRoot) attachRoot(host.shadowRoot);
  }, true);

  document.addEventListener('error', onLoadOrError, true);
  document.addEventListener('load', onLoadOrError, true);
  document.addEventListener('contextmenu', onContextMenu, true);
  document.addEventListener('enterpictureinpicture', onPictureInPicture, true);
  observer.observe(document, OBSERVE_OPTS);
  scan(document);
  document.addEventListener('DOMContentLoaded', () => {
    syncDocumentStyle();
    if (imagesEnabled) scan(document);
  }, { once: true });
})();
