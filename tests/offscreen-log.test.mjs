import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

test('MediaPipe feedback warning is suppressed while engine failure remains visible', () => {
  const source = readFileSync(new URL('../extension/offscreen.js', import.meta.url), 'utf8');
  const emitted = [];
  const record = (...args) => emitted.push(args);
  const console = { warn: record, error: record, log: record, info: record };
  const start = source.indexOf('const FEEDBACK_WARNING');
  const end = source.indexOf('const state =', start);
  runInNewContext(source.slice(start, end), { console });
  console.warn('W1203 inference_feedback_manager.cc:121] Feedback manager requires a model with a single signature inference. Disabling support for feedback tensors.');
  console.error('[shomer-einayim]', 'no delegate works');
  assert.deepEqual(emitted, [['[shomer-einayim]', 'no delegate works']]);
});
