import { copyFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

const [modelDirectory, runtimeDirectory] = process.argv.slice(2);
if (!modelDirectory || !runtimeDirectory) throw new Error('Model and runtime directories are required');

await mkdir('extension/vendor/ort', { recursive: true });
await mkdir('extension/models', { recursive: true });
await copyFile(path.join(modelDirectory, 'tinyclip8m_int8.onnx'), 'extension/models/tinyclip8m_int8.onnx');
for (const file of ['ort.wasm.min.mjs', 'ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm']) {
  await copyFile(path.join(runtimeDirectory, 'dist', file), path.join('extension/vendor/ort', file));
}
await copyFile(new URL('./licenses/onnxruntime.txt', import.meta.url), 'extension/vendor/ort/LICENSE');
