/**
 * Scripting bridge: lets a page that embeds the viewer (a Jupyter notebook, a slide, a dashboard) drive it with
 * window.postMessage and read back results.
 *
 * Off unless the viewer's URL names the one origin it should talk to: `?bridge=https://notebook.example` (or
 * `?bridge=self` for the same origin). Only messages that come from that origin AND from the embedding window
 * (window.parent) are acted on, and replies are posted to that origin only, never "*". A scene or an expression sent
 * through the bridge is handled exactly like one typed or opened by a person; nothing here can run code.
 *
 * Request:  { vizu: 1, id, cmd, args? }       Response: { vizu: 1, id, ok: true, result } | { vizu: 1, id, ok: false, error }
 * Event:    { vizu: 1, event, data }          (currently: "ready")
 */
import type { Scene } from '@vizu/scene';
import { validateScene } from '@vizu/scene';
import type { PanelApi } from './panel';

export const BRIDGE_VERSION = 1;

export interface BridgeHost {
  panel: PanelApi;
  /** PNG data URI of the 3D view */
  screenshot: () => Promise<string>;
}

type Handler = (args: Record<string, unknown>) => Promise<unknown> | unknown;

const str = (v: unknown, what: string): string => { if (typeof v !== 'string' || !v) throw new Error(`${what} must be a non-empty string`); return v; };

const TYPES = new Set(['ball-and-stick', 'spacefill', 'molecular-surface', 'cartoon']);
const NAMED_COLORS: Record<string, number> = { red: 0xd55e00, orange: 0xe69f00, yellow: 0xf0e442, green: 0x009e73, skyblue: 0x56b4e9, blue: 0x0072b2, purple: 0xcc79a7 };

/** "#rrggbb", a colour name from the viewer's colour-blind-safe set, or "element" */
function parseColor(v: unknown): number | 'element' {
  if (v === undefined || v === 'element') return 'element';
  const t = str(v, 'color').toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(t)) return parseInt(t.slice(1), 16);
  const n = NAMED_COLORS[t.replace(/[\s_-]/g, '')];
  if (n === undefined) throw new Error(`unknown colour "${v}" (use #rrggbb, element, or one of ${Object.keys(NAMED_COLORS).join(', ')})`);
  return n;
}

export function startBridge(host: BridgeHost): { ready: () => void; stop: () => void } | null {
  const param = new URLSearchParams(location.search).get('bridge');
  if (!param) return null;
  let origin: string;
  if (param === 'self') origin = location.origin;
  else {
    try { const u = new URL(param); if (u.origin === 'null' || !/^https?:$/.test(u.protocol)) throw new Error(); origin = u.origin; } catch { console.warn('vizu bridge: ?bridge= must be an http(s) origin or "self"; the bridge stays off'); return null; }
  }
  if (window.parent === window) { console.warn('vizu bridge: the viewer is not embedded, so there is nobody to talk to'); return null; }

  const handlers: Record<string, Handler> = {
    ping: () => ({ version: BRIDGE_VERSION, commands: Object.keys(handlers) }),
    state: () => host.panel.state(),
    load: async (a) => { await host.panel.loadPdb(str(a.id, 'id')); return host.panel.state(); },
    'scene.apply': async (a) => {
      const scene = a.scene as Scene;
      const issues = validateScene(scene);
      if (issues.length) throw new Error(`scene is not valid: ${issues.slice(0, 3).map((i) => `${i.path} ${i.message}`).join('; ')}`);
      const problems = await host.panel.applyScene(scene);
      return { problems, state: host.panel.state() };
    },
    'scene.get': () => host.panel.scene(),
    select: (a) => host.panel.select(typeof a.expr === 'string' ? a.expr : ''),
    style: async (a) => {
      const type = typeof a.type === 'string' ? a.type : 'ball-and-stick';
      if (!TYPES.has(type)) throw new Error(`type must be one of ${[...TYPES].join(', ')}`);
      return { problems: await host.panel.style({ expr: str(a.expr, 'expr'), type: type as 'cartoon', color: parseColor(a.color) }) };
    },
    'style.clear': async () => { await host.panel.clearStyles(); return {}; },
    ligand: async (a) => { await host.panel.focusLigand(str(a.id, 'id')); return host.panel.state(); },
    screenshot: async () => ({ png: await host.screenshot() }),
  };

  const post = (msg: Record<string, unknown>) => window.parent.postMessage({ vizu: BRIDGE_VERSION, ...msg }, origin);

  const onMessage = async (e: MessageEvent) => {
    if (e.origin !== origin || e.source !== window.parent) return;
    const m = e.data as { vizu?: number; id?: unknown; cmd?: unknown; args?: unknown } | null;
    if (!m || typeof m !== 'object' || m.vizu !== BRIDGE_VERSION || typeof m.id !== 'string' || typeof m.cmd !== 'string') return;
    const fn = Object.prototype.hasOwnProperty.call(handlers, m.cmd) ? handlers[m.cmd] : undefined;
    if (!fn) return post({ id: m.id, ok: false, error: `unknown command "${m.cmd}" (available: ${Object.keys(handlers).join(', ')})` });
    try {
      const args = m.args && typeof m.args === 'object' && !Array.isArray(m.args) ? (m.args as Record<string, unknown>) : {};
      post({ id: m.id, ok: true, result: await fn(args) });
    } catch (err) {
      post({ id: m.id, ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  };
  window.addEventListener('message', onMessage);
  return {
    ready: () => post({ event: 'ready', data: { version: BRIDGE_VERSION } }),
    stop: () => window.removeEventListener('message', onMessage),
  };
}
