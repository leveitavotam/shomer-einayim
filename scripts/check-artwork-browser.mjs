import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

const extension = path.resolve('extension');
const profile = await mkdtemp(path.join(os.tmpdir(), 'shomer-artwork-'));
try {
  const context = await chromium.launchPersistentContext(profile, {
    executablePath: chromium.executablePath(),
    headless: true,
    args: ['--headless=new', `--disable-extensions-except=${extension}`, `--load-extension=${extension}`, '--no-sandbox']
  });
  try {
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
    const page = await context.newPage();
    const id = new URL(worker.url()).hostname;
    await page.goto(`chrome-extension://${id}/popup/popup.html`);
    const score = await page.evaluate(async () => {
      const { scoreArtwork } = await import(chrome.runtime.getURL('lib/artwork.mjs'));
      const source = new OffscreenCanvas(300, 180);
      const context = source.getContext('2d');
      context.fillStyle = '#4382a9';
      context.fillRect(0, 0, source.width, source.height);
      return scoreArtwork(source, source.width, source.height);
    });
    assert(Number.isFinite(score) && score >= 0 && score <= 1);
    console.log('TinyCLIP ran locally under the extension CSP');
  } finally {
    await context.close();
  }
} finally {
  await rm(profile, { recursive: true, force: true });
}
