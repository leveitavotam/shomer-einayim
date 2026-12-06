// "חוות דעת שנייה": מריץ מודל גדול ומדויק (DETR ResNet-50, ‏Apache 2.0, דרך transformers.js)
// על התמונות שהתוסף בדק באתרים, ומשווה להחלטת התוסף:
//   * חשד לפספוס  – התוסף הציג, והמודל הגדול רואה אדם בוודאות גבוהה  ← הכי חשוב
//   * חשד לחסימה שגויה – התוסף חסם בגלל אדם/פנים, והמודל הגדול לא רואה אדם
// התמונות נבדקות בזיכרון בלבד ולא נשמרות. כותב summary.md ומעדכן report.json.
//
// שימוש: node tools/site-test/second-opinion.mjs --out=DIR [--max=600]
// דורש: npm install --no-save @huggingface/transformers

import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const arg = (name, def = '') => {
  const a = process.argv.find((x) => x.startsWith(`--${name}=`));
  return a ? a.slice(name.length + 3) : def;
};
const out = path.resolve(arg('out', 'site-test-out'));
const MAX = Number(arg('max', '600'));
const LEAK = 0.5;        // מעל זה: המודל הגדול בטוח שיש אדם
const CLEAR = 0.2;       // מתחת לזה: המודל הגדול לא רואה אדם

const report = JSON.parse(readFileSync(path.join(out, 'report.json'), 'utf8'));
// בלי חוות דעת שנייה (--max=0) לא טוענים את המודל בכלל
let RawImage = null, detector = null;
if (MAX > 0) {
  const tf = await import('@huggingface/transformers');
  RawImage = tf.RawImage;
  tf.env.allowLocalModels = false;
  detector = await tf.pipeline('object-detection', 'Xenova/detr-resnet-50');
}

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36';
const cache = new Map();
let done = 0;

async function personScore(url, page) {
  if (cache.has(url)) return cache.get(url);
  const p = (async () => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 20000);
    try {
      const resp = await fetch(url, { headers: { 'user-agent': UA, referer: page || url }, signal: ctrl.signal });
      if (!resp.ok) return { error: 'http ' + resp.status };
      const blob = new Blob([await resp.arrayBuffer()]);
      const img = await RawImage.fromBlob(blob);
      const dets = await detector(img, { threshold: 0.1, percentage: true });
      const persons = dets.filter((d) => d.label === 'person');
      // גודל הדמות (לשאלה "האם היא ברורה"): גובה ושטח יחסיים של הדמות הגדולה ביותר שזוהתה בוודאות ≥ LEAK
      const sure = persons.filter((d) => d.score >= LEAK);
      const r3 = (v) => Math.round(v * 1000) / 1000;
      const hmax = sure.length ? r3(Math.max(...sure.map((d) => d.box.ymax - d.box.ymin))) : 0;
      const amax = sure.length ? r3(Math.max(...sure.map((d) => (d.box.xmax - d.box.xmin) * (d.box.ymax - d.box.ymin)))) : 0;
      return { person: persons.length ? r3(Math.max(...persons.map((d) => d.score))) : 0, n: persons.length, hmax, amax };
    } catch (e) {
      return { error: String(e && e.message || e).slice(0, 80) };
    } finally {
      clearTimeout(timer);
    }
  })();
  cache.set(url, p);
  return p;
}

const pct = (v) => (typeof v === 'number' ? Math.round(v * 100) + '%' : '–');
const lines = [];
lines.push(`# דוח בדיקת אתרים`, '');
lines.push(`- התחלה: ${report.startedAt}`);
lines.push(`- דרגת חסימה: ${report.level || 'strict'} · מודל ציורים: ${report.artMode || 'probe'}`);
if (report.artSites) lines.push(`- **אתרים שסומנו כאתרי ציורים (D68):** ${report.artSites.length ? report.artSites.join(', ') : 'אין'}`);
{
  // D66: עומס
  const e = report.engineEnd || {};
  const settled = report.sites.filter((s) => typeof s.settleSec === 'number');
  const avg = settled.length ? Math.round(settled.reduce((a, s) => a + s.settleSec, 0) / settled.length) : '–';
  lines.push(`- **עומס:** זיכרון תהליכי התוסף ${report.rssStartMB ?? '–'}MB בהתחלה, עד ${report.rssMaxMB ?? '–'}MB · ערימת JS של המסמך הנסתר בסוף ${e.heapMB ?? '–'}MB · טעינה ראשונה של מודל הציורים ${e.art && e.art.loadMs != null ? e.art.loadMs + ' מ"ש' : 'לא נטען'} (${e.art ? e.art.runs : 0} בדיקות) · זמן ממוצע עד שאין ממתינות ${avg} שניות, ${settled.filter((s) => !s.settled).length} אתרים לא הספיקו`);
}
lines.push(`- מנוע: ${report.engine && report.engine.modelReady ? 'פעיל' : 'לא פעיל'} (${report.engine && report.engine.delegate || '?'})${report.engine && report.engine.error ? ' – ' + report.engine.error : ''}`);
lines.push(`- חוות דעת שנייה: DETR ResNet-50. "חשד לפספוס" = הוצגה והמודל הגדול רואה אדם ≥${pct(LEAK)}. "חשד לחסימה שגויה" = נחסמה בגלל אדם/פנים והמודל הגדול רואה אדם <${pct(CLEAR)}.`, '');

const totals = { checked: 0, approved: 0, blocked: 0, leaks: 0, falseBlocks: 0, secondErrors: 0 };
// D64: ניסוי בדיקת ציורים בכל האתרים. לכל סף: כמה תמונות שאושרו היו נחסמות, וכמה מהן המודל הגדול רואה בהן אדם.
const ART_THR = [0.3, 0.4, 0.5];
// אפשרות 1: רק תמונות בינוניות ומעלה (צלע קצרה ≥120, יחס צלעות 0.5–2), בלי לוגואים וסמלים
const midSize = (e) => Math.min(e.w, e.h) >= 120 && e.w / e.h >= 0.5 && e.w / e.h <= 2;
const artMid = { probed: 0, blocked: 0 };
const art = { probed: 0, ms: [], byThr: Object.fromEntries(ART_THR.map((t) => [t, { blocked: 0, person: 0, clear: 0 }])) };

for (const site of report.sites) {
  lines.push(`## ${site.host}`, '');
  lines.push(`- כתובת: ${site.url}`);
  if (!site.ok) { lines.push(`- **שגיאה:** ${site.error}`, ''); }
  if (site.title) lines.push(`- כותרת: ${site.title}`);
  if (site.dom) {
    const c = site.dom.counts;
    lines.push(`- בדף בסוף: הוצגו ${c.approved}, נחסמו ${c.blocked}, ממתינות ${c.pending}, בלי מקור ${c.hiddenNoSrc}, אחר ${c.other}`);
  }
  if (site.shots) lines.push(`- צילומי מסך: ${site.shots.map((s) => `[${path.basename(s)}](${s})`).join(' · ')}`);
  lines.push(`- זמן: ${site.seconds} שניות${typeof site.settleSec === 'number' ? ` · עד שאין ממתינות: ${site.settleSec} שניות${site.settled ? '' : ' (לא הספיק)'}` : ''}${site.rssMB != null ? ` · זיכרון התוסף: ${site.rssMB}MB` : ''}`);

  const seen = new Set();
  const entries = (site.log || []).filter((e) => {
    if (seen.has(e.url)) return false;
    seen.add(e.url);
    return true;
  });
  const reasons = {};
  for (const e of entries) reasons[e.reason] = (reasons[e.reason] || 0) + 1;
  lines.push(`- החלטות המנוע (ייחודיות): ${entries.length} – ${Object.entries(reasons).map(([k, v]) => `${k}: ${v}`).join(', ')}`);
  const ms = entries.filter((e) => e.ms > 0).map((e) => e.ms).sort((a, b) => a - b);
  if (ms.length) lines.push(`- זמן תשובה למנוע: חציון ${ms[Math.floor(ms.length / 2)]} מ"ש, 90% ${ms[Math.floor(ms.length * 0.9)]} מ"ש`);

  const leaks = [], falseBlocks = [], scoreHist = { person: [], face: [] };
  for (const e of entries) {
    totals.checked++;
    if (e.ok) totals.approved++; else totals.blocked++;
    if (e.reason === 'person' || e.reason === 'face') scoreHist[e.reason].push(e.score);
    if (!/^https?:/.test(e.url) || done >= MAX) continue;
    if (!(e.ok || e.reason === 'person' || e.reason === 'face')) continue;
    done++;
    e.second = await personScore(e.url, e.page);
    if (e.second.error) { totals.secondErrors++; continue; }
    if (e.ok && e.second.person >= LEAK) leaks.push(e);
    if (!e.ok && e.second.person < CLEAR) falseBlocks.push(e);
  }
  totals.leaks += leaks.length;
  totals.falseBlocks += falseBlocks.length;

  const probed = entries.filter((e) => e.ok && typeof e.art === 'number' && e.art >= 0);
  if (probed.length) {
    art.probed += probed.length;
    for (const e of probed) if (midSize(e)) { artMid.probed++; if (e.art >= 0.4) artMid.blocked++; }
    for (const e of probed) if (e.artMs > 0) art.ms.push(e.artMs);
    const row = ART_THR.map((t) => {
      const hit = probed.filter((e) => e.art >= t);
      const b = art.byThr[t];
      b.blocked += hit.length;
      b.person += hit.filter((e) => e.second && e.second.person >= LEAK).length;
      b.clear += hit.filter((e) => e.second && typeof e.second.person === 'number' && e.second.person < CLEAR).length;
      return `≥${pct(t)}: ${hit.length}`;
    });
    lines.push(`- **ניסוי ציורים:** מתוך ${probed.length} תמונות שאושרו ונבדקו, היו נחסמות ${row.join(' · ')}`);
    const top = probed.filter((e) => e.art >= 0.4).sort((a, b) => b.art - a.art);
    if (top.length) {
      lines.push('', `#### היו נחסמות בבדיקת ציורים (סף 40%)`, '', '| ציור | מודל גדול | מידות | כתובת |', '|---|---|---|---|');
      for (const e of top) lines.push(`| ${pct(e.art)} | ${pct(e.second && e.second.person)} | ${e.w}×${e.h} | ${e.url} |`);
      lines.push('');
    }
  }

  for (const k of ['person', 'face']) {
    const s = scoreHist[k].filter((v) => typeof v === 'number').sort((a, b) => a - b);
    if (s.length) lines.push(`- ודאות התוסף בחסימות "${k}": מינימום ${pct(s[0])}, חציון ${pct(s[Math.floor(s.length / 2)])}, מקסימום ${pct(s[s.length - 1])} (${s.length})`);
  }
  lines.push('');
  if (leaks.length) {
    lines.push(`### ⚠️ חשד לפספוס (${leaks.length})`, '', '| מודל גדול | מידות | מוצג | כתובת |', '|---|---|---|---|');
    for (const e of leaks) lines.push(`| ${pct(e.second.person)} | ${e.w}×${e.h} | ${e.displayPx}px | ${e.url} |`);
    lines.push('');
  }
  if (falseBlocks.length) {
    lines.push(`### חשד לחסימה שגויה (${falseBlocks.length})`, '', '| סיבה | ודאות תוסף | מודל גדול | מידות | כתובת |', '|---|---|---|---|---|');
    for (const e of falseBlocks) lines.push(`| ${e.reason} | ${pct(e.score)} | ${pct(e.second.person)} | ${e.w}×${e.h} | ${e.url} |`);
    lines.push('');
  }
}

lines.splice(5, 0, `- **סיכום:** ${totals.checked} נבדקו, ${totals.approved} הוצגו, ${totals.blocked} נחסמו · **חשד לפספוס: ${totals.leaks}** · חשד לחסימה שגויה: ${totals.falseBlocks} · שגיאות בחוות דעת שנייה: ${totals.secondErrors}`, '');
if (art.probed) {
  const ms = art.ms.sort((a, b) => a - b);
  const rows = ART_THR.map((t) => {
    const b = art.byThr[t];
    return `≥${pct(t)}: ${b.blocked} (${pct(b.blocked / art.probed)}; מודל גדול רואה אדם ב-${b.person}, לא רואה ב-${b.clear})`;
  });
  lines.splice(6, 0, `- **ניסוי ציורים (D64):** ${art.probed} תמונות שאושרו נבדקו גם בבדיקת הציורים. היו נחסמות: ${rows.join(' · ')}. זמן: חציון ${ms[Math.floor(ms.length / 2)] ?? '–'} מ"ש, 90% ${ms[Math.floor(ms.length * 0.9)] ?? '–'} מ"ש`, '');
  lines.splice(7, 0, `- **אפשרות 1 (רק תמונות בינוניות ומעלה, סף 40%):** ${artMid.blocked} מתוך ${artMid.probed} היו נחסמות`, '');
  totals.art = { probed: art.probed, byThr: art.byThr, msMedian: ms[Math.floor(ms.length / 2)] ?? null, mid: artMid };
}
report.totals = totals;
writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
writeFileSync(path.join(out, 'summary.md'), lines.join('\n'));
// --quiet: ביומן הציבורי של Actions מדפיסים רק מספרים, בלי כתובות
if (process.argv.includes('--quiet')) console.log(JSON.stringify(totals));
else console.log(lines.slice(0, 8).join('\n'));
