# אימון המודל שלנו (Kaggle)

התוכנית המלאה: [docs/MODEL_PLAN.md](../docs/MODEL_PLAN.md).

## גרסה 0: `v0/train_v0.ipynb`
- **מה היא עושה:** COCO (צילומים) + איורים מוויקישיתוף, עם CLIP ViT-L/14 כמורה ← אימון MobileNetV3 ← סף שתופס 99% ← ייצוא ONNX.
- **קוד המקור:** `v0/train_v0.py` (המחברת נוצרת ממנו: `python tools/py2ipynb.py training/v0/train_v0.py training/v0/train_v0.ipynb`).
- **פלט:** `/kaggle/working/model-v0/` (מודל ONNX, משקלים, מדדים, יומן), ואם הוגדר הסוד, גם ענף `model-v0` במאגר הפרטי. **בלי תמונות.**
- **זמן משוער:** כשעה של GPU.

## גרסה 1: `v1/train_v1.ipynb` (הנוכחית)
- **מה השתנה:** ראו את הפתיח של `v1/train_v1.py` ואת "תוצאות v0" ב-`docs/MODEL_PLAN.md`.
- **פלט:** ענף `model-v1` במאגר הפרטי, ובנוסף ענף `train-cache` עם רשימת קבצי ויקישיתוף וציוני המורה. **בלי תמונות.**
- **זמן משוער:** כשעתיים של GPU בפעם הראשונה. בסבבים הבאים פחות, כי החיפוש וציוני המורה נלקחים מהמטמון.
- **השוואה אחרי האימון:** `bench.yml` עם `model_branch=model-v1`.

## הרצת גרסה חדשה (כשכבר יש מחברת ב-Kaggle)
1. במחברת הקיימת: **File ← Import Notebook ← Link**, ולהדביק את הקישור לגרסה החדשה, למשל:
   `https://raw.githubusercontent.com/leveitavotam/shomer-einayim-plus/main/training/v1/train_v1.ipynb`
2. לוודא שבצד ימין עדיין מחוברים COCO, ה-GPU, האינטרנט והסוד `REPORTS_TOKEN`.
3. **Save Version ← Save & Run All (Commit) ← Save**.

## הרצה ב-Kaggle (בפעם הראשונה)
1. **מפתח לגיטהאב (פעם אחת):** ליצור מפתח fine-grained **חדש**, באותו אופן כמו `REPORTS_TOKEN`: שם `shomer-kaggle`, מאגר `shomer-einayim-reports` בלבד, Contents: Read and write.
2. **ייבוא המחברת:** ב-Kaggle: **Create ← New Notebook**, ואז **File ← Import Notebook**, ובלשונית **Link** להדביק:
   `https://raw.githubusercontent.com/leveitavotam/shomer-einayim-plus/main/training/v0/train_v0.ipynb`
3. **צירוף COCO:** בחלונית הימנית **Add Input**, לחפש `coco-2017-dataset` (של awsaf49), ואז **Add**.
4. **הגדרות:** **Settings ← Accelerator ← GPU T4 x2** (או P100). לוודא ש-**Internet** פועל.
5. **הסוד:** **Add-ons ← Secrets ← Add Secret**: שם `REPORTS_TOKEN`, ערך = המפתח מסעיף 1. לסמן אותו למחברת הזו.
6. **הרצה:** **Save Version ← Save & Run All (Commit) ← Save**. אפשר לסגור את הדפדפן.
7. בסוף ההרצה: בגרסה השמורה, בלשונית **Output**, יש את `model-v0`. אם הסוד הוגדר, הכול כבר גם במאגר הפרטי.

**לא לשתף את המחברת** (לא ללחוץ Make Public) ולא לשלוח את המפתח בשיחה.
