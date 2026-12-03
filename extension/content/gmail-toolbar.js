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
  const nativeAttr = 'data-shomer-gmail-native-icon';
  const nodeSelector = '.J-J5-Ji, .T-I-J3, .ita-icon-20';
  const gm3Icons = [
    'check_box_outline_blank', 'arrow_drop_down', 'archive', 'report', 'delete', 'drafts',
    'drive_file_move_outline', 'refresh', 'more_vert', 'chevron_left', 'chevron_right'
  ];
  const assets = [
    ...gm3Icons.map((name) =>
      'https://ssl.gstatic.com/ui/v1/icons/mail/gm3/1x/' + name + '_baseline_nv700_20dp.png'),
    'https://www.gstatic.com/images/icons/material/system_gm/1x/arrow_drop_down_black_20dp.png',
    'https://www.gstatic.com/inputtools/images/ita_sprite8.png'
  ];
  const assetIds = new Map(assets.map((url, id) => ['url("' + url + '")', String(id)]));
  const nativeSheet = new CSSStyleSheet();
  nativeSheet.replaceSync(assets.map((url, id) =>
    `:is(${toolbar}) [${nativeAttr}="${id}"]:not(${excluded}, .a3s *, [contenteditable="true"] *) {
      background-image: url("${url}") !important;
    }`).join(''));
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, nativeSheet];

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

  function restoreNativeIcons(controls) {
    const elements = [...new Set([...controls].flatMap((control) => [control, ...control.querySelectorAll(nodeSelector)]))]
      .filter((element) => !element.closest(excluded));
    let backgrounds;
    nativeSheet.disabled = true;
    try {
      backgrounds = globalThis.__shomerReadGmailBackgrounds?.(elements) || [];
    } finally {
      nativeSheet.disabled = false;
    }
    const restored = new Set();
    for (let i = 0; i < elements.length; i++) {
      const element = elements[i];
      const id = assetIds.get(backgrounds[i]);
      if (id === undefined) element.removeAttribute(nativeAttr);
      else {
        restored.add(element);
        if (element.getAttribute(nativeAttr) !== id) element.setAttribute(nativeAttr, id);
      }
    }
    return restored;
  }

  function refresh() {
    scheduled = false;
    for (const control of document.querySelectorAll(`[${iconAttr}]`)) {
      if (!imagesEnabled || !control.closest(toolbar) || control.closest(excluded)) clearFallback(control);
    }
    if (!imagesEnabled) {
      for (const element of document.querySelectorAll(`[${nativeAttr}]`)) element.removeAttribute(nativeAttr);
      return;
    }
    const controls = new Set();
    for (const bar of document.querySelectorAll(toolbar)) {
      if (!bar.closest(excluded)) for (const control of bar.querySelectorAll(button)) controls.add(control);
    }
    const restored = restoreNativeIcons(controls);
    for (const element of document.querySelectorAll(`[${nativeAttr}]`)) {
      if (!restored.has(element)) element.removeAttribute(nativeAttr);
    }
    for (const control of controls) {
      const original = restored.has(control) || control.querySelector(`[${nativeAttr}]`);
      const label = (control.getAttribute('aria-label') || control.getAttribute('data-tooltip') ||
        control.getAttribute('title') || '').trim();
      if (control.closest(excluded) || !label || control.innerText.trim() || original || hasVisibleIcon(control)) {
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
