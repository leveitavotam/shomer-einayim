// מצב נטפרי לכל מסגרת, והעדפת תמונות נפרדת במסגרת Gmail.
(() => {
  if (globalThis.__shomerNetworkPolicy) return;
  const gmail = location.protocol === 'https:' && location.hostname === 'mail.google.com';

  let paused = false;
  let images = true;
  let revision = 0;
  let ready = !gmail;
  const listeners = new Set();

  function notifyListener(listener) {
    if (ready || paused) listener({ paused, images: images && !paused });
  }

  function notify() {
    for (const listener of listeners) notifyListener(listener);
  }

  function syncPause() {
    const current = revision;
    chrome.runtime.sendMessage({ type: 'shomer:networkPause' }).then((state) => {
      if (current !== revision || typeof state?.paused !== 'boolean') return;
      paused = state.paused;
      notify();
    }).catch(() => {});
  }

  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type !== 'shomer:networkPauseChanged') return;
    revision++;
    paused = message.paused === true;
    notify();
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (!gmail || area !== 'local' || !changes.gmailFilters) return;
    ready = true;
    images = changes.gmailFilters.newValue?.images !== false;
    notify();
  });

  globalThis.__shomerNetworkPolicy = (listener) => {
    listeners.add(listener);
    queueMicrotask(() => notifyListener(listener));
  };
  if (gmail) chrome.storage.local.get({ gmailFilters: {} }).then(({ gmailFilters }) => {
    if (ready) return;
    ready = true;
    images = gmailFilters.images !== false;
    notify();
  }).catch(() => {});
  syncPause();
  window.addEventListener('pageshow', (event) => { if (event.persisted) syncPause(); });
})();
