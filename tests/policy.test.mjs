import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decide, tilesFor, POLICY, displayBucket, leaseFresh, NETFREE_LEASE } from '../extension/lib/policy.js';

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
  assert.equal(strip(embedded), strip(css).replace(/^@scope\(:root:not\(\[data-shomer-paused\]\)\)\{(.*)\}$/, '$1').replaceAll(':scope[', 'html['));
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

// ---- D41/D43: דרגות, תקרה, ציונים
import { LEVELS, LEVEL_ORDER, DEFAULT_LEVEL, CEILING, clampPolicy, levelThresholds, normalizeLevel, isMoreLenient } from '../extension/lib/policy.js';

test('levels: default is strict; no level is above the ceiling', () => {
  assert.equal(DEFAULT_LEVEL, 'strict');
  assert.deepEqual(levelThresholds(undefined), { personScore: 0.12, faceScore: 0.3 });
  assert.deepEqual(levelThresholds('nonsense'), levelThresholds('strict'));
  for (const name of LEVEL_ORDER) {
    const t = LEVELS[name];
    assert.ok(t.personScore <= CEILING.personScore && t.faceScore <= CEILING.faceScore, name);
  }
  assert.ok(CEILING.personScore <= 0.2, 'person 0.25 already let a clear figure through (site-test 2026-12-02)');
});

test('clampPolicy: values above the ceiling or invalid are clamped / reset', () => {
  assert.deepEqual(clampPolicy({ personScore: 0.9, faceScore: 1 }), { personScore: CEILING.personScore, faceScore: CEILING.faceScore });
  assert.deepEqual(clampPolicy({ personScore: 'x', faceScore: NaN }), { personScore: 0.12, faceScore: 0.3 });
  assert.deepEqual(clampPolicy(null), { personScore: 0.12, faceScore: 0.3 });
});

test('decide: thresholds per level, and "relaxed" marks what strict would have blocked', () => {
  const mid = { maxPerson: 0.15, maxFace: 0.5 };
  assert.equal(decide(mid, levelThresholds('strict')).ok, false);
  const n = decide(mid, levelThresholds('normal'));
  assert.equal(n.ok, true);
  assert.equal(n.relaxed, true);
  const clean = decide({ maxPerson: 0.06, maxFace: 0.1 }, levelThresholds('normal'));
  assert.equal(clean.ok, true);
  assert.equal(clean.relaxed, false);
  assert.equal(decide({ maxPerson: 0.19, maxFace: 0 }, levelThresholds('normal')).reason, 'person');
  // גם אם מישהו מעביר ספים גבוהים – התקרה גוברת
  assert.equal(decide({ maxPerson: 0.21, maxFace: 0 }, { personScore: 0.9, faceScore: 0.9 }).ok, false);
  assert.equal(decide({ maxPerson: 0, maxFace: 0.86 }, { personScore: 0.9, faceScore: 0.99 }).ok, false);
});

test('level changes: only moving to a more lenient level needs confirmation', () => {
  assert.equal(isMoreLenient('strict', 'normal'), true);
  assert.equal(isMoreLenient('normal', 'lenient'), true);
  assert.equal(isMoreLenient('lenient', 'strict'), false);
  assert.equal(isMoreLenient('strict', 'strict'), false);
  assert.equal(normalizeLevel('lenient'), 'lenient');
  assert.equal(normalizeLevel('__proto__'), 'strict');
});

test('D61: NetFree lease is fresh only for a confirmed, recent, non-future check', () => {
  const now = 1_000_000;
  const { LEASE_MS, RENEW_MS, HOLD_MS } = NETFREE_LEASE;
  assert.equal(leaseFresh(0, now), false, 'no confirmation');
  assert.equal(leaseFresh(now, now), true);
  assert.equal(leaseFresh(now - LEASE_MS + 1, now), true);
  assert.equal(leaseFresh(now - LEASE_MS, now), false, 'expired at exactly LEASE_MS');
  assert.equal(leaseFresh(now + 5, now), false, 'clock moved back');
  assert.ok(RENEW_MS * 2 < LEASE_MS, 'at least two renewals fit in a lease');
  assert.ok(HOLD_MS > 2500, 'hold waits longer than the NetFree request timeout');
});
