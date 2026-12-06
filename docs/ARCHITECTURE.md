# ארכיטקטורה

## עיקרון היסוד

**חסום אלא אם אושר (fail-closed).** כל רכיב שנכשל (רשת, פענוח, מודל, הודעה שלא הגיעה) משאיר את התמונה מוסתרת. אין בקוד שום מסלול שבו שגיאה גורמת להצגה.

## שכבות ההגנה

| # | שכבה | קובץ | מה היא עוצרת |
|---|---|---|---|
| 1 | חסימת פרסומות ברמת הרשת | `extension/rules/block-ads.json` | פרסומות מרשתות מוכרות (כל סוגי הבקשות) |
| 2 | חסימת טעינת תמונות ע"י הדף | `extension/rules/block-images.json` | כל בקשת `image`/`object` של הדף: `<img>`, רקעי CSS, `content:url()`, `<image>` ב-SVG ועוד |
| 3 | הסתרה ב-CSS (רמת author) | `extension/content/hide.css` דרך ה-manifest | מסתיר img/svg/input-image עד אישור; וידאו/canvas/embed/object תמיד; מבטל background-image |
| 4 | אותו CSS ברמת USER | `background.js` (`insertCSS origin:'USER'`) | גובר גם על `!important` של האתר |
| 5 | CSS בתוך Shadow DOM | `content/main-world.js` + `content.js` | רכיבים שה-CSS הרגיל לא חודר אליהם |
| 6 | בדיקה במודל + נעיצה | `content.js` → `background.js` → `offscreen.js` | רק תמונה שנבדקה מוצגת, ובדיוק מה שנבדק |
| 7 | ביטול אישור בשינוי | `content.js` (MutationObserver) | אתר שמחליף src/srcset או משנה svg אחרי האישור |

## זרימת בדיקה של תמונה

```
דף אינטרנט
  <img src=X>  ← מוסתר ע"י CSS; הטעינה של הדף נחסמת ברשת
      │
content.js: מוצא את התמונה, קובע כתובת (currentSrc / srcset הגדול / src)
      │  (כתובת blob: נקראת כאן והופכת ל-data:)
      ▼  chrome.runtime.sendMessage({type:'shomer:verify', url})
background.js (service worker)
      │  מצב "חסימה מלאה"? → ok:false
      │  ensureOffscreen()
      ▼  sendMessage({target:'offscreen', type:'verify', url})
offscreen.js (מסמך נסתר של התוסף)
      ├ מטמון לפי כתובת (LRU, ‏64MB)
      ├ fetch (עם cookies; הרשאות התוסף עוקפות CORS) – עד 12MB, 20 שניות
      ├ זיהוי פורמט לפי הבייטים (lib/formats.js) – לא מוכר → חסום
      ├ מונפש (GIF/APNG/WebP/AVIF/SVG עם אנימציה) → חסום
      ├ פענוח → קטן מ-24×24 → מאושר בלי מודל
      ├ ציור על רקע לבן; התמונה כולה + אזורים חופפים (lib/policy.js: tilesFor)
      ├ טביעת SHA-256 → ברשימת הדיווחים (D42) → חסום
      ├ EfficientDet-Lite0 + BlazeFace (רצפה 0.05) → הציון הגבוה בכל האריחים
      ├ decide() לפי הדרגה (D43; מחמירה 0.12/0.30, תקרה 0.20/0.85) → אדם/פנים → חסום
      └ מאושר → dataUrl של הבייטים שנבדקו + ציונים, ספים, relaxed (D41)
      ▼
content.js: מסיר srcset/sizes (וגם srcset של <source> ב-<picture>),
            קובע src=dataUrl, מוסיף data-shomer-ok → ה-CSS מציג
            נחסם? → src = תמונה חלופית (content/placeholder.js) באותן מידות w×h
                    שהמנוע מחזיר, עם סמל וכיתוב "התמונה נחסמה"
```

במצב "חסימה מלאה" המנוע מוריד ומפענח רק כדי להחזיר מידות; המודל לא רץ, ו-background.js מוודא ok:false.

### מחוץ לדפי האינטרנט
- **שורת הכתובת:** `background.js` מכבה את `chrome.privacy.services.searchSuggestEnabled` (D14).
- **חסימת חיפושים (D34):** `background.js` בודק את מילות החיפוש במנועי חיפוש (`searchQuery`/`decideQuery` מ-`content/textfilter-lib.js`, שמיובא גם לרקע ולדף החסימה) לפני הניווט, בשינוי כתובת בלי טעינה ובבדיקה של `site.js`.
- **מצב אבחון (D37):** הודעה `{target:"offscreen", type:"diag", detail:true}` גורמת ל-`offscreen.js` לבדוק את כל האריחים בשני הגלאים ולרשום כל זיהוי ביומן ההחלטות. רק בודק האתרים מפעיל את המצב הזה, וההחלטות לא משתנות.
- **השהיה בנטפרי (D61):** `content/network-policy.js` מחזיק אישור זמני מהרקע (`shomer:networkPause`, `shomer:networkPauseChanged`). שלושה מצבים: מסנן, מושהה עם אישור טרי, והמתנה (הכול מוסתר עד תשובה). הקבועים ב־`NETFREE_LEASE` שב־`lib/policy.js`.
- **מודל הציורים לפי אתר (D68):** `lib/artsites.js` קובע לכל דף מצב `false`, `full` או `sample`. הרקע מחליט ושולח למסמך הנסתר, ושם מתבצעים הדגימה, חישוב הצבעים והשקיפות, והציון.
- **לשונית חדשה:** `newtab/` משמש כדף חיפוש נקי כשהתוסף מסנן. בזמן השהיה הוא מפנה ל־Google (D15, D60).

### svg שמוטמע בדף
- קטן מ-24×24 פיקסלים בשני הממדים: אייקון, מאושר בלי בדיקה (ואם יגדל, האישור מתבטל).
- גדול יותר: מומר לתמונה (XMLSerializer → data:image/svg+xml) ונבדק באותו מנוע. כל שינוי בתוכן ה-svg מבטל את האישור ושולח לבדיקה מחדש.

## קבצים

```
extension/
  manifest.json          MV3; הרשאות: declarativeNetRequest, offscreen, scripting, webNavigation, storage, privacy, search
  background.js          ניתוב הודעות, CSS ברמת USER, הגנה על לשוניות פתוחות בהתקנה
  offscreen.html/.js     מנוע הבדיקה (MediaPipe Tasks Vision, ‏WASM, ‏CPU)
  lib/formats.js         זיהוי פורמט ואנימציה (נבדק ב-tests/)
  lib/policy.js          ספים, חלוקה לאזורים, החלטה (נבדק ב-tests/)
  content/hide.css       כללי ההסתרה
  content/placeholder.js יצירת התמונה החלופית (SVG) לתמונה חסומה
  content/textfilter-lib.js סינון טקסט: לוגיקה טהורה (מילים, אתרים, חריגים, סגנון תורני)
  content/text.js        סינון טקסט בדף: סריקה, הסתרת כתבה, דיווח, יומן
  content/site.js        חסימת אתרים: מסתיר את הדף עד החלטת הרקע (ניווט ראשי)
  lib/sites.js           חסימת אתרים: רשימות, שם חשוד, פענוח DoH
  blocked/               דף "האתר נחסם"
  rules/safesearch.json  חיפוש בטוח כפוי
  options/               הגדרות סינון טקסט, דיווחים, ייצוא/ייבוא
  content/content.js     מציאת תמונות, בקשת בדיקה, נעיצה, ביטול אישור
  newtab/                דף לשונית חדשה נקי
  content/main-world.js  פתיחת Shadow DOM והודעה עליו
  rules/*.json           כללי רשת (declarativeNetRequest)
  popup/                 חלון מצב + בחירת מצב (סינון / חסימה מלאה)
  vendor/  models/       ← נוצרים בבנייה, לא בגיט
scripts/
  fetch-assets.mjs       מעתיק MediaPipe מ-node_modules ומוריד מודלים
  check.mjs              בדיקת שלמות (--no-assets לדלג על קבצים שמורדים)
  package.mjs            zip ל-dist/
tests/                   node:test – לא דורש דפדפן או אינטרנט
tests/e2e/               כרום אמיתי + מודל מזויף + דף בדיקה מקומי (D22)
.github/workflows/build.yml
```

## המודלים

| קובץ בתוסף | מודל | מקור | רישיון |
|---|---|---|---|
| `models/object_detector.tflite` | EfficientDet-Lite0 float32, קלט 320×320, ‏COCO | MediaPipe (Hugging Face: litert-community) | Apache 2.0 |
| `models/face_detector.tflite` | BlazeFace short range | MediaPipe (Hugging Face: litert-community) | Apache 2.0 |

הכתובות המדויקות ב-`scripts/fetch-assets.mjs`, כולל כתובת גיבוי. הגרסה שהורדה בפועל נרשמת ב-`extension/vendor/ASSETS.json`.
