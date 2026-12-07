// שומר עיניים פלוס – תמונות חלופיות.
//  kind='blocked' – תמונה שנחסמה: רקע אפור, עין מוסתרת, "התמונה נחסמה".
//  kind='pending' – תמונה שעוד לא חזרה מבדיקה: רקע תכלת בהיר, שעון חול, "ממתינה לבדיקה".
// תמונת SVG קלה באותו גודל טבעי של המקור (אם ידוע), כך שמבנה הדף נשאר כמו שהוא.
// note – שורה נוספת (במצב אבחון: סיבת החסימה), מוצגת על התמונה עצמה.
// נטען לפני content.js באותו הקשר (isolated world).
(() => {
  'use strict';
  if (globalThis.__shomerPlaceholder) return;

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const r = (v) => Math.round(v * 10) / 10;
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  const STYLES = {
    blocked: { bg: '#f4f5f7', border: '#e3e6ea', icon: '#9aa1ab', title: 'התמונה נחסמה', sub: 'על ידי שומר עיניים פלוס', titleColor: '#6b7280', note: '#b42318' },
    pending: { bg: '#eef4fb', border: '#d6e4f5', icon: '#7f9cc0', title: 'ממתינה לבדיקה', sub: 'שומר עיניים פלוס', titleColor: '#55708f', note: '#55708f' }
  };

  function eyeSlash(cx, cy, icon, sw, color, bg) {
    const ew = icon / 2, eh = icon * 0.3;
    const line = (stroke, width) =>
      `<line x1="${r(cx - ew * 0.85)}" y1="${r(cy + ew * 0.85)}" x2="${r(cx + ew * 0.85)}" y2="${r(cy - ew * 0.85)}" ` +
      `stroke="${stroke}" stroke-width="${r(width)}" stroke-linecap="round"/>`;
    return `<path d="M${r(cx - ew)} ${r(cy)} Q${r(cx)} ${r(cy - eh * 2)} ${r(cx + ew)} ${r(cy)} ` +
      `Q${r(cx)} ${r(cy + eh * 2)} ${r(cx - ew)} ${r(cy)} Z" fill="none" stroke="${color}" stroke-width="${r(sw)}" stroke-linejoin="round"/>` +
      `<circle cx="${r(cx)}" cy="${r(cy)}" r="${r(icon * 0.13)}" fill="${color}"/>` +
      line(bg, sw * 3) + line(color, sw);
  }

  function hourglass(cx, cy, icon, sw, color) {
    const w = icon * 0.32, h = icon * 0.45;
    return `<path d="M${r(cx - w)} ${r(cy - h)} H${r(cx + w)} L${r(cx)} ${r(cy)} L${r(cx + w)} ${r(cy + h)} H${r(cx - w)} L${r(cx)} ${r(cy)} Z" ` +
      `fill="none" stroke="${color}" stroke-width="${r(sw)}" stroke-linejoin="round"/>` +
      `<path d="M${r(cx - w * 0.55)} ${r(cy + h * 0.85)} H${r(cx + w * 0.55)} L${r(cx)} ${r(cy + h * 0.35)} Z" fill="${color}"/>`;
  }

  /**
   * @param {number} [w] רוחב טבעי של התמונה המקורית
   * @param {number} [h] גובה טבעי
   * @param {{kind?: 'blocked'|'pending', note?: string}} [opts]
   * @returns {string} data:image/svg+xml URL
   */
  function placeholderSvg(w, h, opts = {}) {
    const st = STYLES[opts.kind] || STYLES.blocked;
    const note = opts.note ? String(opts.note) : '';
    const known = w > 0 && h > 0;
    const W = known ? Math.round(w) : 400;
    const H = known ? Math.round(h) : 300;
    const min = Math.min(W, H);
    const showText = W >= 120 && H >= 64;
    const font = clamp(Math.min(W * 0.065, H * 0.12), 6, 1000);
    const icon = clamp(min * (showText ? 0.22 : 0.5), 4, 1000);
    const gap = showText ? font * 0.6 : 0;
    const lines = showText ? (note ? 3.6 : 2.5) : 0;
    const blockH = icon + gap + font * lines;
    const top = (H - blockH) / 2;
    const cx = W / 2;
    const cy = top + icon / 2;
    const sw = Math.max(1, icon * 0.07);

    const glyph = opts.kind === 'pending'
      ? hourglass(cx, cy, icon, sw, st.icon)
      : eyeSlash(cx, cy, icon, sw, st.icon, st.bg);

    let text = '';
    if (showText) {
      const y1 = top + icon + gap + font;
      text = `<text x="${r(cx)}" y="${r(y1)}" font-size="${r(font)}" font-weight="600" fill="${st.titleColor}">${st.title}</text>` +
        `<text x="${r(cx)}" y="${r(y1 + font * 1.25)}" font-size="${r(font * 0.85)}" fill="${st.icon}">${st.sub}</text>`;
      if (note) {
        // שורת הסיבה ארוכה – מקטינים כך שתיכנס ברוחב (כ-0.55 מגודל הגופן לכל תו)
        const noteFont = Math.min(font * 0.8, (W * 0.9) / (note.length * 0.55));
        text += `<text x="${r(cx)}" y="${r(y1 + font * 2.45)}" font-size="${r(noteFont)}" font-weight="600" fill="${st.note}">${esc(note)}</text>`;
      }
    }

    const sizeAttrs = known ? ` width="${W}" height="${H}"` : '';
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}"${sizeAttrs} preserveAspectRatio="xMidYMid meet">` +
      `<rect width="${W}" height="${H}" fill="${st.bg}"/>` +
      `<rect x="0.5" y="0.5" width="${W - 1}" height="${H - 1}" fill="none" stroke="${st.border}"/>` +
      `<g font-family="system-ui, 'Segoe UI', Arial, sans-serif" text-anchor="middle" direction="rtl">${glyph}${text}</g>` +
      `</svg>`;
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }

  globalThis.__shomerPlaceholder = placeholderSvg;
})();
