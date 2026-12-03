import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const ctx = vm.createContext({ URL, URLSearchParams });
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

// D34: חסימת חיפושים ורשימה מחמירה במנועי חיפוש
test('search engines: group, query extraction', () => {
  for (const h of ['www.google.com', 'www.google.co.il', 'bing.com', 'duckduckgo.com', 'm.youtube.com']) assert.equal(T.siteGroup(h, C.sites), 'search', h);
  assert.equal(T.siteGroup('google.evil.com', C.sites), 'other');
  assert.equal(T.searchQuery('https://www.google.com/search?q=%D7%A4%D7%95%D7%A8%D7%A0%D7%95&safe=active'), 'פורנו');
  assert.equal(T.searchQuery('https://www.youtube.com/results?search_query=abc'), 'abc');
  assert.equal(T.searchQuery('https://duckduckgo.com/?q=hello+world&kp=1'), 'hello world');
  assert.equal(T.searchQuery('https://www.google.com/maps'), null);
  assert.equal(T.searchQuery('https://example.com/search?q=porn'), null);
});

test('search queries: explicit words blocked, Torah and ordinary questions allowed', () => {
  for (const q of ['פורנו', 'סרטי סקס', 'Porn videos', 'XXX', 'סרטון מין', 'מין', 'אונס', 'pornhub', 'nude photos', 'בחורות סקסיות'])
    assert.equal(T.decideQuery(q, C).action, 'hide', q);
  for (const q of ['האונס והמפתה', 'אלא באונס פטור', 'כל מיני מאכלים', 'ארבעת המינים', 'כוי מין חיה או מין בהמה', 'Essex county',
    'Sussex weather', 'מזג אוויר בירושלים', 'unisex shoes', 'מין במינו לא בטיל'])
    assert.notEqual(T.decideQuery(q, C).action, 'hide', q);
});

test('English words are whole-word and case-insensitive on strict sites', () => {
  assert.equal(T.decide('Watch PORN online', 'www.ynet.co.il', C).action, 'hide');
  assert.equal(T.decide('Middlesex University report', 'www.ynet.co.il', C).action, 'none');
  assert.equal(T.decide('sexton of the church', 'www.ynet.co.il', C).action, 'none');
  // באתר רגיל (לא חדשות כלליות ולא מנוע חיפוש) הרשימה המחמירה לא פועלת
  assert.equal(T.decide('Watch PORN online', 'example.com', C).action, 'none');
});

test('built-in words stay active independently of personal settings and imports', () => {
  const legacy = {
    ...T.DEFAULTS,
    words: {
      regular: { 'פשיעה מינית': ['אונס', 'ביטוי אישי לבדיקה'] },
      strict: { 'תוכן מיני (אנגלית)': [' PORN '] }
    }
  };
  const personal = T.personalSettings(legacy);
  assert.equal(JSON.stringify(personal.words), JSON.stringify({
    regular: { 'פשיעה מינית': ['ביטוי אישי לבדיקה'] },
    strict: {}
  }));
  const compiled = T.compile(T.mergeSettings(personal, T.DEFAULTS));
  assert.equal(T.decide('נעצר חשוד באונס', 'example.com', compiled).action, 'hide');
  assert.equal(T.decide('זה ביטוי אישי לבדיקה', 'example.com', compiled).action, 'hide');
  assert.equal(T.decideQuery('porn', compiled).action, 'hide');
});

test('modeling terms are blocked in visual or fashion contexts, preserving neutral text and exceptions', () => {
  for (const text of ['הדוגמניות השתתפו בצילומי אופנה', 'קמפיין חדש עם דוגמנית מפורסמת', 'התמונות של הדוגמנים פורסמו', 'תצוגת דוגמנות הערב']) {
    assert.equal(T.decide(text, 'example.com', C).action, 'hide', text);
  }
  for (const text of ['דוגמאות למבחן במתמטיקה', 'מחקר על תנאי העסקה של דוגמניות', 'צילומים מהטיול. בדיון עסקו בזכויות דוגמניות']) {
    assert.equal(T.decide(text, 'example.com', C).action, 'none', text);
  }
  assert.equal(T.decideQuery('דוגמניות', C).action, 'hide');
  assert.equal(T.decideQuery('זכויות דוגמניות', C).action, 'none');
  const exceptions = T.compile({ ...T.DEFAULTS, exceptions: ['דוגמניות בצילומי אופנה במסגרת המחקר'] });
  assert.equal(T.decide('דוגמניות בצילומי אופנה במסגרת המחקר', 'example.com', exceptions).action, 'exempt');
});
