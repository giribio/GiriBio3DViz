/**
 * PNG resolution tag. A browser writes a PNG with no physical size, so "300 dpi" has to be stamped into the file: a pHYs chunk
 * (pixels per metre) right after the header, which Word, PowerPoint, Illustrator and journals' upload checkers read.
 */
const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

let table: Uint32Array | null = null;
function crc32(bytes: Uint8Array): number {
  if (!table) {
    table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0; }
  }
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = table[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
const u32 = (b: Uint8Array, o: number) => ((b[o]! << 24) | (b[o + 1]! << 16) | (b[o + 2]! << 8) | b[o + 3]!) >>> 0;
const put32 = (b: Uint8Array, o: number, v: number) => { b[o] = (v >>> 24) & 255; b[o + 1] = (v >>> 16) & 255; b[o + 2] = (v >>> 8) & 255; b[o + 3] = v & 255; };
const isPng = (b: Uint8Array) => b.length > 33 && SIGNATURE.every((v, i) => b[i] === v);
const type = (b: Uint8Array, o: number) => String.fromCharCode(b[o]!, b[o + 1]!, b[o + 2]!, b[o + 3]!);

/** pixels per metre for a resolution in dots per inch (300 dpi = 11811) */
export const dpiToPixelsPerMetre = (dpi: number) => Math.round(dpi / 0.0254);

/** the PNG with its resolution set to `dpi` (any existing pHYs chunk is replaced). Throws if the bytes are not a PNG. */
export function setPngDpi(png: Uint8Array, dpi: number): Uint8Array {
  if (!isPng(png)) throw new Error('Not a PNG file');
  const ppm = dpiToPixelsPerMetre(dpi);
  // copy the chunks, dropping any pHYs, and put the new one straight after IHDR
  const chunks: Uint8Array[] = [];
  let ihdrEnd = 8;
  for (let o = 8; o + 12 <= png.length;) {
    const len = u32(png, o);
    const end = o + 12 + len;
    if (end > png.length) throw new Error('Damaged PNG file');
    if (type(png, o + 4) === 'IHDR') ihdrEnd = end;
    else if (type(png, o + 4) !== 'pHYs') chunks.push(png.subarray(o, end));
    o = end;
  }
  const phys = new Uint8Array(21);
  put32(phys, 0, 9);
  phys.set([0x70, 0x48, 0x59, 0x73], 4); // "pHYs"
  put32(phys, 8, ppm); put32(phys, 12, ppm); phys[16] = 1; // unit: metre
  put32(phys, 17, crc32(phys.subarray(4, 17)));
  const total = 8 + (ihdrEnd - 8) + phys.length + chunks.reduce((n, c) => n + c.length, 0);
  const out = new Uint8Array(total);
  out.set(png.subarray(0, ihdrEnd), 0);
  let p = ihdrEnd;
  out.set(phys, p); p += phys.length;
  for (const c of chunks) { out.set(c, p); p += c.length; }
  return out;
}

/** the resolution recorded in a PNG in dots per inch, or null when it has none */
export function readPngDpi(png: Uint8Array): number | null {
  if (!isPng(png)) return null;
  for (let o = 8; o + 12 <= png.length;) {
    const len = u32(png, o);
    if (type(png, o + 4) === 'pHYs' && len === 9 && png[o + 16] === 1) return Math.round(u32(png, o + 8) * 0.0254);
    o += 12 + len;
  }
  return null;
}

/** pixel size of a figure printed at `widthInches` wide, for the given aspect ratio (height / width) */
export function printSize(widthInches: number, aspect: number, dpi = 300): { width: number; height: number } {
  return { width: Math.max(1, Math.round(widthInches * dpi)), height: Math.max(1, Math.round(widthInches * dpi * aspect)) };
}
