// Copies MediaPipe's WebAssembly runtime next to the app so hand tracking works offline: nothing is fetched from a CDN.
// Runs before `npm run dev` and `npm run build` (see apps/web/package.json).
import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const from = resolve(root, 'node_modules/@mediapipe/tasks-vision/wasm');
const to = resolve(root, 'apps/web/public/mediapipe/wasm');
if (!existsSync(from)) {
  console.warn('copy-mediapipe: @mediapipe/tasks-vision is not installed; hand gestures will be unavailable (run npm install).');
  process.exit(0);
}
mkdirSync(to, { recursive: true });
cpSync(from, to, { recursive: true });
console.log(`copy-mediapipe: runtime copied to ${to}`);
