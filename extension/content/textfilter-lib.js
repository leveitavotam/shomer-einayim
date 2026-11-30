// שומר עיניים – מנוע סינון הטקסט (לוגיקה טהורה, בלי DOM).
// נטען כסקריפט תוכן לפני text.js, ונבדק ב-tests/textfilter.test.mjs.
//
// שכבות (D29):
//  1. האם מופיעה מילה מהרשימה (כולל תחיליות ו/ה/ב/ל/מ/ש/כ)? אם לא – כלום.
//  2. קבוצת האתר: לימוד ← לא מסננים; חדשות כלליות ← רשימה מחמירה; אחרים ← רשימה רגילה.
//  3. ביטוי חריג סביב המילה (למשל "האונס והמפתה") ← משוחרר.
//  4. סגנון תורני של הקטע (ניקוד, ארמית, ראשי תיבות, מראי מקומות) ← משוחרר.
(() => {
  'use strict';
  if (globalThis.__shomerText) return;

  const HEB = 'א-ת';
  const PREFIX = '(?:[ובכלמשה]|וה|וב|ול|ומ|וש|שה|שב|של|מה|כש|וכ|לכ){0,1}';

  const DEFAULTS = Object.freeze({
    enabled: true,
    sites: {
      torah: ['sefaria.org', 'sefaria.org.il', 'he.wikisource.org', 'daf-yomi.com', 'dafyomi.co.il', 'alhatorah.org',
        'hebrewbooks.org', 'mechon-mamre.org', 'otzar.org', 'yeshiva.org.il', 'toratemetfreeware.com'],
      haredi: ['kikar.co.il', 'bhol.co.il', 'jdn.co.il', 'actualic.co.il', 'hm-news.co.il', 'kooker.co.il'],
      general: ['ynet.co.il', 'maariv.co.il', 'walla.co.il', 'mako.co.il', 'n12.co.il', 'haaretz.co.il', 'israelhayom.co.il',
        'kan.org.il', 'calcalist.co.il', 'globes.co.il', '13tv.co.il', 'i24news.tv', 'ice.co.il', 'themarker.com', 'news1.co.il']
    },
    // כל רשימה: קטגוריה ← צורות (כל צורה גם עם תחילית)
    words: {
      regular: {
        'פשיעה מינית': ['אונס', 'אנס', 'אנסה', 'אנסו', 'נאנס', 'נאנסה', 'נאנסו', 'אנסים', 'תקיפה מינית', 'תקף מינית', 'תקפה מינית',
          'הטרדה מינית', 'הטריד מינית', 'מעשה מגונה', 'מעשים מגונים', 'עבירות מין', 'עבירת מין', 'עברייני מין', 'עבריין מין',
          'פגיעה מינית', 'פגע מינית', 'ניצול מיני', 'התעללות מינית', 'בעילה אסורה', 'מעשה סדום', 'מעשי סדום']
      },
      strict: {
        'תוכן מיני': ['פורנוגרפיה', 'פורנו', 'זנות', 'זונה', 'זונות', 'סחר בנשים', 'בית בושת', 'נערות ליווי',
          'פדופיל', 'פדופיליה', 'יחסי מין', 'קיים יחסים', 'יחסים אינטימיים', 'רומן אסור', 'עירום', 'עירומה']
      }
    },
    // ביטויים מהמקורות: אם המילה מופיעה בתוכם – לא נחסם
    // לא "באונס" לבדו: "חשוד באונס" בחדשות חייב להיחסם. רק צירופים הלכתיים מובהקים.
    exceptions: ['האונס והמפתה', 'אונס ומפתה', 'המוציא שם רע', 'אונס רחמנא פטריה', 'אונסא', 'מחמת אונס', 'מחמת האונס',
      'אלא באונס', 'באונס פטור', 'באונס חייב', 'בין באונס', 'ברצון או באונס', 'באונס או ברצון', 'שוגג ומזיד ואונס',
      'אנוס', 'אנוסה', 'אנוסים', 'נאנס על', 'אונס ממון', 'אונס דשכיח', 'אונס דלא שכיח', 'פטור מפני האונס'],
    torahThreshold: 3
  });

  const ARAMAIC = ['תנן', 'תניא', 'תנו רבנן', 'אמר רבי', 'אמר רב', 'אמר ליה', 'אמרי', 'מאי', 'היכי', 'קא משמע לן', 'דתניא',
    'איתמר', 'מתקיף לה', 'תא שמע', 'הכא', 'התם', 'אלא', 'מתני\'', 'גמ\'', 'וכו\'', 'ע"ש', 'עיין', 'דהיינו', 'לכאורה', 'בעי'];
  const REFS = [/\bדף\s+[א-ת]{1,3}\b/, /ע["״][אב]/, /\bפרק\s+[א-ת]{1,3}\b/, /\bמשנה\b/, /\bגמרא\b/, /\bתוספות\b/, /רש["״]י/,
    /שו["״]ע/, /רמב["״]ם/, /\bהלכה\s+[א-ת]{1,3}\b/, /\bסעיף\s+[א-ת]{1,3}\b/, /\bמסכת\b/, /חז["״]ל/];

  function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

  /** מילה עברית "שלמה": אות עברית אסורה לפני ואחרי (מלבד התחילית) */
  function formRegex(form) {
    const body = form.trim().split(/\s+/).map(escapeRe).join('\\s+');
    return `(?<![${HEB}])${PREFIX}${body}(?![${HEB}])`;
  }

  /** מכין מבנה התאמה מהגדרות (נקרא פעם אחת, ובכל שינוי הגדרות) */
  function compile(settings) {
    const s = settings || DEFAULTS;
    const lists = {};
    for (const level of ['regular', 'strict']) {
      lists[level] = [];
      for (const [cat, forms] of Object.entries((s.words && s.words[level]) || {})) {
        const clean = forms.map((f) => String(f).trim()).filter(Boolean);
        if (clean.length) lists[level].push({ cat, re: new RegExp(clean.map(formRegex).join('|'), 'u') });
      }
    }
    const exc = (s.exceptions || []).map((e) => String(e).trim()).filter(Boolean);
    return {
      settings: s,
      lists,
      exceptions: exc.length ? new RegExp(exc.map(formRegex).join('|'), 'u') : null,
      sites: s.sites || DEFAULTS.sites,
      torahThreshold: s.torahThreshold || DEFAULTS.torahThreshold,
      // מסנן מהיר: אם אף מילה לא מופיעה – לא צריך שום בדיקה נוספת
      any: new RegExp([...lists.regular, ...lists.strict].map((l) => l.re.source).join('|') || '(?!)', 'u')
    };
  }

  function siteGroup(hostname, sites) {
    const h = String(hostname || '').toLowerCase().replace(/^www\./, '');
    const inList = (list) => (list || []).some((d) => h === d || h.endsWith('.' + d));
    if (inList(sites.torah)) return 'torah';
    if (inList(sites.general)) return 'general';
    if (inList(sites.haredi)) return 'haredi';
    return 'other';
  }

  /** ציון "סגנון תורני" של קטע טקסט */
  function torahScore(text) {
    const t = String(text || '');
    let score = 0;
    const nikud = (t.match(/[֑-ׇ]/g) || []).length;
    if (nikud >= 8) score += 2;
    for (const w of ARAMAIC) if (new RegExp(`(?<![${HEB}])${escapeRe(w)}(?![${HEB}])`, 'u').test(t)) score += 1;
    const abbr = (t.match(/[א-ת]+["״][א-ת]/g) || []).length;
    if (abbr >= 3) score += 1;
    for (const r of REFS) if (r.test(t)) score += 1;
    return score;
  }

  /**
   * ההחלטה לקטע טקסט (פסקה/כרטיס/כתבה).
   * @returns {{action:'none'|'hide'|'exempt', cat?, term?, why?, group, torah?}}
   */
  function decide(text, hostname, compiled) {
    const c = compiled;
    const group = siteGroup(hostname, c.sites);
    if (!c.any.test(text)) return { action: 'none', group };
    const levels = group === 'general' ? ['regular', 'strict'] : ['regular'];
    let hit = null;
    for (const lv of levels) {
      for (const l of c.lists[lv]) {
        const m = l.re.exec(text);
        if (m) { hit = { cat: l.cat, term: m[0], index: m.index, level: lv }; break; }
      }
      if (hit) break;
    }
    if (!hit) return { action: 'none', group };
    if (group === 'torah') return { action: 'exempt', why: 'torah-site', group, ...hit };
    // ביטוי חריג שמכיל את ההתאמה (חלון של 40 תווים סביבה)
    if (c.exceptions) {
      const from = Math.max(0, hit.index - 40);
      const win = text.slice(from, hit.index + hit.term.length + 40);
      const em = c.exceptions.exec(win);
      if (em) {
        const eStart = from + em.index, eEnd = eStart + em[0].length;
        if (eStart <= hit.index + hit.term.length && eEnd >= hit.index) return { action: 'exempt', why: 'exception', exception: em[0], group, ...hit };
      }
    }
    const ts = torahScore(text);
    const need = c.torahThreshold + (group === 'general' ? 1 : 0);
    if (ts >= need) return { action: 'exempt', why: 'torah-style', torah: ts, group, ...hit };
    return { action: 'hide', group, torah: ts, ...hit };
  }

  /** מיזוג רשימות בייבוא: איחוד בלי כפילויות */
  function mergeSettings(base, incoming) {
    const out = JSON.parse(JSON.stringify(base));
    const uniq = (a) => Array.from(new Set(a.map((x) => String(x).trim()).filter(Boolean)));
    if (incoming.sites) for (const k of ['torah', 'haredi', 'general']) out.sites[k] = uniq([...(out.sites[k] || []), ...(incoming.sites[k] || [])]);
    if (incoming.words) for (const lv of ['regular', 'strict']) {
      out.words[lv] = out.words[lv] || {};
      for (const [cat, forms] of Object.entries(incoming.words[lv] || {})) out.words[lv][cat] = uniq([...(out.words[lv][cat] || []), ...forms]);
    }
    if (incoming.exceptions) out.exceptions = uniq([...(out.exceptions || []), ...incoming.exceptions]);
    return out;
  }

  globalThis.__shomerText = { DEFAULTS, compile, decide, siteGroup, torahScore, mergeSettings };
})();
