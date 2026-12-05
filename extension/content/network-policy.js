// מצב נטפרי לכל מסגרת, והעדפת תמונות נפרדת במסגרת Gmail.
//
// D61: השהיה היא אישור זמני ולא מצב קבוע. מצבים:
//  * מסנן (paused=false) – הסינון הרגיל.
//  * מושהה (paused=true, held=false) – יש אישור נטפרי טרי, הדף מוצג כרגיל.
//  * בהמתנה (paused=true, held=true) – האישור פג. הכול מוסתר, בלי להריץ את המודל, עד תשובה טרייה.
//    אם התשובה שלילית או לא הגיעה בזמן, עוברים לסינון רגיל.
(() => {
  if (globalThis.__shomerNetworkPolicy) return;
  const gmail = location.protocol === 'https:' && location.hostname === 'mail.google.com';
  const top = window === window.top;

  let paused = false;
  let held = false;
  let leaseEnd = 0;          // performance.now() שבו האישור פג
  let renewMs = 4000;
  let holdMs = 4000;
  let images = true;
  let revision = 0;
  let ready = !gmail;
  let expireTimer = 0;
  let renewTimer = 0;
  let holdTimer = 0;
  const listeners = new Set();

  function snapshot() {
    return { paused, held, images: images && !paused };
  }

  function notifyListener(listener) {
    if (ready || paused) listener(snapshot());
  }

  function notify() {
    for (const listener of listeners) notifyListener(listener);
  }

  function fresh() {
    return paused && performance.now() < leaseEnd;
  }

  function clearTimers() {
    clearTimeout(expireTimer);
    clearTimeout(renewTimer);
    clearTimeout(holdTimer);
    expireTimer = renewTimer = holdTimer = 0;
  }

  function setState(nextPaused, nextHeld) {
    if (nextPaused === paused && nextHeld === held) return;
    paused = nextPaused;
    held = nextPaused && nextHeld;
    notify();
  }

  // מעבר להמתנה: מסתירים מיד ושואלים. בלי תשובה טרייה בזמן – סינון רגיל.
  function hold() {
    if (!paused) return;
    clearTimers();
    setState(true, true);
    holdTimer = setTimeout(() => { if (paused && held) setState(false, false); }, holdMs);
    ask(true);
  }

  function schedule() {
    clearTimeout(expireTimer);
    clearTimeout(renewTimer);
    expireTimer = renewTimer = 0;
    if (!paused) return;
    const left = leaseEnd - performance.now();
    if (left <= 0) { hold(); return; }
    // לשונית מוסתרת: הטיימרים עלולים להתעכב. בדיקה סינכרונית נוספת יש ב-visibilitychange.
    expireTimer = setTimeout(() => { if (!fresh()) hold(); }, left + 1);
    // רק המסגרת העליונה של לשונית גלויה מחדשת. הרקע מפיץ את החידוש לכל הלשוניות.
    if (top && document.visibilityState === 'visible') {
      renewTimer = setTimeout(() => ask(false), Math.min(renewMs, Math.max(0, left - 1)));
    }
  }

  function apply(state, current) {
    if (current !== undefined && current !== revision) return;
    const lease = Number(state?.leaseMs);
    const age = Number(state?.age);
    const ok = state?.paused === true && Number.isFinite(lease) && Number.isFinite(age) && age >= 0 && age < lease;
    if (!ok) {
      clearTimers();
      setState(false, false);
      return;
    }
    leaseEnd = performance.now() + lease - age;
    if (Number(state.renewMs) > 0) renewMs = Number(state.renewMs);
    clearTimeout(holdTimer);
    holdTimer = 0;
    setState(true, false);
    schedule();
  }

  function ask(force) {
    const current = ++revision;
    chrome.runtime.sendMessage({ type: 'shomer:networkPause', force: force === true }).then((state) => {
      if (state && typeof state === 'object') apply(state, current);
    }).catch(() => {});
  }

  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type !== 'shomer:networkPauseChanged') return;
    revision++;
    apply(message);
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

  // לשונית שחוזרת להיות גלויה: אם האישור פג, מסתירים לפני שממשיכים.
  document.addEventListener('visibilitychange', () => {
    if (!paused) return;
    if (!fresh()) hold();
    else schedule();
  });
  // שינוי רשת: לא ממתינים לחידוש הבא.
  window.addEventListener('offline', hold);
  window.addEventListener('online', () => { if (paused) hold(); else ask(true); });
  try { navigator.connection?.addEventListener('change', () => { if (paused) hold(); }); } catch (_) {}
  window.addEventListener('pageshow', (event) => {
    if (!event.persisted) return;
    if (paused && !fresh()) hold();
    else ask(false);
  });

  // בטעינה: ממתינים לתשובה הראשונה בלי להציג ובלי להריץ את המודל.
  // מחוץ לנטפרי התשובה מגיעה מיד והסינון מתחיל; בנטפרי הדף מוצג בלי תמונות חלופיות בדרך.
  paused = true;
  held = true;
  holdTimer = setTimeout(() => { if (paused && held) setState(false, false); }, holdMs);
  ask(false);
})();
