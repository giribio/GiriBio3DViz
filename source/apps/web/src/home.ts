/**
 * Home screen: what this app can do, as one worked example per kind of molecule. Each card opens a real example, so a
 * feature is one click away instead of hiding in a panel that only appears for the right data.
 */
import { START_COMMAND, describeServices, type ServiceState } from './services';

export interface HomeCard { id: string; title: string; what: string; needs?: 'numbering'; run: () => void | Promise<void> }

export interface HomeOptions {
  host: HTMLElement;
  cards: HomeCard[];
  /** open an ID typed in the box (PDB or UniProt) */
  openId: (id: string) => void;
  services: () => ServiceState;
  /** check the local service again now (the "Check again" button) */
  recheck?: () => void;
}

type Child = Node | string | null | undefined | false;
function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, string> = {}, ...kids: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) el.setAttribute(k, v);
  for (const k of kids) if (k) el.append(k);
  return el;
}

export function createHome(o: HomeOptions) {
  const root = h('section', { id: 'home', 'aria-label': 'Start here', hidden: '' });
  const idInput = h('input', { id: 'home-id', type: 'text', maxlength: '14', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'PDB ID or UniProt ID', placeholder: 'PDB ID or UniProt ID, for example 5T35 or P04637' });
  const idGo = h('button', { id: 'home-go', type: 'button' }, 'Open');
  const grid = h('div', { id: 'home-cards', class: 'home-grid' });
  const svc = h('div', { id: 'home-services', 'aria-live': 'polite' });
  const close = h('button', { id: 'home-close', type: 'button', 'aria-label': 'Close the start screen', class: 'linkish' }, 'Skip to the viewer');

  for (const c of o.cards) {
    const b = h('button', { type: 'button', class: 'home-card', 'data-card': c.id }, h('strong', {}, c.title), h('span', { class: 'what' }, c.what), c.needs ? h('span', { class: 'need', 'data-need': c.needs }) : null);
    b.addEventListener('click', () => { void c.run(); hide(); });
    grid.append(b);
  }
  const open = () => { if (idInput.value.trim()) { o.openId(idInput.value.trim()); hide(); } };
  idGo.addEventListener('click', open);
  idInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); open(); } });
  close.addEventListener('click', () => hide());

  root.append(
    h('div', { class: 'home-inner' },
      h('h1', {}, 'GiriBio3DViz'),
      h('p', { class: 'lead' }, 'See degraders, glues, antibodies, peptides and conjugates in 3D, with the chemistry worked out for you. Start from an example, or open your own.'),
      h('div', { class: 'inline' }, idInput, idGo),
      h('h2', {}, 'Worked examples'),
      grid,
      h('p', { class: 'hint' }, h('kbd', {}, 'Ctrl'), '+', h('kbd', {}, 'K'), ' finds any feature by name, once something is open too.'),
      h('h2', {}, 'What is running'),
      svc,
      close,
    ),
  );
  o.host.append(root);

  function recheckBtn() {
    // always clickable: someone who has just started the service should not wait for the next automatic check
    const b = h('button', { type: 'button', id: 'home-recheck', class: 'linkish' }, 'Check again');
    b.addEventListener('click', () => o.recheck?.());
    return b;
  }
  function renderServices() {
    const s = o.services();
    svc.replaceChildren(
      ...describeServices(s).map((x) => h('div', { class: 'svc', 'data-key': x.key, 'data-ok': String(x.ok) }, h('span', { class: 'dot', 'aria-hidden': 'true' }), h('strong', {}, `${x.label}: `), x.ok ? 'running' : x.detail)),
      ...(s.checked && s.url && !s.up && o.recheck ? [recheckBtn()] : []),
      ...(s.checked && s.url && !s.up ? [h('details', {}, h('summary', {}, 'How to start it'), h('code', { id: 'home-start-cmd' }, START_COMMAND), h('p', { class: 'fine' }, 'Everything else works without it. Starting it adds antibody CDR numbering, 3D structures from SMILES, and a picture when 3D is unavailable.'))] : []),
    );
    for (const n of grid.querySelectorAll<HTMLElement>('.need[data-need="numbering"]')) {
      const ok = s.up && s.features.numbering;
      n.textContent = ok ? '' : s.checked ? 'Needs the local numbering service for CDRs (not running)' : '';
      n.hidden = ok || !s.checked;
    }
  }

  function show() { root.hidden = false; document.documentElement.dataset.home = 'on'; renderServices(); }
  function hide() { root.hidden = true; document.documentElement.dataset.home = 'off'; }
  return { show, hide, refresh: renderServices, isVisible: () => !root.hidden, focusInput: () => idInput.focus() };
}
