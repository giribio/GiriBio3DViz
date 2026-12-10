import { expect, test, type Page } from '@playwright/test';
import { openMenu } from './menu';

/** Display quality: Low / Medium / High / Auto. A 2x screen is drawn at its own sharpness, and a fixed level stays fixed. */
const FIXTURE = '/fixtures/mini.pdb';

test.use({ deviceScaleFactor: 2 });

async function open(page: Page, extra = '') {
  await page.goto(`/?url=${FIXTURE}&gov=0&tier=T2${extra}`);
  await expect(page.locator('html')).toHaveAttribute('data-vizu-state', /ready/);
  await page.waitForTimeout(400);
}
/** drawing-buffer pixels per CSS pixel, as the browser really has it */
const ratio = (page: Page) => page.evaluate(() => {
  const gl = (window as unknown as { __vizu: { plugin: { canvas3d: { webgl: { gl: WebGL2RenderingContext } } } } }).__vizu.plugin.canvas3d.webgl.gl;
  return +(gl.drawingBufferWidth / (gl.canvas as HTMLCanvasElement).clientWidth).toFixed(2);
});
const post = (page: Page) => page.evaluate(() => {
  type Pp = { antialiasing: { name: string }; occlusion: { name: string }; outline: { name: string } };
  const p = (window as unknown as { __vizu: { plugin: { canvas3d: { props: { postprocessing: Pp } } } } }).__vizu.plugin.canvas3d.props.postprocessing;
  return { aa: p.antialiasing.name, ssao: p.occlusion.name, outline: p.outline.name };
});

test.describe('display quality', () => {
  test('auto draws a 2x screen at its own sharpness; Low is half of that; High is sharpest, with soft shadows and outlines', async ({ page }) => {
    await open(page);
    expect(await ratio(page)).toBe(2); // before the fix this was 1: the blur
    await openMenu(page);
    await page.locator('#quality-select').selectOption('low');
    await expect.poll(() => ratio(page)).toBe(1);
    expect(await post(page)).toEqual({ aa: 'fxaa', ssao: 'off', outline: 'off' });
    await openMenu(page);
    await page.locator('#quality-select').selectOption('medium');
    await expect.poll(() => ratio(page)).toBe(1.5);
    expect((await post(page)).outline).toBe('on');
    await openMenu(page);
    await page.locator('#quality-select').selectOption('high');
    await expect.poll(() => ratio(page)).toBe(2);
    expect(await post(page)).toEqual({ aa: 'smaa', ssao: 'on', outline: 'on' });
    await openMenu(page);
    await page.locator('#quality-select').selectOption('auto');
    await expect.poll(() => ratio(page)).toBe(2);
  });

  test('on an ordinary 1x screen High is drawn larger and smoothed down', async ({ browser }) => {
    const ctx = await browser.newContext({ deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    await open(page, '&quality=high');
    expect(await ratio(page)).toBe(1.5);
    await ctx.close();
  });

  test('the choice is remembered, a link can set it, and Ctrl+K offers the levels', async ({ page }) => {
    await open(page);
    await openMenu(page);
    await page.locator('#quality-select').selectOption('low');
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-vizu-state', /ready/);
    await expect(page.locator('#quality-select')).toHaveValue('low');
    await expect.poll(() => ratio(page)).toBe(1);
    await page.goto(`/?url=${FIXTURE}&gov=0&tier=T2&quality=high`); // the link wins for this visit
    await expect(page.locator('html')).toHaveAttribute('data-vizu-state', /ready/);
    await expect(page.locator('#quality-select')).toHaveValue('high');
    await page.keyboard.press('Control+k');
    await page.locator('#cmdk-input').fill('sharpest');
    await expect(page.locator('#cmdk-list li[data-cmd="quality-high"]')).toContainText('Display quality: High');
    await page.locator('#cmdk-input').fill('fastest');
    await page.locator('#cmdk-list li[data-cmd="quality-low"]').click();
    await expect(page.locator('#quality-select')).toHaveValue('low');
    await expect.poll(() => ratio(page)).toBe(1);
  });

  test('a fixed level is not lowered by the governor, and embed mode has no selector', async ({ page }) => {
    await page.goto(`/?url=${FIXTURE}&tier=T2&quality=high`); // governor on
    await expect(page.locator('html')).toHaveAttribute('data-vizu-state', /ready/);
    const g = await page.evaluate(() => (window as unknown as { __vizu: { degradeLevel: number } }).__vizu.degradeLevel);
    expect(g).toBe(0);
    await page.waitForTimeout(3000);
    expect(await page.evaluate(() => (window as unknown as { __vizu: { degradeLevel: number } }).__vizu.degradeLevel)).toBe(0);
    expect(await ratio(page)).toBe(2);
    await page.goto(`/?url=${FIXTURE}&gov=0&embed=1`);
    await expect(page.locator('#quality-select')).toHaveCount(0);
  });
});
