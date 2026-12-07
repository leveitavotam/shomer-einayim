// שומר עיניים פלוס – חסימת אתרים שייעודם תוכן לא צנוע (D31). לוגיקה טהורה, נבדקת ב-tests/sites.test.mjs.
//
// סדר ההחלטה לאתר (רק בניווט ראשי):
//  1. רשימה אישית "לשחרר" ← מותר (סינון התמונות והטקסט ממשיך כרגיל)
//  2. רשימה אישית "לחסום" ← חסום
//  3. שם האתר חשוד מאוד ← חסום (גם בלי שאלה לשירות)
//  4. שאלה לשירות DNS משפחתי (DoH): כתובת 0.0.0.0 ← חסום
//  5. השירות לא ענה ← מותר (ובדיקה חוזרת בפעם הבאה) – החלטת בעל הפרויקט

export const SITE_DEFAULTS = Object.freeze({
  enabled: true,
  // שירותי DNS משפחתי (JSON). אם אחד מהם מסווג – חוסמים.
  doh: ['https://family.cloudflare-dns.com/dns-query'],
  block: [],
  allow: [],
  timeoutMs: 2500
});

// מילים שכמעט תמיד מעידות על ייעוד האתר, כשהן מופיעות בשם האתר
const STRONG = ['porn', 'xxx', 'hentai', 'nsfw', 'xvideo', 'xnxx', 'xhamster', 'redtube', 'youporn', 'pornhub', 'brazzers',
  'onlyfans', 'chaturbate', 'stripchat', 'bongacams', 'camgirl', 'livejasmin', 'erotic', 'erotik', 'nude', 'naked', 'milf',
  'escort', 'fetish', 'bdsm', 'adultfriend', 'sexcam', 'sexchat'];
// "sex" רק בתחילת חלק בשם (sexy..., ...-sex-...), לא בתוך מילה (essex, sussex, middlesex)
const SEX_TOKEN = /(^|[.\-_0-9])sex/;
const SAFE_SUBSTR = ['essex', 'sussex', 'wessex', 'middlesex', 'sextant', 'sexton', 'unisex'];

export function normalizeHost(h) {
  return String(h || '').toLowerCase().replace(/^www\./, '').replace(/\.$/, '');
}

/** הדומיין "הרשום" בקירוב (לשאלה נוספת על הדומיין הראשי) */
export function baseDomain(host) {
  const parts = normalizeHost(host).split('.');
  if (parts.length <= 2) return parts.join('.');
  const sld = parts[parts.length - 2];
  const twoLevel = ['co', 'com', 'org', 'net', 'ac', 'gov', 'edu', 'muni', 'k12'].includes(sld) && parts[parts.length - 1].length === 2;
  return parts.slice(twoLevel ? -3 : -2).join('.');
}

export function inList(host, list) {
  const h = normalizeHost(host);
  return (list || []).some((d) => {
    const x = normalizeHost(d);
    return x && (h === x || h.endsWith('.' + x));
  });
}

/** שם אתר חשוד מאוד */
export function suspiciousName(host) {
  let h = normalizeHost(host);
  for (const s of SAFE_SUBSTR) h = h.split(s).join('_');
  if (STRONG.some((w) => h.includes(w))) return true;
  return SEX_TOKEN.test(h);
}

/** תשובת DoH (application/dns-json) ← האם מסווג כחסום */
export function dohBlocked(json) {
  const ans = (json && json.Answer) || [];
  return ans.some((a) => a.data === '0.0.0.0' || a.data === '::');
}

/**
 * החלטה מקומית (לפני שאלת השירות).
 * @returns {{verdict:'allow'|'block'|'ask', reason:string}}
 */
export function localDecision(host, s) {
  if (inList(host, s.allow)) return { verdict: 'allow', reason: 'allow-list' };
  if (inList(host, s.block)) return { verdict: 'block', reason: 'block-list' };
  if (suspiciousName(host)) return { verdict: 'block', reason: 'name' };
  return { verdict: 'ask', reason: '' };
}
