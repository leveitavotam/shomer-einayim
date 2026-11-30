'use strict';

const $ = (id) => document.getElementById(id);

async function refresh() {
  let s;
  try {
    s = await chrome.runtime.sendMessage({ type: 'shomer:status' });
  } catch (e) {
    s = { error: String(e) };
  }
  s = s || {};
  const engine = $('engine');
  if (s.modelReady) {
    engine.textContent = 'פעיל';
    engine.className = 'ok';
  } else {
    engine.textContent = 'לא פעיל – כל התמונות חסומות';
    engine.className = 'bad';
  }
  if (s.error) {
    $('error').hidden = false;
    $('error').textContent = s.error;
  }
  $('checked').textContent = s.checked ?? '–';
  $('approved').textContent = s.approved ?? '–';
  $('blocked').textContent = s.blocked ?? '–';
  const sg = $('suggest');
  if (s.searchSuggestions) {
    sg.textContent = s.searchSuggestions.off ? 'כבויות' : 'פעילות!';
    sg.className = s.searchSuggestions.off ? 'ok' : 'bad';
  }
  const bench = (s.benchGpuMs != null || s.benchCpuMs != null)
    ? ` (מדידה: GPU ${s.benchGpuMs ?? '–'} · CPU ${s.benchCpuMs ?? '–'} מ"ש)` : '';
  $('delegate').textContent = (s.delegate === 'GPU' ? 'כרטיס מסך (GPU)' : s.delegate === 'CPU' ? 'מעבד (CPU)' : '–') + bench;
  $('avg').textContent = s.timed ? Math.round(s.totalMs / s.timed) + ' מ"ש לתמונה' : '–';
  const LABELS = {
    person: 'דמות אדם', face: 'פנים', animated: 'מונפשת', fetch: 'שגיאת הורדה',
    decode: 'שגיאת פענוח', 'unknown-format': 'סוג קובץ לא מוכר', 'model-not-ready': 'מנוע לא מוכן',
    'detect-error': 'שגיאת בדיקה', 'block-all': 'חסימה מלאה', 'bad-url': 'כתובת לא תקינה'
  };
  const skip = new Set(['tiny', 'no-person']);
  const parts = Object.entries(s.reasons || {})
    .filter(([k]) => !skip.has(k))
    .sort((a, b) => b[1] - a[1])
    .map(([k, n]) => `${LABELS[k] || k}: ${n}`);
  $('reasons').textContent = parts.length ? parts.join(' · ') : '–';
  const mode = s.mode || 'filter';
  for (const r of document.querySelectorAll('input[name=mode]')) r.checked = r.value === mode;
}

for (const r of document.querySelectorAll('input[name=mode]')) {
  r.addEventListener('change', async () => {
    await chrome.runtime.sendMessage({ type: 'shomer:setMode', mode: r.value });
    refresh();
  });
}

chrome.storage.local.get({ debug: true }).then((v) => { $('debug').checked = v.debug !== false; });
$('debug').addEventListener('change', (e) => chrome.storage.local.set({ debug: e.target.checked }));
chrome.storage.local.get({ markApproved: true }).then((v) => { $('mark').checked = v.markApproved !== false; });
$('mark').addEventListener('change', (e) => chrome.storage.local.set({ markApproved: e.target.checked }));

$('open-options').addEventListener('click', (e) => { e.preventDefault(); chrome.runtime.openOptionsPage(); });
$('version').textContent = chrome.runtime.getManifest().version;
refresh();
setInterval(refresh, 2000);
