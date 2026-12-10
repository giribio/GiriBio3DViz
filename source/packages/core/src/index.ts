// The ONLY package allowed to import `molstar`. Everything else talks to ViewerAdapter.
import { applyDeltas, type Deltas } from '@vizu/gestures';
import { createPluginUI } from 'molstar/lib/mol-plugin-ui';
import { renderReact18 } from 'molstar/lib/mol-plugin-ui/react18';
import { DefaultPluginUISpec } from 'molstar/lib/mol-plugin-ui/spec';
import { PluginConfig } from 'molstar/lib/mol-plugin/config';
import type { PluginUIContext } from 'molstar/lib/mol-plugin-ui/context';
import { lociLabel } from 'molstar/lib/mol-theme/label';
import { Loci } from 'molstar/lib/mol-model/loci';
import { Vec2 } from 'molstar/lib/mol-math/linear-algebra';
import { PostprocessingParams } from 'molstar/lib/mol-canvas3d/passes/postprocessing';
import { ParamDefinition as PD } from 'molstar/lib/mol-util/param-definition';
import { Color } from 'molstar/lib/mol-util/color';
import type { Scene } from '@vizu/scene';
import { figureSize, QUALITY_PASSES, type FigureOptions } from './figure';
import { showMolecule, type MoleculePart, type MoleculeView } from './molecule';
import { ComplexView } from './complex';
import { effectivePixelRatio, FrameGovernor, qualityForLevel, type QualityLevel, type QualitySettings, type RenderProfile } from '@vizu/render-profile';

// Mapped params: `map(name)` returns a Group param whose `.params` hold the
// defaults for that variant (e.g. fxaa's edge thresholds). Passing the Group
// itself to getDefaultValues yields {} and leaves shader defines undefined.
type Mapped = { map(name: string): { params?: PD.Params } };
const on = (p: unknown, name: string) => {
  const group = (p as Mapped).map(name);
  return { name, params: group.params ? PD.getDefaultValues(group.params) : {} };
};
const off = { name: 'off', params: {} };

export interface SceneApplyReport {
  loaded: string[];
  skipped: { path: string; reason: string }[];
}

/** A camera position, small enough to store and share. */
export interface CameraView { position: [number, number, number]; target: [number, number, number]; up: [number, number, number]; radius: number }

export class ViewerAdapter {
  private plugin!: PluginUIContext;
  private governor?: FrameGovernor;
  private lastFrame = 0;
  private raf = 0;
  profile!: RenderProfile;
  onQualityChange?: (q: QualitySettings) => void;

  /** Number of governor degrade steps currently applied (0 = full tier quality). */
  get degradeLevel(): number { return this.governor?.degradeLevel ?? 0; }
  /** Settings the viewer is rendering with right now (after tier + governor). */
  get activeQuality(): QualitySettings { return this.current; }
  private current!: QualitySettings;

  static async create(
    target: HTMLElement,
    profile: RenderProfile,
    opts: { governor?: boolean; level?: QualityLevel } = {},
  ): Promise<ViewerAdapter> {
    const v = new ViewerAdapter();
    v.profile = profile;
    const spec = DefaultPluginUISpec();
    v.plugin = await createPluginUI({
      target,
      render: renderReact18,
      spec: {
        ...spec,
        config: [
          ...(spec.config ?? []),
          [PluginConfig.General.PixelScale, Math.min(profile.capabilities.devicePixelRatio, profile.quality.maxDevicePixelRatio)],
          [PluginConfig.General.PreferWebGl1, false],
        ],
      },
    });
    v.governorAllowed = opts.governor !== false;
    v.level = opts.level ?? 'auto';
    v.applyQuality(qualityForLevel(v.level, profile.quality));
    v.watchContextLoss(target);
    v.watchPixelRatio();
    if (v.governorAllowed && v.level === 'auto') v.startGovernor();
    return v;
  }

  private governorAllowed = true;
  private level: QualityLevel = 'auto';
  /** the display quality chosen by the person: 'auto' follows the hardware and the frame governor, the rest are fixed */
  get qualityLevel(): QualityLevel { return this.level; }

  /** Choose the display quality. A fixed level stops the frame governor so the picture does not get softer under load. */
  setQualityLevel(level: QualityLevel) {
    this.level = level;
    this.stopGovernor();
    this.applyQuality(qualityForLevel(level, this.profile.quality));
    if (level === 'auto' && this.governorAllowed) this.startGovernor();
    this.onQualityChange?.(this.current);
  }

  /** drawing-buffer pixels per CSS pixel right now */
  get pixelRatio(): number { return effectivePixelRatio(this.current, window.devicePixelRatio); }

  applyQuality(q: QualitySettings) {
    this.current = q;
    this.applyQualityNow(q);
  }

  /** draw with these settings without making them the governed ones (used for the still, full-quality picture) */
  private applyQualityNow(q: QualitySettings) {
    const c3d = this.plugin.canvas3d;
    if (!c3d) return;
    const aa = q.antialias === 'none' ? off
      : on(PostprocessingParams.antialiasing, q.antialias === 'msaa' ? 'smaa' : q.antialias);
    // Resolution lives on the Canvas3DContext, not on Canvas3D props (which ignore it). In 'native' mode pixelScale multiplies the
    // screen's own pixel density (measured: 2x screen, scale 1 gives 2 buffer pixels per CSS pixel). The 'scaled' mode divides by the
    // density instead, which drew a 2x screen at half its own sharpness (blurry). So ask for the wanted ratio divided by the density.
    const dpr = window.devicePixelRatio > 0 ? window.devicePixelRatio : 1;
    this.plugin.canvas3dContext?.setProps({ resolutionMode: 'native', pixelScale: Math.min(2, Math.max(0.1, effectivePixelRatio(q, dpr) / dpr)) });
    c3d.setProps({
      postprocessing: {
        occlusion: q.ssao ? on(PostprocessingParams.occlusion, 'on') : off,
        shadow: q.shadows ? on(PostprocessingParams.shadow, 'on') : off,
        outline: q.outline ? on(PostprocessingParams.outline, 'on') : off,
        antialiasing: aa,
      },
    } as never);
  }

  /** Adaptive governor: measures real frame times and degrades/recovers quality. */
  private stopGovernor() {
    this.stillFull = false;
    cancelAnimationFrame(this.raf);
    this.governor = undefined;
    this.lastFrame = 0;
  }

  /** the screen's pixel density changes when the page is zoomed or moved to another monitor */
  private watchPixelRatio() {
    let last = window.devicePixelRatio;
    window.addEventListener('resize', () => {
      if (window.devicePixelRatio !== last) { last = window.devicePixelRatio; this.applyQuality(this.current); }
    });
  }

  /** true while the full-quality picture is shown because the camera has been still (Auto only) */
  private stillFull = false;
  /** the picture is at full quality now, although the governor has lowered it for movement */
  get showingStillQuality(): boolean { return this.stillFull; }

  private startGovernor() {
    this.governor = new FrameGovernor(this.profile.quality);
    let lastKey = '', lastMove = performance.now();
    const tick = (t: number) => {
      if (this.lastFrame && !document.hidden) {
        const next = this.governor!.recordFrame(t - this.lastFrame);
        if (next) { this.applyQuality(next); this.stillFull = false; this.onQualityChange?.(next); }
      }
      this.lastFrame = t;
      // Lowered quality is only needed while the view moves: once the camera has been still for a moment, draw it once at the
      // tier's full quality (sharp for reading and pictures); the first movement goes back to the lowered settings.
      const s = this.plugin.canvas3d?.camera.state;
      if (s) {
        const key = `${s.position.join()}|${s.target.join()}|${s.up.join()}|${s.radius}`;
        if (key !== lastKey) {
          lastKey = key; lastMove = t;
          if (this.stillFull) { this.stillFull = false; this.applyQualityNow(this.current); this.onQualityChange?.(this.current); }
        } else if (!this.stillFull && (this.governor?.degradeLevel ?? 0) > 0 && t - lastMove > 700) {
          this.stillFull = true;
          this.applyQualityNow(this.profile.quality);
          this.onQualityChange?.(this.current);
        }
      }
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  /** Context loss: the loaded state lives in Mol*'s state tree, so rebuild the canvas. */
  private watchContextLoss(target: HTMLElement) {
    const canvas = target.querySelector('canvas');
    canvas?.addEventListener('webglcontextlost', (e) => e.preventDefault());
    canvas?.addEventListener('webglcontextrestored', () => this.plugin.canvas3d?.requestDraw());
  }

  async loadStructureFromUrl(url: string, format: 'mmcif' | 'pdb' = 'mmcif') {
    const data = await this.plugin.builders.data.download({ url }, { state: { isGhost: true } });
    const traj = await this.plugin.builders.structure.parseTrajectory(data, format);
    await this.plugin.builders.structure.hierarchy.applyPreset(traj, 'default');
  }

  /**
   * Open a scene. Today this applies structures only; representations,
   * selections, parts and camera need the `select` package (not built yet) and
   * are listed in `skipped` so callers/UI never imply they were applied.
   */
  async applyScene(scene: Scene): Promise<SceneApplyReport> {
    const report: SceneApplyReport = { loaded: [], skipped: [] };
    for (const s of scene.structures) {
      try {
        const src = s.source;
        if (src.type === 'alphafold') {
          report.skipped.push({ path: `structures[${s.id}]`, reason: 'AlphaFold models open through the structure panel (loadAlphaFold)' });
          continue;
        }
        let data;
        let format: 'mmcif' | 'pdb' | 'sdf' | 'mol2' = 'mmcif';
        if (src.type === 'inline') {
          data = await this.plugin.builders.data.rawData({ data: src.data, label: s.label ?? s.id });
          format = src.format === 'pdb' || src.format === 'sdf' ? src.format : 'mmcif';
        } else {
          const url = src.type === 'pdb-id' ? `https://files.rcsb.org/download/${src.id.toUpperCase()}.cif` : src.url;
          const fmt = src.type === 'url' ? src.format : 'mmcif';
          data = await this.plugin.builders.data.download({ url, isBinary: fmt === 'bcif' }, { state: { isGhost: true } });
          format = fmt === 'bcif' ? 'mmcif' : fmt;
        }
        const traj = await this.plugin.builders.structure.parseTrajectory(data, format);
        await this.plugin.builders.structure.hierarchy.applyPreset(traj, 'default');
        report.loaded.push(s.id);
      } catch (e) {
        report.skipped.push({ path: `structures[${s.id}]`, reason: `failed to load: ${e instanceof Error ? e.message : e}` });
      }
    }
    const pending = (n: number, what: string) => n && report.skipped.push({ path: what, reason: 'not applied yet (needs selection engine)' });
    pending(scene.representations.length, 'representations');
    pending(scene.parts.length, 'parts');
    if (scene.camera) report.skipped.push({ path: 'camera', reason: 'not applied yet' });
    return report;
  }

  /**
   * Replace the scene with a molfile/SDF (3D coordinates) coloured by part. Atom i of the file is atom
   * i in RDKit; call `view.check(symbols)` to verify that before linking anything to it.
   */
  showMolecule(molfile: string, parts: MoleculePart[], label: string): Promise<MoleculeView> {
    return showMolecule(this.plugin, molfile, parts, label);
  }

  /** Load a PDB entry by ID from RCSB and show it (chains by role/colour, ligands as sticks). */
  loadComplex(pdbId: string, modelIndex = 0): Promise<ComplexView> {
    return ComplexView.load(this.plugin, pdbId, modelIndex);
  }

  /** Load a predicted model from the AlphaFold Database by UniProt accession (pLDDT colouring on by default). */
  loadAlphaFold(accession: string): Promise<ComplexView> {
    return ComplexView.loadAlphaFold(this.plugin, accession);
  }

  /**
   * Move the camera by one frame of gesture deltas (rotate / zoom / roll / pan). The molecule appears to move, so the camera moves the
   * other way; see @vizu/gestures `applyDeltas`. No animation: it is called every video frame.
   */
  moveCamera(d: Deltas): boolean {
    const c3d = this.plugin.canvas3d;
    if (!c3d) return false;
    const snap = c3d.camera.getSnapshot();
    const el = this.plugin.canvas3dContext?.canvas;
    const next = applyDeltas(
      { position: [...snap.position] as [number, number, number], target: [...snap.target] as [number, number, number], up: [...snap.up] as [number, number, number] },
      d,
      { fov: (snap.fov * 180) / Math.PI, viewAspect: el && el.clientHeight ? el.clientWidth / el.clientHeight : 1.5, minDistance: 1, maxDistance: Math.max(1, snap.radius) * 40 },
    );
    c3d.camera.setState({ position: next.position as never, target: next.target as never, up: next.up as never }, 0);
    c3d.requestDraw();
    return true;
  }

  /**
   * Back to the standard view: the whole structure, upright, looking down the z axis. Mol*'s own reset keeps the current viewing
   * direction (it only refits the distance), so a molecule that has been turned would stay turned.
   */
  resetCamera() {
    const c3d = this.plugin.canvas3d;
    const sphere = c3d?.boundingSphere;
    if (!c3d || !sphere || !(sphere.radius > 0)) { this.plugin.managers.camera.reset(undefined, 250); return; }
    const snapshot = c3d.camera.getFocus(sphere.center, sphere.radius, [0, 1, 0] as never, [0, 0, -1] as never);
    this.plugin.managers.camera.reset(snapshot, 250);
  }

  /** Where the camera is now, in a form that can be stored and put back with `setView`. */
  getView(): CameraView | null {
    const c3d = this.plugin.canvas3d;
    if (!c3d) return null;
    const s = c3d.camera.getSnapshot();
    const v3 = (a: ArrayLike<number>): [number, number, number] => [a[0] ?? 0, a[1] ?? 0, a[2] ?? 0];
    return { position: v3(s.position), target: v3(s.target), up: v3(s.up), radius: s.radius };
  }

  /** Fly the camera to a stored view (`ms` = 0 jumps). */
  setView(v: CameraView, ms = 350): boolean {
    const c3d = this.plugin.canvas3d;
    if (!c3d) return false;
    c3d.camera.setState({ position: v.position as never, target: v.target as never, up: v.up as never, radius: v.radius }, ms);
    c3d.requestDraw();
    return true;
  }

  /**
   * Call `cb` with the new view each time the camera has been still for `quietMs` after moving (mouse, hands, or a stored view
   * arriving). One call per movement, not one per frame. Returns the function that stops it.
   */
  onViewSettled(cb: (v: CameraView) => void, quietMs = 500): () => void {
    const c3d = this.plugin.canvas3d;
    if (!c3d) return () => {};
    let timer: ReturnType<typeof setTimeout> | undefined;
    const sub = c3d.camera.stateChanged.subscribe(() => {
      clearTimeout(timer);
      timer = setTimeout(() => { const v = this.getView(); if (v) cb(v); }, quietMs);
    });
    return () => { clearTimeout(timer); sub.unsubscribe(); };
  }

  /** Names the structure on screen (entry id and atom count), so a stored view is only offered for the structure it was made on. */
  structureKey(): string | null {
    const s = this.plugin.managers.structure.hierarchy.current.structures[0]?.cell.obj?.data;
    return s ? `${s.model.entryId || s.model.label}:${s.elementCount}` : null;
  }

  /** What is under a point of the 3D view (fx, fy as fractions of its width and height)? Returns the loci and a short label, or null. */
  private pick(fx: number, fy: number) {
    const c3d = this.plugin.canvas3d;
    const el = this.plugin.canvas3dContext?.canvas;
    if (!c3d || !el || !el.clientWidth) return null;
    // Mol* wants CSS pixels from the canvas corner (it applies its own resolution scale), exactly as its mouse handling passes them
    const hit = c3d.identify(Vec2.create(Math.round(fx * el.clientWidth), Math.round(fy * el.clientHeight)));
    const found = hit ? c3d.getLoci(hit.id) : undefined;
    const loci = found?.loci;
    if (!found || !loci || Loci.isEmpty(loci)) return null;
    return { repr: found.repr, loci, label: lociLabel(loci, { condensed: true }).replace(/<[^>]*>/g, '').trim() };
  }

  /** Highlight what is under the point (as hovering would). Returns its label, or null when nothing is there. */
  pointAt(fx: number, fy: number): string | null {
    const hit = this.pick(fx, fy);
    if (!hit) { this.plugin.managers.interactivity.lociHighlights.clearHighlights(); return null; }
    this.plugin.managers.interactivity.lociHighlights.highlightOnly({ repr: hit.repr, loci: hit.loci });
    return hit.label;
  }

  clearPointer() { this.plugin.managers.interactivity.lociHighlights.clearHighlights(); }

  /** Select what is under the point (replacing the selection). Returns its label, or null when nothing is there. */
  selectAt(fx: number, fy: number): string | null {
    const hit = this.pick(fx, fy);
    if (!hit) return null;
    this.plugin.managers.structure.selection.fromLoci('set', hit.loci);
    return hit.label;
  }

  /** PNG of the current 3D view as a data URI (what is on screen, at the current size). */
  async screenshotPng(): Promise<string> {
    const shot = this.plugin.helpers.viewportScreenshot;
    if (!shot) throw new Error('Image export is not available in this view');
    return shot.getImageDataUri();
  }

  /**
   * A figure: the current 3D view at a larger size, with a chosen background and extra lighting passes. Settings of the
   * screenshot helper and the scene background are put back afterwards, even when it fails.
   */
  async figurePng(o: FigureOptions): Promise<{ dataUri: string; width: number; height: number; clamped: boolean }> {
    const shot = this.plugin.helpers.viewportScreenshot;
    const c3d = this.plugin.canvas3d;
    if (!shot || !c3d) throw new Error('Image export is not available in this view');
    const gl = c3d.webgl.gl;
    const maxSide = Math.floor(Math.min(c3d.webgl.maxRenderbufferSize, c3d.webgl.maxTextureSize) / 2);
    const size = figureSize(gl.drawingBufferWidth, gl.drawingBufferHeight, o.scale, maxSide);
    const before = shot.behaviors.values.value;
    const bg = c3d.props.renderer.backgroundColor;
    try {
      shot.behaviors.values.next({
        ...before,
        transparent: o.background === 'transparent',
        format: { name: 'png', params: {} },
        resolution: { name: 'custom', params: { width: size.width, height: size.height } },
        illumination: { ...before.illumination, extraIterations: QUALITY_PASSES[o.quality] },
      });
      if (o.background === 'white') c3d.setProps({ renderer: { backgroundColor: Color(0xffffff) } });
      const dataUri = await shot.getImageDataUri();
      return { dataUri, ...size };
    } finally {
      shot.behaviors.values.next(before);
      if (o.background === 'white') c3d.setProps({ renderer: { backgroundColor: bg } });
    }
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.plugin.dispose();
  }
}

export { DEFAULT_FIGURE, FIGURE_SCALES, cleanFigureOptions, figureFileName, figureSize, type FigureBackground, type FigureOptions, type FigureQuality } from './figure';
export { placeLabels, type OverlayLabel } from './label-overlay';
export { MoleculeView, type MoleculePart, type MoleculeLinkCheck } from './molecule';
export { PLDDT_BANDS, bandFractions, bandIndex, bandRuns, parseAlphaFoldId, type ConfidenceBand, type ResidueConfidence } from './confidence';

export { ComplexView, PdbLoadError, LIGAND_CARBON, POCKET_CARBON, type InteractionLine, type AtomLabel, isPdbId, ROLE_COLORS, type ChainInfo, type ChainKind, type ComplexSummary, type LigandData, type PaintOptions, type ExtraRep, type PolymerSequence, type PdbLoadErrorCode } from './complex';
