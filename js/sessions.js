// Sessions: separate graphs you can open, copy (to experiment), rename and delete.
// Each one has its own nodes, links, notes, history and receipt photos; both of you see the same list.
import { COLS, SCANS } from './store.js';
import { esc, uid } from './util.js';
import { confirmBox, toast } from './ui.js';

const ALL = [...COLS, SCANS];
export const localKey = (id, def) => (id === def ? 'hearth:local:v1' : `hearth:local:v1:${id}`);
const FIRST = 'Our household';

// ---------------------------------------------------------------- where the list and the data live
export function registry({ fb, defaultId }) {
  if (fb) {
    return {
      async list() { let l = await fb.listSessions(); if (!l || !Object.keys(l).length) { l = { [defaultId]: { name: FIRST, created: Date.now() } }; await fb.putSession(defaultId, l[defaultId]); } return l; },
      put: (id, meta) => fb.putSession(id, meta), patch: (id, f) => fb.patchSession(id, f), drop: (id) => fb.dropSession(id),
      copy: (a, b, p) => fb.copySpace(a, b, ALL, p), wipe: (id, p) => fb.wipeSpace(id, [...ALL, 'presence'], p),
    };
  }
  const RK = 'hearth:sessions';
  const read = () => { try { return JSON.parse(localStorage.getItem(RK) || 'null'); } catch { return null; } };
  const write = (l) => localStorage.setItem(RK, JSON.stringify(l));
  const merge = (id, f) => { const l = read() || {}; l[id] = { ...(l[id] || {}), ...f }; write(l); };
  const key = (id) => localKey(id, defaultId);
  return {
    async list() { let l = read(); if (!l || !Object.keys(l).length) { l = { [defaultId]: { name: FIRST, created: Date.now() } }; write(l); } return l; },
    put: async (id, meta) => merge(id, meta), patch: async (id, f) => merge(id, f), drop: async (id) => { const l = read() || {}; delete l[id]; write(l); },
    async copy(a, b, p) { const raw = localStorage.getItem(key(a)); if (raw) localStorage.setItem(key(b), raw); const n = await copyIdb(`${key(a)}:blobs`, `${key(b)}:blobs`); p?.(n); return n; },
    async wipe(id) { localStorage.removeItem(key(id)); try { indexedDB.deleteDatabase(`${key(id)}:blobs`); } catch { } },
  };
}
function idb(name) { return new Promise((res, rej) => { const r = indexedDB.open(name, 1); r.onupgradeneeded = () => r.result.createObjectStore('b'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }
async function copyIdb(from, to) {
  try {
    const A = await idb(from), B = await idb(to);
    const [keys, vals] = await new Promise((res, rej) => { const t = A.transaction('b'); const s = t.objectStore('b'); const k = s.getAllKeys(), v = s.getAll(); t.oncomplete = () => res([k.result, v.result]); t.onerror = () => rej(t.error); });
    await new Promise((res, rej) => { const t = B.transaction('b', 'readwrite'); const s = t.objectStore('b'); keys.forEach((k, i) => s.put(vals[i], k)); t.oncomplete = res; t.onerror = () => rej(t.error); });
    A.close(); B.close(); return keys.length;
  } catch (e) { console.warn('photo copy', e); return 0; }
}

// ---------------------------------------------------------------- the screen
const ago = (ts) => {
  if (!ts) return ''; const s = (Date.now() - ts) / 1000;
  if (s < 90) return 'just now'; if (s < 3600) return `${Math.round(s / 60)} min ago`; if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  if (s < 86400 * 7) return `${Math.round(s / 86400)} days ago`; return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: new Date(ts).getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
};

/** Show the session manager in `el`. onOpen(id, list) is called when one is chosen; inApp = opened from inside the app. */
export function sessionManager({ el, reg, user, current = null, inApp = false, onOpen, onClose }) {
  const last = localStorage.getItem('hearth:session');
  let list = {}, busy = null, editing = null, copying = null, creating = false, err = '', fresh = null;
  const show = (b) => { el.classList.toggle('hidden', !b); };
  const load = async () => { try { list = await reg.list(); err = ''; } catch (e) { err = `Couldn't load sessions: ${e.message}`; } render(); };
  const rows = () => Object.entries(list).map(([id, m]) => ({ id, ...m })).sort((a, b) => (b.id === current) - (a.id === current) || (b.opened || b.created || 0) - (a.opened || a.created || 0));
  function render() {
    const rs = rows(); const only = rs.length <= 1;
    el.innerHTML = `<div class="lcard sess"><div class="lbrand"><span class="logo"></span><b class="brand-name">Hearth</b><span class="muted sess-t">Sessions</span>${inApp ? '<button class="icon-btn x sess-x" title="Close">✕</button>' : ''}</div>
      <p class="muted sm">Each session is its own graph, dashboard, notes and history, shared by both of you. Copy one to try something out without touching the original.</p>
      ${err ? `<div class="err">${esc(err)}</div>` : ''}
      <div class="sess-list">${rs.map((s) => row(s, only)).join('') || '<div class="muted sm">Loading…</div>'}</div>
      ${creating ? `<form class="sess-form" data-f="new"><input name="n" placeholder="Name, e.g. What if we refinance" required><button class="btn primary">Create & open</button><button type="button" class="btn" data-cancel>Cancel</button></form>`
        : `<button class="btn primary block sess-newbtn" data-new ${busy ? 'disabled' : ''}>＋ New session</button>`}
      ${inApp ? '' : `<label class="chk sm sess-skip"><input type="checkbox" data-skip ${localStorage.getItem('hearth:skipSessions') ? 'checked' : ''}> Open my last session straight away on this device</label>`}</div>`;
    el.querySelector('[data-f] input')?.focus();
  }
  function row(s, only) {
    const cur = s.id === current; const isBusy = busy?.id === s.id;
    const meta = [s.nodes != null ? `${s.nodes} node${s.nodes === 1 ? '' : 's'}` : '', s.opened ? `opened ${ago(s.opened)}${s.openedBy ? ` by ${esc(s.openedBy)}` : ''}` : s.created ? `created ${ago(s.created)}` : '', s.from ? `copy of ${esc(s.from)}` : ''].filter(Boolean).join(' · ');
    if (editing === s.id) return `<form class="sess-row sess-form" data-f="rename" data-id="${s.id}"><input name="n" value="${esc(s.name || '')}" required><button class="btn primary sm">Save</button><button type="button" class="btn sm" data-cancel>Cancel</button></form>`;
    return `<div class="sess-row${cur ? ' cur' : ''}${fresh === s.id ? ' fresh' : ''}" data-id="${s.id}">
      <div class="sess-main"><b>${esc(s.name || 'Untitled')}</b>${cur ? '<span class="chip ok">open now</span>' : !inApp && s.id === last ? '<span class="chip">last used here</span>' : ''}
        <div class="muted sm">${isBusy ? esc(busy.text) : s.copying ? 'Copy unfinished — delete it and copy again' : meta}</div></div>
      <div class="sess-acts">${cur ? '<button class="btn sm" data-close>Back to it</button>' : `<button class="btn primary sm" data-open ${busy || s.copying ? 'disabled' : ''}>Open</button>`}
        <button class="btn sm" data-copy ${busy || s.copying ? 'disabled' : ''} title="Make a copy to experiment with">Copy</button>
        <button class="btn sm" data-rename ${busy ? 'disabled' : ''}>Rename</button>
        <button class="btn sm danger" data-del ${busy || cur || only ? 'disabled' : ''} title="${cur ? 'Switch to another session first' : only ? 'You need at least one session' : 'Delete this session'}">Delete</button></div>
      ${copying === s.id ? `<form class="sess-form sub" data-f="copy" data-id="${s.id}"><input name="n" value="${esc(`Copy of ${s.name || 'session'}`)}" required><button class="btn primary sm">Make copy</button><button type="button" class="btn sm" data-cancel>Cancel</button></form>` : ''}</div>`;
  }
  el.onclick = async (e) => {
    const b = e.target.closest('button, input[data-skip]'); if (!b) { if (inApp && e.target === el) close(); return; }
    if (b.matches('[data-skip]')) { if (b.checked) localStorage.setItem('hearth:skipSessions', '1'); else localStorage.removeItem('hearth:skipSessions'); return; }
    const id = b.closest('[data-id]')?.dataset.id;
    if (b.matches('.sess-x, [data-close]')) return close();
    if (b.matches('[data-cancel]')) { editing = copying = null; creating = false; return render(); }
    if (b.matches('[data-new]')) { creating = true; editing = copying = null; return render(); }
    if (b.matches('[data-open]')) return onOpen(id, list);
    if (b.matches('[data-rename]')) { editing = id; copying = null; creating = false; return render(); }
    if (b.matches('[data-copy]')) { copying = id; editing = null; creating = false; return render(); }
    if (b.matches('[data-del]')) {
      const s = list[id]; if (!(await confirmBox(`Delete “${s?.name}”? Its graph, notes, history and receipt photos are removed for both of you. This can't be undone.`, 'Delete forever', true))) return;
      busy = { id, text: 'Deleting…' }; render();
      try { await reg.wipe(id, (n) => { busy.text = `Deleting… ${n} items`; render(); }); await reg.drop(id); if (localStorage.getItem('hearth:session') === id) localStorage.removeItem('hearth:session'); toast(`Deleted “${s?.name}”`); }
      catch (er) { err = `Couldn't delete: ${er.message}`; }
      busy = null; await load();
    }
  };
  el.onsubmit = async (e) => {
    e.preventDefault(); const f = e.target; const name = f.n.value.trim(); if (!name) return; const id = f.dataset.id;
    if (f.dataset.f === 'rename') { await reg.patch(id, { name }); editing = null; return load(); }
    if (f.dataset.f === 'new') { const nid = `s${uid(8)}`; await reg.put(nid, { name, created: Date.now(), createdBy: user?.name || '' }); list = await reg.list(); return onOpen(nid, list, { fresh: true }); }
    if (f.dataset.f === 'copy') {
      const src = list[id]; const nid = `s${uid(8)}`; copying = null; busy = { id, text: 'Copying…' }; render();
      try {
        await reg.put(nid, { name, created: Date.now(), createdBy: user?.name || '', from: src?.name || '', copying: true, nodes: src?.nodes ?? null });
        const n = await reg.copy(id, nid, (k) => { busy.text = `Copying… ${k} items`; const sub = el.querySelector(`[data-id="${id}"] .sess-main .muted`); if (sub) sub.textContent = busy.text; });
        await reg.patch(nid, { copying: false }); fresh = nid; toast(`Copied “${src?.name}” → “${name}”${n ? ` (${n} items)` : ''}`);
      } catch (er) { err = `Copy failed: ${er.message}`; }
      busy = null; await load();
    }
  };
  const onKey = (e) => { if (e.key === 'Escape' && inApp) close(); };
  function close() { show(false); document.removeEventListener('keydown', onKey); onClose?.(); }
  if (inApp) document.addEventListener('keydown', onKey);
  show(true); render(); load();
  return { close, reload: load };
}
