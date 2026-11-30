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
