'use strict';
// דף ההגדרות של סינון הטקסט: רשימות, דיווחים, ייצוא/ייבוא (D30).
const T = globalThis.__shomerText;
const $ = (id) => document.getElementById(id);
const clone = (o) => JSON.parse(JSON.stringify(o));

let settings = T.personalSettings(clone(T.DEFAULTS));
let site = { enabled: true, block: [], allow: [] };
let siteReports = [];
let reports = [];
let logCount = 0;

// ---------------------------------------------------------------- המרה בין הגדרות לטקסט
const lines = (s) => s.split('\n').map((x) => x.trim()).filter(Boolean);
function wordsToText(obj) {
  return Object.entries(obj || {}).map(([cat, forms]) => `${cat}: ${forms.join(', ')}`).join('\n');
}
function textToWords(text) {
  const out = Object.create(null);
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
  const personal = T.personalSettings(next);
  T.compile(personal);
  await chrome.storage.local.set({ textFilter: personal });
  settings = personal;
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

// ---------------------------------------------------------------- חסימת אתרים (D31)
function fillSite() {
  $('site-enabled').checked = site.enabled !== false;
  $('site-block').value = (site.block || []).join('\n');
  $('site-allow').value = (site.allow || []).join('\n');
}
async function saveSite(next) {
  site = next;
  await chrome.storage.local.set({ siteFilter: site });
  flash($('site-saved'), 'נשמר ✓');
}
function renderSiteReports() {
  const box = $('site-reports');
  box.textContent = '';
  const pending = siteReports.filter((r) => r.status === 'pending').length;
  $('site-rep-count').textContent = siteReports.length ? `(${pending} ממתינים)` : '(אין)';
  siteReports.forEach((r, i) => {
    const div = document.createElement('div');
    div.className = 'report';
    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.textContent = `${new Date(r.t).toLocaleString('he-IL')} · ${r.host} · סיבה: ${r.reason}`;
    div.append(meta);
    if (r.status === 'pending') {
      const ok = document.createElement('button');
      ok.textContent = 'אישור: לא לחסום את האתר';
      ok.onclick = async () => {
        await saveSite({ ...site, allow: Array.from(new Set([...(site.allow || []), r.host])) });
        siteReports[i].status = 'approved';
        await chrome.storage.local.set({ siteReports });
        fillSite(); renderSiteReports();
      };
      const no = document.createElement('button');
      no.textContent = 'דחייה';
      no.onclick = async () => { siteReports[i].status = 'rejected'; await chrome.storage.local.set({ siteReports }); renderSiteReports(); };
      div.append(ok, ' ', no);
    } else {
      const st = document.createElement('span');
      st.className = 'status ' + (r.status === 'approved' ? 'ok' : 'bad');
      st.textContent = r.status === 'approved' ? 'שוחרר' : 'נדחה (נשאר חסום)';
      div.append(st);
    }
    box.append(div);
  });
}

// ---------------------------------------------------------------- דיווחים על תמונות (D42)
const LEVEL_TEXT = { strict: 'מחמירה', normal: 'רגילה', lenient: 'מקלה' };
function renderImageReports(list) {
  const box = $('img-reports');
  box.textContent = '';
  $('img-rep-count').textContent = list.length ? `(${list.length})` : '(אין)';
  const p = (v) => (typeof v === 'number' ? Math.round(v * 100) + '%' : '–');
  for (const r of list.slice().reverse().slice(0, 200)) {
    const div = document.createElement('div');
    div.className = 'report';
    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.textContent = `${new Date(r.t).toLocaleString('he-IL')} · ${r.host || '?'} · ${r.w || '?'}×${r.h || '?'} (מוצגת ${r.displayPx || '?'}px) · ` +
      `אדם ${p(r.pmax)}, פנים ${p(r.fmax)} · דרגה ${LEVEL_TEXT[r.level] || r.level}${r.relaxed ? ' · אושרה בזכות הקלה' : ''}`;
    const u = document.createElement('div');
    u.className = 'snip';
    u.dir = 'ltr';
    u.textContent = r.url;
    div.append(meta, u);
    box.append(div);
  }
}

// ---------------------------------------------------------------- ייצוא / ייבוא
async function doExport() {
  const v = await chrome.storage.local.get({ textLog: [], textReports: [], siteReports: [], imageReports: [], imageBlock: { urls: [], hashes: [] } });
  const data = {
    app: 'shomer-einayim', kind: 'text-export', format: 3,
    imageReports: v.imageReports, imageBlock: v.imageBlock,
    version: chrome.runtime.getManifest().version, exportedAt: new Date().toISOString(),
    settings, reports: v.textReports, log: v.textLog,
    site, siteReports: v.siteReports
  };
  const blob = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `shomer-einayim-text-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  flash($('io-msg'), `יוצאו ${data.reports.length} דיווחי טקסט, ${data.imageReports.length} דיווחי תמונות ו-${data.log.length} רשומות יומן`);
}

async function doImport(file) {
  try {
    const data = JSON.parse(await file.text());
    if (data.app !== 'shomer-einayim' || data.kind !== 'text-export') throw new Error('זה לא קובץ ייצוא של שומר עיניים');
    const merged = T.mergeSettings(settings, data.settings || {});
    await save(merged);
    if (data.site) {
      const uniq = (a) => Array.from(new Set(a.map((x) => String(x).trim()).filter(Boolean)));
      await saveSite({ ...site, block: uniq([...(site.block || []), ...(data.site.block || [])]), allow: uniq([...(site.allow || []), ...(data.site.allow || [])]) });
      const have = new Set(siteReports.map((r) => `${r.t}|${r.host}`));
      siteReports = siteReports.concat((data.siteReports || []).filter((r) => !have.has(`${r.t}|${r.host}`)));
      await chrome.storage.local.set({ siteReports });
      fillSite(); renderSiteReports();
    }
    if (data.imageReports || data.imageBlock) {
      // ייבוא רק מוסיף לחסימה, אף פעם לא מסיר
      const iv = await chrome.storage.local.get({ imageReports: [], imageBlock: { urls: [], hashes: [] } });
      const k = (r) => `${r.t}|${r.url}`;
      const haveI = new Set(iv.imageReports.map(k));
      const imageReports = iv.imageReports.concat((data.imageReports || []).filter((r) => r && !haveI.has(k(r)))).slice(-1000);
      const uniq = (a) => Array.from(new Set(a.filter((x) => typeof x === 'string' && x))).slice(-5000);
      const ib = data.imageBlock || {};
      const imageBlock = {
        urls: uniq([...(iv.imageBlock.urls || []), ...(ib.urls || [])].filter((x) => /^https?:/.test(x))),
        hashes: uniq([...(iv.imageBlock.hashes || []), ...(ib.hashes || [])].filter((x) => /^[0-9a-f]{64}$/.test(x)))
      };
      await chrome.storage.local.set({ imageReports, imageBlock });
      renderImageReports(imageReports);
    }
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

function fillGmailFilters(filters) {
  $('gmail-images').checked = filters.images !== false;
  $('gmail-text').checked = filters.text !== false;
}

async function changeGmailFilter(key, input) {
  const checked = input.checked;
  input.disabled = true;
  try {
    const result = await chrome.runtime.sendMessage({ type: 'shomer:setGmailFilters', change: { [key]: checked } });
    if (!result || result.error) throw new Error(result?.error || 'אין תשובה מהתוסף');
    fillGmailFilters(result);
    flash($('gmail-saved'), 'נשמר ✓');
  } catch (_) {
    input.checked = !checked;
    flash($('gmail-saved'), 'שמירת ההגדרה נכשלה');
  } finally {
    input.disabled = false;
  }
}

async function initThresholdExperiment() {
  const { imageThresholdExperiment } = await chrome.storage.local.get('imageThresholdExperiment');
  $('threshold-enabled').checked = imageThresholdExperiment?.enabled === true;
  $('threshold-person').value = imageThresholdExperiment?.personScore ?? 0.50;
  $('threshold-face').value = imageThresholdExperiment?.faceScore ?? 0.85;
  $('threshold-form').onsubmit = async (event) => {
    event.preventDefault();
    const imageThresholdExperiment = {
      enabled: $('threshold-enabled').checked,
      personScore: $('threshold-person').valueAsNumber,
      faceScore: $('threshold-face').valueAsNumber
    };
    try {
      await chrome.storage.local.set({ imageThresholdExperiment });
      $('threshold-status').textContent = 'נשמר · יש לרענן את אתר הבדיקה';
    } catch (_) {
      $('threshold-status').textContent = 'שמירת ספי הניסוי נכשלה';
    }
  };
  $('threshold-export').onclick = async () => {
    try {
      const report = await chrome.runtime.sendMessage({ type: 'shomer:thresholdReport' });
      if (!report || report.error) throw new Error(report?.error);
      const data = { app: 'shomer-einayim', kind: 'image-threshold-experiment', exportedAt: new Date().toISOString(), ...report };
      const href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = href;
      link.download = 'shomer-thresholds-' + new Date().toISOString().slice(0, 10) + '.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(href), 5000);
      $('threshold-status').textContent = `יוצאו ${report.decisions.length} החלטות ו-${report.labels.length} סימונים`;
    } catch (_) {
      $('threshold-status').textContent = 'ייצוא דוח הניסוי נכשל';
    }
  };
}
initThresholdExperiment().catch(() => { $('threshold-status').textContent = 'טעינת הגדרות הניסוי נכשלה'; });

// ---------------------------------------------------------------- אתחול
(async () => {
  const v = await chrome.storage.local.get({ textFilter: null, textReports: [], textLog: [], siteFilter: null, siteReports: [], imageReports: [], gmailFilters: {} });
  fillGmailFilters(v.gmailFilters);
  for (const key of ['images', 'text']) {
    const input = $('gmail-' + key);
    input.disabled = false;
    input.onchange = () => changeGmailFilter(key, input);
  }
  renderImageReports(v.imageReports);
  chrome.storage.onChanged.addListener((ch) => {
    if (ch.imageReports) renderImageReports(ch.imageReports.newValue || []);
    if (ch.gmailFilters) fillGmailFilters(ch.gmailFilters.newValue || {});
  });
  if (v.textFilter) settings = T.personalSettings(v.textFilter);
  if (v.siteFilter) site = { ...site, ...v.siteFilter };
  siteReports = v.siteReports;
  fillSite(); renderSiteReports();
  $('site-save').onclick = () => saveSite({ ...site, enabled: $('site-enabled').checked, block: lines($('site-block').value), allow: lines($('site-allow').value) });
  reports = v.textReports;
  logCount = v.textLog.length;
  fill(); renderReports(); renderLogCount();
  $('save').onclick = () => save(readForm()).then(fill).catch((e) => { $('saved').textContent = 'שגיאה: ' + e.message; });
  $('reset').onclick = async () => { if (confirm('להחזיר את כל הרשימות לברירת המחדל?')) { await save(clone(T.DEFAULTS)); fill(); } };
  $('export').onclick = doExport;
  $('import').onchange = (e) => e.target.files[0] && doImport(e.target.files[0]);
  $('clear-log').onclick = async () => { if (confirm('למחוק את יומן ההחלטות?')) { await chrome.storage.local.set({ textLog: [] }); logCount = 0; renderLogCount(); } };
})();
