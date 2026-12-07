# הנחיות לסוכן AI שעובד על הפרויקט

## מה זה
**שומר עיניים פלוס**: תוסף לכרום (Manifest V3) שמסתיר את כל התמונות באתרים ומציג רק תמונות שנבדקו **במחשב המשתמש** ונמצאו ללא דמות אדם. בהמשך (שלב 2): גם תמונות שכל הדמויות בהן גברים בוודאות גבוהה. המטרה של בעל הפרויקט: שלא תהיה שום אפשרות לראות בדפדפן תמונה של אישה, כולל בפרסומות. כל האתרים נשארים פתוחים.

## לפני שמתחילים
קרא לפי הסדר:
0. `docs/HANDOFF.md`: תמונת המצב האחרונה, הצעות פתוחות ומה בעל הפרויקט אמור לעשות. **התחל כאן.**
1. `docs/DECISIONS.md`: למה הדברים בנויים כך. **אל תשנה החלטה בלי לשאול את בעל הפרויקט.**
2. `docs/ROADMAP.md`: איפה אנחנו עומדים.
3. `docs/ARCHITECTURE.md`: מבנה הקוד.
4. `docs/KNOWN_GAPS.md`: פרצות ידועות.

## כללי ברזל
1. **חסום אלא אם אושר (fail-closed).** אסור להוסיף מסלול שבו שגיאה, timeout, חוסר תשובה או סוג תוכן לא מוכר גורמים להצגה. בכל ספק: חסימה.
2. **רק מודלים חינמיים, פתוחים, שרצים מקומית.** לא שירותי AI בתשלום, לא שליחת תמונות לשרת. לבדוק רישיון (Apache/MIT/BSD בסדר; AGPL לא).
3. **מה שמוצג = מה שנבדק.** תמונה מאושרת מוצגת מה-dataUrl של הבייטים שנבדקו (נעיצה), לא מהכתובת המקורית.
4. `content/hide.css` ו-`SHADOW_CSS` ב-`content/content.js` חייבים להיות זהים (יש בדיקה ב-`tests/policy.test.mjs`).
5. כל החלטה חדשה ← `docs/DECISIONS.md`. כל פרצה חדשה שמתגלה ← `docs/KNOWN_GAPS.md`. בסוף כל עבודה ← עדכון `docs/ROADMAP.md`.
6. מתקשרים עם בעל הפרויקט **בעברית**. תיעוד בעברית; הערות קוד בעברית או באנגלית.
7. **עדכונים בזמן עבודה ארוכה (בקשת בעל הפרויקט):** לא לעצור כדי לעדכן, אבל לשלוח **הודעת עדכון קצרה בעברית** (כלי SendUserMessage, שלא עוצר את העבודה) בכל אבן דרך: התחלת שלב, סיום שלב, לפני המתנה ארוכה (למשל "הבודק רץ, כ-20 דקות"), וכשמגיעות תוצאות. להחזיק גם רשימת משימות בעברית (TaskCreate/TaskUpdate).
8. **לא לכתוב שמשהו נעשה לפני שהוא באמת נעשה.**

## סביבה ובנייה
- בסביבת העבודה של הסוכן **אין בדרך כלל גישה לאינטרנט** (npm install והורדות נכשלים). זה בסדר: ההורדות (MediaPipe, מודלים) נעשות ב-GitHub Actions (`.github/workflows/build.yml`) דרך `scripts/fetch-assets.mjs`.
- מה שאפשר להריץ מקומית בלי אינטרנט:
  - `npm test`: בדיקות יחידה ל-`extension/lib/*`
  - `node scripts/check.mjs --no-assets`: שלמות ה-manifest
  - `node --check <file>`: תחביר
- **בדיקה מקצה לקצה** (`tests/e2e/`): טוענת את התוסף בכרום headless עם מודל מזויף (D22). אם בסביבה יש Chrome for Testing ו-playwright-core (למשל `/opt/npm-tools/node_modules/playwright-core`), אפשר להריץ: `node tests/e2e/run.mjs --playwright=<path> --chrome=$(which google-chrome) --shot=/tmp/e2e.png`. **להריץ לפני כל push שנוגע ב-content/offscreen/background**, ולהסתכל בצילום המסך.
- **בודק אתרים אוטומטי** (D23, D26): ה-workflow רץ **במאגר הציבורי**, והתוצאות נכתבות **רק** למאגר הפרטי `leveitavotam/shomer-einayim-reports` (לחבר אותו לסשן כדי לקרוא). הפעלה: `gh api -X POST repos/leveitavotam/shomer-einayim-plus/actions/workflows/site-test.yml/dispatches -f ref=main -f 'inputs[sites]=url1 url2'` (בלי sites = `sites.txt` שבמאגר הפרטי). התוצאות: במאגר הפרטי `git fetch --depth 1 origin +results:refs/remotes/origin/results`, ואז `summary.md`, `report.json`, `shots/`. **לעולם לא להוסיף artifacts או להדפיס ביומן הציבורי תוכן מעבר למספרים.** לקרוא את `summary.md` ולהסתכל בצילומים. **"חשד לפספוס" = עדיפות עליונה.** כל ריצה לוקחת כ-20 דקות.
- **ניתוח חסימות שגויות** (D37): הבודק תמיד רץ במצב אבחון, וכל זיהוי נרשם ב-`report.json` (`det`, `pmax`, `fmax`). `python tools/site-test/analyze-fp.py report.json` בוחן כללים בתנאי של "אין פספוס חדש". פספוס שנמצא ← להוסיף ל-`regress.txt` במאגר הפרטי (`כתובת רוחב גובה`), והוא ייבדק בכל הרצה.
- **השוואת מודלים** (`bench.yml`): הקלט `only` (למשל `mediapipe,tinyclip`) מריץ רק חלק מהמודלים. הרצה מלאה של כולם יחד הפילה בעבר את המכונה.
- **אימון המודל שלנו** (`training/`, `docs/MODEL_PLAN.md`): רץ ב-Kaggle בחשבון של בעל הפרויקט (הסוכן לא יכול להריץ שם). הקוד נכתב כ-`.py` עם תאי `# %%` ומומר למחברת עם `python tools/py2ipynb.py`. **לשמור את שניהם בגיט.** המודל המאומן נשמר בענף `model-vN` במאגר הפרטי, ו-`bench.yml` (קלט `model_branch`) משווה אותו לשאר המודלים.
- את הבדיקה הסופית של דיוק המודלים האמיתיים בכרום אמיתי עושה בעל הפרויקט: הוא מתקין מה-Artifact של Actions (ראו README) ומדווח. רשימת הבדיקות: `docs/TESTING.md`.
- אחרי push: לבדוק שהריצה ב-Actions הצליחה (`gh run list -R leveitavotam/shomer-einayim-plus`).
- `extension/vendor/` ו-`extension/models/` נוצרים בבנייה ולא נשמרים בגיט.

## מוסכמות
- JavaScript נקי, בלי שלב build/bundler לקוד של התוסף. `background.js`, `offscreen.js`, `lib/*` הם ES modules; `content/*.js` הם סקריפטים רגילים (IIFE).
- גרסה: `extension/manifest.json` ו-`package.json` מתעדכנים יחד, **אוטומטית** בפרסום רשמי (D70). לא להעלות גרסה ידנית.
- פרסום: רשמי (עולה לחנות) = `build.yml` עם `inputs[publish]=official`; ריליס בדיקה (Pre-release, בלי חנות) = `inputs[publish]=test`. פרטים ב-D70.
- כל הספים ב-`extension/lib/policy.js`.
