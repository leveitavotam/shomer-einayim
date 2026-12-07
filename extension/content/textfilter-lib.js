// שומר עיניים פלוס – מנוע סינון הטקסט (לוגיקה טהורה, בלי DOM).
// נטען כסקריפט תוכן לפני text.js, ונבדק ב-tests/textfilter.test.mjs.
//
// שכבות (D29):
//  1. האם מופיעה מילה מהרשימה (כולל תחיליות ו/ה/ב/ל/מ/ש/כ)? אם לא – כלום.
//  2. קבוצת האתר: לימוד ← לא מסננים; חדשות כלליות ← רשימה מחמירה; אחרים ← רשימה רגילה.
//  3. ביטוי חריג סביב המילה (למשל "האונס והמפתה") ← משוחרר.
//  4. סגנון תורני של הקטע (ניקוד, ארמית, ראשי תיבות, מראי מקומות) ← משוחרר.
//
// בנוסף (D33): מילים דו-משמעיות ("מין" = יחסים / סוג / כופר) נבדקות לבד, בלי צורך בצירוף מהרשימה:
//  לפי המילה שלפניה, המילה שאחריה ומילים קרובות מחליטים באיזו משמעות מדובר.
//  בספק ← חוסמים (אלא אם הקטע תורני, כמו בשכבה 4).
(() => {
  'use strict';
  if (globalThis.__shomerText) return;

  const HEB = 'א-ת';
  const PREFIX = '(?:[ובכלמשה]|וה|וב|ול|ומ|וש|שה|שב|של|מה|כש|וכ|לכ){0,1}';

  const DEFAULTS = Object.freeze({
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
          'פדופיל', 'פדופיליה', 'יחסי מין', 'קיים יחסים', 'יחסים אינטימיים', 'רומן אסור', 'עירום', 'עירומה',
          'סקס', 'סקסי', 'סקסית', 'סקסיים', 'סקסיות', 'פורנוגרפי', 'פורנוגרפית', 'פורנוגרפיים', 'ארוטי', 'ארוטית',
          'ארוטיקה', 'ארוטיים', 'חשפנות', 'חשפנית', 'חשפניות', 'חשפן', 'אונליפאנס', 'פורנהאב'],
        // באנגלית: מילה שלמה בלבד (Essex/Sussex לא נתפסים), בלי הבדל בין אותיות גדולות לקטנות
        'תוכן מיני (אנגלית)': ['porn', 'porno', 'pornography', 'pornographic', 'pornhub', 'xvideos', 'xnxx', 'xhamster',
          'redtube', 'youporn', 'brazzers', 'xxx', 'onlyfans', 'sex', 'sexy', 'sexual', 'sexuality', 'nude', 'nudes',
          'nudity', 'naked', 'hentai', 'nsfw', 'erotic', 'erotica', 'stripper', 'strippers', 'striptease', 'milf',
          'boobs', 'camgirl', 'camgirls', 'playboy', 'escort', 'escorts', 'hookup', 'fetish', 'lingerie', 'bikini']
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


  // ---- מילים דו-משמעיות (D33) ----
  // תמיד מגיע מהקוד (לא מההגדרות השמורות), כדי שעדכון של התוסף יגיע לכולם.
  const AMBIGUOUS = [
    {
      cat: 'תוכן מיני',
      forms: ['מין'],
      // לפני המילה ← משמעות מינית בוודאות (גובר על הכול)
      sexualPrev: ['יחסי', 'קשרי', 'עבירת', 'עבירות', 'עבריין', 'עברייני', 'עבריינית', 'פשע', 'פשעי', 'תקיפת', 'תקיפות',
        'סרט', 'סרטי', 'סרטון', 'סרטוני', 'תיירות', 'שינוי', 'ניתוח', 'ניתוחי', 'תעשיית', 'חינוך', 'צעצוע', 'צעצועי',
        'בובת', 'בובות', 'סחר', 'שערוריית', 'שערוריות', 'פרשיית', 'פרשיות', 'מעשה', 'מעשי', 'חנות', 'חנויות', 'אובייקט',
        'אובייקטים', 'הטרדת', 'ניצול', 'עבדות', 'שירותי', 'מכור', 'התמכרות', 'קליפ', 'תמונות', 'מועדון', 'מועדוני'],
      // לפני המילה ← משמעות "סוג"
      safePrev: ['כל', 'מכל', 'בכל', 'לכל', 'וכל', 'ומכל', 'שום', 'איזה', 'איזשהו', 'אחד', 'שני', 'שלושה', 'ארבעה',
        'חמשה', 'חמישה', 'ארבעת', 'חמשת', 'שבעת', 'עשרה', 'כמה',
        // מין = זכר/נקבה (לא מיני): "ללא הבדל מין", "אפליה על רקע מין"
        'הבדל', 'הבדלי', 'רקע', 'מבחינת', 'לפי'],
      // אחרי המילה ← "סוג" או "כופר"
      safeNext: ['במינו', 'במינה', 'בשאינו', 'שאינו', 'ממין', 'ומין', 'אחד', 'אחר', 'אחרת', 'חדש',
        'נדיר', 'נכחד', 'מוגן', 'חיה', 'בהמה', 'עוף', 'דג', 'ציפור', 'צמח', 'ירק', 'פרי', 'עץ', 'דגן', 'תבואה',
        'זרעים', 'קטניות', 'מאכל', 'מזון', 'בפני', 'ואפיקורס', 'אפיקורס', 'ומשומד', 'משומד', 'ומומר', 'מומר',
        'וכופר', 'כופר', 'ועובד', 'ישרף', 'שכתב', 'שכתבו'],
      // מילים קרובות (עד 8 מילים לכל צד) ← "סוג" או "כופר"
      safeNear: ['כוי', 'בריה', 'בהמה', 'חיה', 'חיות', 'עוף', 'עופות', 'דגים', 'ציפור', 'ציפורים', 'כלאים', 'צמח', 'צמחים',
        'פרי', 'פירות', 'ירקות', 'זרעים', 'אפיקורס', 'אפיקורסים', 'מינות', 'כופר', 'כופרים', 'משומד', 'מומר',
        'צדוקי', 'צדוקים', 'עבודה זרה', 'ברכת המינים', 'המינים', 'מינים', 'מינו', 'במינו', 'למינהו', 'למינה',
        'שאינו מינו', 'ספק', 'בעלי חיים', 'בעל חיים', 'ביולוגי', 'ביולוגית', 'זן', 'זנים', 'סוג', 'סוגים', 'חרק',
        'חרקים', 'נכחד', 'נכחדים', 'שחיטה', 'טריפה', 'כשרות', 'ספר תורה', 'תפילין', 'מזוזה', 'טבע', 'נדיר',
        'גזע', 'לאום', 'מוצא']
    },
    {
      cat: 'תוכן מיני',
      forms: ['מיני'],
      // "מיני" מינית בא אחרי שם עצם ("תוכן מיני"); "מיני" = סוגי בא לפני שם עצם ("מיני מאכלים")
      sexualPrev: ['תוכן', 'תכנים', 'ניצול', 'קשר', 'מגע', 'אופי', 'הקשר', 'פן', 'חינוך', 'פשע', 'עבירה', 'עבריין',
        'ניסיון', 'יחס', 'דימוי', 'רמז', 'רמיזה', 'פיתוי', 'סרטון', 'סרט', 'צילום', 'צילומי', 'אקט', 'מעשה', 'גירוי',
        'סחר', 'שירות', 'הרגל', 'תפקוד', 'משיכה', 'זיהוי', 'דחף', 'יצר', 'מימד', 'ממד', 'אופן', 'בריון', 'טורף', 'מניע'],
      // בלי מילת תוכן לפני ← "סוגי". מילות יחס, מספרים וכו':
      safePrev: ['כל', 'מכל', 'בכל', 'לכל', 'וכל', 'ומכל', 'שאר', 'ושאר', 'משאר', 'בשאר', 'לשאר', 'שני', 'שלושה',
        'ארבעה', 'ארבעת', 'חמשת', 'שבעת', 'עשרה', 'של', 'עם', 'על', 'אל', 'את', 'מן', 'בין', 'כמו', 'לפני', 'אחרי',
        'ועוד', 'גם', 'רק', 'אף', 'הרבה', 'מעט', 'יש', 'אין', 'או', 'וכן', 'כגון', 'כמה', 'הם', 'היו', 'הוא', 'היא',
        'הן', 'אלו', 'אלה', 'ואלו', 'עוד', 'מגוון', 'במגוון', 'שלל', 'ממיני', 'ומיני', 'מבחר', 'אוסף'],
      // אחרי המילה ← השאלה "מיני" (מיני-מרקט וכו')
      safeNext: ['מרקט', 'מרקטים', 'בר', 'ואן', 'בוס', 'גולף', 'דיסק', 'מאוס', 'סדרה', 'מלון', 'ליג', 'פיצה', 'פיצות',
        'מתיקה', 'מזון', 'מזונות', 'תרגימא', 'מאפה', 'מאפים', 'קופר', 'בייבי', 'מחשב', 'קומפקט'],
      safeNear: [],
      // אחרי "מיני" בא שם עצם ברבים ("מיני מאכלים", "מיני דגים") ← "סוגי"
      safeNextPlural: true,
      // בלי מילה לפני (תחילת משפט) ← "סוגי" ("מיני מאכלים הוגשו")
      safeAtStart: true
    },
    { cat: 'תוכן מיני', forms: ['מינית', 'מיניות', 'מיניים'] }
  ];

  // מנועי חיפוש: דפי התוצאות מקבלים את הרשימה המחמירה (כמו חדשות כלליות)
  const SEARCH_HOST = /^(?:[a-z0-9-]+\.)*(?:google\.(?:[a-z]{2,3}|co\.[a-z]{2}|com\.[a-z]{2})|bing\.com|duckduckgo\.com|youtube\.com|search\.yahoo\.com|yandex\.(?:[a-z]{2,3}|com\.[a-z]{2})|ecosia\.org|search\.brave\.com|startpage\.com)$/;
  const STRICT_GROUPS = new Set(['general', 'search']);

  function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

  /** מילה עברית "שלמה": אות עברית אסורה לפני ואחרי (מלבד התחילית) */
  function formRegex(form) {
    const body = form.trim().split(/\s+/).map(escapeRe).join('\\s+');
    if (/[a-z]/i.test(form)) return `(?<![\\p{L}\\p{N}])${body}(?![\\p{L}\\p{N}])`;   // אנגלית: מילה שלמה
    return `(?<![${HEB}])${PREFIX}${body}(?![${HEB}])`;
  }

  const WORD_LEVELS = ['regular', 'strict'];
  const wordKey = (word) => word.trim().replace(/\s+/gu, ' ').toLowerCase();
  const builtInKeys = Object.fromEntries(WORD_LEVELS.map((level) => [
    level, new Set(Object.values(DEFAULTS.words[level]).flat().map(wordKey))
  ]));

  // הגדרות ישנות הכילו עותק של המילים המובנות לצד התוספות האישיות.
  function personalSettings(settings = DEFAULTS) {
    const words = {};
    for (const level of WORD_LEVELS) {
      const entries = Object.entries(settings.words?.[level] || {}).flatMap(([cat, forms]) => {
        if (!Array.isArray(forms)) return [];
        const personal = forms.filter((form) => typeof form === 'string' && wordKey(form) &&
          !builtInKeys[level].has(wordKey(form)));
        return personal.length ? [[cat, personal]] : [];
      });
      words[level] = Object.fromEntries(entries);
    }
    const { enabled: _legacyEnabled, ...personal } = settings;
    return { ...personal, words };
  }

  const MODELING_TERMS = ['דוגמנית', 'דוגמניות', 'דוגמן', 'דוגמנים', 'דוגמנות'];
  const MODELING_CUES = ['אופנה', 'צילומים', 'צילומי', 'צילום', 'תמונות', 'תמונת', 'קמפיין', 'קמפיינים',
    'מסלול', 'תצוגת', 'תצוגה', 'הלבשה תחתונה', 'בגד ים', 'בגדי ים', 'ביקיני'];
  const modelingTerm = MODELING_TERMS.map(formRegex).join('|');
  const modelingCue = new RegExp(MODELING_CUES.map(formRegex).join('|'), 'u');
  const bareModelingQuery = new RegExp('^(?:' + modelingTerm + ')$', 'u');

  function modelingHit(text, group) {
    for (const m of text.matchAll(new RegExp(modelingTerm, 'gu'))) {
      const index = m.index;
      const end = index + m[0].length;
      const before = text.slice(Math.max(0, index - 55), index).split(/[.!?\n;׃]/u).at(-1);
      const after = text.slice(end, end + 55).split(/[.!?\n;׃]/u)[0];
      if (modelingCue.test(before) || modelingCue.test(after) ||
          (group === 'search' && bareModelingQuery.test(text.trim()))) {
        return { cat: 'דוגמנות', term: m[0], index, level: 'regular', sense: 'modeling-context' };
      }
    }
    return null;
  }

  /** מכין מבנה התאמה מהגדרות (נקרא פעם אחת, ובכל שינוי הגדרות) */
  function compile(settings) {
    const s = settings || DEFAULTS;
    const personal = personalSettings(s);
    const lists = {};
    for (const level of WORD_LEVELS) {
      const entries = new Map(Object.entries(DEFAULTS.words[level]));
      for (const [cat, forms] of Object.entries(personal.words[level])) {
        entries.set(cat, [...(entries.get(cat) || []), ...forms]);
      }
      lists[level] = Array.from(entries, ([cat, forms]) => ({
        cat, re: new RegExp(forms.map(formRegex).join('|'), 'iu')
      }));
    }
    const ambiguous = AMBIGUOUS.map((a) => ({
      ...a,
      re: new RegExp(`(?<![${HEB}])(${PREFIX})(${a.forms.map(escapeRe).join('|')})(?![${HEB}])`, 'gu'),
      sexualPrev: new Set(a.sexualPrev || []), safePrev: new Set(a.safePrev || []), safeNext: new Set(a.safeNext || []),
      safeNear: (a.safeNear || []).length ? new RegExp(a.safeNear.map(formRegex).join('|'), 'u') : null
    }));
    const exc = (s.exceptions || []).map((e) => String(e).trim()).filter(Boolean);
    return {
      settings: s,
      lists,
      exceptions: exc.length ? new RegExp(exc.map(formRegex).join('|'), 'u') : null,
      sites: s.sites || DEFAULTS.sites,
      torahThreshold: s.torahThreshold || DEFAULTS.torahThreshold,
      // מסנן מהיר: אם אף מילה לא מופיעה – לא צריך שום בדיקה נוספת
      ambiguous,
      any: new RegExp([...lists.regular, ...lists.strict].map((l) => l.re.source)
        .concat(ambiguous.map((a) => a.re.source), modelingTerm).join('|') || '(?!)', 'iu')
    };
  }

  function siteGroup(hostname, sites) {
    const h = String(hostname || '').toLowerCase().replace(/^www\./, '');
    const inList = (list) => (list || []).some((d) => h === d || h.endsWith('.' + d));
    if (inList(sites.torah)) return 'torah';
    if (SEARCH_HOST.test(h)) return 'search';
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


  const WORD_RE = new RegExp(`[${HEB}]+(?:["״'׳][${HEB}]+)?`, 'gu');
  const stripPrefix = (w) => w.replace(/^[ובכלמשה]{1,2}(?=[א-ת]{3,})/u, '');

  /** המילה לפני / אחרי מקום בטקסט (אותו משפט בלבד) */
  function neighbor(text, idx, dir) {
    if (dir < 0) {
      const before = text.slice(Math.max(0, idx - 60), idx);
      if (/[.!?:;\n]\s*$/.test(before) || !before.trim()) return null;
      const m = before.match(new RegExp(`([${HEB}]+)[^${HEB}.!?:;\\n]*$`, 'u'));
      return m ? m[1] : null;
    }
    const after = text.slice(idx, idx + 60);
    if (/^\s*[.!?:;\n]/.test(after)) return null;
    const m = after.match(new RegExp(`^[^${HEB}.!?:;\\n]*?([${HEB}]+)`, 'u'));
    return m ? m[1] : null;
  }

  /**
   * מילה דו-משמעית: מחזיר את ההתאמה הראשונה במשמעות מינית, או null.
   * @returns {{cat, term, index, level, sense}|null} ו-safe: מספר ההופעות שנמצאו במשמעות אחרת
   */
  function ambiguousHit(text, c) {
    let safe = null;
    for (const a of c.ambiguous) {
      a.re.lastIndex = 0;
      let m;
      while ((m = a.re.exec(text))) {
        const term = m[0], index = m.index, prefix = m[1], end = index + term.length;
        const hit = { cat: a.cat, term, index, level: 'regular' };
        if (!a.safePrev.size && !a.safeNext.size && !a.safeNear) return { ...hit, sense: 'always' };
        const prev = neighbor(text, index, -1);
        const next = neighbor(text, end, 1);
        if (/^-/.test(text.slice(end, end + 1))) { safe = safe || { term, why: 'hyphen' }; continue; }  // מיני-מרקט
        if (prev && a.sexualPrev.has(stripPrefix(prev))) return { ...hit, sense: 'prev:' + prev };
        if (prev && a.sexualPrev.has(prev)) return { ...hit, sense: 'prev:' + prev };
        if (prev && a.forms.includes(stripPrefix(prev)) && a.forms.includes(prev.replace(/^ו/u, ''))) { safe = safe || { term, why: 'repeat' }; continue; }  // "מין ומין"
        if (prefix === 'כ') { safe = safe || { term, why: 'כמין' }; continue; }
        if (prev && (a.safePrev.has(prev) || a.safePrev.has(stripPrefix(prev)))) { safe = safe || { term, why: 'prev:' + prev }; continue; }
        if (next && (a.safeNext.has(next) || a.safeNext.has(stripPrefix(next)))) { safe = safe || { term, why: 'next:' + next }; continue; }
        if (a.safeNextPlural && next && next.length >= 4 && /(?:ים|ות)$/u.test(next)) { safe = safe || { term, why: 'next:' + next }; continue; }
        if (a.safeAtStart && !prev) { safe = safe || { term, why: 'start' }; continue; }
        if (a.safeNear) {
          const words = text.slice(Math.max(0, index - 80), end + 80);
          const near = a.safeNear.exec(words.replace(term, ' '.repeat(term.length)));
          if (near) { safe = safe || { term, why: 'near:' + near[0].trim() }; continue; }
        }
        return { ...hit, sense: 'default' };   // בספק ← משמעות מינית
      }
    }
    return safe ? { safe } : null;
  }

  /**
   * ההחלטה לקטע טקסט (פסקה/כרטיס/כתבה).
   * @returns {{action:'none'|'hide'|'exempt', cat?, term?, why?, group, torah?}}
   */
  function decide(text, hostname, compiled, groupOverride) {
    const c = compiled;
    const group = groupOverride || siteGroup(hostname, c.sites);
    if (!c.any.test(text)) return { action: 'none', group };
    const levels = STRICT_GROUPS.has(group) ? ['regular', 'strict'] : ['regular'];
    let hit = null;
    for (const lv of levels) {
      for (const l of c.lists[lv]) {
        const m = l.re.exec(text);
        if (m) { hit = { cat: l.cat, term: m[0], index: m.index, level: lv }; break; }
      }
      if (hit) break;
    }
    if (!hit) hit = modelingHit(text, group);
    let otherSense = null;
    if (!hit) {
      const ah = ambiguousHit(text, c);
      if (ah && ah.safe) otherSense = ah.safe;
      else if (ah) hit = ah;
    }
    // משמעות אחרת ("כל מיני", "מין במינו"): 'none' – לא נרשם ביומן, כי זה נפוץ מאוד ויציף אותו
    if (!hit) return otherSense ? { action: 'none', why: 'other-sense', term: otherSense.term, sense: otherSense.why, group } : { action: 'none', group };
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
    const need = c.torahThreshold + (STRICT_GROUPS.has(group) ? 1 : 0);
    if (ts >= need) return { action: 'exempt', why: 'torah-style', torah: ts, group, ...hit };
    return { action: 'hide', group, torah: ts, ...hit };
  }

  /** אם הכתובת היא דף תוצאות חיפוש – מחזיר את מילות החיפוש, אחרת null */
  function searchQuery(url) {
    let u;
    try { u = new URL(url); } catch (_) { return null; }
    const h = u.hostname.toLowerCase();
    if (!SEARCH_HOST.test(h)) return null;
    const params = [u.searchParams];
    if (u.hash.length > 1) params.push(new URLSearchParams(u.hash.slice(1)));   // גוגל לפעמים: #q=
    const keys = /youtube\.com$/.test(h) ? ['search_query', 'q'] : /yahoo\.com$/.test(h) ? ['p', 'q'] : /yandex\./.test(h) ? ['text'] : ['q', 'query'];
    const out = [];
    for (const p of params) for (const k of keys) { const v = p.get(k); if (v && v.trim()) out.push(v.trim()); }
    return out.length ? out.join(' ') : null;
  }

  /** האם לחסום חיפוש? (רשימה מחמירה + מילים דו-משמעיות; ביטויים חריגים ושאלה תורנית ← לא) */
  function decideQuery(query, compiled) {
    const q = String(query || '').replace(/[+_]/g, ' ').slice(0, 500);
    if (!q.trim()) return { action: 'none', group: 'search' };
    return decide(q, '', compiled, 'search');
  }

  /** מיזוג רשימות בייבוא: איחוד בלי כפילויות */
  function mergeSettings(base, incoming) {
    const out = JSON.parse(JSON.stringify(personalSettings(base)));
    const uniq = (a) => Array.from(new Set(a.map((x) => String(x).trim()).filter(Boolean)));
    if (incoming.sites) for (const k of ['torah', 'haredi', 'general']) out.sites[k] = uniq([...(out.sites[k] || []), ...(incoming.sites[k] || [])]);
    const importedWords = personalSettings(incoming).words;
    for (const lv of WORD_LEVELS) {
      const entries = new Map(Object.entries(out.words[lv]));
      for (const [cat, forms] of Object.entries(importedWords[lv])) entries.set(cat, uniq([...(entries.get(cat) || []), ...forms]));
      out.words[lv] = Object.fromEntries(entries);
    }
    if (incoming.exceptions) out.exceptions = uniq([...(out.exceptions || []), ...incoming.exceptions]);
    return out;
  }

  globalThis.__shomerText = { DEFAULTS, compile, decide, decideQuery, searchQuery, siteGroup, torahScore, mergeSettings, personalSettings };
})();
