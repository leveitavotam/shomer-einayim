// משווה על סט הבדיקה (build-set.mjs) את התוסף הנוכחי מול CLIP (zero-shot), ומול שילוב של שניהם.
// קלט: set.json (מהסט), report.json (מבודק האתרים שרץ על דפי הסט). פלט: clip-summary.md, clip.json.
// שימוש: node tools/clip-eval/clip-eval.mjs --set=DIR --report=DIR --out=DIR [--model=Xenova/clip-vit-base-patch32] [--quiet]
// דורש: npm install --no-save @huggingface/transformers

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';

const arg = (n, d = '') => { const a = process.argv.find((x) => x.startsWith(`--${n}=`)); return a ? a.slice(n.length + 3) : d; };
const setDir = path.resolve(arg('set', 'clip-eval-set'));
const reportDir = path.resolve(arg('report', 'out'));
const out = path.resolve(arg('out', 'out'));
const MODEL = arg('model', 'Xenova/clip-vit-base-patch32');
const UA = 'ShomerEinayimEval/0.1 (https://github.com/leveitavotam/shomer-einayim-plus; research test set)';

// "אדם" – כולל ציור, צללית, איור, דמות מצוירת
const POS = ['a photo of a person', 'a drawing of a person', 'an illustration of the human body', 'an anatomy diagram of a human',
  'a silhouette of a person', 'a cartoon character', 'a pictogram of a person', 'a woman', 'a man', 'a group of people', 'a face'];
const NEG = ['a logo', 'an icon', 'a product package', 'food', 'a kitchen utensil', 'a map', 'a chart', 'text', 'a landscape',
  'an animal', 'a building', 'a flag', 'an electronic device', 'an abstract pattern', 'an object'];
const LABELS = [...POS, ...NEG];

const set = JSON.parse(readFileSync(path.join(setDir, 'set.json'), 'utf8'));
const report = JSON.parse(readFileSync(path.join(reportDir, 'report.json'), 'utf8'));
const verdict = new Map();
for (const s of report.sites) for (const e of s.log || []) verdict.set(e.url, e);

const { pipeline, RawImage } = await import('@huggingface/transformers');
const clip = await pipeline('zero-shot-image-classification', MODEL);

const rows = [];
let i = 0;
for (const item of set) {
  i++;
  const v = verdict.get(item.url);
  const row = { ...item, ext: v ? (v.ok ? 'show' : (['person', 'face'].includes(v.reason) ? 'block' : 'other:' + v.reason)) : 'none', extScore: v?.score };
  try {
    const r = await fetch(item.url, { headers: { 'user-agent': UA } });
    if (!r.ok) throw new Error('http ' + r.status);
    const img = await RawImage.fromBlob(new Blob([await r.arrayBuffer()]));
    const t0 = Date.now();
    const res = await clip(img, LABELS, { hypothesis_template: '{}' });
    row.clipMs = Date.now() - t0;
    row.pPerson = Math.round(res.filter((x) => POS.includes(x.label)).reduce((a, x) => a + x.score, 0) * 1000) / 1000;
    row.top = res[0].label;
  } catch (e) {
    row.err = String(e && e.message || e).slice(0, 60);
  }
  rows.push(row);
  if (i % 50 === 0) console.log(`${i}/${set.length}`);
}

const pct = (a, b) => (b ? Math.round((100 * a) / b) + '%' : '–');
const usable = rows.filter((r) => typeof r.pPerson === 'number' && (r.ext === 'show' || r.ext === 'block'));
const pos = usable.filter((r) => r.group === 'pos');
const neg = usable.filter((r) => r.group === 'neg');
const L = [];
L.push(`# ניסוי CLIP מול התוסף (G1: איורים)`, '');
L.push(`- מודל: ${MODEL} · תוויות: ${POS.length} "אדם" מול ${NEG.length} "לא אדם" · P(אדם) = סכום ההסתברויות של תוויות "אדם"`);
L.push(`- סט: ${rows.length} תמונות; שמישות להשוואה (יש החלטה של התוסף + CLIP): pos ${pos.length}, neg ${neg.length}`);
const ms = rows.filter((r) => r.clipMs).map((r) => r.clipMs).sort((a, b) => a - b);
if (ms.length) L.push(`- זמן CLIP בשרת (CPU, node): חציון ${ms[Math.floor(ms.length / 2)]} מ"ש`);
L.push('', '## תוצאות', '', '| שיטה | איורי אנשים שנחסמו (pos) | חסימות שגויות (neg) |', '|---|---|---|');
const extPos = pos.filter((r) => r.ext === 'block').length, extNeg = neg.filter((r) => r.ext === 'block').length;
L.push(`| התוסף הנוכחי | ${pct(extPos, pos.length)} (${extPos}/${pos.length}) | ${pct(extNeg, neg.length)} (${extNeg}/${neg.length}) |`);
const table = {};
for (const t of [0.2, 0.3, 0.4, 0.5, 0.6, 0.7]) {
  const cp = pos.filter((r) => r.pPerson >= t).length, cn = neg.filter((r) => r.pPerson >= t).length;
  const op = pos.filter((r) => r.pPerson >= t || r.ext === 'block').length, on = neg.filter((r) => r.pPerson >= t || r.ext === 'block').length;
  const ap = pos.filter((r) => r.pPerson >= t && r.ext === 'block').length, an = neg.filter((r) => r.pPerson >= t && r.ext === 'block').length;
  L.push(`| CLIP ≥ ${t * 100}% | ${pct(cp, pos.length)} (${cp}) | ${pct(cn, neg.length)} (${cn}) |`);
  L.push(`| התוסף **או** CLIP ≥ ${t * 100}% | ${pct(op, pos.length)} (${op}) | ${pct(on, neg.length)} (${on}) |`);
  L.push(`| התוסף **וגם** CLIP ≥ ${t * 100}% | ${pct(ap, pos.length)} (${ap}) | ${pct(an, neg.length)} (${an}) |`);
  table[t] = { clip: [cp, cn], or: [op, on], and: [ap, an] };
}
L.push('', '## לפי שאילתה', '', '| קבוצה | שאילתה | n | התוסף חסם | CLIP ≥50% |', '|---|---|---|---|---|');
const byQ = {};
for (const r of usable) (byQ[r.group + '|' + r.query] ||= []).push(r);
for (const [k, rs] of Object.entries(byQ)) {
  const [g, q] = k.split('|');
  L.push(`| ${g} | ${q} | ${rs.length} | ${pct(rs.filter((r) => r.ext === 'block').length, rs.length)} | ${pct(rs.filter((r) => r.pPerson >= 0.5).length, rs.length)} |`);
}
L.push('', '## איורי אנשים שהתוסף **הציג** (פספוסים), עם P(אדם) של CLIP', '', '| שאילתה | CLIP | תווית מובילה | כתובת |', '|---|---|---|---|');
for (const r of pos.filter((r) => r.ext === 'show').sort((a, b) => a.pPerson - b.pPerson)) L.push(`| ${r.query} | ${pct(r.pPerson, 1)} | ${r.top} | ${r.url} |`);
const known = rows.find((r) => r.query.startsWith('known-miss'));
if (known) L.splice(4, 0, `- **המקרה המתועד (איור ויקיפדיה):** התוסף: ${known.ext}${known.extScore ? ' ' + pct(known.extScore, 1) : ''} · CLIP: P(אדם) ${pct(known.pPerson ?? 0, 1)} (תווית מובילה: ${known.top || known.err})`);

mkdirSync(out, { recursive: true });
writeFileSync(path.join(out, 'clip.json'), JSON.stringify({ model: MODEL, labels: { POS, NEG }, table, rows }, null, 1));
writeFileSync(path.join(out, 'clip-summary.md'), L.join('\n'));
if (process.argv.includes('--quiet')) console.log(JSON.stringify({ pos: pos.length, neg: neg.length, extPos, extNeg, table }));
else console.log(L.slice(0, 20).join('\n'));
