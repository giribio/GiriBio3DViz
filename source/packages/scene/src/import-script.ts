/**
 * Import a PyMOL (.pml) or ChimeraX (.cxc) command script as a GiriBio3DViz scene.
 *
 * Only a documented SUBSET is understood: open a structure, name a selection, show it as sticks / spheres / surface /
 * cartoon, colour it. Selections are carried over verbatim as pymol{...} / chimerax{...} expressions, so they are
 * evaluated by the same dialect engines the viewer uses everywhere else. Every line that is not imported is reported
 * with its line number and a reason; nothing is dropped silently.
 *
 * Binary session files (.pse, .cxs) are not read: .pse is a Python pickle (loading one runs code) and .cxs is a binary
 * format; use `save script` / the command log instead.
 */
import { parseSelection } from '@vizu/select';
import { createScene } from './serialize';
import type { RepresentationDef, RepresentationType, Scene, SelectionDef } from './types';

export interface SkippedLine { line: number; text: string; reason: string }
export interface ImportReport {
  dialect: 'pymol' | 'chimerax';
  /** null when the script names no structure that can be opened */
  scene: Scene | null;
  /** short descriptions of what was imported, in order */
  applied: string[];
  skipped: SkippedLine[];
}

const PDB_ID = /^[0-9][A-Za-z0-9]{3}$/;
const UNIPROT = /^(?:[OPQ][0-9][A-Z0-9]{3}[0-9]|[A-NR-Z][0-9](?:[A-Z][A-Z0-9]{2}[0-9]){1,2})$/;

/** Colours that mean the same thing in both programs; anything else must be written as a hex value. */
const COMMON_COLORS: Record<string, string> = { red: '#ff0000', blue: '#0000ff', yellow: '#ffff00', cyan: '#00ffff', magenta: '#ff00ff', white: '#ffffff', black: '#000000' };
const PYMOL_ONLY_COLORS: Record<string, string> = { green: '#00ff00' };

function parseColor(text: string, dialect: 'pymol' | 'chimerax'): string | null {
  const t = text.trim().toLowerCase();
  const hex = /^(?:#|0x)([0-9a-f]{6})$/.exec(t);
  if (hex) return `#${hex[1]}`;
  return COMMON_COLORS[t] ?? (dialect === 'pymol' ? PYMOL_ONLY_COLORS[t] : undefined) ?? null;
}

const PYMOL_REPS: Record<string, RepresentationType> = {
  sticks: 'ball-and-stick', stick: 'ball-and-stick', licorice: 'ball-and-stick', spheres: 'spacefill', sphere: 'spacefill',
  surface: 'surface', cartoon: 'cartoon', lines: 'line', line: 'line', ribbon: 'backbone',
};

/** split on commas that are not inside parentheses or brackets */
function splitArgs(s: string): string[] {
  const out: string[] = [];
  let depth = 0, cur = '';
  for (const ch of s) {
    if ('([{'.includes(ch)) depth++;
    else if (')]}'.includes(ch)) depth--;
    if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; } else cur += ch;
  }
  if (cur.trim() || out.length) out.push(cur.trim());
  return out;
}

function detect(lines: string[]): 'pymol' | 'chimerax' {
  let py = 0, cx = 0;
  for (const l of lines) {
    if (/^(fetch|select|sele|show|as|bg_color|set_view|zoom|orient|hide)\b/i.test(l) && /,|^(fetch|zoom|orient|bg_color)/i.test(l)) py++;
    if (/^(open|cartoon|style|surface|name|view|color\s+\/|color\s+#|lighting|graphics|alphafold)\b/i.test(l)) cx++;
    if (/\s\/[A-Za-z0-9]+(:|\s|$)/.test(l) || /^open\s+\S+/.test(l)) cx++;
  }
  return cx > py ? 'chimerax' : 'pymol';
}

interface Rep { selText: string | null; type: RepresentationType; color: string | null; label: string }

export function importScript(text: string, hint: 'pymol' | 'chimerax' | 'auto' = 'auto'): ImportReport {
  const raw = text.split(/\r?\n/);
  const clean = raw.map((l) => l.trim()).filter((l) => l && !l.startsWith('#') && !l.startsWith('//'));
  const dialect = hint === 'auto' ? detect(clean) : hint;
  const skipped: SkippedLine[] = [];
  const applied: string[] = [];
  const skip = (line: number, t: string, reason: string) => skipped.push({ line, text: t.slice(0, 120), reason });

  let structure: { type: 'pdb-id'; id: string } | { type: 'alphafold'; accession: string } | null = null;
  const names = new Map<string, string>(); // named selection -> its expression text
  const reps: Rep[] = [];
  const pending: { selText: string | null; color: string }[] = [];
  const styles = new Map<string, RepresentationType>(); // ChimeraX: style per spec

  const resolve = (s: string | undefined): string | null => {
    const t = (s ?? '').trim();
    if (!t || /^all$/i.test(t) || t === '*') return null;
    return names.get(t) ?? t;
  };
  /** an expression the viewer's dialect engines accept, or an error message */
  const check = (sel: string): string | null => {
    try { parseSelection(`${dialect}{${sel}}`); return null; } catch (e) { return e instanceof Error ? e.message : String(e); }
  };

  /** a ChimeraX specification; empty or "all" means the whole structure */
  const specText = (spec: string): string | null => (!spec || /^all$/i.test(spec) ? null : (names.get(spec) ?? spec));
  const addRep = (line: number, t: string, selText: string | null, type: RepresentationType, label: string) => {
    if (selText) { const err = check(selText); if (err) return skip(line, t, `selection not understood: ${err}`); }
    const rep: Rep = { selText, type, color: null, label };
    const p = pending.findIndex((q) => q.selText === selText);
    if (p >= 0) { rep.color = pending[p]!.color; pending.splice(p, 1); }
    reps.push(rep);
    applied.push(`${label}${selText ? ` · ${selText}` : ''}`);
  };
  const colorReps = (line: number, t: string, selText: string | null, color: string) => {
    const hit = reps.filter((r) => r.selText === selText);
    if (hit.length) { hit.forEach((r) => { r.color = color; }); applied.push(`colour ${color}${selText ? ` · ${selText}` : ''}`); return; }
    if (selText === null && reps.length) { reps.forEach((r) => { r.color = color; }); applied.push(`colour ${color} · everything shown`); return; }
    pending.push({ selText, color });
  };

  // raw line numbers are kept so reports point at the right line of the file
  raw.forEach((lineRaw, idx) => {
    const n = idx + 1;
    let l = lineRaw.trim();
    if (!l || l.startsWith('#') || l.startsWith('//')) return;
    if (dialect === 'pymol') l = l.replace(/\s+#.*$/, '');
    for (const stmt of l.split(';').map((x) => x.trim()).filter(Boolean)) {
      const m = /^(\S+)\s*(.*)$/.exec(stmt)!;
      const cmd = m[1]!.toLowerCase();
      const rest = m[2]!.trim();

      if (dialect === 'pymol') {
        const args = splitArgs(rest);
        if (cmd === 'fetch') {
          const id = (args[0] ?? '').split(/\s+/)[0]!.toUpperCase();
          if (!PDB_ID.test(id)) { skip(n, stmt, `"${id}" is not a PDB ID`); continue; }
          if (structure) { skip(n, stmt, 'only the first structure is imported'); continue; }
          structure = { type: 'pdb-id', id }; applied.push(`open PDB ${id}`);
        } else if (cmd === 'select' || cmd === 'sele') {
          const named = args.length >= 2;
          const name = named ? args[0]! : 'sele';
          const expr = (named ? args.slice(1).join(',') : args[0] ?? '').trim();
          if (!expr) { skip(n, stmt, 'no selection given'); continue; }
          const resolved = resolve(expr) ?? expr;
          const err = check(resolved);
          if (err) { skip(n, stmt, `selection not understood: ${err}`); continue; }
          names.set(name, resolved); applied.push(`name ${name} = ${resolved}`);
        } else if (cmd === 'show' || cmd === 'sh' || cmd === 'as') {
          const type = PYMOL_REPS[(args[0] ?? '').toLowerCase()];
          if (!type) { skip(n, stmt, `representation "${args[0] ?? ''}" is not imported (sticks, spheres, surface, cartoon, lines, ribbon are)`); continue; }
          addRep(n, stmt, resolve(args[1]), type, `show ${args[0]}`);
        } else if (cmd === 'color' || cmd === 'colour') {
          const c = parseColor(args[0] ?? '', 'pymol');
          if (!c) { skip(n, stmt, `colour "${args[0] ?? ''}" is not in the import table; write it as 0xRRGGBB`); continue; }
          colorReps(n, stmt, resolve(args[1]), c);
        } else if (cmd === 'set_view') skip(n, stmt, 'the camera is not imported (PyMOL view matrices are not converted)');
        else if (/^(hide|disable|enable|zoom|orient|center|reset|deselect|remove|delete|bg_color|set|ray|png|save|load|util\..*|cmd\..*|python|run|label|dist|distance|alter|spectrum|create)$/.test(cmd)) skip(n, stmt, `"${cmd}" is not part of the imported subset`);
        else skip(n, stmt, `unknown or unsupported command "${cmd}"`);
      } else {
        // ChimeraX
        if (cmd === 'open') {
          const tok = rest.split(/\s+/)[0] ?? '';
          const af = /^alphafold:(.+)$/i.exec(tok);
          const usable = (af && UNIPROT.test(af[1]!.toUpperCase())) || PDB_ID.test(tok);
          if (!usable) { skip(n, stmt, `"${tok}" is not a PDB ID or alphafold:UNIPROT (local files cannot be imported)`); continue; }
          if (structure) { skip(n, stmt, 'only the first structure is imported'); continue; }
          if (af && UNIPROT.test(af[1]!.toUpperCase())) { structure = { type: 'alphafold', accession: af[1]!.toUpperCase() }; applied.push(`open AlphaFold ${af[1]!.toUpperCase()}`); }
          else if (PDB_ID.test(tok)) { structure = { type: 'pdb-id', id: tok.toUpperCase() }; applied.push(`open PDB ${tok.toUpperCase()}`); }
          else skip(n, stmt, `"${tok}" is not a PDB ID or alphafold:UNIPROT (local files cannot be imported)`);
        } else if (cmd === 'alphafold' && /^fetch\s+/i.test(rest)) {
          const acc = rest.split(/\s+/)[1]!.toUpperCase();
          if (structure) skip(n, stmt, 'only the first structure is imported');
          else if (!UNIPROT.test(acc)) skip(n, stmt, `"${acc}" is not a UniProt accession`);
          else { structure = { type: 'alphafold', accession: acc }; applied.push(`open AlphaFold ${acc}`); }
        } else if (cmd === 'name') {
          const mm = /^(\S+)\s+(.+)$/.exec(rest);
          if (!mm) { skip(n, stmt, 'name needs a name and a specification'); continue; }
          const err = check(mm[2]!);
          if (err) { skip(n, stmt, `selection not understood: ${err}`); continue; }
          names.set(mm[1]!, mm[2]!); applied.push(`name ${mm[1]} = ${mm[2]}`);
        } else if (cmd === 'show' || cmd === 'cartoon' || cmd === 'surface') {
          const toks = rest.split(/\s+/).filter(Boolean);
          const TARGETS = new Set(['atoms', 'cartoons', 'cartoon', 'surfaces', 'surface', 'ribbons', 'bonds', 'models', 'pseudobonds']);
          const target = toks.length && TARGETS.has(toks[toks.length - 1]!.toLowerCase()) ? toks.pop()!.toLowerCase() : cmd === 'show' ? 'atoms' : cmd;
          const spec = toks.join(' ');
          const selText = specText(spec);
          const type: RepresentationType | null = target === 'atoms' ? (styles.get(selText ?? '') ?? 'ball-and-stick')
            : target === 'cartoons' || target === 'cartoon' ? 'cartoon' : target === 'surfaces' || target === 'surface' ? 'surface' : target === 'ribbons' ? 'backbone' : null;
          if (!type) { skip(n, stmt, `"show ${target}" is not imported`); continue; }
          addRep(n, stmt, selText, type, `${cmd === 'show' ? 'show' : cmd} ${target}`);
        } else if (cmd === 'style') {
          const toks = rest.split(/\s+/).filter(Boolean);
          const kind = (toks.pop() ?? '').toLowerCase();
          const type: RepresentationType | undefined = kind === 'stick' ? 'ball-and-stick' : kind === 'sphere' ? 'spacefill' : kind === 'ball' ? 'ball-and-stick' : undefined;
          if (!type) { skip(n, stmt, `style "${kind}" is not imported (stick, sphere, ball are)`); continue; }
          const spec = toks.join(' ');
          const selText = specText(spec);
          styles.set(selText ?? '', type);
          reps.filter((r) => r.selText === selText && (r.type === 'ball-and-stick' || r.type === 'spacefill')).forEach((r) => { r.type = type; });
          applied.push(`style ${kind}${selText ? ` · ${selText}` : ''}`);
        } else if (cmd === 'color') {
          const toks = rest.split(/\s+/).filter(Boolean);
          if (toks.length < 2) { skip(n, stmt, 'color needs a specification and a colour'); continue; }
          // `color SPEC COLOR target atoms`: from the word "target" on says what to colour; it is not imported
          const t = toks.findIndex((w) => w.toLowerCase() === 'target');
          if (t > 0) toks.length = t;
          const colorWord = toks.pop()!;
          const c = parseColor(colorWord, 'chimerax');
          if (!c) { skip(n, stmt, `colour "${colorWord}" is not in the import table; write it as #rrggbb`); continue; }
          const spec = toks.join(' ');
          colorReps(n, stmt, specText(spec), c);
        } else if (cmd === 'view') skip(n, stmt, 'the camera is not imported');
        else if (/^(hide|set|lighting|graphics|windowsize|save|close|rainbow|transparency|label|measure|distance|contacts|clashes|hbonds|select|size|cofr|clip|turn|move|zoom|movie|camera|bg)$/.test(cmd)) skip(n, stmt, `"${cmd}" is not part of the imported subset`);
        else skip(n, stmt, `unknown or unsupported command "${cmd}"`);
      }
    }
  });

  for (const p of pending) skip(0, `color ${p.color}${p.selText ? ` ${p.selText}` : ''}`, 'colours a selection that is never shown on its own; show it first (the viewer colours what it draws)');

  if (!structure) return { dialect, scene: null, applied, skipped: [...skipped, ...(skipped.length || applied.length ? [] : [{ line: 0, text: '', reason: 'the script is empty' }]), { line: 0, text: '', reason: dialect === 'pymol' ? 'no "fetch <PDB ID>" line: a structure to open is required' : 'no "open <PDB ID>" line: a structure to open is required' }] };

  const scene = createScene({ meta: { title: `Imported ${dialect === 'pymol' ? 'PyMOL' : 'ChimeraX'} script`, generator: 'vizu-import' }, structures: [{ id: 's1', source: structure }] });
  const selIds = new Map<string, string>();
  reps.forEach((r, i) => {
    let selId: string | undefined;
    if (r.selText !== null) {
      selId = selIds.get(r.selText);
      if (!selId) {
        selId = `sel${selIds.size + 1}`;
        selIds.set(r.selText, selId);
        const sel: SelectionDef = { id: selId, label: r.selText, structure: 's1', expr: { dialect: 'semantic', text: `${dialect}{${r.selText}}` } };
        scene.selections.push(sel);
      }
    }
    const def: RepresentationDef = {
      id: `r${i + 1}`, structure: 's1', ...(selId ? { selection: selId } : {}), type: r.type,
      color: r.color ? { kind: 'uniform', color: r.color } : r.type === 'cartoon' ? { kind: 'chain' } : { kind: 'element' },
    };
    scene.representations.push(def);
  });
  return { dialect, scene, applied, skipped };
}
