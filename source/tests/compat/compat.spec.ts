import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { syntheticAlphaFold } from './synthetic-af';

/** On a phone-width screen the panel closes itself after a structure loads (so the structure is what you see): reopen it for the checks. */
async function ensurePanel(page: Page) {
  if (!(await page.locator('#mol-panel').isVisible())) await page.locator('#mol-toggle').click();
  await expect(page.locator('#mol-panel')).toBeVisible();
}

const PROTAC_COUNT = 7; // degraders in packages/chem/src/protac-fixtures.ts (PROTACS)
const FIXTURE = '/fixtures/mini.pdb'; // offline, deterministic
const isSoftware = (project: string) => /software/.test(project);

interface VizuWindow {
  __vizu?: {
    activeQuality: { ssao: boolean; shadows: boolean; antialias: string; resolutionScale: number };
    degradeLevel: number;
    plugin: { canvas3d?: { props: { postprocessing: { antialiasing: { name: string }; occlusion: { name: string } } } } };
  };
}

/** Collect uncaught page errors and console errors for the whole test. */
function trackErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && errors.push(`console: ${m.text()}`));
  return errors;
}

async function waitReady(page: Page, url: string) {
  await page.goto(url);
  await expect(page.locator('html')).toHaveAttribute('data-vizu-state', /ready|fallback|error/);
}

/** True when the viewer area has real rendered content (many distinct colours), not a blank canvas. */
async function isRendered(page: Page): Promise<boolean> {
  const png = await page.locator('#viewer').screenshot();
  return page.evaluate(async (b64) => {
    const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
    const c = document.createElement('canvas');
    c.width = Math.min(bmp.width, 400);
    c.height = Math.min(bmp.height, 400);
    const ctx = c.getContext('2d')!;
    ctx.drawImage(bmp, 0, 0, c.width, c.height);
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    const seen = new Set<number>();
    for (let i = 0; i < d.length; i += 4) seen.add((d[i]! << 16) | (d[i + 1]! << 8) | d[i + 2]!);
    return seen.size > 8;
  }, png.toString('base64'));
}

test.describe('boot and tier selection', () => {
  test('boots to a rendered structure and picks a sensible tier', async ({ page }, info) => {
    const errors = trackErrors(page);
    await waitReady(page, `/?url=${FIXTURE}`);
    await expect(page.locator('html')).toHaveAttribute('data-vizu-state', 'ready');

    const tier = await page.locator('html').getAttribute('data-vizu-tier');
    const status = await page.locator('#status').textContent();
    info.annotations.push({ type: 'tier', description: tier ?? '?' });
    info.annotations.push({ type: 'gpu', description: (status ?? '').split(' · ')[1] ?? '?' });

    if (isSoftware(info.project.name)) {
      expect(tier, 'software rasteriser must map to T0').toBe('T0');
      await expect(page.locator('#banner')).toBeVisible();
    } else {
      expect(['T1', 'T2', 'T3']).toContain(tier);
    }
    expect(await isRendered(page), 'canvas should not be blank').toBe(true);
    expect(errors, errors.join('\n')).toEqual([]);
  });

  for (const tier of ['T1', 'T2', 'T3'] as const) {
    test(`forced ${tier} applies its quality settings`, async ({ page }, info) => {
      test.skip(isSoftware(info.project.name), 'forcing a high tier on a software rasteriser is not meaningful');
      const errors = trackErrors(page);
      await waitReady(page, `/?url=${FIXTURE}&tier=${tier}&gov=0`);
      await expect(page.locator('html')).toHaveAttribute('data-vizu-state', 'ready');
      const applied = await page.evaluate(() => {
        const v = (window as unknown as VizuWindow).__vizu!;
        const pp = v.plugin.canvas3d!.props.postprocessing;
        return { aa: pp.antialiasing.name, ssao: pp.occlusion.name === 'on', q: v.activeQuality };
      });
      const expected = {
        T1: { aa: 'fxaa', ssao: false },
        T2: { aa: 'smaa', ssao: true },
        T3: { aa: 'smaa', ssao: true }, // 'msaa' tier setting maps to smaa in Mol*
      }[tier];
      expect(applied.aa).toBe(expected.aa);
      expect(applied.ssao).toBe(expected.ssao);
      expect(await isRendered(page)).toBe(true);
      expect(errors, errors.join('\n')).toEqual([]);
    });
  }
});

test.describe('scene share links', () => {
  /** Build a share token in the page context so it uses the same code path as the app. */
  const tokenFor = (page: Page, scene: unknown) =>
    page.evaluate(async (s) => {
      const bytes = new TextEncoder().encode(JSON.stringify(s));
      const z = new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw')));
      const u8 = new Uint8Array(await z.arrayBuffer());
      let bin = '';
      for (const b of u8) bin += String.fromCharCode(b);
      return 'z.' + btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    }, scene);

  const scene = {
    kind: 'vizu-scene', version: 1, meta: { title: 'Tripeptide review' },
    structures: [{ id: 's1', source: { type: 'url', url: '/fixtures/mini.pdb', format: 'pdb' } }],
    selections: [], representations: [], parts: [], camera: null, comments: [],
  };

  test('opens a shared scene from the URL fragment', async ({ page }) => {
    const errors = trackErrors(page);
    await page.goto(`/?url=${FIXTURE}`); // (the bare address shows the start screen, which looks for the local service)
    const token = await tokenFor(page, scene);
    await page.goto(`/?gov=0#scene=${token}`);
    await page.reload(); // fragment-only navigation does not reload the SPA
    await expect(page.locator('html')).toHaveAttribute('data-vizu-state', 'ready');
    await expect(page.locator('html')).toHaveAttribute('data-vizu-scene', 'Tripeptide review');
    await expect(page.locator('html')).toHaveAttribute('data-vizu-scene-loaded', '1');
    expect(await isRendered(page)).toBe(true);
    expect(errors, errors.join('\n')).toEqual([]);
  });

  test('shows a clear message for a corrupt scene link instead of crashing', async ({ page }) => {
    await page.goto('/?gov=0#scene=z.AAAA');
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-vizu-state', /ready|error/);
    await expect(page.locator('#banner')).toContainText(/could not be opened/i);
  });
});

test.describe('molecule panel', () => {
  const openPanel = async (page: Page, url = `/?url=${FIXTURE}&gov=0`) => {
    await page.goto(url);
    await page.locator('#mol-toggle').click();
    await expect(page.locator('#mol-panel')).toBeVisible();
  };
  const hexes = async (page: Page) =>
    (await page.locator('#mol-svg').innerHTML()).toUpperCase();

  test('splits an example PROTAC, colours the parts, and keeps a legend with atom counts', async ({ page }) => {
    const errors = trackErrors(page);
    await openPanel(page);
    await page.locator('#mol-example').selectOption({ label: 'dBET6 · CRBN → BRD4' });
    await expect(page.locator('#mol-panel')).toHaveAttribute('data-state', 'ready');
    await expect(page.locator('#mol-panel')).toHaveAttribute('data-status', 'ok');
    const legend = await page.locator('#mol-legend li').evaluateAll((els) => els.map((e) => `${(e as HTMLElement).dataset.role}:${(e as HTMLElement).dataset.atoms}`));
    expect(legend).toEqual(['e3-ligand:19', 'linker:17', 'warhead:23']);
    const svg = await hexes(page);
    for (const hex of ['#0072B2', '#E69F00', '#009E73']) expect(svg, hex).toContain(hex);
    await expect(page.locator('#mol-summary')).toContainText('not a probability');
    expect(errors, errors.join('\n')).toEqual([]);
  });

  test('resolves a selection, shows its label and canonical text, and outlines it', async ({ page }) => {
    await openPanel(page);
    await page.locator('#mol-example').selectOption({ label: 'dBET6 · CRBN → BRD4' });
    await expect(page.locator('#mol-panel')).toHaveAttribute('data-state', 'ready');
    await page.locator('#mol-selection').fill('PROTAC:Linker AND smarts("[CX3](=O)[NX3]")');
    await expect(page.locator('#mol-selection-result p[data-ok="true"]')).toContainText('PROTAC linker and atoms matching SMARTS');
    await expect(page.locator('#mol-selection-result code')).toHaveText('protac:linker and smarts("[CX3](=O)[NX3]")');
    expect(Number(await page.locator('#mol-panel').getAttribute('data-selected'))).toBeGreaterThan(0);
    expect(await hexes(page)).toContain('#CC79A7');
  });

  test('shows a positioned error for a bad selection and keeps the structure drawn', async ({ page }) => {
    await openPanel(page);
    await page.locator('#mol-example').selectOption({ label: 'MZ1 · VHL → BRD4' });
    await expect(page.locator('#mol-panel')).toHaveAttribute('data-state', 'ready');
    await page.locator('#mol-selection').fill('protac:linker and (');
    await expect(page.locator('#mol-selection-result .issue')).toContainText(/Unexpected end of selection \(at character 19\)/);
    await expect(page.locator('#mol-svg svg')).toBeVisible();
    expect(await hexes(page)).not.toContain('#CC79A7');
  });

  test('says plainly when a molecule is not a PROTAC, and when it cannot be read', async ({ page }) => {
    await openPanel(page);
    await page.locator('#mol-example').selectOption({ label: 'Imatinib (not a PROTAC)' });
    await expect(page.locator('#mol-panel')).toHaveAttribute('data-status', 'no-e3');
    await expect(page.locator('#mol-summary')).toContainText(/No known E3-ligase ligand/);
    await expect(page.locator('#mol-legend li')).toHaveCount(0);
    await expect(page.locator('#mol-svg svg')).toBeVisible(); // still drawn, uncoloured
    await page.locator('#mol-smiles').fill('C1CC');
    await expect(page.locator('#mol-panel')).toHaveAttribute('data-state', 'invalid');
    await expect(page.locator('#mol-status')).toContainText('Could not read this structure');
    await expect(page.locator('#mol-svg svg')).toHaveCount(0);
  });

  test('treats markup in the SMILES box as plain (invalid) input', async ({ page }) => {
    const errors = trackErrors(page);
    await openPanel(page);
    await page.locator('#mol-smiles').fill('<svg onload="window.__pwned=1"><script>window.__pwned=1</script>');
    await expect(page.locator('#mol-panel')).toHaveAttribute('data-state', 'invalid');
    expect(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined();
    expect(errors.filter((e) => !/Failed to load resource/.test(e))).toEqual([]);
  });

  test('is keyboard operable: Escape closes the panel and returns focus to the toggle', async ({ page }) => {
    await openPanel(page);
    await expect(page.locator('#mol-pdb')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.locator('#mol-panel')).toBeHidden();
    await expect(page.locator('#mol-toggle')).toBeFocused();
    await expect(page.locator('#mol-toggle')).toHaveAttribute('aria-expanded', 'false');
  });

  test('opens a molecule from a #smiles= link', async ({ page }) => {
    await page.goto(`/?gov=0#smiles=${encodeURIComponent('O=C1CCC(N2C(=O)c3cccc(N)c3C2=O)C(=O)N1')}`);
    await expect(page.locator('#mol-panel')).toBeVisible();
    await expect(page.locator('#mol-panel')).toHaveAttribute('data-status', 'e3-binder-only'); // pomalidomide
  });

  test('works with no WebGL2: the 3D view degrades but chemistry still runs', async ({ page }) => {
    await page.addInitScript(() => {
      const orig = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (type: string, ...rest: unknown[]) {
        if (type === 'webgl2' || type === 'webgl' || type === 'experimental-webgl') return null;
        return (orig as (...a: unknown[]) => unknown).call(this, type, ...rest);
      } as typeof orig;
    });
    await page.goto(`/?url=${FIXTURE}`);
    await expect(page.locator('html')).toHaveAttribute('data-vizu-state', 'fallback');
    await page.locator('#mol-toggle').click();
    await page.locator('#mol-example').selectOption({ label: 'MZ1 · VHL → BRD4' });
    await expect(page.locator('#mol-panel')).toHaveAttribute('data-status', 'ok');
    await expect(page.locator('#mol-legend li')).toHaveCount(3);
  });
});

test.describe('2D <-> 3D link (MZ1 crystal pose, PDB 5T35)', () => {
  interface MolView { state(): { highlighted: number[]; selected: number[]; molstarSelectedCount: number }; emitHover(a: number | null): void; check(s: string[]): { ok: boolean; mismatches: number[] } }
  const view = <T>(page: Page, fn: (v: MolView) => T) =>
    page.evaluate(`(${fn.toString()})(window.__vizuMol())`) as Promise<T>;

  /** open the panel, load the 3D example, and show it in 3D with a verified link */
  const linked = async (page: Page) => {
    await page.goto(`/?gov=0&url=${FIXTURE}`); // a structure page: the bare address is the start screen, which looks for the local service
    await page.locator('#mol-toggle').click();
    await page.locator('#mol-example').selectOption({ label: 'MZ1 crystal pose (PDB 5T35, 3D)' });
    await expect(page.locator('#mol-panel')).toHaveAttribute('data-state', 'ready');
    await expect(page.locator('#mol-3d')).toBeEnabled();
    await expect(page.locator('html')).toHaveAttribute('data-vizu-state', 'ready');
    await page.locator('#mol-3d').click();
    await expect(page.locator('#mol-panel')).toHaveAttribute('data-linked', 'true');
  };

  test('shows the pose in 3D coloured by part, and verifies every atom against RDKit', async ({ page }) => {
    const errors = trackErrors(page);
    await linked(page);
    await expect(page.locator('#mol-link')).toContainText('Linked: 69 atoms verified');
    expect(await isRendered(page), '3D canvas should show the molecule').toBe(true);
    expect(errors, errors.join('\n')).toEqual([]);
  });

  test('the same split as the SMILES of the same compound (30 / 16 / 23)', async ({ page }) => {
    await linked(page);
    const legend = await page.locator('#mol-legend li').evaluateAll((els) => els.map((e) => `${(e as HTMLElement).dataset.role}:${(e as HTMLElement).dataset.atoms}`));
    expect(legend).toEqual(['e3-ligand:30', 'linker:16', 'warhead:23']);
  });

  test('a selection typed in the panel is selected in 3D, and clears when emptied', async ({ page }) => {
    await linked(page);
    await page.locator('#mol-selection').fill('protac:linker');
    await expect(page.locator('#mol-panel')).toHaveAttribute('data-selected', '16');
    // read back from Mol*'s own selection manager, not from our bookkeeping
    await expect.poll(() => view(page, (v) => v.state().molstarSelectedCount)).toBe(16);
    await page.locator('#mol-selection').fill('protac:warhead and not protac:linker');
    await expect.poll(() => view(page, (v) => v.state().molstarSelectedCount)).toBe(23);
    await page.locator('#mol-selection').fill('');
    await expect.poll(() => view(page, (v) => v.state().molstarSelectedCount)).toBe(0);
  });

  test('a bad selection does not disturb the 3D selection state', async ({ page }) => {
    await linked(page);
    await page.locator('#mol-selection').fill('protac:linker and (');
    await expect(page.locator('#mol-selection-result .issue')).toBeVisible();
    await expect.poll(() => view(page, (v) => v.state().molstarSelectedCount)).toBe(0);
  });

  test('hovering an atom in the 2D drawing highlights that atom in 3D', async ({ page }) => {
    await linked(page);
    await page.locator('#mol-svg ellipse.atom-5').dispatchEvent('pointerover');
    await expect.poll(() => view(page, (v) => v.state().highlighted)).toEqual([5]);
    await page.locator('#mol-svg ellipse.atom-5').dispatchEvent('pointerout');
    await expect.poll(() => view(page, (v) => v.state().highlighted)).toEqual([]);
  });

  test('hovering an atom in 3D rings the matching atom in the 2D drawing', async ({ page }) => {
    await linked(page);
    await view(page, (v) => v.emitHover(7));
    await expect(page.locator('#mol-svg .hover-ring')).toHaveCount(1);
    const [ringX, atomX] = await page.evaluate(() => [
      document.querySelector('#mol-svg .hover-ring')!.getAttribute('cx'),
      document.querySelector('#mol-svg ellipse.atom-7')!.getAttribute('cx'),
    ]);
    expect(ringX).toBe(atomX);
    await view(page, (v) => v.emitHover(null));
    await expect(page.locator('#mol-svg .hover-ring')).toHaveCount(0);
  });

  test('the element check catches a wrong atom order instead of trusting it', async ({ page }) => {
    await linked(page);
    const bad = await view(page, (v) => v.check(['C', 'C', 'C']));
    expect(bad.ok).toBe(false);
    expect(bad.mismatches.length).toBeGreaterThan(0);
  });

  test('the link goes stale (no cross-highlighting) when the text is edited after showing 3D', async ({ page }) => {
    await linked(page);
    await page.locator('#mol-smiles').press('End');
    await page.locator('#mol-smiles').pressSequentially('\n');
    await expect(page.locator('#mol-panel')).toHaveAttribute('data-linked', 'false');
    await expect(page.locator('#mol-link')).toContainText('previous molecule');
    await page.locator('#mol-svg ellipse.atom-5').dispatchEvent('pointerover');
    expect(await view(page, (v) => v.state().highlighted)).toEqual([]);
  });

  test('refuses to show flat (2D) coordinates as 3D, and SMILES input, with an explanation', async ({ page, request }) => {
    await page.goto('/?gov=0');
    await page.locator('#mol-toggle').click();
    // SMILES: no coordinates at all
    await page.locator('#mol-example').selectOption({ label: 'MZ1 · VHL → BRD4' });
    await expect(page.locator('#mol-panel')).toHaveAttribute('data-state', 'ready');
    await expect(page.locator('#mol-3d')).toBeDisabled();
    await expect(page.locator('#mol-link')).toContainText('3D needs coordinates');
    // the same molfile with every z set to 0: a drawing, not a pose
    const text = await (await request.get('/fixtures/mz1-5t35.mol')).text();
    const flat = text.split('\n').map((l, i) => (i >= 4 && i < 73 ? l.slice(0, 20) + '    0.0000' + l.slice(30) : l)).join('\n');
    await page.locator('#mol-smiles').fill(flat);
    await expect(page.locator('#mol-panel')).toHaveAttribute('data-state', 'ready');
    await expect(page.locator('#mol-3d')).toBeDisabled();
    await expect(page.locator('#mol-link')).toContainText('flat (2D)');
  });

  test('without WebGL2 there is no 3D button to click, and the panel says so', async ({ page }) => {
    await page.addInitScript(() => {
      const orig = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (type: string, ...rest: unknown[]) {
        if (type === 'webgl2' || type === 'webgl' || type === 'experimental-webgl') return null;
        return (orig as (...a: unknown[]) => unknown).call(this, type, ...rest);
      } as typeof orig;
    });
    await page.goto('/');
    await page.locator('#mol-toggle').click();
    await page.locator('#mol-example').selectOption({ label: 'MZ1 crystal pose (PDB 5T35, 3D)' });
    await expect(page.locator('#mol-panel')).toHaveAttribute('data-state', 'ready');
    await expect(page.locator('#mol-3d')).toBeDisabled();
    await expect(page.locator('#mol-link')).toContainText('3D view is not available');
    await expect(page.locator('#mol-legend li')).toHaveCount(3); // chemistry still works
  });
});

test.describe('PDB structures by ID (RCSB served from local fixtures)', () => {
  const fixtures = path.resolve(__dirname, '../fixtures');
  const known: Record<string, string> = { '5t35': '5t35.bcif', '1cbs': '1cbs.bcif', '1ubq': '1ubq.bcif' };

  /** Serve models.rcsb.org from tests/fixtures; unknown entries are 404, like RCSB; `offline` simulates no network. */
  const rcsb = async (page: Page, offline = false) => {
    await page.route('**/models.rcsb.org/**', async (route) => {
      if (offline) return route.abort('failed');
      const m = /\/([0-9a-z]{4})\.bcif$/i.exec(route.request().url());
      const file = m && known[m[1]!.toLowerCase()];
      if (!file) return route.fulfill({ status: 404, headers: { 'access-control-allow-origin': '*' }, body: 'not found' });
      return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/octet-stream' }, body: fs.readFileSync(path.join(fixtures, file)) });
    });
  };
  const open = async (page: Page, id = '5T35') => {
    await rcsb(page);
    await page.goto(`/?gov=0&pdb=${id}`);
    await expect(page.locator('#mol-panel')).toBeVisible();
    await expect(page.locator('#mol-pdb-status')).toContainText(`${id} loaded`, { timeout: 90_000 });
    await ensurePanel(page);
  };
  const components = (page: Page) =>
    page.evaluate(`(() => { const v = window.__vizu.plugin.managers.structure.hierarchy.current.structures[0];
      return v.components.map(c => ({ label: c.cell.obj.label, reps: c.representations.length })); })()`) as Promise<{ label: string; reps: number }[]>;

  test('?pdb=5T35 opens the entry: title, chains, ligand list, and the ligand drawn under Molecule', async ({ page }) => {
    const errors = trackErrors(page);
    await open(page);
    await expect(page.locator('#mol-structure-title')).toContainText('The PROTAC MZ1 in complex with the second bromodomain of Brd4');
    await expect(page.locator('#mol-structure-counts')).toContainText('4 protein/nucleic-acid chains (4 distinct molecules), 1 ligand');
    await expect(page.locator('#mol-assembly-note')).toContainText('biological assembly'); // the file has a second copy that is not drawn
    await expect(page.locator('#mol-ligands button.lig')).toHaveCount(1);
    await expect(page.locator('#mol-ligands button.lig')).toHaveAttribute('aria-pressed', 'true'); // the big ligand is auto-selected
    await expect(page.locator('#mol-source')).toContainText('Ligand 759');
    await expect(page.locator('#mol-svg svg')).toBeVisible();
    const legend = await page.locator('#mol-legend li').evaluateAll((els) => els.map((e) => `${(e as HTMLElement).dataset.role}:${(e as HTMLElement).dataset.atoms}`));
    expect(legend).toEqual(['e3-ligand:30', 'linker:16', 'warhead:23']); // same split as the SMILES of MZ1
    expect(await isRendered(page), '3D canvas should show the complex').toBe(true);
    expect(errors.filter((e) => !/Failed to load resource/.test(e)), errors.join('\n')).toEqual([]);
  });

  test('names the ternary complex by what the degrader touches, matching the PDB entity annotation', async ({ page }) => {
    await open(page);
    await expect(page.locator('#mol-ternary-head')).toContainText('Ternary complex');
    await expect(page.locator('#mol-ternary li[data-role="poi"]')).toContainText('Bromodomain-containing protein 4');
    await expect(page.locator('#mol-ternary li[data-role="e3"]')).toContainText('Von Hippel-Lindau disease tumor suppressor');
    await expect(page.locator('#mol-ternary li[data-role="e3-partner"]')).toContainText('Transcription elongation factor B polypeptide 1');
    await expect(page.locator('#mol-ternary li[data-role="e3-partner"]')).toContainText('Transcription elongation factor B polypeptide 2');
    await expect(page.locator('#mol-ternary li[data-role="degrader"]')).toContainText('ligand 759');
    await expect(page.locator('#mol-interface-line')).toContainText(/\d+ residues on the target and \d+ on the ligase/);
  });

  test('paints the complex by role in 3D: proteins by role, the degrader by part (read back from Mol*)', async ({ page }) => {
    await open(page);
    await expect.poll(async () => (await components(page)).map((c) => c.label).sort()).toEqual(
      ['Contact residues', 'E3 ligand', 'Linker', 'Warhead (target ligand)', 'e3', 'e3-partner', 'poi'].sort()); // the contact residues are shown by default
    const comps = await components(page);
    expect(comps.every((c) => c.reps === 1), JSON.stringify(comps)).toBe(true);
    expect(comps.some((c) => c.label === 'other')).toBe(false); // nothing is left unexplained in assembly 1
  });

  test('the ligand molfile built from the structure is the same compound as ChEMBL MZ1 (bond orders, charges, stereo)', async ({ page }) => {
    await open(page);
    const key = await page.evaluate(async () => {
      const w = window as unknown as { __vizuComplex: () => { ligandData(a: string): { molblock: string; symbols: string[] } }; __vizuChem: () => { perceive(i: unknown): Promise<{ inchiKey?: string; atoms: unknown[]; valid: boolean }>; dispose(): void } };
      const chem = w.__vizuChem();
      const r = await chem.perceive({ format: 'molblock', data: w.__vizuComplex().ligandData('I').molblock, source: 'sdf' });
      chem.dispose();
      return { key: r.inchiKey, atoms: r.atoms.length, valid: r.valid };
    });
    expect(key.valid).toBe(true);
    expect(key.atoms).toBe(69);
    expect(key.key).toBe('PTAMRJLIOCHJMQ-PYNGZGNASA-N'); // ChEMBL CHEMBL4226570, full key incl. stereo
  });

  test('2D <-> 3D link works for a ligand inside the complex: selections and hover', async ({ page }) => {
    await open(page);
    await expect(page.locator('#mol-panel')).toHaveAttribute('data-linked', 'true');
    await page.locator('#mol-selection').fill('protac:linker');
    await expect(page.locator('#mol-panel')).toHaveAttribute('data-selected', '16');
    const sel = () => page.evaluate(`window.__vizuMol().state().molstarSelectedCount`) as Promise<number>;
    await expect.poll(sel).toBe(16); // exactly the 16 linker atoms, not the whole residue/complex
    await page.locator('#mol-selection').fill('');
    await expect.poll(sel).toBe(0);
    await page.locator('#mol-svg ellipse.atom-5').dispatchEvent('pointerover');
    await expect.poll(() => page.evaluate(`window.__vizuMol().state().highlighted`)).toEqual([5]);
    await page.evaluate(`window.__vizuMol().emitHover(7)`);
    await expect(page.locator('#mol-svg .hover-ring')).toHaveCount(1);
    await page.evaluate(`window.__vizuMol().emitHover(null)`);
    await expect(page.locator('#mol-svg .hover-ring')).toHaveCount(0);
  });

  test('"Show interface residues" adds, and removes, the interface sticks in 3D', async ({ page }) => {
    await open(page);
    await page.locator('#mol-iface').check();
    await expect.poll(async () => (await components(page)).map((c) => c.label)).toEqual(expect.arrayContaining(['poi interface', 'e3 interface']));
    await page.locator('#mol-iface').uncheck();
    await expect.poll(async () => (await components(page)).map((c) => c.label)).not.toEqual(expect.arrayContaining(['poi interface']));
  });

  test('a ligand that is not a degrader (1CBS: retinoic acid) is shown without part colours or invented roles', async ({ page }) => {
    await open(page, '1CBS');
    await expect(page.locator('#mol-ligands button.lig')).toHaveCount(1);
    await expect(page.locator('#mol-ligands button.lig')).toContainText('REA');
    await expect(page.locator('#mol-svg svg')).toBeVisible();
    await expect(page.locator('#mol-legend li')).toHaveCount(0);
    await expect(page.locator('#mol-ternary li[data-role="poi"]')).toHaveCount(0);
    // an ordinary ligand from a PDB entry is not judged as a would-be degrader: no "no E3-ligase ligand" verdict
    await expect(page.locator('#mol-summary')).not.toContainText(/E3-ligase/);
    await expect(page.locator('#mol-panel')).toHaveAttribute('data-linked', 'true'); // hover/selection still link
  });

  test('an entry without ligands says so, and nothing from the previous entry lingers under Molecule', async ({ page }) => {
    await open(page); // 5T35 first: its ligand is drawn
    await expect(page.locator('#mol-svg svg')).toBeVisible();
    await page.locator('#mol-pdb').fill('1UBQ');
    await page.locator('#mol-pdb-load').click();
    await expect(page.locator('#mol-pdb-status')).toContainText('1UBQ loaded', { timeout: 90_000 });
    await ensurePanel(page);
    await expect(page.locator('#mol-ligands-none')).toContainText('No drug-sized ligand');
    await expect(page.locator('#mol-svg svg')).toHaveCount(0);
    await expect(page.locator('#mol-legend li')).toHaveCount(0);
    await expect(page.locator('#mol-ternary li')).toHaveCount(0);
    await expect(page.locator('#mol-panel')).toHaveAttribute('data-linked', 'false');
    expect(await isRendered(page)).toBe(true); // the protein itself is drawn
  });

  test('on a phone-sized screen the structure is revealed after loading, and the ligands are one tap away', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await rcsb(page);
    await page.goto('/?gov=0&pdb=5T35');
    await expect(page.locator('#mol-toggle')).toContainText('5T35', { timeout: 90_000 });
    await expect(page.locator('#mol-panel')).toBeHidden(); // not covering the structure
    expect(await isRendered(page)).toBe(true);
    await page.locator('#mol-toggle').click();
    await expect(page.locator('#mol-ligands button.lig')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true); // no sideways scroll
  });

  test('IDs are normalised and bad input gets a clear, actionable message', async ({ page }) => {
    await rcsb(page);
    await page.goto('/?gov=0');
    await page.locator('#mol-toggle').click();
    await expect(page.locator('#mol-pdb')).toBeFocused(); // first field is the one to use
    await page.locator('#mol-pdb').fill('12');
    await page.locator('#mol-pdb').press('Enter');
    await expect(page.locator('#mol-pdb-status')).toContainText('4 characters');
    await expect(page.locator('#mol-pdb-status')).toHaveAttribute('data-kind', 'error');
    await page.locator('#mol-pdb').fill('9zzz');
    await expect(page.locator('#mol-pdb')).toHaveValue('9ZZZ'); // upper-cased as you type
    await page.locator('#mol-pdb-load').click();
    await expect(page.locator('#mol-pdb-status')).toContainText('RCSB has no entry called 9ZZZ');
    await expect(page.locator('#mol-structure')).toBeHidden();
  });

  test('says "check your connection" when RCSB cannot be reached, and recovers on retry', async ({ page }) => {
    await page.route('**/models.rcsb.org/**', (r) => r.abort('failed'));
    await page.goto('/?gov=0');
    await page.locator('#mol-toggle').click();
    await page.locator('#mol-pdb').fill('5T35');
    await page.locator('#mol-pdb-load').click();
    await expect(page.locator('#mol-pdb-status')).toContainText('Could not reach RCSB');
    await expect(page.locator('#mol-pdb-load')).toBeEnabled();
    await page.unroute('**/models.rcsb.org/**');
    await rcsb(page);
    await page.locator('#mol-pdb-load').click();
    await expect(page.locator('#mol-pdb-status')).toContainText('5T35 loaded', { timeout: 90_000 });
    await ensurePanel(page);
  });

  test('zoom buttons work, and the one-click example loads 5T35', async ({ page }) => {
    await rcsb(page);
    await page.goto('/?gov=0');
    await page.locator('#mol-toggle').click();
    await page.locator('#mol-pdb-example').click();
    await expect(page.locator('#mol-pdb-status')).toContainText('5T35 loaded', { timeout: 90_000 });
    await ensurePanel(page);
    await expect(page.locator('#mol-zoom-ligand')).toBeEnabled();
    await page.locator('#mol-zoom-complex').click();
    await page.locator('#mol-zoom-ligand').click();
    expect(await isRendered(page)).toBe(true);
  });

  test('pasting a lone molecule afterwards replaces the complex view cleanly', async ({ page }) => {
    await open(page);
    await page.locator('#mol-manual summary').click();
    await page.locator('#mol-example').selectOption({ label: 'MZ1 crystal pose (PDB 5T35, 3D)' });
    await expect(page.locator('#mol-3d')).toBeEnabled();
    await page.locator('#mol-3d').click();
    await expect(page.locator('#mol-link')).toContainText('Linked: 69 atoms verified');
    await expect(page.locator('#mol-structure')).toBeHidden();
    expect(await isRendered(page)).toBe(true);
  });

  test('without WebGL2, a PDB ID gives an honest message instead of failing silently', async ({ page }) => {
    await page.addInitScript(() => {
      const orig = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (type: string, ...rest: unknown[]) {
        if (type === 'webgl2' || type === 'webgl' || type === 'experimental-webgl') return null;
        return (orig as (...a: unknown[]) => unknown).call(this, type, ...rest);
      } as typeof orig;
    });
    await page.goto('/');
    await page.locator('#mol-toggle').click();
    await page.locator('#mol-pdb').fill('5T35');
    await page.locator('#mol-pdb-load').click();
    await expect(page.locator('#mol-pdb-status')).toContainText('3D view is not available');
  });
});

test.describe('antibodies and structure selection (numbering service mocked from recorded real responses)', () => {
  const fixtures = path.resolve(__dirname, '../fixtures');
  const recorded = (scheme: string) => JSON.parse(fs.readFileSync(path.resolve(__dirname, `../../packages/antibody/src/__fixtures__/1n8z-${scheme}.json`), 'utf8'));
  const known: Record<string, string> = { '5t35': '5t35.bcif', '1n8z': '1n8z.bcif', '1cbs': '1cbs.bcif', '1d3z': '1d3z.bcif', '1ao7': '1ao7.bcif', '1mel': '1mel.bcif', '2fap': '2fap.bcif', '5hxb': '5hxb.bcif' };
  const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'GET,POST,OPTIONS' };
  const requests: { scheme: string; ids: string[] }[] = [];

  const rcsb = async (page: Page) => {
    await page.route('**/models.rcsb.org/**', async (route) => {
      const m = /\/([0-9a-z]{4})\.bcif$/i.exec(route.request().url());
      const file = m && known[m[1]!.toLowerCase()];
      if (!file) return route.fulfill({ status: 404, headers: CORS, body: 'not found' });
      return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/octet-stream' }, body: fs.readFileSync(path.join(fixtures, file)) });
    });
  };
  /** the recorded response of the real service, filtered to the chains actually asked for */
  const numbering = async (page: Page, mode: 'ok' | 'down' = 'ok') => {
    requests.length = 0;
    await page.route('**/127.0.0.1:8765/**', async (route) => {
      if (mode === 'down') return route.abort('connectionrefused');
      const req = route.request();
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
      if (req.url().endsWith('/v1/health')) return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify({ ok: true, features: { numbering: true, embed3d: false, render: false } }) });
      if (req.url().endsWith('/v1/posebusters')) return route.fulfill({ status: 503, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify({ detail: 'PoseBusters is not installed in this service' }) });
      const body = JSON.parse(req.postData() ?? '{}') as { scheme: string; sequences: { id: string }[] };
      requests.push({ scheme: body.scheme, ids: body.sequences.map((s) => s.id) });
      const r = recorded(body.scheme);
      r.results = r.results.filter((x: { id: string }) => body.sequences.some((s) => s.id === x.id));
      return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(r) });
    });
  };
  /** numbering recorded from the real engine for the TCR (1AO7) and nanobody (1MEL) sequences, looked up by sequence */
  const numberingBySequence = async (page: Page) => {
    const rec = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../packages/antibody/src/__fixtures__/tcr-vhh-by-sequence.json'), 'utf8'));
    requests.length = 0;
    await page.route('**/127.0.0.1:8765/**', async (route) => {
      const req = route.request();
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
      if (req.url().endsWith('/v1/health')) return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify({ ok: true, features: { numbering: true, embed3d: false, render: false } }) });
      const body = JSON.parse(req.postData() ?? '{}') as { scheme: string; sequences: { id: string; sequence: string }[] };
      requests.push({ scheme: body.scheme, ids: body.sequences.map((q) => q.id) });
      const table = rec.by_scheme[body.scheme] ?? {};
      const results = body.sequences.map((q) => ({ id: q.id, length: q.sequence.length, domains: table[q.sequence] ?? [] }));
      return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify({ engine: rec.engine, scheme: body.scheme, results }) });
    });
  };
  const open = async (page: Page, id: string, query = '') => {
    await rcsb(page);
    await page.goto(`/?gov=0${query}#pdb=${id}`);
    await expect(page.locator('#mol-pdb-status')).toContainText(`${id} loaded`, { timeout: 90_000 });
    await ensurePanel(page);
  };
  const cdr = (page: Page, chain: string, name: string) => page.locator(`#mol-ab-chains li[data-chain="${chain}"] .cdr[data-cdr="${name}"] code`);
  const components = (page: Page) =>
    page.evaluate(`(() => window.__vizu.plugin.managers.structure.hierarchy.current.structures[0].components.map(c => c.cell.obj.label))()`) as Promise<string[]>;
  const molstarSelected = (page: Page) => page.evaluate(`window.__vizu.plugin.managers.structure.selection.stats.elementCount`) as Promise<number>;
  /** spell the selected residues from the residue names in the loaded structure (independent of the numbering code) */
  const spelledSelection = (page: Page) => page.evaluate(`(() => {
    const ONE = {ALA:'A',ARG:'R',ASN:'N',ASP:'D',CYS:'C',GLN:'Q',GLU:'E',GLY:'G',HIS:'H',ILE:'I',LEU:'L',LYS:'K',MET:'M',PHE:'F',PRO:'P',SER:'S',THR:'T',TRP:'W',TYR:'Y',VAL:'V'};
    const t = window.__vizuComplex().atomTable().table; const res = new Map();
    for (const i of window.__vizuSel()) res.set(t.labelSeq[i], ONE[t.resName[i]] ?? 'X');
    return [...res].sort((a, b) => a[0] - b[0]).map(r => r[1]).join('');
  })()`) as Promise<string>;

  test('recognises the Fab chains and shows the published IMGT CDRs, plus the paratope and epitope sizes', async ({ page }) => {
    await numbering(page);
    await open(page, '1N8Z');
    await expect(page.locator('#mol-antibody')).toHaveAttribute('data-state', 'ready');
    await expect(page.locator('#mol-ab-chains li')).toHaveCount(2);
    await expect(page.locator('#mol-ab-chains li[data-chain="B"]')).toContainText('Heavy chain B · VH');
    await expect(page.locator('#mol-ab-chains li[data-chain="A"]')).toContainText('Light chain A · VL (kappa)');
    expect([await cdr(page, 'B', 'CDR1').textContent(), await cdr(page, 'B', 'CDR2').textContent(), await cdr(page, 'B', 'CDR3').textContent()]).toEqual(['GFNIKDTY', 'IYPTNGYT', 'SRWGGDGFYAMDY']);
    expect([await cdr(page, 'A', 'CDR1').textContent(), await cdr(page, 'A', 'CDR2').textContent(), await cdr(page, 'A', 'CDR3').textContent()]).toEqual(['QDVNTA', 'SAS', 'QQHYTTPPT']);
    await expect(page.locator('#mol-ab-contacts-line')).toContainText(/Paratope: \d+ antibody residues touch the antigen; epitope: \d+ antigen residues/);
    expect(requests[0]).toEqual({ scheme: 'imgt', ids: ['A', 'B'] }); // only the V-domain-like chains were sent, never HER2
  });

  test('switching the numbering scheme re-numbers and shows the Kabat CDRs', async ({ page }) => {
    await numbering(page);
    await open(page, '1N8Z');
    await expect(page.locator('#mol-ab-scheme')).toBeVisible();
    await page.locator('#mol-ab-scheme').selectOption('kabat');
    await expect(cdr(page, 'B', 'CDR1')).toHaveText('DTYIH');
    await expect(cdr(page, 'B', 'CDR2')).toHaveText('RIYPTNGYTRYADSVKG');
    await expect(cdr(page, 'A', 'CDR1')).toHaveText('RASQDVNTAVA');
    expect(requests.map((r) => r.scheme)).toEqual(['imgt', 'kabat']);
  });

  test('colours chains by antibody role and adds / removes the CDR and contact overlays in 3D', async ({ page }) => {
    await numbering(page);
    await open(page, '1N8Z');
    await expect.poll(() => components(page)).toEqual(expect.arrayContaining(['ab-heavy', 'ab-light', 'antigen']));
    expect(await components(page)).not.toContain('CDR-H3');
    await page.locator('#mol-ab-cdrs').check();
    await expect.poll(() => components(page)).toEqual(expect.arrayContaining(['CDR-H1', 'CDR-H2', 'CDR-H3', 'CDR-L1', 'CDR-L2', 'CDR-L3']));
    await page.locator('#mol-ab-contacts').check();
    await expect.poll(() => components(page)).toEqual(expect.arrayContaining(['paratope', 'epitope']));
    await page.locator('#mol-ab-cdrs').uncheck();
    await page.locator('#mol-ab-contacts').uncheck();
    await expect.poll(() => components(page)).not.toEqual(expect.arrayContaining(['CDR-H3']));
    expect(await isRendered(page)).toBe(true);
  });

  test('select in 3D: ab(H):cdr3 selects exactly the published residues, in Mol* too', async ({ page }) => {
    await numbering(page);
    await open(page, '1N8Z');
    await page.locator('#mol-csel').fill('ab(H):cdr3');
    await expect(page.locator('#mol-csel-result p[data-ok="true"]')).toContainText('atoms:');
    expect(await spelledSelection(page)).toBe('SRWGGDGFYAMDY');
    const n = Number(await page.locator('#mol-csel-result').getAttribute('data-count'));
    expect(n).toBeGreaterThan(80);
    await expect.poll(() => molstarSelected(page)).toBe(n); // Mol* itself reports exactly those atoms
    await page.locator('#mol-csel').fill('ab(H):cdr1[Kabat]'); // a qualifier that needs another numbering scheme
    await expect.poll(() => spelledSelection(page)).toBe('DTYIH');
    await page.locator('#mol-csel').fill('');
    await expect.poll(() => molstarSelected(page)).toBe(0);
  });

  test('PyMOL, ChimeraX and VMD blocks select the same atoms; counts match the structure', async ({ page }) => {
    await numbering(page);
    await open(page, '1N8Z');
    const count = async (expr: string) => { await page.locator('#mol-csel').fill(expr); await expect(page.locator('#mol-csel-result')).toHaveAttribute('data-count', /\d+/); await page.waitForTimeout(450); return Number(await page.locator('#mol-csel-result').getAttribute('data-count')); };
    const truth = await page.evaluate(`(() => { const t = window.__vizuComplex().atomTable().table; return t.chain.filter((c, i) => c === 'B' && t.kind[i] === 'polymer').length; })()`) as number;
    const a = await count('pymol{chain B and polymer}');
    const b = await count('chimerax{/B & protein}');
    const c = await count('vmd{chain B and protein}');
    expect([a, b, c]).toEqual([truth, truth, truth]);
    expect(truth).toBeGreaterThan(1000);
    // a distance selection equals brute-force geometry computed over the loaded atoms
    const brute = await page.evaluate(`(() => {
      const t = window.__vizuComplex().atomTable().table;
      const B = [], P = [];
      for (let i = 0; i < t.n; i++) { if (t.kind[i] !== 'polymer') continue; (t.chain[i] === 'B' ? B : P).push(i); }
      let n = 0;
      for (const j of P) for (const i of B) {
        const dx = t.x[i] - t.x[j], dy = t.y[i] - t.y[j], dz = t.z[i] - t.z[j];
        if (dx * dx + dy * dy + dz * dz <= 4.5 * 4.5) { n++; break; }
      }
      return n;
    })()`) as number;
    expect(await count('pymol{polymer and not chain B and (polymer within 4.5 of chain B)}')).toBe(brute);
    expect(brute).toBeGreaterThan(50);
  });

  test('bad selections explain themselves with a position, and never break the view', async ({ page }) => {
    await numbering(page);
    await open(page, '1N8Z');
    await page.locator('#mol-csel').fill('ab(H):cdr3 and (');
    await expect(page.locator('#mol-csel-result .issue')).toContainText(/Unexpected end of selection \(at character 16\)/);
    await page.locator('#mol-csel').fill('pymol{bfactor > 20}');
    await expect(page.locator('#mol-csel-result .issue')).toContainText('PyMOL keyword "bfactor" is not supported');
    await page.locator('#mol-csel').fill('ab(Q):cdr3');
    await expect(page.locator('#mol-csel-result .issue')).toContainText('no antibody chain matches "Q"');
    await page.locator('#mol-csel').fill('pymol{chain Z}');
    await expect(page.locator('#mol-csel-result .issue')).toContainText('matched no atoms');
    expect(await isRendered(page)).toBe(true);
  });

  test('style a selection: add sticks, see it in the list and in 3D, then remove it', async ({ page }) => {
    await numbering(page);
    await open(page, '1N8Z');
    await expect(page.locator('#mol-style-add')).toBeDisabled(); // nothing selected yet
    await page.locator('#mol-csel').fill('ab(H):cdr3');
    await expect(page.locator('#mol-style-add')).toBeEnabled();
    await page.locator('#mol-style-type').selectOption('ball-and-stick');
    await page.locator('#mol-style-color').selectOption({ label: 'Vermillion' });
    await page.locator('#mol-style-add').click();
    await expect(page.locator('#mol-styled li')).toHaveCount(1);
    await expect(page.locator('#mol-styled li')).toContainText('ab(H):cdr3 · sticks');
    await expect.poll(async () => (await components(page)).some((l) => l.includes('ab(H):cdr3 · sticks'))).toBe(true);
    await page.locator('#mol-styled li button.rm').click();
    await expect(page.locator('#mol-styled li')).toHaveCount(0);
    await expect.poll(async () => (await components(page)).some((l) => l.includes('ab(H):cdr3 · sticks'))).toBe(false);
  });

  test('quick selections follow the context: antibody chips on an antibody, interface chip on a ternary complex', async ({ page }) => {
    await numbering(page);
    await open(page, '1N8Z');
    await expect(page.locator('#mol-quick button', { hasText: 'Paratope' })).toBeVisible();
    await page.locator('#mol-quick button', { hasText: 'Epitope' }).click();
    await expect(page.locator('#mol-csel')).toHaveValue('ab:epitope');
    await expect(page.locator('#mol-csel-result p[data-ok="true"]')).toBeVisible();
    // a degrader complex: ternary chips, no antibody chips
    const p2 = await page.context().newPage();
    await numbering(p2);
    await open(p2, '5T35');
    await expect(p2.locator('#mol-quick button', { hasText: 'Target–ligase interface' })).toBeVisible();
    await expect(p2.locator('#mol-quick button', { hasText: 'Paratope' })).toHaveCount(0);
    await p2.locator('#mol-quick button', { hasText: 'Target–ligase interface' }).click();
    await expect(p2.locator('#mol-csel-result p[data-ok="true"]')).toContainText('atoms:');
    await expect(p2.locator('#mol-antibody')).toBeHidden(); // 5T35 has no antibody
    await p2.close();
  });

  test('without the numbering service the antibody part says why, and everything else still works', async ({ page }) => {
    await numbering(page, 'down');
    await open(page, '1N8Z');
    await expect(page.locator('#mol-antibody')).toHaveAttribute('data-state', 'unavailable');
    await expect(page.locator('#mol-ab-unavailable')).toContainText('could not be reached');
    await expect(page.locator('#mol-antibody')).toContainText('services/numbering');
    await page.locator('#mol-csel').fill('ab:cdr3');
    await expect(page.locator('#mol-csel-result .issue')).toContainText('no antibody chains were recognised');
    await page.locator('#mol-csel').fill('pymol{chain B and name CA}'); // other selections are unaffected
    await expect(page.locator('#mol-csel-result p[data-ok="true"]')).toBeVisible();
    expect(await isRendered(page)).toBe(true);
  });

  test('?numbering=off switches antibody numbering off and says so', async ({ page }) => {
    await open(page, '1N8Z', '&numbering=off');
    await expect(page.locator('#mol-ab-unavailable')).toContainText('switched off');
  });

  test('the entry summary says what is in the entry (antibody, ternary complex)', async ({ page }) => {
    await numbering(page);
    await open(page, '1N8Z');
    await expect(page.locator('#mol-modality')).toContainText('antibody');
    await page.goto('about:blank');
    await open(page, '5T35');
    await expect(page.locator('#mol-modality')).toContainText('ternary complex');
    // the plain counts are on the line above, so this one adds only what they do not say
    await expect(page.locator('#mol-modality')).not.toContainText('protein chain');
    await expect(page.locator('#mol-structure-counts')).toContainText('protein/nucleic-acid chain');
  });

  test('share link: reopening it restores the structure, the styled selection and the camera', async ({ page }) => {
    await numbering(page);
    await open(page, '1N8Z');
    await page.locator('#mol-csel').fill('ab(H):cdr3');
    await expect(page.locator('#mol-style-add')).toBeEnabled();
    await page.locator('#mol-style-color').selectOption({ label: 'Vermillion' });
    await page.locator('#mol-style-add').click();
    await expect(page.locator('#mol-styled li')).toHaveCount(1);
    await page.evaluate(`window.__vizuComplex().setCamera({ position: [40, 30, 90], target: [5, 6, 7], up: [0, 1, 0] })`);
    // Mol* applies a camera on the next frames: wait until it has reached the requested position before sharing
    await expect.poll(async () => (await page.evaluate(`window.__vizuComplex().getCamera().position`) as number[]).map(Math.round)).toEqual([40, 30, 90]);
    const before = await page.evaluate(`window.__vizuComplex().getCamera()`) as { position: number[]; target: number[] };
    await page.locator('#mol-share').click();
    await expect(page.locator('#mol-share-status')).toContainText(/link/i);
    const link = await page.locator('#mol-share-link').inputValue();
    expect(link).toContain('#scene=');
    expect(link).not.toContain('1N8Z'); // compressed: the fragment is a token, not readable text
    await page.goto('about:blank');
    await rcsb(page);
    await page.goto(link.replace('/#', '/?gov=0#'));
    await expect(page.locator('#mol-pdb-status')).toContainText('1N8Z loaded', { timeout: 90_000 });
    await ensurePanel(page);
    await expect(page.locator('#mol-styled li')).toHaveCount(1, { timeout: 30_000 });
    await expect(page.locator('#mol-styled li')).toContainText('cdr3');
    await expect.poll(async () => (await components(page)).some((l) => l.includes('cdr3'))).toBe(true);
    await expect.poll(async () => (await page.evaluate(`window.__vizuComplex().getCamera().position`) as number[]).map(Math.round), { timeout: 15_000 }).toEqual([40, 30, 90]);
    const after = await page.evaluate(`window.__vizuComplex().getCamera()`) as { position: number[]; target: number[] };
    // Mol* nudges a restored camera a little (viewport size, clipping), so compare within 5% of the viewing distance
    const dist = Math.hypot(...before.position.map((v, i) => v - before.target[i]!));
    after.position.forEach((v, i) => expect(Math.abs(v - before.position[i]!)).toBeLessThan(0.05 * dist));
    after.target.forEach((v, i) => expect(Math.abs(v - before.target[i]!)).toBeLessThan(0.05 * dist));
  });

  test('share link keeps the chosen ligand of a ternary complex', async ({ page }) => {
    await numbering(page);
    await open(page, '5T35');
    const ligs = page.locator('#mol-ligands button.lig');
    await expect(ligs.first()).toHaveAttribute('aria-pressed', 'true', { timeout: 30_000 });
    const asym = await ligs.first().getAttribute('data-asym');
    await page.locator('#mol-share').click();
    await expect(page.locator('#mol-share-status')).toContainText(/link/i);
    const link = await page.locator('#mol-share-link').inputValue();
    await page.goto('about:blank');
    await rcsb(page);
    await page.goto(link.replace('/#', '/?gov=0#'));
    await expect(page.locator('#mol-pdb-status')).toContainText('5T35 loaded', { timeout: 90_000 });
    await ensurePanel(page);
    await expect(page.locator(`#mol-ligands button.lig[data-asym="${asym}"]`)).toHaveAttribute('aria-pressed', 'true', { timeout: 30_000 });
    await expect(page.locator('#mol-ternary')).toContainText(/ternary/i, { timeout: 30_000 });
  });

  test('model browser: an NMR ensemble can be stepped through, and a share link keeps the model', async ({ page }) => {
    await numbering(page);
    await open(page, '1D3Z');
    const n = await page.evaluate(`window.__vizuComplex().modelCount`) as number;
    expect(n).toBeGreaterThan(1);
    await expect(page.locator('#mol-model option')).toHaveCount(n);
    await expect(page.locator('#mol-model-prev')).toBeDisabled();
    const firstX = await page.evaluate(`window.__vizuComplex().atomTable().table.x[10]`) as number;
    await page.evaluate(`window.__vizuComplex().setCamera({ position: [10, 20, 60], target: [0, 0, 0], up: [0, 1, 0] })`);
    await expect.poll(async () => (await page.evaluate(`window.__vizuComplex().getCamera().position`) as number[]).map(Math.round)).toEqual([10, 20, 60]);
    await page.locator('#mol-model-next').click();
    await expect(page.locator('#mol-pdb-status')).toContainText('model 2 of', { timeout: 60_000 });
    await expect(page.locator('#mol-model')).toHaveValue('1');
    expect(await page.evaluate(`window.__vizuComplex().modelIndex`)).toBe(1);
    const secondX = await page.evaluate(`window.__vizuComplex().atomTable().table.x[10]`) as number;
    expect(secondX).not.toBe(firstX); // a different model has different coordinates
    await expect.poll(async () => (await page.evaluate(`window.__vizuComplex().getCamera().position`) as number[]).map(Math.round), { timeout: 15_000 }).toEqual([10, 20, 60]);
    await page.locator('#mol-share').click();
    await expect(page.locator('#mol-share-status')).toContainText(/link/i);
    const link = await page.locator('#mol-share-link').inputValue();
    await page.goto('about:blank');
    await rcsb(page);
    await page.goto(link.replace('/#', '/?gov=0#'));
    await expect(page.locator('#mol-pdb-status')).toContainText('model 2 of', { timeout: 90_000 });
  });

  test('T-cell receptor: chains recognised (IMGT only), CDR3s match the literature, ab(TRB) selects them in 3D', async ({ page }) => {
    await numberingBySequence(page);
    await open(page, '1AO7');
    await expect(page.locator('#mol-ab-chains li')).toHaveCount(2, { timeout: 60_000 });
    await expect(page.locator('#mol-ab-chains')).toContainText('T-cell receptor');
    await expect(page.locator('#mol-ab-chains')).toContainText('TCR Vα');
    await expect(page.locator('#mol-ab-chains')).toContainText('TCR Vβ');
    await expect(cdr(page, 'D', 'CDR3')).toHaveText('AVTTDSWGKLQ'); // the A6 TCR alpha CDR3
    await expect(cdr(page, 'E', 'CDR3')).toHaveText('ASRPGLAGGRPEQY'); // the A6 TCR beta CDR3
    await expect(page.locator('#mol-modality')).toContainText('antibody (2 chains)'); // counted with the V-domain chains
    await page.locator('#mol-csel').fill('ab(TRB):cdr3');
    await expect(page.locator('#mol-csel-result')).toHaveAttribute('data-count', /^[1-9]/);
    expect(await spelledSelection(page)).toBe('ASRPGLAGGRPEQY');
    // other schemes do not exist for TCRs: the chain says so instead of pretending
    await page.locator('#mol-ab-scheme').selectOption('kabat');
    await expect(page.locator('#mol-ab-chains')).toContainText('numbered with IMGT');
  });

  test('nanobody: the VHH is numbered, its long CDR3 is found, Martin gives the Chothia CDRs, AHo says it has none', async ({ page }) => {
    await numberingBySequence(page);
    await open(page, '1MEL');
    await expect(page.locator('#mol-ab-chains li').first()).toBeVisible({ timeout: 60_000 });
    await expect(page.locator('#mol-ab-chains li').first()).toContainText('VH');
    const chain = await page.locator('#mol-ab-chains li').first().getAttribute('data-chain');
    await expect(cdr(page, chain!, 'CDR3')).toHaveText('AADSTIYASYYECGHGLSTGGYGYDS');
    await page.locator('#mol-ab-scheme').selectOption('chothia');
    await expect(page.locator('#mol-ab-scheme')).toHaveValue('chothia');
    await expect(cdr(page, chain!, 'CDR3')).not.toHaveText('AADSTIYASYYECGHGLSTGGYGYDS'); // Chothia's CDR3 is shorter than IMGT's
    const chothia = await cdr(page, chain!, 'CDR3').innerText();
    expect(chothia.length).toBeGreaterThan(10);
    await page.locator('#mol-ab-scheme').selectOption('martin');
    await expect(page.locator('#mol-ab-scheme')).toHaveValue('martin');
    await expect(cdr(page, chain!, 'CDR3')).toHaveText(chothia); // Martin keeps the Chothia CDR definition
    await page.locator('#mol-ab-scheme').selectOption('aho');
    await expect(page.locator('#mol-ab-chains [data-nocdr]').first()).toContainText('defines no CDRs');
    await page.locator('#mol-csel').fill('ab:cdr3');
    await expect(page.locator('#mol-csel-result')).toContainText(/numbering only/i);
  });

  test('contacts with the ligand: classical and non-classical interactions listed by kind, selectable, drawn in 3D, and copies compared', async ({ page }) => {
    await numbering(page);
    await open(page, '1CBS');
    await expect(page.locator('#mol-contacts-summary')).toContainText('residues', { timeout: 60_000 });
    await expect(page.locator('#mol-contacts-summary')).toContainText(/classical \(.*hydrogen bond/);
    const chip = (res: string, kind: string) => page.locator(`#mol-contact-list li[data-res="${res}"] .it[data-type="${kind}"]`);
    const residue = (res: string) => page.locator(`#mol-contact-list li[data-res="${res}"] button.res`);
    // the retinoic acid carboxylate is held by Arg132 (salt bridge and hydrogen bond) and Tyr134 (hydrogen bond, 2.57 A in the file)
    await expect(residue('132')).toContainText('Arg132');
    await expect(chip('132', 'salt-bridge')).toContainText('Salt bridge 2.7 Å');
    await expect(chip('132', 'salt-bridge')).toHaveAttribute('data-class', 'classical');
    await expect(chip('132', 'hydrogen-bond').first()).toContainText('H-bond');
    await expect(chip('132', 'salt-bridge')).toHaveAttribute('title', /Salt bridge: ligand O1 ··· NH2/);
    await expect(residue('134')).toContainText('Tyr134');
    await expect(chip('134', 'hydrogen-bond').first()).toContainText('2.6 Å');
    // residues with a classical contact come first
    expect(await page.locator('#mol-contact-list li').first().getAttribute('data-classical')).toBe('true');
    expect(await page.locator('#mol-contact-list li').last().getAttribute('data-classical')).toBe('false');
    await expect(page.locator('#mol-contact-list .it[data-class="non-classical"][data-type="hydrophobic"]').first()).toBeVisible();
    // clicking a row selects that residue in Mol*
    await residue('132').click();
    await expect.poll(() => molstarSelected(page)).toBeGreaterThan(5);
    // the contact residues are drawn as sticks by default; the overlay component goes and comes back with the box
    await expect.poll(async () => (await components(page)).some((l) => l.includes('Contact residues'))).toBe(true);
    await page.locator('#mol-contacts-show').uncheck();
    await expect.poll(async () => (await components(page)).some((l) => l.includes('Contact residues'))).toBe(false);
    await page.locator('#mol-contacts-show').check();
    await expect.poll(async () => (await components(page)).some((l) => l.includes('Contact residues'))).toBe(true);
    // 5T35: the viewer shows one biological assembly, so MZ1's crystal copy is not listed and nothing is compared
    await page.goto('about:blank');
    await open(page, '5T35');
    await expect(page.locator('#mol-contacts-summary')).toContainText('residues', { timeout: 60_000 });
    await expect(page.locator('#mol-contact-list .it[data-type="hydrogen-bond"]').first()).toBeVisible();
    await expect(page.locator('#mol-contacts-copies')).toBeEmpty();
  });

  test('interactions are labelled and joined by dashed lines in 3D, and the lines can be switched off and on', async ({ page }) => {
    await numbering(page);
    await open(page, '1CBS');
    await expect(page.locator('#mol-contacts-summary')).toContainText('residues', { timeout: 60_000 });
    const rows = await page.locator('#mol-contact-list .it').count();
    const residues = await page.locator('#mol-contact-list li').count();
    expect(rows).toBeGreaterThan(8);
    // lines are Mol* shapes; residue names are screen-sized labels drawn over the canvas
    const counts = () => page.evaluate(`(() => ({ lines: window.__vizu.plugin.managers.structure.measurement.state.distances.length, labels: document.querySelectorAll('.vz-label.vz-residue').length }))()`) as Promise<{ lines: number; labels: number }>;
    await expect.poll(counts, { timeout: 30_000 }).toEqual({ lines: rows, labels: residues }); // one line per interaction, one label per residue
    await page.locator('#mol-contacts-lines').uncheck();
    await expect.poll(counts, { timeout: 30_000 }).toEqual({ lines: 0, labels: 0 });
    await page.locator('#mol-contacts-lines').check();
    await expect.poll(counts, { timeout: 30_000 }).toEqual({ lines: rows, labels: residues });
    // a repaint (the sticks box) does not lose them
    await page.locator('#mol-contacts-show').uncheck();
    await expect.poll(async () => (await components(page)).some((l) => l.includes('Contact residues'))).toBe(false);
    await expect.poll(counts, { timeout: 30_000 }).toEqual({ lines: rows, labels: residues });
  });

  test('the 2D interaction map shows every residue and interaction and saves a 300 dpi PNG', async ({ page }) => {
    await numbering(page);
    await open(page, '1CBS');
    const fig = page.locator('#mol-imap-fig svg');
    await expect(fig).toBeVisible({ timeout: 60_000 });
    const rows = await page.locator('#mol-contact-list .it').count();
    const residues = await page.locator('#mol-contact-list li').count();
    await expect(fig.locator('circle[data-residue]')).toHaveCount(residues);
    await expect(fig.locator('line[data-kind]')).toHaveCount(rows);
    await expect(page.locator('#mol-imap-fig')).toContainText('Arg132');
    await expect(page.locator('#mol-imap-fig')).toContainText('Hydrogen bond');
    await expect(page.locator('#mol-imap-png')).toBeEnabled();
    const dpi = (b: Buffer) => { // read the IHDR size and the pHYs resolution straight from the saved bytes
      let phys = 0; let w = 0; let h = 0;
      for (let o = 8; o < b.length;) {
        const len = b.readUInt32BE(o); const t = b.toString('latin1', o + 4, o + 8);
        if (t === 'IHDR') { w = b.readUInt32BE(o + 8); h = b.readUInt32BE(o + 12); }
        if (t === 'pHYs') phys = b.readUInt32BE(o + 8);
        o += 12 + len;
      }
      return { w, h, phys, dpi: Math.round(phys * 0.0254) };
    };
    const save = async (width: string) => {
      await page.locator('#mol-imap-width').selectOption(width);
      const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), page.locator('#mol-imap-png').click()]);
      expect(dl.suggestedFilename()).toBe('1CBS-REA-interaction-map-300dpi.png');
      return dpi(fs.readFileSync((await dl.path())!));
    };
    const wide = await save('7');
    expect(wide.w).toBe(2100); // 7 in at 300 dpi
    expect(wide.phys).toBe(11811);
    expect(wide.dpi).toBe(300);
    expect(wide.h).toBeGreaterThan(1000);
    await expect(page.locator('#mol-imap-status')).toContainText('300 dpi');
    const narrow = await save('3.5');
    expect(narrow.w).toBe(1050);
    expect(narrow.dpi).toBe(300);
    expect(Math.abs(narrow.h / narrow.w - wide.h / wide.w)).toBeLessThan(0.01); // same drawing, same shape
    // the SVG can be saved too
    const [svgDl] = await Promise.all([page.waitForEvent('download'), page.locator('#mol-imap-svg').click()]);
    expect(svgDl.suggestedFilename()).toBe('1CBS-REA-interaction-map.svg');
    expect(fs.readFileSync((await svgDl.path())!, 'utf8')).toContain('<svg');
  });

  test('pose check: the pocket and ligand are sent to the service, and its answer is shown; a failure is said in words', async ({ page }) => {
    await numbering(page);
    let body: { protein_pdb: string; ligand_molblock: string } | null = null;
    const passed = { version: '0.6.5', passed: 12, total: 12, all_passed: true, metrics: { smallest_distance_protein: 2.57, clashes_protein: 0, volume_overlap_protein: 0.006, energy_ratio: 1.5 }, checks: [{ id: 'bond_lengths', label: 'Bond lengths in a normal range', ok: true }, { id: 'minimum_distance_to_protein', label: 'No clash with the protein', ok: true }] };
    await page.route('**/127.0.0.1:8765/v1/posebusters', async (route) => {
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
      body = route.request().postDataJSON();
      return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(passed) });
    });
    await open(page, '1CBS');
    await expect(page.locator('#mol-posebusters')).toContainText('all 12 checks passed', { timeout: 60_000 });
    await expect(page.locator('#mol-posebusters')).toContainText('2.57');
    expect(body!.ligand_molblock).toContain('V2000');
    const atoms = body!.protein_pdb.split('\n').filter((l) => l.startsWith('ATOM'));
    expect(atoms.length).toBeGreaterThan(500);
    expect(body!.protein_pdb).not.toContain('REA'); // the pocket, not the ligand
    await expect(page.locator('#mol-posebusters-list li')).toHaveCount(2);
    // a failing pose is reported with the check that failed
    await page.unroute('**/127.0.0.1:8765/v1/posebusters');
    await page.route('**/127.0.0.1:8765/v1/posebusters', (route) => {
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
      return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify({ ...passed, passed: 11, all_passed: false, checks: [{ id: 'minimum_distance_to_protein', label: 'No clash with the protein', ok: false }] }) });
    });
    await page.locator('#mol-pdb-load').click();
    await expect(page.locator('#mol-posebusters')).toContainText('11 of 12 checks passed', { timeout: 60_000 });
    await expect(page.locator('#mol-posebusters')).toContainText('No clash with the protein');
    await expect(page.locator('#mol-posebusters')).toHaveAttribute('data-state', 'warn');
  });

  test('pose check: without PoseBusters or without the service the contacts, lines and map still work and the line says why', async ({ page }) => {
    await numbering(page); // the shared mock answers the pose check with 503: PoseBusters not installed
    await open(page, '1CBS');
    await expect(page.locator('#mol-posebusters')).toContainText('no PoseBusters', { timeout: 60_000 });
    await expect(page.locator('#mol-contact-list li').first()).toBeVisible();
    await expect(page.locator('#mol-imap-fig svg')).toBeVisible({ timeout: 60_000 });
    await page.goto('about:blank');
    await numbering(page, 'down');
    await open(page, '1CBS');
    await expect(page.locator('#mol-posebusters')).toContainText('not running', { timeout: 60_000 });
    await expect(page.locator('#mol-contact-list li').first()).toBeVisible();
  });

  test('molecular glue (rapamycin, 2FAP): both proteins named, interface counted and drawn, no degrader roles invented', async ({ page }) => {
    await numbering(page);
    await open(page, '2FAP');
    await expect(page.locator('#mol-glue-head')).toContainText('Molecular glue', { timeout: 60_000 });
    await expect(page.locator('#mol-ternary li[data-role="glue-binder"]')).toBeVisible();
    await expect(page.locator('#mol-ternary li[data-role="glue-partner"]')).toBeVisible();
    await expect(page.locator('#mol-ternary')).toContainText(/FK506-BINDING PROTEIN/i);
    await expect(page.locator('#mol-ternary')).toContainText(/FRAP/);
    await expect(page.locator('#mol-glue-interface')).toContainText('Interface:');
    await expect(page.locator('#mol-ternary-head')).toHaveCount(0); // not called a ternary degrader complex
    await expect(page.locator('#mol-structure-counts')).toContainText('1 ligand'); // counts once, not repeated below
    await expect(page.locator('#mol-modality')).not.toContainText('drug-sized ligand');
    await page.locator('#mol-iface').check();
    await expect.poll(async () => (await components(page)).some((l) => l.includes('interface'))).toBe(true);
    await page.locator('#mol-iface').uncheck();
    await expect.poll(async () => (await components(page)).some((l) => l.includes('interface'))).toBe(false);
  });

  test('molecular glue (CC-885, 5HXB): cereblon holds the ligand and GSPT1 is the recruited partner', async ({ page }) => {
    await numbering(page);
    await open(page, '5HXB');
    await expect(page.locator('#mol-glue-head')).toContainText('Molecular glue', { timeout: 120_000 });
    await expect(page.locator('#mol-ternary li[data-role="glue-binder"]')).toContainText(/cereblon/i);
    await expect(page.locator('#mol-ternary li[data-role="glue-partner"]')).toContainText(/ERF3A/);
  });

  test('a degrader keeps its ternary roles and a plain binder is not called a glue', async ({ page }) => {
    await numbering(page);
    await open(page, '5T35');
    await expect(page.locator('#mol-ternary-head')).toContainText('Ternary complex', { timeout: 60_000 });
    await expect(page.locator('#mol-glue-head')).toHaveCount(0);
    await page.goto('about:blank');
    await open(page, '1CBS');
    await expect(page.locator('#mol-contacts-summary')).toContainText('residues', { timeout: 60_000 });
    await expect(page.locator('#mol-glue-head')).toHaveCount(0);
  });

  test('import a PyMOL script: opens the entry, shows the selection the script names, lists what it skipped', async ({ page }) => {
    await numbering(page);
    await rcsb(page);
    await page.goto('/?gov=0');
    await page.locator('#mol-toggle').click();
    await page.locator('#mol-import summary').click();
    await page.locator('#imp-text').fill('fetch 5T35\nselect pocket, polymer within 5 of organic\nshow sticks, pocket\ncolor red, pocket\nset_view (1,0,0, 0,1,0, 0,0,1, 0,0,-100, 0,0,0, 50,150,0)\nbg_color white\n');
    await page.locator('#imp-run').click();
    await expect(page.locator('#imp-status')).toContainText('Read as a PyMOL script', { timeout: 30_000 });
    await expect(page.locator('#imp-skipped li')).toHaveCount(2);
    await expect(page.locator('#imp-skipped li[data-line="5"]')).toContainText('camera');
    await expect(page.locator('#imp-skipped li[data-line="6"]')).toContainText('not part of the imported subset');
    await expect(page.locator('#mol-pdb-status')).toContainText('5T35 loaded', { timeout: 90_000 });
    await expect(page.locator('#mol-styled li')).toHaveCount(1, { timeout: 60_000 });
    await expect(page.locator('#mol-styled li')).toContainText('polymer within 5 of organic');
    // the component really exists in Mol* (its atom count is checked against the geometry in the unit tests)
    await expect.poll(async () => (await components(page)).some((l) => l.includes('polymer within 5 of organic'))).toBe(true);
  });

  test('import a ChimeraX .cxc file chosen from disk', async ({ page }) => {
    await numbering(page);
    await rcsb(page);
    await page.goto('/?gov=0');
    await page.locator('#mol-toggle').click();
    await page.locator('#mol-import summary').click();
    await page.locator('#imp-file').setInputFiles({ name: 'look.cxc', mimeType: 'text/plain', buffer: Buffer.from('open 1cbs\nshow ligand atoms\ncolor ligand red\nview\n') });
    await expect(page.locator('#imp-text')).toHaveValue(/open 1cbs/);
    await page.locator('#imp-run').click();
    await expect(page.locator('#imp-status')).toContainText('Read as a ChimeraX script', { timeout: 30_000 });
    await expect(page.locator('#imp-skipped li')).toHaveCount(1);
    await expect(page.locator('#mol-pdb-status')).toContainText('1CBS loaded', { timeout: 90_000 });
    await expect(page.locator('#mol-styled li')).toHaveCount(1, { timeout: 60_000 });
    await expect(page.locator('#mol-styled li')).toContainText('ligand');
  });

  test('session files (.pse, .cxs) are refused with the reason, and an empty or structure-less script says so', async ({ page }) => {
    await page.goto('/?gov=0');
    await page.locator('#mol-toggle').click();
    await page.locator('#mol-import summary').click();
    await page.locator('#imp-file').setInputFiles({ name: 'session.pse', mimeType: 'application/octet-stream', buffer: Buffer.from('cpickle\nbinary') });
    await expect(page.locator('#imp-report')).toContainText('Python pickle');
    await expect(page.locator('#imp-text')).toHaveValue('');
    await page.locator('#imp-text').fill('show sticks, all');
    await page.locator('#imp-file').setInputFiles({ name: 'a.pml', mimeType: 'text/plain', buffer: Buffer.from('show sticks, all\n') });
    await page.locator('#imp-run').click();
    await expect(page.locator('#imp-status')).toContainText('Nothing to open');
    await expect(page.locator('#imp-skipped')).toContainText('structure to open is required');
  });

  test('export the view as a PyMOL and a ChimeraX script, with a list of what was left out; the file imports back', async ({ page }) => {
    await numbering(page);
    await open(page, '5T35');
    await page.locator('#mol-csel').fill('pymol{polymer within 5 of organic}');
    await expect(page.locator('#mol-style-add')).toBeEnabled();
    await page.locator('#mol-style-color').selectOption({ label: 'Vermillion' });
    await page.locator('#mol-style-add').click();
    await expect(page.locator('#mol-styled li')).toHaveCount(1);
    await page.locator('#mol-csel').fill('ternary:interface');
    await expect(page.locator('#mol-csel-result')).toContainText('ternary'); // wait for this selection, not the previous one
    await expect(page.locator('#mol-style-add')).toBeEnabled();
    await page.locator('#mol-style-add').click();
    await expect(page.locator('#mol-styled li')).toHaveCount(2);

    const [pml] = await Promise.all([page.waitForEvent('download'), page.locator('#mol-export-pml').click()]);
    expect(pml.suggestedFilename()).toBe('5T35-view.pml');
    const text = fs.readFileSync((await pml.path())!, 'utf8');
    expect(text).toContain('fetch 5T35');
    expect(text).toMatch(/select sel1, polymer within 5 of organic/);
    expect(text).toMatch(/show sticks, sel1/);
    expect(text).toMatch(/color 0xd55e00, sel1/);
    expect(text).toMatch(/# not exported - .*ternary:interface|# not exported - .*uses GiriBio3DViz selection terms/);
    await expect(page.locator('#mol-export-status')).toContainText('PyMOL script saved');
    await expect(page.locator('#mol-export-skipped')).toContainText('GiriBio3DViz selection terms');

    const [cxc] = await Promise.all([page.waitForEvent('download'), page.locator('#mol-export-cxc').click()]);
    expect(cxc.suggestedFilename()).toBe('5T35-view.cxc');
    const cx = fs.readFileSync((await cxc.path())!, 'utf8');
    expect(cx).toContain('open 5t35');
    await expect(page.locator('#mol-export-skipped')).toContainText('PyMOL syntax');

    // the exported PyMOL file goes back in through the import box
    await page.locator('#mol-import summary').click();
    await page.locator('#imp-text').fill(text);
    await page.locator('#imp-run').click();
    await expect(page.locator('#imp-status')).toContainText('Read as a PyMOL script', { timeout: 30_000 });
    await expect(page.locator('#mol-styled li')).toHaveCount(1, { timeout: 90_000 });
    await expect(page.locator('#mol-styled li')).toContainText('polymer within 5 of organic');
  });

  test('developability: trastuzumab CDR liabilities match the published ones, are selectable, drawn in 3D and usable as ab:liability_high', async ({ page }) => {
    await numbering(page);
    await open(page, '1N8Z');
    await expect(page.locator('#mol-ab-liab-count')).toBeVisible({ timeout: 60_000 });
    const heavyNg = page.locator('#mol-ab-liabs button[data-chain="B"][data-rule="deamidation"][data-seq="55"]');
    await expect(heavyNg).toContainText('NG, high'); // heavy-chain Asn55 (Harris 2001)
    await expect(page.locator('#mol-ab-liabs button[data-chain="B"][data-rule="isomerisation"][data-seq="102"]')).toContainText('DG, high'); // Asp102
    await expect(page.locator('#mol-ab-liabs button[data-chain="A"][data-rule="deamidation"][data-seq="30"]')).toContainText('NT, low'); // light-chain Asn30
    // high-severity first
    expect(await page.locator('#mol-ab-liabs button').first().getAttribute('data-severity')).toBe('high');
    // click: that residue is selected in Mol*
    await heavyNg.click();
    await expect.poll(() => molstarSelected(page)).toBeGreaterThan(3);
    // overlay
    await page.locator('#mol-ab-liab').check();
    await expect.poll(async () => (await components(page)).some((l) => l.includes('liability (high)'))).toBe(true);
    await page.locator('#mol-ab-liab').uncheck();
    await expect.poll(async () => (await components(page)).some((l) => l.includes('liability (high)'))).toBe(false);
    // the selection term: only Asn and Asp residues are involved
    await page.locator('#mol-csel').fill('ab:liability_high');
    await expect(page.locator('#mol-csel-result')).toHaveAttribute('data-count', /^[1-9]/);
    const names = await page.evaluate(`(() => { const t = window.__vizuComplex().atomTable().table; return [...new Set(window.__vizuSel().map(i => t.resName[i]))].sort(); })()`) as string[];
    expect(names).toEqual(['ASN', 'ASP']);
  });

  test('embed mode shows only the 3D view', async ({ page }) => {
    await rcsb(page);
    await page.goto('/?gov=0&embed=1#pdb=5T35');
    await expect(page.locator('html')).toHaveAttribute('data-vizu-state', 'ready', { timeout: 90_000 });
    await expect(page.locator('#mol-toggle')).toBeHidden();
    await expect(page.locator('#mol-panel')).toBeHidden();
    await expect(page.locator('#status')).toBeHidden();
    await expect(page.locator('#viewer canvas').first()).toBeVisible();
  });

  test('saves a PNG of the 3D view and an SVG of the 2D drawing', async ({ page }) => {
    await numbering(page);
    await open(page, '5T35');
    await expect(page.locator('#mol-svg svg')).toBeVisible({ timeout: 60_000 });
    const [png] = await Promise.all([page.waitForEvent('download'), page.locator('#mol-png').click()]);
    expect(png.suggestedFilename()).toBe('5T35-view.png');
    const pngPath = await png.path();
    expect(fs.statSync(pngPath!).size).toBeGreaterThan(2000);
    expect(fs.readFileSync(pngPath!).subarray(1, 4).toString()).toBe('PNG');
    await expect(page.locator('#mol-svg-save')).toBeEnabled();
    const [svg] = await Promise.all([page.waitForEvent('download'), page.locator('#mol-svg-save').click()]);
    expect(fs.readFileSync((await svg.path())!, 'utf8')).toContain('<svg');
  });

  test('LIVE: the real numbering service gives the published CDRs (skipped when it is not running)', async ({ page, request }) => {
    const up = await request.get('http://127.0.0.1:8765/v1/health', { timeout: 2000 }).then((r) => r.ok(), () => false);
    test.skip(!up, 'start services/numbering on port 8765 to run this');
    await rcsb(page);
    await page.goto('/?gov=0#pdb=1N8Z');
    await expect(page.locator('#mol-antibody')).toHaveAttribute('data-state', 'ready', { timeout: 90_000 });
    await ensurePanel(page);
    await expect(cdr(page, 'B', 'CDR3')).toHaveText('SRWGGDGFYAMDY');
    await page.locator('#mol-ab-scheme').selectOption('chothia');
    await expect(cdr(page, 'B', 'CDR2')).toHaveText('YPTNGY');
  });
});

test.describe('ADC drug-linkers (payload conjugates)', () => {
  const openPanel = async (page: Page) => {
    await page.goto(`/?url=${FIXTURE}&gov=0`);
    await page.locator('#mol-toggle').click();
    await expect(page.locator('#mol-panel')).toBeVisible();
  };

  test('vedotin is split into payload, handle and cleavable triggers, coloured in 2D, with the part sizes', async ({ page }) => {
    await openPanel(page);
    await page.locator('#mol-example').selectOption({ label: 'vedotin (MC-VC-PAB-MMAE) · ADC drug-linker' });
    await expect(page.locator('#mol-panel')).toHaveAttribute('data-state', 'ready');
    await expect(page.locator('#mol-panel')).toHaveAttribute('data-conjugate', 'ok');
    await expect(page.locator('#mol-panel')).toHaveAttribute('data-status', 'no-e3'); // not a PROTAC
    await expect(page.locator('#mol-adc-head')).toContainText('auristatin payload');
    await expect(page.locator('#mol-legend li[data-role="adc-payload"]')).toHaveAttribute('data-atoms', '51'); // MMAE: C39H67N5O7
    await expect(page.locator('#mol-legend li[data-role="adc-handle"]')).toContainText('succinimide');
    await expect(page.locator('#mol-legend li[data-role="adc-handle"]')).toHaveAttribute('data-atoms', '7');
    await expect(page.locator('#mol-legend li[data-role="adc-cleavable"]')).toHaveCount(2);
    await expect(page.locator('#mol-legend')).toContainText('val-cit');
    await expect(page.locator('#mol-legend')).toContainText('PAB carbamate');
    const svg = (await page.locator('#mol-svg').innerHTML()).toUpperCase();
    for (const hex of ['#D55E00', '#CC79A7', '#999999']) expect(svg, hex).toContain(hex);
  });

  test('deruxtecan: camptothecin payload and GGFG; a PROTAC stays a PROTAC; a free payload says so', async ({ page }) => {
    await openPanel(page);
    await page.locator('#mol-example').selectOption({ label: 'deruxtecan (GGFG-DXd) · ADC drug-linker' });
    await expect(page.locator('#mol-adc-head')).toContainText('camptothecin payload');
    await expect(page.locator('#mol-legend li[data-role="adc-payload"]')).toHaveAttribute('data-atoms', '32');
    await expect(page.locator('#mol-legend')).toContainText('GGFG');
    await page.locator('#mol-example').selectOption({ label: 'dBET6 · CRBN → BRD4' });
    await expect(page.locator('#mol-panel')).toHaveAttribute('data-status', 'ok');
    await expect(page.locator('#mol-adc-head')).toHaveCount(0);
    await expect(page.locator('#mol-legend li[data-role="e3-ligand"]')).toHaveCount(1);
    // exatecan alone (ChEMBL CHEMBL1614650)
    await page.locator('#mol-smiles').fill('CC[C@@]1(O)C(=O)OCc2c1cc1n(c2=O)Cc2c-1nc1cc(F)c(C)c3c1c2[C@@H](N)CC3');
    await expect(page.locator('#mol-panel')).toHaveAttribute('data-conjugate', 'payload-only');
    await expect(page.locator('#mol-adc-head')).toContainText('Free payload');
  });
});

test.describe('peptides: residues, D/L, HELM and a sequence builder', () => {
  const openPanel = async (page: Page) => {
    await page.goto(`/?url=${FIXTURE}&gov=0`);
    await page.locator('#mol-toggle').click();
    await expect(page.locator('#mol-panel')).toBeVisible();
  };

  test('oxytocin: nine residues, the disulfide, the HELM string; hovering a residue is wired up', async ({ page }) => {
    await openPanel(page);
    await page.locator('#mol-example').selectOption({ label: 'oxytocin · peptide' });
    await expect(page.locator('#mol-panel')).toHaveAttribute('data-state', 'ready');
    await expect(page.locator('#mol-pep-head')).toContainText('9 residues, linear, 1 disulfide (1–6)');
    await expect(page.locator('#mol-pep-head')).toContainText('C-terminus amide');
    await expect(page.locator('#mol-pep-strip button')).toHaveCount(9);
    expect(await page.locator('#mol-pep-strip button').allInnerTexts()).toEqual(['C', 'Y', 'I', 'Q', 'N', 'C', 'P', 'L', 'G']);
    await expect(page.locator('#mol-helm')).toHaveText('PEPTIDE1{C.Y.I.Q.N.C.P.L.G.[am]}$PEPTIDE1,PEPTIDE1,1:R3-6:R3$$$V2.0');
    await expect(page.locator('#mol-pep-strip button[data-pos="2"]')).toHaveAttribute('title', /Tyr/);
  });

  test('cyclosporine A: a ring of eleven, seven N-methylated residues marked, the two non-standard residues marked X, one D-Ala', async ({ page }) => {
    await openPanel(page);
    await page.locator('#mol-example').selectOption({ label: 'cyclosporine A · peptide' });
    await expect(page.locator('#mol-pep-head')).toContainText('11 residues, cyclic');
    const texts = await page.locator('#mol-pep-strip button').allInnerTexts();
    expect(texts.filter((t) => t.endsWith('*'))).toHaveLength(7);
    expect(texts.filter((t) => t.startsWith('X'))).toHaveLength(2);
    await expect(page.locator('#mol-pep-strip button[data-d="true"]')).toHaveCount(1);
    await expect(page.locator('#mol-pep-strip button[data-d="true"]')).toHaveText('a');
    await expect(page.locator('#mol-pep-head')).toContainText('head-to-tail ring');
  });

  test('the builder makes a peptide from a sequence or HELM, reads it back, and explains mistakes', async ({ page }) => {
    await openPanel(page);
    await page.locator('#mol-pepbuild summary').click();
    await page.locator('#pep-input').fill('RGDfK');
    await page.locator('#pep-build').click();
    await expect(page.locator('#mol-pep-head')).toContainText('5 residues, linear', { timeout: 30_000 });
    expect(await page.locator('#mol-pep-strip button').allInnerTexts()).toEqual(['R', 'G', 'D', 'f', 'K']);
    await page.locator('#pep-input').fill('PEPTIDE1{R.G.D.[dF].K}$PEPTIDE1,PEPTIDE1,5:R2-1:R1$$$V2.0');
    await page.locator('#pep-build').click();
    await expect(page.locator('#mol-pep-head')).toContainText('5 residues, cyclic', { timeout: 30_000 });
    await expect(page.locator('#mol-helm')).toHaveText('PEPTIDE1{R.G.D.[dF].K}$PEPTIDE1,PEPTIDE1,5:R2-1:R1$$$V2.0');
    await page.locator('#pep-input').fill('ACDZ');
    await page.locator('#pep-build').click();
    await expect(page.locator('#pep-msg')).toContainText('not one of the 20 standard amino acids');
  });

  test('a PROTAC, an ADC drug-linker and a small drug do not get a peptide section', async ({ page }) => {
    await openPanel(page);
    for (const label of ['dBET6 · CRBN → BRD4', 'vedotin (MC-VC-PAB-MMAE) · ADC drug-linker', 'Imatinib (not a PROTAC)']) {
      await page.locator('#mol-example').selectOption({ label });
      await expect(page.locator('#mol-panel')).toHaveAttribute('data-state', 'ready');
      await expect(page.locator('#mol-peptide')).toBeHidden();
    }
  });
});

test.describe('start screen, command palette, service status and the pinned 2D card', () => {
  const fixturesDir = path.resolve(__dirname, '../fixtures');
  const known: Record<string, string> = { '5t35': '5t35.bcif', '1cbs': '1cbs.bcif', '1n8z': '1n8z.bcif' };
  const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'GET,POST,OPTIONS' };
  const setup = async (page: Page, service: 'down' | 'up' = 'down') => {
    await page.route('**/models.rcsb.org/**', async (route) => {
      const m = /\/([0-9a-z]{4})\.bcif$/i.exec(route.request().url());
      const file = m && known[m[1]!.toLowerCase()];
      if (!file) return route.fulfill({ status: 404, headers: CORS, body: 'not found' });
      return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/octet-stream' }, body: fs.readFileSync(path.join(fixturesDir, file)) });
    });
    await page.route('**/127.0.0.1:8765/**', async (route) => {
      if (service === 'down') return route.abort('connectionrefused');
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
      if (route.request().url().endsWith('/v1/health')) return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify({ ok: true, features: { numbering: true, embed3d: true, render: false } }) });
      return route.fulfill({ status: 404, headers: CORS, body: '' });
    });
  };

  test('opening the app with nothing in the address shows the start screen with a worked example for each kind of molecule', async ({ page }) => {
    await setup(page);
    await page.goto('/?gov=0');
    await expect(page.locator('#home')).toBeVisible();
    await expect(page.locator('#home-cards .home-card')).toHaveCount(8);
    for (const id of ['degrader', 'glue', 'antibody', 'peptide', 'adc', 'alphafold', 'sar', 'import']) await expect(page.locator(`.home-card[data-card="${id}"]`)).toBeVisible();
    await expect(page.locator('#cmd-open')).toBeVisible();
  });

  test('it says which services are missing, and what to run; with the service up the antibody card loses its warning', async ({ page }) => {
    await setup(page, 'down');
    await page.goto('/?gov=0');
    await expect(page.locator('#home-services .svc[data-key="numbering"]')).toContainText('the local service is not running');
    await expect(page.locator('#home-services .svc[data-key="numbering"]')).toHaveAttribute('data-ok', 'false');
    await expect(page.locator('.home-card[data-card="antibody"] .need')).toContainText('not running');
    await page.locator('#home-services summary').click();
    await expect(page.locator('#home-start-cmd')).toContainText('uvicorn vizu_numbering.app:app');
    const up = await page.context().newPage();
    await setup(up, 'up');
    await up.goto('/?gov=0');
    await expect(up.locator('#home-services .svc[data-key="numbering"]')).toHaveAttribute('data-ok', 'true');
    await expect(up.locator('#home-services .svc[data-key="render"]')).toHaveAttribute('data-ok', 'false'); // up, but no viewer address
    await expect(up.locator('.home-card[data-card="antibody"] .need')).toBeHidden();
    await up.close();
  });

  test('a card opens its example and closes the start screen; Home brings it back; a link with an entry skips it', async ({ page }) => {
    await setup(page);
    await page.goto('/?gov=0');
    await page.locator('.home-card[data-card="degrader"]').click();
    await expect(page.locator('#mol-pdb-status')).toContainText('5T35 loaded', { timeout: 90_000 });
    await expect(page.locator('#home')).toBeHidden();
    await page.locator('#home-open').click();
    await expect(page.locator('#home')).toBeVisible();
    await page.locator('#home-close').click();
    await expect(page.locator('#home')).toBeHidden();
    const direct = await page.context().newPage();
    await setup(direct);
    await direct.goto('/?gov=0&pdb=5T35');
    await expect(direct.locator('#mol-pdb-status')).toContainText('5T35 loaded', { timeout: 90_000 });
    await expect(direct.locator('#home')).toBeHidden();
    await direct.close();
    const emb = await page.context().newPage();
    await emb.goto('/?gov=0&embed=1');
    await expect(emb.locator('#home')).toBeHidden();
    await expect(emb.locator('#cmd-open')).toBeHidden();
    await emb.close();
  });

  test('the id box on the start screen opens a typed PDB id', async ({ page }) => {
    await setup(page);
    await page.goto('/?gov=0');
    await page.locator('#home-id').fill('1cbs');
    await page.locator('#home-go').click();
    await expect(page.locator('#mol-pdb-status')).toContainText('1CBS loaded', { timeout: 90_000 });
    await expect(page.locator('#home')).toBeHidden();
  });

  test('Ctrl+K lists every feature; what cannot run is greyed with the reason; typing an id or an expression offers to run it', async ({ page }) => {
    await setup(page, 'down');
    await page.goto('/?gov=0');
    await page.locator('#home-close').click();
    await page.keyboard.press('Control+k');
    await expect(page.locator('#cmdk')).toBeVisible();
    expect(await page.locator('#cmdk-list li').count()).toBeGreaterThan(30);
    await page.locator('#cmdk-input').fill('contacts');
    const contacts = page.locator('#cmdk-list li[data-cmd="contacts"]');
    await expect(contacts).toHaveAttribute('aria-disabled', 'true');
    await expect(contacts).toContainText('Open a structure first');
    // running a greyed item keeps the palette open and says why
    await contacts.click({ force: true }); // Playwright treats aria-disabled as not clickable; a person can
    await expect(page.locator('#cmdk')).toBeVisible();
    await expect(page.locator('#cmdk-box')).toHaveAttribute('data-notice', 'Open a structure first');
    // a typed id becomes a command, and runs
    await page.locator('#cmdk-input').fill('5t35');
    await expect(page.locator('#cmdk-list li[data-cmd="open-typed"]')).toContainText('Open 5T35 (PDB entry)');
    await page.keyboard.press('Enter');
    await expect(page.locator('#cmdk')).toBeHidden();
    await expect(page.locator('#mol-pdb-status')).toContainText('5T35 loaded', { timeout: 90_000 });
    // now loaded: the structure commands are enabled, the antibody ones say why not
    await expect(page.locator('#mol-ternary-head')).toBeVisible({ timeout: 60_000 });
    await page.keyboard.press('Control+k');
    await page.locator('#cmdk-input').fill('interface');
    await expect(page.locator('#cmdk-list li[data-cmd="interface"]')).not.toHaveAttribute('aria-disabled', 'true');
    await page.locator('#cmdk-input').fill('cdr');
    await expect(page.locator('#cmdk-list li[data-cmd="cdrs"]')).toContainText('needs the local service (not running)');
    // an expression typed into the palette selects in 3D
    await page.locator('#cmdk-input').fill('ternary:interface');
    await expect(page.locator('#cmdk-list li[data-cmd="select-typed"]')).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(page.locator('#mol-csel-result')).toHaveAttribute('data-count', /^[1-9]/, { timeout: 30_000 });
    // Escape closes; "/" opens it again
    await page.keyboard.press('Escape');
    await expect(page.locator('#cmdk')).toBeHidden();
    await page.locator('body').click({ position: { x: 700, y: 300 } });
    await page.keyboard.press('/');
    await expect(page.locator('#cmdk')).toBeVisible();
  });

  test('palette commands drive the panel: copy a link, toggle the interface overlay', async ({ page }) => {
    await setup(page);
    await page.goto('/?gov=0&pdb=5T35');
    await expect(page.locator('#mol-pdb-status')).toContainText('5T35 loaded', { timeout: 90_000 });
    await expect(page.locator('#mol-ternary-head')).toBeVisible({ timeout: 60_000 }); // the roles are worked out a moment after the load
    await page.keyboard.press('Control+k');
    await page.locator('#cmdk-input').fill('copy a link');
    await page.keyboard.press('Enter');
    await expect(page.locator('#mol-share-status')).toContainText(/link/i, { timeout: 15_000 });
    await page.keyboard.press('Control+k');
    await page.locator('#cmdk-input').fill('interface residues');
    await page.keyboard.press('Enter');
    await expect(page.locator('#mol-iface')).toBeChecked();
  });

  test('on a wide screen the 2D drawing floats over the 3D view with its legend; on a narrow one it stays in the panel', async ({ page }) => {
    await setup(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/?gov=0&pdb=5T35');
    await expect(page.locator('#mol-pdb-status')).toContainText('5T35 loaded', { timeout: 90_000 });
    await expect(page.locator('#card2d #mol-svg svg')).toBeVisible({ timeout: 60_000 });
    await expect(page.locator('#card2d #mol-legend li')).toHaveCount(3);
    // the 2D drawing is still linked to 3D from inside the card (hover an atom, the 3D atom lights up)
    await page.locator('#card2d #mol-svg ellipse.atom-5').dispatchEvent('pointerover');
    expect(await page.evaluate(`window.__vizuMol().state().highlighted.length`)).toBeGreaterThan(0);
    // collapse and expand
    await page.locator('#card2d-toggle').click();
    await expect(page.locator('#card2d-body')).toBeHidden();
    await page.locator('#card2d-toggle').click();
    await expect(page.locator('#card2d-body')).toBeVisible();
    // narrow: the drawing goes back into the panel
    await page.setViewportSize({ width: 800, height: 720 });
    await expect(page.locator('#card2d')).toBeHidden();
    await expect(page.locator('#mol-panel #mol-svg svg')).toHaveCount(1);
  });
});

test.describe('SAR table (compare compounds)', () => {
  const openSar = async (page: Page) => {
    await page.goto(`/?url=${FIXTURE}&gov=0`);
    await page.locator('#mol-toggle').click();
    await page.locator('#mol-sar summary').click();
    await expect(page.locator('#sar-input')).toBeVisible();
  };
  const column = async (page: Page, label: string) => {
    const idx = await page.locator('#sar-table thead th').evaluateAll((ths, l) => ths.findIndex((t) => (t.textContent ?? '').replace(/[▲▼]/g, '').trim() === l), label);
    expect(idx, `column ${label}`).toBeGreaterThan(0);
    return page.locator('#sar-table tbody tr').evaluateAll((trs, i) => trs.map((tr) => (tr.children[i as number]?.textContent ?? '').trim()), idx);
  };

  test('the ChEMBL degraders: E3 family and part sizes computed, sortable, filterable, openable, exportable', async ({ page }) => {
    await openSar(page);
    await page.locator('#sar-example').click();
    await expect(page.locator('#sar-status')).toContainText('compounds', { timeout: 120_000 });
    await expect(page.locator('#sar-table tbody tr')).toHaveCount(PROTAC_COUNT);
    expect(await column(page, 'E3 family')).toEqual(expect.arrayContaining(['CRBN', 'VHL']));
    // dBET6 is split 19 / 17 / 23 atoms (E3 ligand / linker / warhead)
    const names = await page.locator('#sar-table tbody th button').allInnerTexts();
    const i = names.indexOf('dBET6');
    expect(i).toBeGreaterThanOrEqual(0);
    expect((await column(page, 'E3 atoms'))[i]).toBe('19');
    expect((await column(page, 'Linker atoms'))[i]).toBe('17');
    expect((await column(page, 'Warhead atoms'))[i]).toBe('23');
    // sort by MW: numeric ascending, then descending on a second click
    await page.locator('#sar-table th button[data-key="mw"]').click();
    const up = (await column(page, 'MW')).map(Number);
    expect(up).toEqual([...up].sort((x, y) => x - y));
    await page.locator('#sar-table th button[data-key="mw"]').click();
    const down = (await column(page, 'MW')).map(Number);
    expect(down).toEqual([...down].sort((x, y) => y - x));
    // filter
    await page.locator('#sar-filter').fill('VHL');
    const vhl = await column(page, 'E3 family');
    expect(vhl.length).toBeGreaterThan(0);
    expect(vhl).toContain('VHL');
    await expect(page.locator('#sar-table tbody tr')).not.toHaveCount(PROTAC_COUNT);
    await page.locator('#sar-filter').fill('');
    // open a compound in the Molecule section
    await page.locator('#sar-table tbody th button[data-name="dBET6"]').click();
    await expect(page.locator('#mol-smiles')).not.toHaveValue('');
    await expect(page.locator('#mol-title')).toHaveText('dBET6');
    await expect(page.locator('#mol-panel')).toHaveAttribute('data-state', 'ready');
    // CSV
    const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('#sar-csv').click()]);
    const csv = fs.readFileSync((await dl.path())!, 'utf8');
    expect(csv.split('\n')[0]).toContain('name,smiles');
    expect(csv.trim().split('\n')).toHaveLength(PROTAC_COUNT + 1);
  });

  test('your own table: extra columns sort as numbers, an unreadable SMILES stays visible with its reason', async ({ page }) => {
    await openSar(page);
    await page.locator('#sar-input').fill('name,smiles,DC50 (nM)\nethanol,CCO,12\nhexane,CCCCCC,<2\nbroken,C1CC(,3\n');
    await page.locator('#sar-build').click();
    await expect(page.locator('#sar-status')).toContainText('1 could not be read', { timeout: 60_000 });
    await expect(page.locator('#sar-table tbody tr')).toHaveCount(3);
    await expect(page.locator('#sar-table tr[data-valid="false"]')).toContainText('broken');
    await expect(page.locator('#sar-table tr[data-valid="false"] [data-severity="error"]')).not.toBeEmpty();
    await page.locator('#sar-table th button[data-key="DC50 (nM)"]').click();
    const names = await page.locator('#sar-table tbody th button').allInnerTexts();
    expect(names).toEqual(['hexane', 'broken', 'ethanol']); // 2 < 3 < 12 as numbers, not as text
  });

  test('nothing to read gives a plain message', async ({ page }) => {
    await openSar(page);
    await page.locator('#sar-build').click();
    await expect(page.locator('#sar-status')).toContainText('Nothing to read');
  });
});

test.describe('scripting bridge (postMessage between a host page and the embedded viewer)', () => {
  const APP = 'http://localhost:4173';
  const PARENT = 'http://localhost:4175'; // another localhost origin (Edge blocks public-site to localhost frames)
  const fixturesDir = path.resolve(__dirname, '../fixtures');
  const hostHtml = (appUrl: string, targetOrigin = APP) => `<!doctype html><meta charset="utf-8"><body style="margin:0">
<iframe id="f" src="${appUrl}" style="width:900px;height:600px;border:0"></iframe>
<script>
  const f = document.getElementById('f'); const pending = {}; let n = 0; window.__events = []; window.__raw = [];
  window.addEventListener('message', (e) => {
    if (e.source !== f.contentWindow) return;
    window.__raw.push(e.origin);
    const d = e.data; if (!d || !d.vizu) return;
    if (d.event) window.__events.push(d); else if (pending[d.id]) { pending[d.id](d); delete pending[d.id]; }
  });
  window.vizuCall = (cmd, args, ms = 90000) => new Promise((res, rej) => {
    const id = 'r' + (++n); pending[id] = res;
    f.contentWindow.postMessage({ vizu: 1, id, cmd, args }, '${targetOrigin}');
    setTimeout(() => { if (pending[id]) { delete pending[id]; rej(new Error('timeout')); } }, ms);
  });
</script>`;
  const setup = async (page: Page, host = PARENT, bridgeParam = `bridge=${encodeURIComponent(PARENT)}`) => {
    await page.route('**/models.rcsb.org/**', async (route) => {
      const m = /\/([0-9a-z]{4})\.bcif$/i.exec(route.request().url());
      const file = m && ({ '5t35': '5t35.bcif', '2fap': '2fap.bcif' } as Record<string, string>)[m[1]!.toLowerCase()];
      if (!file) return route.fulfill({ status: 404, headers: { 'access-control-allow-origin': '*' }, body: 'not found' });
      return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/octet-stream' }, body: fs.readFileSync(path.join(fixturesDir, file)) });
    });
    await page.route(`${host}/**`, (route) => route.fulfill({ status: 200, contentType: 'text/html', body: hostHtml(`${APP}/?gov=0&embed=1${bridgeParam ? '&' + bridgeParam : ''}`) }));
    await page.goto(`${host}/`);
  };
  type Reply = { ok: boolean; result?: any; error?: string };
  const call = (page: Page, cmd: string, args: unknown = {}) => page.evaluate(([c, a]) => (window as any).vizuCall(c, a), [cmd, args] as const) as Promise<Reply>;
  const ready = (page: Page) => expect.poll(() => page.evaluate(() => (window as any).__events.length), { timeout: 90_000 }).toBeGreaterThan(0);

  test('announces itself, answers ping, loads an entry and reports what it holds', async ({ page }) => {
    await setup(page);
    await ready(page);
    expect(await page.evaluate(() => (window as any).__events[0].event)).toBe('ready');
    const ping = await call(page, 'ping');
    expect(ping.ok).toBe(true);
    expect(ping.result.commands).toEqual(expect.arrayContaining(['load', 'select', 'style', 'scene.get', 'scene.apply', 'screenshot']));
    const loaded = await call(page, 'load', { id: '5T35' });
    expect(loaded.ok).toBe(true);
    expect(loaded.result).toMatchObject({ loaded: true, id: '5T35', ternary: 'ternary' });
    expect(loaded.result.ligands).toHaveLength(1);
    expect((await page.evaluate(() => (window as any).__raw as string[])).every((o) => o === APP)).toBe(true);
  });

  test('select, style and read the scene back: the same engine as the panel', async ({ page }) => {
    await setup(page);
    await ready(page);
    await call(page, 'load', { id: '5T35' });
    const sel = await call(page, 'select', { expr: 'ternary:interface' });
    expect(sel.ok).toBe(true);
    expect(sel.result.ok).toBe(true);
    expect(sel.result.count).toBeGreaterThan(20);
    expect(sel.result.residues.length).toBeGreaterThan(5);
    const bad = await call(page, 'select', { expr: 'ternary:nonsense' });
    expect(bad.result.ok).toBe(false);
    expect(bad.result.issues.length).toBeGreaterThan(0);
    const st = await call(page, 'style', { expr: 'ternary:interface', type: 'ball-and-stick', color: '#d55e00' });
    expect(st.ok).toBe(true);
    expect(st.result.problems).toEqual([]);
    const scene = await call(page, 'scene.get');
    expect(scene.result.structures[0].source).toEqual({ type: 'pdb-id', id: '5T35' });
    expect(scene.result.representations.some((r: any) => r.color?.color === '#d55e00')).toBe(true);
    expect((await call(page, 'state')).result.styled).toHaveLength(1);
    await call(page, 'style.clear');
    expect((await call(page, 'state')).result.styled).toHaveLength(0);
  });

  test('applies a scene sent from outside, refuses an invalid one with the reason, and takes a picture', async ({ page }) => {
    await setup(page);
    await ready(page);
    const scene = {
      kind: 'vizu-scene', version: 1, meta: { title: 'from a notebook' }, structures: [{ id: 's1', source: { type: 'pdb-id', id: '2FAP' } }],
      selections: [{ id: 'a', label: 'FRB residues 2025-2040', structure: 's1', expr: { dialect: 'pymol', text: 'chain B and resi 2025-2040' } }],
      representations: [{ id: 'r1', structure: 's1', selection: 'a', type: 'ball-and-stick', color: { kind: 'uniform', color: '#009e73' } }],
      parts: [], camera: null, comments: [],
    };
    const ok = await call(page, 'scene.apply', { scene });
    expect(ok.ok).toBe(true);
    expect(ok.result.state).toMatchObject({ loaded: true, id: '2FAP' });
    const bad = await call(page, 'scene.apply', { scene: { kind: 'nope' } });
    expect(bad.ok).toBe(false);
    expect(bad.error).toMatch(/scene is not valid/);
    const shot = await call(page, 'screenshot');
    expect(shot.ok).toBe(true);
    expect(shot.result.png.startsWith('data:image/png;base64,')).toBe(true);
    expect(shot.result.png.length).toBeGreaterThan(5000);
  });

  test('unknown commands and bad arguments come back as errors, never as silence or a crash', async ({ page }) => {
    await setup(page);
    await ready(page);
    const unk = await call(page, 'rm -rf');
    expect(unk.ok).toBe(false);
    expect(unk.error).toMatch(/unknown command/);
    expect((await call(page, 'constructor')).ok).toBe(false);
    const load = await call(page, 'load', {});
    expect(load.ok).toBe(false);
    expect(load.error).toMatch(/id must be/);
    const col = await call(page, 'style', { expr: 'x', type: 'cartoon', color: 'chartreuse' });
    expect(col.ok).toBe(false);
    expect(col.error).toMatch(/unknown colour/);
  });

  test('without ?bridge= the viewer does not answer anyone', async ({ page }) => {
    await setup(page, PARENT, '');
    await page.waitForTimeout(8000);
    expect(await page.evaluate(() => (window as any).__events.length)).toBe(0);
    await expect(page.evaluate(() => (window as any).vizuCall('ping', {}, 3000))).rejects.toThrow(/timeout/);
  });

  test('a page on another origin is ignored even though the iframe trusts a different one', async ({ page }) => {
    // the viewer only trusts http://localhost:4175; the embedding page is http://127.0.0.1:4175
    await setup(page, 'http://127.0.0.1:4175', `bridge=${encodeURIComponent(PARENT)}`);
    await page.waitForTimeout(8000);
    expect(await page.evaluate(() => (window as any).__events.length)).toBe(0);
    await expect(page.evaluate(() => (window as any).vizuCall('state', {}, 3000))).rejects.toThrow(/timeout/);
  });
});

test.describe('Jupyter widget front-end (python/vizu/widget.js) against the real viewer', () => {
  const APP = 'http://localhost:4173';
  const HOST = 'http://localhost:4175';
  const widgetJs = fs.readFileSync(path.resolve(__dirname, '../../python/vizu/widget.js'), 'utf8');
  const hostHtml = `<!doctype html><meta charset="utf-8"><body style="margin:0"><script type="module">
    import w from '/widget.js';
    const listeners = {};
    const data = { viewer_url: '${APP}/', height: 500, ready: false, state: {}, selection: {}, scene: {}, screenshot_png: '', errors: [] };
    const model = { get: (k) => data[k], set: (k, v) => { data[k] = v; }, save_changes() {}, on: (ev, fn) => { (listeners[ev] = listeners[ev] || []).push(fn); } };
    window.__w = { data, emit: (msg) => (listeners['msg:custom'] || []).forEach((f) => f(msg)) };
    w.render({ model, el: document.body });
  </script>`;
  const setup = async (page: Page) => {
    await page.route('**/models.rcsb.org/**', async (route) => {
      const m = /\/([0-9a-z]{4})\.bcif$/i.exec(route.request().url());
      const file = m && ({ '5t35': '5t35.bcif' } as Record<string, string>)[m[1]!.toLowerCase()];
      if (!file) return route.fulfill({ status: 404, headers: { 'access-control-allow-origin': '*' }, body: 'not found' });
      return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/octet-stream' }, body: fs.readFileSync(path.resolve(__dirname, '../fixtures/5t35.bcif')) });
    });
    await page.route(`${HOST}/widget.js`, (route) => route.fulfill({ status: 200, contentType: 'text/javascript', body: widgetJs }));
    await page.route(`${HOST}/`, (route) => route.fulfill({ status: 200, contentType: 'text/html', body: hostHtml }));
    await page.goto(`${HOST}/`);
  };
  const emit = (page: Page, cmd: string, args: unknown = {}) => page.evaluate(([c, a]) => (window as any).__w.emit({ cmd: c, args: a }), [cmd, args] as const);
  const data = (page: Page, key: string) => page.evaluate((k) => (window as any).__w.data[k], key);

  test('the notebook front-end starts the viewer, runs commands in order and publishes the results as widget state', async ({ page }) => {
    await setup(page);
    await expect.poll(() => data(page, 'ready'), { timeout: 90_000 }).toBe(true);
    await emit(page, 'load', { id: '5T35' });
    await expect.poll(async () => ((await data(page, 'state')) as any).loaded, { timeout: 90_000 }).toBe(true);
    expect(await data(page, 'state')).toMatchObject({ id: '5T35', ternary: 'ternary' });
    await emit(page, 'select', { expr: 'ternary:interface' });
    await expect.poll(async () => ((await data(page, 'selection')) as any).count, { timeout: 30_000 }).toBeGreaterThan(20);
    await emit(page, 'style', { expr: 'ternary:interface', type: 'ball-and-stick', color: '#d55e00' });
    await expect.poll(async () => ((await data(page, 'state')) as any).styled?.length, { timeout: 30_000 }).toBe(1);
    await emit(page, 'scene.get');
    await expect.poll(async () => ((await data(page, 'scene')) as any).kind, { timeout: 30_000 }).toBe('vizu-scene');
    await emit(page, 'screenshot');
    await expect.poll(async () => String(await data(page, 'screenshot_png')).startsWith('data:image/png;base64,'), { timeout: 30_000 }).toBe(true);
  });

  test('a failing command shows up in the errors list, and later commands still run', async ({ page }) => {
    await setup(page);
    await expect.poll(() => data(page, 'ready'), { timeout: 90_000 }).toBe(true);
    await emit(page, 'style', { expr: 'x', type: 'cartoon', color: 'chartreuse' });
    await expect.poll(async () => ((await data(page, 'errors')) as string[]).join(' '), { timeout: 30_000 }).toContain('unknown colour');
    await emit(page, 'load', { id: '5T35' });
    await expect.poll(async () => ((await data(page, 'state')) as any).loaded, { timeout: 90_000 }).toBe(true);
  });
});

test.describe('AlphaFold models and confidence colouring (database mocked; the model is synthetic with pLDDT we set)', () => {
  const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'GET,OPTIONS' };
  // 10 residues in each band: very high, confident, low, very low
  const PLDDT = [...Array(10).fill(95), ...Array(10).fill(80), ...Array(10).fill(60), ...Array(10).fill(30)] as number[];
  const mockAf = async (page: Page, mode: 'ok' | 'missing' | 'down' = 'ok') => {
    await page.route('**/alphafold.ebi.ac.uk/**', async (route) => {
      const url = route.request().url();
      if (mode === 'down') return route.abort('failed');
      if (url.includes('/api/prediction/')) {
        if (mode === 'missing' || !url.endsWith('/P12345')) return route.fulfill({ status: 404, headers: CORS, body: '' });
        return route.fulfill({
          status: 200, headers: { ...CORS, 'content-type': 'application/json' },
          body: JSON.stringify([{ entryId: 'AF-P12345-F1', uniprotAccession: 'P12345', uniprotDescription: 'Synthetic test protein', gene: 'SYN1', organismScientificName: 'Testus exemplum', latestVersion: 6, globalMetricValue: 66.25, cifUrl: 'https://alphafold.ebi.ac.uk/files/AF-P12345-F1-model_v6.cif' }]),
        });
      }
      return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'text/plain' }, body: syntheticAlphaFold(PLDDT) });
    });
  };
  const labels = (page: Page) =>
    page.evaluate(`(() => window.__vizu.plugin.managers.structure.hierarchy.current.structures[0].components.map(c => c.cell.obj.label))()`) as Promise<string[]>;

  test('a UniProt ID opens the predicted model, coloured by pLDDT with an honest legend', async ({ page }) => {
    await mockAf(page);
    await page.goto('/?gov=0&pdb=P12345');
    await expect(page.locator('#mol-pdb-status')).toContainText('AF-P12345-F1 loaded', { timeout: 60_000 });
    await ensurePanel(page);
    await expect(page.locator('#mol-predicted-note')).toContainText('Not an experiment');
    await expect(page.locator('#mol-structure-title')).toContainText('SYNTHETIC TEST MODEL P12345'); // the file's own title wins over the database description
    await expect(page.locator('#mol-modality')).toContainText('predicted model');
    for (const band of ['very-high', 'confident', 'low', 'very-low']) await expect(page.locator(`#mol-conf-legend li[data-band="${band}"]`)).toContainText('25.0% of residues');
    // one cartoon component per band, with the band's name, and nothing else drawn for the protein
    await expect.poll(() => labels(page)).toEqual(['Very high (pLDDT above 90)', 'Confident (70 to 90)', 'Low (50 to 70)', 'Very low (below 50)']);
    await expect(page.locator('#mol-pdb-status')).not.toContainText('error');
  });

  test('the confidence colouring can be switched off and on', async ({ page }) => {
    await mockAf(page);
    await page.goto('/?gov=0&pdb=P12345');
    await expect(page.locator('#mol-pdb-status')).toContainText('loaded', { timeout: 60_000 });
    await ensurePanel(page);
    await page.locator('#mol-conf-on').uncheck();
    await expect.poll(() => labels(page)).toEqual(['Polymer']);
    await page.locator('#mol-conf-on').check();
    await expect.poll(async () => (await labels(page)).length).toBe(4);
  });

  test('AF-<accession>-F1 is accepted too; unknown or unreachable gives a plain message', async ({ page }) => {
    await mockAf(page);
    await page.goto('/?gov=0');
    await page.locator('#mol-toggle').click();
    await page.locator('#mol-pdb').fill('af-p12345-f1');
    await page.locator('#mol-pdb-load').click();
    await expect(page.locator('#mol-pdb-status')).toContainText('AF-P12345-F1 loaded', { timeout: 60_000 });
    await page.locator('#mol-pdb').fill('Q99999');
    await page.locator('#mol-pdb-load').click();
    await expect(page.locator('#mol-pdb-status')).toContainText('has no model for Q99999');
    await page.locator('#mol-pdb').fill('hello');
    await page.locator('#mol-pdb-load').click();
    await expect(page.locator('#mol-pdb-status')).toContainText('not a PDB ID or a UniProt ID');
  });

  test('without a connection to the AlphaFold Database the message says so', async ({ page }) => {
    await mockAf(page, 'down');
    await page.goto('/?gov=0&pdb=P12345');
    await expect(page.locator('#mol-pdb-status')).toContainText('Could not reach the AlphaFold Database', { timeout: 60_000 });
  });

  test('a share link of a predicted model reopens the same model', async ({ page }) => {
    await mockAf(page);
    await page.goto('/?gov=0&pdb=P12345');
    await expect(page.locator('#mol-pdb-status')).toContainText('loaded', { timeout: 60_000 });
    await ensurePanel(page);
    await page.locator('#mol-share').click();
    await expect(page.locator('#mol-share-status')).toContainText(/link/i);
    const link = await page.locator('#mol-share-link').inputValue();
    await page.goto('about:blank');
    await mockAf(page);
    await page.goto(link.replace('/#', '/?gov=0#'));
    await expect(page.locator('#mol-pdb-status')).toContainText('AF-P12345-F1 loaded', { timeout: 60_000 });
    await ensurePanel(page);
    await expect(page.locator('#mol-conf-legend')).toBeVisible();
  });
});

test.describe('SMILES to 3D (conformers from the local service)', () => {
  const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'GET,POST,OPTIONS' };
  const PARACETAMOL = 'CC(=O)Nc1ccc(O)cc1';
  const openPanel = async (page: Page) => {
    await page.goto(`/?url=${FIXTURE}&gov=0`);
    await page.locator('#mol-toggle').click();
    await expect(page.locator('#mol-panel')).toBeVisible();
  };
  const mock = async (page: Page, mode: 'ok' | 'down' | 'rejected') => {
    const recorded = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../fixtures/embed3d-paracetamol.json'), 'utf8'));
    await page.route('**/127.0.0.1:8765/v1/embed3d', async (route) => {
      if (mode === 'down') return route.abort('connectionrefused');
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
      if (mode === 'rejected') return route.fulfill({ status: 422, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify({ detail: 'RDKit could not read this SMILES' }) });
      return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(recorded) });
    });
  };

  test('a SMILES gets a Generate button; conformers appear, are linked to the 2D drawing and can be switched', async ({ page }) => {
    await mock(page, 'ok');
    await openPanel(page);
    await expect(page.locator('#mol-gen3d')).toBeHidden(); // nothing to build yet
    await page.locator('#mol-smiles').fill(PARACETAMOL);
    await expect(page.locator('#mol-panel')).toHaveAttribute('data-state', 'ready');
    await expect(page.locator('#mol-gen3d')).toBeVisible();
    await page.locator('#mol-gen3d').click();
    await expect(page.locator('#mol-conf option')).toHaveCount(2, { timeout: 30_000 });
    await expect(page.locator('#mol-gen3d-status')).toContainText('MMFF94');
    await expect(page.locator('#mol-link')).toContainText('Linked', { timeout: 30_000 });
    const first = await page.evaluate(`window.__vizuMol() !== null`);
    expect(first).toBe(true);
    await page.locator('#mol-conf').selectOption('1');
    await expect(page.locator('#mol-link')).toContainText('Linked', { timeout: 30_000 });
    await expect(page.locator('#mol-conf')).toHaveValue('1');
    // editing the text drops the conformers: they no longer describe what is typed
    await page.locator('#mol-smiles').press('End');
    await page.locator('#mol-smiles').pressSequentially(' ');
    await expect(page.locator('#mol-conf')).toBeHidden();
  });

  test('without the service the button explains what to do', async ({ page }) => {
    await mock(page, 'down');
    await openPanel(page);
    await page.locator('#mol-smiles').fill(PARACETAMOL);
    await expect(page.locator('#mol-gen3d')).toBeVisible();
    await page.locator('#mol-gen3d').click();
    await expect(page.locator('#mol-gen3d-status')).toContainText('not reachable');
    await expect(page.locator('#mol-gen3d')).toBeEnabled();
  });

  test('a molecule the service rejects shows its reason', async ({ page }) => {
    await mock(page, 'rejected');
    await openPanel(page);
    await page.locator('#mol-smiles').fill(PARACETAMOL);
    await page.locator('#mol-gen3d').click();
    await expect(page.locator('#mol-gen3d-status')).toContainText('could not read this SMILES');
  });

  test('LIVE: the real service builds geometry that links to 3D (skipped when it is not running)', async ({ page, request }) => {
    const up = await request.get('http://127.0.0.1:8765/v1/health', { timeout: 2000 }).then((r) => r.ok(), () => false);
    test.skip(!up, 'start services/numbering on port 8765 to run this');
    await openPanel(page);
    await page.locator('#mol-smiles').fill('C[C@H](N)C(=O)O');
    await expect(page.locator('#mol-gen3d')).toBeVisible();
    await page.locator('#mol-gen3d').click();
    await expect(page.locator('#mol-link')).toContainText('Linked', { timeout: 60_000 });
    // the molfile now in the box has real geometry: every bonded pair 1.0 to 1.7 A apart, and it is 3D (z varies)
    const mb = (await page.locator('#mol-smiles').inputValue()).split(/\r?\n/);
    const nA = Number(mb[3]!.slice(0, 3)), nB = Number(mb[3]!.slice(3, 6));
    const xyz = mb.slice(4, 4 + nA).map((l) => [Number(l.slice(0, 10)), Number(l.slice(10, 20)), Number(l.slice(20, 30))]);
    expect(nA).toBe(6); // alanine, heavy atoms only
    expect(new Set(xyz.map((p) => p[2]!.toFixed(2))).size).toBeGreaterThan(1);
    for (const l of mb.slice(4 + nA, 4 + nA + nB)) {
      const i = Number(l.slice(0, 3)) - 1, j = Number(l.slice(3, 6)) - 1;
      const d = Math.hypot(xyz[i]![0]! - xyz[j]![0]!, xyz[i]![1]! - xyz[j]![1]!, xyz[i]![2]! - xyz[j]![2]!);
      expect(d).toBeGreaterThan(1.0);
      expect(d).toBeLessThan(1.7);
    }
  });
});

test.describe('chemistry worker (RDKit WASM)', () => {
  test('perceives chemistry, matches SMARTS and depicts in a Web Worker', async ({ page }, info) => {
    const errors = trackErrors(page);
    await waitReady(page, `/?url=${FIXTURE}&gov=0`);
    const out = await page.evaluate(async () => {
      const chem = (window as unknown as { __vizuChem: () => import('@vizu/chem').ChemClient }).__vizuChem();
      const t0 = performance.now();
      const { version } = await chem.init();
      const initMs = performance.now() - t0;
      const rep = await chem.perceive({ format: 'smiles', data: 'CC(=O)Oc1ccccc1C(=O)O' });
      const amide = await chem.matchSmarts({ format: 'smiles', data: 'CC(=O)Nc1ccc(O)cc1' }, '[CX3](=O)[NX3]');
      const svg = await chem.depict({ format: 'smiles', data: 'CC(=O)Nc1ccc(O)cc1' }, { atoms: [1, 2, 3] });
      chem.dispose();
      return { version, initMs, key: rep.inchiKey, atoms: rep.atoms.length, matches: amide.matches, svg: (svg ?? '').slice(0, 5) };
    });
    info.annotations.push({ type: 'rdkit', description: `${out.version}, init ${Math.round(out.initMs)} ms` });
    expect(out.key).toBe('BSYNRYMUTXBXSQ-UHFFFAOYSA-N');
    expect(out.atoms).toBe(13);
    expect(out.matches).toEqual([[1, 2, 3]]);
    expect(out.svg).toMatch(/^<(\?xml|svg)/);
    expect(errors, errors.join('\n')).toEqual([]);
  });

  test('refuses oversized input without crashing, and recovers if the WASM module does trap', async ({ page }) => {
    await waitReady(page, `/?url=${FIXTURE}&gov=0`);
    const out = await page.evaluate(async () => {
      const chem = (window as unknown as { __vizuChem: () => import('@vizu/chem').ChemClient }).__vizuChem();
      const huge = 'C'.repeat(2000);
      const guarded = await chem.perceive({ format: 'smiles', data: huge });
      // Bypass the guard to force a genuine WASM trap (a 1000-atom chain), then check self-healing.
      let crash = 'no error';
      try { await chem.perceive({ format: 'smiles', data: 'C'.repeat(1200), unguarded: true }); } catch (e) { crash = (e as Error).message; }
      const after = await chem.perceive({ format: 'smiles', data: 'CCO' });
      const restarts = chem.restarts;
      chem.dispose();
      return { guardedCode: guarded.warnings[0]?.code, crash, afterValid: after.valid, restarts };
    });
    expect(out.guardedCode).toBe('too-large');
    expect(out.crash).toMatch(/crashed|out of bounds/i);
    expect(out.afterValid, 'a fresh worker must serve the next call').toBe(true);
    expect(out.restarts).toBe(1);
  });
});

test.describe('fault injection', () => {
  test('WebGL2 unavailable degrades gracefully (no crash, no blank canvas)', async ({ page }) => {
    await page.addInitScript(() => {
      const orig = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (type: string, ...rest: unknown[]) {
        if (type === 'webgl2' || type === 'webgl' || type === 'experimental-webgl') return null;
        return (orig as (...a: unknown[]) => unknown).call(this, type, ...rest);
      } as typeof orig;
    });
    const pageErrors: string[] = [];
    page.on('pageerror', (e) => pageErrors.push(e.message));
    await waitReady(page, `/?url=${FIXTURE}`);
    await expect(page.locator('html')).toHaveAttribute('data-vizu-state', 'fallback');
    await expect(page.locator('html')).toHaveAttribute('data-vizu-tier', 'T0');
    await expect(page.locator('#banner')).toContainText(/unavailable|WebGL2/i);
    expect(pageErrors, pageErrors.join('\n')).toEqual([]);
  });

  test('without WebGL2 the service draws a still picture instead (skipped when the service is not running)', async ({ page, request }) => {
    const up = await request.get('http://127.0.0.1:8765/v1/render?pdb=zz', { timeout: 2000 }).then((r) => r.status() === 422, () => false);
    test.skip(!up, 'start services/numbering on port 8765 with VIZU_VIEWER_URL=http://127.0.0.1:4173 to run this');
    await page.addInitScript(() => {
      const orig = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (type: string, ...rest: unknown[]) {
        if (type === 'webgl2' || type === 'webgl' || type === 'experimental-webgl') return null;
        return (orig as (...a: unknown[]) => unknown).call(this, type, ...rest);
      } as typeof orig;
    });
    await page.goto(`/?url=${FIXTURE}`);
    await expect(page.locator('html')).toHaveAttribute('data-vizu-state', 'fallback');
    const still = page.locator('#still');
    await expect(still).toBeVisible({ timeout: 120_000 });
    await expect(page.locator('#banner')).toContainText('cannot be rotated');
    // a real picture, not a blank one: it has many distinct colours
    const colours = await still.evaluate(async (el) => {
      const img = el as HTMLImageElement;
      await img.decode();
      const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
      const g = c.getContext('2d')!; g.drawImage(img, 0, 0);
      const d = g.getImageData(0, 0, c.width, c.height).data; const seen = new Set<number>();
      for (let i = 0; i < d.length; i += 4) seen.add((d[i]! << 16) | (d[i + 1]! << 8) | d[i + 2]!);
      return { w: img.naturalWidth, h: img.naturalHeight, n: seen.size };
    });
    expect(colours.w).toBeGreaterThan(200);
    expect(colours.n).toBeGreaterThan(20);
  });

  test('survives WebGL context loss and restore', async ({ page }) => {
    const errors = trackErrors(page);
    await waitReady(page, `/?url=${FIXTURE}&gov=0`);
    await expect(page.locator('html')).toHaveAttribute('data-vizu-state', 'ready');
    expect(await isRendered(page)).toBe(true);

    const supported = await page.evaluate(async () => {
      const canvas = document.querySelector('#viewer canvas') as HTMLCanvasElement;
      const gl = canvas.getContext('webgl2') as WebGL2RenderingContext | null;
      const ext = gl?.getExtension('WEBGL_lose_context');
      if (!gl || !ext) return false;
      ext.loseContext();
      await new Promise((r) => setTimeout(r, 500));
      ext.restoreContext();
      await new Promise((r) => setTimeout(r, 2500));
      return true;
    });
    test.skip(!supported, 'WEBGL_lose_context not available in this browser');

    expect(await isRendered(page), 'canvas must render again after context restore').toBe(true);
    expect(errors.filter((e) => !/context lost|CONTEXT_LOST/i.test(e)), errors.join('\n')).toEqual([]);
  });

  test('frame governor degrades quality under CPU throttling', async ({ page, browserName }, info) => {
    test.skip(browserName !== 'chromium', 'CPU throttling uses the Chrome DevTools protocol');
    test.skip(isSoftware(info.project.name), 'software rendering is already at the floor');
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 8 });
    await waitReady(page, `/?url=${FIXTURE}&tier=T3`);
    await expect(page.locator('html')).toHaveAttribute('data-vizu-state', 'ready');
    await expect
      .poll(() => page.evaluate(() => (window as unknown as VizuWindow).__vizu!.degradeLevel), { timeout: 90_000 })
      .toBeGreaterThan(0);
    const q = await page.evaluate(() => (window as unknown as VizuWindow).__vizu!.activeQuality);
    expect(q.ssao === false || q.resolutionScale < 1).toBe(true);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  });
});
