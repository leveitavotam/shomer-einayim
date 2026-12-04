// מצב זמני לכל מסגרת Gmail. העדפת המשתמש נשמרת בנפרד מהשהיית נטפרי.
(() => {
  if (location.protocol !== 'https:' || location.hostname !== 'mail.google.com') return;
  if (globalThis.__shomerGmailPolicy) return;

  let paused = false;
  let images = true;
  let revision = 0;
  let ready = false;
  const listeners = new Set();

  function notifyListener(listener) {
    if (ready || paused) listener({ paused, images: images && !paused });
  }

  function notify() {
    for (const listener of listeners) notifyListener(listener);
  }

  function syncPause() {
    const current = revision;
    chrome.runtime.sendMessage({ type: 'shomer:gmailPause' }).then((state) => {
      if (current !== revision || typeof state?.paused !== 'boolean') return;
      paused = state.paused;
      notify();
    }).catch(() => {});
  }

  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type !== 'shomer:gmailPauseChanged') return;
    revision++;
    paused = message.paused === true;
    notify();
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes.gmailFilters) return;
    ready = true;
    images = changes.gmailFilters.newValue?.images !== false;
    notify();
  });

  globalThis.__shomerGmailPolicy = (listener) => {
    listeners.add(listener);
    queueMicrotask(() => notifyListener(listener));
  };
  chrome.storage.local.get({ gmailFilters: {} }).then(({ gmailFilters }) => {
    if (ready) return;
    ready = true;
    images = gmailFilters.images !== false;
    notify();
  }).catch(() => {});
  syncPause();
  window.addEventListener('pageshow', (event) => { if (event.persisted) syncPause(); });
})();
