'use strict';
// דף לשונית חדשה נקי: שעה, תאריך ותיבת חיפוש. בלי תמונות, בלי קיצורי דרך עם תמונות ממוזערות.

chrome.runtime.sendMessage({ type: 'shomer:newTabPolicy' }).then((state) => {
  if (state?.paused && !document.getElementById('q').value) location.replace('https://www.google.com/');
}).catch(() => {});

const clock = document.getElementById('clock');
const date = document.getElementById('date');

function tick() {
  const now = new Date();
  clock.textContent = now.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' });
  date.textContent = now.toLocaleDateString('he-IL', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
}
tick();
setInterval(tick, 10000);

function looksLikeUrl(text) {
  if (/\s/.test(text)) return false;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) return true;
  return /^[^\s/]+\.[a-z]{2,}(?:[/:?#].*)?$/i.test(text) || /^localhost(?::\d+)?(?:\/.*)?$/i.test(text);
}

document.getElementById('search').addEventListener('submit', (e) => {
  e.preventDefault();
  const text = document.getElementById('q').value.trim();
  if (!text) return;
  if (looksLikeUrl(text)) {
    const url = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : 'https://' + text;
    location.href = url;
    return;
  }
  // חיפוש במנוע ברירת המחדל של כרום
  chrome.search.query({ text, disposition: 'CURRENT_TAB' });
});
