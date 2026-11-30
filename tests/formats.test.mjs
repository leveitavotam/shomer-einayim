import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sniffFormat, isAnimated, gifFrameCount } from '../extension/lib/formats.js';

const enc = (s) => new TextEncoder().encode(s);

// GIF מינימלי: 1x1, בלי טבלת צבעים גלובלית, n פריימים
function gif(frames) {
  const parts = [...enc('GIF89a'), 1, 0, 1, 0, 0x00, 0, 0];
  for (let i = 0; i < frames; i++) {
    parts.push(0x21, 0xf9, 4, 0, 10, 0, 0, 0);            // graphic control ext
    parts.push(0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0x00);        // image descriptor
    parts.push(2, 2, 0x4c, 0x01, 0);                        // LZW data
  }
  parts.push(0x3b);
  return new Uint8Array(parts);
}

function png(chunks) {
  const out = [0x89, ...enc('PNG\r\n\x1a\n')];
  for (const type of chunks) out.push(0, 0, 0, 0, ...enc(type), 0, 0, 0, 0);
  return new Uint8Array(out);
}

test('sniff: jpeg/png/gif/webp/svg/unknown', () => {
  assert.equal(sniffFormat(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0])).kind, 'jpeg');
  assert.equal(sniffFormat(png(['IHDR', 'IDAT'])).kind, 'png');
  assert.equal(sniffFormat(gif(1)).kind, 'gif');
  assert.equal(sniffFormat(enc('RIFF\0\0\0\0WEBPVP8 ')).kind, 'webp');
  assert.equal(sniffFormat(enc('<?xml version="1.0"?><svg xmlns="x"></svg>')).kind, 'svg');
  assert.equal(sniffFormat(enc('  <svg></svg>')).kind, 'svg');
  assert.equal(sniffFormat(enc('<!doctype html><html><svg></svg></html>')).kind, 'unknown');
  assert.equal(sniffFormat(enc('hello world')).kind, 'unknown');
});

test('gif: static vs animated vs corrupt', () => {
  assert.equal(gifFrameCount(gif(1)), 1);
  assert.equal(isAnimated(gif(1), 'gif'), false);
  assert.equal(isAnimated(gif(3), 'gif'), true);
  assert.equal(isAnimated(gif(1).slice(0, 20), 'gif'), true, 'corrupt gif must count as animated (fail closed)');
});

test('png: APNG detected', () => {
  assert.equal(isAnimated(png(['IHDR', 'IDAT', 'IEND']), 'png'), false);
  assert.equal(isAnimated(png(['IHDR', 'acTL', 'IDAT']), 'png'), true);
});

test('webp: VP8X animation flag', () => {
  const b = new Uint8Array(30);
  b.set(enc('RIFF'), 0); b.set(enc('WEBP'), 8); b.set(enc('VP8X'), 12);
  assert.equal(isAnimated(b, 'webp'), false);
  b[20] = 0x02;
  assert.equal(isAnimated(b, 'webp'), true);
});

test('avif: avis brand = animated', () => {
  const ftyp = (brand) => { const b = new Uint8Array(32); b.set([0, 0, 0, 24], 0); b.set(enc('ftyp'), 4); b.set(enc(brand), 8); return b; };
  assert.equal(sniffFormat(ftyp('avif')).kind, 'avif');
  assert.equal(isAnimated(ftyp('avif'), 'avif'), false);
  assert.equal(isAnimated(ftyp('avis'), 'avif'), true);
});

test('svg: animation detected', () => {
  assert.equal(isAnimated(enc('<svg><rect/></svg>'), 'svg'), false);
  assert.equal(isAnimated(enc('<svg><animate attributeName="x"/></svg>'), 'svg'), true);
  assert.equal(isAnimated(enc('<svg><style>@keyframes a{}</style></svg>'), 'svg'), true);
});
