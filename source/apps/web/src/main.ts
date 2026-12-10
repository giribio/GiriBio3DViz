import 'molstar/lib/mol-plugin-ui/skin/light.scss';
import { detectRenderProfile, type TierId } from '@vizu/render-profile';
import { ViewerAdapter } from '@vizu/core';
import { sceneFromUrl } from '@vizu/scene';
import { CONJUGATES, ChemClient, PEPTIDES } from '@vizu/chem';
import { mountMoleculePanel } from './panel';
import { startBridge } from './bridge';
import { createHome } from './home';
import { createPalette } from './palette';
import { createGestureControl } from './gestures/gesture-ui';
import { createViews } from './views-ui';
import { createFigure } from './figure-ui';
import { createViewsMenu } from './views-menu';
import { createCredits, showSplash } from './credits-ui';
import { createQuality, initialQuality } from './quality-ui';
import { buildCommands, commandsFromQuery } from './commands';
import { initialServiceState, watchServices, type ServiceState } from './services';

// Test/automation hook: lazily creates a chemistry client (the RDKit WASM only loads on first use).
(window as unknown as { __vizuChem: () => ChemClient }).__vizuChem = () => new ChemClient();

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const root = document.documentElement;

/** Test/automation hooks: data-vizu-state = loading | ready | fallback | error. */
const setState = (s: 'loading' | 'ready' | 'fallback' | 'error') => (root.dataset.vizuState = s);

/** One server-rendered PNG of the requested view (?pdb=, #pdb=, #scene=, or ?url=/path on this site). Resolves to false if the service cannot. */
async function showServerStill(viewerEl: HTMLElement, service: string, params: URLSearchParams): Promise<boolean> {
  const q = new URLSearchParams();
  const token = /[#&]scene=([^&]+)/.exec(location.hash)?.[1];
  const pdb = params.get('pdb') ?? /[#&]pdb=([^&]+)/.exec(location.hash)?.[1];
  const path = params.get('url');
  if (token) q.set('scene', token);
  else if (pdb) q.set('pdb', pdb);
  else if (path?.startsWith('/')) q.set('url', path);
  else q.set('pdb', '1CBS');
  q.set('width', String(Math.min(2000, Math.max(200, Math.round(viewerEl.clientWidth || 900)))));
  q.set('height', String(Math.min(2000, Math.max(200, Math.round(viewerEl.clientHeight || 600)))));
  try {
    const res = await fetch(`${service.replace(/\/$/, '')}/v1/render?${q}`);
    if (!res.ok) return false;
    const img = document.createElement('img');
    img.id = 'still';
    img.alt = 'A picture of the structure, rendered by the server. It cannot be rotated.';
    img.style.cssText = 'width:100%;height:100%;object-fit:contain;background:#fff';
    img.src = URL.createObjectURL(await res.blob());
    viewerEl.replaceChildren(img);
    return true;
  } catch {
    return false;
  }
}

async function main() {
  setState('loading');
  // ?embed=1: just the 3D view (no panel button, no status line), for iframes and slides
  if (new URLSearchParams(location.search).get('embed') === '1') root.classList.add('embed');
  // The molecule panel needs no GPU (chemistry is WASM), so mount it first: it keeps working
  // even when 3D is unavailable.
  const numberingParam = new URLSearchParams(location.search).get('numbering'); // ?numbering=URL | off
  // Where the local service is: ?numbering= wins; the release's one-port server marks the page so the service is this same address;
  // otherwise the usual local port.
  const servedBy = document.querySelector('meta[name="giribio3dviz-service"]')?.getAttribute('content');
  const DEFAULT_SERVICE = servedBy === 'same-origin' ? location.origin : servedBy || 'http://127.0.0.1:8765';
  let viewerRef: ViewerAdapter | null = null; // set once the 3D viewer exists (never, if WebGL2 is missing)
  const panelApi = mountMoleculePanel($('mol-host'), { getViewer: () => viewerRef, numberingUrl: numberingParam === 'off' ? null : (numberingParam ?? DEFAULT_SERVICE) });
  const params = new URLSearchParams(location.search);

  // ---- start screen, command palette, service status: all work without WebGL, and before the 3D view exists
  const serviceUrl = numberingParam === 'off' ? null : (numberingParam ?? DEFAULT_SERVICE);
  let svc: ServiceState = initialServiceState(serviceUrl);
  const isEmbed = root.classList.contains('embed');
  const wantsHome = !isEmbed && !params.has('bridge') && !params.has('pdb') && !params.has('url') && !/[#&](scene|pdb|smiles)=/.test(location.hash);
  const adc = (n: string) => CONJUGATES.find((c) => c.name.startsWith(n))!.smiles;
  const home = createHome({
    host: $('app'),
    recheck: () => services.recheck(),
    services: () => svc,
    openId: (id) => void panelApi.loadPdb(id),
    cards: [
      { id: 'degrader', title: 'Degrader (PROTAC)', what: 'MZ1 holding BRD4 and VHL together: roles, interface, parts in 2D.', run: () => panelApi.loadPdb('5T35') },
      { id: 'glue', title: 'Molecular glue', what: 'CC-885 between cereblon and GSPT1.', run: () => panelApi.loadPdb('5HXB') },
      { id: 'antibody', title: 'Antibody', what: 'Trastuzumab Fab with HER2: CDRs, paratope, liabilities.', needs: 'numbering', run: () => panelApi.loadPdb('1N8Z') },
      { id: 'peptide', title: 'Peptide', what: 'Oxytocin: residues, disulfide, HELM.', run: () => panelApi.showMolecule(PEPTIDES.find((p) => p.name === 'oxytocin')!.smiles, 'oxytocin') },
      { id: 'adc', title: 'Antibody-drug conjugate', what: 'Vedotin split into payload, linker and handle.', run: () => panelApi.showMolecule(adc('vedotin'), 'vedotin') },
      { id: 'alphafold', title: 'AlphaFold model', what: 'Human p53 coloured by prediction confidence.', run: () => panelApi.loadPdb('P04637') },
      { id: 'sar', title: 'Compare compounds', what: 'A table of properties and part sizes for the ChEMBL degraders.', run: () => { panelApi.reveal('sar'); panelApi.trigger('sar-example'); } },
      { id: 'import', title: 'Import a PyMOL or ChimeraX script', what: 'Bring in a view you already made.', run: () => { panelApi.reveal('import'); } },
    ],
  });
  // The local service is probed only when someone looks at the start screen or opens the palette: probing a service that is not
  // running logs a failed request in the browser console, and a page opened straight on a structure should stay quiet.
  // A service that is still starting does not answer at once: the watcher checks again for a while (see watchServices).
  const services = watchServices(serviceUrl, (s) => { svc = s; home.refresh(); });
  const ensureProbe = () => services.start();
  const goHome = () => { home.show(); ensureProbe(); };
  // Hand gestures: the card is built on first use, so the tracker code is not even loaded until someone asks for it.
  let gestureCtl: ReturnType<typeof createGestureControl> | null = null;
  const openGestures = () => {
    gestureCtl ??= createGestureControl({
      host: $('app'),
      move: (d) => viewerRef?.moveCamera(d) ?? false,
      reset: () => viewerRef?.resetCamera(),
      has3d: () => viewerRef !== null,
      viewport: $('viewer'),
      point: (x, y) => viewerRef?.pointAt(x, y) ?? null,
      clearPointer: () => viewerRef?.clearPointer(),
      select: (x, y) => viewerRef?.selectAt(x, y) ?? null,
      commands: () => buildCommands({ panel: panelApi, services: () => svc, goHome, gestures: openGestures, views: views ?? undefined, figure: figure ?? undefined, quality: quality?.api, credits: credits ?? undefined }),
    });
    gestureCtl.open();
  };
  // Views: undo / redo of camera moves and named saved views (attached to the 3D viewer once it exists)
  const views = isEmbed ? null : createViews($('app'));
  const credits = isEmbed ? null : createCredits($('app'));
  // a brief splash with the credits at launch; it never blocks the app (?splash=0 skips it)
  if (!isEmbed && params.get('splash') !== '0') void showSplash($('app'));
  const figure = isEmbed ? null : createFigure($('app'));
  const startLevel = initialQuality(params);
  const quality = isEmbed ? null : createQuality(startLevel);
  const palette = createPalette({
    host: $('app'),
    onOpen: ensureProbe,
    commands: () => buildCommands({ panel: panelApi, services: () => svc, goHome, gestures: openGestures, views: views ?? undefined, figure: figure ?? undefined, quality: quality?.api, credits: credits ?? undefined }),
    fromQuery: (q) => commandsFromQuery(q, { panel: panelApi, services: () => svc, goHome }),
  });
  if (!isEmbed) {
    const top = document.createElement('div');
    top.id = 'topright';
    top.innerHTML = '<button id="home-open" type="button">Home</button><button id="views-menu-open" type="button">Views <span aria-hidden="true">▾</span></button><button id="help-menu-open" type="button">Help <span aria-hidden="true">▾</span></button><button id="cmd-open" type="button" aria-keyshortcuts="Control+K">Find a feature <kbd>Ctrl K</kbd></button>';
    $('app').append(top);
    top.querySelector('#home-open')!.addEventListener('click', goHome);
    // Views menu: saved views and undo, the Figure card, hand gestures and the display quality. The Views and Figure cards share a corner,
    // so opening one closes the other.
    let qualityRow: HTMLElement[] = [];
    if (quality) {
      const row = document.createElement('label');
      row.className = 'qrow';
      const t = document.createElement('span'); t.textContent = 'Display quality';
      row.append(t, quality.element);
      qualityRow = [row];
    }
    createViewsMenu($('app'), top.querySelector<HTMLButtonElement>('#views-menu-open')!, [
      { id: 'views-open', label: 'Saved views and undo', hint: 'Ctrl+Z', run: () => { figure?.close(); views?.open(); } },
      { id: 'figure-open', label: 'Figure', hint: 'large picture', run: () => { views?.close(); figure?.open(); } },
      { id: 'gesture-open', label: 'Hand gestures', hint: 'camera', run: openGestures },
    ], qualityRow);
    createViewsMenu($('app'), top.querySelector<HTMLButtonElement>('#help-menu-open')!, [
      { id: 'help-credits', label: 'About and credits', hint: 'people, software, data', run: () => credits?.open('about') },
      { id: 'help-keys', label: 'Keyboard shortcuts', run: () => credits?.open('shortcuts') },
      { id: 'help-home', label: 'Start screen', hint: 'examples, services', run: goHome },
    ], [], { id: 'help-menu', label: 'Help' });
    top.querySelector('#cmd-open')!.addEventListener('click', () => palette.open());
  }
  if (wantsHome) goHome();
  if (!isEmbed && params.get('gestures') === '1') openGestures(); // opens the card only; the camera still waits for a click
  // anything that opens a structure or a molecule closes the start screen
  new MutationObserver(() => {
    const p = $('mol-panel');
    if (home.isVisible() && (p.dataset.complex !== 'none' || p.dataset.state === 'ready' || p.dataset.state === 'loading')) home.hide();
  }).observe($('mol-panel'), { attributes: true, attributeFilter: ['data-complex', 'data-state'] });
  (window as unknown as { __vizuUi?: unknown }).__vizuUi = { home, palette, services: () => svc };

  const override = params.get('tier') as TierId | null; // ?tier=T1 to force a tier
  const profile = await detectRenderProfile(override ?? undefined);
  root.dataset.vizuTier = profile.tier;

  // Status: a small chip ("T2 · Quality: Auto") over the canvas; the graphics details open on click instead of covering the view.
  const status = $('status');
  const chip = document.createElement('button');
  chip.type = 'button'; chip.id = 'status-chip'; chip.setAttribute('aria-expanded', 'false');
  const detail = document.createElement('span');
  detail.id = 'status-detail'; detail.hidden = true;
  status.replaceChildren(chip, detail);
  chip.addEventListener('click', () => { detail.hidden = !detail.hidden; chip.setAttribute('aria-expanded', String(!detail.hidden)); });
  const LEVEL_NAME: Record<string, string> = { auto: 'Auto', low: 'Low', medium: 'Medium', high: 'High' };
  const render = (extra = '') => {
    const v = viewerRef;
    const lowered = !!v && v.qualityLevel === 'auto' && v.degradeLevel > 0;
    chip.textContent = `${profile.tier} · Quality: ${LEVEL_NAME[v?.qualityLevel ?? startLevel] ?? 'Auto'}${lowered ? (v!.showingStillQuality ? ' · sharp when still' : ' · lowered while moving') : ''}`;
    detail.textContent = ` · ${profile.capabilities.gpuRenderer}${extra} · ${profile.reasons.join('; ')}`;
    status.title = `${profile.tier} · ${profile.capabilities.gpuRenderer}${extra} · ${profile.reasons.join('; ')}`;
  };
  render();

  const banner = (msg: string) => {
    const b = $('banner');
    b.style.display = 'block';
    b.textContent = msg;
  };

  // No WebGL2 at all: cannot draw 3D. Degrade to an explanatory page rather than a blank canvas.
  // (Server-side rendering and static stills are the planned fallbacks; see plan, section 4.)
  if (!profile.capabilities.webgl2 && !override) {
    banner('3D rendering is unavailable on this device (WebGL2 not supported). A server-rendered view is not configured.');
    setState('fallback');
    // Fallback 3: ask the local service for one rendered picture of the same view (not interactive).
    if (numberingParam !== 'off') {
      const shown = await showServerStill($('viewer'), numberingParam ?? DEFAULT_SERVICE, params);
      if (shown) banner('3D rendering is unavailable on this device (WebGL2 not supported). Showing a picture rendered by the service; it cannot be rotated.');
    }
    return;
  }
  if (profile.tier === 'T0') banner('No hardware 3D acceleration detected: running in reduced-quality mode.');

  const viewer = await ViewerAdapter.create($('viewer'), profile, { governor: params.get('gov') !== '0', level: startLevel }); // ?gov=0 disables adaptation (tests)
  viewerRef = viewer;
  quality?.api.attach(viewer);
  views?.attach(viewer);
  figure?.attach(viewer);
  (window as unknown as { __vizu?: ViewerAdapter }).__vizu = viewer; // test/debug handle
  viewer.onQualityChange = (q) => render(` · adapted (res ${q.resolutionScale}, ssao ${q.ssao})`);
  render();
  const pdbId = params.get('pdb') ?? /[#&]pdb=([^&]+)/.exec(location.hash)?.[1] ?? null;
  // A share link (#scene=...) wins over ?pdb= and ?url=. The fragment never leaves the browser.
  let scene = null;
  try {
    scene = await sceneFromUrl(location.href);
  } catch (e) {
    banner(`This scene link could not be opened: ${e instanceof Error ? e.message : e}`);
  }
  if (scene) {
    document.title = scene.meta.title ? `${scene.meta.title} · GiriBio3DViz` : 'GiriBio3DViz';
    root.dataset.vizuScene = scene.meta.title ?? 'untitled';
    if (scene.structures.some((s) => s.source.type === 'pdb-id' || s.source.type === 'alphafold')) {
      // A PDB-ID scene goes through the structure panel: it knows ligands, selections and the camera.
      const problems = await panelApi.applyScene(scene);
      root.dataset.vizuSceneLoaded = '1';
      if (problems.length) banner(`Opened with limits: ${problems.join('; ')}`);
    } else {
      const report = await viewer.applyScene(scene);
      root.dataset.vizuSceneLoaded = String(report.loaded.length);
      if (report.skipped.length) {
        banner(`Opened with limits: ${report.skipped.map((s) => `${s.path} (${s.reason})`).join('; ')}`);
      }
    }
  } else if (pdbId) {
    // ?pdb=5T35 or #pdb=5T35: open that entry (errors are shown in the panel, not thrown)
    await panelApi.loadPdb(pdbId);
  } else if (!wantsHome && (!params.has('bridge') || params.has('url'))) {
    // (a viewer driven through the bridge starts empty: the embedding page decides what to load)
    const url = params.get('url') ?? 'https://files.rcsb.org/download/1CBS.cif';
    await viewer.loadStructureFromUrl(url, /\.(pdb|ent)(\?|$)/i.test(url) ? 'pdb' : 'mmcif');
  }
  const bridge = startBridge({ panel: panelApi, screenshot: () => viewer.screenshotPng() });
  setState('ready');
  bridge?.ready();
}

main().catch((e) => {
  console.error(e);
  setState('error');
  $('status').textContent = `Error: ${e instanceof Error ? e.message : e}`;
});
