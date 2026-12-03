// משלים רק סמלים חסרים בסרגלי Gmail, בלי לשנות את מידות הכפתורים.
(() => {
  const toolbar = '.G-atb, [role="banner"], header';
  const button = '[role="button"], button';
  const iconAttr = 'data-shomer-gmail-icon';
  const staticAttr = 'data-shomer-gmail-static';
  const textAttr = 'data-shomer-gmail-fallback-text';
  const excluded = '.a3s, [contenteditable="true"]';
  const icons = [
    [/^(רענון|refresh)$/iu, '↻'],
    [/^(בחירה|בחר הכל|select|select all)$/iu, '□'],
    [/^(אפשרויות אימייל נוספות|פעולות נוספות|אפשרויות נוספות|עוד|more|more actions|more options)$/iu, '⋮'],
    [/^(חיפוש|חיפוש באימייל|search|search mail)$/iu, '⌕'],
    [/^(אפשרויות חיפוש מתקדמות|אפשרויות חיפוש|advanced search|show search options)$/iu, '☷'],
    [/^(הגדרות|settings|quick settings)$/iu, '⚙'],
    [/^(תמיכה|עזרה|support|help)$/iu, '?'],
    [/^(ארכיון|העברה לארכיון|archive)$/iu, '⇩'],
    [/^(מחיקה|מחק|delete)$/iu, '×'],
    [/^(העברה אל|העבר אל|move|move to)$/iu, '↪'],
    [/^(סימון כפריט שלא נקרא|סימון כפריט שנקרא|mark as unread|mark as read)$/iu, '✉'],
    [/^(דיווח על ספאם|דיווח על דואר זבל|report spam)$/iu, '!'],
    [/^(הבא|הודעות ישנות יותר|ישנים יותר|older|next)$/iu, '›'],
    [/^(הקודם|הודעות חדשות יותר|חדשים יותר|newer|previous)$/iu, '‹']
  ];
  let scheduled = false;
  let imagesEnabled = true;

  function hasVisibleIcon(control) {
    return Array.from(control.querySelectorAll('svg, img:not([data-shomer-ph])')).some((icon) => {
      if (icon.localName === 'img' && !icon.naturalWidth) return false;
      const { width, height } = icon.getBoundingClientRect();
      return width > 0 && height > 0 &&
        icon.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
    });
  }

  function clearFallback(control) {
    for (const attr of [iconAttr, staticAttr, textAttr]) control.removeAttribute(attr);
  }

  function refresh() {
    scheduled = false;
    for (const control of document.querySelectorAll(`[${iconAttr}]`)) {
      if (!imagesEnabled || !control.closest(toolbar) || control.closest(excluded)) clearFallback(control);
    }
    if (!imagesEnabled) return;
    const controls = new Set();
    for (const bar of document.querySelectorAll(toolbar)) {
      if (!bar.closest(excluded)) for (const control of bar.querySelectorAll(button)) controls.add(control);
    }
    for (const control of controls) {
      const label = (control.getAttribute('aria-label') || control.getAttribute('data-tooltip') ||
        control.getAttribute('title') || '').trim();
      if (control.closest(excluded) || !label || control.innerText.trim() || hasVisibleIcon(control)) {
        clearFallback(control);
        continue;
      }
      const fallback = icons.find(([pattern]) => pattern.test(label))?.[1];
      control.toggleAttribute(staticAttr, control.hasAttribute(staticAttr) ||
        getComputedStyle(control).position === 'static');
      control.toggleAttribute(textAttr, !fallback);
      const icon = fallback || label;
      if (control.getAttribute(iconAttr) !== icon) control.setAttribute(iconAttr, icon);
    }
  }

  function touchesToolbar(record) {
    const el = record.target.nodeType === Node.ELEMENT_NODE ? record.target : record.target.parentElement;
    return el?.closest(toolbar) || Array.from(record.addedNodes).some((node) =>
      node.nodeType === Node.ELEMENT_NODE && (node.matches(toolbar) || node.querySelector(toolbar)));
  }

  function scheduleRefresh() {
    if (!imagesEnabled || scheduled) return;
    scheduled = true;
    requestAnimationFrame(refresh);
  }

  new MutationObserver((records) => {
    if (records.some(touchesToolbar)) scheduleRefresh();
  }).observe(document.body, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['aria-label', 'data-tooltip', 'title', 'class', 'style', 'hidden', 'data-shomer-ok', 'data-shomer-ph']
  });
  document.addEventListener('load', (event) => {
    if (event.target instanceof Element && event.target.closest(toolbar)) scheduleRefresh();
  }, true);
  chrome.storage.local.get({ gmailFilters: {} }).then(({ gmailFilters }) => {
    imagesEnabled = gmailFilters.images !== false;
    refresh();
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes.gmailFilters) return;
    imagesEnabled = changes.gmailFilters.newValue?.images !== false;
    refresh();
  });
})();
