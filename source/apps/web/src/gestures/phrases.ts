/**
 * Turn what someone typed or said ("show the interface", "zoom to the ligand") into one of the app's commands.
 * Plain word matching against the command titles and keywords: no network, no model. Anything unsure is refused rather than
 * guessed, because a wrong command run from across the room is worse than "I did not catch that".
 */
import type { Command } from '../palette';

const FILLER = new Set(['show', 'me', 'the', 'a', 'an', 'please', 'to', 'of', 'and', 'my', 'this', 'can', 'you', 'now', 'it', 'for', 'with', 'in', 'on', 'i', 'want', 'see', 'let', 'lets', 'us', 'just']);
const stem = (w: string) => w.replace(/(ies)$/, 'y').replace(/(es|s)$/, (m, _g, off, str: string) => (str.length - m.length >= 3 ? '' : m));
const words = (t: string) => t.toLowerCase().replace(/[^a-z0-9\s-]/g, ' ').split(/\s+/).filter(Boolean);
const content = (t: string) => words(t).filter((w) => !FILLER.has(w)).map(stem);

export type Heard =
  | { kind: 'command'; command: Command; score: number }
  | { kind: 'action'; action: 'reset-view' | 'lock' | 'unlock' | 'stop-listening' }
  | { kind: 'unavailable'; command: Command; reason: string }
  | { kind: 'none'; reason: string };

export function interpret(text: string, commands: Command[]): Heard {
  const say = words(text).join(' ');
  if (!say) return { kind: 'none', reason: 'Nothing was heard.' };
  if (/^(reset|home|default) (the )?(view|camera)$|^reset$/.test(say)) return { kind: 'action', action: 'reset-view' };
  if (/^(unlock|resume|continue)( tracking| gestures)?$/.test(say)) return { kind: 'action', action: 'unlock' };
  if (/^(lock|pause|freeze)( tracking| gestures)?$/.test(say)) return { kind: 'action', action: 'lock' };
  if (/^(stop|quit|exit) (listening|voice)$|^stop$/.test(say)) return { kind: 'action', action: 'stop-listening' };
  const heard = content(text);
  if (!heard.length) return { kind: 'none', reason: `I did not catch a command in "${text}".` };
  const cands: { c: Command; cover: number; fit: number }[] = [];
  for (const c of commands) {
    const title = content(c.title), hay = new Set([...title, ...content(`${c.group} ${c.keywords ?? ''}`)]);
    const hit = heard.filter((w) => hay.has(w)).length;
    const cover = hit / heard.length; // how much of what was said this command explains
    const fit = title.length ? title.filter((w) => heard.includes(w)).length / title.length : 0; // how much of the command was said
    if (hit >= 1 && cover >= 0.75) cands.push({ c, cover, fit });
  }
  cands.sort((a, b) => b.cover + b.fit - (a.cover + a.fit));
  const best = cands[0];
  if (!best) return { kind: 'none', reason: `I did not find a command for "${text}". Try the name as in the Ctrl+K list.` };
  // several commands fit and what was said is only a small part of the best one: too vague to run
  if (cands.length > 1 && (best.fit < 0.6 || Math.abs(cands[1]!.cover + cands[1]!.fit - (best.cover + best.fit)) < 1e-9)) return { kind: 'none', reason: `"${text}" matches more than one command. Say a little more.` };
  const why = best.c.unavailable?.() ?? null;
  return why ? { kind: 'unavailable', command: best.c, reason: why } : { kind: 'command', command: best.c, score: best.cover + best.fit };
}

// ---- speech recognition (optional)
interface SpeechResultEvent { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }>; resultIndex: number }
interface Recognition { lang: string; continuous: boolean; interimResults: boolean; start(): void; stop(): void; onresult: ((e: SpeechResultEvent) => void) | null; onerror: ((e: { error: string }) => void) | null; onend: (() => void) | null }
type RecognitionCtor = new () => Recognition;

export function speechSupported(): boolean {
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return !!(w.SpeechRecognition ?? w.webkitSpeechRecognition);
}

/** Starts listening; returns a stop function. In Chrome and Edge the browser sends the audio to its vendor's speech service. */
export function listen(onText: (t: string) => void, onProblem: (m: string) => void, onEnd: () => void): () => void {
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
  if (!Ctor) { onProblem('This browser has no speech recognition.'); onEnd(); return () => {}; }
  const r = new Ctor();
  r.lang = document.documentElement.lang || 'en-US';
  r.continuous = true;
  r.interimResults = false;
  r.onresult = (e) => { for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i]!.isFinal) onText(e.results[i]![0]!.transcript.trim()); };
  r.onerror = (e) => onProblem(e.error === 'not-allowed' ? 'The microphone was blocked. Allow it for this page and try again.' : e.error === 'no-speech' ? 'No speech was heard.' : e.error === 'network' ? 'The browser speech service could not be reached.' : `Speech recognition stopped: ${e.error}`);
  r.onend = onEnd;
  r.start();
  return () => { r.onend = onEnd; try { r.stop(); } catch { /* already stopped */ } };
}
