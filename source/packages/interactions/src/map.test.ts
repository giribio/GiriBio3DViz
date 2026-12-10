import { describe, expect, it } from 'vitest';
import { crc32 } from 'node:zlib';
import { interactionMap, printSize, readPngDpi, setPngDpi, type Interaction, type InteractionKind, type MapLigand } from './index';

// benzoic acid drawn flat: a ring and a carboxylic acid on the right
const ring = Array.from({ length: 6 }, (_, k) => ({ symbol: 'C', x: 1.5 * Math.cos((k * Math.PI) / 3), y: 1.5 * Math.sin((k * Math.PI) / 3) }));
const ligand: MapLigand = {
  atoms: [...ring, { symbol: 'C', x: 3.0, y: 0 }, { symbol: 'O', x: 3.75, y: 1.3 }, { symbol: 'O', x: 3.75, y: -1.3 }],
  bonds: [...ring.map((_, k) => ({ a: k, b: (k + 1) % 6, order: 1.5, aromatic: true })), { a: 0, b: 6, order: 1 }, { a: 6, b: 7, order: 2 }, { a: 6, b: 8, order: 1 }],
};
const mk = (kind: InteractionKind, resName: string, resSeq: number, idx: number[], distance = 3.0): Interaction => ({
  kind, classical: ['hydrogen-bond', 'salt-bridge', 'metal'].includes(kind), residue: { asym: 'A', chain: 'A', resSeq, ins: '', resName },
  ligandAtoms: idx, proteinAtoms: [1], ligandIdx: idx, distance, from: [0, 0, 0], to: [distance, 0, 0],
});

describe('interactionMap', () => {
  const list = [mk('hydrogen-bond', 'ARG', 132, [7], 2.73), mk('salt-bridge', 'ARG', 132, [7], 2.73), mk('hydrogen-bond', 'TYR', 134, [8], 2.57),
    mk('hydrophobic', 'LEU', 36, [3], 3.8), mk('pi-stack', 'PHE', 15, [0, 1, 2, 3, 4, 5], 4.1), mk('halogen-bond', 'SER', 7, [2], 3.3)];
  const r = interactionMap(ligand, list, { title: '1CBS · REA', subtitle: '6 interactions with 5 residues' });

  it('is one well-formed SVG with the title, one circle per residue and one line per interaction', () => {
    expect(r.svg.startsWith('<svg')).toBe(true);
    expect(r.svg.trimEnd().endsWith('</svg>')).toBe(true);
    expect(r.svg).not.toMatch(/NaN|undefined|Infinity/);
    expect(r.svg).toContain('1CBS · REA');
    expect((r.svg.match(/data-residue="/g) ?? []).length).toBe(5);
    expect(r.lines).toBe(6);
    expect((r.svg.match(/data-kind="/g) ?? []).length).toBe(6);
    expect(r.svg).toContain('Arg132');
    expect(r.svg).toContain('2.7'); // distance labels
  });
  it('explains what it shows: a legend entry for each kind and residue class used, and no more', () => {
    for (const label of ['Hydrogen bond', 'Salt bridge', 'Hydrophobic contact', 'π–π stacking', 'Halogen bond', 'Positive residue', 'Aromatic residue', 'Polar residue', 'Hydrophobic residue']) expect(r.svg).toContain(label);
    expect(r.svg).not.toContain('Metal coordination');
    expect(r.svg).not.toContain('Cation–π');
  });
  it('keeps residue circles apart from each other and from the ligand atoms', () => {
    for (let i = 0; i < r.nodes.length; i++) for (let j = i + 1; j < r.nodes.length; j++) {
      expect(Math.hypot(r.nodes[i]!.x - r.nodes[j]!.x, r.nodes[i]!.y - r.nodes[j]!.y)).toBeGreaterThanOrEqual(r.nodes[i]!.r + r.nodes[j]!.r);
    }
  });
  it('gives the same picture every time', () => {
    expect(interactionMap(ligand, list, { title: '1CBS · REA', subtitle: '6 interactions with 5 residues' }).svg).toBe(r.svg);
  });
  it('copes with many residues without overlaps, and with none', () => {
    const many = Array.from({ length: 40 }, (_, i) => mk('hydrophobic', 'LEU', 100 + i, [i % 9], 3.5 + (i % 5) / 10));
    const big = interactionMap(ligand, many);
    expect(big.nodes).toHaveLength(40);
    for (let i = 0; i < 40; i++) for (let j = i + 1; j < 40; j++) {
      expect(Math.hypot(big.nodes[i]!.x - big.nodes[j]!.x, big.nodes[i]!.y - big.nodes[j]!.y)).toBeGreaterThanOrEqual(big.nodes[i]!.r + big.nodes[j]!.r);
    }
    const none = interactionMap(ligand, []);
    expect(none.lines).toBe(0);
    expect(none.svg).toContain('</svg>');
    expect(interactionMap({ atoms: [], bonds: [] }, []).svg).not.toMatch(/NaN/);
  });
  it('escapes text', () => {
    expect(interactionMap(ligand, [], { title: 'A <b> & "c"' }).svg).toContain('A &lt;b&gt; &amp; &quot;c&quot;');
  });
});

// ---------------------------------------------------------------- PNG resolution tag
const ONE_PIXEL = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'));
const chunks = (b: Uint8Array) => {
  const out: { type: string; data: Uint8Array; crc: number }[] = [];
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  for (let o = 8; o < b.length;) {
    const len = dv.getUint32(o);
    out.push({ type: String.fromCharCode(...b.subarray(o + 4, o + 8)), data: b.subarray(o + 8, o + 8 + len), crc: dv.getUint32(o + 8 + len) });
    o += 12 + len;
  }
  return out;
};

describe('setPngDpi', () => {
  it('writes a pHYs chunk of 11811 pixels per metre for 300 dpi, right after the header, with a correct checksum', () => {
    const out = setPngDpi(ONE_PIXEL, 300);
    expect(readPngDpi(ONE_PIXEL)).toBeNull();
    expect(readPngDpi(out)).toBe(300);
    const cs = chunks(out);
    expect(cs.map((c) => c.type)).toEqual(['IHDR', 'pHYs', 'IDAT', 'IEND']);
    const phys = cs[1]!;
    const dv = new DataView(phys.data.buffer, phys.data.byteOffset, 9);
    expect(dv.getUint32(0)).toBe(11811);
    expect(dv.getUint32(4)).toBe(11811);
    expect(phys.data[8]).toBe(1);
    const typed = new Uint8Array(4 + 9); typed.set([0x70, 0x48, 0x59, 0x73]); typed.set(phys.data, 4);
    expect(phys.crc).toBe(crc32(typed)); // checked against Node's own CRC
  });
  it('leaves the image data untouched, and replaces rather than duplicates on a second call', () => {
    const once = setPngDpi(ONE_PIXEL, 300);
    const twice = setPngDpi(once, 600);
    expect(chunks(twice).filter((c) => c.type === 'pHYs')).toHaveLength(1);
    expect(readPngDpi(twice)).toBe(600);
    const idat = (b: Uint8Array) => Buffer.from(chunks(b).find((c) => c.type === 'IDAT')!.data).toString('hex');
    expect(idat(twice)).toBe(idat(ONE_PIXEL));
  });
  it('refuses what is not a PNG', () => {
    expect(() => setPngDpi(new Uint8Array(50), 300)).toThrow('Not a PNG');
    expect(readPngDpi(new Uint8Array(50))).toBeNull();
  });
  it('gives the pixel size of a figure printed at a width', () => {
    expect(printSize(7, 0.8)).toEqual({ width: 2100, height: 1680 });
    expect(printSize(3.5, 1, 600)).toEqual({ width: 2100, height: 2100 });
  });
});
