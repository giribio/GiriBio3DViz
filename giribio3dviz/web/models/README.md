# Models used by the browser app

## hand_landmarker.task

Hand tracking for gesture control (MediaPipe Hand Landmarker, float16).

- Source: https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task
- Downloaded: 2026-11-20, with the project owner's approval
- Size: 7,819,105 bytes
- SHA-256: `fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1`
- Licence: Apache-2.0 (MediaPipe, Google). Model card: https://storage.googleapis.com/mediapipe-assets/MediaPipe%20BlazePalm%20Model%20Card%202021%2005%2007.pdf

The app serves this file itself and runs it in the browser; camera frames never leave the page. The WebAssembly runtime that
executes it is copied from `node_modules/@mediapipe/tasks-vision` to `public/mediapipe/wasm` by `scripts/copy-mediapipe.mjs`
before `npm run dev` and `npm run build`.

To replace the model, put another MediaPipe `hand_landmarker.task` here under the same name.
