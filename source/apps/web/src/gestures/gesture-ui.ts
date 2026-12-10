/**
 * The hand-gesture control: a small card with the camera preview, what the app currently sees, a short guide, and settings.
 * Starting the camera is always an explicit click on "Start camera": nothing turns it on by itself.
 */
import { calibrate, DEFAULT_THRESHOLDS, GestureEngine, measure, NO_DELTA, type Frame, type Metrics, type Mode, type Output, type Samples, type Settings, type Thresholds } from '@vizu/gestures';
import type { Command } from '../palette';
import { startHandTracker, TrackerFailure, type Tracker } from './tracker';
import { interpret, listen, speechSupported } from './phrases';
import { Tour } from './tour';

type Child = Node | string | null | undefined | false;
function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, string> = {}, ...kids: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) el.setAttribute(k, v);
  for (const k of kids) if (k) el.append(k);
  return el;
}

/** MediaPipe hand skeleton, as pairs of landmark indices */
const BONES: [number, number][] = [[0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12], [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [17, 18], [18, 19], [19, 20], [0, 17]];

const MODE_TEXT: Record<Mode, string> = {
  point: 'Pointing. Pinch quickly to pick', locked: 'Locked. Hold your open hand still to unlock',
  none: 'Show a hand to the camera',
  idle: 'Hand seen. Pinch, make a fist, or use two hands',
  rotate: 'Rotating',
  pan: 'Moving',
  zoom: 'Zooming and rolling',
  spin: 'Spinning',
  reset: 'Hold the peace sign to reset the view',
};
const MODE_COLOR: Record<Mode, string> = { point: '#0072b2', locked: '#6b7280', none: '#9da7b3', idle: '#9da7b3', rotate: '#e69f00', pan: '#56b4e9', zoom: '#cc79a7', spin: '#e69f00', reset: '#009e73' };

export interface GestureHost {
  host: HTMLElement;
  /** moves the 3D camera; resolves false when there is no 3D view */
  move: (d: Output['deltas']) => boolean;
  reset: () => void;
  has3d: () => boolean;
  /** the 3D view, for placing the on-screen ring */
  viewport: HTMLElement;
  /** highlight what is at this point of the 3D view (fractions); returns its label or null */
  point: (fx: number, fy: number) => string | null;
  clearPointer: () => void;
  /** select what is at this point; returns its label or null */
  select: (fx: number, fy: number) => string | null;
  /** every app command, for typed and spoken shortcuts */
  commands: () => Command[];
}

const STORE = 'vizu.gesture.thresholds';
const readSaved = (): Thresholds | null => {
  try {
    const v = JSON.parse(localStorage.getItem(STORE) ?? 'null') as Partial<Thresholds> | null;
    return v && [v.pinchEnter, v.pinchLeave, v.extendEnter, v.extendLeave].every((n) => typeof n === 'number' && Number.isFinite(n)) ? (v as Thresholds) : null;
  } catch { return null; }
};
const save = (t: Thresholds | null) => { try { if (t) localStorage.setItem(STORE, JSON.stringify(t)); else localStorage.removeItem(STORE); } catch { /* private mode: it just will not be remembered */ } };

const CALIB_STEPS: { pose: keyof Samples; say: string }[] = [
  { pose: 'pinch', say: 'Pinch: touch thumb and index fingertips together and hold' },
  { pose: 'fist', say: 'Fist: curl all four fingers into a fist and hold' },
  { pose: 'open', say: 'Open hand: spread your fingers wide, palm to the camera' },
];
const CALIB_PREP_MS = 1200, CALIB_STEP_MS = 3300;

export function createGestureControl(g: GestureHost) {
  const saved = readSaved();
  const engine = new GestureEngine({}, saved ?? DEFAULT_THRESHOLDS);
  let tracker: Tracker | null = null;
  let starting = false;
  let lastOut: Output | null = null;

  const video = h('video', { id: 'gesture-video', playsinline: '', muted: '', 'aria-label': 'Your camera, mirrored' });
  const overlay = h('canvas', { id: 'gesture-overlay', width: '240', height: '180', 'aria-hidden': 'true' });
  const preview = h('div', { id: 'gesture-preview' }, video, overlay);
  const status = h('p', { id: 'gesture-status', role: 'status', 'aria-live': 'polite' }, 'The camera is off.');
  const error = h('p', { id: 'gesture-error', role: 'alert', hidden: '' });
  const startBtn = h('button', { id: 'gesture-start', type: 'button' }, 'Start camera');
  const stopBtn = h('button', { id: 'gesture-stop', type: 'button', hidden: '' }, 'Stop camera');
  const closeBtn = h('button', { id: 'gesture-close', type: 'button', 'aria-label': 'Close hand gestures', class: 'x' }, '×');
  const dot = h('span', { id: 'gesture-dot', class: 'rec', 'aria-hidden': 'true', hidden: '' });

  const slider = (id: string, label: string, key: 'rotateGain' | 'zoomGain' | 'panGain', min: number, max: number, step: number) => {
    const input = h('input', { id, type: 'range', min: String(min), max: String(max), step: String(step), value: String(engine.settings[key]) });
    const out = h('span', { class: 'val' }, String(engine.settings[key]));
    input.addEventListener('input', () => { engine.settings[key] = Number(input.value); out.textContent = Number(input.value).toFixed(2).replace(/\.?0+$/, ''); });
    return h('label', { class: 'row' }, h('span', {}, label), input, out);
  };
  const check = (id: string, label: string, key: 'mirror' | 'inertia', on: () => void = () => {}) => {
    const input = h('input', { id, type: 'checkbox', ...(engine.settings[key] ? { checked: '' } : {}) });
    input.addEventListener('change', () => { (engine.settings as Settings)[key] = input.checked; on(); });
    return h('label', { class: 'check' }, input, ` ${label}`);
  };
  const showPreview = h('input', { id: 'gesture-show-preview', type: 'checkbox', checked: '' });
  // hiding the picture keeps the dark window, so the status line on it stays readable
  showPreview.addEventListener('change', () => { video.hidden = overlay.hidden = !showPreview.checked; });
  const mirrorBox = check('gesture-mirror', 'Mirror the picture (like a mirror)', 'mirror', () => { video.style.transform = engine.settings.mirror ? 'scaleX(-1)' : 'none'; });
  const guide = h('details', { id: 'gesture-guide' },h('summary', {}, 'How to use your hands'),
    h('ul', {},
      h('li', {}, h('strong', {}, 'Rotate: '), 'pinch thumb and index finger, then move your hand. Let go while moving fast and it keeps spinning.'),
      h('li', {}, h('strong', {}, 'Move: '), 'make a fist and move it.'),
      h('li', {}, h('strong', {}, 'Zoom: '), 'pinch with both hands, then move them apart (closer) or together (farther).'),
      h('li', {}, h('strong', {}, 'Roll: '), 'with both hands pinching, twist them like a steering wheel.'),
      h('li', {}, h('strong', {}, 'Point and pick: '), 'point with just your index finger to highlight an atom or residue, then pinch quickly to select it.'),
      h('li', {}, h('strong', {}, 'Lock: '), 'hold your open hand still for 1.5 seconds to pause tracking (a wave at a colleague then does nothing). Do it again to unlock.'),
      h('li', {}, h('strong', {}, 'Reset the view: '), 'hold a peace sign (index and middle finger up) for about a second.'),
      h('li', {}, h('strong', {}, 'Let go: '), 'open your whole hand. Nothing moves.')),
    h('p', { class: 'fine' }, 'Keep your hand in the picture, with a plain background and good light. About an arm\'s length from the camera works best.'));
  const settings = h('details', { id: 'gesture-settings' }, h('summary', {}, 'Settings'),
    slider('gesture-rotate', 'Rotate speed', 'rotateGain', 1, 10, 0.5), slider('gesture-zoom', 'Zoom speed', 'zoomGain', 0.5, 2.5, 0.1), slider('gesture-pan', 'Move speed', 'panGain', 0.4, 3, 0.1),
    mirrorBox, check('gesture-inertia', 'Keep spinning after a fast flick', 'inertia'),
    h('label', { class: 'check' }, showPreview, ' Show the camera picture'));
  const readout = h('p', { id: 'gesture-readout', role: 'status', 'aria-live': 'polite', class: 'fine' });
  const calibBtn = h('button', { id: 'gesture-calibrate', type: 'button', disabled: '' }, 'Fit to my hand (10 s)');
  const calibReset = h('button', { id: 'gesture-calibrate-reset', type: 'button', ...(saved ? {} : { hidden: '' }) }, 'Use standard values');
  const calibOut = h('p', { id: 'gesture-calib-result', class: 'fine', role: 'status', 'aria-live': 'polite' }, saved ? 'Using values fitted to your hand earlier.' : '');
  const cmdInput = h('input', { id: 'gesture-command', type: 'text', placeholder: 'Type a command, e.g. zoom to the ligand', 'aria-label': 'Type a command', autocomplete: 'off' });
  const heardOut = h('p', { id: 'gesture-heard', class: 'fine', role: 'status', 'aria-live': 'polite' });
  const voiceBtn = h('button', { id: 'gesture-voice', type: 'button', 'aria-pressed': 'false', ...(speechSupported() ? {} : { hidden: '' }) }, 'Listen for commands');
  const voiceNote = h('p', { class: 'fine', id: 'gesture-voice-note', ...(speechSupported() ? {} : { hidden: '' }) }, 'Off until you press it. While it listens, your browser sends the sound of your voice to the browser maker’s speech service (Google for Chrome, Microsoft for Edge); the picture from the camera is never sent.');
  // The tour panel: one gesture at a time, finished by doing it
  const tour = new Tour();
  let tourOn = false;
  const tourHead = h('p', { id: 'gesture-tour-step', class: 'tour-step' });
  const tourSay = h('p', { id: 'gesture-tour-say' });
  const tourMore = h('p', { id: 'gesture-tour-more', class: 'fine' });
  const tourBar = h('progress', { id: 'gesture-tour-bar', max: '1', value: '0', 'aria-label': 'Progress on this step' });
  const tourSkip = h('button', { id: 'gesture-tour-skip', type: 'button' }, 'Skip step');
  const tourEnd = h('button', { id: 'gesture-tour-end', type: 'button' }, 'End guide');
  const tourFit = h('button', { id: 'gesture-tour-fit', type: 'button', hidden: '' }, 'Fit to my hand');
  const tourBox = h('section', { id: 'gesture-tour', 'aria-label': 'First-time guide', hidden: '' }, tourHead, tourSay, tourMore, tourBar, h('div', { class: 'inline' }, tourSkip, tourEnd, tourFit));
  const tourAgain = h('button', { id: 'gesture-tour-again', type: 'button' }, 'Take the guided tour again');
  const TOURED = 'vizu.gesture.toured';
  const wasToured = () => { try { return localStorage.getItem(TOURED) === '1'; } catch { return false; } };
  const markToured = () => { try { localStorage.setItem(TOURED, '1'); } catch { /* just shown again next time */ } };
  function renderTour() {
    const s = tour.current();
    const running = !!tracker;
    if (!tourOn) { tourBox.hidden = true; return; }
    tourBox.hidden = false;
    tourFit.hidden = !tour.finished;
    tourSkip.hidden = tourEnd.hidden = tour.finished;
    tourBar.hidden = tour.finished || !s?.holdMs;
    if (!s) {
      tourHead.textContent = 'Guide finished';
      tourSay.textContent = 'You can now work with your hands. Rotate, move, zoom, point, reset and lock all work.';
      tourMore.textContent = 'If a gesture is hard to trigger, "Fit to my hand" sets the thresholds from your own hand (10 seconds). Find more under Details.';
      return;
    }
    tourHead.textContent = `Step ${tour.index + 1} of ${tour.total}: ${s.title}`;
    tourSay.textContent = running ? s.say : 'Press Start camera to begin. The guide teaches each gesture by having you do it.';
    tourMore.textContent = s.more;
    tourBar.value = tour.progress;
  }
  function endTour(done: boolean) { tourOn = false; if (done) markToured(); renderTour(); }
  tourSkip.addEventListener('click', () => { tour.next(); if (tour.finished) markToured(); renderTour(); });
  tourEnd.addEventListener('click', () => endTour(true));
  tourFit.addEventListener('click', () => { endTour(true); setExpanded(true); startCalibration(); });
  tourAgain.addEventListener('click', () => { tour.restart(); tourOn = true; renderTour(); });

  // The compact card is only the camera window (with its status line on it) and the guide step; "Details" opens the rest.
  const details = h('div', { id: 'gesture-details', hidden: '' },
    h('div', { class: 'inline' }, calibBtn, calibReset), calibOut,
    h('div', { class: 'cmd' }, cmdInput, voiceBtn), heardOut, voiceNote,
    h('div', { class: 'inline' }, tourAgain),
    guide, settings);
  const moreBtn = h('button', { id: 'gesture-more', type: 'button', class: 'x', 'aria-expanded': 'false', 'aria-controls': 'gesture-details', title: 'Show or hide the details' }, 'Details ▸');
  function setExpanded(on: boolean) {
    details.hidden = !on;
    card.dataset.expanded = String(on);
    moreBtn.setAttribute('aria-expanded', String(on));
    moreBtn.textContent = on ? 'Details ▾' : 'Details ▸';
  }
  moreBtn.addEventListener('click', () => setExpanded(details.hidden));
  // status and the pointing readout sit on the camera picture, so the camera window alone says what is happening
  preview.append(status, readout);
  const card = h('aside', { id: 'gesture-card', 'aria-label': 'Hand gestures', hidden: '', 'data-expanded': 'false' },
    h('div', { class: 'card-head' }, h('span', {}, 'Hand gestures ', dot), h('span', { class: 'head-btns' }, moreBtn, closeBtn)),
    preview, error, tourBox,
    h('div', { class: 'inline' }, startBtn, stopBtn),
    h('p', { class: 'fine', id: 'gesture-privacy' }, 'Your camera picture stays in this browser tab: it is not recorded and not sent anywhere.'),
    details);
  g.host.append(card);
  const ring = h('div', { id: 'gesture-ring', 'aria-hidden': 'true', hidden: '' });
  document.body.append(ring);

  // ---- drawing
  const ctx = overlay.getContext('2d');
  function draw(frame: Frame, out: Output) {
    if (!ctx) return;
    ctx.clearRect(0, 0, overlay.width, overlay.height);
    const mirror = engine.settings.mirror;
    ctx.lineWidth = 2;
    ctx.strokeStyle = MODE_COLOR[out.mode];
    ctx.fillStyle = MODE_COLOR[out.mode];
    for (const hand of frame.hands) {
      const px = (i: number) => (mirror ? 1 - hand.points[i]!.x : hand.points[i]!.x) * overlay.width;
      const py = (i: number) => hand.points[i]!.y * overlay.height;
      ctx.beginPath();
      for (const [a, b] of BONES) { ctx.moveTo(px(a), py(a)); ctx.lineTo(px(b), py(b)); }
      ctx.stroke();
      for (let i = 0; i < 21; i++) { ctx.beginPath(); ctx.arc(px(i), py(i), i === 4 || i === 8 ? 4 : 2.5, 0, Math.PI * 2); ctx.fill(); }
    }
  }

  // ---- the ring in the 3D view: where your hand is, and whether it has hold of the molecule
  /** the hand reaches the middle 80% of the picture; map that onto the whole 3D view */
  const toView = (p: { x: number; y: number }) => ({ x: Math.min(1, Math.max(0, (p.x - 0.1) / 0.8)), y: Math.min(1, Math.max(0, (p.y - 0.1) / 0.8)) });
  function drawRing(out: Output | null) {
    if (!out || !out.cursor) { ring.hidden = true; return; }
    const r = g.viewport.getBoundingClientRect();
    const v = toView(out.cursor);
    ring.hidden = false;
    ring.style.left = `${r.left + v.x * r.width}px`;
    ring.style.top = `${r.top + v.y * r.height}px`;
    ring.style.setProperty('--c', MODE_COLOR[out.mode]);
    ring.dataset.mode = out.mode;
    ring.dataset.grab = String(out.mode === 'rotate' || out.mode === 'pan' || out.mode === 'zoom' || out.mode === 'spin');
    ring.dataset.label = out.mode === 'rotate' ? 'rotating' : out.mode === 'pan' ? 'moving' : out.mode === 'zoom' ? 'zoom / roll' : out.mode === 'locked' ? 'locked' : out.mode === 'point' ? 'pointing' : '';
  }

  // ---- point and pick
  let lastPoint: { x: number; y: number; t: number } | null = null;
  let pointing = false;
  let keepUntil = 0;
  function pointAndPick(frame: Frame, out: Output) {
    if (out.pointer) {
      const v = toView(out.pointer);
      lastPoint = { ...v, t: frame.t };
      const label = g.point(v.x, v.y);
      // keep "Selected …" on screen for a moment: the finger is still pointing at it
      if (frame.t >= keepUntil) readout.textContent = label ? `Pointing at ${label}` : 'Pointing at nothing';
      pointing = true;
    } else if (pointing) { g.clearPointer(); pointing = false; }
    if (out.tap) {
      // a tap counts only just after pointing: a stray quick pinch while rotating must not change the selection
      if (lastPoint && frame.t - lastPoint.t < 1500) {
        const label = g.select(lastPoint.x, lastPoint.y);
        readout.textContent = label ? `Selected ${label}` : 'Nothing there to select';
        keepUntil = frame.t + 2000;
      }
    }
  }

  // ---- fitting the thresholds to this person's hand
  type Calib = { step: number; t0: number | null; samples: Samples };
  let calib: Calib | null = null;
  function calibNote(m: string, bad = false) { calibOut.textContent = m; calibOut.dataset.bad = String(bad); }
  function startCalibration() {
    if (!tracker && !card.dataset.testfeed) return;
    calib = { step: 0, t0: null, samples: { pinch: [], fist: [], open: [] } };
    engine.reset();
    calibBtn.setAttribute('disabled', '');
    calibNote(CALIB_STEPS[0]!.say);
  }
  function calibrating(frame: Frame): Output | null {
    const c = calib!;
    c.t0 ??= frame.t;
    const el = frame.t - c.t0;
    const st = CALIB_STEPS[c.step]!;
    if (el < CALIB_PREP_MS) status.textContent = `Step ${c.step + 1} of 3. Get ready: ${st.say}`;
    else {
      status.textContent = `Step ${c.step + 1} of 3. Hold: ${st.say}`;
      if (frame.hands.length === 1) c.samples[st.pose].push(measure(frame.hands[0]!, frame.aspect));
    }
    if (el >= CALIB_STEP_MS) {
      c.step++; c.t0 = frame.t;
      if (c.step >= CALIB_STEPS.length) {
        const r = calibrate(c.samples);
        calib = null;
        calibBtn.removeAttribute('disabled');
        if (r.ok) { engine.setThresholds(r.thresholds); save(r.thresholds); calibReset.hidden = false; calibNote(`Fitted to your hand. ${r.notes.join(' ')}`); status.textContent = MODE_TEXT.none; }
        else { calibNote(`${r.reason} The previous values are kept.`, true); status.textContent = MODE_TEXT.none; }
      } else calibNote(CALIB_STEPS[c.step]!.say);
    }
    return null;
  }
  calibBtn.addEventListener('click', startCalibration);
  calibReset.addEventListener('click', () => { engine.setThresholds(DEFAULT_THRESHOLDS); save(null); calibReset.hidden = true; calibNote('Using the standard values.'); });

  // ---- one frame in: engine, camera, status line, ring, drawing
  function feed(frame: Frame): Output | null {
    if (calib) { draw(frame, { mode: 'idle' } as Output); return calibrating(frame); }
    const out = engine.update(frame);
    lastOut = out;
    card.dataset.locked = String(out.locked);
    if (out.reset) g.reset();
    else if (!out.locked && (out.deltas.yaw || out.deltas.pitch || out.deltas.roll || out.deltas.zoom !== 1 || out.deltas.panX || out.deltas.panY)) g.move(out.deltas);
    pointAndPick(frame, out);
    if (tourOn && tour.update(out, frame.t)) { if (tour.finished) markToured(); renderTour(); }
    else if (tourOn && tour.current()?.holdMs) tourBar.value = tour.progress;
    status.dataset.mode = out.mode;
    status.textContent = out.lockProgress > 0 ? `${out.locked ? 'Unlocking' : 'Locking'}… keep your hand still ${Math.round(out.lockProgress * 100)}%`
      : out.mode === 'reset' && out.resetProgress > 0 ? `Hold the peace sign… ${Math.round(out.resetProgress * 100)}%` : out.reset ? 'View reset' : MODE_TEXT[out.mode];
    drawRing(out);
    draw(frame, out);
    return out;
  }

  // ---- typed and spoken commands
  let stopListening: (() => void) | null = null;
  async function runHeard(text: string) {
    const r = interpret(text, g.commands());
    if (r.kind === 'command') { heardOut.textContent = `Running: ${r.command.title}`; try { await r.command.run(); } catch (e) { heardOut.textContent = `${r.command.title} failed: ${e instanceof Error ? e.message : String(e)}`; } }
    else if (r.kind === 'unavailable') heardOut.textContent = `${r.command.title}: ${r.reason}`;
    else if (r.kind === 'none') heardOut.textContent = r.reason;
    else if (r.action === 'reset-view') { g.reset(); heardOut.textContent = 'View reset'; }
    else if (r.action === 'lock' || r.action === 'unlock') { engine.setLocked(r.action === 'lock'); card.dataset.locked = String(engine.isLocked); heardOut.textContent = r.action === 'lock' ? 'Locked' : 'Unlocked'; }
    else { stopListening?.(); heardOut.textContent = 'Stopped listening'; }
  }
  cmdInput.addEventListener('keydown', (e) => { if (e.key === 'Enter' && cmdInput.value.trim()) { const t = cmdInput.value.trim(); cmdInput.value = ''; heardOut.textContent = `You typed: ${t}`; void runHeard(t); } });
  const setListening = (on: boolean) => { voiceBtn.setAttribute('aria-pressed', String(on)); voiceBtn.textContent = on ? 'Stop listening' : 'Listen for commands'; if (!on) stopListening = null; };
  voiceBtn.addEventListener('click', () => {
    if (stopListening) { stopListening(); setListening(false); return; }
    heardOut.textContent = 'Listening…';
    stopListening = listen((t) => { heardOut.textContent = `Heard: ${t}`; void runHeard(t); }, (m) => { heardOut.textContent = m; }, () => setListening(false));
    setListening(true);
  });

  function showError(message: string | null) {
    error.hidden = !message;
    error.textContent = message ?? '';
  }

  async function start() {
    if (tracker || starting) return;
    if (!g.has3d()) { showError('There is no 3D view on this device, so there is nothing to move.'); return; }
    starting = true;
    showError(null);
    startBtn.setAttribute('disabled', '');
    status.textContent = 'Starting the camera and the hand tracker…';
    try {
      tracker = await startHandTracker({ video, onFrame: feed });
      engine.reset();
      video.style.transform = engine.settings.mirror ? 'scaleX(-1)' : 'none';
      startBtn.hidden = true; stopBtn.hidden = false; dot.hidden = false;
      card.dataset.running = 'true';
      calibBtn.removeAttribute('disabled');
      status.textContent = MODE_TEXT.none;
      // first run: the guide starts by itself (the camera itself was started by the click)
      if (!wasToured()) { tour.restart(); tourOn = true; }
      renderTour();
    } catch (e) {
      status.textContent = 'The camera is off.';
      showError(e instanceof TrackerFailure ? e.message : `Could not start: ${e instanceof Error ? e.message : String(e)}`);
      card.dataset.error = e instanceof TrackerFailure ? e.kind : 'other';
    } finally {
      starting = false;
      startBtn.removeAttribute('disabled');
    }
  }
  function stop() {
    tracker?.stop();
    tracker = null;
    engine.reset();
    startBtn.hidden = false; stopBtn.hidden = true; dot.hidden = true;
    delete card.dataset.running;
    calib = null; calibBtn.setAttribute('disabled', ''); ring.hidden = true; if (pointing) { g.clearPointer(); pointing = false; }
    status.textContent = 'The camera is off.';
    ctx?.clearRect(0, 0, overlay.width, overlay.height);
    renderTour();
  }
  function open() { card.hidden = false; if (!wasToured()) { tourOn = true; renderTour(); } }
  function close() { stop(); stopListening?.(); card.hidden = true; }
  startBtn.addEventListener('click', () => void start());
  stopBtn.addEventListener('click', stop);
  closeBtn.addEventListener('click', close);
  document.addEventListener('visibilitychange', () => { if (document.hidden && tracker) status.textContent = 'Paused while this tab is in the background.'; });

  const api = { open, close, start, stop, feed, engine, calibrating: () => calib !== null, startCalibration: () => { card.dataset.testfeed = '1'; calibBtn.removeAttribute('disabled'); startCalibration(); }, isOpen: () => !card.hidden, isRunning: () => !!tracker, tour: () => ({ on: tourOn, index: tour.index, finished: tour.finished }), last: () => lastOut, neutral: NO_DELTA };
  (window as unknown as { __vizuGesture?: typeof api }).__vizuGesture = api; // test/debug handle
  return api;
}
