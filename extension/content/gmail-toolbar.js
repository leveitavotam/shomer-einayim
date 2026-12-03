// מציג תוויות מקומיות לכפתורי Gmail שהתצוגה שלהם תלויה בסמל.
(() => {
  const toolbar = '.G-atb, [role="banner"], header';
  const button = '[role="button"], button';
  const labelAttr = 'data-shomer-gmail-label';
  let scheduled = false;
  let imagesEnabled = true;

  function refresh() {
    scheduled = false;
    if (!imagesEnabled) {
      for (const control of document.querySelectorAll(`[${labelAttr}]`)) control.removeAttribute(labelAttr);
      return;
    }
    for (const bar of document.querySelectorAll(toolbar)) {
      if (bar.closest('.a3s, [contenteditable="true"]')) continue;
      for (const control of bar.querySelectorAll(button)) {
        if (control.closest('.a3s, [contenteditable="true"]')) continue;
        const label = control.getAttribute('aria-label') || control.getAttribute('data-tooltip') ||
          control.getAttribute('title') || '';
        const text = control.innerText.trim();
        if (label.trim() && !text) control.setAttribute(labelAttr, label.trim());
        else control.removeAttribute(labelAttr);
      }
    }
  }

  function touchesToolbar(record) {
    const el = record.target.nodeType === Node.ELEMENT_NODE ? record.target : record.target.parentElement;
    return el?.closest(toolbar) || Array.from(record.addedNodes).some((node) =>
      node.nodeType === Node.ELEMENT_NODE && (node.matches(toolbar) || node.querySelector(toolbar)));
  }

  new MutationObserver((records) => {
    if (!imagesEnabled || scheduled || !records.some(touchesToolbar)) return;
    scheduled = true;
    requestAnimationFrame(refresh);
  }).observe(document.body, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['aria-label', 'data-tooltip', 'title']
  });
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
