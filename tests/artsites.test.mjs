import { test } from 'node:test';
import assert from 'node:assert/strict';
import { siteKey, inList, isMidSize, isFlat, ArtSampler, artModeFor, ART_SITES_RELAXED } from '../extension/lib/artsites.js';
import { ART_SITE } from '../extension/lib/policy.js';

test('D68: site keys and lists', () => {
  assert.equal(siteKey('WWW.Gordonart.co.il.'), 'gordonart.co.il');
  assert.ok(inList('www.steimatzky.co.il', ART_SITES_RELAXED));
  assert.ok(inList('shop.e-vrit.co.il', ART_SITES_RELAXED));
  assert.ok(!inList('notsteimatzky.co.il', ART_SITES_RELAXED));
});

test('D68: mid size and flat graphics (D67 measurements)', () => {
  assert.ok(isMidSize(584, 835));
  assert.ok(isMidSize(360, 568));
  assert.ok(!isMidSize(280, 54), 'logo strip');
  assert.ok(!isMidSize(48, 48), 'icon');
  assert.ok(!isMidSize(1920, 60), 'banner');
  assert.ok(isFlat({ colors: 1, alphaPct: 97 }), 'category icon on bug.co.il');
  assert.ok(isFlat({ colors: 40, alphaPct: 0 }));
  assert.ok(!isFlat({ colors: 566, alphaPct: 0 }), 'painting');
  assert.ok(!isFlat({ colors: 118, alphaPct: 44 }), 'wikipedia illustration');
  assert.ok(isFlat(null));
});

test('D68: sampler flags after HITS high scores within SAMPLE images', () => {
  const s = new ArtSampler();
  const k = 'example.com';
  let flagged = false;
  for (let i = 0; i < ART_SITE.SAMPLE; i++) {
    assert.ok(s.take(k));
    const score = i === 3 || i === 7 ? 0.8 : 0.1;
    flagged = s.record(k, 'img' + i, { eligible: true, score }) || flagged;
  }
  assert.ok(flagged);
  assert.equal(s.take(k), false, 'quota used up');
});

test('D68: ineligible and duplicate results free the slot without counting', () => {
  const s = new ArtSampler();
  const k = 'x.com';
  for (let i = 0; i < ART_SITE.SAMPLE; i++) assert.ok(s.take(k));
  assert.equal(s.take(k), false, 'pending slots count toward the quota');
  s.record(k, 'a', { eligible: false });
  assert.ok(s.take(k), 'slot freed');
  s.record(k, 'b', { eligible: true, score: 0.9 });
  s.record(k, 'b', { eligible: true, score: 0.9 });
  assert.equal(s.state(k).n, 1);
  assert.equal(s.state(k).hits, 1);
});

test('D68: art mode by level and site', () => {
  const base = { https: true, flagged: false, canSample: true };
  assert.equal(artModeFor({ ...base, hostname: 'gordonart.co.il', level: 'strict' }), 'full');
  assert.equal(artModeFor({ ...base, hostname: 'www.steimatzky.co.il', level: 'strict' }), false);
  assert.equal(artModeFor({ ...base, hostname: 'www.steimatzky.co.il', level: 'lenient' }), 'full');
  assert.equal(artModeFor({ ...base, hostname: 'news.example', level: 'strict' }), false);
  assert.equal(artModeFor({ ...base, hostname: 'news.example', level: 'normal' }), 'sample');
  assert.equal(artModeFor({ ...base, hostname: 'news.example', level: 'normal', canSample: false }), false);
  assert.equal(artModeFor({ ...base, hostname: 'news.example', level: 'lenient', flagged: true }), 'full');
  assert.equal(artModeFor({ ...base, https: false, hostname: 'gordonart.co.il', level: 'lenient' }), false);
  assert.equal(artModeFor({ ...base, https: false, hostname: 'plain.example', level: 'lenient' }), 'sample');
  assert.equal(artModeFor({ ...base, hostname: '', level: 'lenient' }), false);
});
