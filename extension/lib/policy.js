// מדיניות הסינון – כל הספים במקום אחד.
// בשלב 1: כל תמונה שזוהתה בה דמות אדם או פנים – נחסמת (גם גברים).
// בשלב 2 יתווסף מודל סיווג, ויוצגו רק תמונות שבהן כל הדמויות הן גברים בוודאות גבוהה.

export const POLICY = Object.freeze({
  /** תמונה קטנה מזה (בשני הממדים) מאושרת בלי מודל – אייקונים זעירים */
  tinySizePx: 24,
  /** סף נמוך = מחמיר: גם זיהוי "חלש" של אדם חוסם */
  personScore: 0.12,
  faceScore: 0.3,
  /** תמונות גדולות מזה (בפיקסלים, הצלע הארוכה) נבדקות גם בחלקים, כדי לתפוס דמויות קטנות */
  tileThresholdPx: 640,
  /** גודל קובץ מקסימלי לבדיקה; גדול מזה נחסם */
  maxBytes: 12 * 1024 * 1024,
  /** צלע מקסימלית לציור לפני הבדיקה */
  maxDrawSidePx: 2048,
  fetchTimeoutMs: 20000
});

/**
 * מחלק תמונה לאזורים חופפים לבדיקה (בנוסף לבדיקת התמונה כולה).
 * @returns {{x:number,y:number,w:number,h:number}[]}
 */
export function tilesFor(w, h, displayPx = 0) {
  const tiles = [{ x: 0, y: 0, w, h }];
  const longSide = Math.max(w, h);
  // הרזולוציה שבודקים בה תלויה במה שהמשתמש רואה: תמונה ענקית שמוצגת קטנה
  // לא צריכה חלוקה, כי דמות שקטנה מכדי להתגלות בבדיקה כוללת קטנה גם על המסך.
  const effective = displayPx > 0 ? Math.min(longSide, displayPx) : longSide;
  if (effective <= POLICY.tileThresholdPx) return tiles;
  const n = longSide > 1600 ? 3 : 2;
  const cols = w >= h / 3 ? n : 1;
  const rows = h >= w / 3 ? n : 1;
  const overlap = 0.2;
  const tw = w / (cols - (cols - 1) * overlap);
  const th = h / (rows - (rows - 1) * overlap);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (rows === 1 && cols === 1) continue;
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
