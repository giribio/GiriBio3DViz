import type { ColorSpec, Scene, StructureDef } from './types';

/**
 * Best-effort export of the MolViewSpec-compatible subset (download -> parse ->
 * structure -> component -> representation -> color). Anything MolViewSpec
 * cannot express (semantic/SMARTS/legacy-dialect selections, modality parts,
 * comments, inline data) is dropped and reported in `warnings` so nothing is
 * silently lost. NOTE: output shape follows MolViewSpec v1 from the published
 * tree format; it has not yet been validated against a Mol* MVS loader.
 */
type Node = { kind: string; params?: Record<string, unknown>; children?: Node[] };

const FORMAT_MAP: Record<string, string> = { mmcif: 'mmcif', bcif: 'bcif', pdb: 'pdb' };

function colorNode(c: ColorSpec, warnings: string[], where: string): Node | null {
  if (c.kind === 'uniform') return { kind: 'color', params: { color: c.color } };
  warnings.push(`${where}: ${c.kind === 'property' ? `property colouring "${c.property}"` : `${c.kind} colouring`} is not exported (MolViewSpec needs explicit per-selector colours)`);
  return null;
}

export function toMolViewSpec(scene: Scene): { mvs: unknown; warnings: string[] } {
  const warnings: string[] = [];
  const children: Node[] = [];

  for (const s of scene.structures as StructureDef[]) {
    const src = s.source;
    let download: Node;
    let format: string;
    if (src.type === 'url' && FORMAT_MAP[src.format]) {
      download = { kind: 'download', params: { url: src.url } };
      format = FORMAT_MAP[src.format]!;
    } else if (src.type === 'pdb-id') {
      download = { kind: 'download', params: { url: `https://www.ebi.ac.uk/pdbe/entry-files/download/${src.id.toLowerCase()}.bcif` } };
      format = 'bcif';
    } else {
      warnings.push(`structures[${s.id}]: source type/format not exportable to MolViewSpec`);
      continue;
    }
    const struct: Node = {
      kind: 'structure',
      params: { type: s.assembly?.type === 'assembly' ? 'assembly' : 'model', ...(s.assembly?.id ? { assembly_id: s.assembly.id } : {}) },
      children: [],
    };
    for (const r of scene.representations.filter((x) => x.structure === s.id)) {
      let selector: unknown = 'all';
      if (r.selection) {
        const sel = scene.selections.find((x) => x.id === r.selection);
        if (sel?.expr.dialect === 'mvs') {
          try { selector = JSON.parse(sel.expr.text); } catch { warnings.push(`selections[${sel.id}]: mvs selector is not valid JSON; used whole structure`); }
        } else {
          warnings.push(`representations[${r.id}]: "${sel?.expr.dialect}" selection "${sel?.label}" has no MolViewSpec equivalent; representation applied to the whole structure`);
        }
      }
      const rep: Node = { kind: 'representation', params: { type: r.type === 'ball-and-stick' ? 'ball_and_stick' : r.type }, children: [] };
      const col = colorNode(r.color, warnings, `representations[${r.id}]`);
      if (col) rep.children!.push(col);
      struct.children!.push({ kind: 'component', params: { selector }, children: [rep] });
    }
    children.push({ ...download, children: [{ kind: 'parse', params: { format }, children: [struct] }] });
  }
  if (scene.parts.length) warnings.push(`${scene.parts.length} modality part(s) not exported (no MolViewSpec equivalent)`);
  if (scene.comments.length) warnings.push(`${scene.comments.length} comment(s) not exported`);

  const mvs: Record<string, unknown> = {
    metadata: { version: '1', title: scene.meta.title, timestamp: scene.meta.created ?? new Date(0).toISOString() },
    root: { kind: 'root', children },
  };
  if (scene.camera) {
    (mvs.root as Node).children!.push({
      kind: 'camera',
      params: { target: scene.camera.target, position: scene.camera.position, up: scene.camera.up },
    });
  }
  return { mvs, warnings };
}
