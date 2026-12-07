// מעלה את ה-zip של הגרסה לחנות התוספים של כרום ושולח אותה לבדיקה ולפרסום (Chrome Web Store API V2).
// שימוש: node scripts/publish-store.mjs dist/shomer-einayim-plus-X.Y.Z.zip
// משתני סביבה (סודות ב-GitHub): CWS_PUBLISHER_ID, CWS_EXTENSION_ID, ואחד משני סוגי הרשאה:
//   CWS_SERVICE_ACCOUNT_JSON (מפתח JSON של חשבון שירות; הדרך המומלצת), או
//   CWS_CLIENT_ID + CWS_CLIENT_SECRET + CWS_REFRESH_TOKEN (OAuth).
// CWS_CANCEL_PENDING=true: לבטל קודם גרסה שממתינה לבדיקה בחנות, כדי שהגרסה החדשה תחליף אותה.
import { readFileSync } from 'node:fs';
import { createSign } from 'node:crypto';

const env = (k) => (process.env[k] || '').trim();
const need = ['CWS_PUBLISHER_ID', 'CWS_EXTENSION_ID'].concat(
  env('CWS_SERVICE_ACCOUNT_JSON') ? [] : ['CWS_CLIENT_ID', 'CWS_CLIENT_SECRET', 'CWS_REFRESH_TOKEN']);
const missing = need.filter((k) => !env(k));
if (missing.length) {
  console.log('חסרים סודות של החנות (' + missing.join(', ') + '). מדלגים על ההעלאה לחנות. ההוראות: docs/STORE.md');
  process.exit(0);
}

const file = process.argv[2];
if (!file) throw new Error('usage: publish-store.mjs <zip>');
const base = `https://chromewebstore.googleapis.com/v2/publishers/${env('CWS_PUBLISHER_ID')}/items/${env('CWS_EXTENSION_ID')}`;
const uploadUrl = `https://chromewebstore.googleapis.com/upload/v2/publishers/${env('CWS_PUBLISHER_ID')}/items/${env('CWS_EXTENSION_ID')}:upload`;

async function call(url, opts = {}) {
  const res = await fetch(url, opts);
  const text = await res.text();
  let body;
  try { body = JSON.parse(text); } catch { body = { raw: text }; }
  if (!res.ok) throw new Error(`${opts.method || 'GET'} ${url.replace(/publishers\/[^/]+/, 'publishers/…')} -> ${res.status}: ${text}`);
  return body;
}

const SCOPE = 'https://www.googleapis.com/auth/chromewebstore';
const b64url = (x) => Buffer.from(x).toString('base64url');
let form;
if (env('CWS_SERVICE_ACCOUNT_JSON')) {
  const sa = JSON.parse(env('CWS_SERVICE_ACCOUNT_JSON'));
  const now = Math.floor(Date.now() / 1000);
  const unsigned = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' })) + '.' +
    b64url(JSON.stringify({ iss: sa.client_email, scope: SCOPE, aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 }));
  const sig = createSign('RSA-SHA256').update(unsigned).sign(sa.private_key).toString('base64url');
  form = { grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: unsigned + '.' + sig };
} else {
  form = { client_id: env('CWS_CLIENT_ID'), client_secret: env('CWS_CLIENT_SECRET'), refresh_token: env('CWS_REFRESH_TOKEN'), grant_type: 'refresh_token' };
}
const tok = await call('https://oauth2.googleapis.com/token', {
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams(form)
});
const auth = { Authorization: `Bearer ${tok.access_token}` };

const before = await call(`${base}:fetchStatus`, { headers: auth });
console.log('מצב בחנות לפני ההעלאה:', JSON.stringify(before));

if (env('CWS_CANCEL_PENDING') === 'true' && before.submittedItemRevisionStatus) {
  console.log('מבטל את הגרסה שממתינה לבדיקה…');
  await call(`${base}:cancelSubmission`, { method: 'POST', headers: auth });
}

console.log('מעלה', file);
let up = await call(uploadUrl, { method: 'POST', headers: { ...auth, 'Content-Type': 'application/zip' }, body: readFileSync(file) });
for (let i = 0; up.uploadState === 'IN_PROGRESS' && i < 60; i++) {
  await new Promise((r) => setTimeout(r, 5000));
  up = await call(`${base}:fetchStatus`, { headers: auth });
  up.uploadState = up.lastAsyncUploadState || up.uploadState;
}
console.log('תוצאת ההעלאה:', JSON.stringify(up));
if (up.uploadState !== 'SUCCEEDED') throw new Error('ההעלאה לחנות לא הצליחה: ' + up.uploadState);

const pub = await call(`${base}:publish`, { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: '{}' });
console.log('נשלח לבדיקה ולפרסום:', JSON.stringify(pub));
