/**
 * The sidebar as collapsible blocks: each topic is a card with a title and a one-line summary on its header, as in Mol*, iCn3D
 * and PDBe. A block with nothing to show yet (no ligand chosen, no structure loaded) is hidden, so the sidebar only ever lists what
 * applies. Which blocks are open is remembered in this browser (`vizu.blocks`); `{"all": true}` there keeps every block open.
 */
export interface BlockSpec {
  id: string;
  title: string;
  body: HTMLElement[];
  /** the one line shown on the header; recomputed whenever the sidebar changes */
  summary?: () => string;
  /** open the first time (before the person has chosen) */
  defaultOpen?: boolean;
  /** when it applies; default: some part of its body is shown and has something in it */
  visible?: () => boolean;
}

export interface Blocks {
  elements: HTMLDetailsElement[];
  /** re-read the summaries and which blocks apply (runs by itself when the sidebar changes) */
  sync(): void;
  /** open the block that holds this element (and any block it is nested in) */
  openContaining(el: Element): void;
  open(id: string): void;
  /** fold a block unless the person has chosen how it should be (used to tidy away "Open" once a structure is loaded) */
  foldIfUnchosen(id: string): void;
  foldAll(): void;
}

const KEY = 'vizu.blocks';

function readState(): Record<string, boolean> & { all?: boolean } {
  try { const v = JSON.parse(window.localStorage.getItem(KEY) ?? '{}'); return v && typeof v === 'object' ? v : {}; } catch { return {}; }
}
function writeState(s: Record<string, boolean>) { try { window.localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* kept for this visit only */ } }

const hasContent = (el: HTMLElement) => !el.hidden && (!!el.textContent?.trim() || !!el.querySelector('svg, input, button, select, canvas'));

export function createBlocks(specs: BlockSpec[], observe: HTMLElement): Blocks {
  const saved = readState();
  // The last open/closed state we know of. A browser also fires 'toggle' for blocks that start open, and code opens blocks too
  // (a command, a link, tidying away Open): neither of those is the person's own choice, so only a real difference is stored.
  const known = new Map<string, boolean>();
  const parts = new Map<string, { el: HTMLDetailsElement; sum: HTMLElement; spec: BlockSpec }>();
  const elements: HTMLDetailsElement[] = [];

  for (const spec of specs) {
    const el = document.createElement('details');
    el.className = 'blk';
    el.dataset.block = spec.id;
    el.open = saved.all === true ? true : saved[spec.id] ?? spec.defaultOpen ?? false;
    known.set(spec.id, el.open);
    const summary = document.createElement('summary');
    const t = document.createElement('span'); t.className = 'bt'; t.textContent = spec.title;
    const s = document.createElement('span'); s.className = 'bs';
    summary.append(t, s);
    const body = document.createElement('div'); body.className = 'bb';
    body.append(...spec.body);
    el.append(summary, body);
    el.addEventListener('toggle', () => {
      if (el.open === known.get(spec.id)) return;
      known.set(spec.id, el.open);
      const cur = readState();
      cur[spec.id] = el.open;
      delete cur.all;
      writeState(cur);
    });
    parts.set(spec.id, { el, sum: s, spec });
    elements.push(el);
  }

  let queued = false;
  const run = () => {
    queued = false;
    for (const { el, sum, spec } of parts.values()) {
      const shown = spec.visible ? spec.visible() : spec.body.some(hasContent);
      if (el.hidden === shown) el.hidden = !shown;
      let text = '';
      try { text = (spec.summary?.() ?? '').trim(); } catch { /* a summary may read state that does not exist yet */ }
      if (sum.textContent !== text) sum.textContent = text;
      if (sum.title !== text) sum.title = text;
    }
  };
  const sync = () => { if (!queued) { queued = true; requestAnimationFrame(run); } };
  new MutationObserver(sync).observe(observe, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['hidden', 'data-state', 'data-summary'] });
  sync();

  /** open or close from code: recorded as known, so it is not stored as the person's choice */
  const setByCode = (id: string, open: boolean) => { const p = parts.get(id); if (p) { known.set(id, open); p.el.open = open; } };
  return {
    elements,
    sync,
    openContaining(target) {
      for (let n: Element | null = target; n; n = n.parentElement) {
        if (n instanceof HTMLDetailsElement && n.classList.contains('blk') && n.dataset.block) setByCode(n.dataset.block, true);
      }
    },
    foldIfUnchosen(id) {
      const st = readState();
      if (st.all !== true && st[id] === undefined) setByCode(id, false);
    },
    open(id) { setByCode(id, true); },
    foldAll() {
      const cur: Record<string, boolean> = {};
      for (const id of parts.keys()) { setByCode(id, false); cur[id] = false; }
      writeState(cur);
    },
  };
}
