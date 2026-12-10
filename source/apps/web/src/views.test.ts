import { describe, expect, it } from 'vitest';
import { SavedViews, ViewHistory, sameView, type CameraView } from './views';

const v = (x: number, up: [number, number, number] = [0, 1, 0]): CameraView => ({ position: [x, 0, 100], target: [0, 0, 0], up, radius: 30 });
const memory = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, s: string) => void m.set(k, s), m }; };

describe('view history', () => {
  it('undo and redo walk along the views the camera rested at', () => {
    const h = new ViewHistory();
    h.push(v(0)); h.push(v(10)); h.push(v(20));
    expect(h.canUndo).toBe(true);
    expect(h.undo()!.position[0]).toBe(10);
    expect(h.undo()!.position[0]).toBe(0);
    expect(h.undo()).toBeNull();
    expect(h.redo()!.position[0]).toBe(10);
    expect(h.redo()!.position[0]).toBe(20);
    expect(h.redo()).toBeNull();
  });
  it('the view just restored is not recorded again, but a real move after undo drops the redo branch', () => {
    const h = new ViewHistory();
    h.push(v(0)); h.push(v(10)); h.push(v(20));
    const back = h.undo()!;
    h.push(back); // the camera settles at the restored view
    expect(h.size).toBe(3);
    expect(h.canRedo).toBe(true);
    h.push(v(55));
    expect(h.canRedo).toBe(false);
    expect(h.undo()!.position[0]).toBe(10);
  });
  it('ignores a settle that did not move anything visible, and keeps at most `max` views', () => {
    const h = new ViewHistory(3);
    h.push(v(0)); h.push(v(0.01));
    expect(h.size).toBe(1);
    for (let i = 1; i <= 6; i++) h.push(v(i * 10));
    expect(h.size).toBe(3);
    expect(h.current!.position[0]).toBe(60);
  });
  it('a turn of the up vector counts as a different view (roll)', () => {
    expect(sameView(v(0), v(0, [0.2, 0.98, 0]))).toBe(false);
  });
});

describe('saved views', () => {
  it('saves per structure, replaces a view of the same name, and forgets', () => {
    const st = memory();
    const s = new SavedViews(st);
    expect(s.save('5T35:1000', '  Linker   close-up ', v(5), 1)).toBe('Linker close-up');
    s.save('5T35:1000', 'overview', v(9), 2);
    s.save('5T35:1000', 'LINKER close-up', v(7), 3);
    expect(s.list('5T35:1000').map((e) => e.name)).toEqual(['overview', 'LINKER close-up']);
    expect(s.list('1N8Z:2000')).toEqual([]);
    expect(new SavedViews(st).find('5T35:1000', 'overview')!.view.position[0]).toBe(9); // survives a new session
    s.remove('5T35:1000', 'overview');
    expect(s.list('5T35:1000')).toHaveLength(1);
  });
  it('gives an unnamed view a name', () => {
    expect(new SavedViews(memory()).save('k', '   ', v(1))).toBe('View 1');
  });
  it('a damaged or hostile store is ignored', () => {
    const st = memory();
    st.setItem('vizu.views', '{"k":[{"name":"x","view":{"position":"no"}},{"name":"ok","view":{"position":[1,2,3],"target":[0,0,0],"up":[0,1,0],"radius":5}}]}');
    expect(new SavedViews(st).list('k').map((e) => e.name)).toEqual(['ok']);
    st.setItem('vizu.views', 'not json');
    expect(new SavedViews(st).list('k')).toEqual([]);
    expect(() => new SavedViews(null).save('k', 'a', v(1))).not.toThrow();
  });
});
