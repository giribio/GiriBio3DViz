/**
 * A small SYNTHETIC mmCIF that looks like an AlphaFold Database file (one polymer chain, pLDDT in the B-factor column)
 * with pLDDT values chosen by the test. The coordinates are a zig-zag backbone, not a real fold: it exists only so the
 * confidence colouring can be checked against numbers we set ourselves. Real AlphaFold files were checked by hand
 * against the database's published band fractions (see the notes in the Phase 2 log).
 */
export function syntheticAlphaFold(plddt: number[], accession = 'P12345'): string {
  const n = plddt.length;
  const seq = 'A'.repeat(n);
  const rows: string[] = [];
  let id = 1;
  for (let r = 1; r <= n; r++) {
    const x = r * 3.8, y = r % 2 === 0 ? 0.8 : -0.8;
    const atoms: [string, string, number, number, number][] = [
      ['N', 'N', x - 1.3, y, 0], ['CA', 'C', x, y, 0], ['C', 'C', x + 1.3, y + 0.3, 0], ['O', 'O', x + 1.6, y + 1.4, 0],
    ];
    for (const [name, el, ax, ay, az] of atoms) {
      rows.push(`ATOM ${id++} ${el} ${name} . ALA A 1 ${r} ? ${ax.toFixed(3)} ${ay.toFixed(3)} ${az.toFixed(3)} 1.00 ${plddt[r - 1]!.toFixed(2)} ${r} ALA A ${name} 1`);
    }
  }
  return [
    `data_AF-${accession}-F1`,
    '_entry.id AF-SYNTHETIC',
    `_struct.title 'SYNTHETIC TEST MODEL ${accession}'`,
    'loop_', '_entity.id', '_entity.type', '_entity.pdbx_description',
    `1 polymer 'Synthetic test protein'`,
    'loop_', '_entity_poly.entity_id', '_entity_poly.type', '_entity_poly.pdbx_seq_one_letter_code_can', '_entity_poly.pdbx_strand_id',
    `1 'polypeptide(L)' ${seq} A`,
    'loop_', '_entity_poly_seq.entity_id', '_entity_poly_seq.num', '_entity_poly_seq.mon_id', '_entity_poly_seq.hetero',
    ...Array.from({ length: n }, (_, i) => `1 ${i + 1} ALA n`),
    'loop_', '_struct_asym.id', '_struct_asym.entity_id', 'A 1',
    'loop_',
    '_atom_site.group_PDB', '_atom_site.id', '_atom_site.type_symbol', '_atom_site.label_atom_id', '_atom_site.label_alt_id', '_atom_site.label_comp_id',
    '_atom_site.label_asym_id', '_atom_site.label_entity_id', '_atom_site.label_seq_id', '_atom_site.pdbx_PDB_ins_code',
    '_atom_site.Cartn_x', '_atom_site.Cartn_y', '_atom_site.Cartn_z', '_atom_site.occupancy', '_atom_site.B_iso_or_equiv',
    '_atom_site.auth_seq_id', '_atom_site.auth_comp_id', '_atom_site.auth_asym_id', '_atom_site.auth_atom_id', '_atom_site.pdbx_PDB_model_num',
    ...rows,
    '',
  ].join('\n');
}
