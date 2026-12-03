import { createInterface } from 'node:readline';
import { env, pipeline } from '@huggingface/transformers';
env.allowLocalModels = false;
const detector = await pipeline('object-detection', 'Xenova/detr-resnet-50', { dtype: 'q8' });
for await (const file of createInterface({ input: process.stdin })) {
  try {
    const detections = await detector(file, { threshold: 0.1, percentage: true });
    const person = Math.max(0, ...detections.filter(d => d.label === 'person').map(d => d.score));
    console.log(JSON.stringify({ person: Math.round(person * 1000) / 1000 }));
  } catch {
    console.log('{}');
  }
}
