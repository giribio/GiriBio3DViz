import { describe, expect, it } from 'vitest';
import { interpret } from './phrases';
import type { Command } from '../palette';

const cmd = (id: string, group: string, title: string, keywords = '', unavailable?: string): Command => ({ id, group, title, keywords, run: () => {}, unavailable: unavailable ? () => unavailable : undefined });
const commands = [
  cmd('interface', 'Analyse', 'Show the interface residues in 3D', 'target ligase protein-protein', 'Needs a degrader'),
  cmd('zoom-ligand', 'View', 'Zoom to the ligand'),
  cmd('zoom-complex', 'View', 'Zoom to the whole structure'),
  cmd('png', 'Share', 'Save a picture of the 3D view (PNG)', 'image screenshot export'),
  cmd('home', 'Open', 'Go to the start screen', 'examples help'),
  cmd('open-degrader', 'Open', 'Example: degrader complex (MZ1, PDB 5T35)', 'protac ternary'),
  cmd('open-glue', 'Open', 'Example: molecular glue (CC-885, PDB 5HXB)', 'cereblon'),
];

describe('typed and spoken shortcuts', () => {
  it('finds the command from natural phrasing', () => {
    const id = (t: string) => { const r = interpret(t, commands); return r.kind === 'command' || r.kind === 'unavailable' ? r.command.id : r.kind; };
    expect(id('zoom to the ligand')).toBe('zoom-ligand');
    expect(id('Zoom to ligand please')).toBe('zoom-ligand');
    expect(id('zoom to the whole structure')).toBe('zoom-complex');
    expect(id('save a screenshot')).toBe('png');
    expect(id('go to the start screen')).toBe('home');
    expect(id('open the degrader example')).toBe('open-degrader');
  });
  it('says why when the command cannot run now', () => {
    const r = interpret('show the interface', commands);
    expect(r.kind).toBe('unavailable');
    if (r.kind === 'unavailable') expect(r.reason).toBe('Needs a degrader');
  });
  it('refuses nonsense and ambiguity instead of guessing', () => {
    expect(interpret('make me a sandwich', commands).kind).toBe('none');
    expect(interpret('zoom', commands).kind).toBe('none');
    expect(interpret('', commands).kind).toBe('none');
    expect(interpret('the', commands).kind).toBe('none');
  });
  it('knows the few built-in actions', () => {
    const a = (t: string) => { const r = interpret(t, commands); return r.kind === 'action' ? r.action : r.kind; };
    expect(a('reset the view')).toBe('reset-view');
    expect(a('reset')).toBe('reset-view');
    expect(a('lock')).toBe('lock');
    expect(a('pause tracking')).toBe('lock');
    expect(a('unlock')).toBe('unlock');
    expect(a('stop listening')).toBe('stop-listening');
  });
});
