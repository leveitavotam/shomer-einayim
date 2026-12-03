// מודל מזויף לבדיקות מקצה לקצה (בלי אינטרנט ובלי מודלים אמיתיים).
// מחליף את vendor/mediapipe/vision_bundle.mjs בעותק הבדיקה של התוסף.
// "מזהה" לפי צבעים טהורים בתמונה:
//   אדום  (255,0,0) → person, ודאות 0.9
//   ירוק  (0,255,0) → person, ודאות 0.2  (בודק ספים)
//   כחול  (0,0,255) → פנים,   ודאות 0.8
//   סגול  (255,0,255) → פנים, ודאות 0.5  (נחסם במחמירה, מאושר ברגילה = "אושר בזכות הקלה")
// הכול אחר → לא נמצא כלום.

function scan(canvas) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  let red = 0, green = 0, blue = 0, magenta = 0;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    if (r > 200 && g < 50 && b < 50) red++;
    else if (g > 200 && r < 50 && b < 50) green++;
    else if (b > 200 && r < 50 && g < 50) blue++;
    else if (r > 200 && b > 200 && g < 50) magenta++;
  }
  const n = data.length / 4;
  return { red: red / n, green: green / n, blue: blue / n, magenta: magenta / n };
}

export const FilesetResolver = {
  async forVisionTasks() { return { fake: true }; }
};

export const ObjectDetector = {
  async createFromOptions(_fs, opts) {
    if (opts.baseOptions?.delegate === 'GPU') throw new Error('Test fixture uses a stable CPU delegate');
    const min = opts.scoreThreshold ?? 0.5;
    return {
      detect(canvas) {
        const s = scan(canvas);
        const detections = [];
        if (s.red > 0.004) detections.push({ categories: [{ categoryName: 'person', score: 0.9 }] });
        if (s.green > 0.004) detections.push({ categories: [{ categoryName: 'person', score: 0.2 }] });
        return { detections: detections.filter((d) => d.categories[0].score >= min) };
      }
    };
  }
};

export const FaceDetector = {
  async createFromOptions(_fs, opts) {
    const min = opts.minDetectionConfidence ?? 0.5;
    return {
      detect(canvas) {
        const s = scan(canvas);
        const detections = s.blue > 0.004 ? [{ categories: [{ score: 0.8 }] }] : s.magenta > 0.004 ? [{ categories: [{ score: 0.5 }] }] : [];
        return { detections: detections.filter((d) => d.categories[0].score >= min) };
      }
    };
  }
};
