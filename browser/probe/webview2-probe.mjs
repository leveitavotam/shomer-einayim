const api = Object.fromEntries([
  'runtime.sendMessage', 'offscreen.createDocument', 'offscreen.hasDocument',
  'storage.local.get', 'storage.onChanged.addListener', 'scripting.executeScript',
  'scripting.insertCSS', 'declarativeNetRequest.getEnabledRulesets',
  'declarativeNetRequest.updateDynamicRules', 'webNavigation.getAllFrames',
  'webNavigation.onCommitted.addListener', 'privacy.services',
  'tabs.sendMessage', 'tabs.query', 'tabs.update', 'search.query',
  'contextMenus.create'
].map(path => [path, typeof path.split('.').reduce((value, key) => value?.[key], chrome)]));

const report = { api, ok: false };
try {
  const status = await chrome.runtime.sendMessage({ type: 'shomer:status' });
  report.status = status;
  if (!status?.modelReady || !status.persistentCacheReady) throw new Error('MediaPipe or asset manifest unavailable');

  const canvas = new OffscreenCanvas(300, 180);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#4382a9';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const { scoreArtwork } = await import('./lib/artwork.mjs');
  report.artworkScore = await scoreArtwork(canvas, canvas.width, canvas.height);
  if (!Number.isFinite(report.artworkScore)) throw new Error('TinyCLIP inference failed');

  report.rulesets = await chrome.declarativeNetRequest.getEnabledRulesets();
  if (!report.rulesets.includes('block_page_images')) throw new Error('Image ruleset inactive');
  report.ok = true;
} catch (error) {
  report.error = String(error);
}
document.documentElement.dataset.result = JSON.stringify(report);
