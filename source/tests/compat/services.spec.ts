import { expect, test, type Page } from '@playwright/test';

/** The start screen's picture of the local service: right even when the service is still starting. */
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type' };
const HEALTH = JSON.stringify({ ok: true, features: { numbering: true, embed3d: true, render: false, posebusters: true } });

/** the service refuses connections until `isUp()` says otherwise */
async function service(page: Page, isUp: () => boolean) {
  await page.route('**/127.0.0.1:8765/**', (route) => {
    if (!isUp()) return route.abort('connectionrefused');
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: HEALTH });
  });
}
const numbering = (page: Page) => page.locator('#home-services .svc[data-key="numbering"]');

test.describe('start screen: the local service', () => {
  test('a service that comes up after the page opened is shown as running, without a reload', async ({ page }) => {
    let upAt = Infinity;
    await service(page, () => Date.now() >= upAt);
    await page.goto('/?gov=0');
    await expect(numbering(page)).toContainText('not running (checking again…)');
    upAt = Date.now(); // the service finishes starting
    await expect(numbering(page)).toHaveAttribute('data-ok', 'true', { timeout: 15_000 });
    await expect(numbering(page)).toContainText('running');
    await expect(page.locator('#home-recheck')).toHaveCount(0);
  });

  test('"Check again" finds a service started later by hand', async ({ page }) => {
    let up = false;
    await service(page, () => up);
    await page.goto('/?gov=0');
    await expect(page.locator('#home-recheck')).toBeVisible();
    // no need to wait for the next automatic check: the button checks at once
    up = true;
    await page.locator('#home-recheck').click();
    await expect(numbering(page)).toHaveAttribute('data-ok', 'true', { timeout: 10_000 });
  });
});
