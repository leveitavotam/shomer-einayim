// מודל ציורים מזויף לבדיקה (D68): ממוצע צהבהב = "ציור דמות" (0.9), אחרת 0.1.
export const artStats = { loaded: true, loadMs: 0, runs: 0 };
export async function scoreArtwork(source) {
  artStats.runs++;
  const c = new OffscreenCanvas(32, 32);
  const g = c.getContext('2d');
  g.drawImage(source, 0, 0, 32, 32);
  const d = g.getImageData(0, 0, 32, 32).data;
  let r = 0, gr = 0, b = 0;
  for (let i = 0; i < d.length; i += 4) { r += d[i]; gr += d[i + 1]; b += d[i + 2]; }
  const n = d.length / 4;
  return r / n > 150 && gr / n > 150 && b / n < 100 ? 0.9 : 0.1;
}
