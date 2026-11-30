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
  const mode = s.mode || 'filter';
  for (const r of document.querySelectorAll('input[name=mode]')) r.checked = r.value === mode;
}

for (const r of document.querySelectorAll('input[name=mode]')) {
  r.addEventListener('change', async () => {
    await chrome.runtime.sendMessage({ type: 'shomer:setMode', mode: r.value });
    refresh();
  });
}

$('version').textContent = chrome.runtime.getManifest().version;
refresh();
setInterval(refresh, 2000);
