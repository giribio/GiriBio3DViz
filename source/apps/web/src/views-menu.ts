/**
 * The "Views" button in the top bar opens this small menu: saved views and undo, the large-picture (Figure) card, hand gestures, and the
 * display-quality selector. It is a disclosure, not an ARIA menu: plain buttons and a select, reached with Tab, closed with Escape
 * or by clicking elsewhere. It is placed with `position: fixed` under its button so the top bar (which scrolls sideways on a
 * phone) never clips it.
 */
export interface MenuItem { id: string; label: string; hint?: string; run: () => void }

export interface ViewsMenu {
  open(): void;
  close(): void;
  isOpen(): boolean;
}

export function createViewsMenu(host: HTMLElement, button: HTMLButtonElement, items: MenuItem[], extra: HTMLElement[] = [],
  o: { id?: string; label?: string } = {}): ViewsMenu {
  const id = o.id ?? 'views-menu';
  const menu = document.createElement('div');
  menu.id = id;
  menu.className = 'top-menu';
  menu.setAttribute('role', 'group');
  menu.setAttribute('aria-label', o.label ?? 'Views and display');
  menu.hidden = true;
  for (const it of items) {
    const b = document.createElement('button');
    b.type = 'button'; b.id = it.id; b.className = 'item';
    const t = document.createElement('span'); t.textContent = it.label;
    b.append(t);
    if (it.hint) { const h = document.createElement('small'); h.textContent = it.hint; b.append(h); }
    b.addEventListener('click', () => { api.close(); it.run(); });
    menu.append(b);
  }
  for (const e of extra) menu.append(e);
  host.append(menu);

  const place = () => {
    // under the button, lined up with its left edge, and always fully on screen (the button is near the left on a phone)
    const r = button.getBoundingClientRect();
    const w = menu.offsetWidth || 240;
    const left = Math.min(Math.max(8, r.left), Math.max(8, window.innerWidth - w - 8));
    menu.style.left = `${Math.round(left)}px`;
    menu.style.right = 'auto';
    menu.style.top = `${Math.round(r.bottom + 6)}px`;
  };
  const api: ViewsMenu = {
    open() { menu.hidden = false; place(); button.setAttribute('aria-expanded', 'true'); },
    close() { menu.hidden = true; button.setAttribute('aria-expanded', 'false'); },
    isOpen: () => !menu.hidden,
  };
  button.setAttribute('aria-haspopup', 'true');
  button.setAttribute('aria-expanded', 'false');
  button.setAttribute('aria-controls', id);
  button.addEventListener('click', () => (api.isOpen() ? api.close() : api.open()));
  document.addEventListener('pointerdown', (e) => {
    if (!api.isOpen()) return;
    const t = e.target as Node | null;
    if (t && (menu.contains(t) || button.contains(t))) return;
    api.close();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && api.isOpen()) { api.close(); button.focus(); }
  });
  window.addEventListener('resize', () => { if (api.isOpen()) place(); });
  return api;
}
