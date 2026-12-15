// Pipelines: the AI tab's node-and-graph editor. Every node is the same generic "stem cell" node; what it does
// comes from the capability it is set to (a local LLM, a voice, ACE-Step music, LTX video, Blender, Claude,
// Gemini, Nano Banana...), read from the home PC's capability inventory (/api/hub/capabilities).
// Wire an output into an input, press Run, and the hub runs the nodes in order, passing text and media along.
//   drag a node by its header · drag from an output dot to an input dot to link (drop on empty space to add a
//   linked node) · drag a linked input dot away to unlink · wheel = zoom · drag the background = pan
//   Shift+A / right-click / double-click = add a node · Delete = remove · Ctrl+S save · Ctrl+Enter run · F fit
import { esc } from './util.js';
import { toast, modal, confirmBox, showPop, closePop, h } from './ui.js';

const AGENT_COLOR = { claude: '#f5c542', gemini: '#4f9bff', auto: '#c792ff' };
const PROV_COLOR = { local: '#3ddc84', system: '#8fb3d9', cloud: '#f5c542' };
const TYPE_COLOR = { text: '#d5dde8', image: '#ff7ab6', audio: '#ffb347', video: '#4fd1c5', file: '#a0a8b8', any: '#ffffff' };
const STATUS = { waiting: 'queued', running: 'running', done: 'done', failed: 'failed', skipped: 'skipped', stopped: 'stopped' };
const RUN_LIVE = new Set(['queued', 'running']);
const LAST_KEY = 'hearth:pipe:last';
const W = 236;
const rand = () => Math.random().toString(36).slice(2, 7);
const get = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const put = (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const clip = (s, n) => { s = String(s ?? ''); return s.length > n ? `${s.slice(0, n)}…` : s; };
const ago = (t) => { const s = Math.round((Date.now() - t) / 1000); return s < 60 ? `${s} s` : s < 3600 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} h`; };
const dur = (a, b) => { const s = Math.round(((b || Date.now()) - a) / 1000); return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`; };
export function canConnect(from, to) {
  if (!from || !to) return false;
  if (from === to || from === 'any' || to === 'any' || to === 'text') return true;
  if (to === 'file') return from !== 'text';
  return false;
}
const colorOf = (cap) => (cap ? (cap.provider === 'cloud' ? AGENT_COLOR[cap.agent] || PROV_COLOR.cloud : PROV_COLOR[cap.provider] || PROV_COLOR.system) : '#777');

export class PipeEditor {
  // o: { client (HubClient), settings() -> hub settings }
  constructor(root, o) {
    this.root = root; this.client = o.client; this.settings = o.settings || (() => ({}));
    this.inv = null; this.caps = new Map(); this.list = []; this.templatesList = null;
    this.g = blank(); this.dirty = false; this.sel = { node: null, edge: null };
    this.run = null; this.problems = new Map(); this.blobs = new Map(); this.fullRuns = new Map();
    this.view = { x: 60, y: 60, z: 0.9 };
    this.els = new Map();
    this.build();
  }

  // ------------------------------------------------------------ shell
  build() {
    this.root.innerHTML = `
      <div class="pp-bar">
        <select class="pp-list" title="Saved pipelines" aria-label="Saved pipelines"></select>
        <input class="pp-name" placeholder="Pipeline name" aria-label="Pipeline name" maxlength="120" spellcheck="false">
        <span class="pp-dirty" title="Unsaved changes">●</span>
        <button type="button" data-pp="add" title="Add a node (Shift+A)">＋ Node</button>
        <button type="button" data-pp="templates" title="Start from a template">Templates</button>
        <button type="button" data-pp="save" title="Save (Ctrl+S)">Save</button>
        <button type="button" data-pp="run" class="pp-run" title="Run the pipeline (Ctrl+Enter)">▶ Run</button>
        <button type="button" data-pp="stop" class="pp-stop hidden" title="Stop this run">■ Stop</button>
        <span class="pp-status" aria-live="polite"></span>
        <span class="pp-sp"></span>
        <button type="button" data-pp="fit" title="Fit everything (F)">⤢</button>
        <button type="button" data-pp="inventory" title="Everything installed on the home PC">Inventory</button>
        <button type="button" data-pp="more" title="More">⋯</button>
      </div>
      <div class="pp-canvas" tabindex="0">
        <div class="pp-world"><svg class="pp-wires" width="1" height="1"><defs><filter id="pp-glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="3"/></filter></defs><g class="pp-wg"></g><path class="pp-temp hidden"/></svg><div class="pp-nodes"></div></div>
        <div class="pp-empty hidden"><div><b>Build a pipeline</b><p>Every node can become any capability on the home PC: a local model, a voice, music, video, Blender, Claude, Gemini or Nano Banana. Link outputs to inputs and press Run.</p>
          <p><button type="button" class="btn sm primary" data-pp="add">＋ Add a node</button> <button type="button" class="btn sm" data-pp="tpl" data-tpl="tpl-starter">Starter</button> <button type="button" class="btn sm" data-pp="tpl" data-tpl="tpl-showcase">Story to film</button></p>
          <p class="muted sm">Shift+A or right-click to add · drag from a dot to link · wheel to zoom</p></div></div>
      </div>
      <aside class="pp-insp hidden"></aside>`;
    const q = (s) => this.root.querySelector(s);
    this.$ = { bar: q('.pp-bar'), list: q('.pp-list'), name: q('.pp-name'), dirty: q('.pp-dirty'), status: q('.pp-status'), run: q('[data-pp="run"]'), stop: q('[data-pp="stop"]'), canvas: q('.pp-canvas'), world: q('.pp-world'), wires: q('.pp-wires'), wg: q('.pp-wg'), temp: q('.pp-temp'), nodes: q('.pp-nodes'), empty: q('.pp-empty'), insp: q('.pp-insp') };
    this.root.addEventListener('click', (e) => this.onClick(e));
    this.$.list.addEventListener('change', () => this.pickList());
    this.$.name.addEventListener('input', () => { this.g.name = this.$.name.value; this.markDirty(); });
    const c = this.$.canvas;
    c.addEventListener('pointerdown', (e) => this.onDown(e));
    c.addEventListener('wheel', (e) => { e.preventDefault(); const f = Math.exp(-(e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY) * 0.0015); this.zoomAt(e.clientX, e.clientY, f); }, { passive: false });
    c.addEventListener('contextmenu', (e) => { if (e.target.closest('.pp-node')) return; e.preventDefault(); this.palette(e.clientX, e.clientY, this.toWorld(e.clientX, e.clientY)); });
    c.addEventListener('dblclick', (e) => { if (e.target.closest('.pp-node, path')) return; this.palette(e.clientX, e.clientY, this.toWorld(e.clientX, e.clientY)); });
    this.root.addEventListener('keydown', (e) => this.onKey(e));
    this.$.insp.addEventListener('input', (e) => this.onInsp(e, false));
    this.$.insp.addEventListener('change', (e) => this.onInsp(e, true));
    this.applyView();
  }
  async show() {
    this.visible = true;
    if (!this.inv) await this.loadInventory();
    if (!this.opened) { this.opened = true; await this.loadList(); const last = get(LAST_KEY); if (last && this.list.some((p) => p.id === last)) await this.open(last); else this.render(); this.loadLatestRun(); }
    else this.render();
  }
  hide() { this.visible = false; closePop(); }

  // ------------------------------------------------------------ data
  async loadInventory(refresh = false) {
    try {
      const j = await this.client.hub(`/capabilities${refresh ? '?refresh=1' : ''}`);
      this.inv = j.inventory; this.caps = new Map(this.inv.capabilities.map((c) => [c.id, c]));
      if (refresh) toast(`Inventory refreshed: ${this.inv.capabilities.filter((c) => c.available).length} of ${this.inv.capabilities.length} node types available`);
      this.render(); this.paintInsp();
    } catch (e) {
      this.setStatus(e.status === 404 ? 'The home PC\'s gateway has no pipelines yet: restart it to load the new version.' : `Inventory: ${e.message}`, 'bad');
    }
  }
  async loadList() {
    try { this.list = (await this.client.hub('/pipelines')).pipelines || []; } catch { this.list = []; }
    this.paintList();
  }
  paintList() {
    const cur = this.g.id;
    this.$.list.innerHTML = `<option value="">${this.g.id ? '＋ New pipeline' : '(new, unsaved)'}</option>${this.list.map((p) => `<option value="${esc(p.id)}"${p.id === cur ? ' selected' : ''}>${esc(p.name)} · ${p.nodes}</option>`).join('')}`;
    if (!cur) this.$.list.value = '';
  }
  async pickList() {
    const id = this.$.list.value;
    if (!(await this.leaveOk())) { this.paintList(); return; }
    if (!id) this.load(blank()); else await this.open(id);
  }
  async leaveOk() { return !this.dirty || confirmBox('This pipeline has unsaved changes. Leave it anyway?', 'Leave', true); }
  async open(id) {
    try { const j = await this.client.hub(`/pipelines/${encodeURIComponent(id)}`); this.load(j.pipeline); this.loadLatestRun(); } catch (e) { toast(e.message, 'bad'); }
  }
  load(g, { fit = true } = {}) {
    this.g = { id: g.id || null, name: g.name || 'Untitled pipeline', description: g.description || '', nodes: (g.nodes || []).map((n) => ({ ...n, config: { ...(n.config || {}) } })), edges: (g.edges || []).map((e) => ({ ...e })) };
    this.dirty = false; this.sel = { node: null, edge: null }; this.problems.clear();
    if (this.run?.graphId !== this.g.id) this.run = null;
    if (this.g.id) put(LAST_KEY, this.g.id);
    this.$.name.value = this.g.name;
    this.paintList(); this.render(); this.paintInsp(); this.paintRun();
    if (fit) requestAnimationFrame(() => this.fit());
  }
  async loadLatestRun() {
    if (!this.g.id) return;
    try {
      const j = await this.client.hub('/pipelines/runs');
      const r = (j.runs || []).find((x) => x.graphId === this.g.id);
      if (r && (!this.run || this.run.id === r.id || r.createdAt > this.run.createdAt)) { this.run = r; this.render(); this.paintRun(); this.paintInsp(); }
    } catch { /* older gateway */ }
  }
  graphOut() { return { ...(this.g.id ? { id: this.g.id } : {}), name: this.g.name || 'Untitled pipeline', description: this.g.description, nodes: this.g.nodes, edges: this.g.edges }; }
  async save({ quiet = false } = {}) {
    try {
      const j = await this.client.hub('/pipelines', { method: 'POST', body: { graph: this.graphOut() } });
      this.g.id = j.pipeline.id; this.dirty = false; put(LAST_KEY, this.g.id);
      this.paintDirty(); await this.loadList();
      if (!quiet) toast('Pipeline saved');
      return true;
    } catch (e) { toast(e.message, 'bad'); return false; }
  }
  async remove() {
    if (!this.g.id) { this.load(blank()); return; }
    if (!(await confirmBox(`Delete the pipeline "${this.g.name}"? Its past results stay in Artifacts.`, 'Delete', true))) return;
    try { await this.client.hub(`/pipelines/${encodeURIComponent(this.g.id)}`, { method: 'DELETE' }); put(LAST_KEY, ''); this.load(blank()); await this.loadList(); toast('Pipeline deleted'); } catch (e) { toast(e.message, 'bad'); }
  }
  async templates() {
    if (!this.templatesList) { try { this.templatesList = (await this.client.hub('/pipelines/templates')).templates || []; } catch (e) { toast(e.message, 'bad'); return null; } }
    return this.templatesList;
  }
  async useTemplate(id) {
    const t = (await this.templates())?.find((x) => x.id === id); if (!t) return;
    if (!(await this.leaveOk())) return;
    this.load({ ...structuredClone(t), id: null, name: t.name });
    this.dirty = true; this.paintDirty();
    toast(`Template loaded: ${t.name}. Press Save to keep it, or Run.`);
  }

  // ------------------------------------------------------------ running
  async runNow() {
    if (!this.g.nodes.length) { toast('Add some nodes first', 'bad'); return; }
    if (this.run && RUN_LIVE.has(this.run.status)) { toast('This pipeline is already running', 'bad'); return; }
    try {
      const v = await this.client.hub('/pipelines/validate', { method: 'POST', body: { graph: this.graphOut() } });
      this.problems = new Map();
      for (const p of v.errors || []) if (p.node) this.problems.set(p.node, p.msg);
      if (!v.ok) { this.render(); toast(v.errors[0]?.msg || 'The pipeline has problems', 'bad'); return; }
      for (const w of (v.warnings || []).slice(0, 2)) toast(w.msg);
    } catch (e) { toast(e.message, 'bad'); return; }
    if ((this.dirty || !this.g.id) && !(await this.save({ quiet: true }))) return;
    try {
      const j = await this.client.hub(`/pipelines/${encodeURIComponent(this.g.id)}/run`, { method: 'POST' });
      this.run = j.run; this.render(); this.paintRun(); this.paintInsp();
    } catch (e) { toast(e.message, 'bad'); }
  }
  async stopRun() {
    if (!this.run) return;
    try { this.run = (await this.client.hub(`/pipelines/runs/${this.run.id}/stop`, { method: 'POST' })).run; this.paintRun(); } catch (e) { toast(e.message, 'bad'); }
  }
  // a 'pipeline' event from the hub
  onRun(run) {
    if (!run) return;
    if (run.graphId !== this.g.id && !(this.run && this.run.id === run.id)) { if (RUN_LIVE.has(run.status)) this.setStatus(`Running: ${run.graphName}`); return; }
    const prev = this.run;
    this.run = run;
    if (prev?.status !== run.status && !RUN_LIVE.has(run.status) && prev) toast(run.status === 'done' ? `Pipeline finished: ${run.graphName}` : `Pipeline ${run.status}: ${run.graphName}${run.error ? ` (${run.error})` : ''}`, run.status === 'done' ? '' : 'bad');
    this.fullRuns.delete(run.id);
    if (!this.visible) return;
    this.paintNodeStates(); this.renderWires(); this.paintRun();
    if (this.sel.node && run.nodes[this.sel.node]) this.paintInspResult();
  }
  paintRun() {
    const r = this.run; const live = r && RUN_LIVE.has(r.status);
    this.$.run.classList.toggle('hidden', !!live); this.$.stop.classList.toggle('hidden', !live);
    if (!r) { this.setStatus(this.g.nodes.length ? `${this.g.nodes.length} nodes · ${this.g.edges.length} links` : ''); return; }
    const ns = Object.values(r.nodes || {}); const done = ns.filter((n) => n.status === 'done').length;
    if (r.status === 'queued') this.setStatus('Queued (another pipeline is running)…');
    else if (r.status === 'running') { const cur = r.current && this.g.nodes.find((n) => n.id === r.current); const p = r.current ? r.nodes[r.current]?.progress : ''; this.setStatus(`Running ${done + 1}/${ns.length}${cur ? ` · ${cur.label || this.caps.get(cur.cap)?.name}` : ''}${p ? `: ${p}` : ''}`); }
    else if (r.status === 'done') this.setStatus(`Done in ${dur(r.startedAt || r.createdAt, r.endedAt)} · ${ago(r.endedAt)} ago`, 'ok');
    else this.setStatus(`${r.status === 'stopped' ? 'Stopped' : r.status === 'interrupted' ? 'Interrupted' : 'Failed'}${r.error ? `: ${r.error}` : ''}`, 'bad');
  }
  setStatus(t, kind = '') { this.$.status.textContent = t; this.$.status.title = t; this.$.status.dataset.kind = kind; }

  // ------------------------------------------------------------ view
  applyView() {
    const { x, y, z } = this.view;
    this.$.world.style.transform = `translate(${x}px,${y}px) scale(${z})`;
    this.$.canvas.style.setProperty('--gx', `${x}px`); this.$.canvas.style.setProperty('--gy', `${y}px`); this.$.canvas.style.setProperty('--gs', `${26 * z}px`);
  }
  toWorld(cx, cy) { const r = this.$.canvas.getBoundingClientRect(); return { x: (cx - r.left - this.view.x) / this.view.z, y: (cy - r.top - this.view.y) / this.view.z }; }
  zoomAt(cx, cy, f) {
    const r = this.$.canvas.getBoundingClientRect(); const p = this.toWorld(cx, cy);
    this.view.z = clamp(this.view.z * f, 0.2, 2.2);
    this.view.x = cx - r.left - p.x * this.view.z; this.view.y = cy - r.top - p.y * this.view.z; this.applyView();
  }
  fit() {
    const ns = this.g.nodes; if (!ns.length) { this.view = { x: 60, y: 60, z: 0.9 }; this.applyView(); return; }
    const R = this.$.canvas.getBoundingClientRect(); if (!R.width) return;
    const bb = ns.reduce((b, n) => { const hh = this.els.get(n.id)?.offsetHeight || 140; return { x0: Math.min(b.x0, n.x), y0: Math.min(b.y0, n.y), x1: Math.max(b.x1, n.x + W), y1: Math.max(b.y1, n.y + hh) }; }, { x0: 1e9, y0: 1e9, x1: -1e9, y1: -1e9 });
    const pad = 40; const inspW = this.sel.node ? 310 : 0;
    const z = clamp(Math.min((R.width - inspW - pad * 2) / (bb.x1 - bb.x0 || 1), (R.height - pad * 2) / (bb.y1 - bb.y0 || 1)), 0.25, 1.1);
    this.view = { z, x: (R.width - inspW - (bb.x1 - bb.x0) * z) / 2 - bb.x0 * z, y: (R.height - (bb.y1 - bb.y0) * z) / 2 - bb.y0 * z };
    this.applyView();
  }

  // ------------------------------------------------------------ rendering
  capOf(n) { return this.caps.get(n.cap) || null; }
  edgesInto(id, port) { return this.g.edges.filter((e) => e.to.node === id && (!port || e.to.port === port)); }
  render() {
    if (!this.$) return;
    const seen = new Set();
    for (const n of this.g.nodes) {
      seen.add(n.id);
      let el = this.els.get(n.id);
      if (!el) { el = document.createElement('div'); el.dataset.id = n.id; this.$.nodes.append(el); this.els.set(n.id, el); }
      el.innerHTML = this.nodeHTML(n);
      el.style.transform = `translate(${n.x}px,${n.y}px)`;
      el.style.setProperty('--pc', colorOf(this.capOf(n)));
    }
    for (const [id, el] of this.els) if (!seen.has(id)) { el.remove(); this.els.delete(id); }
    this.paintNodeStates();
    this.$.empty.classList.toggle('hidden', this.g.nodes.length > 0);
    this.paintDirty();
    this.renderWires();
  }
  nodeHTML(n) {
    const c = this.capOf(n);
    if (!c) return `<div class="pp-nh" data-drag><span class="pp-orb"><i></i></span><span class="pp-tt"><b>${esc(n.label || n.cap)}</b><small>unknown: ${esc(n.cap)}</small></span></div><div class="pp-prev bad">This capability is not in the inventory.</div>`;
    const ins = (c.inputs || []).map((p) => {
      const linked = this.edgesInto(n.id, p.key).length;
      const typed = !linked && p.inline && String(n.config?.[p.key] ?? '').trim();
      return `<span class="pp-port in${linked ? ' on' : ''}${p.required && !linked && !typed ? ' req' : ''}" data-port="${esc(p.key)}" data-type="${p.type}" style="--tc:${TYPE_COLOR[p.type]}" title="${esc(p.label)} (${p.type}${p.multi ? ', many links' : ''}${p.required ? ', required' : ''})"><i class="pp-dot"></i><span>${esc(p.label)}${typed ? `<em>“${esc(clip(typed, 22))}”</em>` : ''}</span></span>`;
    }).join('');
    const outs = (c.outputs || []).map((p) => `<span class="pp-port out" data-port="${esc(p.key)}" data-type="${p.type}" style="--tc:${TYPE_COLOR[p.type]}" title="${esc(p.label)} (${p.type})"><span>${esc(p.label)}</span><i class="pp-dot"></i></span>`).join('');
    const sum = configSummary(n, c);
    return `<div class="pp-nh" data-drag><span class="pp-orb"><i></i></span><span class="pp-tt"><b>${esc(n.label || c.name)}</b><small>${esc(c.name)}${c.available === false ? ' · not installed' : ''}</small></span><span class="pp-badge"></span></div>
      <div class="pp-io"><div class="pp-ins">${ins}</div><div class="pp-outs">${outs}</div></div>
      ${sum ? `<div class="pp-sum">${esc(sum)}</div>` : ''}<div class="pp-prev"></div>`;
  }
  paintNodeStates() {
    const r = this.run && (this.run.graphId === this.g.id) ? this.run : null;
    for (const n of this.g.nodes) {
      const el = this.els.get(n.id); if (!el) continue;
      const c = this.capOf(n); const st = r?.nodes?.[n.id];
      const status = st?.status || 'idle';
      el.className = `pp-node st-${status}${this.sel.node === n.id ? ' sel' : ''}${c?.available === false ? ' unavail' : ''}${this.problems.has(n.id) ? ' prob' : ''}`;
      const badge = el.querySelector('.pp-badge'); if (badge) badge.textContent = st ? STATUS[status] || status : '';
      const prev = el.querySelector('.pp-prev'); if (!prev) continue;
      const sig = JSON.stringify([status, st?.progress, st?.error, st?.note, Object.values(st?.outputs || {}).map((v) => [v?.type, v?.artifactId, v?.text?.slice?.(0, 80), Array.isArray(v) ? v.length : 0]), this.problems.get(n.id)]);
      if (prev._sig === sig) continue; prev._sig = sig;
      prev.innerHTML = this.prevHTML(n, st);
      prev.classList.toggle('bad', !!(st?.error && status !== 'done') || this.problems.has(n.id));
      for (const img of prev.querySelectorAll('img[data-src]')) this.loadBlob(img.dataset.src).then((u) => { if (u) { img.src = u; img.classList.remove('loading'); } });
    }
  }
  prevHTML(n, st) {
    if (this.problems.has(n.id)) return esc(this.problems.get(n.id));
    if (!st) { const c = this.capOf(n); return c?.available === false ? esc(c.why || 'not installed on the home PC') : ''; }
    if (st.status === 'running') return `<span class="pp-spin"></span>${esc(st.progress || 'working…')}`;
    if (st.error && st.status !== 'done') return esc(st.error);
    const outs = Object.entries(st.outputs || {});
    if (!outs.length) return st.status === 'waiting' ? '' : esc(st.note || '');
    return outs.map(([, v]) => [v].flat().map((x) => valueHTML(x, true)).join('')).join('') + (st.note ? `<small class="pp-note">${esc(st.note)}</small>` : '');
  }
  // the screen position of a port's dot, in world coordinates
  dot(nodeId, side, port) {
    const el = this.els.get(nodeId); const n = this.g.nodes.find((x) => x.id === nodeId);
    const d = el?.querySelector(`.pp-port.${side}[data-port="${CSS.escape(port)}"] .pp-dot`);
    if (!el || !n || !d) return n ? { x: n.x + (side === 'out' ? W : 0), y: n.y + 20 } : { x: 0, y: 0 };
    const nr = el.getBoundingClientRect(); const dr = d.getBoundingClientRect(); const z = this.view.z;
    return { x: n.x + (dr.left + dr.width / 2 - nr.left) / z, y: n.y + (dr.top + dr.height / 2 - nr.top) / z };
  }
  path(a, b) { const dx = Math.max(50, Math.abs(b.x - a.x) * 0.5); return `M${a.x},${a.y} C${a.x + dx},${a.y} ${b.x - dx},${b.y} ${b.x},${b.y}`; }
  renderWires() {
    const r = this.run && this.run.graphId === this.g.id ? this.run : null;
    const parts = [];
    for (const e of this.g.edges) {
      const A = this.g.nodes.find((n) => n.id === e.from.node), B = this.g.nodes.find((n) => n.id === e.to.node);
      if (!A || !B) continue;
      const ca = this.capOf(A), cb = this.capOf(B);
      const tA = ca?.outputs?.find((p) => p.key === e.from.port)?.type || 'any';
      const tB = cb?.inputs?.find((p) => p.key === e.to.port)?.type || 'any';
      const a = this.dot(A.id, 'out', e.from.port), b = this.dot(B.id, 'in', e.to.port);
      const d = this.path(a, b);
      const up = r?.nodes?.[A.id]?.status, down = r?.nodes?.[B.id]?.status;
      const cls = `${up === 'done' ? 'fed' : ''}${up === 'done' && down === 'running' ? ' flow' : ''}${this.sel.edge === e.id ? ' sel' : ''}${tA !== tB && tB === 'text' && tA !== 'text' && tA !== 'any' ? ' coerce' : ''}`;
      const gid = `ppg-${e.id}`;
      parts.push(`<linearGradient id="${esc(gid)}" gradientUnits="userSpaceOnUse" x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}"><stop offset="0" stop-color="${TYPE_COLOR[tA]}"/><stop offset="1" stop-color="${TYPE_COLOR[tB]}"/></linearGradient>
        <path class="pp-wire-glow ${cls}" d="${d}" stroke="url(#${esc(gid)})" filter="url(#pp-glow)"/>
        <path class="pp-wire ${cls}" d="${d}" stroke="url(#${esc(gid)})"/>
        <path class="pp-wire-hit" data-edge="${esc(e.id)}" d="${d}"/>`);
    }
    this.$.wg.innerHTML = parts.join('');
  }
  markDirty() { this.dirty = true; this.paintDirty(); }
  paintDirty() { this.$.dirty.classList.toggle('on', this.dirty); }

  // ------------------------------------------------------------ editing
  addNode(preset, pos, connectFrom = null) {
    const c = this.caps.get(preset.cap); if (!c) return null;
    const id = `${preset.cap.replace(/[^\w]+/g, '-').slice(0, 24)}-${rand()}`;
    const label = clip(String(preset.name || c.name).replace(/\s*\([^)]*\)\s*$/, ''), 40);
    const n = { id, cap: c.id, label, config: structuredClone(preset.config || {}), x: Math.round(pos.x), y: Math.round(pos.y) };
    this.g.nodes.push(n);
    if (connectFrom) {
      const inp = (c.inputs || []).find((p) => canConnect(connectFrom.type, p.type) && p.required) || (c.inputs || []).find((p) => canConnect(connectFrom.type, p.type));
      if (inp) this.g.edges.push({ id: `e-${rand()}${rand()}`, from: { node: connectFrom.node, port: connectFrom.port }, to: { node: id, port: inp.key } });
    }
    this.problems.delete(id);
    this.markDirty(); this.render(); this.select(id);
    return n;
  }
  deleteNode(id) {
    this.g.nodes = this.g.nodes.filter((n) => n.id !== id);
    this.g.edges = this.g.edges.filter((e) => e.from.node !== id && e.to.node !== id);
    if (this.sel.node === id) this.sel.node = null;
    this.markDirty(); this.render(); this.paintInsp();
  }
  duplicateNode(id) {
    const n = this.g.nodes.find((x) => x.id === id); if (!n) return;
    const c = this.capOf(n);
    this.addNode({ cap: n.cap, name: `${n.label || c?.name || 'Node'} copy`, config: n.config }, { x: n.x + 30, y: n.y + 40 });
  }
  connect(from, to) {
    const A = this.g.nodes.find((n) => n.id === from.node), B = this.g.nodes.find((n) => n.id === to.node);
    if (!A || !B || A.id === B.id) return false;
    const po = this.capOf(A)?.outputs?.find((p) => p.key === from.port), pi = this.capOf(B)?.inputs?.find((p) => p.key === to.port);
    if (!po || !pi) return false;
    if (!canConnect(po.type, pi.type)) { toast(`${po.label} (${po.type}) can't feed ${pi.label} (${pi.type})`, 'bad'); return false; }
    if (this.g.edges.some((e) => e.from.node === from.node && e.from.port === from.port && e.to.node === to.node && e.to.port === to.port)) return false;
    // a link may not close a loop
    const reach = (s, t) => { const seen = new Set(); const st = [s]; while (st.length) { const x = st.pop(); if (x === t) return true; if (seen.has(x)) continue; seen.add(x); for (const e of this.g.edges) if (e.from.node === x) st.push(e.to.node); } return false; };
    if (reach(B.id, A.id)) { toast('That link would make a loop; pipelines flow one way', 'bad'); return false; }
    if (!pi.multi) this.g.edges = this.g.edges.filter((e) => !(e.to.node === to.node && e.to.port === to.port));
    this.g.edges.push({ id: `e-${rand()}${rand()}`, from: { ...from }, to: { ...to } });
    this.problems.delete(B.id);
    this.markDirty(); this.render(); if (this.sel.node === B.id) this.paintInsp();
    return true;
  }
  select(nodeId, edgeId = null) {
    this.sel = { node: nodeId, edge: edgeId };
    this.paintNodeStates(); this.renderWires(); this.paintInsp();
  }

  // ------------------------------------------------------------ pointer & keys
  onDown(e) {
    if (e.button === 2) return;
    const t = e.target;
    this.$.canvas.focus({ preventScroll: true });
    closePop();
    const portEl = t.closest('.pp-port'); const nodeEl = t.closest('.pp-node');
    if (portEl && t.classList.contains('pp-dot') && nodeEl) {
      e.preventDefault();
      const nid = nodeEl.dataset.id; const port = portEl.dataset.port;
      if (portEl.classList.contains('out')) return this.dragLink(e, { node: nid, port, type: portEl.dataset.type });
      const ex = this.edgesInto(nid, port).at(-1);
      if (ex) { // pick the link up again from its source
        this.g.edges = this.g.edges.filter((x) => x !== ex); this.markDirty(); this.render();
        const src = this.g.nodes.find((n) => n.id === ex.from.node);
        return this.dragLink(e, { node: ex.from.node, port: ex.from.port, type: this.capOf(src)?.outputs?.find((p) => p.key === ex.from.port)?.type || 'any' });
      }
      return;
    }
    if (nodeEl) {
      const id = nodeEl.dataset.id;
      if (this.sel.node !== id) this.select(id);
      if (t.closest('[data-drag]') || !t.closest('audio, video, a, button, .pp-prev')) return this.dragNode(e, id);
      return;
    }
    const hit = t.closest('[data-edge]');
    if (hit) { this.select(null, hit.dataset.edge); return; }
    this.dragPan(e);
  }
  track(e, move, up) {
    const id = e.pointerId;
    const mv = (ev) => { if (ev.pointerId === id) move(ev); };
    const end = (ev) => { if (ev.pointerId !== id) return; window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', end); window.removeEventListener('pointercancel', end); up?.(ev); };
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', end); window.addEventListener('pointercancel', end);
  }
  dragPan(e) {
    const sx = e.clientX, sy = e.clientY, vx = this.view.x, vy = this.view.y; let moved = false;
    this.$.canvas.classList.add('panning');
    this.track(e, (ev) => { if (Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) > 3) moved = true; this.view.x = vx + ev.clientX - sx; this.view.y = vy + ev.clientY - sy; this.applyView(); },
      () => { this.$.canvas.classList.remove('panning'); if (!moved && (this.sel.node || this.sel.edge)) this.select(null); });
  }
  dragNode(e, id) {
    const n = this.g.nodes.find((x) => x.id === id); if (!n) return;
    const s = this.toWorld(e.clientX, e.clientY); const ox = n.x, oy = n.y; let moved = false;
    const el = this.els.get(id);
    this.track(e, (ev) => {
      const p = this.toWorld(ev.clientX, ev.clientY);
      const nx = Math.round(ox + p.x - s.x), ny = Math.round(oy + p.y - s.y);
      if (!moved && Math.abs(nx - ox) + Math.abs(ny - oy) < 3) return;
      moved = true; n.x = nx; n.y = ny; el.style.transform = `translate(${nx}px,${ny}px)`; el.classList.add('dragging');
      cancelAnimationFrame(this._wr); this._wr = requestAnimationFrame(() => this.renderWires());
    }, () => { el.classList.remove('dragging'); if (moved) this.markDirty(); });
  }
  dragLink(e, from) {
    const a = this.dot(from.node, 'out', from.port);
    const temp = this.$.temp; temp.classList.remove('hidden'); temp.style.stroke = TYPE_COLOR[from.type] || '#fff';
    this.root.classList.add('linking'); this.root.dataset.linkType = from.type;
    for (const p of this.root.querySelectorAll('.pp-port.in')) p.classList.toggle('ok', canConnect(from.type, p.dataset.type) && p.closest('.pp-node')?.dataset.id !== from.node);
    const at = (ev) => { const b = this.toWorld(ev.clientX, ev.clientY); temp.setAttribute('d', this.path(a, b)); };
    at(e);
    this.track(e, at, (ev) => {
      temp.classList.add('hidden'); this.root.classList.remove('linking');
      for (const p of this.root.querySelectorAll('.pp-port.ok')) p.classList.remove('ok');
      const el = document.elementFromPoint(ev.clientX, ev.clientY);
      const port = el?.closest?.('.pp-port.in'); const node = el?.closest?.('.pp-node');
      if (port && node) { this.connect({ node: from.node, port: from.port }, { node: node.dataset.id, port: port.dataset.port }); return; }
      if (node || !this.$.canvas.contains(el)) return;
      // dropped on empty space: add a node that takes this output, linked
      this.palette(ev.clientX, ev.clientY, this.toWorld(ev.clientX, ev.clientY), from);
    });
  }
  onKey(e) {
    if (e.target.closest('input, textarea, select, [contenteditable]')) { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); this.save(); } return; }
    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && k === 's') { e.preventDefault(); this.save(); return; }
    if ((e.ctrlKey || e.metaKey) && k === 'enter') { e.preventDefault(); this.runNow(); return; }
    if ((e.ctrlKey || e.metaKey) && k === 'd' && this.sel.node) { e.preventDefault(); this.duplicateNode(this.sel.node); return; }
    if (e.shiftKey && k === 'a') { e.preventDefault(); const r = this.$.canvas.getBoundingClientRect(); this.palette(r.left + r.width / 2 - 140, r.top + 60, this.toWorld(r.left + r.width / 2 - W / 2, r.top + r.height / 2 - 60)); return; }
    if (k === 'f' || k === 'home') { e.preventDefault(); this.fit(); return; }
    if (k === 'escape') { this.select(null); return; }
    if (k === 'delete' || k === 'backspace') {
      if (this.sel.edge) { this.g.edges = this.g.edges.filter((x) => x.id !== this.sel.edge); this.sel.edge = null; this.markDirty(); this.render(); this.paintInsp(); e.preventDefault(); }
      else if (this.sel.node) { this.deleteNode(this.sel.node); e.preventDefault(); }
    }
  }
  async onClick(e) {
    const b = e.target.closest('button'); if (!b) return;
    const a = b.dataset.pp; if (!a) return;
    if (a === 'add') { const r = b.getBoundingClientRect(); const c = this.$.canvas.getBoundingClientRect(); this.palette(r.left, r.bottom + 4, this.toWorld(c.left + c.width / 2 - W / 2 + (Math.random() - 0.5) * 60, c.top + c.height / 2 - 70 + (Math.random() - 0.5) * 60)); return; }
    if (a === 'save') return this.save();
    if (a === 'run') return this.runNow();
    if (a === 'stop') return this.stopRun();
    if (a === 'fit') return this.fit();
    if (a === 'inventory') return this.showInventory();
    if (a === 'tpl') return this.useTemplate(b.dataset.tpl);
    if (a === 'templates') return this.templateMenu(b);
    if (a === 'more') return this.moreMenu(b);
    if (a === 'insp-close') return this.select(null);
    if (a === 'node-del') return this.deleteNode(b.dataset.id);
    if (a === 'node-dup') return this.duplicateNode(b.dataset.id);
    if (a === 'unlink') { this.g.edges = this.g.edges.filter((x) => x.id !== b.dataset.edge); this.markDirty(); this.render(); this.paintInsp(); return; }
    if (a === 'load-media') { const box = b.closest('.pp-media'); const u = await this.loadBlob(box.dataset.src); if (u) { const tag = box.dataset.kind === 'video' ? 'video' : 'audio'; box.innerHTML = `<${tag} controls src="${u}"></${tag}>`; } return; }
    if (a === 'open-art') { const u = await this.loadBlob(b.dataset.src); if (u) window.open(u, '_blank', 'noopener'); return; }
    if (a === 'copy') { const t = b.closest('.pp-out')?.querySelector('pre')?.textContent || ''; try { await navigator.clipboard.writeText(t); toast('Copied'); } catch { toast('Copy failed', 'bad'); } }
  }
  async templateMenu(btn) {
    const list = await this.templates(); if (!list) return;
    const el = h(`<div class="pp-menu"><div class="pp-menu-h">Start from a template</div>${list.map((t) => `<button type="button" data-t="${esc(t.id)}"><b>${esc(t.name)}</b><small>${esc(clip(t.description, 180))}</small></button>`).join('')}</div>`);
    el.addEventListener('click', (e) => { const b = e.target.closest('[data-t]'); if (!b) return; closePop(); this.useTemplate(b.dataset.t); });
    const r = btn.getBoundingClientRect(); showPop(r.left, r.bottom + 4, el);
  }
  moreMenu(btn) {
    const el = h(`<div class="pp-menu">
      <button type="button" data-m="new"><b>New pipeline</b></button>
      <button type="button" data-m="dup"${this.g.nodes.length ? '' : ' disabled'}><b>Duplicate this pipeline</b></button>
      <button type="button" data-m="rescan"><b>Rescan installed models &amp; tools</b><small>Refresh the capability inventory on the home PC</small></button>
      <button type="button" data-m="del" class="danger"${this.g.id ? '' : ' disabled'}><b>Delete this pipeline</b></button></div>`);
    el.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-m]'); if (!b || b.disabled) return; closePop();
      if (b.dataset.m === 'new') { if (await this.leaveOk()) this.load(blank()); }
      if (b.dataset.m === 'dup') { this.load({ ...this.graphOut(), id: null, name: `${this.g.name} (copy)` }, { fit: false }); this.markDirty(); }
      if (b.dataset.m === 'rescan') this.loadInventory(true);
      if (b.dataset.m === 'del') this.remove();
    });
    const r = btn.getBoundingClientRect(); showPop(r.right - 260, r.bottom + 4, el);
  }

  // ------------------------------------------------------------ add palette (search + groups; inventory presets)
  palette(x, y, pos, connectFrom = null) {
    if (!this.inv) { toast('The inventory has not loaded yet', 'bad'); return; }
    const presets = this.inv.presets.filter((p) => {
      if (!connectFrom) return true;
      const c = this.caps.get(p.cap); return (c?.inputs || []).some((i) => canConnect(connectFrom.type, i.type));
    });
    const el = h(`<div class="pp-pal"><input type="search" placeholder="${connectFrom ? `Add a node fed by this ${connectFrom.type}…` : 'Search models, tools, agents…'}" aria-label="Search"><div class="pp-pal-l"></div></div>`);
    const list = el.querySelector('.pp-pal-l'); const input = el.querySelector('input');
    const paint = () => {
      const q = input.value.trim().toLowerCase();
      const groups = new Map();
      for (const p of presets) {
        if (q && !`${p.name} ${p.description} ${p.cap} ${p.kind}`.toLowerCase().includes(q)) continue;
        (groups.get(p.group) || groups.set(p.group, []).get(p.group)).push(p);
      }
      list.innerHTML = [...groups].map(([g, ps]) => `<div class="pp-pal-h">${esc(g)}</div>${ps.map((p) => { const c = this.caps.get(p.cap); return `<button type="button" data-p="${esc(p.id)}" style="--pc:${colorOf(c)}"${p.available === false ? ' class="na"' : ''} title="${esc(p.available === false ? `Not available: ${p.why}` : p.description || '')}"><i class="pp-orb sm"><i></i></i><span><b>${esc(p.name)}</b><small>${esc(clip(p.available === false ? `not available: ${p.why}` : p.description || c?.description || '', 90))}</small></span>${portsMini(c)}</button>`; }).join('')}`).join('') || '<p class="muted sm" style="padding:8px">Nothing matches.</p>';
    };
    paint();
    input.addEventListener('input', paint);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { list.querySelector('[data-p]')?.click(); } if (e.key === 'Escape') closePop(); });
    list.addEventListener('click', (e) => {
      const b = e.target.closest('[data-p]'); if (!b) return;
      const p = presets.find((x) => x.id === b.dataset.p); closePop();
      if (p) this.addNode(p, { x: pos.x - (connectFrom ? 0 : 20), y: pos.y - 20 }, connectFrom);
    });
    showPop(x, y, el);
    requestAnimationFrame(() => input.focus());
  }

  // ------------------------------------------------------------ inspector (the stem cell's settings)
  paintInsp() {
    const n = this.g.nodes.find((x) => x.id === this.sel.node);
    const box = this.$.insp;
    box.classList.toggle('hidden', !n);
    if (!n) { box.innerHTML = ''; return; }
    const c = this.capOf(n);
    const s = this.settings() || {};
    const capOpts = [...groupBy([...this.caps.values()], (x) => kindLabel(x))].map(([g, cs]) => `<optgroup label="${esc(g)}">${cs.map((x) => `<option value="${esc(x.id)}"${x.id === n.cap ? ' selected' : ''}>${esc(x.name)}${x.available === false ? ' (not installed)' : ''}</option>`).join('')}</optgroup>`).join('');
    const warn = [];
    if (c?.available === false) warn.push(`Not available on the home PC: ${c.why}`);
    if (c?.gate === 'cloud' && s.soloMode) warn.push('Solo mode is on: this cloud node will refuse to run until Solo is turned off (Controls).');
    if (c?.gate === 'unlock' && !s.localEdit) warn.push('Local is locked: this node runs commands, so unlock Local (top bar) before running.');
    if (n.cap === 'blender.render' && !s.localEdit) warn.push('A custom Python script input needs Local unlocked; the built-in scenes work while locked.');
    if (n.cap === 'local.chat' && n.config.model && n.config.model !== 'current') warn.push('Picking a specific model swaps Local\'s chat model (and the Uncensored toggle) when this node runs.');
    if (this.problems.has(n.id)) warn.push(this.problems.get(n.id));
    const ins = (c?.inputs || []).map((p) => {
      const es = this.edgesInto(n.id, p.key);
      const links = es.map((e) => { const A = this.g.nodes.find((x) => x.id === e.from.node); return `<span class="pp-chip" style="--tc:${TYPE_COLOR[p.type]}">${esc(A?.label || e.from.node)} · ${esc(e.from.port)}<button type="button" data-pp="unlink" data-edge="${esc(e.id)}" title="Remove this link">✕</button></span>`; }).join('');
      const inline = p.inline && !es.length ? `<textarea data-cfg="${esc(p.key)}" rows="${p.key === 'prompt' || p.key === 'text' || p.key === 'script' ? 4 : 2}" placeholder="Type ${esc(p.label.toLowerCase())}, or link a node into it">${esc(n.config[p.key] ?? '')}</textarea>` : '';
      return `<div class="pp-f"><label><span class="pp-ty" style="--tc:${TYPE_COLOR[p.type]}"></span>${esc(p.label)} <small>${p.type}${p.multi ? ' · many' : ''}${p.required ? ' · required' : ''}</small></label>${links || (inline ? '' : '<small class="muted">not linked</small>')}${inline}</div>`;
    }).join('');
    const cfg = (c?.config || []).map((f) => fieldHTML(f, n.config[f.key])).join('');
    box.innerHTML = `<div class="pp-ih" style="--pc:${colorOf(c)}"><span class="pp-orb"><i></i></span><input data-label value="${esc(n.label || '')}" placeholder="${esc(c?.name || 'Label')}" aria-label="Node label" maxlength="80"><button type="button" class="icon-btn" data-pp="insp-close" title="Close">✕</button></div>
      <div class="pp-ib">
        <div class="pp-f"><label>Behaves as <small>any node can become any capability</small></label><select data-cap>${capOpts}</select><p class="muted sm">${esc(c?.description || '')}</p></div>
        ${warn.map((w) => `<p class="pp-warn">${esc(w)}</p>`).join('')}
        ${ins ? `<h4>Inputs</h4>${ins}` : ''}
        ${cfg ? `<h4>Settings</h4>${cfg}` : ''}
        <h4>Result</h4><div class="pp-res"></div>
        <div class="pp-iacts"><button type="button" class="btn sm" data-pp="node-dup" data-id="${esc(n.id)}">Duplicate</button><button type="button" class="btn sm danger" data-pp="node-del" data-id="${esc(n.id)}">Delete node</button></div>
      </div>`;
    this.paintInspResult();
  }
  async paintInspResult() {
    const n = this.g.nodes.find((x) => x.id === this.sel.node);
    const box = this.$.insp.querySelector('.pp-res'); if (!n || !box) return;
    const r = this.run && this.run.graphId === this.g.id ? this.run : null;
    let st = r?.nodes?.[n.id];
    if (!st) { box.innerHTML = '<p class="muted sm">Run the pipeline to see this node\'s output here.</p>'; return; }
    // events carry clipped text; fetch the full run once it has finished
    const clipped = Object.values(st.outputs || {}).flat().some((v) => v?.type === 'text' && v.length > v.text.length);
    if (clipped && !RUN_LIVE.has(r.status)) {
      let full = this.fullRuns.get(r.id);
      if (!full) { try { full = (await this.client.hub(`/pipelines/runs/${r.id}`)).run; this.fullRuns.set(r.id, full); } catch { full = null; } }
      if (full?.nodes?.[n.id]) st = full.nodes[n.id];
    }
    const sig = JSON.stringify([n.id, st.status, st.progress, st.error, st.note, st.outputs]);
    if (box._sig === sig) return; box._sig = sig;
    const head = `<p class="pp-rs st-${st.status}"><b>${esc(STATUS[st.status] || st.status)}</b>${st.startedAt ? ` · ${dur(st.startedAt, st.endedAt)}` : ''}${st.note ? ` · ${esc(st.note)}` : ''}</p>`;
    const err = st.error && st.status !== 'done' ? `<pre class="pp-err">${esc(st.error)}</pre>` : '';
    const prog = st.status === 'running' ? `<p class="sm"><span class="pp-spin"></span>${esc(st.progress || 'working…')}</p>` : '';
    const outs = Object.entries(st.outputs || {}).map(([k, v]) => `<div class="pp-out"><small class="muted">${esc(k)}</small>${[v].flat().map((x) => valueHTML(x, false)).join('')}</div>`).join('');
    box.innerHTML = head + prog + err + outs;
    for (const img of box.querySelectorAll('img[data-src]')) this.loadBlob(img.dataset.src).then((u) => { if (u) { img.src = u; img.classList.remove('loading'); } });
  }
  onInsp(e, committed) {
    const n = this.g.nodes.find((x) => x.id === this.sel.node); if (!n) return;
    const t = e.target;
    if (t.matches('[data-label]')) { n.label = t.value; this.markDirty(); this.render(); return; }
    if (t.matches('[data-cap]') && committed) return this.changeCap(n, t.value);
    const key = t.dataset.cfg; if (!key) return;
    if (t.type === 'checkbox') { if (!committed) return; n.config[key] = t.checked; }
    else if (t.type === 'number') { if (t.value === '') delete n.config[key]; else n.config[key] = Number(t.value); }
    else n.config[key] = t.value;
    this.problems.delete(n.id);
    this.markDirty();
    clearTimeout(this._ir); this._ir = setTimeout(() => this.render(), committed ? 0 : 250);
    if (committed && t.tagName === 'SELECT') this.paintInsp();
  }
  // the stem cell becomes another capability: keep what still fits, drop links to ports that no longer exist
  changeCap(n, capId) {
    const c = this.caps.get(capId); if (!c || capId === n.cap) return;
    const keep = new Set([...(c.config || []).map((f) => f.key), ...(c.inputs || []).filter((p) => p.inline).map((p) => p.key)]);
    n.config = Object.fromEntries(Object.entries(n.config || {}).filter(([k]) => keep.has(k)));
    const oldCap = this.capOf(n);
    if (!n.label || n.label === oldCap?.name) n.label = '';
    n.cap = capId;
    const before = this.g.edges.length;
    this.g.edges = this.g.edges.filter((e) => {
      if (e.to.node === n.id) { const pi = c.inputs?.find((p) => p.key === e.to.port); const A = this.g.nodes.find((x) => x.id === e.from.node); const to = this.capOf(A)?.outputs?.find((p) => p.key === e.from.port)?.type; return pi && canConnect(to, pi.type); }
      if (e.from.node === n.id) { const po = c.outputs?.find((p) => p.key === e.from.port); const B = this.g.nodes.find((x) => x.id === e.to.node); const ti = this.capOf(B)?.inputs?.find((p) => p.key === e.to.port)?.type; return po && canConnect(po.type, ti); }
      return true;
    });
    const dropped = before - this.g.edges.length;
    if (dropped) toast(`${dropped} link${dropped > 1 ? 's' : ''} no longer fit${dropped > 1 ? '' : 's'} and ${dropped > 1 ? 'were' : 'was'} removed`);
    this.markDirty(); this.render(); this.paintInsp();
  }

  // ------------------------------------------------------------ media
  srcOf(v) { return v?.artifactId ? `/api/hub/artifacts/${v.artifactId}` : v?.path ? `/api/hub/file?path=${encodeURIComponent(v.path)}` : null; }
  async loadBlob(src) {
    if (!src) return null;
    if (this.blobs.has(src)) return this.blobs.get(src);
    const p = this.client.blobUrl(src).catch((e) => { toast(`Couldn't load the file: ${e.message}`, 'bad'); this.blobs.delete(src); return null; });
    this.blobs.set(src, p);
    return p;
  }

  // ------------------------------------------------------------ inventory view
  showInventory() {
    const inv = this.inv; if (!inv) { this.loadInventory(); return; }
    const R = inv.resources || {};
    const row = (ok, name, detail) => `<tr><td>${ok ? '<span class="pp-ok">●</span>' : '<span class="pp-no">●</span>'}</td><td><b>${esc(name)}</b></td><td class="muted">${esc(detail || '')}</td></tr>`;
    const caps = inv.capabilities.map((c) => row(c.available, c.name, c.available ? `${c.provider} · ${c.kind} · ${(c.inputs || []).map((p) => p.type).join('+') || '—'} → ${(c.outputs || []).map((p) => p.type).join('+')}` : c.why)).join('');
    const models = (R.llamaSwap?.models || []).map((m) => row(true, m.name || m.id, `${m.kind}${m.aliases?.length ? ` · ${m.aliases.join(', ')}` : ''}${m.censored === false ? ' · uncensored' : ''} · ${m.state || ''}`)).join('');
    const skills = (who) => (R.agents?.[who]?.skills || []).map((s) => `<li><b>${esc(s.name)}</b> <span class="muted">${esc(clip(s.description, 120))}</span></li>`).join('') || '<li class="muted">none</li>';
    const mcp = (who) => (R.agents?.[who]?.mcp || []).map((m) => `<li><b>${esc(m.name)}</b>${m.tools?.length ? ` <span class="muted">${esc(m.tools.join(', '))}</span>` : ''}${m.active === false ? ` <span class="muted">(${esc(m.scope || 'inactive')})</span>` : ''}</li>`).join('') || '<li class="muted">none</li>';
    modal('What the home PC can do', `<div class="pp-inv">
      <p class="muted sm">Scanned ${esc(new Date(inv.generatedAt).toLocaleString())} on ${esc(inv.host || 'the home PC')} · llama-swap ${R.llamaSwap?.online ? 'online' : 'offline'}</p>
      <h4>Node types</h4><table>${caps}</table>
      <h4>Local models (llama-swap)</h4><table>${models || '<tr><td class="muted">none</td></tr>'}</table>
      <h4>Tools</h4><table>${row(R.music?.acestep?.available, 'ACE-Step 1.5 (music)', R.music?.acestep?.script)}${row(R.forecast?.timesfm?.available, 'TimesFM 3.0 (forecasting)', R.forecast?.timesfm?.script)}${row(!!R.media?.ffmpeg, 'FFmpeg', R.media?.ffmpeg)}${row(!!R.media?.blender, 'Blender', R.media?.blender)}${row(!!R.media?.blenderMcp, 'Blender MCP', R.media?.blenderMcp?.note)}</table>
      <h4>Claude</h4><p class="sm">Skills</p><ul>${skills('claude')}</ul><p class="sm">MCP servers</p><ul>${mcp('claude')}</ul>
      <h4>Gemini</h4><p class="sm">Skills</p><ul>${skills('gemini')}</ul><p class="sm">MCP servers &amp; plugins</p><ul>${mcp('gemini')}</ul>
      <h4>Hearth skills</h4><ul>${(R.hearthSkills || []).map((s) => `<li><b>${esc(s.name)}</b> <span class="muted">${esc(clip(s.description, 120))}</span></li>`).join('') || '<li class="muted">none</li>'}</ul>
    </div>`, { wide: true, actions: [{ label: 'Rescan', action: () => { this.loadInventory(true); } }, { label: 'Close', primary: true }] });
  }
}

// ------------------------------------------------------------ helpers
function blank() { return { id: null, name: 'Untitled pipeline', description: '', nodes: [], edges: [] }; }
function groupBy(arr, f) { const m = new Map(); for (const x of arr) { const k = f(x); (m.get(k) || m.set(k, []).get(k)).push(x); } return m; }
function kindLabel(c) { return c.provider === 'cloud' ? 'Cloud agents' : c.provider === 'system' ? 'Inputs, outputs & glue' : c.id === 'system.command' ? 'Tools' : 'Local (this PC)'; }
function portsMini(c) {
  if (!c) return '';
  const dots = (ps) => (ps || []).map((p) => `<i style="--tc:${TYPE_COLOR[p.type]}" title="${esc(p.label)}: ${p.type}"></i>`).join('');
  return `<span class="pp-mini">${dots(c.inputs)}<b>→</b>${dots(c.outputs)}</span>`;
}
function configSummary(n, c) {
  const bits = [];
  for (const f of c.config || []) {
    if (!['enum', 'number', 'boolean'].includes(f.type)) continue;
    const v = n.config?.[f.key] ?? f.default;
    if (v === undefined || v === '' || v === f.default) continue;
    if (f.type === 'boolean') { if (v) bits.push(f.label); continue; }
    const o = f.options?.find((x) => x.value === v);
    bits.push(`${f.label}: ${o ? clip(o.label, 26) : v}`);
  }
  if (n.cap === 'io.text' && n.config?.text) return clip(n.config.text, 90);
  return bits.slice(0, 3).join(' · ');
}
function fieldHTML(f, v) {
  const val = v ?? f.default ?? '';
  const help = f.help ? `<small class="muted">${esc(f.help)}</small>` : '';
  if (f.type === 'enum') {
    const opts = (f.options || []).map((o) => (typeof o === 'string' ? { value: o, label: o } : o));
    if (val !== '' && !opts.some((o) => o.value === val)) opts.unshift({ value: val, label: `${val} (not installed)` });
    return `<div class="pp-f"><label>${esc(f.label)}</label><select data-cfg="${esc(f.key)}">${opts.map((o) => `<option value="${esc(o.value)}"${o.value === val ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}</select>${help}</div>`;
  }
  if (f.type === 'boolean') return `<div class="pp-f pp-fb"><label><input type="checkbox" data-cfg="${esc(f.key)}"${val ? ' checked' : ''}> ${esc(f.label)}</label>${help}</div>`;
  if (f.type === 'number') return `<div class="pp-f"><label>${esc(f.label)}</label><input type="number" data-cfg="${esc(f.key)}" value="${esc(val)}"${f.min != null ? ` min="${f.min}"` : ''}${f.max != null ? ` max="${f.max}"` : ''}${f.step != null ? ` step="${f.step}"` : ''}>${help}</div>`;
  if (f.type === 'text') return `<div class="pp-f"><label>${esc(f.label)}</label><textarea data-cfg="${esc(f.key)}" rows="${f.key === 'text' || f.key === 'command' || f.key === 'template' ? 5 : 3}">${esc(val)}</textarea>${help}</div>`;
  return `<div class="pp-f"><label>${esc(f.label)}</label><input data-cfg="${esc(f.key)}" value="${esc(val)}" spellcheck="false">${help}</div>`;
}
const srcOfValue = (v) => (v?.artifactId ? `/api/hub/artifacts/${v.artifactId}` : v?.path ? `/api/hub/file?path=${encodeURIComponent(v.path)}` : '');
function valueHTML(v, small) {
  if (!v) return '';
  if (v.type === 'text') return small ? `<p class="pp-txt">${esc(clip(v.text, 220))}</p>` : `<div class="pp-tx"><pre>${esc(v.text)}</pre><button type="button" class="linkbtn" data-pp="copy">Copy</button>${v.length > v.text.length ? `<small class="muted">(${v.length} characters; open the run again after it finishes for the full text)</small>` : ''}</div>`;
  const src = srcOfValue(v);
  if (v.type === 'image') return `<img class="pp-img loading" data-src="${esc(src)}" alt="${esc(v.name || 'picture')}">${small ? '' : `<button type="button" class="linkbtn" data-pp="open-art" data-src="${esc(src)}">Open</button>`}`;
  if (v.type === 'audio' || v.type === 'video') {
    if (small) return `<span class="pp-file">${v.type === 'video' ? '▶' : '♪'} ${esc(clip(v.name, 34))}</span>`;
    return `<div class="pp-media" data-src="${esc(src)}" data-kind="${v.type}"><button type="button" class="btn sm" data-pp="load-media">${v.type === 'video' ? '▶ Play video' : '♪ Play audio'}</button> <span class="muted sm">${esc(v.name)}${v.size ? ` · ${(v.size / 1048576).toFixed(1)} MB` : ''}</span></div>`;
  }
  return `<span class="pp-file">▤ ${esc(clip(v.name, 34))}</span>${small ? '' : ` <button type="button" class="linkbtn" data-pp="open-art" data-src="${esc(src)}">Open</button>`}`;
}
