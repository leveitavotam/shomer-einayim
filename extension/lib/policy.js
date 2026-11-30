// מדיניות הסינון – כל הספים במקום אחד.
// בשלב 1: כל תמונה שזוהתה בה דמות אדם או פנים – נחסמת (גם גברים).
// בשלב 2 יתווסף מודל סיווג, ויוצגו רק תמונות שבהן כל הדמויות הן גברים בוודאות גבוהה.

export const POLICY = Object.freeze({
  /** תמונה קטנה מזה (בשני הממדים) מאושרת בלי מודל – אייקונים זעירים */
  tinySizePx: 24,
  /** סף נמוך = מחמיר: גם זיהוי "חלש" של אדם חוסם */
  personScore: 0.12,
  faceScore: 0.3,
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
 * @param {{persons:number, faces:number}} found
 */
export function decide(found) {
  if (found.persons > 0) return { ok: false, reason: 'person', score: found.maxPerson };
  if (found.faces > 0) return { ok: false, reason: 'face', score: found.maxFace };
  return { ok: true, reason: 'no-person' };
}

/** האם צריך לבדוק בחלקים – משמש למפתח המטמון */
export function displayBucket(displayPx) {
  return displayPx > 0 && displayPx <= POLICY.tileThresholdPx ? 'S' : 'L';
}
