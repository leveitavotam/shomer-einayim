// בונה סט בדיקה מוויקישיתוף (Wikimedia Commons) לניסוי G1 (איורים):
//   pos – איורים/ציורים/צלליות/פיקטוגרמות של אנשים (מה שצריך לחסום)
//   neg – אייקונים, לוגואים, מוצרים, מפות, גרפים, נוף (מה שאפשר להציג)
// התוויות לפי שאילתת החיפוש, ולכן "רועשות" חלקית, אבל מספיקות להשוואה בין שיטות.
// פלט: set.json + page.html (דף עם כל התמונות, לבדיקה ע"י התוסף).
// שימוש: node tools/clip-eval/build-set.mjs --out=DIR [--per=30]
// רץ רק ב-CI (צריך אינטרנט). לא שומר תמונות – רק כתובות.

import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const arg = (n, d = '') => { const a = process.argv.find((x) => x.startsWith(`--${n}=`)); return a ? a.slice(n.length + 3) : d; };
const out = path.resolve(arg('out', 'clip-eval-out'));
const PER = Number(arg('per', '30'));
const UA = 'ShomerEinayimEval/0.1 (https://github.com/leveitavotam/shomer-einayim-plus; research test set)';

const QUERIES = {
  pos: [
    'human anatomy diagram',
    'human body illustration',
    'person line drawing',
    'people clipart',
    'person silhouette',
    'pictogram person',
    'cartoon person',
    'fashion illustration',
    'portrait drawing',
    'people infographic'
  ],
  neg: [
    'company logo svg',
    'icon set',
    'food packaging',
    'kitchen utensil',
    'world map',
    'bar chart',
    'landscape painting',
    'electronic device product',
    'flag',
    'building architecture drawing'
  ]
};

async function search(q) {
  const u = new URL('https://commons.wikimedia.org/w/api.php');
  Object.entries({
    action: 'query', format: 'json', generator: 'search', gsrnamespace: '6',
    gsrsearch: `${q} filetype:bitmap|drawing`, gsrlimit: String(PER),
    prop: 'imageinfo', iiprop: 'url|size|mime', iiurlwidth: '400'
  }).forEach(([k, v]) => u.searchParams.set(k, v));
  const r = await fetch(u, { headers: { 'user-agent': UA } });
  if (!r.ok) throw new Error(`commons ${r.status}`);
  const j = await r.json();
  return Object.values(j.query?.pages || {})
    .map((p) => p.imageinfo?.[0])
    .filter((ii) => ii && ii.thumburl && /image\/(png|jpeg|svg\+xml|webp)/.test(ii.mime))
    .map((ii) => ii.thumburl);
}

const set = [];
const seen = new Set();

// מקרה הפספוס המתועד (G1): האיור מוויקיפדיה העברית
try {
  const u = new URL('https://he.wikipedia.org/w/api.php');
  Object.entries({ action: 'query', format: 'json', titles: 'File:Illu_endocrine_system_heb.PNG', prop: 'imageinfo', iiprop: 'url', iiurlwidth: '263' })
    .forEach(([k, v]) => u.searchParams.set(k, v));
  const j = await (await fetch(u, { headers: { 'user-agent': UA } })).json();
  const ii = Object.values(j.query?.pages || {})[0]?.imageinfo?.[0];
  if (ii?.thumburl) { set.push({ group: 'pos', query: 'known-miss (G1)', url: ii.thumburl }); seen.add(ii.thumburl); }
} catch (e) { console.log('known-miss lookup failed'); }
for (const [group, qs] of Object.entries(QUERIES)) {
  for (const q of qs) {
    try {
      for (const url of await search(q)) {
        if (seen.has(url)) continue;
        seen.add(url);
        set.push({ group, query: q, url });
      }
    } catch (e) {
      console.log(`query failed (${group}): ${e.message}`);
    }
    await new Promise((r) => setTimeout(r, 300));
  }
}

mkdirSync(out, { recursive: true });
writeFileSync(path.join(out, 'set.json'), JSON.stringify(set, null, 1));
const esc = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
// דפים של 40 תמונות, כדי שכולן ייבדקו בלי גלילה ארוכה
const PAGE = 40;
const pages = [];
for (let i = 0; i < set.length; i += PAGE) {
  const name = `page-${String(pages.length + 1).padStart(2, '0')}.html`;
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>eval</title>
<style>body{margin:0;display:flex;flex-wrap:wrap;gap:4px}img{width:240px;height:240px;object-fit:contain;background:#fff}</style>
</head><body>${set.slice(i, i + PAGE).map((s) => `<img src="${esc(s.url)}">`).join('\n')}</body></html>`;
  writeFileSync(path.join(out, name), html);
  pages.push(name);
}
writeFileSync(path.join(out, 'pages.txt'), pages.join('\n') + '\n');
const counts = set.reduce((a, s) => ((a[s.group] = (a[s.group] || 0) + 1), a), {});
console.log(JSON.stringify(counts));
