// Copy MediaPipe wasm runtime + hand model into public/ so hand tracking runs fully locally.
import { cpSync, mkdirSync, existsSync, writeFileSync } from 'node:fs';
mkdirSync('public/mediapipe/wasm', { recursive: true });
cpSync('node_modules/@mediapipe/tasks-vision/wasm', 'public/mediapipe/wasm', { recursive: true });
const model = 'public/mediapipe/hand_landmarker.task';
if (!existsSync(model)) {
  const r = await fetch('https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task');
  if (!r.ok) throw new Error('model download failed ' + r.status);
  writeFileSync(model, Buffer.from(await r.arrayBuffer()));
}
console.log('mediapipe assets ready');
