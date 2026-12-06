// מדיניות הסינון – כל הספים במקום אחד.
// בשלב 1: כל תמונה שזוהתה בה דמות אדם או פנים מעל סף הדרגה – נחסמת (גם גברים).
// בשלב 2 יתווסף מודל סיווג, ויוצגו רק תמונות שבהן כל הדמויות הן גברים בוודאות גבוהה.

/** דרגות חסימה (D43). הספים: ציון מינימלי של גלאי האדם / הפנים שחוסם.
 *  הנתונים מאחורי הדרגות: DECISIONS.md ("בודק אתרים מלא עם גודל הדמות", 2026-12-02). */
export const LEVELS = Object.freeze({
  /** מחמירה (ברירת מחדל): גם זיהוי חלש חוסם */
  strict: Object.freeze({ personScore: 0.12, faceScore: 0.30 }),
  /** רגילה: בבודק 24% חסימות שגויות במקום 76%; פספוסים רק בדמויות קטנות (עד 49 פיקסלים על המסך) */
  normal: Object.freeze({ personScore: 0.18, faceScore: 0.70 }),
  /** מקלה = התקרה */
  lenient: Object.freeze({ personScore: 0.20, faceScore: 0.85 })
});
export const LEVEL_ORDER = Object.freeze(['strict', 'normal', 'lenient']);
export const DEFAULT_LEVEL = 'strict';
/** תקרה שאף הגדרה לא עוברת. בסף אדם 0.25 כבר עברה בבודק דמות ברורה. משנים רק לפי נתוני הבודק. */
export const CEILING = Object.freeze({ personScore: 0.20, faceScore: 0.85 });
/** הגלאים מחזירים כל זיהוי מעל הרצפה, כדי שנדע גם את הציון של תמונה שאושרה (D41).
 *  ההחלטה עצמה נעשית רק ב-decide(), לפי הדרגה. */
export const DETECTOR_FLOOR = 0.05;

export const POLICY = Object.freeze({
  /** תמונה קטנה מזה (בשני הממדים) מאושרת בלי מודל – אייקונים זעירים */
  tinySizePx: 24,
  /** ספי ברירת המחדל (= הדרגה המחמירה). ההחלטה בפועל: levelThresholds(level) */
  personScore: LEVELS.strict.personScore,
  faceScore: LEVELS.strict.faceScore,
  /** תמונה שמוצגת (או גודלה הטבעי) גדולה מזה נבדקת גם בחלקים, כדי לתפוס דמויות קטנות.
   *  היה 640; הבודק האוטומטי מצא דמויות שפוספסו בתמונות שמוצגות ב-196–283 פיקסלים (D25). */
  tileThresholdPx: 64,           // D38: היה 120; 3 חשדות לפספוס בתמונות גדולות שמוצגות ב-116 פיקסלים (וואלה)
  /** מספר מרבי של חלקים לבאנר מוארך */
  maxTiles: 8,
  /** גודל קובץ מקסימלי לבדיקה; גדול מזה נחסם */
  maxBytes: 12 * 1024 * 1024,
  /** צלע מקסימלית לציור לפני הבדיקה */
  maxDrawSidePx: 2048,
  fetchTimeoutMs: 20000
});

/** ספים תקינים: מספר בין הרצפה לתקרה; כל ערך לא תקין ← הסף המחמיר. */
export function clampPolicy(t) {
  const s = LEVELS.strict;
  const one = (v, def, max) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(DETECTOR_FLOOR, v)) : def);
  return {
    personScore: one(t && t.personScore, s.personScore, CEILING.personScore),
    faceScore: one(t && t.faceScore, s.faceScore, CEILING.faceScore)
  };
}

/** שם דרגה תקין, או ברירת המחדל */
export function normalizeLevel(level) {
  return Object.prototype.hasOwnProperty.call(LEVELS, level) ? level : DEFAULT_LEVEL;
}

export function levelThresholds(level) {
  return clampPolicy(LEVELS[normalizeLevel(level)]);
}

/** האם המעבר מ-from ל-to הוא הקלה (דורש אישור) */
export function isMoreLenient(from, to) {
  return LEVEL_ORDER.indexOf(normalizeLevel(to)) > LEVEL_ORDER.indexOf(normalizeLevel(from));
}

/**
 * מחלק תמונה לאזורים חופפים לבדיקה (בנוסף לבדיקת התמונה כולה).
 * המודל מקטין כל קלט ל-320×320, ולכן דמויות קטנות "נעלמות". בדיקה בחלקים מגדילה אותן.
 *  - תמונה רגילה: רשת 2×2 (או 3×3 כשהיא מוצגת גדולה מאוד), בחפיפה של 20%.
 *  - תמונה מוארכת (באנר): ריבועים לאורך הצלע הארוכה, כדי שכל חלק יהיה קרוב לריבוע.
 * displayPx: גודל התצוגה בפועל (פיקסלים פיזיים). תמונה שמוצגת קטנה מ-tileThresholdPx נבדקת בשלמותה בלבד.
 * @returns {{x:number,y:number,w:number,h:number}[]}
 */
export function tilesFor(w, h, displayPx = 0) {
  const tiles = [{ x: 0, y: 0, w, h }];
  const longSide = Math.max(w, h);
  const shortSide = Math.min(w, h);
  const effective = displayPx > 0 ? Math.min(longSide, displayPx) : longSide;
  if (effective <= POLICY.tileThresholdPx || shortSide < 16) return tiles;
  const overlap = 0.2;
  const aspect = longSide / shortSide;
  let cols, rows;
  if (aspect >= 2) {
    // באנר: ריבועים בגובה הצלע הקצרה
    const n = Math.min(POLICY.maxTiles, Math.ceil((aspect - overlap) / (1 - overlap)));
    [cols, rows] = w >= h ? [n, 1] : [1, n];
  } else {
    const n = effective > 1600 ? 3 : 2;
    cols = n; rows = n;
  }
  const tw = w / (cols - (cols - 1) * overlap);
  const th = h / (rows - (rows - 1) * overlap);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      tiles.push({
        x: Math.round(c * tw * (1 - overlap)),
        y: Math.round(r * th * (1 - overlap)),
        w: Math.round(Math.min(tw, w)),
        h: Math.round(Math.min(th, h))
      });
    }
  }
  return tiles;
}

/**
 * ההחלטה הסופית.
 * @param {{maxPerson?:number, maxFace?:number, persons?:number, faces?:number}} found
 *   maxPerson/maxFace: הציון הגבוה ביותר בכל האריחים (מעל רצפת הגלאים).
 *   (persons/faces בלבד, בלי ציונים: כל זיהוי חוסם – התנהגות ישנה, נשמרת לבדיקות.)
 * @param {{personScore:number, faceScore:number}} thr ספי הדרגה
 */
export function decide(found, thr = LEVELS[DEFAULT_LEVEL]) {
  const t = clampPolicy(thr);
  const p = typeof found.maxPerson === 'number' ? found.maxPerson : (found.persons > 0 ? 1 : 0);
  const f = typeof found.maxFace === 'number' ? found.maxFace : (found.faces > 0 ? 1 : 0);
  if (p >= t.personScore) return { ok: false, reason: 'person', score: p };
  if (f >= t.faceScore) return { ok: false, reason: 'face', score: f };
  // relaxed: אושרה רק בזכות דרגה מקלה – בדרגה המחמירה הייתה נחסמת (D41)
  const s = LEVELS.strict;
  return { ok: true, reason: 'no-person', pmax: p, fmax: f, relaxed: p >= s.personScore || f >= s.faceScore };
}

/** האם צריך לבדוק בחלקים – משמש למפתח המטמון */
export function displayBucket(displayPx) {
  return displayPx > 0 && displayPx <= POLICY.tileThresholdPx ? 'S' : 'L';
}

// D61: השהיה בנטפרי היא אישור זמני. דף חושף תוכן רק כשאישור נטפרי התקבל לפני פחות מ-LEASE_MS.
// הרקע בודק מחדש כשהאישור ותיק מ-RENEW_MS, ולשונית גלויה שואלת כל RENEW_MS.
export const NETFREE_LEASE = Object.freeze({ LEASE_MS: 12000, RENEW_MS: 4000, HOLD_MS: 4000 });

/**
 * האם אישור נטפרי עדיין בתוקף.
 * @param {number} confirmedAt זמן האישור האחרון (Date.now), 0 = אין אישור
 */
export function leaseFresh(confirmedAt, now, leaseMs = NETFREE_LEASE.LEASE_MS) {
  return confirmedAt > 0 && now >= confirmedAt && now - confirmedAt < leaseMs;
}

// D68: מודל הציורים לפי אתר. רשימה קבועה וזיהוי אוטומטי, רק בדרגות רגילה ומקלה (Gordon בכל הדרגות, D65).
export const ART_SITE = Object.freeze({
  SAMPLE: 10,          // כמה תמונות ראשונות שמתאימות לדגימה נבדקות בכל אתר
  HITS: 2,             // כמה מהן צריכות ציון גבוה כדי לסמן "אתר ציורים"
  HIT_SCORE: 0.6,
  BLOCK_SCORE: 0.40,   // אותו סף כמו ב-Gordon
  MIN_SIDE: 120,       // "בינונית ומעלה": הצלע הקצרה של הקובץ
  MAX_ASPECT: 2,
  FLAT_ALPHA_PCT: 50,  // "גרפיקה שטוחה" (D67): לפחות חצי שקוף, או מעט צבעים
  FLAT_COLORS: 64,
  FLAG_DAYS: 90
});
