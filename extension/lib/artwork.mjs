let runtime;
// מדידה (D66): זמן הטעינה הראשונה של המודל ומספר הבדיקות
export const artStats = { loaded: false, loadMs: null, runs: 0 };

async function getRuntime() {
  runtime ??= (async () => {
    const t0 = performance.now();
    const ort = await import('../vendor/ort/ort.wasm.min.mjs');
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.proxy = false;
    ort.env.wasm.wasmPaths = chrome.runtime.getURL('vendor/ort/');
    const session = await ort.InferenceSession.create(chrome.runtime.getURL('models/tinyclip8m_int8.onnx'), {
      executionProviders: ['wasm']
    });
    artStats.loaded = true;
    artStats.loadMs = Math.round(performance.now() - t0);
    return { ort, session };
  })().catch(error => {
    runtime = undefined;
    throw error;
  });
  return runtime;
}

export async function scoreArtwork(source, width, height) {
  const { ort, session } = await getRuntime();
  const size = 224;
  const scale = size / Math.min(width, height);
  const scaledWidth = Math.round(width * scale);
  const scaledHeight = Math.round(height * scale);
  const canvas = new OffscreenCanvas(size, size);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.fillStyle = '#fff';
  context.fillRect(0, 0, size, size);
  context.imageSmoothingQuality = 'low';
  context.drawImage(source, -Math.floor((scaledWidth - size) / 2), -Math.floor((scaledHeight - size) / 2),
    scaledWidth, scaledHeight);
  const rgba = context.getImageData(0, 0, size, size).data;
  const length = size * size;
  const data = new Float32Array(3 * length);
  for (let i = 0; i < length; i++) {
    data[i] = rgba[4 * i] / 255;
    data[length + i] = rgba[4 * i + 1] / 255;
    data[2 * length + i] = rgba[4 * i + 2] / 255;
  }
  artStats.runs++;
  const outputs = await session.run({ image: new ort.Tensor('float32', data, [1, 3, size, size]) });
  const score = outputs.p_person.data[0];
  if (!Number.isFinite(score)) throw new Error('Invalid artwork score');
  return score;
}
