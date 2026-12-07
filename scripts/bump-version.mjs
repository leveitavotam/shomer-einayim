// מעלה את מספר הגרסה ב-extension/manifest.json וב-package.json יחד. שימוש: node scripts/bump-version.mjs [patch|minor|major]
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const kind = process.argv[2] || 'patch';
const files = ['extension/manifest.json', 'package.json'].map((f) => path.join(root, f));
const cur = JSON.parse(readFileSync(files[0], 'utf8')).version;
const p = cur.split('.').map(Number);
while (p.length < 3) p.push(0);
if (kind === 'major') { p[0]++; p[1] = 0; p[2] = 0; }
else if (kind === 'minor') { p[1]++; p[2] = 0; }
else if (kind === 'patch') { p[2]++; }
else throw new Error('bump: patch | minor | major');
const next = p.join('.');
for (const f of files) {
  const s = readFileSync(f, 'utf8');
  const out = s.replace(/("version"\s*:\s*")[^"]+(")/, `$1${next}$2`);
  if (out === s) throw new Error('version not found in ' + f);
  writeFileSync(f, out);
}
console.log(next);
