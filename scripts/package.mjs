// אורז את תיקיית extension לקובץ zip ב-dist/ (לטעינה ידנית או להעלאה לחנות).
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { version } = JSON.parse(readFileSync(path.join(root, 'extension', 'manifest.json'), 'utf8'));
const dist = path.join(root, 'dist');
mkdirSync(dist, { recursive: true });
const out = path.join(dist, `shomer-einayim-plus-${version}.zip`);
rmSync(out, { force: true });
execFileSync('zip', ['-r', '-q', out, '.', '-x', '.*'], { cwd: path.join(root, 'extension'), stdio: 'inherit' });
// רישיונות בתוך החבילה
execFileSync('zip', ['-q', '-j', out, path.join(root, 'LICENSE'), path.join(root, 'THIRD_PARTY.md')], { stdio: 'inherit' });
console.log('נוצר: ' + path.relative(root, out));
