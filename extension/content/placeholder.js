// שומר עיניים – תמונה חלופית לתמונה שנחסמה.
// תמונת SVG קלה באותו גודל טבעי של המקור (אם ידוע), כך שמבנה הדף נשאר כמו שהוא,
// עם סמל של עין מוסתרת וכיתוב. הכיתוב קטן ביחס לגודל התמונה, ולכן נשאר פרופורציונלי
// גם כשהאתר מקטין או מגדיל את התמונה.
// נטען לפני content.js באותו הקשר (isolated world).
(() => {
  'use strict';
  if (globalThis.__shomerPlaceholder) return;

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const r = (v) => Math.round(v * 10) / 10;

  /**
   * @param {number} [w] רוחב טבעי של התמונה המקורית
   * @param {number} [h] גובה טבעי
   * @returns {string} data:image/svg+xml URL
   */
  function placeholderSvg(w, h) {
    const known = w > 0 && h > 0;
    const W = known ? Math.round(w) : 400;
    const H = known ? Math.round(h) : 300;
    const min = Math.min(W, H);
    const showText = W >= 120 && H >= 64;
    const font = clamp(Math.min(W * 0.065, H * 0.12), 6, 1000);
    const icon = clamp(min * (showText ? 0.22 : 0.5), 4, 1000);
    const gap = showText ? font * 0.6 : 0;
    const blockH = icon + (showText ? gap + font * 2.5 : 0);
    const top = (H - blockH) / 2;
    const cx = W / 2;
    const cy = top + icon / 2;
    const ew = icon / 2;            // חצי רוחב העין
    const eh = icon * 0.3;          // חצי גובה העין
    const sw = Math.max(1, icon * 0.07);
    const color = '#9aa1ab';

    const eye =
      `<path d="M${r(cx - ew)} ${r(cy)} Q${r(cx)} ${r(cy - eh * 2)} ${r(cx + ew)} ${r(cy)} ` +
      `Q${r(cx)} ${r(cy + eh * 2)} ${r(cx - ew)} ${r(cy)} Z" fill="none" stroke="${color}" stroke-width="${r(sw)}" stroke-linejoin="round"/>` +
      `<circle cx="${r(cx)}" cy="${r(cy)}" r="${r(icon * 0.13)}" fill="${color}"/>` +
      `<line x1="${r(cx - ew * 0.85)}" y1="${r(cy + ew * 0.85)}" x2="${r(cx + ew * 0.85)}" y2="${r(cy - ew * 0.85)}" ` +
      `stroke="#f4f5f7" stroke-width="${r(sw * 3)}" stroke-linecap="round"/>` +
      `<line x1="${r(cx - ew * 0.85)}" y1="${r(cy + ew * 0.85)}" x2="${r(cx + ew * 0.85)}" y2="${r(cy - ew * 0.85)}" ` +
      `stroke="${color}" stroke-width="${r(sw)}" stroke-linecap="round"/>`;

    const text = showText
      ? `<text x="${r(cx)}" y="${r(top + icon + gap + font)}" font-size="${r(font)}" font-weight="600" fill="#6b7280">התמונה נחסמה</text>` +
        `<text x="${r(cx)}" y="${r(top + icon + gap + font * 2.25)}" font-size="${r(font * 0.85)}" fill="#9aa1ab">על ידי שומר עיניים</text>`
      : '';

    const sizeAttrs = known ? ` width="${W}" height="${H}"` : '';
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}"${sizeAttrs} preserveAspectRatio="xMidYMid meet">` +
      `<rect width="${W}" height="${H}" fill="#f4f5f7"/>` +
      `<rect x="0.5" y="0.5" width="${W - 1}" height="${H - 1}" fill="none" stroke="#e3e6ea"/>` +
      `<g font-family="system-ui, 'Segoe UI', Arial, sans-serif" text-anchor="middle" direction="rtl">${eye}${text}</g>` +
      `</svg>`;
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }

  globalThis.__shomerPlaceholder = placeholderSvg;
})();
