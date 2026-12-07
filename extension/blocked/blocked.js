'use strict';
// דף החסימה (D31). הכתובת יכולה להגיע מקודדת (מהרקע) או גולמית (מכלל רשת: "...&u=<כתובת>").
const q = location.search;
const reason = new URLSearchParams(q).get('r') || '';
const i = q.indexOf('u=');
let url = i >= 0 ? q.slice(i + 2) : '';
if (/^https?%3A/i.test(url)) { try { url = decodeURIComponent(url); } catch (_) { /* ignore */ } }
let host = '';
try { host = new URL(url).hostname.replace(/^www\./, ''); } catch (_) { host = ''; }

const WHY = {
  'family-dns': 'האתר מסווג כאתר תוכן למבוגרים בשירות סינון משפחתי.',
  name: 'שם האתר מעיד שהוא מיועד לתוכן לא צנוע.',
  'block-list': 'האתר ברשימת החסימה האישית.',
  list: 'האתר נחסם בעבר (או נמצא ברשימת החסימה האישית).',
  search: 'החיפוש מכיל מילה שאינה מתאימה. אם זו שאלה תורנית או טעות, אפשר לדווח.'
};
const isSearch = reason === 'search';
if (isSearch) {
  // לא מציגים את מילות החיפוש עצמן
  document.title = 'החיפוש נחסם – שומר עיניים פלוס';
  document.getElementById('title').textContent = 'החיפוש נחסם';
  document.getElementById('host').textContent = host || '';
} else {
  document.getElementById('host').textContent = host || '(לא ידוע)';
}
document.getElementById('why').textContent = WHY[reason] || '';

document.getElementById('back').onclick = () => { if (history.length > 2) history.go(-2); else history.back(); };
document.getElementById('report').onclick = async (e) => {
  const btn = e.currentTarget;
  if (isSearch) {
    // דיווח על חיפוש ← לרשימת דיווחי הטקסט (אישור בהגדרות מוסיף ביטוי חריג), לא לרשימת האתרים
    const T = globalThis.__shomerText;
    const { textFilter } = await chrome.storage.local.get('textFilter');
    const query = T.searchQuery(url) || '';
    const d = T.decideQuery(query, T.compile(textFilter || T.DEFAULTS));
    const { textReports } = await chrome.storage.local.get({ textReports: [] });
    textReports.push({ t: Date.now(), host, group: 'search', cat: d.cat || '', term: d.term || '', snippet: query.slice(0, 300), status: 'pending' });
    await chrome.storage.local.set({ textReports: textReports.slice(-500) });
    btn.textContent = 'דווח ✓ (ממתין לבדיקה בהגדרות)';
    btn.disabled = true;
    return;
  }
  const { siteReports } = await chrome.storage.local.get({ siteReports: [] });
  siteReports.push({ t: Date.now(), host, url: url.slice(0, 300), reason, status: 'pending' });
  await chrome.storage.local.set({ siteReports: siteReports.slice(-500) });
  btn.textContent = 'דווח ✓ (ממתין לבדיקה בהגדרות)';
  btn.disabled = true;
};
