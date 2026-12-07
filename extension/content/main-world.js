// שומר עיניים פלוס – סקריפט שרץ בהקשר של הדף עצמו (MAIN world), לפני סקריפטי הדף.
// מטרה: Shadow DOM. גיליון העיצוב של התוסף לא חודר לתוך shadow roots,
// ולכן כל shadow root נפתח (mode: 'open') ומדווח ל-content.js,
// שמזריק לתוכו את כללי ההסתרה ובודק את התמונות שבו.
(() => {
  'use strict';
  const original = Element.prototype.attachShadow;
  if (!original || original.__shomerPatched) return;

  function patchedAttachShadow(init) {
    const opts = Object.assign({}, init, { mode: 'open' });
    const root = original.call(this, opts);
    try {
      this.dispatchEvent(new CustomEvent('shomer-einayim-shadow', { bubbles: true, composed: true }));
    } catch (_) { /* ignore */ }
    return root;
  }
  patchedAttachShadow.__shomerPatched = true;
  Element.prototype.attachShadow = patchedAttachShadow;
})();
