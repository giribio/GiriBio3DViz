import { expect, test, type Page } from '@playwright/test';
import { viaMenu } from './menu';

/** Views: undo / redo of camera moves and named saved views, in the real app with the real Mol* camera. */
const FIXTURE = '/fixtures/mini.pdb';

async function open(page: Page) {
  await page.goto(`/?url=${FIXTURE}&gov=0`);
  await expect(page.locator('html')).toHaveAttribute('data-vizu-state', /ready/);
}

type Cam = { position: number[]; target: number[]; up: number[] };
const cam = (page: Page): Promise<Cam> => page.evaluate(() => {
  const s = (window as unknown as { __vizu: { plugin: { canvas3d: { camera: { getSnapshot(): Cam } } } } }).__vizu.plugin.canvas3d.camera.getSnapshot();
  return { position: [...s.position], target: [...s.target], up: [...s.up] };
});
const apart = (a: Cam, b: Cam) => Math.hypot(...a.position.map((v, i) => v - b.position[i]!));
const turn = (page: Page, yaw: number) => page.evaluate((y) => {
  const v = (window as unknown as { __vizu: { moveCamera(d: object): boolean } }).__vizu;
  for (let i = 0; i < 20; i++) v.moveCamera({ yaw: y / 20, pitch: 0, roll: 0, zoom: 1, panX: 0, panY: 0 });
}, yaw);
const views = (page: Page) => page.evaluate(() => { const v = (window as unknown as { __vizuViews: { canUndo(): boolean; canRedo(): boolean } }).__vizuViews; return { undo: v.canUndo(), redo: v.canRedo() }; });

test.describe('views: undo, redo and saved views', () => {
  test('each rest of the camera is one undo step; undo and redo fly back and forth', async ({ page }) => {
    await open(page);
    // let the load settle, then make two separate moves
    await page.waitForTimeout(900);
    const start = await cam(page);
    await turn(page, 0.8);
    await page.waitForTimeout(900);
    const first = await cam(page);
    await turn(page, 0.8);
    await page.waitForTimeout(900);
    const second = await cam(page);
    expect(apart(start, first)).toBeGreaterThan(1e-3);
    expect(apart(first, second)).toBeGreaterThan(1e-3);
    await expect.poll(async () => (await views(page)).undo).toBe(true);
    await viaMenu(page, '#views-open');
    await page.locator('#views-undo').click();
    await expect.poll(async () => apart(await cam(page), first), { timeout: 5000 }).toBeLessThan(1e-3 * 100);
    await page.waitForTimeout(900); // arriving must not add a step
    expect((await views(page)).redo).toBe(true);
    await page.locator('#views-redo').click();
    await expect.poll(async () => apart(await cam(page), second), { timeout: 5000 }).toBeLessThan(1e-3 * 100);
  });

  test('Ctrl+Z and Ctrl+Shift+Z work, but not while typing in a field', async ({ page }) => {
    await open(page);
    await page.waitForTimeout(900);
    const start = await cam(page);
    await turn(page, 1.2);
    await page.waitForTimeout(900);
    const moved = await cam(page);
    await viaMenu(page, '#views-open');
    await page.locator('#views-name').focus();
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(700);
    expect(apart(await cam(page), moved)).toBeLessThan(1e-6 + 1e-3 * 100); // typing: the view did not move
    await page.locator('#views-name').blur();
    await page.keyboard.press('Control+z');
    await expect.poll(async () => apart(await cam(page), start), { timeout: 5000 }).toBeLessThan(1e-3 * 100);
    await page.waitForTimeout(900);
    await page.keyboard.press('Control+Shift+z');
    await expect.poll(async () => apart(await cam(page), moved), { timeout: 5000 }).toBeLessThan(1e-3 * 100);
  });

  test('a saved view brings the camera back, is kept after a reload, can be deleted, and is offered by the palette', async ({ page }) => {
    await open(page);
    await page.waitForTimeout(900);
    await turn(page, 0.9);
    await page.waitForTimeout(900);
    const keep = await cam(page);
    await viaMenu(page, '#views-open');
    await page.locator('#views-name').fill('side on');
    await page.locator('#views-save').click();
    await expect(page.locator('#views-msg')).toContainText('Saved "side on"');
    await expect(page.locator('#views-list .go')).toHaveText(['side on']);
    await turn(page, 1.5);
    await page.waitForTimeout(900);
    expect(apart(await cam(page), keep)).toBeGreaterThan(1e-3);
    await page.locator('#views-list .go').click();
    await expect.poll(async () => apart(await cam(page), keep), { timeout: 5000 }).toBeLessThan(1e-3 * 100);
    // the palette lists it too
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+k');
    await page.locator('#cmdk-input').fill('side on');
    await expect(page.locator('#cmdk-list li[data-cmd="view-go-0"]')).toContainText('Go to saved view: side on');
    await page.keyboard.press('Escape');
    // remembered for this structure after a reload
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-vizu-state', /ready/);
    await page.waitForTimeout(900);
    await viaMenu(page, '#views-open');
    await expect(page.locator('#views-list .go')).toHaveText(['side on']);
    await page.locator('#views-list .del').click();
    await expect(page.locator('#views-list .go')).toHaveCount(0);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('vizu.views') ?? '{}'))).toEqual({});
  });

  test('before anything is open, saving says so, and embed mode has no views card', async ({ page }) => {
    await page.goto('/?gov=0');
    await viaMenu(page, '#views-open');
    await expect(page.locator('#views-list')).toContainText('Open a structure to save views');
    await page.goto(`/?url=${FIXTURE}&gov=0&embed=1`);
    await expect(page.locator('#views-open')).toHaveCount(0);
  });
});
