/** Draw an SVG picture to a PNG of a chosen pixel width with its resolution (dpi) recorded in the file. */
import { setPngDpi } from '@vizu/interactions';

/** the biggest side a canvas may have in the common browsers (Safari's limit is the strictest of them) */
export const MAX_CANVAS_SIDE = 16384;

export async function svgToPng(svg: string, svgWidth: number, svgHeight: number, pixelWidth: number, dpi = 300): Promise<Blob> {
  const w = Math.max(1, Math.round(pixelWidth));
  const h = Math.max(1, Math.round((pixelWidth * svgHeight) / svgWidth));
  if (w > MAX_CANVAS_SIDE || h > MAX_CANVAS_SIDE) throw new Error(`A picture ${w} x ${h} pixels is larger than this browser can draw; choose a smaller size.`);
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const img = new Image();
    img.decoding = 'sync';
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const g = canvas.getContext('2d');
    if (!g) throw new Error('This browser cannot draw the picture.');
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, w, h);
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, 0, 0, w, h);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'));
    if (!blob) throw new Error('The browser could not make a PNG (the picture may be too large for its memory).');
    const tagged = setPngDpi(new Uint8Array(await blob.arrayBuffer()), dpi);
    return new Blob([tagged.buffer.slice(tagged.byteOffset, tagged.byteOffset + tagged.byteLength) as ArrayBuffer], { type: 'image/png' });
  } finally {
    URL.revokeObjectURL(url);
  }
}
