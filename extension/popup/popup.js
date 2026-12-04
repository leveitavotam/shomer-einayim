'use strict';

const $ = (id) => document.getElementById(id);
const netFreeToggle = $('filter-on-netfree');
let savingNetFree = false;

netFreeToggle.addEventListener('change', async () => {
  savingNetFree = true;
  netFreeToggle.disabled = true;
  try {
    const result = await chrome.runtime.sendMessage({
      type: 'shomer:setFilterOnNetFree', enabled: netFreeToggle.checked
    });
    if (!result || result.error) throw new Error('NetFree setting failed');
    $('netfree-status').textContent = 'יש לרענן לשוניות שכבר פתוחות כדי להחיל את השינוי במלואו.';
  } catch {
    $('netfree-status').textContent = 'עדכון הגדרת נטפרי נכשל.';
  } finally {
    savingNetFree = false;
    await refresh();
  }
});

const reloadAfterNetFree = $('reload-after-netfree');
chrome.storage.local.get({ reloadAfterNetFree: false }).then((settings) => {
  reloadAfterNetFree.checked = settings.reloadAfterNetFree === true;
  reloadAfterNetFree.disabled = false;
}).catch(() => {
  $('netfree-status').textContent = 'טעינת הגדרת הרענון נכשלה.';
});
reloadAfterNetFree.addEventListener('change', async () => {
  reloadAfterNetFree.disabled = true;
  try {
    await chrome.storage.local.set({ reloadAfterNetFree: reloadAfterNetFree.checked });
  } catch {
    reloadAfterNetFree.checked = !reloadAfterNetFree.checked;
    $('netfree-status').textContent = 'שמירת הגדרת הרענון נכשלה.';
  } finally {
    reloadAfterNetFree.disabled = false;
  }
});

async function refresh() {
  let s;
  try {
    s = await chrome.runtime.sendMessage({ type: 'shomer:status' });
  } catch (e) {
    s = { error: String(e) };
  }
  s = s || {};
  const engine = $('engine');
  if (typeof s.paused === 'boolean') {
    gmailPaused = s.paused;
    gmailImages.disabled = gmailPaused || !gmailReady || savingGmail;
    if (gmailPaused) gmailStatus.textContent = 'סינון התמונות והטקסט מושהה בנטפרי.';
    else if (gmailStatus.textContent === 'סינון התמונות והטקסט מושהה בנטפרי.') {
      gmailStatus.textContent = 'סינון הטקסט פעיל.';
    }
  }
  if (!savingNetFree && typeof s.filterOnNetFree === 'boolean') {
    netFreeToggle.checked = s.filterOnNetFree;
    netFreeToggle.disabled = false;
  }
  if (s.paused) {
    engine.textContent = 'מושהה – זוהה חיבור נטפרי';
    engine.className = '';
    if (!$('netfree-status').textContent) {
      $('netfree-status').textContent = 'לשוניות שכבר פתוחות עשויות להזדקק לרענון.';
    }
  } else if (s.modelReady) {
    engine.textContent = 'פעיל';
    engine.className = 'ok';
  } else {
    engine.textContent = 'לא פעיל – כל התמונות חסומות';
    engine.className = 'bad';
  }
  $('error').hidden = !s.error;
  $('error').textContent = s.error || '';
  $('checked').textContent = s.checked ?? '–';
  $('approved').textContent = s.approved ?? '–';
  $('blocked').textContent = s.blocked ?? '–';
  $('relaxed').textContent = s.relaxed ?? 0;
  $('relaxed-row').hidden = !(s.relaxed > 0 || (s.level && s.level !== 'strict'));
  $('reported').textContent = s.reported ?? 0;
  $('reported-row').hidden = !(s.reported > 0);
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
    artwork: 'דמות בציור', 'artwork-check-error': 'בדיקת ציור לא זמינה',
    person: 'דמות אדם', face: 'פנים', animated: 'מונפשת', fetch: 'שגיאת הורדה',
    decode: 'שגיאת פענוח', 'unknown-format': 'סוג קובץ לא מוכר', 'model-not-ready': 'מנוע לא מוכן',
    'detect-error': 'שגיאת בדיקה', 'block-all': 'חסימה מלאה', 'bad-url': 'כתובת לא תקינה', reported: 'דווחה על ידך'
  };
  const skip = new Set(['tiny', 'no-person']);
  const parts = Object.entries(s.reasons || {})
    .filter(([k]) => !skip.has(k))
    .sort((a, b) => b[1] - a[1])
    .map(([k, n]) => `${LABELS[k] || k}: ${n}`);
  $('reasons').textContent = parts.length ? parts.join(' · ') : '–';
  const mode = s.mode || 'filter';
  for (const r of document.querySelectorAll('input[name=mode]')) r.checked = r.value === mode;
  if ($('level-confirm').hidden) {
    currentLevel = s.level || 'strict';
    for (const r of document.querySelectorAll('input[name=level]')) r.checked = r.value === currentLevel;
  }
}

// דרגת חסימה (D43): הקלה דורשת אישור (גם הרקע אוכף זאת), החמרה – מיידית
let currentLevel = 'strict';
let wantedLevel = null;
async function setLevel(level, confirmed) {
  const r = await chrome.runtime.sendMessage({ type: 'shomer:setLevel', level, confirmed });
  if (r && r.needConfirm) {
    wantedLevel = level;
    $('level-confirm').hidden = false;
    return;
  }
  $('level-confirm').hidden = true;
  refresh();
}
for (const r of document.querySelectorAll('input[name=level]')) {
  r.addEventListener('change', () => setLevel(r.value, false));
}
$('level-yes').addEventListener('click', () => setLevel(wantedLevel, true));
$('level-no').addEventListener('click', () => { $('level-confirm').hidden = true; wantedLevel = null; refresh(); });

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

chrome.storage.local.get({ showImageInfo: false }).then((v) => { $('show-image-info').checked = v.showImageInfo === true; });
$('show-image-info').addEventListener('change', (e) => chrome.storage.local.set({ showImageInfo: e.target.checked }));

const gmailImages = $('gmail-images');
const gmailStatus = $('gmail-status');
let gmailPaused = false;
let gmailReady = false;
let savingGmail = false;
async function readGmailImages() {
  const { gmailFilters } = await chrome.storage.local.get({ gmailFilters: {} });
  gmailImages.checked = gmailFilters.images !== false;
}
readGmailImages().then(() => {
  gmailReady = true;
  gmailImages.disabled = gmailPaused;
}, () => {
  gmailStatus.textContent = 'טעינת הגדרת Gmail נכשלה.';
});
gmailImages.addEventListener('change', async () => {
  const requested = gmailImages.checked;
  savingGmail = true;
  gmailImages.disabled = true;
  try {
    const result = await chrome.runtime.sendMessage({ type: 'shomer:setGmailFilters', change: { images: requested } });
    if (!result || result.error) throw new Error('Gmail setting was not saved');
    gmailStatus.textContent = 'נשמר. סינון הטקסט ממשיך לפעול.';
  } catch (_) {
    gmailStatus.textContent = 'שמירת הגדרת Gmail נכשלה.';
  } finally {
    try { await readGmailImages(); } catch (_) { gmailImages.checked = !requested; }
    savingGmail = false;
    gmailImages.disabled = gmailPaused;
  }
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.gmailFilters && !savingGmail) {
    gmailImages.checked = changes.gmailFilters.newValue?.images !== false;
  }
});
$('version').textContent = chrome.runtime.getManifest().version;
refresh();
setInterval(refresh, 2000);
