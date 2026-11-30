import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decide, tilesFor, POLICY, displayBucket } from '../extension/lib/policy.js';

test('decide: any person or face blocks', () => {
  assert.equal(decide({ persons: 0, faces: 0 }).ok, true);
  assert.equal(decide({ persons: 1, faces: 0 }).ok, false);
  assert.equal(decide({ persons: 0, faces: 2 }).ok, false);
});

test('tiles: small image = whole only; large image = whole + overlapping grid covering everything', () => {
  assert.equal(tilesFor(60, 50).length, 1);
  for (const [w, h] of [[1200, 800], [3000, 2000], [2000, 100], [100, 2000]]) {
    const tiles = tilesFor(w, h);
    assert.ok(tiles.length > 1, `${w}x${h}`);
    // כל פיקסל בפינה הימנית-תחתונה מכוסה ע"י אזור כלשהו מלבד התמונה המלאה
    const covered = tiles.slice(1).some((t) => t.x + t.w >= w - 1 && t.y + t.h >= h - 1);
    assert.ok(covered, `bottom-right covered for ${w}x${h}`);
    for (const t of tiles) {
      assert.ok(t.x >= 0 && t.y >= 0 && t.x + t.w <= w + 1 && t.y + t.h <= h + 1, JSON.stringify(t));
    }
  }
  assert.ok(POLICY.personScore < 0.5, 'threshold must stay conservative');
});

test('shadow-DOM CSS in content.js matches hide.css', () => {
  const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, '');
  const css = readFileSync(new URL('../extension/content/hide.css', import.meta.url), 'utf8');
  const js = readFileSync(new URL('../extension/content/content.js', import.meta.url), 'utf8');
  const embedded = js.match(/const SHADOW_CSS = `([\s\S]*?)`;/)[1];
  assert.equal(strip(embedded), strip(css));
});

test('tiles depend on displayed size: big image shown small = no tiles; shown big = tiles', () => {
  assert.equal(tilesFor(2000, 1500, 60).length, 1);
  assert.ok(tilesFor(2000, 1500, 116).length > 1, 'D38: big image shown at 116px must tile (walla leaks)');
  assert.ok(tilesFor(2000, 1500, 300).length > 1);
  assert.ok(tilesFor(2000, 1500, 1200).length > 1);
  assert.ok(tilesFor(2000, 1500, 0).length > 1, 'unknown display size must tile (safe default)');
  assert.equal(tilesFor(60, 50, 2000).length, 1, 'small natural image never tiles');
});

test('cache bucket: only known small display is S', () => {
  assert.equal(displayBucket(0), 'L');
  assert.equal(displayBucket(60), 'S');
  assert.equal(displayBucket(POLICY.tileThresholdPx + 1), 'L');
});

test('banner is split into near-square tiles', () => {
  const t = tilesFor(300, 93, 227);
  assert.ok(t.length >= 4, String(t.length));
  for (const x of t.slice(1)) assert.ok(x.w / x.h < 1.6 && x.h / x.w < 1.6, JSON.stringify(x));
  assert.ok(t.slice(1).some((x) => x.x + x.w >= 299));
});
