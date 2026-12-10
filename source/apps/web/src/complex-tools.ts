import type { ComplexView, ExtraRep, MoleculeView, PolymerSequence } from '@vizu/core';
import {
  AtomSelector, chainTerms, complexTerms, parseSelection, protacTerm, resolveSelection,
  type AntibodyChainLike, type Node, type TernaryLike,
} from '@vizu/select';
import {
  CDRS, NumberingClient, SCHEMES, SCHEME_LABEL, cdrLabel, domainName, findLiabilities, isTcr, looksLikeVDomain, regionSequence,
  type Liability,
  type ChainType, type NumberedDomain, type Scheme,
} from '@vizu/antibody';
import type { TernaryResult } from '@vizu/ternary';

type Child = Node | string | null | undefined | false;
function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, string> = {}, ...kids: (globalThis.Node | string | null | undefined | false)[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) el.setAttribute(k, v);
  for (const k of kids) if (k) el.append(k);
  return el;
}
void (null as unknown as Child);

/** What the panel knows about the ligand currently analysed (needed for protac: terms in a structure selection). */
export interface LigandContext {
  asymId: string;
  toSource: number[];
  split: { status: string; parts: { role: string; atoms: number[] }[]; exitVectors: { from: number; to: number }[] };
}

export interface ToolsHost {
  complex(): ComplexView | null;
  ligand(): LigandContext | null;
  ternary(): TernaryResult | null;
  /** ask the panel to repaint (it calls paint() on us for our contribution) */
  repaint(): Promise<void>;
  numberingUrl: string | null;
}

export interface Styled { id: string; expr: string; label: string; atoms: number[]; type: ExtraRep['type']; color: number | 'element' }

const TINT = { heavy: 0xf5cba7, light: 0xd5c5e8, tcr: 0xf3e3a3, antigen: 0xbfd7ea };
const CDR_COLOR = [0xd55e00, 0xe69f00, 0xcc79a7]; // CDR1, CDR2, CDR3
const PARATOPE = 0x0072b2, EPITOPE = 0x009e73;
const SEV: Record<string, number> = { high: 0, medium: 1, low: 2 };
const LIAB_COLOR: Record<string, number> = { high: 0xd55e00, medium: 0xf0e442, low: 0xe6e6c8 };
const STYLE_COLORS: [string, number | 'element'][] = [
  ['Vermillion', 0xd55e00], ['Orange', 0xe69f00], ['Yellow', 0xf0e442], ['Green', 0x009e73], ['Sky blue', 0x56b4e9], ['Blue', 0x0072b2], ['Purple', 0xcc79a7], ['By element', 'element'],
];
const STYLE_TYPES: [string, ExtraRep['type']][] = [['Sticks', 'ball-and-stick'], ['Spheres', 'spacefill'], ['Surface', 'molecular-surface'], ['Cartoon', 'cartoon']];
const cssHex = (n: number) => `#${n.toString(16).padStart(6, '0')}`;

interface AbChain {
  seq: PolymerSequence;
  type: ChainType;
  species: string;
  domains: Partial<Record<Scheme, NumberedDomain>>;
}

export function createComplexTools(host: ToolsHost) {
  let complex: ComplexView | null = null;
  let selector: AtomSelector | null = null;
  let selView: MoleculeView | null = null;
  let client: NumberingClient | null = host.numberingUrl ? new NumberingClient(host.numberingUrl) : null;
  let abChains: AbChain[] = [];
  let scheme: Scheme = 'imgt';
  let showCdrs = false, showContacts = false, showLiab = false;
  let styled: Styled[] = [];
  let seq = 0;
  let uid = 0;

  // ---------------------------------------------------------------- elements
  const abBox = h('div', { id: 'mol-antibody', hidden: '' });
  const exprInput = h('input', { id: 'mol-csel', type: 'text', spellcheck: 'false', autocomplete: 'off', 'aria-label': 'Select in the 3D structure', placeholder: 'e.g. pymol{organic around 5}  or  ternary:interface' });
  const quick = h('div', { id: 'mol-quick', class: 'chips', 'aria-label': 'Quick selections' });
  const result = h('div', { id: 'mol-csel-result', 'aria-live': 'polite' });
  const typeSel = h('select', { id: 'mol-style-type', 'aria-label': 'Show selection as' }, ...STYLE_TYPES.map(([l, v]) => h('option', { value: v }, l)));
  const colorSel = h('select', { id: 'mol-style-color', 'aria-label': 'Colour' }, ...STYLE_COLORS.map(([l], i) => h('option', { value: String(i) }, l)));
  const addStyle = h('button', { id: 'mol-style-add', type: 'button', disabled: '' }, 'Add to view');
  const styledList = h('ul', { id: 'mol-styled', class: 'liglist' });
  const root = h('section', { id: 'mol-tools', 'aria-label': 'Antibody and structure selection', hidden: '' },
    abBox,
    h('h3', {}, 'Select in 3D'),
    h('p', { class: 'fine' }, 'Use plain terms, or PyMOL / ChimeraX / VMD syntax inside braces, e.g. pymol{chain A and resi 10-20}.'),
    exprInput, quick, result,
    h('div', { class: 'inline' }, typeSel, colorSel, addStyle), styledList,
  );

  // ---------------------------------------------------------------- selection context
  const ctx = () => {
    const c = complex!;
    const { table, source } = c.atomTable();
    const lig = host.ligand();
    const tr = host.ternary();
    const srcToTable = new Map(source.map((s, i) => [s, i]));
    const toTable = (atoms: number[]) => atoms.flatMap((a) => { const t = lig ? srcToTable.get(lig.toSource[a]!) : undefined; return t === undefined ? [] : [t]; });
    const protac = lig ? protacTerm({
      status: lig.split.status, parts: lig.split.parts.map((p) => ({ role: p.role, atoms: toTable(p.atoms) })),
      exitVectors: lig.split.exitVectors.map((v) => ({ from: toTable([v.from])[0] ?? -1, to: toTable([v.to])[0] ?? -1 })),
    }) : () => 'protac: terms need a ligand: pick one in the Ligands list' as string | Set<number>;
    const ternary: TernaryLike | null = tr && lig ? { ...tr, degrader: lig.asymId } as TernaryLike : null;
    return {
      universe: Array.from({ length: table.n }, (_, i) => i),
      atoms: selector!,
      term: chainTerms((t) => (t.ns === 'protac' ? protac(t) : `Unknown namespace "${t.ns}:"`), complexTerms(selector!, { ternary, antibodies: antibodyLike(), scheme })),
    };
  };

  /** liabilities of a chain in the CDR definition of the scheme in use (none for a numbering-only scheme such as AHo) */
  function liabilitiesOf(c: AbChain): Liability[] {
    const d = c.domains[scheme];
    return d ? findLiabilities(c.seq.sequence, d) : [];
  }

  function antibodyLike(): AntibodyChainLike[] {
    return abChains.map((c) => ({
      asym: c.seq.asym, authChain: c.seq.authId, chainType: c.type,
      liabilities: liabilitiesOf(c).map((l) => ({ index: l.index, severity: l.severity })),
      regions: Object.fromEntries((Object.entries(c.domains) as [Scheme, NumberedDomain][]).map(([s, d]) => [s, Object.fromEntries(Object.entries(d.regions).map(([k, v]) => [k, { start: v!.start, end: v!.end }]))])),
    }));
  }

  /** collect the numbering schemes an expression asks for through [qualifiers] */
  function schemesIn(n: Node, out = new Set<Scheme>()): Set<Scheme> {
    if (n.type === 'term' && n.ns === 'ab' && n.qualifier) { const s = n.qualifier.toLowerCase() as Scheme; if (SCHEMES.includes(s)) out.add(s); }
    if (n.type === 'and' || n.type === 'or') { schemesIn(n.left, out); schemesIn(n.right, out); }
    if (n.type === 'not') schemesIn(n.expr, out);
    return out;
  }

  async function ensureSchemes(wanted: Iterable<Scheme>): Promise<string | null> {
    if (!abChains.length || !client) return null;
    for (const s of wanted) {
      if (abChains.every((c) => c.domains[s])) continue;
      try {
        const r = await client.number(abChains.map((c) => ({ id: c.seq.asym, sequence: c.seq.sequence })), s);
        for (const c of abChains) { const d = r.results.find((x) => x.id === c.seq.asym)?.domains[0]; if (d) c.domains[s] = d; }
      } catch (e) { return e instanceof Error ? e.message : String(e); }
    }
    return null;
  }

  // ---------------------------------------------------------------- selection UI
  let lastAtoms: number[] = [];
  let lastText = '';

  async function runSelection(text: string) {
    const mine = ++seq;
    result.replaceChildren();
    addStyle.setAttribute('disabled', '');
    lastAtoms = []; lastText = '';
    if (!complex || !selector) return;
    selView ??= complex.selectionView();
    if (!text.trim()) { selView.select(null); return; }
    let schemeError: string | null = null;
    try { schemeError = await ensureSchemes(schemesIn(parseSelection(text))); } catch { /* syntax errors are reported below */ }
    if (mine !== seq) return;
    const r = resolveSelection(text, ctx());
    if (schemeError) r.issues.push({ severity: 'error', message: `Could not load the requested numbering scheme: ${schemeError}` });
    if (r.ok) {
      selView.select([...r.atoms]);
      lastAtoms = [...r.atoms]; lastText = r.canonical;
      result.append(h('p', { 'data-ok': 'true' }, `${r.atoms.size} atoms: ${r.label}`), h('code', {}, r.canonical));
      if (r.atoms.size) addStyle.removeAttribute('disabled');
    } else selView.select(null);
    for (const i of r.issues) result.append(h('p', { 'data-severity': i.severity, class: 'issue' }, `${i.message}${i.pos ? ` (at character ${i.pos.start})` : ''}`));
    result.dataset.count = String(r.ok ? r.atoms.size : 0);
  }
  let timer: number | undefined;
  exprInput.addEventListener('input', () => { window.clearTimeout(timer); timer = window.setTimeout(() => void runSelection(exprInput.value), 300); });

  function renderQuick() {
    quick.replaceChildren();
    const tr = host.ternary();
    const items: [string, string][] = [['Ligand pocket (5 Å)', 'pymol{polymer within 5 of organic}']];
    if (tr?.status === 'ternary') items.unshift(['Target–ligase interface', 'ternary:interface'], ['Warhead contacts', 'ternary:contacts(warhead)']);
    if (abChains.length) items.unshift(['CDR-H3', 'ab(H):cdr3'], ['Paratope', 'ab:paratope'], ['Epitope', 'ab:epitope']);
    for (const [label, expr] of items) {
      const b = h('button', { type: 'button', class: 'chip-btn', title: expr }, label);
      b.addEventListener('click', () => { exprInput.value = expr; void runSelection(expr); });
      quick.append(b);
    }
  }

  addStyle.addEventListener('click', async () => {
    if (!lastAtoms.length) return;
    const [, color] = STYLE_COLORS[Number(colorSel.value)]!;
    const type = typeSel.value as ExtraRep['type'];
    if (type === 'molecular-surface' && lastAtoms.length > 30_000) { result.append(h('p', { class: 'issue', 'data-severity': 'warning' }, 'That is a lot of atoms for a surface; select less (a chain or a pocket) to keep the view responsive.')); return; }
    styled.push({ id: `s${++uid}`, expr: lastText, label: `${lastText} · ${STYLE_TYPES.find(([, v]) => v === type)![0].toLowerCase()}`, atoms: lastAtoms, type, color });
    renderStyled();
    await host.repaint();
  });

  function renderStyled() {
    styledList.replaceChildren(...styled.map((s) => {
      const rm = h('button', { type: 'button', 'aria-label': `Remove ${s.label}`, class: 'rm' }, '×');
      rm.addEventListener('click', async () => { styled = styled.filter((x) => x.id !== s.id); renderStyled(); await host.repaint(); });
      return h('li', { 'data-id': s.id }, h('span', { class: 'chip', style: `background:${s.color === 'element' ? 'linear-gradient(90deg,#909090,#3050f8,#ff0d0d)' : cssHex(s.color)}` }), ` ${s.label} · ${s.atoms.length} atoms `, rm);
    }));
  }

  // ---------------------------------------------------------------- antibody
  function renderAntibody(state: 'none' | 'loading' | 'ready' | 'unavailable', message = '') {
    abBox.dataset.state = state;
    abBox.replaceChildren();
    abBox.hidden = state === 'none';
    if (state === 'none') return;
    abBox.append(h('h3', {}, 'Antibody'));
    if (state === 'loading') { abBox.append(h('p', { class: 'fine' }, 'Numbering antibody chains…')); return; }
    if (state === 'unavailable') {
      abBox.append(h('p', { id: 'mol-ab-unavailable' }, message), h('p', { class: 'fine' }, 'Antibody numbering runs in a small separate service (see services/numbering). Everything else here works without it.'));
      return;
    }
    const schemeSel = h('select', { id: 'mol-ab-scheme', 'aria-label': 'Numbering scheme' }, ...SCHEMES.map((s) => h('option', { value: s, ...(s === scheme ? { selected: '' } : {}) }, SCHEME_LABEL[s])));
    schemeSel.addEventListener('change', async () => {
      scheme = schemeSel.value as Scheme;
      const err = await ensureSchemes([scheme]);
      renderAntibody(err ? 'unavailable' : 'ready', err ?? '');
      await host.repaint();
      if (exprInput.value.trim()) void runSelection(exprInput.value);
    });
    abBox.append(h('label', { class: 'check' }, 'Numbering scheme: ', schemeSel));
    const list = h('ul', { class: 'roles', id: 'mol-ab-chains' });
    for (const c of abChains) {
      const d = c.domains[scheme];
      if (!d) continue;
      const tcr = isTcr(c.type);
      const kind = tcr ? 'T-cell receptor' : c.type === 'H' ? 'Heavy chain' : 'Light chain';
      const noRegions = !Object.keys(d.regions).length;
      list.append(h('li', { 'data-chain': c.seq.authId, 'data-type': c.type },
        h('span', { class: 'chip', style: `background:${cssHex(tcr ? TINT.tcr : c.type === 'H' ? TINT.heavy : TINT.light)}` }),
        h('span', {}, h('strong', {}, `${kind} ${c.seq.authId}`), ` · ${domainName(d)} · ${c.species} model${d.scheme !== scheme ? ` · numbered with ${SCHEME_LABEL[d.scheme]} (the only scheme for T-cell receptors)` : ''}`,
          h('br'), ...(noRegions ? [h('span', { class: 'fine', 'data-nocdr': 'true' }, `${SCHEME_LABEL[scheme]} defines no CDRs; pick IMGT, Kabat, Chothia or Martin to see them.`)] : CDRS.flatMap((r, k) => [h('span', { class: 'cdr', 'data-cdr': r }, h('span', { class: 'chip', style: `background:${cssHex(CDR_COLOR[k]!)}` }), `${cdrLabel(d, r)} `, h('code', {}, regionSequence(d, r) || '–')), ' '])))));
    }
    abBox.append(list);
    const liabs = abChains.flatMap((c) => liabilitiesOf(c).map((l) => ({ c, l }))).sort((x, y) => (SEV[x.l.severity] ?? 3) - (SEV[y.l.severity] ?? 3) || x.l.index - y.l.index);
    if (liabs.length || abChains.some((c) => Object.keys(c.domains[scheme]?.regions ?? {}).length)) {
      const liabBox = h('input', { type: 'checkbox', id: 'mol-ab-liab', ...(showLiab ? { checked: '' } : {}) });
      liabBox.addEventListener('change', async () => { showLiab = liabBox.checked; await host.repaint(); });
      const ul = h('ul', { id: 'mol-ab-liabs', class: 'liglist' });
      for (const { c, l } of liabs) {
        const b = h('button', { type: 'button', class: 'lig', 'data-severity': l.severity, 'data-rule': l.rule, 'data-chain': c.seq.authId, 'data-seq': String(l.sequenceNumber), title: 'Select this residue in 3D' },
          h('strong', {}, `${c.seq.sequence[l.index]}${l.sequenceNumber}`), ` · chain ${c.seq.authId} ${cdrLabel(c.domains[scheme]!, l.region)} · ${l.rule} (${l.motif}, ${l.severity})`,
          h('span', { class: 'fine lig-name' }, `${SCHEME_LABEL[scheme]} position ${l.position}`));
        b.addEventListener('click', () => {
          selView ??= complex!.selectionView();
          const t = complex!.atomTable().table;
          selView.select(Array.from({ length: t.n }, (_, i) => i).filter((i) => t.asym[i] === c.seq.asym && t.labelSeq[i] === l.index + 1));
        });
        ul.append(h('li', {}, b));
      }
      abBox.append(h('h3', {}, 'Sequence liabilities in the CDRs'),
        h('p', { class: 'fine' }, 'Motifs that can degrade or modify an antibody (deamidation, isomerisation, oxidation, glycosylation sites, free cysteines). A motif marks where something could happen, not that it does; severity is the usual literature ranking.'),
        liabs.length ? h('p', { id: 'mol-ab-liab-count' }, `${liabs.length} found: ${liabs.filter((x) => x.l.severity === 'high').length} high, ${liabs.filter((x) => x.l.severity === 'medium').length} medium, ${liabs.filter((x) => x.l.severity === 'low').length} low.`)
          : h('p', { id: 'mol-ab-liab-count' }, 'None found in the CDRs.'),
        ...(liabs.length ? [h('label', { class: 'check' }, liabBox, ' Show liabilities in 3D (orange = high, yellow = medium, pale = low)'), ul] : []));
    }
    const cdrBox = h('input', { type: 'checkbox', id: 'mol-ab-cdrs', ...(showCdrs ? { checked: '' } : {}) });
    cdrBox.addEventListener('change', async () => { showCdrs = cdrBox.checked; await host.repaint(); });
    const conBox = h('input', { type: 'checkbox', id: 'mol-ab-contacts', ...(showContacts ? { checked: '' } : {}) });
    conBox.addEventListener('change', async () => { showContacts = conBox.checked; await host.repaint(); });
    abBox.append(h('label', { class: 'check' }, cdrBox, ' Show CDR side chains in 3D'));
    const hasAntigen = (complex?.summary.chains ?? []).some((c) => c.kind === 'polymer' && !abChains.some((a) => a.seq.asym === c.id));
    if (hasAntigen) abBox.append(h('label', { class: 'check' }, conBox, ' Show paratope and epitope (contacts within 4.5 Å)'));
    const p = selector ? contactCounts() : null;
    if (p) abBox.append(h('p', { class: 'fine', id: 'mol-ab-contacts-line' }, p));
    abBox.append(h('p', { class: 'fine' }, `Numbering by ${client?.url ?? 'the numbering service'} (ANARCI). The species is that of the best-matching model, not necessarily the true origin.`));
  }

  function contactCounts(): string | null {
    if (!abChains.length || !complex) return null;
    const para = resolveSelection('ab:paratope', ctx()), epi = resolveSelection('ab:epitope', ctx());
    if (!para.ok || !epi.ok) return null;
    const resCount = (atoms: Set<number>) => new Set([...atoms].map((i) => `${complex!.atomTable().table.asym[i]}|${complex!.atomTable().table.labelSeq[i]}`)).size;
    return `Paratope: ${resCount(para.atoms)} antibody residues touch the antigen; epitope: ${resCount(epi.atoms)} antigen residues.`;
  }

  async function detectAntibodies(c: ComplexView) {
    const mine = ++seq;
    abChains = []; renderAntibody('none');
    const cands = c.polymerSequences().filter((s) => s.kind === 'protein' && looksLikeVDomain(s.sequence));
    if (!cands.length) return;
    if (!client) { renderAntibody('unavailable', 'This entry has antibody-like chains, but antibody numbering is switched off.'); return; }
    renderAntibody('loading');
    try {
      const r = await client.number(cands.map((s) => ({ id: s.asym, sequence: s.sequence })), scheme);
      if (mine !== seq || complex !== c) return;
      abChains = cands.flatMap((s) => {
        const d = r.results.find((x) => x.id === s.asym)?.domains[0];
        return d ? [{ seq: s, type: d.chain_type, species: d.species, domains: { [scheme]: d } as AbChain['domains'] }] : [];
      });
      renderAntibody(abChains.length ? 'ready' : 'none');
    } catch (e) {
      if (mine !== seq) return;
      renderAntibody('unavailable', e instanceof Error ? e.message : String(e));
    }
    renderQuick();
    await host.repaint();
  }

  // ---------------------------------------------------------------- public
  return {
    element: root,
    /** a complex was loaded (or cleared) */
    async setComplex(c: ComplexView | null) {
      selView?.select(null); selView = null; seq++;
      complex = c; abChains = []; styled = []; showCdrs = false; showContacts = false; lastAtoms = [];
      exprInput.value = ''; result.replaceChildren(); renderStyled(); renderAntibody('none');
      root.hidden = !c;
      selector = c ? new AtomSelector(c.atomTable().table) : null;
      renderQuick();
      if (c) await detectAntibodies(c);
    },
    /** the ligand/ternary analysis changed: refresh quick chips and rerun the active selection */
    refresh() {
      renderQuick();
      if (exprInput.value.trim()) void runSelection(exprInput.value);
      if (abBox.dataset.state === 'ready') renderAntibody('ready');
    },
    /** our contribution to the 3D painting */
    paint(): { chains?: Record<string, { label: string; color: number }>; extras: ExtraRep[] } {
      const extras: ExtraRep[] = styled.map((s) => ({ id: s.id, label: s.label, atoms: s.atoms, type: s.type, color: s.color }));
      let chains: Record<string, { label: string; color: number }> | undefined;
      if (abChains.length && complex) {
        chains = {};
        for (const c of abChains) chains[c.seq.asym] = isTcr(c.type) ? { label: 'tcr', color: TINT.tcr } : c.type === 'H' ? { label: 'ab-heavy', color: TINT.heavy } : { label: 'ab-light', color: TINT.light };
        for (const c of complex.summary.chains) if (c.kind === 'polymer' && !chains[c.id]) chains[c.id] = { label: 'antigen', color: TINT.antigen };
        const c2 = ctx();
        if (showCdrs) {
          const present = new Set(abChains.map((c) => c.type));
          const picks = ([['H', 'H', 'H'], ['L', 'L', 'L'], ['TRA', 'α', 'A'], ['TRB', 'β', 'B'], ['TRD', 'δ', 'D'], ['TRG', 'γ', 'G']] as const)
            .filter(([, , t]) => (t === 'L' ? present.has('K') || present.has('L') : present.has(t as ChainType)));
          for (let k = 1; k <= 3; k++) for (const [chain, name] of picks) {
            const r = resolveSelection(`ab(${chain}):cdr${k}`, c2);
            if (r.ok && r.atoms.size) extras.push({ id: `cdr${name}${k}`, label: `CDR-${name}${k}`, atoms: [...r.atoms], type: 'ball-and-stick', color: CDR_COLOR[k - 1]! });
          }
        }
        if (showContacts) {
          for (const [term, color] of [['ab:paratope', PARATOPE], ['ab:epitope', EPITOPE]] as const) {
            const r = resolveSelection(term, c2);
            if (r.ok && r.atoms.size) extras.push({ id: term.slice(3), label: term.slice(3), atoms: [...r.atoms], type: 'ball-and-stick', color });
          }
        }
      }
      if (showLiab && abChains.length && complex) {
        const t = complex.atomTable().table;
        for (const sev of ['high', 'medium', 'low'] as const) {
          const keys = new Set(abChains.flatMap((c) => liabilitiesOf(c).filter((l) => l.severity === sev).map((l) => `${c.seq.asym}|${l.index + 1}`)));
          if (!keys.size) continue;
          const atoms = Array.from({ length: t.n }, (_, i) => i).filter((i) => t.kind[i] === 'polymer' && keys.has(`${t.asym[i]}|${t.labelSeq[i]}`));
          extras.push({ id: `liab-${sev}`, label: `liability (${sev})`, atoms, type: 'ball-and-stick', color: LIAB_COLOR[sev]! });
        }
      }
      return { ...(chains ? { chains } : {}), extras };
    },
    getStyled: () => styled,
    /** run a selection expression as if typed; resolves when the 3D selection has been updated */
    async select(text: string): Promise<{ ok: boolean; count: number; canonical: string; residues: string[]; issues: string[] }> {
      exprInput.value = text;
      await runSelection(text);
      const t = complex?.atomTable().table;
      const seen = new Set<string>();
      if (t) for (const i of lastAtoms) { if (t.kind[i] === 'polymer') seen.add(`${t.chain[i]}:${t.resName[i]}${t.resSeq[i]}${t.ins[i]!.trim()}`); if (seen.size >= 500) break; }
      const issues = [...result.querySelectorAll('.issue')].map((e) => e.textContent ?? '');
      return { ok: !text.trim() || (lastText !== '' && !issues.some((x) => /error|unknown|expected/i.test(x))), count: lastAtoms.length, canonical: lastText, residues: [...seen], issues };
    },
    async clearStyled() { styled = []; renderStyled(); await host.repaint(); },
    /** the styled selections as expressions (what a shared scene stores, never atom indices) */
    exportStyled: () => styled.map((s) => ({ expr: s.expr, type: s.type, color: s.color, label: s.label })),
    /** re-create styled selections from stored expressions (a scene opened from a link); returns problems, never throws */
    async applyStyled(defs: { expr: string; type: ExtraRep['type']; color: number | 'element'; label?: string }[]): Promise<string[]> {
      const problems: string[] = [];
      if (!complex || !selector) return ['No structure is loaded'];
      for (const d of defs) {
        let err: string | null = null;
        try { err = await ensureSchemes(schemesIn(parseSelection(d.expr))); } catch { /* reported below */ }
        const r = resolveSelection(d.expr, ctx());
        if (err) problems.push(`${d.expr}: numbering unavailable (${err})`);
        if (!r.ok || !r.atoms.size) { problems.push(`${d.expr}: ${r.issues[0]?.message ?? 'matched no atoms'}`); continue; }
        styled.push({ id: `s${++uid}`, expr: r.canonical, label: d.label ?? r.canonical, atoms: [...r.atoms], type: d.type, color: d.color });
      }
      renderStyled();
      await host.repaint();
      return problems;
    },
    /** (kinds of antibody chain found, for the entry summary) */
    antibodyChains: () => abChains.map((c) => ({ chain: c.seq.authId, type: c.type })),
    /** atom-table indices of the current structure selection (test/debug handle) */
    getSelection: () => [...lastAtoms],
    getAntibodyScheme: () => scheme,
    dispose() { selView?.select(null); },
  };
}
