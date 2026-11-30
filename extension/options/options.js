'use strict';
// דף ההגדרות של סינון הטקסט: רשימות, דיווחים, ייצוא/ייבוא (D30).
const T = globalThis.__shomerText;
const $ = (id) => document.getElementById(id);
const clone = (o) => JSON.parse(JSON.stringify(o));

let settings = clone(T.DEFAULTS);
let reports = [];
let logCount = 0;

// ---------------------------------------------------------------- המרה בין הגדרות לטקסט
const lines = (s) => s.split('\n').map((x) => x.trim()).filter(Boolean);
function wordsToText(obj) {
  return Object.entries(obj || {}).map(([cat, forms]) => `${cat}: ${forms.join(', ')}`).join('\n');
}
function textToWords(text) {
  const out = {};
  for (const line of lines(text)) {
    const i = line.indexOf(':');
    const cat = i > 0 ? line.slice(0, i).trim() : 'כללי';
    const forms = (i > 0 ? line.slice(i + 1) : line).split(/[,،]/).map((x) => x.trim()).filter(Boolean);
    if (forms.length) out[cat] = (out[cat] || []).concat(forms);
  }
  return out;
}

function fill() {
  $('enabled').checked = settings.enabled !== false;
  $('site-torah').value = (settings.sites.torah || []).join('\n');
  $('site-haredi').value = (settings.sites.haredi || []).join('\n');
  $('site-general').value = (settings.sites.general || []).join('\n');
  $('words-regular').value = wordsToText(settings.words.regular);
  $('words-strict').value = wordsToText(settings.words.strict);
  $('exceptions').value = (settings.exceptions || []).join('\n');
}

function readForm() {
  return {
    ...settings,
    enabled: $('enabled').checked,
    sites: { torah: lines($('site-torah').value), haredi: lines($('site-haredi').value), general: lines($('site-general').value) },
    words: { regular: textToWords($('words-regular').value), strict: textToWords($('words-strict').value) },
    exceptions: lines($('exceptions').value)
  };
}

async function save(next) {
  settings = next;
  T.compile(settings);                       // זורק אם יש ביטוי לא תקין
  await chrome.storage.local.set({ textFilter: settings });
  flash($('saved'), 'נשמר ✓');
}

function flash(el, msg) {
  el.textContent = msg;
  setTimeout(() => { el.textContent = ''; }, 3000);
}

// ---------------------------------------------------------------- דיווחים
function renderReports() {
  const box = $('reports');
  box.textContent = '';
  const pending = reports.filter((r) => r.status === 'pending').length;
  $('rep-count').textContent = reports.length ? `(${pending} ממתינים מתוך ${reports.length})` : '(אין)';
  const sorted = reports.map((r, i) => ({ r, i })).sort((a, b) => (a.r.status === 'pending' ? 0 : 1) - (b.r.status === 'pending' ? 0 : 1) || b.r.t - a.r.t);
  for (const { r, i } of sorted.slice(0, 100)) {
    const div = document.createElement('div');
    div.className = 'report';
    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.textContent = `${new Date(r.t).toLocaleString('he-IL')} · ${r.host} · קבוצה: ${r.group} · נושא: ${r.cat}`;
    const snip = document.createElement('div');
    snip.className = 'snip';
    snip.textContent = r.snippet;
    div.append(meta, snip);
    if (r.status === 'pending') {
      const inp = document.createElement('input');
      inp.type = 'text';
      inp.value = r.term;
      inp.title = 'הביטוי שיתווסף לחריגים. כדאי להרחיב אותו לצירוף המדויק (למשל "אלא באונס") ולא למילה לבדה.';
      const ok = document.createElement('button');
      ok.textContent = 'אישור: הוסף לחריגים';
      ok.onclick = async () => {
        const phrase = inp.value.trim();
        if (!phrase) return;
        await save({ ...settings, exceptions: Array.from(new Set([...(settings.exceptions || []), phrase])) });
        reports[i].status = 'approved';
        reports[i].approvedAs = phrase;
        await persistReports();
        fill();
      };
      const no = document.createElement('button');
      no.textContent = 'דחייה';
      no.onclick = async () => { reports[i].status = 'rejected'; await persistReports(); };
      div.append(inp, ' ', ok, ' ', no);
    } else {
      const st = document.createElement('span');
      st.className = 'status ' + (r.status === 'approved' ? 'ok' : 'bad');
      st.textContent = r.status === 'approved' ? `אושר כחריג: "${r.approvedAs || r.term}"` : 'נדחה (נשאר חסום)';
      div.append(st);
    }
    box.append(div);
  }
}

async function persistReports() {
  await chrome.storage.local.set({ textReports: reports });
  renderReports();
}

// ---------------------------------------------------------------- ייצוא / ייבוא
async function doExport() {
  const v = await chrome.storage.local.get({ textLog: [], textReports: [] });
  const data = {
    app: 'shomer-einayim', kind: 'text-export', format: 1,
    version: chrome.runtime.getManifest().version, exportedAt: new Date().toISOString(),
    settings, reports: v.textReports, log: v.textLog
  };
  const blob = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `shomer-einayim-text-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  flash($('io-msg'), `יוצאו ${data.reports.length} דיווחים ו-${data.log.length} רשומות יומן`);
}

async function doImport(file) {
  try {
    const data = JSON.parse(await file.text());
    if (data.app !== 'shomer-einayim' || data.kind !== 'text-export') throw new Error('זה לא קובץ ייצוא של שומר עיניים');
    const merged = T.mergeSettings(settings, data.settings || {});
    await save(merged);
    const v = await chrome.storage.local.get({ textLog: [], textReports: [] });
    const key = (r) => `${r.t}|${r.url}`;
    const have = new Set(v.textReports.map(key));
    reports = v.textReports.concat((data.reports || []).filter((r) => !have.has(key(r))));
    const haveLog = new Set(v.textLog.map(key));
    const log = v.textLog.concat((data.log || []).filter((r) => !haveLog.has(key(r)))).slice(-5000);
    await chrome.storage.local.set({ textReports: reports, textLog: log });
    logCount = log.length;
    fill(); renderReports(); renderLogCount();
    flash($('io-msg'), 'הייבוא הושלם ✓ (נוסף לרשימות הקיימות)');
  } catch (e) {
    $('io-msg').textContent = 'שגיאה בייבוא: ' + e.message;
  }
}

function renderLogCount() {
  $('log-count').textContent = `ביומן: ${logCount} החלטות`;
}

// ---------------------------------------------------------------- אתחול
(async () => {
  const v = await chrome.storage.local.get({ textFilter: null, textReports: [], textLog: [] });
  if (v.textFilter) settings = v.textFilter;
  reports = v.textReports;
  logCount = v.textLog.length;
  fill(); renderReports(); renderLogCount();
  $('save').onclick = () => save(readForm()).catch((e) => { $('saved').textContent = 'שגיאה: ' + e.message; });
  $('reset').onclick = async () => { if (confirm('להחזיר את כל הרשימות לברירת המחדל?')) { await save(clone(T.DEFAULTS)); fill(); } };
  $('export').onclick = doExport;
  $('import').onchange = (e) => e.target.files[0] && doImport(e.target.files[0]);
  $('clear-log').onclick = async () => { if (confirm('למחוק את יומן ההחלטות?')) { await chrome.storage.local.set({ textLog: [] }); logCount = 0; renderLogCount(); } };
})();
