// D68: באילו אתרים מודל הציורים בודק כל תמונה, ואיך אתר מסומן כ"אתר ציורים".
import { ART_SITE } from './policy.js';

// בכל הדרגות (D65)
export const ART_SITES_ALWAYS = Object.freeze(['gordonart.co.il']);
// בדרגות רגילה ומקלה
export const ART_SITES_RELAXED = Object.freeze(['steimatzky.co.il', 'e-vrit.co.il']);

export function siteKey(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/\.$/, '');
  return h.startsWith('www.') ? h.slice(4) : h;
}

export function inList(hostname, list) {
  const h = siteKey(hostname);
  return !!h && list.some((d) => h === d || h.endsWith('.' + d));
}

export function isMidSize(w, h) {
  if (!(w > 0 && h > 0)) return false;
  const ratio = Math.max(w, h) / Math.min(w, h);
  return Math.min(w, h) >= ART_SITE.MIN_SIDE && ratio <= ART_SITE.MAX_ASPECT;
}

export function isFlat(stats) {
  if (!stats) return true;       // בלי נתונים – לא דוגמים
  return stats.alphaPct >= ART_SITE.FLAT_ALPHA_PCT || stats.colors < ART_SITE.FLAT_COLORS;
}

/**
 * מצב הדגימה של אתר אחד. `take` שומר מקום לפני הבדיקה (כדי שבדיקות מקבילות לא יעברו את המכסה),
 * ו-`record` מעדכן לפי התוצאה. eligible=false משחרר את המקום בלי לספור.
 */
export class ArtSampler {
  constructor() { this.sites = new Map(); }
  state(key) {
    let s = this.sites.get(key);
    if (!s) { s = { n: 0, pending: 0, hits: 0, seen: new Set() }; this.sites.set(key, s); }
    return s;
  }
  take(key) {
    const s = this.state(key);
    if (s.n + s.pending >= ART_SITE.SAMPLE) return false;
    s.pending++;
    return true;
  }
  /** @returns {boolean} האם האתר עבר עכשיו את הסף */
  record(key, id, result) {
    const s = this.state(key);
    if (s.pending > 0) s.pending--;
    if (!result || !result.eligible || typeof result.score !== 'number' || s.seen.has(id) || s.n >= ART_SITE.SAMPLE) return false;
    s.seen.add(id);
    s.n++;
    if (result.score >= ART_SITE.HIT_SCORE) s.hits++;
    return s.hits === ART_SITE.HITS && result.score >= ART_SITE.HIT_SCORE;
  }
}

/**
 * מצב מודל הציורים לתמונה בעמוד.
 * @returns {false|'full'|'sample'}
 */
export function artModeFor({ https, hostname, level, flagged, canSample }) {
  if (!siteKey(hostname)) return false;
  if (inList(hostname, ART_SITES_ALWAYS)) return https ? 'full' : false;   // כמו ב-D65
  if (level === 'strict') return false;
  if (inList(hostname, ART_SITES_RELAXED) || flagged) return 'full';
  return canSample ? 'sample' : false;
}
