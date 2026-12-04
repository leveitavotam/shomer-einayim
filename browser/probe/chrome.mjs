import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { chromium } from 'playwright-core';

const [executablePath, extension, fixture] = process.argv.slice(2);
for (let trial = 1; trial <= 3; trial++) {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'shomer-chrome-'));
  try {
    const started = performance.now();
    const context = await chromium.launchPersistentContext(profile, {
      executablePath, headless: false,
      args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`]
    });
    try {
      const worker = context.serviceWorkers().find(worker => worker.url().startsWith('chrome-extension://'))
        ?? await context.waitForEvent('serviceworker', { timeout: 25_000 });
      const installationMs = Math.round(performance.now() - started);
      const page = context.pages()[0] ?? await context.newPage();
      const id = new URL(worker.url()).hostname;
      await page.goto(`chrome-extension://${id}/webview2-probe.html`);
      await page.waitForFunction(() => document.documentElement?.dataset.result, undefined, { timeout: 45_000 });
      const report = JSON.parse(await page.locator('html').getAttribute('data-result'));
      assert.equal(report.ok, true, JSON.stringify(report));
      const navigate = async () => {
        const start = performance.now();
        await page.goto(fixture);
        await page.waitForFunction(() => {
          const image = document.querySelector('#fixture[data-shomer-ok]');
          return image?.complete && image.naturalWidth === 300 && image.currentSrc.startsWith('data:image/');
        });
        return Math.round(performance.now() - start);
      };
      const coldMs = await navigate();
      const warmMs = await navigate();
      console.log(JSON.stringify({ trial, installationMs, coldMs, warmMs, approved: true,
        artworkScore: report.artworkScore, delegate: report.status.delegate }));
    } finally {
      await context.close();
    }
  } finally {
    await rm(profile, { recursive: true, force: true, maxRetries: 5 });
  }
}
