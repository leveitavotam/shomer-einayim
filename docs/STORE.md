# חנות התוספים של כרום: תשובות מוכנות לטופס

המסמך מרכז את כל מה שצריך להדביק בלוח הבקרה של המפתח (Chrome Web Store Developer Dashboard). התשובות כתובות באנגלית, כי הבודקים בחנות קוראים אנגלית. הן נכונות לגרסה 0.12.9. בכל שינוי הרשאות או שינוי בשליחת מידע, צריך לעדכן גם את המסמך הזה וגם את [PRIVACY.md](../PRIVACY.md).

## העלאה אוטומטית מ-GitHub (D69)
כל ריליס רגיל (לא Pre-release) עולה לחנות ונשלח לבדיקה ולפרסום. ההרשאה היא דרך חשבון שירות (Service Account) של Google Cloud. צריך להגדיר פעם אחת שלושה סודות במאגר: **Settings ← Secrets and variables ← Actions ← New repository secret**.

1. **פרויקט ב-Google Cloud** (console.cloud.google.com), באותו חשבון גוגל של החנות: ליצור פרויקט, לחפש **Chrome Web Store API** וללחוץ Enable.
2. **חשבון שירות:** IAM & Admin ← Service Accounts ← Create service account. מספיק שם, ובלי תפקידים. בחשבון שנוצר: Keys ← Add key ← Create new key ← JSON. הקובץ יורד למחשב. את כל התוכן שלו מדביקים בסוד **`CWS_SERVICE_ACCOUNT_JSON`**.
3. **חיבור לחנות:** בלוח הבקרה של החנות, תחת **Account**, בסעיף Service accounts, מוסיפים את המייל של חשבון השירות (`...@...iam.gserviceaccount.com`) ושומרים. אפשר רק חשבון שירות אחד לכל מפרסם.
4. **`CWS_PUBLISHER_ID`**: באותו עמוד Account, בשדה Publisher ID.
5. **`CWS_EXTENSION_ID`**: מזהה התוסף (32 אותיות), מופיע בלוח הבקרה ליד שם התוסף.

(חלופה: אפשר להשתמש גם ב-OAuth, עם הסודות `CWS_CLIENT_ID`, `CWS_CLIENT_SECRET` ו-`CWS_REFRESH_TOKEN`. ההוראות נמצאות בתיעוד של גוגל, "Use the Chrome Web Store API".)

**שני מסלולים (D70):** ב-GitHub נכנסים ל-**Actions ← build ← Run workflow**, ובוחרים בשדה **publish**:
- **official** (פרסום רשמי): מספר הגרסה עולה לבד (ברירת מחדל: הספרה האחרונה, למשל 0.12.9 ← 0.12.10; בשדה bump אפשר לבחור minor או major), נוצר Release רגיל, והגרסה עולה לחנות. אם גרסה קודמת עדיין בבדיקה בחנות, היא מוחלפת בחדשה (אפשר לבטל את הסימון store_replace_pending). הערות הגרסה נלקחות מ-`docs/releases/vX.Y.Z.md` אם יש קובץ כזה, ומתווספת אליהן רשימת השינויים שגיטהאב מפיק לבד.
- **test** (ריליס בדיקה): נוצר Pre-release עם zip להתקנה ידנית. לא נוגע בחנות ולא במספר הגרסה.

אותו דבר בלי לחיצות: קומיט על main עם `[release]` בהודעה (פרסום רשמי) או `[test-release]` (בדיקה).

בלוג של השלב Chrome Web Store רואים את המצב בחנות לפני ההעלאה ואת התשובה. החנות מפרסמת לבד אחרי שהבדיקה עוברת.

## לשונית Privacy practices

### Single purpose
```
Shomer Einayim Plus keeps the browser free of immodest images. It hides all images, video and ads on websites by default and shows only images that were checked locally on the user's computer and found to contain no human figures. Related protections serve the same purpose: blocking adult websites and searches, forcing safe search, and hiding news items on sensitive topics. When the connection already goes through the NetFree filter, the extension pauses itself.
```

### Permission justification
| הרשאה | טקסט להדבקה |
|---|---|
| `declarativeNetRequest` | `Blocks page image and ad requests before they load, and forces safe search on search engines. Images are shown only after the extension checks them.` |
| `offscreen` | `Runs the bundled image-detection models (MediaPipe / ONNX, WebAssembly) in an offscreen document, which service workers cannot do.` |
| `scripting` | `Injects the hiding stylesheet and the filtering content scripts into pages, including tabs that were already open when the extension was installed.` |
| `webNavigation` | `Applies the hiding layer at the start of each navigation and checks the destination site and search queries before the page is shown.` |
| `storage` | `Stores settings, a local cache of image and site decisions, and the user's own reports. Nothing is synced or sent anywhere.` |
| `privacy` | `Turns off address-bar search suggestions, which can show images and unfiltered content. The setting is restored when the extension is removed or paused.` |
| `search` | `The extension's clean new tab page has a search box; it sends the query to the user's default search engine.` |
| `contextMenus` | `Adds a right-click item for reporting an image that should have been blocked. The report is stored locally.` |
| `alarms` | `Periodically checks whether the connection goes through the NetFree filter, so the extension can pause or resume itself.` |
| Host permission `<all_urls>` | `The extension must hide and check images on every website the user visits. Images are checked locally and never sent to any server.` |

### Are you using remote code?
לבחור **No, I am not using Remote code**. כל קובצי ה-JavaScript וה-WebAssembly, וגם המודלים, נכנסים לחבילה בזמן הבנייה. בזמן ריצה התוסף לא טוען קוד מבחוץ.

### Data usage
החנות מחייבת לסמן גם מידע שמעובד רק במחשב, ולא רק מידע שנשלח החוצה. לכן לסמן:
- **Web history**: שמות אתרים נשלחים ל-Cloudflare לבדיקת חסימה, ומטמון של שמות האתרים (וגם רשימת אתרי הציורים) נשמר במחשב.
- **Website content**: תמונות וטקסט של דפים נבדקים במחשב. קטע מטקסט נשמר רק כשהמשתמש מדווח בעצמו על הסתרה שגויה.

לא לסמן את שאר הסוגים (מידע אישי, בריאות, כספים, אימות, תקשורת אישית, מיקום, פעילות משתמש). התוסף לא נוגע בהם.

לסמן את **שלוש ההצהרות**: המידע לא נמכר, לא משמש למטרה שאינה קשורה לתוסף, ולא משמש לבדיקת אשראי.

### Privacy policy URL
```
https://github.com/leveitavotam/shomer-einayim-plus/blob/main/PRIVACY.md
```

## לשונית Store listing

### תיאור מפורט (הצעה)
המדיניות של החנות דורשת ששליחת שמות אתרים תתואר בבולט גם בעמוד התוסף, ולא רק במדיניות הפרטיות. לכן התיאור מזכיר אותה במפורש.

```
שומר עיניים פלוס מסתיר את כל התמונות באתרים, ומציג רק תמונות שנבדקו במחשב שלך ונמצאו ללא דמויות אדם. כל האתרים נשארים פתוחים.

• תמונות: כל תמונה מוסתרת עד שנבדקה. הבדיקה נעשית במחשב שלך, ושום תמונה לא נשלחת לשום מקום.
• וידאו, אנימציות ופרסומות: חסומים.
• אתרים וחיפושים: אתרים למבוגרים וחיפושים לא צנועים נחסמים, וחיפוש בטוח מופעל במנועי החיפוש. כדי לזהות אתר למבוגרים, שם האתר בלבד (בלי הכתובת המלאה ובלי התוכן) נשלח לשירות הסינון המשפחתי של Cloudflare.
• כתבות: ידיעות בנושאים רגישים מוסתרות.
• נטפרי: כשהחיבור עובר דרך נטפרי, התוסף משהה את עצמו וחוזר לפעול לבד כשיוצאים מנטפרי.

חינמי, בקוד פתוח (רישיון MIT), בלי חשבון, בלי מעקב ובלי פרסומות.
קוד המקור: https://github.com/leveitavotam/shomer-einayim-plus

Shomer Einayim Plus hides all images on websites and shows only images checked on your own computer and found to contain no human figures. Video, animations and ads are blocked. Adult websites and searches are blocked and safe search is enforced; to detect adult websites, only the site's hostname is sent to Cloudflare's family DNS service. No images or page content ever leave your computer. Free and open source (MIT), no account, no tracking, no ads.
```

## מה לצפות בבדיקה
- הרשאה לכל האתרים, יחד עם `privacy` ו-`webNavigation`, מובילה בדרך כלל לבדיקה ידנית מעמיקה שיכולה לקחת כמה ימים ויותר.
- כשמעלים גרסה חדשה בזמן שגרסה קודמת עדיין בבדיקה, אפשר לבטל את הבקשה הקודמת ולשלוח את החדשה. הבדיקה מתחילה מחדש.
- אם הבקשה נדחית, במכתב הדחייה מופיע שם ההפרה (צבע ויסוד, למשל Purple Potassium). לשלוח לסוכן את הקוד ואת הנימוק.
