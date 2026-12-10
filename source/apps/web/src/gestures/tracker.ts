/**
 * Camera + MediaPipe Hand Landmarker. Everything runs in this page: the video never leaves the browser, and the model and
 * its WebAssembly runtime are served by the app itself (see apps/web/public/models/README.md), so nothing is fetched from a CDN.
 */
import type { Frame, Hand } from '@vizu/gestures';

export type TrackerError = 'unsupported' | 'denied' | 'no-camera' | 'busy' | 'model-missing' | 'model-failed' | 'insecure' | 'other';

export class TrackerFailure extends Error {
  constructor(public readonly kind: TrackerError, message: string) {
    super(message);
    this.name = 'TrackerFailure';
  }
}

export interface Tracker {
  stop(): void;
  /** which MediaPipe delegate ended up running the model */
  backend: 'GPU' | 'CPU';
  video: HTMLVideoElement;
}

export interface TrackerOptions {
  video: HTMLVideoElement;
  onFrame: (frame: Frame) => void;
  modelUrl?: string;
  wasmUrl?: string;
  /** upper limit on detections per second (default 30) */
  maxFps?: number;
}

const base = () => (import.meta.env?.BASE_URL ?? '/').replace(/\/?$/, '/');

/** a plain-language message for each way the camera can fail */
export function cameraFailure(e: unknown): TrackerFailure {
  const name = (e as { name?: string })?.name ?? '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') return new TrackerFailure('denied', 'The camera was blocked. Allow camera access for this page in your browser (the camera icon in the address bar), then press Start again.');
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') return new TrackerFailure('no-camera', 'No camera was found. Plug one in, or check that no other app has taken it.');
  if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') return new TrackerFailure('busy', 'The camera is in use by another app. Close that app and press Start again.');
  if (name === 'SecurityError') return new TrackerFailure('insecure', 'The browser only allows camera access on https pages (or on localhost).');
  return new TrackerFailure('other', `The camera could not be started: ${e instanceof Error ? e.message : String(e)}`);
}

export async function startHandTracker(o: TrackerOptions): Promise<Tracker> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new TrackerFailure(window.isSecureContext ? 'unsupported' : 'insecure', window.isSecureContext ? 'This browser has no camera access.' : 'The browser only allows camera access on https pages (or on localhost).');
  }
  const modelUrl = o.modelUrl ?? `${base()}models/hand_landmarker.task`;
  const wasmUrl = o.wasmUrl ?? `${base()}mediapipe/wasm`;

  // the model first: if the file is missing, say so before asking for the camera
  try {
    const head = await fetch(modelUrl, { method: 'HEAD' });
    if (!head.ok) throw new Error(`HTTP ${head.status}`);
  } catch {
    throw new TrackerFailure('model-missing', 'The hand model file is missing. Put hand_landmarker.task in apps/web/public/models (see the README there).');
  }

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } }, audio: false });
  } catch (e) {
    throw cameraFailure(e);
  }
  const release = () => stream.getTracks().forEach((t) => t.stop());

  let landmarker: import('@mediapipe/tasks-vision').HandLandmarker;
  let backend: 'GPU' | 'CPU' = 'GPU';
  try {
    const vision = await import('@mediapipe/tasks-vision');
    const fileset = await vision.FilesetResolver.forVisionTasks(wasmUrl);
    const make = (delegate: 'GPU' | 'CPU') => vision.HandLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: modelUrl, delegate }, runningMode: 'VIDEO', numHands: 2,
      minHandDetectionConfidence: 0.5, minHandPresenceConfidence: 0.5, minTrackingConfidence: 0.5,
    });
    try { landmarker = await make('GPU'); } catch { backend = 'CPU'; landmarker = await make('CPU'); }
  } catch (e) {
    release();
    throw new TrackerFailure('model-failed', `The hand tracker could not start: ${e instanceof Error ? e.message : String(e)}`);
  }

  o.video.srcObject = stream;
  o.video.muted = true;
  o.video.playsInline = true;
  try { await o.video.play(); } catch { /* autoplay can be refused; frames still arrive once it plays */ }

  let stopped = false;
  let lastVideoTime = -1;
  let lastDetect = 0;
  const minGap = 1000 / (o.maxFps ?? 30);
  const tick = () => {
    if (stopped) return;
    const now = performance.now();
    const v = o.video;
    if (!document.hidden && v.readyState >= 2 && v.currentTime !== lastVideoTime && now - lastDetect >= minGap) {
      lastVideoTime = v.currentTime;
      lastDetect = now;
      try {
        const res = landmarker.detectForVideo(v, now);
        const hands: Hand[] = res.landmarks.map((pts, i) => ({
          points: pts.map((p) => ({ x: p.x, y: p.y, z: p.z })),
          handedness: res.handedness?.[i]?.[0]?.categoryName as 'Left' | 'Right' | undefined,
          score: res.handedness?.[i]?.[0]?.score,
        }));
        o.onFrame({ t: now, hands, aspect: v.videoWidth && v.videoHeight ? v.videoWidth / v.videoHeight : 4 / 3 });
      } catch { /* a dropped frame is not worth stopping for */ }
    }
    if ('requestVideoFrameCallback' in v) (v as HTMLVideoElement & { requestVideoFrameCallback: (cb: () => void) => number }).requestVideoFrameCallback(tick);
    else requestAnimationFrame(tick);
  };
  tick();

  return {
    backend, video: o.video,
    stop() { stopped = true; release(); o.video.srcObject = null; try { landmarker.close(); } catch { /* already closed */ } },
  };
}
