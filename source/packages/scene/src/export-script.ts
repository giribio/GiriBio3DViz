/**
 * Export a GiriBio3DViz scene as a PyMOL (.pml) or ChimeraX (.cxc) command script: the inverse of import-script.ts.
 *
 * What travels: the structure (a PDB entry; an AlphaFold model for ChimeraX), each selection written in that program's own
 * language, how it is shown (sticks, spheres, surface, cartoon, lines, ribbon) and a uniform colour. What does not is
 * listed in `skipped` with the reason and also written into the script as comments, so nobody has to guess:
 *  - selections that use GiriBio3DViz-only terms (ternary:, ab:, protac:, smarts) or the other program's dialect,
 *  - element and per-chain colours, property colouring, opacity, the camera, comments, parts.
 */
import type { RepresentationType, Scene, SelectionDef } from './types';

export interface ExportReport { dialect: 'pymol' | 'chimerax'; text: string; /** one line per thing that could not be exported */ skipped: string[]; exported: number }

const PYMOL_REP: Partial<Record<RepresentationType, string>> = { 'ball-and-stick': 'sticks', spacefill: 'spheres', surface: 'surface', cartoon: 'cartoon', line: 'lines', backbone: 'ribbon' };

/** the inner expression of a semantic selection that is exactly one dialect block: pymol{...} or chimerax{...} */
function inner(sel: SelectionDef, dialect: 'pymol' | 'chimerax'): { ok: true; text: string } | { ok: false; reason: string } {
  const { dialect: d, text } = sel.expr;
  if (d === dialect) return { ok: true, text };
  if (d === 'semantic') {
    const m = /^(pymol|chimerax)\{([\s\S]*)\}$/.exec(text.trim());
    if (m && m[1] === dialect && !/[{}]/.test(m[2]!)) return { ok: true, text: m[2]!.trim() };
    if (m && m[1] !== dialect) return { ok: false, reason: `written in ${m[1] === 'pymol' ? 'PyMOL' : 'ChimeraX'} syntax, which ${dialect === 'pymol' ? 'PyMOL' : 'ChimeraX'} cannot read` };
    return { ok: false, reason: 'uses GiriBio3DViz selection terms that have no equivalent in the other program' };
  }
  return { ok: false, reason: `a ${d} selection has no ${dialect === 'pymol' ? 'PyMOL' : 'ChimeraX'} equivalent` };
}

const safeName = (id: string) => id.replace(/[^A-Za-z0-9_]/g, '_').replace(/^(\d)/, '_$1');

export function exportScript(scene: Scene, dialect: 'pymol' | 'chimerax'): ExportReport {
  const lines: string[] = [];
  const skipped: string[] = [];
  let exported = 0;
  const skip = (what: string, why: string) => { skipped.push(`${what}: ${why}`); lines.push(`# not exported - ${what}: ${why}`); };
  const prog = dialect === 'pymol' ? 'PyMOL' : 'ChimeraX';

  lines.push(`# ${scene.meta.title ?? 'GiriBio3DViz scene'}`, `# Exported from GiriBio3DViz as a ${prog} script. Lines starting "# not exported" were not carried over.`);

  const st = scene.structures[0];
  if (!st) { skip('structure', 'the scene has no structure'); return { dialect, text: lines.join('\n') + '\n', skipped, exported } as ExportReport; }
  if (scene.structures.length > 1) skip('structures', 'only the first structure is exported');
  if (st.source.type === 'pdb-id') { lines.push(dialect === 'pymol' ? `fetch ${st.source.id}` : `open ${st.source.id.toLowerCase()}`); exported++; }
  else if (st.source.type === 'alphafold') {
    if (dialect === 'chimerax') { lines.push(`open alphafold:${st.source.accession}`); exported++; }
    else skip('structure', `AlphaFold model ${st.source.accession} has no fetch command in PyMOL; load the file from alphafold.ebi.ac.uk`);
  } else skip('structure', `a ${st.source.type} structure source cannot be written as a fetch command`);
  if ((st.model ?? 1) > 1) skip('model', `model ${st.model} of the entry (PyMOL/ChimeraX scripts here open the first model)`);

  const names = new Map<string, string>(); // selection id -> expression text
  for (const rep of scene.representations) {
    const sel = rep.selection ? scene.selections.find((s) => s.id === rep.selection) : undefined;
    const label = sel?.label ?? rep.id;
    const type = PYMOL_REP[rep.type];
    if (!type) { skip(label, `${rep.type} is not exported`); continue; }
    let expr: string | null = null;
    if (sel) {
      const r = inner(sel, dialect);
      if (!r.ok) { skip(label, r.reason); continue; }
      expr = r.text;
    }
    const color = rep.color.kind === 'uniform' ? rep.color.color.toLowerCase() : null;
    if (rep.color.kind !== 'uniform' && rep.color.kind !== 'element') skip(`${label} colour`, `${rep.color.kind} colouring is not exported`);
    if (rep.opacity !== undefined && rep.opacity < 1) skip(`${label} opacity`, 'transparency is not exported');

    if (dialect === 'pymol') {
      let target = 'all';
      if (expr !== null) {
        let name = safeName(sel!.id);
        if (names.has(name) && names.get(name) !== expr) name = `${name}_${names.size}`;
        if (!names.has(name)) { lines.push(`select ${name}, ${expr}`); names.set(name, expr); }
        target = name;
      }
      lines.push(`show ${type}, ${target}`);
      if (color) lines.push(`color 0x${color.slice(1)}, ${target}`);
    } else {
      const spec = expr ?? 'all';
      if (rep.type === 'cartoon') lines.push(`cartoon ${spec}`);
      else if (rep.type === 'surface') lines.push(`surface ${spec}`);
      else if (rep.type === 'ball-and-stick') lines.push(`show ${spec} atoms`, `style ${spec} stick`);
      else if (rep.type === 'spacefill') lines.push(`show ${spec} atoms`, `style ${spec} sphere`);
      else { skip(label, `${rep.type} has no ChimeraX equivalent here`); continue; }
      if (color) lines.push(`color ${spec} ${color}`);
    }
    exported++;
  }
  if (scene.camera) skip('camera', 'the view is not exported (view matrices are not converted between programs)');
  if (scene.comments.length) skip('comments', `${scene.comments.length} comment${scene.comments.length === 1 ? '' : 's'} have no script equivalent`);
  return { dialect, text: lines.join('\n') + '\n', skipped, exported };
}
