import { expect, test } from '@playwright/test';

/** The top bar is Home, Views, Help and Find a feature; saved views, Figure, Hand gestures and Quality sit in the Views menu. */
test.describe('Views menu', () => {
  test('the top bar holds four buttons; views, quality and hands are inside the Views menu', async ({ page }) => {
    await page.goto('/?gov=0');
    const labels = await page.locator('#topright > button').allTextContents();
    expect(labels.map((l) => l.replace(/\s+/g, ' ').trim())).toEqual(['Home', 'Views ▾', 'Help ▾', 'Find a feature Ctrl K']);
    for (const id of ['#views-open', '#figure-open', '#gesture-open', '#quality-select']) await expect(page.locator(id)).toBeHidden();
    await page.locator('#views-menu-open').click();
    await expect(page.locator('#views-menu-open')).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('#views-open')).toContainText('Saved views and undo');
    await expect(page.locator('#figure-open')).toContainText('Figure');
    await expect(page.locator('#gesture-open')).toContainText('Hand gestures');
    await expect(page.locator('#quality-select')).toBeVisible();
    await expect(page.locator('#views-menu')).toContainText('Display quality');
  });

  test('Escape, a click elsewhere, and the button itself close it', async ({ page }) => {
    await page.goto('/?gov=0');
    const menu = page.locator('#views-menu');
    await page.locator('#views-menu-open').click();
    await expect(menu).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(page.locator('#views-menu-open')).toBeFocused();
    await expect(page.locator('#views-menu-open')).toHaveAttribute('aria-expanded', 'false');
    await page.locator('#views-menu-open').click();
    await page.mouse.click(200, 400);
    await expect(menu).toBeHidden();
    await page.locator('#views-menu-open').click();
    await page.locator('#views-menu-open').click();
    await expect(menu).toBeHidden();
  });

  test('each item closes the menu and opens its own card; choosing a quality leaves the menu open', async ({ page }) => {
    await page.goto('/?gov=0');
    const menu = page.locator('#views-menu');
    await page.locator('#views-menu-open').click();
    await page.locator('#quality-select').selectOption('medium');
    await expect(menu).toBeVisible(); // so the change can be seen and tried again
    await expect(page.locator('#quality-select')).toHaveValue('medium');
    await page.locator('#figure-open').click();
    await expect(menu).toBeHidden();
    await expect(page.locator('#figure-card')).toBeVisible();
    await page.locator('#views-menu-open').click();
    await page.locator('#views-open').click();
    await expect(page.locator('#views-card')).toBeVisible();
    await expect(page.locator('#figure-card')).toBeHidden(); // the two cards share a corner
    await page.locator('#views-menu-open').click();
    await page.locator('#gesture-open').click();
    await expect(menu).toBeHidden();
    await expect(page.locator('#gesture-card')).toBeVisible();
  });

  test('on a phone the menu sits fully on screen under its button', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto('/?gov=0');
    await page.locator('#views-menu-open').click();
    const box = (await page.locator('#views-menu').boundingBox())!;
    const btn = (await page.locator('#views-menu-open').boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    expect(box.y).toBeGreaterThan(btn.y + btn.height - 1);
    await page.locator('#figure-open').click(); // reachable, not clipped by the top bar
    await expect(page.locator('#figure-card')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

  test('embed mode has no menu', async ({ page }) => {
    await page.goto('/?gov=0&embed=1');
    await expect(page.locator('#views-menu-open')).toHaveCount(0);
    await expect(page.locator('#views-menu')).toHaveCount(0);
  });
});
