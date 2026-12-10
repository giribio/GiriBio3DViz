/**
 * Command palette (Ctrl+K): every feature by name, searchable. A feature that cannot run right now is shown greyed with
 * the reason (for example "load an antibody first"), never hidden, so the whole feature list is always discoverable.
 */
export interface Command {
  id: string;
  title: string;
  group: string;
  /** extra words that should find this command */
  keywords?: string;
  /** a reason the command cannot run now; null/undefined when it can */
  unavailable?: () => string | null;
  run: () => void | Promise<void>;
}

export interface PaletteOptions {
  host: HTMLElement;
  commands: () => Command[];
  /** commands made from what was typed (an ID to open, an expression to select) */
  fromQuery: (query: string) => Command[];
  /** called each time the palette opens (the app uses it to find out which services are running) */
  onOpen?: () => void;
}

type Child = Node | string | null | undefined | false;
function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, string> = {}, ...kids: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) el.setAttribute(k, v);
  for (const k of kids) if (k) el.append(k);
  return el;
}

/** how well a query matches a command: -1 none, higher is better */
export function score(query: string, c: Pick<Command, 'title' | 'group' | 'keywords'>): number {
  const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!tokens.length) return 0;
  const title = c.title.toLowerCase(), hay = `${c.title} ${c.group} ${c.keywords ?? ''}`.toLowerCase();
  let s = 0;
  for (const t of tokens) {
    // plurals and simple endings: "contacts" finds "contact", "liabilities" finds "liability"
    const stem = t.length > 3 ? t.replace(/(ies)$/, 'y').replace(/(es|s)$/, '') : t;
    if (!hay.includes(t) && !hay.includes(stem)) return -1;
    s += title.startsWith(t) ? 3 : title.includes(t) ? 2 : 1;
  }
  return s;
}

export function createPalette(o: PaletteOptions) {
  const input = h('input', { id: 'cmdk-input', type: 'text', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'cmdk-list', 'aria-label': 'Find a feature', autocomplete: 'off', spellcheck: 'false', placeholder: 'Find a feature, or type a PDB ID or a selection…' });
  const list = h('ul', { id: 'cmdk-list', role: 'listbox', 'aria-label': 'Features' });
  const empty = h('p', { id: 'cmdk-empty', class: 'fine', hidden: '' }, 'Nothing matches. Try a word like "contacts", "share" or "peptide".');
  const box = h('div', { id: 'cmdk-box', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Command palette' }, input, list, empty, h('p', { class: 'fine hint' }, 'Enter runs, ↑ ↓ moves, Esc closes. Greyed items say what is missing.'));
  const root = h('div', { id: 'cmdk', hidden: '' }, box);
  o.host.append(root);

  let items: Command[] = [];
  let active = 0;
  let lastFocus: Element | null = null;

  function render() {
    const q = input.value.trim();
    const typed = o.fromQuery(q);
    const all = o.commands();
    const scored = all.map((c) => ({ c, s: score(q, c) })).filter((x) => x.s >= 0).sort((a, b) => b.s - a.s || a.c.group.localeCompare(b.c.group));
    items = [...typed, ...scored.map((x) => x.c)];
    if (active >= items.length) active = Math.max(0, items.length - 1);
    list.replaceChildren(...items.map((c, i) => {
      const why = c.unavailable?.() ?? null;
      const li = h('li', { role: 'option', id: `cmdk-opt-${i}`, 'data-cmd': c.id, 'aria-selected': String(i === active), ...(why ? { 'aria-disabled': 'true' } : {}) },
        h('span', { class: 'grp' }, c.group), h('span', { class: 'ttl' }, c.title), why ? h('span', { class: 'why' }, why) : null);
      li.addEventListener('click', () => void run(i));
      li.addEventListener('pointermove', () => { if (active !== i) { active = i; mark(); } });
      return li;
    }));
    empty.hidden = items.length > 0;
    input.setAttribute('aria-activedescendant', items.length ? `cmdk-opt-${active}` : '');
  }
  function mark() {
    list.querySelectorAll('li').forEach((li, i) => li.setAttribute('aria-selected', String(i === active)));
    input.setAttribute('aria-activedescendant', `cmdk-opt-${active}`);
    list.querySelector(`#cmdk-opt-${active}`)?.scrollIntoView?.({ block: 'nearest' });
  }

  async function run(i: number) {
    const c = items[i];
    if (!c) return;
    const why = c.unavailable?.() ?? null;
    if (why) {
      // do not close: say why, so the person knows what to do
      box.dataset.notice = why;
      list.querySelector(`#cmdk-opt-${i}`)?.classList.add('shake');
      return;
    }
    close();
    await c.run();
  }

  function open(prefill = '') {
    lastFocus = document.activeElement;
    o.onOpen?.();
    root.hidden = false;
    input.value = prefill;
    active = 0;
    delete box.dataset.notice;
    render();
    input.focus();
    input.select();
  }
  function close() {
    root.hidden = true;
    if (lastFocus instanceof HTMLElement) lastFocus.focus();
  }

  input.addEventListener('input', () => { active = 0; delete box.dataset.notice; render(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); active = Math.min(items.length - 1, active + 1); mark(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); active = Math.max(0, active - 1); mark(); }
    else if (e.key === 'Enter') { e.preventDefault(); void run(active); }
    else if (e.key === 'Escape') { e.preventDefault(); close(); }
  });
  root.addEventListener('pointerdown', (e) => { if (e.target === root) close(); });
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); root.hidden ? open() : close(); return; }
    const t = e.target as HTMLElement | null;
    const typing = !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
    if (e.key === '/' && !typing && root.hidden) { e.preventDefault(); open(); }
  });
  return { open, close, isOpen: () => !root.hidden };
}
