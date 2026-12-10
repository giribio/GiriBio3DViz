import { readFileSync } from 'node:fs';
import { viaMenu } from './menu';
import { expect, test, type Page } from '@playwright/test';

/** Figure export: a larger picture with the chosen background, rendered by the real viewer. */
const FIXTURE = '/fixtures/mini.pdb';

async function open(page: Page) {
  await page.goto(`/?url=${FIXTURE}&gov=0`);
  await expect(page.locator('html')).toHaveAttribute('data-vizu-state', /ready/);
  await page.waitForTimeout(600);
}

/** what the browser makes of a saved PNG: its size and the alpha / colour of the top-left pixel */
async function inspect(page: Page, path: string) {
  const b64 = readFileSync(path).toString('base64');
  return page.evaluate(async (data) => {
    const img = new Image();
    img.src = `data:image/png;base64,${data}`;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const g = c.getContext('2d')!;
    g.drawImage(img, 0, 0);
    const [r, gr, b, a] = g.getImageData(0, 0, 1, 1).data;
    return { width: img.width, height: img.height, corner: [r, gr, b, a] };
  }, b64);
}

const bufferSize = (page: Page) => page.evaluate(() => {
  const gl = (window as unknown as { __vizu: { plugin: { canvas3d: { webgl: { gl: WebGL2RenderingContext } } } } }).__vizu.plugin.canvas3d.webgl.gl;
  return { w: gl.drawingBufferWidth, h: gl.drawingBufferHeight };
});
const bgColour = (page: Page) => page.evaluate(() => (window as unknown as { __vizu: { plugin: { canvas3d: { props: { renderer: { backgroundColor: number } } } } } }).__vizu.plugin.canvas3d.props.renderer.backgroundColor);

async function save(page: Page, size: string, bg: string, quality = 'standard') {
  await viaMenu(page, '#figure-open');
  await page.locator('#figure-size').selectOption(size);
  await page.locator('#figure-bg').selectOption(bg);
  await page.locator('#figure-quality').selectOption(quality);
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.locator('#figure-save').click()]);
  const path = await dl.path();
  return { name: dl.suggestedFilename(), path };
}

test.describe('figure: larger pictures with a chosen background', () => {
  test('2x size is exactly twice the view, named with its size, and the screen is left as it was', async ({ page }) => {
    await open(page);
    const before = await bgColour(page);
    const view = await bufferSize(page);
    const { name, path } = await save(page, '2', 'scene');
    const png = await inspect(page, path);
    expect(png.width).toBe(view.w * 2);
    expect(png.height).toBe(view.h * 2);
    expect(name).toBe(`_fixtures_mini.pdb-figure-${png.width}x${png.height}.png`); // a path as the label: slashes made safe
    await expect(page.locator('#figure-msg')).toContainText(`${png.width} × ${png.height}`);
    expect(await bgColour(page)).toBe(before);
    expect(await bufferSize(page)).toEqual(view); // the on-screen view was not resized
  });

  test('transparent background has an empty corner; white has a white one; the scene colour is put back', async ({ page }) => {
    await open(page);
    const before = await bgColour(page);
    const t = await save(page, '1', 'transparent');
    expect(t.name).toMatch(/-transparent\.png$/);
    expect((await inspect(page, t.path)).corner[3]).toBe(0);
    await page.waitForTimeout(300);
    const w = await save(page, '1', 'white');
    const wp = await inspect(page, w.path);
    expect(wp.corner[3]).toBe(255);
    expect(wp.corner.slice(0, 3).every((v) => v >= 250)).toBe(true);
    expect(await bgColour(page)).toBe(before);
  });

  test('choices are remembered after a reload, and a saved figure needs an open structure', async ({ page }) => {
    await open(page);
    await viaMenu(page, '#figure-open');
    await page.locator('#figure-size').selectOption('3');
    await page.locator('#figure-bg').selectOption('transparent');
    await page.locator('#figure-quality').selectOption('best');
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-vizu-state', /ready/);
    await viaMenu(page, '#figure-open');
    await expect(page.locator('#figure-size')).toHaveValue('3');
    await expect(page.locator('#figure-bg')).toHaveValue('transparent');
    await expect(page.locator('#figure-quality')).toHaveValue('best');
    // palette offers it
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+k');
    await page.locator('#cmdk-input').fill('large figure');
    await expect(page.locator('#cmdk-list li[data-cmd="figure"]')).toContainText('Save a large figure');
    await page.keyboard.press('Escape');
    // nothing open: it says so and does not download
    await page.goto('/?gov=0');
    await viaMenu(page, '#figure-open');
    await page.locator('#figure-save').click();
    await expect(page.locator('#figure-msg')).toContainText('Open a structure first');
  });

  test('the Figure and Views cards do not sit on top of each other, and embed mode has neither', async ({ page }) => {
    await open(page);
    await viaMenu(page, '#views-open');
    await expect(page.locator('#views-card')).toBeVisible();
    await viaMenu(page, '#figure-open');
    await expect(page.locator('#figure-card')).toBeVisible();
    await expect(page.locator('#views-card')).toBeHidden();
    await page.goto(`/?url=${FIXTURE}&gov=0&embed=1`);
    await expect(page.locator('#figure-open')).toHaveCount(0);
  });
});
