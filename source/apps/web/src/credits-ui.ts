/**
 * The splash screen shown briefly at launch, and the Help ▸ Credits dialog. Both draw from credits.ts.
 * The splash never blocks the app: it ignores the pointer (clicks reach the app), closes on any click or key, and goes by itself.
 */
import { AI_NOTE, APP_NAME, AUTHOR, CREDITS, SHORTCUTS, TAGLINE } from './credits';

type Child = Node | string | null | undefined | false;
function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, string> = {}, ...kids: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) el.setAttribute(k, v);
  for (const k of kids) if (k) el.append(k);
  return el;
}
const link = (href: string, text: string) => h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, text);

function authorLine(): HTMLElement {
  const links = AUTHOR.links.flatMap((l, i) => [i ? ' · ' : '', link(l.href, l.label)]);
  return h('p', { class: 'author' }, `${AUTHOR.role} `, h('strong', {}, AUTHOR.name), ' (', ...links, ') ', AI_NOTE);
}

/** shown at launch for `ms`, or until a click or key; resolves when gone */
export function showSplash(host: HTMLElement, ms = 2500): Promise<void> {
  const libs = 'Built on Mol*, RDKit, MediaPipe, PoseBusters, ANARCI and data from the RCSB PDB, AlphaFold DB and ChEMBL.';
  const el = h('div', { id: 'splash', role: 'status', 'aria-live': 'polite' },
    h('div', { class: 'splash-card' },
      h('div', { class: 'splash-name' }, APP_NAME),
      h('p', { class: 'splash-tag' }, TAGLINE),
      authorLine(),
      h('p', { class: 'splash-libs' }, libs),
      h('p', { class: 'splash-hint' }, 'Full credits and licences: Help ▸ Credits')));
  host.append(el);
  return new Promise((resolve) => {
    let done = false;
    const close = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      document.removeEventListener('pointerdown', close, true);
      document.removeEventListener('keydown', close, true);
      el.classList.add('leaving');
      const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      setTimeout(() => { el.remove(); resolve(); }, reduce ? 0 : 300);
    };
    const timer = setTimeout(close, ms);
    document.addEventListener('pointerdown', close, true);
    document.addEventListener('keydown', close, true);
  });
}

export interface CreditsApi { open(section?: 'about' | 'shortcuts' | 'libraries'): void; close(): void }

export function createCredits(host: HTMLElement): CreditsApi {
  const closeBtn = h('button', { type: 'button', id: 'credits-close', class: 'x', 'aria-label': 'Close credits' }, '×');
  const groups = CREDITS.map((g) => h('section', {},
    h('h3', {}, g.title),
    h('ul', { class: 'credit-list' }, ...g.items.map((c) => h('li', {},
      link(c.href, c.name), h('span', { class: 'lic' }, c.licence), h('div', { class: 'what' }, c.what),
      c.cite ? h('div', { class: 'cite' }, c.cite) : null)))));
  const about = h('section', { id: 'credits-about' },
    h('h2', { id: 'credits-title' }, APP_NAME), h('p', { class: 'tag' }, TAGLINE), authorLine());
  const keys = h('section', { id: 'credits-shortcuts' }, h('h3', {}, 'Keyboard and mouse'),
    h('table', { class: 'keys' }, ...SHORTCUTS.map(([k, d]) => h('tr', {}, h('td', {}, h('kbd', {}, k)), h('td', {}, d)))));
  const libs = h('section', { id: 'credits-libraries' }, h('h3', {}, 'Software and data it is built on'), h('p', { class: 'fine' }, 'With thanks to their authors. Licences are those of each project; see their sites for the full terms.'), ...groups);
  const dialog = h('dialog', { id: 'credits-dialog', 'aria-labelledby': 'credits-title' },
    h('div', { class: 'credits-head' }, h('span', {}, 'Help'), closeBtn), about, keys, libs);
  host.append(dialog);
  closeBtn.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); }); // a click on the backdrop closes it
  return {
    open(section = 'about') {
      if (!dialog.open) dialog.showModal();
      if (section === 'about') dialog.scrollTop = 0; // the top, title included (not under the sticky header)
      else ({ shortcuts: keys, libraries: libs })[section].scrollIntoView({ block: 'start' });
    },
    close() { dialog.close(); },
  };
}
