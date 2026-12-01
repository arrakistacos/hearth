// Store: optimistic local state + pluggable backend (local or Firebase).
// Every mutation is a list of ops; patches use dotted field paths so two people
// editing different rows / fields of the same node merge instead of clobbering.
import { clone, deepGet, deepSet, uid } from './util.js';

export const DEL = { __delete: true };
export const isDel = (v) => v === DEL || (v && typeof v === 'object' && v.__delete === true);
export const COLS = ['nodes', 'edges', 'comments', 'activity', 'receipts'];
// receipt scans are big, so they live in their own collection and are only fetched when a receipt is opened
export const SCANS = 'receiptScans';

class Store {
  constructor() {
    this.s = { nodes: new Map(), edges: new Map(), comments: new Map(), activity: new Map(), receipts: new Map() };
    this.presence = new Map();
    this.listeners = new Set();
    this.undoStack = []; this.redoStack = [];
    this.user = null; this.backend = null;
    this._lastAct = null; this._pending = null;
  }
  get nodes() { return this.s.nodes; } get edges() { return this.s.edges; }
  get comments() { return this.s.comments; } get activity() { return this.s.activity; } get receipts() { return this.s.receipts; }
  node(id) { return this.s.nodes.get(id); }

  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit(info) { for (const f of this.listeners) f(info); }

  async start(backend, user) {
    this.backend = backend; this.user = user;
    await backend.start({
      onDoc: (col, id, doc) => this._remote(col, id, doc),
      onPresence: (id, p) => { if (p) this.presence.set(id, p); else this.presence.delete(id); this.emit({ presence: true }); },
      onReady: () => this.emit({ ready: true, remote: true }),
    });
  }
  _remote(col, id, doc) {
    const m = this.s[col]; if (!m) return;
    if (doc) m.set(id, doc); else m.delete(id);
    this._schedule({ remote: true, col, id });
  }
  _schedule(info) { // batch emits into one frame
    if (this._pending) { this._pending.cols.add(info.col); return; }
    this._pending = { cols: new Set([info.col]), remote: info.remote };
    requestAnimationFrame(() => { const p = this._pending; this._pending = null; this.emit({ cols: p.cols, remote: p.remote }); });
  }

  // ---- low-level op application ----
  _apply(op) {
    const m = this.s[op.col];
    if (op.t === 'set') m.set(op.id, clone(op.doc));
    else if (op.t === 'del') m.delete(op.id);
    else if (op.t === 'patch') {
      const d = m.get(op.id); if (!d) return;
      for (const [p, v] of Object.entries(op.fields)) deepSet(d, p, isDel(v) ? undefined : clone(v));
    }
  }
  _inverse(op) {
    const m = this.s[op.col];
    if (op.t === 'set') { const prev = m.get(op.id); return prev ? { t: 'set', col: op.col, id: op.id, doc: clone(prev) } : { t: 'del', col: op.col, id: op.id }; }
    if (op.t === 'del') { const prev = m.get(op.id); return prev ? { t: 'set', col: op.col, id: op.id, doc: clone(prev) } : null; }
    if (op.t === 'patch') {
      const d = m.get(op.id); if (!d) return null; const f = {};
      for (const p of Object.keys(op.fields)) { const v = deepGet(d, p); f[p] = v === undefined ? DEL : clone(v); }
      return { t: 'patch', col: op.col, id: op.id, fields: f };
    }
  }
  _commit(ops, { label, nodeId, undoable = true, quiet = false } = {}) {
    ops = ops.filter(Boolean); if (!ops.length) return;
    const now = Date.now();
    // stamp who/when on touched nodes
    if (this.user) {
      const touched = new Set(ops.filter((o) => o.col === 'nodes' && o.t !== 'del').map((o) => o.id));
      for (const id of touched) {
        const o = ops.find((x) => x.col === 'nodes' && x.id === id);
        if (o.t === 'set') o.doc.meta = { ...(o.doc.meta || {}), by: this.user.name, at: now, ...(o.doc.meta?.createdBy ? {} : { createdBy: this.user.name, createdAt: now }) };
        else o.fields['meta.by'] = this.user.name, o.fields['meta.at'] = now;
      }
    }
    const inv = ops.map((o) => this._inverse(o)).reverse().filter(Boolean);
    ops.forEach((o) => this._apply(o));
    if (undoable) { this.undoStack.push({ ops, inv, label }); if (this.undoStack.length > 200) this.undoStack.shift(); this.redoStack = []; }
    this.backend?.write(ops);
    if (label && !quiet) this._logActivity(label, nodeId);
    this._schedule({ col: ops[0].col });
  }
  _logActivity(label, nodeId) {
    if (!this.user) return;
    const now = Date.now(), l = this._lastAct;
    let id;
    if (l && l.label === label && l.nodeId === nodeId && now - l.ts < 30000) id = l.id; else id = `${now.toString(36)}_${uid(4)}`;
    const node = nodeId ? this.node(nodeId) : null;
    const doc = { id, ts: now, by: this.user.name, uid: this.user.uid, label, nodeId: nodeId || null, nodeTitle: node?.title || null };
    this._lastAct = { id, label, nodeId, ts: now };
    this.s.activity.set(id, doc);
    this.backend?.write([{ t: 'set', col: 'activity', id, doc }]);
  }

  // ---- public mutation API ----
  addNode(node, label) { this._commit([{ t: 'set', col: 'nodes', id: node.id, doc: node }], { label: label || `added ${node.title}`, nodeId: node.id }); }
  setNode(node, opts = {}) { this._commit([{ t: 'set', col: 'nodes', id: node.id, doc: node }], opts); }
  patchNode(id, fields, label, opts = {}) { this._commit([{ t: 'patch', col: 'nodes', id, fields }], { label, nodeId: id, ...opts }); }
  addEdge(edge, label = 'connected nodes') { this._commit([{ t: 'set', col: 'edges', id: edge.id, doc: edge }], { label, nodeId: edge.to.n }); }
  patchEdge(id, fields, label) { const e = this.s.edges.get(id); this._commit([{ t: 'patch', col: 'edges', id, fields }], { label, nodeId: e?.from.n }); }
  removeEdges(ids, label = 'removed link') { this._commit(ids.map((id) => ({ t: 'del', col: 'edges', id })), { label }); }
  removeNodes(ids) {
    const set = new Set(ids); const ops = [];
    for (const e of this.s.edges.values()) if (set.has(e.from.n) || set.has(e.to.n)) ops.push({ t: 'del', col: 'edges', id: e.id });
    for (const n of this.s.nodes.values()) if (n.frame && set.has(n.frame) && !set.has(n.id)) ops.push({ t: 'patch', col: 'nodes', id: n.id, fields: { frame: null } });
    ids.forEach((id) => ops.push({ t: 'del', col: 'nodes', id }));
    const t = ids.length === 1 ? this.node(ids[0])?.title : `${ids.length} nodes`;
    this._commit(ops, { label: `deleted ${t}` });
  }
  batch(ops, label, nodeId, opts) { this._commit(ops, { label, nodeId, ...opts }); }
  // comments are not part of undo history
  putComment(c) { this._commit([{ t: 'set', col: 'comments', id: c.id, doc: c }], { undoable: false }); }
  patchComment(id, fields) { this._commit([{ t: 'patch', col: 'comments', id, fields }], { undoable: false }); }
  delComment(id) { this._commit([{ t: 'del', col: 'comments', id }], { undoable: false }); }
  // receipts are not part of undo history either (they can be edited or deleted from the Receipts view)
  receipt(id) { return this.s.receipts.get(id); }
  // receipt scans: stored separately, fetched on demand
  putScan(id, doc) { return this.backend.putBlob(SCANS, id, doc); }
  getScan(id) { return this.backend.getBlob(SCANS, id); }
  delScans(ids) { return Promise.all(ids.map((id) => this.backend.delBlob(SCANS, id))); }

  undo() { const u = this.undoStack.pop(); if (!u) return; const redoInv = u.inv.map((o) => this._inverse(o)).reverse().filter(Boolean); u.inv.forEach((o) => this._apply(o)); this.backend?.write(u.inv); this.redoStack.push({ ops: u.ops }); this._logActivity(`undid: ${u.label || 'change'}`); this._schedule({ col: 'nodes' }); }
  redo() { const r = this.redoStack.pop(); if (!r) return; const inv = r.ops.map((o) => this._inverse(o)).reverse().filter(Boolean); r.ops.forEach((o) => this._apply(o)); this.backend?.write(r.ops); this.undoStack.push({ ops: r.ops, inv, label: 'redo' }); this._schedule({ col: 'nodes' }); }

  setPresence(p) { this.backend?.setPresence({ ...p, name: this.user?.name, color: this.user?.color, ts: Date.now() }); }

  // replace everything (import / restore)
  replaceAll(snapshot, label = 'replaced workspace') {
    const ops = [];
    for (const col of ['nodes', 'edges']) {
      for (const id of this.s[col].keys()) if (id !== '_settings') ops.push({ t: 'del', col, id });
      for (const doc of snapshot[col] || []) ops.push({ t: 'set', col, id: doc.id, doc });
    }
    for (const c of snapshot.comments || []) ops.push({ t: 'set', col: 'comments', id: c.id, doc: c });
    for (const r of snapshot.receipts || []) ops.push({ t: 'set', col: 'receipts', id: r.id, doc: r });
    this._commit(ops, { label, undoable: false });
    this.undoStack = []; this.redoStack = [];
  }
  snapshot() { return { version: 1, exportedAt: new Date().toISOString(), nodes: [...this.s.nodes.values()], edges: [...this.s.edges.values()], comments: [...this.s.comments.values()], receipts: [...this.s.receipts.values()] }; }
}

export const store = new Store();

// ------------------------------------------------------------------
// Local backend: localStorage + BroadcastChannel (other tabs = other "people")
// ------------------------------------------------------------------
export class LocalBackend {
  constructor(key = 'hearth:local:v1') { this.key = key; this.kind = 'local'; this.tabId = uid(6); }
  async start({ onDoc, onPresence, onReady }) {
    this.onDoc = onDoc; this.onPresence = onPresence;
    let raw = null; try { raw = JSON.parse(localStorage.getItem(this.key) || 'null'); } catch { }
    this.db = raw || { nodes: {}, edges: {}, comments: {}, activity: {} };
    for (const col of COLS) for (const [id, doc] of Object.entries(this.db[col] || {})) onDoc(col, id, doc);
    try {
      this.bc = new BroadcastChannel(this.key);
      this.bc.onmessage = (ev) => {
        const m = ev.data;
        if (m.type === 'ops') for (const op of m.ops) { this._applyDb(op); store._apply(op); store._schedule({ remote: true, col: op.col }); }
        if (m.type === 'presence') onPresence(m.id, m.p);
      };
    } catch { }
    window.addEventListener('beforeunload', () => this.bc?.postMessage({ type: 'presence', id: this.tabId, p: null }));
    this.empty = !Object.keys(this.db.nodes).length;
    onReady();
  }
  _applyDb(op) {
    const c = (this.db[op.col] ||= {});
    if (op.t === 'set') c[op.id] = clone(op.doc);
    else if (op.t === 'del') delete c[op.id];
    else if (op.t === 'patch' && c[op.id]) for (const [p, v] of Object.entries(op.fields)) deepSet(c[op.id], p, isDel(v) ? undefined : clone(v));
  }
  write(ops) {
    ops.forEach((o) => this._applyDb(o));
    // trim activity
    const acts = Object.keys(this.db.activity || {}); if (acts.length > 400) acts.sort().slice(0, acts.length - 400).forEach((k) => delete this.db.activity[k]);
    this._save();
    this.bc?.postMessage({ type: 'ops', ops: JSON.parse(JSON.stringify(ops)) });
  }
  _save() { clearTimeout(this._t); this._t = setTimeout(() => { try { localStorage.setItem(this.key, JSON.stringify(this.db)); } catch (e) { console.warn('save failed', e); } }, 150); }
  setPresence(p) { this.bc?.postMessage({ type: 'presence', id: this.tabId, p }); }
  status() { return 'local'; }
  // photos are too big for localStorage, so local mode keeps them in IndexedDB
  _idb() { return (this._db ||= new Promise((res, rej) => { const r = indexedDB.open(`${this.key}:blobs`, 1); r.onupgradeneeded = () => r.result.createObjectStore('b'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); })); }
  async _tx(mode, fn) { const db = await this._idb(); return new Promise((res, rej) => { const t = db.transaction('b', mode); const q = fn(t.objectStore('b')); t.oncomplete = () => res(q?.result); t.onerror = () => rej(t.error); }); }
  putBlob(col, id, doc) { return this._tx('readwrite', (s) => s.put(clone(doc), `${col}/${id}`)); }
  async getBlob(col, id) { return (await this._tx('readonly', (s) => s.get(`${col}/${id}`))) || null; }
  delBlob(col, id) { return this._tx('readwrite', (s) => s.delete(`${col}/${id}`)); }
}
