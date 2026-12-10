import { expect, test, type Page } from '@playwright/test';
import { viaMenu } from './menu';
import { frameOf, type HandSpec } from '../../packages/gestures/src/synthetic';

/**
 * Hand gestures in the real app. The camera here is Chromium's fake device (a test pattern with no hands), so these tests prove:
 * the card, the permission and error paths, the model and WebAssembly loading, and that synthetic hand landmarks fed through the
 * same engine move the real Mol* camera the right way. They cannot prove that MediaPipe finds a real hand; that needs a person.
 */
const FIXTURE = '/fixtures/mini.pdb';

/** open the card; `compact` leaves it as it first appears, otherwise the Details are opened too */
async function open(page: Page, compact = false) {
  await page.goto(`/?url=${FIXTURE}&gov=0`);
  await expect(page.locator('html')).toHaveAttribute('data-vizu-state', /ready/);
  await viaMenu(page, '#gesture-open');
  await expect(page.locator('#gesture-card')).toBeVisible();
  if (!compact) await page.locator('#gesture-more').click();
}

interface Cam { position: number[]; target: number[]; up: number[] }
const cam = (page: Page): Promise<Cam> =>
  page.evaluate(() => {
    const s = (window as unknown as { __vizu: { plugin: { canvas3d: { camera: { getSnapshot(): Cam } } } } }).__vizu.plugin.canvas3d.camera.getSnapshot();
    return { position: [...s.position], target: [...s.target], up: [...s.up] };
  });
const sub = (a: number[], b: number[]) => a.map((v, i) => v - b[i]!);
const len = (a: number[]) => Math.hypot(...a);
const dot = (a: number[], b: number[]) => a.reduce((s, v, i) => s + v * b[i]!, 0);
const dist = (c: Cam) => len(sub(c.position, c.target));

/** feed a list of hand-spec frames to the engine through the app's own hook, ~30 per second of video time */
async function feed(page: Page, frames: HandSpec[][], t0 = 1000) {
  const payload = frames.map((hands, i) => frameOf(t0 + i * 33, hands, 4 / 3));
  await page.evaluate(async (fs) => {
    const g = (window as unknown as { __vizuGesture: { feed(f: unknown): unknown } }).__vizuGesture;
    for (const f of fs) { g.feed(f); await new Promise((r) => setTimeout(r, 8)); }
  }, payload);
}

const hold = (n: number, h: HandSpec[]) => Array.from({ length: n }, () => h);
const sweepX = (n: number, from: number, to: number, mk: (x: number) => HandSpec[]) => Array.from({ length: n }, (_, i) => mk(from + ((to - from) * (i + 1)) / n));

test.describe('hand gestures', () => {
  test('the card opens from the button, the palette and ?gestures=1, and nothing starts the camera by itself', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript(() => {
      (window as unknown as { __gum: number }).__gum = 0;
      const md = navigator.mediaDevices;
      const orig = md.getUserMedia.bind(md);
      md.getUserMedia = (c) => { (window as unknown as { __gum: number }).__gum++; return orig(c); };
    });
    await open(page);
    await expect(page.locator('#gesture-status')).toHaveText('The camera is off.');
    await expect(page.locator('#gesture-privacy')).toContainText('not sent anywhere');
    expect(await page.evaluate(() => (window as unknown as { __gum: number }).__gum)).toBe(0);
    await page.locator('#gesture-close').click();
    await expect(page.locator('#gesture-card')).toBeHidden();
    await page.goto(`/?url=${FIXTURE}&gov=0&gestures=1`);
    await expect(page.locator('#gesture-card')).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { __gum: number }).__gum)).toBe(0);
    expect(errors).toEqual([]);
  });

  test('start camera: model and WebAssembly load from this app, the fake camera runs, and "no hand" is reported', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const external: string[] = [];
    page.on('request', (r) => { if (!r.url().startsWith('http://localhost:4173') && !/^(data|blob):/.test(r.url())) external.push(r.url()); });
    await open(page);
    await page.locator('#gesture-start').click();
    await expect(page.locator('#gesture-card')).toHaveAttribute('data-running', 'true', { timeout: 90_000 });
    await expect(page.locator('#gesture-status')).toHaveText('Show a hand to the camera');
    await expect(page.locator('#gesture-stop')).toBeVisible();
    await expect(page.locator('#gesture-dot')).toBeVisible();
    // the video is actually playing frames
    await expect.poll(() => page.evaluate(() => (document.getElementById('gesture-video') as HTMLVideoElement).videoWidth)).toBeGreaterThan(0);
    await page.locator('#gesture-stop').click();
    await expect(page.locator('#gesture-status')).toHaveText('The camera is off.');
    expect(await page.evaluate(() => (document.getElementById('gesture-video') as HTMLVideoElement).srcObject)).toBeNull();
    // nothing for the hand tracker came from outside (Mol*'s own optional state-list lookup is not ours)
    expect(external.filter((u) => /mediapipe|googleapis|gstatic|jsdelivr|unpkg|cdn/i.test(u))).toEqual([]);
    expect(errors).toEqual([]);
  });

  test('a blocked camera gives a plain message and can be retried', async ({ page }) => {
    await page.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = () => Promise.reject(Object.assign(new Error('blocked'), { name: 'NotAllowedError' }));
    });
    await open(page);
    await page.locator('#gesture-start').click();
    await expect(page.locator('#gesture-error')).toContainText('blocked');
    await expect(page.locator('#gesture-card')).toHaveAttribute('data-error', 'denied');
    await expect(page.locator('#gesture-start')).toBeEnabled();
    await expect(page.locator('#gesture-status')).toHaveText('The camera is off.');
  });

  test('no camera attached gives its own message', async ({ page }) => {
    await page.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = () => Promise.reject(Object.assign(new Error('none'), { name: 'NotFoundError' }));
    });
    await open(page);
    await page.locator('#gesture-start').click();
    await expect(page.locator('#gesture-error')).toContainText('No camera was found');
    await expect(page.locator('#gesture-card')).toHaveAttribute('data-error', 'no-camera');
  });

  test('a missing model file is reported before the camera is asked for', async ({ page }) => {
    await page.route('**/models/hand_landmarker.task', (r) => r.fulfill({ status: 404, body: 'no' }));
    await page.addInitScript(() => {
      (window as unknown as { __gum: number }).__gum = 0;
      const md = navigator.mediaDevices;
      const orig = md.getUserMedia.bind(md);
      md.getUserMedia = (c) => { (window as unknown as { __gum: number }).__gum++; return orig(c); };
    });
    await open(page);
    await page.locator('#gesture-start').click();
    await expect(page.locator('#gesture-error')).toContainText('hand model file is missing');
    expect(await page.evaluate(() => (window as unknown as { __gum: number }).__gum)).toBe(0);
  });

  test('pinch and move rotates: the camera orbits the target at the same distance', async ({ page }) => {
    await open(page);
    const before = await cam(page);
    const pinch = (x: number): HandSpec[] => [{ pose: 'pinch', x, y: 0.5 }];
    await feed(page, [...hold(8, pinch(0.4)), ...sweepX(25, 0.4, 0.65, pinch)]);
    const after = await cam(page);
    const moved = len(sub(after.position, before.position));
    expect(moved).toBeGreaterThan(0.05 * dist(before));
    expect(dist(after)).toBeCloseTo(dist(before), 1);
    expect(len(sub(after.target, before.target))).toBeLessThan(1e-3 * dist(before) + 1e-6);
  });

  test('the molecule follows the hand: moving a pinched hand to the right turns the front of it to the right', async ({ page }) => {
    await open(page);
    const before = await cam(page);
    const pinch = (x: number): HandSpec[] => [{ pose: 'pinch', x, y: 0.5 }];
    // the mirrored selfie view: the engine is told which way is right through its mirror setting, so the check is on the sign
    // of the rotation about the view's up axis, compared between a rightward and a leftward sweep
    await feed(page, [...hold(8, pinch(0.4)), ...sweepX(25, 0.4, 0.65, pinch)]);
    const right = await cam(page);
    await page.evaluate(() => (window as unknown as { __vizu: { resetCamera(): void } }).__vizu.resetCamera());
    await page.waitForTimeout(600);
    await feed(page, [...hold(8, pinch(0.65)), ...sweepX(25, 0.65, 0.4, pinch)], 5000);
    const left = await cam(page);
    const upAxis = before.up;
    const side = (c: Cam) => dot(sub(c.position, before.position), cross(upAxis, sub(before.target, before.position)));
    expect(Math.sign(side(right))).toBe(-Math.sign(side(left)));
    expect(Math.abs(side(right))).toBeGreaterThan(0);
  });

  test('a fist moves the molecule sideways without turning it', async ({ page }) => {
    await open(page);
    const before = await cam(page);
    const fist = (x: number): HandSpec[] => [{ pose: 'fist', x, y: 0.5 }];
    await feed(page, [...hold(8, fist(0.4)), ...sweepX(25, 0.4, 0.6, fist)]);
    const after = await cam(page);
    expect(len(sub(after.target, before.target))).toBeGreaterThan(0.02 * dist(before));
    expect(dist(after)).toBeCloseTo(dist(before), 1);
    // same viewing direction: it slid, it did not orbit
    const d0 = sub(before.target, before.position), d1 = sub(after.target, after.position);
    expect(dot(d0, d1) / (len(d0) * len(d1))).toBeGreaterThan(0.999);
  });

  test('two pinching hands: spreading zooms in, bringing together zooms out', async ({ page }) => {
    await open(page);
    const start = await cam(page);
    const two = (gap: number): HandSpec[] => [{ pose: 'pinch', x: 0.5 - gap / 2, y: 0.5 }, { pose: 'pinch', x: 0.5 + gap / 2, y: 0.5 }];
    const widen = Array.from({ length: 25 }, (_, i) => two(0.25 + (0.3 * (i + 1)) / 25));
    await feed(page, [...hold(8, two(0.25)), ...widen]);
    const closer = await cam(page);
    expect(dist(closer)).toBeLessThan(dist(start) * 0.9);
    const narrow = Array.from({ length: 25 }, (_, i) => two(0.55 - (0.3 * (i + 1)) / 25));
    await feed(page, [...hold(8, two(0.55)), ...narrow], 6000);
    const back = await cam(page);
    expect(dist(back)).toBeGreaterThan(dist(closer) * 1.1);
  });

  test('a held peace sign resets the view, and a brief one does not', async ({ page }) => {
    await open(page);
    const home = await cam(page);
    const pinch = (x: number): HandSpec[] => [{ pose: 'pinch', x, y: 0.5 }];
    await feed(page, [...hold(8, pinch(0.4)), ...sweepX(25, 0.4, 0.65, pinch)]);
    const turned = await cam(page);
    expect(len(sub(turned.position, home.position))).toBeGreaterThan(0.05 * dist(home));
    const peace: HandSpec[] = [{ pose: 'peace', x: 0.5, y: 0.5 }];
    await feed(page, hold(6, peace), 4000); // ~0.2 s: too short
    await page.waitForTimeout(500);
    expect(len(sub((await cam(page)).position, home.position))).toBeGreaterThan(0.05 * dist(home));
    await feed(page, [[], ...hold(45, peace)], 8000); // ~1.5 s
    await expect(page.locator('#gesture-status')).toHaveText(/View reset|Hold the peace sign|Show a hand|Hand seen/);
    await expect.poll(async () => len(sub((await cam(page)).position, home.position)), { timeout: 5000 }).toBeLessThan(0.05 * dist(home));
  });

  test('an open hand does nothing', async ({ page }) => {
    await open(page);
    const before = await cam(page);
    const open_ = (x: number): HandSpec[] => [{ pose: 'open', x, y: 0.5 }];
    await feed(page, [...hold(6, open_(0.3)), ...sweepX(25, 0.3, 0.7, open_)]);
    const after = await cam(page);
    expect(len(sub(after.position, before.position))).toBeLessThan(1e-6 + 1e-4 * dist(before));
    expect(len(sub(after.target, before.target))).toBeLessThan(1e-6 + 1e-4 * dist(before));
  });

  test('settings: a higher rotate speed turns the molecule further for the same hand movement', async ({ page }) => {
    await open(page);
    const start = await cam(page);
    const pinch = (x: number): HandSpec[] => [{ pose: 'pinch', x, y: 0.5 }];
    const angle = (c: Cam) => Math.acos(Math.min(1, dot(sub(c.position, c.target), sub(start.position, start.target)) / (dist(c) * dist(start))));
    await page.evaluate(() => { (window as unknown as { __vizuGesture: { engine: { settings: { inertia: boolean } } } }).__vizuGesture.engine.settings.inertia = false; });
    await page.locator('#gesture-settings summary').click();
    await page.locator('#gesture-rotate').fill('2');
    await feed(page, [...hold(8, pinch(0.4)), ...sweepX(25, 0.4, 0.6, pinch), ...hold(8, [{ pose: 'open', x: 0.6, y: 0.5 }])]);
    const slow = angle(await cam(page));
    await page.evaluate(() => (window as unknown as { __vizu: { resetCamera(): void } }).__vizu.resetCamera());
    await page.waitForTimeout(600);
    await page.locator('#gesture-rotate').fill('8');
    await feed(page, [...hold(8, pinch(0.4)), ...sweepX(25, 0.4, 0.6, pinch), ...hold(8, [{ pose: 'open', x: 0.6, y: 0.5 }])], 9000);
    const fast = angle(await cam(page));
    expect(fast).toBeGreaterThan(slow * 1.5);
  });
});

test.describe('hand gestures: docked card and guided first run', () => {
  const at = (pose: HandSpec['pose']): HandSpec[] => [{ pose, x: 0.5, y: 0.5 }];
  const tourState = (page: Page) => page.evaluate(() => (window as unknown as { __vizuGesture: { tour(): { on: boolean; index: number; finished: boolean } } }).__vizuGesture.tour());

  test('the card sits at the bottom left and shows only the camera window until Details is opened', async ({ page }) => {
    await open(page, true);
    const box = (await page.locator('#gesture-card').boundingBox())!;
    const vp = page.viewportSize()!;
    expect(box.x).toBeLessThan(40);
    expect(box.y + box.height).toBeGreaterThan(vp.height * 0.6);
    expect(box.y + box.height).toBeLessThanOrEqual(vp.height);
    expect(box.width).toBeLessThan(260);
    await expect(page.locator('#gesture-preview')).toBeVisible();
    await expect(page.locator('#gesture-status')).toBeVisible();
    await expect(page.locator('#gesture-start')).toBeVisible();
    for (const id of ['#gesture-details', '#gesture-calibrate', '#gesture-command', '#gesture-settings', '#gesture-guide']) await expect(page.locator(id)).toBeHidden();
    await expect(page.locator('#gesture-more')).toHaveAttribute('aria-expanded', 'false');
    await page.locator('#gesture-more').click();
    await expect(page.locator('#gesture-more')).toHaveAttribute('aria-expanded', 'true');
    for (const id of ['#gesture-calibrate', '#gesture-command', '#gesture-settings', '#gesture-guide']) await expect(page.locator(id)).toBeVisible();
    await page.locator('#gesture-more').click();
    await expect(page.locator('#gesture-details')).toBeHidden();
  });

  test('the card does not cover the molecule panel when that is open', async ({ page }) => {
    await open(page, true);
    await page.locator('#mol-toggle').click();
    const card = (await page.locator('#gesture-card').boundingBox())!;
    const panel = (await page.locator('#mol-panel').boundingBox())!;
    if (page.viewportSize()!.width >= 600) expect(card.x).toBeGreaterThanOrEqual(panel.x + panel.width);
  });

  test('first run: the guide waits for the camera, then each step finishes when the gesture is done', async ({ page }) => {
    await open(page, true);
    await expect(page.locator('#gesture-tour')).toBeVisible();
    await expect(page.locator('#gesture-tour-step')).toContainText('Step 1 of');
    await expect(page.locator('#gesture-tour-say')).toContainText('Start camera');
    // the explanations are for the expanded card only
    await expect(page.locator('#gesture-tour-more')).toBeHidden();
    await feed(page, hold(30, at('open')));
    await expect(page.locator('#gesture-tour-step')).toContainText('Step 2 of');
    await expect(page.locator('#gesture-tour-step')).toContainText('Rotate');
    const pinch = (x: number): HandSpec[] => [{ pose: 'pinch', x, y: 0.5 }];
    await feed(page, [...hold(8, pinch(0.4)), ...sweepX(30, 0.4, 0.6, pinch)], 4000);
    await expect(page.locator('#gesture-tour-step')).toContainText('Move');
    await page.locator('#gesture-tour-skip').click();
    await expect(page.locator('#gesture-tour-step')).toContainText('Zoom');
    expect((await tourState(page)).index).toBe(3);
  });

  test('skipping to the end finishes the guide, it is not shown again, and "again" brings it back', async ({ page }) => {
    await open(page, true);
    for (let i = 0; i < 9; i++) await page.locator('#gesture-tour-skip').click();
    await expect(page.locator('#gesture-tour-step')).toHaveText('Guide finished');
    await expect(page.locator('#gesture-tour-fit')).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('vizu.gesture.toured'))).toBe('1');
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-vizu-state', /ready/);
    await viaMenu(page, '#gesture-open');
    await expect(page.locator('#gesture-tour')).toBeHidden();
    await page.locator('#gesture-more').click();
    await page.locator('#gesture-tour-again').click();
    await expect(page.locator('#gesture-tour-step')).toContainText('Step 1 of');
  });

  test('ending the guide hides it for good', async ({ page }) => {
    await open(page, true);
    await page.locator('#gesture-tour-end').click();
    await expect(page.locator('#gesture-tour')).toBeHidden();
    expect(await page.evaluate(() => localStorage.getItem('vizu.gesture.toured'))).toBe('1');
    expect((await tourState(page)).on).toBe(false);
  });

  test('with the camera running, the status line and the guide step are all that show besides the camera picture', async ({ page }) => {
    await page.addInitScript(() => localStorage.removeItem('vizu.gesture.toured'));
    await open(page, true);
    await page.locator('#gesture-start').click();
    await expect(page.locator('#gesture-card')).toHaveAttribute('data-running', 'true', { timeout: 90_000 });
    await expect(page.locator('#gesture-tour-say')).not.toContainText('Start camera');
    await expect(page.locator('#gesture-privacy')).toBeHidden();
    await expect(page.locator('#gesture-details')).toBeHidden();
    await expect(page.locator('#gesture-status')).toHaveText('Show a hand to the camera');
    await page.locator('#gesture-stop').click();
  });
});

test.describe('hand gestures: ring, pointing, lock, fitting, typed commands', () => {
  const asFrames = (list: HandSpec[][], t0: number) => list.map((hands, i) => frameOf(t0 + i * 33, hands, 4 / 3));

  test('a ring in the 3D view follows the hand and shows when it has hold of the molecule', async ({ page }) => {
    await open(page);
    await expect(page.locator('#gesture-ring')).toBeHidden();
    const pinch = (x: number): HandSpec[] => [{ pose: 'pinch', x, y: 0.5 }];
    await feed(page, [...hold(8, pinch(0.4)), ...sweepX(10, 0.4, 0.5, pinch)]);
    const ring = page.locator('#gesture-ring');
    await expect(ring).toBeVisible();
    await expect(ring).toHaveAttribute('data-grab', 'true');
    await expect(ring).toHaveAttribute('data-label', 'rotating');
    const box = await ring.boundingBox();
    const view = await page.locator('#viewer').boundingBox();
    expect(box!.x).toBeGreaterThan(view!.x);
    expect(box!.x).toBeLessThan(view!.x + view!.width);
    await feed(page, hold(3, []), 3000);
    await expect(ring).toBeHidden();
  });

  test('pointing highlights what is under the fingertip and a quick pinch selects it', async ({ page }) => {
    await open(page);
    // find a spot of the 3D view that has an atom under it
    // (picking needs a drawn frame, so look until the view has one)
    let spot: { x: number; y: number } | null = null;
    await expect.poll(async () => {
      spot = await page.evaluate(() => {
        const v = (window as unknown as { __vizu: { pointAt(x: number, y: number): string | null; clearPointer(): void } }).__vizu;
        for (let gy = 0.2; gy <= 0.8; gy += 0.05) for (let gx = 0.2; gx <= 0.8; gx += 0.05) { if (v.pointAt(gx, gy)) { v.clearPointer(); return { x: gx, y: gy }; } }
        return null;
      });
      return spot !== null;
    }, { timeout: 30_000 }).toBe(true);
    expect(spot, 'the fixture has an atom somewhere in the middle of the view').not.toBeNull();
    // the hand position that puts the index fingertip there: view = (picture - 0.1) / 0.8, the picture is mirrored, the fingertip is 1.3 palms above the palm
    const tipX = 1 - (0.1 + 0.8 * spot!.x), tipY = 0.1 + 0.8 * spot!.y;
    const at = (pose: HandSpec['pose']): HandSpec[] => [{ pose, x: tipX + 0.3 * 0.12, y: tipY + 1.3 * 0.12 }];
    await feed(page, hold(12, at('point')));
    await expect(page.locator('#gesture-readout')).toContainText('Pointing at ');
    await expect(page.locator('#gesture-readout')).not.toContainText('nothing');
    await expect(page.locator ('#gesture-ring')).toHaveAttribute('data-mode', 'point');
    await feed(page, [...hold(6, at('pinch')), ...hold(5, at('point'))], 2000); // ~0.2 s pinch: a tap
    await expect(page.locator('#gesture-readout')).toContainText('Selected ');
    const selected = await page.evaluate(() => (window as unknown as { __vizu: { plugin: { managers: { structure: { selection: { stats: { elementCount: number } } } } } } }).__vizu.plugin.managers.structure.selection.stats.elementCount);
    expect(selected).toBeGreaterThan(0);
  });

  test('a quick pinch without pointing first does not change the selection', async ({ page }) => {
    await open(page);
    await feed(page, [...hold(6, [{ pose: 'pinch', x: 0.5, y: 0.5 }]), ...hold(5, [{ pose: 'open', x: 0.5, y: 0.5 }])]);
    await expect(page.locator('#gesture-readout')).not.toContainText('Selected');
  });

  test('an open hand held still locks tracking; gestures do nothing until it is held still again', async ({ page }) => {
    await open(page);
    const before = await cam(page);
    await feed(page, hold(60, [{ pose: 'open', x: 0.5, y: 0.5 }]));
    await expect(page.locator('#gesture-card')).toHaveAttribute('data-locked', 'true');
    await expect(page.locator('#gesture-status')).toContainText('Locked');
    await feed(page, [...hold(6, [{ pose: 'pinch', x: 0.3, y: 0.5 }]), ...sweepX(25, 0.3, 0.7, (x) => [{ pose: 'pinch', x, y: 0.5 }])], 3000);
    const after = await cam(page);
    expect(len(sub(after.position, before.position))).toBeLessThan(1e-6 + 1e-4 * dist(before));
    await feed(page, [...hold(5, [{ pose: 'fist', x: 0.5, y: 0.5 }]), ...hold(60, [{ pose: 'open', x: 0.5, y: 0.5 }])], 6000);
    await expect(page.locator('#gesture-card')).toHaveAttribute('data-locked', 'false');
  });

  test('fitting to the hand: three poses are measured, the values are kept for next time, and can be put back', async ({ page }) => {
    await open(page);
    await page.evaluate(() => (window as unknown as { __vizuGesture: { startCalibration(): void } }).__vizuGesture.startCalibration());
    await expect(page.locator('#gesture-calib-result')).toContainText('Pinch');
    const poses: HandSpec['pose'][] = ['pinch', 'fist', 'open'];
    let t = 1000;
    for (const pose of poses) {
      const before = await page.locator('#gesture-calib-result').textContent();
      const frames = asFrames(hold(130, [{ pose, x: 0.5, y: 0.5 }]), t);
      t += 130 * 33;
      await page.evaluate(async ([fs, was]) => {
        const g = (window as unknown as { __vizuGesture: { feed(f: unknown): unknown } }).__vizuGesture;
        for (const f of fs as unknown[]) { g.feed(f); if (document.getElementById('gesture-calib-result')!.textContent !== was) break; }
      }, [frames, before] as const);
    }
    await expect(page.locator('#gesture-calib-result')).toContainText('Fitted to your hand');
    const th = await page.evaluate(() => (window as unknown as { __vizuGesture: { engine: { thresholds: { pinchEnter: number } } } }).__vizuGesture.engine.thresholds.pinchEnter);
    expect(th).toBeGreaterThan(0.1);
    // remembered across a reload
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-vizu-state', /ready/);
    await viaMenu(page, '#gesture-open');
    expect(await page.evaluate(() => (window as unknown as { __vizuGesture: { engine: { thresholds: { pinchEnter: number } } } }).__vizuGesture.engine.thresholds.pinchEnter)).toBeCloseTo(th, 6);
    await page.locator('#gesture-more').click(); // the card opens compact again after a reload
    await page.locator('#gesture-calibrate-reset').click();
    await expect(page.locator('#gesture-calib-result')).toContainText('standard values');
    expect(await page.evaluate(() => localStorage.getItem('vizu.gesture.thresholds'))).toBeNull();
  });

  test('fitting refuses poses that look alike and keeps the old values', async ({ page }) => {
    await open(page);
    await page.evaluate(() => (window as unknown as { __vizuGesture: { startCalibration(): void } }).__vizuGesture.startCalibration());
    let t = 1000;
    for (let k = 0; k < 3; k++) {
      const before = await page.locator('#gesture-calib-result').textContent();
      const frames = asFrames(hold(130, [{ pose: 'open', x: 0.5, y: 0.5 }]), t); // the same open hand shown for all three
      t += 130 * 33;
      await page.evaluate(async ([fs, was]) => {
        const g = (window as unknown as { __vizuGesture: { feed(f: unknown): unknown } }).__vizuGesture;
        for (const f of fs as unknown[]) { g.feed(f); if (document.getElementById('gesture-calib-result')!.textContent !== was) break; }
      }, [frames, before] as const);
    }
    await expect(page.locator('#gesture-calib-result')).toContainText('The previous values are kept');
    expect(await page.evaluate(() => localStorage.getItem('vizu.gesture.thresholds'))).toBeNull();
  });

  test('typed commands: a phrase runs the matching command; reset and unknown phrases answer in words', async ({ page }) => {
    await open(page);
    const box = page.locator('#gesture-command');
    await box.fill('go to the start screen');
    await box.press('Enter');
    await expect(page.locator('#gesture-heard')).toContainText('Running: Go to the start screen');
    await expect(page.locator('#home')).toBeVisible();
    await box.fill('make me a sandwich');
    await box.press('Enter');
    await expect(page.locator('#gesture-heard')).toContainText('did not find a command');
    await box.fill('reset the view');
    await box.press('Enter');
    await expect(page.locator('#gesture-heard')).toContainText('View reset');
    await box.fill('lock');
    await box.press('Enter');
    await expect(page.locator('#gesture-card')).toHaveAttribute('data-locked', 'true');
  });

  test('speech: nothing listens until pressed, and the privacy note says where the sound goes', async ({ page }) => {
    await open(page);
    if (await page.locator('#gesture-voice').isHidden()) { await expect(page.locator('#gesture-voice-note')).toBeHidden(); return; }
    await expect(page.locator('#gesture-voice')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('#gesture-voice-note')).toContainText('speech service');
    await expect(page.locator('#gesture-voice-note')).toContainText('camera is never sent');
  });
});

function cross(a: number[], b: number[]): number[] {
  return [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!];
}
