let listener;
globalThis.chrome ??= {};
globalThis.chrome.runtime = {
  shomerPreferCpu: true,
  getURL(path) { return new URL('/assets/engine/' + path, location.origin).href; },
  onMessage: { addListener(callback) { listener = callback; } }
};

const status = document.querySelector('#status');
const article = document.querySelector('article');
const slots = [...article.querySelectorAll('[data-photo]')];
const send = (message) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('filter timeout')), 60000);
  listener({ target: 'offscreen', ...message }, null, (result) => {
    clearTimeout(timer);
    resolve(result);
  });
});

try {
  const started = performance.now();
  await import('./engine/offscreen.js');
  const models = await send({ type: 'status' });
  if (!models.modelReady) throw new Error('models');
  if (slots.length) {
    // Warm up and verify the artwork model before showing the page.
    const { scoreArtwork } = await import('./engine/lib/artwork.mjs');
    const sample = document.createElement('canvas');
    sample.width = sample.height = 224;
    await scoreArtwork(sample, 224, 224);
  }
  status.dataset.modelMs = Math.round(performance.now() - started);
  status.textContent = 'הסינון פעיל';
  article.hidden = false;

  const visible = new Set();
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (entry.isIntersecting) visible.add(entry.target);
      else visible.delete(entry.target);
    }
    void process();
  }, { rootMargin: '150px' });
  let running = false;
  async function process() {
    if (running) return;
    running = true;
    try {
      while (visible.size) {
        const slot = visible.values().next().value;
        visible.delete(slot);
        observer.unobserve(slot);
        const started = performance.now();
        const result = await send({
          type: 'verify', mode: 'filter', level: 'strict', artwork: true,
          url: new URL('/photo/' + slot.dataset.photo, location.origin).href
        });
        slot.dataset.ms = Math.round(performance.now() - started);
        slot.dataset.verdict = result.reason;
        if (result.ok && /^data:image\/(?:png|jpeg|webp|avif|bmp|gif);base64,/.test(result.dataUrl)) {
          const image = document.createElement('img');
          image.alt = slot.textContent;
          image.src = result.dataUrl;
          slot.replaceChildren(image);
        }
      }
    } catch {
      observer.disconnect();
      article.hidden = true;
      status.textContent = 'הסינון נעצר';
    } finally {
      running = false;
    }
  }
  slots.forEach((slot) => observer.observe(slot));
} catch (error) {
  console.error('[shomer-android] engine startup', error);
  status.textContent = 'טעינת מנוע הסינון נכשלה';
}
