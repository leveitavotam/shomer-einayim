import { test } from 'node:test';
import assert from 'node:assert/strict';
import { suspiciousName, baseDomain, inList, dohBlocked, localDecision, SITE_DEFAULTS } from '../extension/lib/sites.js';

test('suspicious names', () => {
  for (const h of ['www.pornhub.com', 'free-xxx-videos.net', 'sexycams.org', 'my.sex-chat.io', 'hentai-world.com', 'a.nsfw.site'])
    assert.equal(suspiciousName(h), true, h);
  for (const h of ['www.essex.ac.uk', 'sussexpolice.uk', 'middlesex.edu', 'ynet.co.il', 'kikar.co.il', 'sefaria.org', 'unisex-shoes.com', 'www.google.com'])
    assert.equal(suspiciousName(h), false, h);
});

test('base domain', () => {
  assert.equal(baseDomain('www.ynet.co.il'), 'ynet.co.il');
  assert.equal(baseDomain('a.b.example.com'), 'example.com');
  assert.equal(baseDomain('example.com'), 'example.com');
});

test('lists match subdomains', () => {
  assert.equal(inList('m.example.com', ['example.com']), true);
  assert.equal(inList('badexample.com', ['example.com']), false);
});

test('DoH answer', () => {
  assert.equal(dohBlocked({ Answer: [{ data: '0.0.0.0' }] }), true);
  assert.equal(dohBlocked({ Answer: [{ data: '93.184.216.34' }] }), false);
  assert.equal(dohBlocked({}), false);
});

test('local decision order: allow beats everything, block list, suspicious name, else ask', () => {
  const s = { ...SITE_DEFAULTS, allow: ['essex-porn-research.example'], block: ['bad.example'] };
  assert.equal(localDecision('essex-porn-research.example', s).verdict, 'allow');
  assert.equal(localDecision('x.bad.example', s).verdict, 'block');
  assert.equal(localDecision('xxx.example', s).reason, 'name');
  assert.equal(localDecision('news.example', s).verdict, 'ask');
});
