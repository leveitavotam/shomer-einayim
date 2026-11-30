import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const code = readFileSync(new URL('../extension/content/placeholder.js', import.meta.url), 'utf8');
const ctx = vm.createContext({});
vm.runInContext(code, ctx);
const placeholder = ctx.__shomerPlaceholder;
const svgOf = (url) => decodeURIComponent(url.replace(/^data:image\/svg\+xml;charset=utf-8,/, ''));

test('placeholder keeps original natural size', () => {
  const svg = svgOf(placeholder(1200, 675));
  assert.match(svg, /viewBox="0 0 1200 675"/);
  assert.match(svg, /width="1200" height="675"/);
  assert.match(svg, /התמונה נחסמה/);
  assert.match(svg, /שומר עיניים/);
});

test('small placeholder: icon only, no text', () => {
  const svg = svgOf(placeholder(80, 50));
  assert.doesNotMatch(svg, /<text/);
  assert.match(svg, /<circle/);
});

test('unknown size: no width/height (layout decided by the site), still valid', () => {
  for (const args of [[], [undefined, undefined], [NaN, NaN], [0, 0]]) {
    const svg = svgOf(placeholder(...args));
    assert.doesNotMatch(svg, /width="\d+" height="\d+" preserve/);
    assert.match(svg, /^<svg[\s\S]*<\/svg>$/);
    assert.doesNotMatch(svg, /NaN|undefined/);
  }
});

test('no NaN for extreme sizes', () => {
  for (const [w, h] of [[1, 1], [5000, 20], [20, 5000], [24, 24]]) {
    assert.doesNotMatch(svgOf(placeholder(w, h)), /NaN|Infinity/);
  }
});
