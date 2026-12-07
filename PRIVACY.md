# מדיניות פרטיות: שומר עיניים פלוס

עדכון אחרון: 6 בדצמבר 2026

שומר עיניים פלוס הוא תוסף חינמי בקוד פתוח לדפדפן כרום. הוא מסתיר תמונות, וידאו ופרסומות באתרים, ומציג רק תמונות שנבדקו במחשב שלך ונמצאו ללא דמויות אדם. כאן מפורט כל המידע שהתוסף משתמש בו, לאן הוא נשלח ומה נשמר.

## בקצרה
- **תמונות ותוכן של דפים לא נשלחים לשום שרת.** הבדיקה נעשית במחשב שלך, במודלים שנמצאים בתוך התוסף.
- **אין לתוסף שרת משלו.** אין חשבון, אין מעקב, אין סטטיסטיקות שימוש ואין פרסומות. המפתחים לא מקבלים שום מידע ממך.
- התוסף שולח החוצה שני דברים בלבד: **שם האתר** לשירות הסינון המשפחתי של Cloudflare, ו**בקשה לכתובת של נטפרי**, כדי לדעת אם החיבור שלך עובר דרך נטפרי. הפרטים למטה.
- המידע לא נמכר, לא מועבר לאחרים ולא משמש לשום מטרה מלבד הסינון.

## מה נשלח החוצה

### 1. שם האתר, לשירות הסינון המשפחתי של Cloudflare
כדי לחסום אתרים לא צנועים, כשאתה נכנס לאתר שעוד לא נבדק התוסף שואל את השירות `family.cloudflare-dns.com` אם האתר מסווג כאתר למבוגרים. השאלה היא שאילתת DNS מוצפנת (HTTPS).
- **נשלח רק שם האתר** (למשל `example.com`), לפעמים גם הדומיין הראשי שלו. הכתובת המלאה, תוכן הדף, עוגיות ופרטים מזהים לא נשלחים. זה אותו מידע שספק האינטרנט שלך רואה בכל גלישה רגילה.
- התשובה נשמרת במחשב שלך לשבוע (או לחודש, אם האתר נחסם), כדי לא לשאול שוב על אותו אתר.
- השירות המשפחתי הוא חלק משירות ה-DNS הציבורי של Cloudflare (1.1.1.1). התחייבויות הפרטיות של Cloudflare לשירות הזה מפורטות [כאן](https://developers.cloudflare.com/1.1.1.1/privacy/public-dns-resolver/).

### 2. בקשה לנטפרי
כשהחיבור שלך עובר דרך נטפרי, התוסף משהה את הסינון שלו, כי נטפרי כבר מסנן. כדי לזהות את זה, התוסף פונה מדי כמה שניות בזמן גלישה, ובכל מקרה פעם בדקה, לכתובת `api.internal.netfree.link/isnew`. הבקשה לא מכילה שום מידע עליך או על הדפים שאתה גולש בהם, והיא נשלחת בלי עוגיות. מחוץ לנטפרי הכתובת הזו בכלל לא קיימת, והבקשה נכשלת בלי להגיע לשום שרת.

### 3. הורדת התמונות מהאתר שבו הן נמצאות
כדי לבדוק תמונה, התוסף מוריד אותה מאותה כתובת שהדף עצמו ביקש. זו אותה בקשה שהדפדפן היה שולח בכל מקרה, לאותו אתר. שום צד שלישי לא מקבל אותה.

## מה נשמר במחשב שלך בלבד
כל המידע הבא נשמר באחסון המקומי של התוסף בדפדפן, לא יוצא מהמחשב ונמחק כשמסירים את התוסף:
- **הגדרות:** מצב סינון, דרגת חסימה, הגדרות נטפרי ו-Gmail.
- **מטמון של בדיקות תמונה:** טביעה (hash) של כל תמונה שנבדקה, ולצידה ההכרעה וציוני הזיהוי, כדי לא לבדוק אותה שוב. התמונות עצמן לא נשמרות.
- **מטמון של בדיקות אתרים:** שמות אתרים וההכרעה לגביהם (מותר או חסום).
- **אתרי ציורים:** שמות אתרים שהתוסף זיהה כאתרים עם הרבה ציורים, כדי לבדוק בהם כל תמונה גם במודל הציורים. נשמר ל-90 יום.
- **דיווחים שלך:** תמונות שדיווחת שהיו צריכות להיחסם (כתובת התמונה וטביעה שלה), ודיווחים שלך על טקסט שהוסתר בטעות (כתובת הדף וקטע מהטקסט).

התוסף לא שומר יומן של הדפים שבהם גלשת או של מה שהוסתר בהם.

## הרשאות
התוסף מבקש גישה לכל האתרים, כי עליו לסנן תמונות בכל אתר. הוא משתמש בגישה הזו רק לסינון, כמתואר כאן.

## שינויים
שינויים במדיניות יפורסמו בקובץ הזה ב[מאגר הקוד](https://github.com/leveitavotam/shomer-einayim-plus). כל היסטוריית השינויים גלויה שם.

## יצירת קשר
שאלות ודיווחים: [פתיחת Issue במאגר](https://github.com/leveitavotam/shomer-einayim-plus/issues).

---

# Privacy Policy: Shomer Einayim Plus

Last updated: December 6, 2026

Shomer Einayim Plus is a free, open-source Chrome extension. It hides images, video and ads on websites and shows only images that were checked on your own computer and found to contain no human figures. This policy lists all data the extension uses, where it goes and what is stored.

## Summary
- **Images and page content are never sent to any server.** Checking is done on your computer, with models bundled inside the extension.
- **The extension has no server of its own.** No account, no tracking, no analytics, no ads. The developers receive no data from you.
- The extension sends only two things out: **a website's hostname** to Cloudflare's family filtering service, and **a request to a NetFree address** to tell whether your connection goes through NetFree. Details below.
- Data is not sold, not transferred to others and not used for any purpose other than filtering.

## What is sent out

### 1. Website hostname, to Cloudflare's family DNS
To block adult websites, when you visit a site that has not been checked yet, the extension asks `family.cloudflare-dns.com` whether it is classified as adult content. The query is an encrypted DNS-over-HTTPS query.
- **Only the hostname is sent** (e.g. `example.com`), sometimes also its parent domain. No full URL, page content, cookies or identifiers are sent. This is the same information your internet provider sees on every normal visit.
- The answer is cached on your computer for a week (a month for blocked sites), so the same site is not queried again.
- The family service is part of Cloudflare's public DNS resolver (1.1.1.1). Cloudflare's privacy commitments for it are described [here](https://developers.cloudflare.com/1.1.1.1/privacy/public-dns-resolver/).

### 2. A request to NetFree
When your connection goes through the NetFree filtering service, the extension pauses its own filtering, because NetFree already filters. To detect this, while you browse it requests `api.internal.netfree.link/isnew` every few seconds, and in any case once a minute. The request contains no information about you or the pages you visit and is sent without cookies. Outside NetFree this address does not exist and the request fails without reaching any server.

### 3. Downloading images from their own website
To check an image, the extension downloads it from the same address the page itself requested. This is the same request the browser would make anyway, to the same website. No third party receives it.

## What is stored on your computer only
All of the following is kept in the extension's local browser storage, never leaves your computer and is deleted when the extension is removed:
- **Settings:** filtering mode, blocking level, NetFree and Gmail settings.
- **Image check cache:** a hash of each checked image with its decision and detection scores, to avoid re-checking it. The images themselves are not stored.
- **Website check cache:** hostnames and their decision (allowed or blocked).
- **Art sites:** hostnames the extension detected as having many paintings, so that every image there is also checked by the artwork model. Kept for 90 days.
- **Your reports:** images you reported as should-have-been-blocked (image address and hash), and your reports of text hidden by mistake (page address and a text excerpt).

The extension keeps no log of the pages you visit or of what was hidden on them.

## Permissions
The extension requests access to all websites because it must filter images on every site. It uses this access only for filtering, as described here.

## Changes
Changes to this policy will be published in this file in the [source repository](https://github.com/leveitavotam/shomer-einayim-plus), where the full change history is public.

## Contact
Questions and reports: [open an issue in the repository](https://github.com/leveitavotam/shomer-einayim-plus/issues).
