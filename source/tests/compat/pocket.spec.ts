import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

/** The pocket view: faded ribbon, readable labels that never overlap, a quiet canvas. */
const fixtures = path.resolve(__dirname, '../fixtures');
const CORS = { 'access-control-allow-origin': '*' };

async function open(page: Page) {
  await page.route('**/models.rcsb.org/**', async (route) => {
    const m = /\/([0-9a-z]{4})\.bcif$/i.exec(route.request().url());
    if (!m || m[1]!.toLowerCase() !== '1cbs') return route.fulfill({ status: 404, headers: CORS, body: 'not found' });
    return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/octet-stream' }, body: fs.readFileSync(path.join(fixtures, '1cbs.bcif')) });
  });
  await page.route('**/127.0.0.1:8765/**', (route) => route.abort('connectionrefused'));
  await page.goto('/?gov=0&pdb=1CBS');
  await expect(page.locator('#mol-contacts-summary')).toContainText('residues', { timeout: 90_000 });
}
/** the alpha of every cartoon representation in Mol*'s state */
const cartoonAlpha = (page: Page) => page.evaluate(`(() => {
  const s = window.__vizu.plugin.managers.structure.hierarchy.current.structures[0];
  return s.components.flatMap((c) => c.representations).map((r) => r.cell.transform.params.type)
    .filter((t) => t.name === 'cartoon').map((t) => t.params.alpha ?? 1);
})()`) as Promise<number[]>;

test.describe('pocket view', () => {
  test('choosing a ligand fades the protein ribbon so the pocket shows; the switch puts it back', async ({ page }) => {
    await open(page);
    await expect.poll(() => cartoonAlpha(page), { timeout: 30_000 }).toEqual([0.3]);
    await page.locator('#mol-pocket-fade').uncheck();
    await expect.poll(() => cartoonAlpha(page), { timeout: 30_000 }).toEqual([1]);
  });

  test('residue names and distances are screen-sized labels; the ones shown never overlap', async ({ page }) => {
    await open(page);
    const residues = await page.locator('#mol-contact-list li').count();
    await expect(page.locator('.vz-label.vz-residue')).toHaveCount(residues);
    await expect.poll(() => page.locator('.vz-label[data-shown="true"]').count(), { timeout: 30_000 }).toBeGreaterThan(residues - 1);
    const boxes = await page.locator('.vz-label[data-shown="true"]').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON() as DOMRect));
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]!, b = boxes[j]!;
      const overlap = a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      expect(overlap, `labels ${i} and ${j} overlap`).toBe(false);
    }
    // the same size whatever the depth: every residue label has the same font size
    const sizes = new Set(await page.locator('.vz-label.vz-residue').evaluateAll((els) => els.map((e) => getComputedStyle(e).fontSize)));
    expect(sizes.size).toBe(1);
    // switching the lines off removes the labels too
    await page.locator('#mol-contacts-lines').uncheck();
    await expect(page.locator('.vz-label')).toHaveCount(0);
  });

  test('the status is a small chip; the graphics details open on click', async ({ page }) => {
    await open(page);
    await expect(page.locator('#status-chip')).toHaveText(/^T\d · Quality: (Auto|Low|Medium|High)/);
    await expect(page.locator('#status-detail')).toBeHidden();
    await page.locator('#status-chip').click();
    await expect(page.locator('#status-detail')).toBeVisible();
    await expect(page.locator('#status-chip')).toHaveAttribute('aria-expanded', 'true');
  });

  test('the floating 2D drawing starts collapsed below 1200 px wide, open above', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 700 });
    await open(page);
    await expect(page.locator('#card2d')).toHaveAttribute('data-collapsed', 'true');
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.reload();
    await expect(page.locator('#mol-contacts-summary')).toContainText('residues', { timeout: 90_000 });
    await expect(page.locator('#card2d')).not.toHaveAttribute('data-collapsed', 'true');
  });
});
