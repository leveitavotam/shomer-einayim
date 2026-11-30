import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const ctx = vm.createContext({});
vm.runInContext(readFileSync(new URL('../extension/content/textfilter-lib.js', import.meta.url), 'utf8'), ctx);
const T = ctx.__shomerText;
const C = T.compile(T.DEFAULTS);

test('site groups', () => {
  assert.equal(T.siteGroup('www.ynet.co.il', C.sites), 'general');
  assert.equal(T.siteGroup('m.kikar.co.il', C.sites), 'haredi');
  assert.equal(T.siteGroup('www.sefaria.org.il', C.sites), 'torah');
  assert.equal(T.siteGroup('example.com', C.sites), 'other');
});

test('news report is hidden, with Hebrew prefixes', () => {
  for (const text of ['נעצר חשוד באונס של צעירה בתל אביב', 'המשטרה חוקרת תלונה על תקיפה מינית', 'והאנס נעצר אמש', 'כתב אישום בגין מעשים מגונים']) {
    const d = T.decide(text, 'www.ynet.co.il', C);
    assert.equal(d.action, 'hide', text);
    assert.equal(d.cat, 'פשיעה מינית');
  }
});

test('no false match inside longer words', () => {
  assert.equal(T.decide('האנסמבל הופיע אמש בתל אביב', 'ynet.co.il', C).action, 'none');
  assert.equal(T.decide('מזג האוויר יהיה נאה', 'ynet.co.il', C).action, 'none');
});

test('Mishna / halachic usage is exempt', () => {
  assert.equal(T.decide('פרק שלישי: האונס והמפתה', 'ynet.co.il', C).action, 'exempt');
  assert.equal(T.decide('אם לא בא לידי כך אלא באונס, פטור', 'kikar.co.il', C).action, 'exempt');
  const mishna = 'תנן: אלו נערות שיש להן קנס. אמר רבי, מאי טעמא? תא שמע. עיין רש"י ותוספות, כתובות דף כט ע"א, אונס';
  const d = T.decide(mishna, 'kikar.co.il', C);
  assert.equal(d.action, 'exempt');
  assert.equal(d.why, 'torah-style');
  assert.equal(T.decide('נעצר חשוד באונס', 'www.sefaria.org.il', C).action, 'exempt');
});

test('strict list only on general news sites', () => {
  const text = 'רשת זנות נחשפה בדרום';
  assert.equal(T.decide(text, 'www.ynet.co.il', C).action, 'hide');
  assert.equal(T.decide(text, 'kikar.co.il', C).action, 'none');
});

test('merge on import unions lists without duplicates', () => {
  const m = T.mergeSettings(T.DEFAULTS, { exceptions: ['באונס', 'ביטוי חדש'], sites: { torah: ['example.org'] } });
  assert.equal(m.exceptions.filter((x) => x === 'באונס').length, 1);
  assert.ok(m.exceptions.includes('ביטוי חדש'));
  assert.ok(m.sites.torah.includes('example.org') && m.sites.torah.includes('sefaria.org'));
});

// D33: "מין" ו"מיני" בלי צורך בצירוף מהרשימה, לפי ההקשר
test('ambiguous "מין"/"מיני": sexual sense is hidden without a listed phrase', () => {
  for (const text of ['סרטון מין הופץ ברשת החברתית', 'תיירות מין בתאילנד נחשפה בתחקיר', 'שערוריית מין בכנסת',
    'הוא נחשד בקשרי מין עם עובדת', 'פרסום תוכן מיני ברשת', 'ניצול מיני של קטינים', 'עבירות מין חמורות',
    'הנושא: מין בתשלום ברחובות העיר', 'המורה דיברה על מין בכיתה', 'ההטרדה המינית נמשכה שנים', 'שיח על מיניות בבתי הספר']) {
    for (const host of ['www.ynet.co.il', 'kikar.co.il', 'example.com']) {
      const d = T.decide(text, host, C);
      assert.equal(d.action, 'hide', `${host}: ${text}`);
    }
  }
});

test('ambiguous "מין"/"מיני": kind / species / heretic / gender are not hidden', () => {
  for (const text of [
    'המחלוקת אם כוי מין חיה הוא או מין בהמה',
    'כוי בריה בפני עצמה, ספק מין חיה ספק מין בהמה',
    'מין במינו לא בטיל',
    'עירב מין בשאינו מינו',
    'מכל מין ומין הביאו',
    'מין זה של ציפור נדיר מאוד',
    'חוקרים גילו מין חדש של צפרדע באמזונס',
    'ספר תורה שכתבו מין ישרף',
    'המין והאפיקורס אין להם חלק',
    'כמין גם היה עשוי',
    'בחנות יש כל מיני מוצרים',
    'מיני מאכלים הוגשו בסעודה',
    'בשולחן היו מיני מתיקה ופירות',
    'נפתח מיני-מרקט חדש בשכונה',
    'מיני מרקט בפינת הרחוב',
    'ארבעת המינים נמכרו בשוק',
    'שוויון ללא הבדל דת, גזע ומין',
    'אסור להפלות על רקע מין או גיל']) {
    const d = T.decide(text, 'www.ynet.co.il', C);
    assert.equal(d.action, 'none', `${text} → ${JSON.stringify(d)}`);
  }
});

test('ambiguous words: Talmud passage with "מין" stays exempt by Torah style', () => {
  const t = 'תנן: כוי, רבי אליעזר אומר: מין הוא. אמר רב, מאי טעמא? תא שמע. עיין רש"י ותוספות, חולין דף עט ע"ב';
  assert.notEqual(T.decide(t, 'kikar.co.il', C).action, 'hide');
});

test('ambiguous "מין": kind-sense earlier in the text does not cover a sexual use later', () => {
  const t = 'בחנות יש כל מיני מוצרים. בנוסף, נחשף סרטון מין שצולם במקום';
  assert.equal(T.decide(t, 'www.ynet.co.il', C).action, 'hide');
  assert.equal(T.decide('מין זה לא נושא לשיחה בכיתה, אמרה המורה', 'example.com', C).action, 'hide');
});
