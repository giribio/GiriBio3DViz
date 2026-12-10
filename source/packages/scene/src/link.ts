import { parseScene, serializeScene } from './serialize';
import type { Scene } from './types';

/**
 * Share-link encoding: scene JSON -> deflate -> base64url, carried in the URL
 * fragment (`#scene=...`). The fragment is never sent to a server, so a link
 * does not leak a proprietary scene to the host. Prefix "z." = compressed,
 * "j." = plain (used where CompressionStream is unavailable).
 */
const toB64Url = (bytes: Uint8Array) => {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const fromB64Url = (t: string) => {
  const s = atob(t.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (t.length % 4)) % 4));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
};

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(stream as unknown as ReadableWritablePair));
  return new Uint8Array(await out.arrayBuffer());
}

export async function encodeSceneToToken(scene: Scene): Promise<string> {
  const bytes = new TextEncoder().encode(serializeScene(scene, false));
  if (typeof CompressionStream === 'undefined') return 'j.' + toB64Url(bytes);
  return 'z.' + toB64Url(await pipe(bytes, new CompressionStream('deflate-raw')));
}

export async function decodeSceneFromToken(token: string): Promise<Scene> {
  const kind = token.slice(0, 2);
  const body = fromB64Url(token.slice(2));
  if (kind === 'j.') return parseScene(new TextDecoder().decode(body));
  if (kind === 'z.') return parseScene(new TextDecoder().decode(await pipe(body, new DecompressionStream('deflate-raw'))));
  throw new Error('Unrecognised scene link');
}

/** Browsers/chat apps truncate very long URLs; warn above this and prefer a stored scene id. */
export const RECOMMENDED_MAX_LINK_CHARS = 8000;

export async function sceneToShareUrl(scene: Scene, baseUrl: string): Promise<{ url: string; tooLong: boolean }> {
  const url = `${baseUrl.split('#')[0]}#scene=${await encodeSceneToToken(scene)}`;
  return { url, tooLong: url.length > RECOMMENDED_MAX_LINK_CHARS };
}

export async function sceneFromUrl(url: string): Promise<Scene | null> {
  const m = /[#&]scene=([^&]+)/.exec(url.includes('#') ? url.slice(url.indexOf('#')) : '');
  return m?.[1] ? decodeSceneFromToken(m[1]) : null;
}
