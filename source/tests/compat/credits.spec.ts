import { expect, test } from '@playwright/test';

/** The app's name, the splash at launch, and Help ▸ About and credits. */
test.describe('name, splash and credits', () => {
  test('the app is called GiriBio3DViz in the tab and on the start screen', async ({ page }) => {
    await page.goto('/?gov=0&splash=0');
    await expect(page).toHaveTitle('GiriBio3DViz');
    await expect(page.locator('#home h1')).toHaveText('GiriBio3DViz');
  });

  test('a splash with the credits shows at launch, never blocks a click, and goes by itself', async ({ page }) => {
    await page.goto('/?gov=0');
    const splash = page.locator('#splash');
    await expect(splash).toBeVisible();
    await expect(splash).toContainText('GiriBio3DViz');
    await expect(splash).toContainText('Developed with domain expertise from Girinath G Pillai');
    await expect(splash).toContainText('assistance from AI');
    await expect(splash.locator('a', { hasText: 'GitHub' })).toHaveAttribute('href', 'https://github.com/giribio');
    await expect(splash.locator('a', { hasText: 'LinkedIn' })).toHaveAttribute('href', 'https://www.linkedin.com/in/giribio');
    await expect(splash).toHaveCount(0, { timeout: 5000 });
  });

  test('clicking during the splash reaches the app and closes the splash', async ({ page }) => {
    await page.goto('/?gov=0');
    await expect(page.locator('#splash')).toBeVisible();
    await page.locator('#views-menu-open').click();
    await expect(page.locator('#views-menu')).toBeVisible();
    await expect(page.locator('#splash')).toHaveCount(0);
  });

  test('no splash with ?splash=0 or in embed mode', async ({ page }) => {
    await page.goto('/?gov=0&splash=0');
    await page.waitForTimeout(300);
    await expect(page.locator('#splash')).toHaveCount(0);
    await page.goto('/?gov=0&embed=1');
    await page.waitForTimeout(300);
    await expect(page.locator('#splash')).toHaveCount(0);
  });

  test('Help ▸ About and credits names the author with links, the AI assistance, and the software and data with licences', async ({ page }) => {
    await page.goto('/?gov=0&splash=0');
    await page.locator('#help-menu-open').click();
    await expect(page.locator('#help-menu')).toContainText('About and credits');
    await page.locator('#help-credits').click();
    const d = page.locator('#credits-dialog');
    await expect(d).toBeVisible();
    await expect(d).toContainText('Girinath G Pillai');
    await expect(d).toContainText('assistance from AI');
    await expect(d.locator('a', { hasText: 'GitHub' })).toHaveAttribute('href', 'https://github.com/giribio');
    await expect(d.locator('a', { hasText: 'LinkedIn' })).toHaveAttribute('href', 'https://www.linkedin.com/in/giribio');
    for (const name of ['Mol* 5.9.0', 'RDKit', 'MediaPipe', 'PoseBusters', 'ANARCI', 'RCSB Protein Data Bank', 'AlphaFold', 'ChEMBL']) await expect(d).toContainText(name);
    await expect(d).toContainText('BSD-3-Clause');
    await expect(d.locator('a[target="_blank"]').first()).toHaveAttribute('rel', /noopener/);
    await page.keyboard.press('Escape');
    await expect(d).toBeHidden();
  });

  test('Ctrl+K offers the credits and the shortcuts', async ({ page }) => {
    await page.goto('/?gov=0&splash=0');
    await page.keyboard.press('Control+k');
    await page.locator('#cmdk-input').fill('credits');
    await page.locator('#cmdk-list li[data-cmd="credits"]').click();
    await expect(page.locator('#credits-dialog')).toBeVisible();
    await expect(page.locator('#credits-shortcuts')).toContainText('Ctrl K');
  });
});
