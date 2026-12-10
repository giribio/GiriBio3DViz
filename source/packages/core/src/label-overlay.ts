/**
 * Labels drawn as HTML over the 3D canvas, so they stay the same readable size at any depth (3D text grows when near the camera
 * and shrinks to nothing far away). Each frame the anchor points are projected to the screen; residue names are placed first,
 * then distances, and a label that would overlap one already placed is hidden, so nothing is ever drawn on top of another label.
 */
import type { PluginUIContext } from 'molstar/lib/mol-plugin-ui/context';
import { Vec3, Vec4 } from 'molstar/lib/mol-math/linear-algebra';

export interface OverlayLabel {
  pos: [number, number, number];
  text: string;
  kind: 'residue' | 'distance';
  /** CSS colour of the border (the interaction's colour for a distance) */
  color?: string;
}

export interface Rect { x: number; y: number; w: number; h: number }
const overlaps = (a: Rect, b: Rect, pad = 2) => a.x < b.x + b.w + pad && b.x < a.x + a.w + pad && a.y < b.y + b.h + pad && b.y < a.y + a.h + pad;

/** Which labels can be shown without overlapping, earlier ones first (pure, for tests). */
export function placeLabels(boxes: (Rect | null)[]): boolean[] {
  const placed: Rect[] = [];
  return boxes.map((b) => {
    if (!b) return false;
    if (placed.some((p) => overlaps(p, b))) return false;
    placed.push(b);
    return true;
  });
}

export class LabelOverlay {
  private root: HTMLDivElement;
  private items: { label: OverlayLabel; el: HTMLDivElement }[] = [];
  private sub?: { unsubscribe(): void };
  private queued = false;
  private readonly tmp = Vec4();
  private readonly p = Vec3();

  constructor(private plugin: PluginUIContext) {
    this.root = document.createElement('div');
    this.root.className = 'vz-labels';
    this.root.setAttribute('aria-hidden', 'true'); // the same facts are listed in the sidebar
    const canvas = plugin.canvas3d?.webgl.gl.canvas as HTMLCanvasElement | undefined;
    (canvas?.parentElement ?? document.body).append(this.root);
  }

  set(labels: OverlayLabel[]) {
    this.root.replaceChildren();
    this.items = labels.map((label) => {
      const el = document.createElement('div');
      el.className = `vz-label vz-${label.kind}`;
      el.dataset.kind = label.kind;
      el.textContent = label.text;
      if (label.color) el.style.borderColor = label.color;
      this.root.append(el);
      return { label, el };
    });
    // residue names win over distances; among distances the shortest (strongest) win
    this.items.sort((a, b) => (a.label.kind === b.label.kind ? 0 : a.label.kind === 'residue' ? -1 : 1));
    this.sub ??= this.plugin.canvas3d?.didDraw.subscribe(() => this.schedule());
    this.schedule();
  }

  clear() { this.set([]); }

  dispose() { this.sub?.unsubscribe(); this.root.remove(); }

  private schedule() {
    if (this.queued) return;
    this.queued = true;
    requestAnimationFrame(() => { this.queued = false; this.layout(); });
  }

  private layout() {
    const c3d = this.plugin.canvas3d;
    if (!c3d || !this.items.length) return;
    const canvas = c3d.webgl.gl.canvas as HTMLCanvasElement;
    const css = canvas.getBoundingClientRect();
    const host = this.root.parentElement!.getBoundingClientRect();
    const sx = css.width / (canvas.width || 1), sy = css.height / (canvas.height || 1);
    const boxes = this.items.map(({ label, el }) => {
      Vec3.set(this.p, label.pos[0], label.pos[1], label.pos[2]);
      c3d.camera.project(this.tmp, this.p);
      const [px, py, pz, pw] = [this.tmp[0]!, this.tmp[1]!, this.tmp[2]!, this.tmp[3]!];
      if (pw <= 0 || pz < 0 || pz > 1) return null; // behind the camera or clipped
      const x = px * sx + (css.left - host.left);
      const y = css.height - py * sy + (css.top - host.top);
      if (x < 0 || y < 0 || x > css.width || y > css.height) return null;
      const w = el.offsetWidth || 40, h = el.offsetHeight || 18;
      // residue names sit just above their point, distances are centred on the line
      return label.kind === 'residue' ? { x: x - w / 2, y: y - h - 6, w, h } : { x: x - w / 2, y: y - h / 2, w, h };
    });
    const show = placeLabels(boxes);
    this.items.forEach(({ el }, i) => {
      const b = boxes[i];
      // visibility (not display) so a hidden label can still be measured next frame
      el.style.visibility = show[i] ? 'visible' : 'hidden';
      el.dataset.shown = String(!!show[i]);
      if (show[i] && b) el.style.transform = `translate(${Math.round(b.x)}px, ${Math.round(b.y)}px)`;
    });
  }
}
