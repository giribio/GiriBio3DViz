import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

/** The sidebar as collapsible blocks. These tests start from nothing remembered (the config opens every block for the other specs). */
test.use({ storageState: { cookies: [], origins: [] } });

const fixtures = path.resolve(__dirname, '../fixtures');
const CORS = { 'access-control-allow-origin': '*' };

async function rcsb(page: Page) {
  await page.route('**/models.rcsb.org/**', async (route) => {
    const m = /\/([0-9a-z]{4})\.bcif$/i.exec(route.request().url());
    if (!m || m[1]!.toLowerCase() !== '1cbs') return route.fulfill({ status: 404, headers: CORS, body: 'not found' });
    return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/octet-stream' }, body: fs.readFileSync(path.join(fixtures, '1cbs.bcif')) });
  });
  await page.route('**/127.0.0.1:8765/**', (route) => route.abort('connectionrefused')); // no service: not needed here
}
const block = (page: Page, id: string) => page.locator(`details.blk[data-block="${id}"]`);
const visibleBlocks = (page: Page) => page.locator('details.blk:visible').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.block));
const isOpen = (page: Page, id: string) => block(page, id).evaluate((e) => (e as HTMLDetailsElement).open);

async function loaded(page: Page) {
  await rcsb(page);
  await page.goto('/?gov=0&pdb=1CBS');
  await expect(page.locator('#mol-pdb-status')).toContainText('1CBS loaded', { timeout: 90_000 });
  await expect(page.locator('#mol-contacts-summary')).toContainText('residues', { timeout: 60_000 });
}

test.describe('sidebar blocks', () => {
  test('before anything is opened only Open and More tools are listed; Open is open and More tools is folded', async ({ page }) => {
    await page.goto('/?gov=0');
    await page.locator('#mol-toggle').click();
    expect(await visibleBlocks(page)).toEqual(['open', 'more']);
    expect(await isOpen(page, 'open')).toBe(true);
    expect(await isOpen(page, 'more')).toBe(false);
    await expect(block(page, 'open').locator('.bs')).toHaveText('enter a PDB ID');
    await expect(page.locator('#mol-pdb')).toBeVisible();
    await expect(page.locator('#mol-sar')).toBeHidden(); // inside the folded More tools block
  });

  test('after a structure loads the blocks that apply appear in order, each with a one-line summary', async ({ page }) => {
    await loaded(page);
    await expect.poll(() => visibleBlocks(page)).toEqual(['open', 'structure', 'molecule', 'interactions', 'select', 'share', 'more']);
    await expect(block(page, 'open').locator('.bs')).toHaveText('1CBS loaded');
    await expect(block(page, 'structure').locator('.bs')).toHaveText('1 chain · 1 ligand');
    await expect(block(page, 'molecule').locator('.bs')).toHaveText('REA');
    await expect(block(page, 'interactions').locator('.bs')).toHaveText(/^\d+ interactions · \d+ residues$/);
    // the working blocks start open; the occasional ones start folded
    // the results lead: Interactions open, the descriptive blocks folded (their headers still summarise them)
    expect(await Promise.all(['structure', 'molecule', 'interactions', 'select', 'share', 'more'].map((id) => isOpen(page, id)))).toEqual([false, false, true, false, false, false]);
    expect(await isOpen(page, 'open')).toBe(false); // the box that loaded the entry tidies itself away
    // the headings the titles replace are still there for screen readers
    await expect(page.locator('#mol-contacts > h3')).toHaveText('Contacts with this ligand');
  });

  test('a choice to fold a block is remembered after a reload; Fold all folds every block', async ({ page }) => {
    await loaded(page);
    await block(page, 'interactions').locator('> summary').click();
    expect(await isOpen(page, 'interactions')).toBe(false);
    await block(page, 'structure').locator('> summary').click(); // opened by the person: stays open, though it folds by default
    expect(await isOpen(page, 'structure')).toBe(true);
    await page.reload();
    await expect(page.locator('#mol-contacts-summary')).toContainText('residues', { timeout: 90_000 });
    await page.waitForTimeout(500);
    expect(await isOpen(page, 'interactions')).toBe(false);
    expect(await isOpen(page, 'structure')).toBe(true);
    await page.locator('#mol-fold').click();
    expect(await Promise.all(['open', 'structure', 'molecule', 'interactions'].map((id) => isOpen(page, id)))).toEqual([false, false, false, false]);
    // the header still says what is inside, so a folded sidebar is a readable overview
    await expect(block(page, 'interactions').locator('.bs')).toContainText('interactions');
  });

  test('commands that jump to a tool open the block it lives in, without making that the remembered choice', async ({ page }) => {
    await loaded(page);
    expect(await isOpen(page, 'more')).toBe(false);
    await page.keyboard.press('Control+k');
    await page.locator('#cmdk-input').fill('import a pymol');
    await page.locator('#cmdk-list li[data-cmd="import"]').click();
    expect(await isOpen(page, 'more')).toBe(true);
    await expect(page.locator('#mol-import')).toBeVisible();
    await page.reload();
    await expect(page.locator('#mol-contacts-summary')).toContainText('residues', { timeout: 90_000 });
    expect(await isOpen(page, 'more')).toBe(false); // opening it from a command was not the person's own choice
    // the share command opens Share & export
    await page.keyboard.press('Control+k');
    await page.locator('#cmdk-input').fill('copy a link');
    await page.locator('#cmdk-list li[data-cmd="share-link"]').click();
    expect(await isOpen(page, 'share')).toBe(true);
  });

  test('the four occasional tools sit together under More tools', async ({ page }) => {
    await rcsb(page);
    await page.goto('/?gov=0');
    await page.locator('#mol-toggle').click();
    await block(page, 'more').locator('> summary').click();
    for (const id of ['#mol-sar', '#mol-pepbuild', '#mol-import', '#mol-manual']) await expect(page.locator(id)).toBeVisible();
    expect(await page.locator('details.blk[data-block="more"] > .bb > details').count()).toBe(4);
  });
});
