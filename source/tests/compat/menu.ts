import type { Page } from '@playwright/test';

/** the Views menu in the top bar holds saved views, Figure, Hand gestures and the quality selector */
export async function openMenu(page: Page) {
  if (await page.locator('#views-menu').isHidden()) await page.locator('#views-menu-open').click();
}

/** open the menu and press one of its items; the menu closes and the item's card opens */
export async function viaMenu(page: Page, item: '#views-open' | '#figure-open' | '#gesture-open') {
  await openMenu(page);
  await page.locator(item).click();
}
