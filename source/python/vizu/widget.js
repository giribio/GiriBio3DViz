function render({ model, el }) {
  const origin = location.origin;
  const viewer = new URL(model.get('viewer_url'));
  viewer.searchParams.set('embed', '1');
  viewer.searchParams.set('gov', '0');
  viewer.searchParams.set('bridge', origin);
  const frame = document.createElement('iframe');
  frame.src = viewer.toString();
  frame.title = 'GiriBio3DViz molecular viewer';
  frame.style.cssText = 'width:100%;border:1px solid #d0d7de;border-radius:6px;height:' + model.get('height') + 'px';
  frame.allow = 'fullscreen';
  el.appendChild(frame);
  const target = viewer.origin;

  const pending = new Map();
  let seq = 0;
  const call = (cmd, args) => new Promise((resolve) => {
    const id = 'w' + (++seq);
    pending.set(id, resolve);
    frame.contentWindow.postMessage({ vizu: 1, id, cmd, args: args || {} }, target);
    setTimeout(() => { if (pending.has(id)) { pending.delete(id); resolve({ ok: false, error: 'the viewer did not answer in time' }); } }, 120000);
  });
  const fail = (what, r) => model.set('errors', model.get('errors').concat([what + ': ' + r.error]).slice(-20));

  window.addEventListener('message', (e) => {
    if (e.source !== frame.contentWindow || e.origin !== target) return;
    const d = e.data;
    if (!d || d.vizu !== 1) return;
    if (d.event === 'ready') { model.set('ready', true); model.save_changes(); return; }
    const fn = pending.get(d.id);
    if (fn) { pending.delete(d.id); fn(d); }
  });

  const refresh = async () => {
    const r = await call('state');
    if (r.ok) { model.set('state', r.result); model.save_changes(); }
  };
  let queue = Promise.resolve();
  model.on('msg:custom', (m) => {
    // commands run one after another, in the order Python sent them
    queue = queue.then(async () => {
      const r = await call(m.cmd, m.args);
      if (!r.ok) { fail(m.cmd, r); model.save_changes(); return; }
      if (m.cmd === 'select') { model.set('selection', r.result); }
      if (m.cmd === 'screenshot') { model.set('screenshot_png', r.result.png); }
      if (m.cmd === 'scene.get') { model.set('scene', r.result); }
      model.save_changes();
      if (['load', 'scene.apply', 'style', 'style.clear', 'ligand'].includes(m.cmd)) await refresh();
    });
  });
}
export default { render };
