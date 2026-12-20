// Pipelines: the AI tab's node-and-graph editor. Every node is the same generic "stem cell" node; what it does
// comes from the capability it is set to (a local LLM, a voice, ACE-Step music, LTX video, Blender, Claude,
// Gemini, Nano Banana...), read from the home PC's capability inventory (/api/hub/capabilities).
// Wire an output into an input, press Run, and the hub runs the nodes in order, passing text and media along.
//   drag a node by its header · drag from an output dot to an input dot to link (drop on empty space to add a
//   linked node) · drag a linked input dot away to unlink · wheel / pinch / + − buttons = zoom · drag the background
//   (or two fingers) = pan · ⛶ = full screen (Fullscreen API, CSS fallback for iPhone Safari)
//   Shift+A / right-click / double-click = add a node · Delete = remove · Ctrl+S save · Ctrl+Enter run · F fit
//   + / − / 0 zoom · drop files on the canvas = attachment nodes · 🔒/🔓 on a Local LLM node = terminal access
//   box select: Shift+drag the background (Ctrl/⌘+drag adds to the selection; ⬚ in the zoom bar = box mode for
//   touch) · Shift/Ctrl+click a node = add/remove it · Ctrl+A = all · drag a selected node = move the group ·
//   ❄ / Shift+F / the selection bar freeze or unfreeze the whole selection. A frozen node never generates: it serves
//   its last output, or (never generated) is skipped with no artifact, holding back the nodes that need it.
import { esc } from './util.js';
import { toast, modal, confirmBox, showPop, closePop, h } from './ui.js';
import { is3dModel, mountModelViewer, openViewerTab } from './viewer3d.js';

const AGENT_COLOR = { claude: '#f5c542', gemini: '#4f9bff', auto: '#c792ff' };
const PROV_COLOR = { local: '#3ddc84', system: '#8fb3d9', cloud: '#f5c542' };
const TYPE_COLOR = { text: '#d5dde8', image: '#ff7ab6', audio: '#ffb347', video: '#4fd1c5', file: '#a0a8b8', any: '#ffffff' };
const STATUS = { waiting: 'queued', running: 'running', done: 'done', failed: 'failed', skipped: 'skipped', stopped: 'stopped' };
const RUN_LIVE = new Set(['queued', 'running']);
const LAST_KEY = 'hearth:pipe:last';
const W = 236;
const ZMIN = 0.15, ZMAX = 2.5;
const MAX_UPLOAD = 100 * 1024 * 1024; // the hub's pipeline upload limit
const ATTACH_ACCEPT = 'image/*,audio/*,video/*,.glb,.pdf,.txt,.md,.csv,.json,.doc,.docx,.xls,.xlsx,.ppt,.pptx';
const DEFAULT_VIDEO_MODELS = {
  'local-video': {
    label: 'LTX-2.5', family: 'ltx', step: 8, offset: 1, min: 9, max: 257, fixedFps: null,
    sizeMax: 1280, defaultSize: [768, 512], defaultFrames: 49, keyframes: true, refs: 0,
  },
  'local-video-hyperflow': {
    label: 'HyperFlow H3 Flash', family: 'h3', step: 17, offset: 5, min: 5, max: 362, fixedFps: 24,
    sizeMax: 1536, defaultSize: [1344, 768], defaultFrames: 124, keyframes: true, refs: 0, steps: [4, 6, 8],
    attribution: 'MiniMax H3',
  },
  'local-video-hyperflow-ref': {
    label: 'HyperFlow H3 Flash (references)', family: 'h3', step: 17, offset: 5, min: 5, max: 362, fixedFps: 24,
    sizeMax: 1536, defaultSize: [1344, 768], defaultFrames: 124, keyframes: false, refs: 9, steps: [4, 6, 8],
    attribution: 'MiniMax H3',
  },
  'local-video-hyperflow-fast': {
    label: 'HyperFlow H3 Flash fast (Q4_K_M)', family: 'h3', step: 17, offset: 5, min: 5, max: 362, fixedFps: 24,
    sizeMax: 1536, defaultSize: [960, 544], defaultFrames: 124, keyframes: true, refs: 0, steps: [4, 6, 8], defaultSteps: 4,
    quant: 'Q4_K_M', attribution: 'MiniMax H3',
  },
  'local-video-hyperflow-ref-fast': {
    label: 'HyperFlow H3 Flash fast (references, Q4_K_M)', family: 'h3', step: 17, offset: 5, min: 5, max: 362, fixedFps: 24,
    sizeMax: 1536, defaultSize: [960, 544], defaultFrames: 124, keyframes: false, refs: 9, steps: [4, 6, 8], defaultSteps: 4,
    quant: 'Q4_K_M', attribution: 'MiniMax H3',
  },
};
// Wan-Animate-2 node (local.wan) modes, for the inspector's per-mode guide
const WAN_MODE_INFO = {
  t2v: { label: 'Text2Video', what: 'Prompt only' },
  v2v: { label: 'Video2Video', what: 'A video re-rendered in the prompt\'s style' },
  i2v: { label: 'Image2Video', what: 'A character image brought to life' },
  control: { label: 'Control Video', what: 'A control video steers the motion, the prompt sets the look' },
  control_pose: { label: 'Control Video (pose)', what: 'A pose skeleton extracted from the video drives the motion' },
  control_images: { label: 'Control Video + Image(s)', what: 'Control video + your character (and scene) images' },
};
export const HEARTH_DRAG_MIME = 'application/x-hearth-attachment';
const kindOfAtt = (name, mime, kind) => {
  if (['image', 'audio', 'video'].includes(kind)) return kind;
  const m = String(mime || '').toLowerCase();
  const e = /(\.[a-z0-9]+)$/i.exec(String(name || ''))?.[1]?.toLowerCase() || '';
  if (m.startsWith('image/') || ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.avif'].includes(e)) return 'image';
  if (m.startsWith('video/') || ['.mp4', '.webm', '.mov', '.m4v', '.mkv'].includes(e)) return 'video';
  if (m.startsWith('audio/') || ['.mp3', '.wav', '.ogg', '.m4a', '.flac'].includes(e)) return 'audio';
  return 'file';
};
const cleanAttLabel = (name, fallback = 'Attachment') => clip(String(name || '').replace(/^\d{8}-\d{6}-[0-9a-f]{6}-/i, '').replace(/\.[^.]+$/, '').trim() || fallback, 40);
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
    this.msel = new Set(); this.boxMode = false; // multi-selection (box select); sel.node stays the single/inspected node
    this.run = null; this.cache = {}; this.problems = new Map(); this.blobs = new Map(); this.fullRuns = new Map();
    this.viewers = [];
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
        <button type="button" data-pp="from-idea" title="Generate a whole music-video pipeline (character sheet, song, script, key frames, clips) from one idea">✨ From idea</button>
        <button type="button" data-pp="save" title="Save (Ctrl+S)">Save</button>
        <button type="button" data-pp="run" class="pp-run" title="Run the pipeline (Ctrl+Enter)">▶ Run</button>
        <button type="button" data-pp="stop" class="pp-stop hidden" title="Stop this run">■ Stop</button>
        <span class="pp-status" aria-live="polite"></span>
        <span class="pp-sp"></span>
        <button type="button" data-pp="inventory" title="Everything installed on the home PC">Inventory</button>
        <button type="button" data-pp="fullscreen" class="pp-fsb" title="Full screen (Esc to leave)" aria-pressed="false">⛶</button>
        <button type="button" data-pp="more" title="More">⋯</button>
      </div>
      <div class="pp-canvas" tabindex="0">
        <div class="pp-world"><svg class="pp-wires" width="1" height="1"><defs><filter id="pp-glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="3"/></filter></defs><g class="pp-wg"></g><path class="pp-temp hidden"/></svg><div class="pp-nodes"></div></div>
        <div class="pp-zoom" role="toolbar" aria-label="Zoom">
          <button type="button" data-pp="zoom-out" title="Zoom out (−)" aria-label="Zoom out">−</button>
          <button type="button" data-pp="zoom-reset" class="pp-zl" title="Actual size (0)">100%</button>
          <button type="button" data-pp="zoom-in" title="Zoom in (+)" aria-label="Zoom in">＋</button>
          <button type="button" data-pp="fit" title="Fit everything (F)" aria-label="Fit everything">⤢</button>
          <button type="button" data-pp="box" class="pp-boxb" title="Box select: drag on the background to select nodes (or hold Shift and drag)" aria-label="Box select mode" aria-pressed="false">⬚</button>
          <button type="button" data-pp="fullscreen" class="pp-fsb" title="Full screen" aria-label="Full screen" aria-pressed="false">⛶</button>
        </div>
        <div class="pp-selbar hidden" role="toolbar" aria-label="Selection"></div>
        <div class="pp-empty hidden"><div><b>Build a pipeline</b><p>Every node can become any capability on the home PC: a local model, a voice, music, video, Blender, Claude, Gemini or Nano Banana. Link outputs to inputs and press Run.</p>
          <p><button type="button" class="btn sm primary" data-pp="add">＋ Add a node</button> <button type="button" class="btn sm" data-pp="tpl" data-tpl="tpl-starter">Starter</button> <button type="button" class="btn sm" data-pp="tpl" data-tpl="tpl-showcase">Story to film</button> <button type="button" class="btn sm" data-pp="from-idea">✨ Music video from an idea</button></p>
          <p class="muted sm">Shift+A or right-click to add · drag from a dot to link · wheel or pinch to zoom · Shift+drag to box-select · drop files here to attach them</p></div></div>
      </div>
      <aside class="pp-insp hidden"></aside>`;
    const q = (s) => this.root.querySelector(s);
    this.$ = { bar: q('.pp-bar'), list: q('.pp-list'), name: q('.pp-name'), dirty: q('.pp-dirty'), status: q('.pp-status'), run: q('[data-pp="run"]'), stop: q('[data-pp="stop"]'), canvas: q('.pp-canvas'), world: q('.pp-world'), wires: q('.pp-wires'), wg: q('.pp-wg'), temp: q('.pp-temp'), nodes: q('.pp-nodes'), empty: q('.pp-empty'), insp: q('.pp-insp'), selbar: q('.pp-selbar') };
    this.root.addEventListener('click', (e) => this.onClick(e));
    this.$.list.addEventListener('change', () => this.pickList());
    this.$.name.addEventListener('input', () => { this.g.name = this.$.name.value; this.markDirty(); });
    this.$.zl = q('.pp-zl');
    const c = this.$.canvas;
    // two fingers = pinch zoom + pan (tracked before onDown so a second finger never starts its own drag)
    this.ptrs = new Map(); this.pinching = false;
    c.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse') return;
      this.ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.ptrs.size === 2) this.startPinch();
    }, { capture: true });
    const ptrMove = (e) => { if (!this.ptrs.has(e.pointerId)) return; this.ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (this.pinching) this.movePinch(); };
    const ptrEnd = (e) => { if (!this.ptrs.delete(e.pointerId)) return; if (this.ptrs.size < 2 && this.pinching) { this.pinching = false; this.$.canvas.classList.remove('panning'); } };
    window.addEventListener('pointermove', ptrMove); window.addEventListener('pointerup', ptrEnd); window.addEventListener('pointercancel', ptrEnd);
    // files or side-panel attachments/artifacts dropped on the canvas become input nodes
    const canDrop = (dt) => {
      const types = [...(dt?.types || [])];
      return types.includes('Files') || types.includes(HEARTH_DRAG_MIME) || !!window.__hearthDrag;
    };
    c.addEventListener('dragover', (e) => { if (canDrop(e.dataTransfer)) { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'; c.classList.add('dropping'); } });
    c.addEventListener('dragleave', (e) => { if (!c.contains(e.relatedTarget)) c.classList.remove('dropping'); });
    c.addEventListener('drop', (e) => {
      c.classList.remove('dropping');
      const raw = e.dataTransfer?.getData(HEARTH_DRAG_MIME);
      let item = null;
      if (raw) { try { item = JSON.parse(raw); } catch { item = null; } }
      if (!item && window.__hearthDrag) item = window.__hearthDrag;
      if (item) { window.__hearthDrag = null; e.preventDefault(); this.dropHubAttachment(item, e.clientX, e.clientY); return; }
      const files = [...(e.dataTransfer?.files || [])]; if (!files.length) return;
      e.preventDefault(); this.dropFiles(files, e.clientX, e.clientY);
    });
    // full screen: keep the view centred when the canvas changes size; leave our mode when the browser leaves its own
    const onFs = () => { if (this.fs && this.fsApi && !(document.fullscreenElement || document.webkitFullscreenElement)) this.setFullscreen(false); };
    document.addEventListener('fullscreenchange', onFs); document.addEventListener('webkitfullscreenchange', onFs);
    if (typeof ResizeObserver === 'function') {
      this.size = null;
      new ResizeObserver(([en]) => {
        const { width, height } = en.contentRect;
        if (this.size && width && height) { this.view.x += (width - this.size.w) / 2; this.view.y += (height - this.size.h) / 2; this.applyView(); }
        if (width && height) this.size = { w: width, h: height };
      }).observe(c);
    }
    c.addEventListener('pointerdown', (e) => this.onDown(e));
    c.addEventListener('wheel', (e) => { e.preventDefault(); const f = Math.exp(-(e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY) * 0.0015); this.zoomAt(e.clientX, e.clientY, f); }, { passive: false });
    c.addEventListener('contextmenu', (e) => {
      const nodeEl = e.target.closest('.pp-node');
      e.preventDefault();
      if (nodeEl) { const id = nodeEl.dataset.id; if (!(this.msel.size > 1 && this.msel.has(id))) this.select(id); this.nodeMenu(id, e.clientX, e.clientY); return; }
      this.palette(e.clientX, e.clientY, this.toWorld(e.clientX, e.clientY));
    });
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
  disposeViewers() {
    for (const v of this.viewers.splice(0)) { try { v.dispose(); } catch { /* ignore */ } }
  }
  hide() { this.visible = false; this.disposeViewers(); closePop(); if (this.fs) this.setFullscreen(false); }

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
    try { const j = await this.client.hub(`/pipelines/${encodeURIComponent(id)}`); this.load(j.pipeline, { cache: j.cache || {} }); this.loadLatestRun(); } catch (e) { toast(e.message, 'bad'); }
  }
  load(g, { fit = true, cache = null } = {}) {
    this.g = { id: g.id || null, name: g.name || 'Untitled pipeline', description: g.description || '', nodes: (g.nodes || []).map((n) => ({ ...n, ...(n.frozen === true ? { frozen: true } : {}), config: { ...(n.config || {}) } })), edges: (g.edges || []).map((e) => ({ ...e })) };
    this.dirty = false; this.sel = { node: null, edge: null }; this.msel = new Set(); this.problems.clear(); this.plan = null; this.cache = cache || {};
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
      this.plan = v.resources || null;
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
    for (const n of this.g.nodes) {
      const ns = run.nodes?.[n.id];
      if (ns?.status === 'done' && ns.outputs && Object.keys(ns.outputs).length) {
        this.cache[n.id] = { cap: n.cap, outputs: ns.outputs, note: ns.note || '', at: ns.endedAt || Date.now(), runId: run.id, ...(ns.stale ? { stale: true } : {}) };
      }
    }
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
    else if (r.status === 'running') {
      const ids = r.running?.length ? r.running : r.current ? [r.current] : [];
      const names = ids.map((id) => { const n = this.g.nodes.find((x) => x.id === id); return n ? n.label || this.caps.get(n.cap)?.name : id; });
      const p = ids.length === 1 ? r.nodes[ids[0]]?.progress : '';
      this.setStatus(`Running ${done}/${ns.length} done${names.length ? ` · ${names.join(' + ')}` : ''}${p ? `: ${p}` : ''}`);
    }
    else if (r.status === 'done') this.setStatus(`Done in ${dur(r.startedAt || r.createdAt, r.endedAt)} · ${ago(r.endedAt)} ago${r.held ? ` · ${r.held} skipped (frozen, never generated)` : ''}`, 'ok');
    else this.setStatus(`${r.status === 'stopped' ? 'Stopped' : r.status === 'interrupted' ? 'Interrupted' : 'Failed'}${r.error ? `: ${r.error}` : ''}`, 'bad');
  }
  setStatus(t, kind = '') { this.$.status.textContent = t; this.$.status.title = t; this.$.status.dataset.kind = kind; }

  // ------------------------------------------------------------ view
  applyView() {
    const { x, y, z } = this.view;
    this.$.world.style.transform = `translate(${x}px,${y}px) scale(${z})`;
    this.$.canvas.style.setProperty('--gx', `${x}px`); this.$.canvas.style.setProperty('--gy', `${y}px`); this.$.canvas.style.setProperty('--gs', `${26 * z}px`);
    if (this.$.zl) this.$.zl.textContent = `${Math.round(z * 100)}%`;
  }
  toWorld(cx, cy) { const r = this.$.canvas.getBoundingClientRect(); return { x: (cx - r.left - this.view.x) / this.view.z, y: (cy - r.top - this.view.y) / this.view.z }; }
  zoomAt(cx, cy, f) {
    const r = this.$.canvas.getBoundingClientRect(); const p = this.toWorld(cx, cy);
    this.view.z = clamp(this.view.z * f, ZMIN, ZMAX);
    this.view.x = cx - r.left - p.x * this.view.z; this.view.y = cy - r.top - p.y * this.view.z; this.applyView();
  }
  // zoom around the middle of the canvas (buttons, keys); to = an absolute zoom level
  zoomBy(f, to = null) {
    const r = this.$.canvas.getBoundingClientRect();
    this.zoomAt(r.left + r.width / 2, r.top + r.height / 2, to != null ? to / this.view.z : f);
  }
  startPinch() {
    const [a, b] = [...this.ptrs.values()];
    const r = this.$.canvas.getBoundingClientRect();
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    this.pinching = true; this.pinched = true;
    this.pinch = { d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, z0: this.view.z, w: this.toWorld(mid.x, mid.y), r };
    this.$.canvas.classList.add('panning');
    this.$.temp.classList.add('hidden'); this.root.classList.remove('linking');
  }
  movePinch() {
    const [a, b] = [...this.ptrs.values()]; if (!a || !b) return;
    const P = this.pinch; const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    this.view.z = clamp(P.z0 * (Math.hypot(a.x - b.x, a.y - b.y) / P.d0), ZMIN, ZMAX);
    // the world point that was under the fingers stays under them (pinch = zoom + pan)
    this.view.x = mid.x - P.r.left - P.w.x * this.view.z; this.view.y = mid.y - P.r.top - P.w.y * this.view.z;
    this.applyView();
  }
  // Full screen: the editor covers the window (CSS, works everywhere incl. iPhone Safari) and, where the browser
  // allows it, the page enters real full screen too. The whole page goes full screen (not just the editor) so menus,
  // dialogs and toasts - which live on <body> - stay visible.
  async setFullscreen(on) {
    if (!!on === !!this.fs) return;
    this.fs = !!on;
    this.root.classList.toggle('pp-fs', this.fs);
    document.body.classList.toggle('pp-fs-on', this.fs);
    for (const b of this.root.querySelectorAll('.pp-fsb')) { b.setAttribute('aria-pressed', String(this.fs)); b.title = this.fs ? 'Leave full screen (Esc)' : 'Full screen'; b.textContent = this.fs ? '🗗' : '⛶'; }
    const el = document.documentElement;
    if (this.fs) {
      this.fsApi = false;
      try {
        if (el.requestFullscreen && !document.fullscreenElement) { await el.requestFullscreen({ navigationUI: 'hide' }); this.fsApi = true; }
        else if (el.webkitRequestFullscreen && !document.webkitFullscreenElement) { el.webkitRequestFullscreen(); this.fsApi = true; }
      } catch { this.fsApi = false; /* iPhone Safari / denied: the CSS full screen still applies */ }
    } else {
      const was = this.fsApi; this.fsApi = false;
      try {
        if (was && document.fullscreenElement && document.exitFullscreen) await document.exitFullscreen();
        else if (was && document.webkitFullscreenElement && document.webkitExitFullscreen) document.webkitExitFullscreen();
      } catch { /* already left */ }
    }
    this.$.canvas.focus({ preventScroll: true });
  }
  fit() {
    const ns = this.g.nodes; if (!ns.length) { this.view = { x: 60, y: 60, z: 0.9 }; this.applyView(); return; }
    const R = this.$.canvas.getBoundingClientRect(); if (!R.width) return;
    const bb = ns.reduce((b, n) => { const hh = this.els.get(n.id)?.offsetHeight || 140; return { x0: Math.min(b.x0, n.x), y0: Math.min(b.y0, n.y), x1: Math.max(b.x1, n.x + W), y1: Math.max(b.y1, n.y + hh) }; }, { x0: 1e9, y0: 1e9, x1: -1e9, y1: -1e9 });
    const pad = 40; const inspW = this.sel.node ? 310 : 0;
    const z = clamp(Math.min((R.width - inspW - pad * 2) / (bb.x1 - bb.x0 || 1), (R.height - pad * 2) / (bb.y1 - bb.y0 || 1)), 0.25, 1.1);
    this.view = { z, x: (R.width - inspW - (bb.x1 - bb.x0) * z) / 2 - bb.x0 * z, y: (R.height - (bb.y1 - bb.y0) * z) / 2 - bb.y0 * z };
    this.size = { w: R.width, h: R.height }; // fitted to this size: a resize notification for it must not shift the view again
    this.applyView();
  }

  // ------------------------------------------------------------ rendering
  capOf(n) { return this.caps.get(n.cap) || null; }
  edgesInto(id, port) {
    return this.g.edges
      .map((e, i) => ({ e, i }))
      .filter(({ e }) => e.to.node === id && (!port || e.to.port === port))
      .sort((a, b) => {
        const ao = Number.isFinite(a.e.order) ? a.e.order : Infinity;
        const bo = Number.isFinite(b.e.order) ? b.e.order : Infinity;
        return ao !== bo ? ao - bo : a.i - b.i;
      })
      .map(({ e }) => e);
  }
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
    for (const id of this.msel) if (!seen.has(id)) this.msel.delete(id);
    this.paintNodeStates(); this.paintSelBar();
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
      const cnt = p.multi && linked > 1 ? ` <b class="pp-cnt">(${linked})</b>` : '';
      return `<span class="pp-port in${p.multi ? ' multi' : ''}${linked ? ' on' : ''}${p.required && !linked && !typed ? ' req' : ''}" data-port="${esc(p.key)}" data-type="${p.type}" style="--tc:${TYPE_COLOR[p.type]}" title="${esc(p.label)} (${p.type}${p.multi ? ', many links' : ''}${p.required ? ', required' : ''})"><i class="pp-dot"></i><span>${esc(p.label)}${cnt}${typed ? `<em>“${esc(clip(typed, 22))}”</em>` : ''}</span></span>`;
    }).join('');
    const outs = (c.outputs || []).map((p) => `<span class="pp-port out" data-port="${esc(p.key)}" data-type="${p.type}" style="--tc:${TYPE_COLOR[p.type]}" title="${esc(p.label)} (${p.type})"><span>${esc(p.label)}</span><i class="pp-dot"></i></span>`).join('');
    const sum = configSummary(n, c);
    const frz = `<button type="button" class="pp-freeze${n.frozen ? ' on' : ''}" data-pp="node-freeze" data-id="${esc(n.id)}" title="${n.frozen ? 'Frozen: never generates on Run; keeps its last output (or, never generated, is skipped). Click to unfreeze (applies to the whole selection).' : 'Freeze: Run never generates this node again; it keeps its last output (applies to the whole selection)'}" aria-pressed="${n.frozen ? 'true' : 'false'}" aria-label="${n.frozen ? 'Unfreeze node' : 'Freeze node'}">❄</button>`;
    const lock = n.cap === 'local.chat' ? `<button type="button" class="pp-lock${n.config?.terminal === true ? ' open' : ''}" data-pp="node-lock" data-id="${esc(n.id)}" title="${n.config?.terminal === true ? 'Unlocked: this node may run commands and edit files on the home PC. Click to lock it (inference only).' : 'Locked: inference only. Click to give this node terminal access.'}" aria-label="${n.config?.terminal === true ? 'Terminal unlocked' : 'Terminal locked'}">${n.config?.terminal === true ? '🔓' : '🔒'}</button>` : '';
    return `<div class="pp-nh" data-drag><span class="pp-orb"><i></i></span><span class="pp-tt"><b>${esc(n.label || c.name)}</b><small>${esc(c.name)}${c.available === false ? ' · not installed' : ''}</small></span>${frz}${lock}<span class="pp-badge"></span></div>
      <div class="pp-io"><div class="pp-ins">${ins}</div><div class="pp-outs">${outs}</div></div>
      ${sum ? `<div class="pp-sum">${esc(sum)}</div>` : ''}<div class="pp-prev"></div>`;
  }
  cachedOf(n) {
    const r = this.run && this.run.graphId === this.g.id ? this.run : null;
    const rs = r?.nodes?.[n.id];
    if (rs?.status === 'done' && rs.outputs && Object.keys(rs.outputs).length) return rs;
    const c = this.cache?.[n.id];
    // an out-of-date output only counts for a frozen node (it serves it on Run); an unfrozen node regenerates anyway
    if (c && (!c.cap || c.cap === n.cap) && c.outputs && Object.keys(c.outputs).length && (!c.stale || n.frozen)) return c;
    return null;
  }
  paintNodeStates() {
    const r = this.run && (this.run.graphId === this.g.id) ? this.run : null;
    for (const n of this.g.nodes) {
      const el = this.els.get(n.id); if (!el) continue;
      const c = this.capOf(n); const st = r?.nodes?.[n.id];
      const status = st?.status || 'idle';
      const cached = this.cachedOf(n);
      const multi = this.msel.size > 1 && this.msel.has(n.id);
      el.className = `pp-node st-${status}${this.sel.node === n.id || multi ? ' sel' : ''}${multi ? ' msel' : ''}${c?.available === false || goneChoice(n, c) ? ' unavail' : ''}${this.problems.has(n.id) ? ' prob' : ''}${n.cap === 'local.chat' && n.config?.terminal === true ? ' unlocked' : ''}${n.frozen ? ' frozen' : ''}`;
      const badge = el.querySelector('.pp-badge');
      if (badge) {
        if (n.frozen) badge.textContent = st?.held ? '❄ not generated' : st && !st.cached && ['running', 'failed', 'stopped', 'skipped'].includes(status) ? `❄ ${STATUS[status] || status}` : cached ? '❄ frozen' : '❄ no output';
        else badge.textContent = st ? (st.held ? 'held' : STATUS[status] || status) : '';
      }
      const prev = el.querySelector('.pp-prev'); if (!prev) continue;
      const sig = JSON.stringify([!!n.frozen, !!st?.cached, !!cached, !!cached?.stale, n.config?.artifact?.id, status, st?.progress, st?.error, st?.note, Object.values((st?.outputs && Object.keys(st.outputs).length ? st.outputs : cached?.outputs) || {}).map((v) => [v?.type, v?.artifactId, v?.text?.slice?.(0, 80), Array.isArray(v) ? v.length : 0]), this.problems.get(n.id)]);
      if (prev._sig === sig) continue; prev._sig = sig;
      prev.innerHTML = this.prevHTML(n, st);
      prev.classList.toggle('bad', !!(st?.error && status !== 'done') || this.problems.has(n.id));
      for (const img of prev.querySelectorAll('img[data-src]')) this.loadBlob(img.dataset.src).then((u) => { if (u) { img.src = u; img.classList.remove('loading'); } });
    }
  }
  prevHTML(n, st) {
    if (this.problems.has(n.id)) return esc(this.problems.get(n.id));
    const att = n.cap === 'io.file' ? n.config?.artifact : null;
    if (!st || (st.status === 'waiting' && !st.progress)) {
      const c = this.capOf(n);
      if (n.frozen) {
        const cached = this.cachedOf(n);
        if (cached) {
          const outs = cardOutsHTML(cached.outputs);
          return outs + `<small class="pp-note pp-frz-note">${cached.stale ? '❄ frozen — keeps its last output (out of date: unfreeze to regenerate)' : '❄ frozen — reusing last output'}</small>`;
        }
        const base = att?.id ? valueHTML({ type: att.kind || 'file', artifactId: att.id, name: att.name, size: att.size }, true) : '';
        return `${base}<small class="pp-note pp-frz-note">❄ frozen, no output yet — Run skips it (unfreeze to generate)</small>`;
      }
      if (att?.id) return valueHTML({ type: att.kind || 'file', artifactId: att.id, name: att.name, size: att.size }, true);
      if (c?.available === false) return esc(c.why || 'not installed on the home PC');
      const gone = goneChoice(n, c);
      return gone ? esc(`${gone} was uninstalled on the home PC (Hearth AI › Storage): pick another in the inspector`) : '';
    }
    if (st.status === 'waiting' && st.progress) return `<span class="pp-wait">⏳ ${esc(st.progress)}</span>`;
    if (st.status === 'running') return `<span class="pp-spin"></span>${esc(st.progress || 'working…')}`;
    if (st.error && st.status !== 'done') return esc(st.error);
    const outs = Object.entries(st.outputs || {});
    if (!outs.length) return st.status === 'waiting' ? '' : esc(st.note || '');
    return cardOutsHTML(st.outputs) + (st.note ? `<small class="pp-note${st.cached ? ' pp-frz-note' : ''}">${esc(st.note)}</small>` : '');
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
    this.msel.delete(id);
    this.markDirty(); this.render(); this.paintInsp();
  }
  async deleteNodes(ids) {
    const set = new Set(ids); if (!set.size) return;
    if (set.size > 1 && !(await confirmBox(`Delete ${set.size} nodes and their links?`, 'Delete', true))) return;
    this.g.nodes = this.g.nodes.filter((n) => !set.has(n.id));
    this.g.edges = this.g.edges.filter((e) => !set.has(e.from.node) && !set.has(e.to.node));
    this.sel = { node: null, edge: null }; this.msel = new Set();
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
    const existing = pi.multi ? this.edgesInto(to.node, to.port) : [];
    const nextEdge = { id: `e-${rand()}${rand()}`, from: { ...from }, to: { ...to } };
    if (existing.some((e) => Number.isFinite(e.order))) {
      nextEdge.order = Math.max(-1, ...existing.map((e) => (Number.isFinite(e.order) ? e.order : -1))) + 1;
    }
    this.g.edges.push(nextEdge);
    this.problems.delete(B.id);
    this.markDirty(); this.render(); if (this.sel.node === B.id) this.paintInsp();
    return true;
  }
  moveEdge(edgeId, delta) {
    const e = this.g.edges.find((x) => x.id === edgeId); if (!e) return false;
    const list = this.edgesInto(e.to.node, e.to.port);
    const i = list.indexOf(e);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= list.length) return false;
    const other = list[j];
    const gi = this.g.edges.indexOf(e), gj = this.g.edges.indexOf(other);
    if (gi >= 0 && gj >= 0) [this.g.edges[gi], this.g.edges[gj]] = [this.g.edges[gj], this.g.edges[gi]];
    [list[i], list[j]] = [list[j], list[i]];
    list.forEach((x, idx) => { x.order = idx; });
    this.markDirty(); this.render(); this.paintInsp();
    return true;
  }
  select(nodeId, edgeId = null) {
    this.sel = { node: nodeId, edge: edgeId };
    this.msel = new Set(nodeId ? [nodeId] : []);
    this.paintNodeStates(); this.renderWires(); this.paintInsp(); this.paintSelBar();
  }
  // several nodes at once (box select, Shift/Ctrl+click, Ctrl+A); one node behaves exactly like a normal click
  selectMany(ids, additive = false) {
    const next = new Set(additive ? [...this.selectedIds(), ...ids] : ids);
    if (next.size === 1) { this.select([...next][0]); return; }
    this.sel = { node: null, edge: null }; this.msel = next;
    this.paintNodeStates(); this.renderWires(); this.paintInsp(); this.paintSelBar();
  }
  toggleInSelection(id) {
    const cur = new Set(this.selectedIds());
    if (cur.has(id)) cur.delete(id); else cur.add(id);
    if (!cur.size) this.select(null); else this.selectMany([...cur]);
  }
  selectedIds() { return this.msel.size ? [...this.msel] : this.sel.node ? [this.sel.node] : []; }
  paintSelBar() {
    const bar = this.$?.selbar; if (!bar) return;
    const ids = this.msel.size > 1 ? [...this.msel] : [];
    bar.classList.toggle('hidden', !ids.length);
    if (!ids.length) { bar.innerHTML = ''; return; }
    const ns = this.g.nodes.filter((n) => this.msel.has(n.id));
    const frozen = ns.filter((n) => n.frozen).length;
    const empty = ns.filter((n) => n.frozen && !this.cachedOf(n)).length;
    bar.innerHTML = `<b>${ns.length} selected</b>${frozen ? `<small>❄ ${frozen} frozen${empty ? ` · ${empty} never generated` : ''}</small>` : ''}
      <button type="button" data-pp="sel-freeze" title="Freeze every selected node (Shift+F toggles)"${frozen === ns.length ? ' disabled' : ''}>❄ Freeze</button>
      <button type="button" data-pp="sel-unfreeze" title="Unfreeze every selected node so Run generates them"${frozen ? '' : ' disabled'}>Unfreeze</button>
      <button type="button" class="x" data-pp="sel-clear" title="Clear the selection (Esc)" aria-label="Clear the selection">✕</button>`;
  }

  // ------------------------------------------------------------ pointer & keys
  onDown(e) {
    if (e.button === 2) return;
    const t = e.target;
    if (t.closest('.pp-zoom')) return;
    if (this.ptrs.size >= 2) return; // the second finger of a pinch
    if (this.ptrs.size <= 1) this.pinched = false;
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
      if (t.closest('button')) return; // the node's own buttons (lock, open, play)
      if (e.shiftKey || e.ctrlKey || e.metaKey) { e.preventDefault(); this.toggleInSelection(id); return; }
      const group = this.msel.size > 1 && this.msel.has(id); // dragging one of a selection moves them all
      if (!group && this.sel.node !== id) this.select(id);
      if (t.closest('[data-drag]') || !t.closest('audio, video, a, button, .pp-prev')) return this.dragNode(e, id, group);
      return;
    }
    // box select: Shift+drag (Ctrl/⌘+drag adds to the selection), or any background drag while ⬚ box mode is on
    if (e.shiftKey || e.ctrlKey || e.metaKey || this.boxMode) { e.preventDefault(); return this.dragMarquee(e, e.ctrlKey || e.metaKey); }
    const hit = t.closest('[data-edge]');
    if (hit) { this.select(null, hit.dataset.edge); return; }
    this.dragPan(e);
  }
  dragMarquee(e, additive) {
    const c = this.$.canvas; const R = c.getBoundingClientRect();
    const sx = e.clientX - R.left, sy = e.clientY - R.top;
    const box = document.createElement('div'); box.className = 'pp-marquee'; c.append(box);
    let rect = null; let hits = new Set();
    const hitsOf = (r) => {
      // the rectangle in world coordinates; a node is caught when it overlaps it at all
      const a = this.toWorld(R.left + r.x, R.top + r.y), b = this.toWorld(R.left + r.x + r.w, R.top + r.y + r.h);
      const out = new Set();
      for (const n of this.g.nodes) {
        const hh = this.els.get(n.id)?.offsetHeight || 140;
        if (n.x < b.x && n.x + W > a.x && n.y < b.y && n.y + hh > a.y) out.add(n.id);
      }
      return out;
    };
    const paintHits = (next) => {
      for (const id of hits) if (!next.has(id)) this.els.get(id)?.classList.remove('mhit');
      for (const id of next) this.els.get(id)?.classList.add('mhit');
      hits = next;
    };
    this.track(e, (ev) => {
      if (this.pinching || this.pinched) { box.style.display = 'none'; return; }
      const x = clamp(ev.clientX - R.left, 0, R.width), y = clamp(ev.clientY - R.top, 0, R.height);
      rect = { x: Math.min(sx, x), y: Math.min(sy, y), w: Math.abs(x - sx), h: Math.abs(y - sy) };
      Object.assign(box.style, { left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.w}px`, height: `${rect.h}px` });
      paintHits(rect.w + rect.h > 4 ? hitsOf(rect) : new Set());
    }, () => {
      box.remove(); paintHits(new Set());
      if (this.pinched) return; // turned into a pinch
      if (!rect || rect.w + rect.h <= 4) { if (!additive && (this.sel.node || this.sel.edge || this.msel.size)) this.select(null); return; } // a click on the background
      const ids = [...hitsOf(rect)];
      if (ids.length) this.selectMany(ids, additive);
      else if (!additive) this.select(null);
    });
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
    this.track(e, (ev) => { if (this.pinching || this.pinched) { moved = true; return; } if (Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) > 3) moved = true; this.view.x = vx + ev.clientX - sx; this.view.y = vy + ev.clientY - sy; this.applyView(); },
      () => { if (!this.pinching) this.$.canvas.classList.remove('panning'); if (!moved && (this.sel.node || this.sel.edge)) this.select(null); });
  }
  dragNode(e, id, group = false) {
    const n = this.g.nodes.find((x) => x.id === id); if (!n) return;
    const s = this.toWorld(e.clientX, e.clientY); let moved = false;
    const items = (group ? this.g.nodes.filter((x) => this.msel.has(x.id)) : [n]).map((x) => ({ n: x, ox: x.x, oy: x.y, el: this.els.get(x.id) })).filter((x) => x.el);
    this.track(e, (ev) => {
      if (this.pinching || this.pinched) return;
      const p = this.toWorld(ev.clientX, ev.clientY);
      const dx = Math.round(p.x - s.x), dy = Math.round(p.y - s.y);
      if (!moved && Math.abs(dx) + Math.abs(dy) < 3) return;
      moved = true;
      for (const it of items) { it.n.x = it.ox + dx; it.n.y = it.oy + dy; it.el.style.transform = `translate(${it.n.x}px,${it.n.y}px)`; it.el.classList.add('dragging'); }
      cancelAnimationFrame(this._wr); this._wr = requestAnimationFrame(() => this.renderWires());
    }, () => {
      for (const it of items) it.el.classList.remove('dragging');
      if (moved) this.markDirty();
      else if (group) this.select(id); // a plain click on one node of a selection picks just that node
    });
  }
  dragLink(e, from) {
    const a = this.dot(from.node, 'out', from.port);
    const temp = this.$.temp; temp.classList.remove('hidden'); temp.style.stroke = TYPE_COLOR[from.type] || '#fff';
    this.root.classList.add('linking'); this.root.dataset.linkType = from.type;
    for (const p of this.root.querySelectorAll('.pp-port.in')) p.classList.toggle('ok', canConnect(from.type, p.dataset.type) && p.closest('.pp-node')?.dataset.id !== from.node);
    const at = (ev) => { if (this.pinching || this.pinched) return; const b = this.toWorld(ev.clientX, ev.clientY); temp.setAttribute('d', this.path(a, b)); };
    at(e);
    this.track(e, at, (ev) => {
      temp.classList.add('hidden'); this.root.classList.remove('linking');
      for (const p of this.root.querySelectorAll('.pp-port.ok')) p.classList.remove('ok');
      if (this.pinched) return; // turned into a pinch: no link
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
    if (e.shiftKey && k === 'f' && this.selectedIds().length) { e.preventDefault(); const ids = this.selectedIds(); this.setFrozen(ids, !ids.every((id) => this.g.nodes.find((n) => n.id === id)?.frozen)); return; }
    if ((e.ctrlKey || e.metaKey) && k === 'a') { e.preventDefault(); this.selectMany(this.g.nodes.map((n) => n.id)); return; }
    if (k === 'f' || k === 'home') { e.preventDefault(); this.fit(); return; }
    if (k === '+' || k === '=') { e.preventDefault(); this.zoomBy(1.2); return; }
    if (k === '-' || k === '_') { e.preventDefault(); this.zoomBy(1 / 1.2); return; }
    if (k === '0') { e.preventDefault(); this.zoomBy(1, 1); return; }
    if (k === 'escape') { if (this.sel.node || this.sel.edge || this.msel.size || !this.fs) this.select(null); else this.setFullscreen(false); return; }
    if (k === 'delete' || k === 'backspace') {
      if (this.msel.size > 1) { e.preventDefault(); this.deleteNodes([...this.msel]); }
      else if (this.sel.edge) { this.g.edges = this.g.edges.filter((x) => x.id !== this.sel.edge); this.sel.edge = null; this.markDirty(); this.render(); this.paintInsp(); e.preventDefault(); }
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
    if (a === 'zoom-in') return this.zoomBy(1.25);
    if (a === 'zoom-out') return this.zoomBy(1 / 1.25);
    if (a === 'zoom-reset') return this.zoomBy(1, 1);
    if (a === 'fullscreen') return this.setFullscreen(!this.fs);
    if (a === 'node-freeze') return this.toggleFreeze(b.dataset.id);
    if (a === 'sel-freeze') return this.setFrozen([...this.msel], true);
    if (a === 'sel-unfreeze') return this.setFrozen([...this.msel], false);
    if (a === 'sel-clear') return this.select(null);
    if (a === 'box') { this.boxMode = !this.boxMode; b.setAttribute('aria-pressed', String(this.boxMode)); this.$.canvas.classList.toggle('boxing', this.boxMode); toast(this.boxMode ? 'Box select on: drag on the background to select nodes' : 'Box select off: dragging the background pans again'); return; }
    if (a === 'node-lock') return this.toggleLock(b.dataset.id);
    if (a === 'att-clear') { const n = this.g.nodes.find((x) => x.id === this.sel.node); if (n) { delete n.config.artifact; this.markDirty(); this.render(); this.paintInsp(); } return; }
    if (a === 'resources') return this.showResources();
    if (a === 'inventory') return this.showInventory();
    if (a === 'tpl') return this.useTemplate(b.dataset.tpl);
    if (a === 'templates') return this.templateMenu(b);
    if (a === 'from-idea') return this.fromIdea();
    if (a === 'more') return this.moreMenu(b);
    if (a === 'insp-close') return this.select(null);
    if (a === 'node-del') return this.deleteNode(b.dataset.id);
    if (a === 'node-dup') return this.duplicateNode(b.dataset.id);
    if (a === 'unlink') { this.g.edges = this.g.edges.filter((x) => x.id !== b.dataset.edge); this.markDirty(); this.render(); this.paintInsp(); return; }
    if (a === 'edge-up') return this.moveEdge(b.dataset.edge, -1);
    if (a === 'edge-down') return this.moveEdge(b.dataset.edge, 1);
    if (a === 'load-media') {
      const box = b.closest('.pp-media'); const u = await this.loadBlob(box.dataset.src);
      if (u) {
        if (box.dataset.kind === '3d') {
          box.innerHTML = '';
          const host = document.createElement('div');
          host.className = 'v3d-inline';
          box.append(host);
          this.viewers.push(mountModelViewer(host, u, { compact: true }));
        } else {
          const tag = box.dataset.kind === 'video' ? 'video' : 'audio';
          box.innerHTML = `<${tag} controls autoplay${tag === 'video' ? ' playsinline' : ''} src="${u}"></${tag}>`;
        }
      }
      return;
    }
    if (a === 'open-art') {
      const u = await this.loadBlob(b.dataset.src); if (!u) return;
      const kind = b.dataset.kind || ''; const name = b.dataset.name || 'file';
      const dlBtn = { label: '⬇ Download', action: () => { const l = document.createElement('a'); l.href = u; l.download = name; document.body.append(l); l.click(); l.remove(); } };
      if (kind === '3d' || is3dModel(name)) {
        const host = document.createElement('div');
        host.className = 'v3d-modal';
        let viewer = null;
        modal(name, host, { wide: true, actions: [dlBtn, { label: 'Close', primary: true }], onClose: () => viewer?.dispose() });
        viewer = mountModelViewer(host, u);
      }
      else if (kind === 'video') modal(name, `<video class="hub-big" controls autoplay playsinline src="${u}"></video>`, { wide: true, actions: [dlBtn, { label: 'Close', primary: true }] });
      else if (kind === 'audio') modal(name, `<audio class="hub-audio" controls autoplay src="${u}"></audio>`, { actions: [dlBtn, { label: 'Close', primary: true }] });
      else if (kind === 'image') modal(name, `<img class="hub-big" src="${u}" alt="${esc(name)}">`, { wide: true, actions: [dlBtn, { label: 'Close', primary: true }] });
      else window.open(u, '_blank', 'noopener');
      return;
    }
    if (a === 'dl-art') { const u = await this.loadBlob(b.dataset.src); if (u) { const l = document.createElement('a'); l.href = u; l.download = b.dataset.name || 'download'; document.body.append(l); l.click(); l.remove(); } return; }
    if (a === 'copy') { const t = b.closest('.pp-out')?.querySelector('pre')?.textContent || ''; try { await navigator.clipboard.writeText(t); toast('Copied'); } catch { toast('Copy failed', 'bad'); } }
  }
  // "✨ From idea": the gateway builds a whole music-video pipeline in the Third eye pattern (pipeline/generate.mjs),
  // saves it, and we open it. Nothing runs until the person presses Run.
  async fromIdea() {
    if (!(await this.leaveOk())) return;
    const body = h(`<div class="pp-gen">
      <p class="muted sm">Builds a complete, editable pipeline: character sheet → song → production script (frames F01…) → one image + one video clip per frame, each chained to the previous one. Nothing runs until you press ▶ Run.</p>
      <label class="fld"><span>Video idea / song description *</span><textarea data-g="idea" rows="6" maxlength="12000" placeholder="e.g. A lonely robot DJ plays a rooftop set at sunrise; as the beat drops the whole city below starts dancing…"></textarea></label>
      <label class="fld"><span>Title (optional)</span><input data-g="title" maxlength="80" placeholder="from the idea"></label>
      <label class="fld"><span>Character photo (optional)</span><input data-g="photo" type="file" accept="image/*"></label>
      <label class="fld"><span>Character notes (optional)</span><input data-g="characterNotes" maxlength="4000" placeholder="e.g. red hoodie, silver chain, always wears sunglasses"></label>
      <div class="pp-gen-row">
        <label class="fld"><span>Frames (clips)</span><input data-g="frames" type="number" min="1" max="40" step="1" value="12"></label>
        <label class="fld"><span>Seconds per clip</span><input data-g="clipSeconds" type="number" min="1" max="15" step="0.5" value="4"></label>
      </div>
      <p class="muted sm pp-gen-len"></p>
      <label class="fld"><span>Video model</span><select data-g="videoModel">
        <option value="local-video-hyperflow-ref-fast" selected>HyperFlow Ref2VA fast (references, like Third eye)</option>
        <option value="local-video-hyperflow-ref">HyperFlow Ref2VA (references, Q8, slow)</option>
        <option value="local-video-hyperflow-fast">HyperFlow fast (start → end keyframes)</option>
        <option value="local-video-hyperflow">HyperFlow (start → end keyframes, Q8, slow)</option>
        <option value="local-video">LTX-2.5 (start → end keyframes)</option></select></label>
      <label class="fld"><span>Video size</span><select data-g="size"><option value="854x480" selected>854×480 (fast, like Third eye)</option><option value="960x544">960×544</option><option value="1344x768">1344×768 (slow)</option></select></label>
      <label class="pp-gen-chk"><input data-g="song" type="checkbox" checked> Make a song for it (ACE-Step), the exact length of the video</label>
      <div class="pp-gen-song">
        <label class="fld"><span>Music style (optional)</span><input data-g="style" maxlength="600" placeholder="written from the idea, e.g. synthwave, female vocals, 110 bpm"></label>
        <label class="fld"><span>Lyrics (optional)</span><textarea data-g="lyrics" rows="3" maxlength="20000" placeholder="written by Claude from the idea when empty; use [verse] / [chorus] tags"></textarea></label>
        <label class="pp-gen-chk"><input data-g="instrumental" type="checkbox"> Instrumental (no vocals)</label>
      </div>
      <p class="pp-gen-st sm" aria-live="polite"></p></div>`);
    const q = (k) => body.querySelector(`[data-g="${k}"]`);
    const len = () => {
      const n = Math.min(40, Math.max(1, Math.round(Number(q('frames').value) || 12)));
      const s = Math.min(15, Math.max(1, Number(q('clipSeconds').value) || 4));
      const t = n * s;
      body.querySelector('.pp-gen-len').textContent = `${n} clips × ${s} s = ${Math.floor(t / 60)}:${String(Math.round(t % 60)).padStart(2, '0')} of video · about ${n * 4 + 10} nodes`;
    };
    const songUi = () => { body.querySelector('.pp-gen-song').classList.toggle('hidden', !q('song').checked); q('lyrics').disabled = q('instrumental').checked; };
    body.addEventListener('input', () => { len(); songUi(); });
    body.addEventListener('keydown', (e) => e.stopPropagation());
    len(); songUi();
    const st = body.querySelector('.pp-gen-st');
    let busy = false;
    const submit = async (close, btn) => {
      if (busy) return;
      const idea = q('idea').value.trim();
      if (!idea) { st.textContent = 'Describe the video idea first.'; q('idea').focus(); return; }
      busy = true; if (btn) btn.disabled = true;
      try {
        let character = null;
        const file = q('photo').files?.[0];
        if (file) {
          if (file.size > MAX_UPLOAD) throw new Error(`${file.name} is too large (up to ${MAX_UPLOAD / 1048576} MB)`);
          st.textContent = `Uploading ${file.name}…`;
          const a = (await this.client.uploadPipelineAttachment(file)).attachment;
          character = { id: a.id, name: a.name, mime: a.mime, size: a.size, kind: 'image' };
        }
        const [width, height] = q('size').value.split('x').map(Number);
        st.textContent = 'Building the pipeline…';
        const j = await this.client.hub('/pipelines/generate/music-video', { method: 'POST', body: {
          idea, title: q('title').value.trim(), characterNotes: q('characterNotes').value.trim(), character,
          frames: Number(q('frames').value), clipSeconds: Number(q('clipSeconds').value), videoModel: q('videoModel').value, width, height,
          song: q('song').checked ? { style: q('style').value.trim(), lyrics: q('lyrics').value.trim(), instrumental: q('instrumental').checked } : false,
        } });
        close();
        this.dirty = false;
        await this.loadList();
        this.load(j.pipeline);
        const warns = j.warnings || [];
        toast(`Created "${j.pipeline.name}" (${j.pipeline.nodes.length} nodes). Review the prompts, then press ▶ Run.`);
        if (warns.length) this.setStatus(`Note: ${warns[0].msg}${warns.length > 1 ? ` (+${warns.length - 1} more)` : ''}`, 'bad');
      } catch (e) {
        st.textContent = `Could not build it: ${e.message}`;
        busy = false; if (btn) btn.disabled = false;
      }
    };
    const m = modal('New music video from an idea', body, { wide: true, actions: [{ label: 'Cancel' }, { label: '✨ Build pipeline', primary: true, action: (close) => { submit(close, m.el.querySelector('.modal-f .btn.primary')); return false; } }] });
    setTimeout(() => q('idea').focus(), 0);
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
      <button type="button" data-m="resources"><b>GPU &amp; memory</b><small>What is loaded, running and waiting; what was unloaded to make room</small></button>
      <button type="button" data-m="del" class="danger"${this.g.id ? '' : ' disabled'}><b>Delete this pipeline</b></button></div>`);
    el.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-m]'); if (!b || b.disabled) return; closePop();
      if (b.dataset.m === 'new') { if (await this.leaveOk()) this.load(blank()); }
      if (b.dataset.m === 'dup') { this.load({ ...this.graphOut(), id: null, name: `${this.g.name} (copy)` }, { fit: false }); this.markDirty(); }
      if (b.dataset.m === 'rescan') this.loadInventory(true);
      if (b.dataset.m === 'resources') this.showResources();
      if (b.dataset.m === 'del') this.remove();
    });
    const r = btn.getBoundingClientRect(); showPop(r.right - 260, r.bottom + 4, el);
  }
  nodeMenu(id, x, y) {
    const n = this.g.nodes.find((z) => z.id === id); if (!n) return;
    if (this.msel.size > 1 && this.msel.has(id)) return this.groupMenu(x, y);
    const c = this.capOf(n);
    const hasCached = !!this.cachedOf(n);
    const lockBtn = n.cap === 'local.chat' ? `<button type="button" data-nm="lock"><b>${n.config?.terminal === true ? '🔒 Lock terminal access' : '🔓 Unlock terminal access'}</b><small>${n.config?.terminal === true ? 'Switch back to inference only' : 'Allow PowerShell and file tools while running'}</small></button>` : '';
    const el = h(`<div class="pp-menu"><div class="pp-menu-h">${esc(n.label || c?.name || 'Node')}</div>
      <button type="button" data-nm="freeze"><b>${n.frozen ? '❄ Unfreeze node' : '❄ Freeze node'}</b><small>${n.frozen ? 'Generate normally on the next Run' : hasCached ? 'Keep its last output; Run never regenerates it' : 'No output yet: Run will skip it (no artifact) until unfrozen'}</small></button>
      ${lockBtn}
      <button type="button" data-nm="dup"><b>Duplicate node</b></button>
      <button type="button" data-nm="del" class="danger"><b>Delete node</b></button></div>`);
    el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-nm]'); if (!b) return; closePop();
      if (b.dataset.nm === 'freeze') this.toggleFreeze(id);
      if (b.dataset.nm === 'lock') this.toggleLock(id);
      if (b.dataset.nm === 'dup') this.duplicateNode(id);
      if (b.dataset.nm === 'del') this.deleteNode(id);
    });
    showPop(x, y, el);
  }
  // right-click on a node that is part of a box selection: act on the whole selection
  groupMenu(x, y) {
    const ids = [...this.msel]; const ns = this.g.nodes.filter((n) => this.msel.has(n.id));
    const frozen = ns.filter((n) => n.frozen).length;
    const el = h(`<div class="pp-menu"><div class="pp-menu-h">${ns.length} selected nodes</div>
      <button type="button" data-nm="freeze"${frozen === ns.length ? ' disabled' : ''}><b>❄ Freeze ${ns.length} nodes</b><small>Run never generates them; nodes with no output yet are skipped</small></button>
      <button type="button" data-nm="unfreeze"${frozen ? '' : ' disabled'}><b>Unfreeze ${frozen === ns.length ? ns.length : frozen} node${(frozen === ns.length ? ns.length : frozen) === 1 ? '' : 's'}</b><small>Generate normally on the next Run</small></button>
      <button type="button" data-nm="del" class="danger"><b>Delete ${ns.length} nodes</b></button></div>`);
    el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-nm]'); if (!b || b.disabled) return; closePop();
      if (b.dataset.nm === 'freeze') this.setFrozen(ids, true);
      if (b.dataset.nm === 'unfreeze') this.setFrozen(ids, false);
      if (b.dataset.nm === 'del') this.deleteNodes(ids);
    });
    showPop(x, y, el);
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
    this.disposeViewers();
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
    if (n.cap === 'local.chat' && n.config.terminal === true) warn.push(s.localEdit ? 'Terminal unlocked: this node may run PowerShell commands and change files on the home PC while it works.' : 'Terminal unlocked, but Local is locked (top bar): this node will refuse to run until you unlock Local or lock the node.');
    if (this.problems.has(n.id)) warn.push(this.problems.get(n.id));
    const vProf = n.cap === 'local.video' ? this.videoProfileOf(n.config?.model) : null;
    const ins = (c?.inputs || []).map((p) => {
      const es = this.edgesInto(n.id, p.key);
      const isMultiImg = p.multi && p.type === 'image';
      let links = '';
      if (isMultiImg && es.length) {
        // Chain mode: one seconds box per Start→End clip, between the two frames it joins
        const segMode = n.cap === 'local.video' && vProf?.keyframes && es.length >= 3 && n.config?.multi_frame_mode !== 'first_last';
        const segVals = segMode ? splitClipDurs(n.config?.durations, es.length - 1) : [];
        const segFps = vProf ? (vProf.fixedFps ?? clamp(Math.round(Number(n.config?.fps) || 24), 8, 30)) : 24;
        const segMax = vProf ? Math.floor(((vProf.max - 1) / segFps) * 10) / 10 : 10;
        const segRow = (idx) => `<div class="pp-seg"><span>↓ Clip ${idx + 1} <small>#${idx + 1}→#${idx + 2}</small></span><input type="number" data-segdur="${idx}" value="${esc(segVals[idx])}" min="0.5" max="${segMax}" step="0.5" placeholder="auto" aria-label="Clip ${idx + 1} seconds"><small>s</small></div>`;
        const rows = es.map((e, idx) => {
          const A = this.g.nodes.find((x) => x.id === e.from.node);
          const src = this.frameThumbSrc(A, e.from.port);
          const thumb = src ? `<img class="pp-fthumb loading" data-src="${esc(src)}" alt="">` : '<span class="pp-fthumb ph">🖼</span>';
          let role = `#${idx + 1}`;
          let ignored = false;
          if (n.cap === 'local.video') {
            if (vProf && !vProf.keyframes) {
              if (idx < vProf.refs) role = `#${idx + 1} · <Picture ${idx + 1}>`;
              else { role = `#${idx + 1} · ignored (max ${vProf.refs})`; ignored = true; }
            } else if (es.length === 1) role = '#1 · Start';
            else if (idx === 0) role = '#1 · Start';
            else if (idx === es.length - 1) role = `#${idx + 1} · End`;
            else role = n.config?.multi_frame_mode === 'first_last' ? `#${idx + 1} · Prompt only` : `#${idx + 1} · Key`;
          } else if (n.cap === 'local.wan') {
            const wm = n.config?.mode || 'i2v';
            if (wm === 't2v' || ((wm === 'control' || wm === 'control_pose') && n.config?.fun_ref !== true)) { role = `#${idx + 1} · ignored in this mode`; ignored = true; }
            else if (wm === 'v2v') { if (idx === 0) role = '#1 · New look (restyled first frame)'; else { role = `#${idx + 1} · ignored`; ignored = true; } }
            else if (wm === 'control' || wm === 'control_pose') { if (idx === 0) role = '#1 · Fun-ref fallback'; else { role = `#${idx + 1} · ignored`; ignored = true; } }
            else if (idx === 0) role = '#1 · Character';
            else if (idx === 1) role = '#2 · Scene / style';
            else { role = `#${idx + 1} · ignored (max 2)`; ignored = true; }
          } else if (n.cap === 'local.blip3d') {
            if (idx < 4) role = `#${idx + 1} · View ${idx + 1}${es.length > 1 ? ' (unposed)' : ''}`;
            else { role = `#${idx + 1} · ignored (max 4)`; ignored = true; }
          }
          return `<div class="pp-frame${ignored ? ' ignored' : ''}" data-edge="${esc(e.id)}">${thumb}<div class="pp-fm"><b>${esc(A?.label || e.from.node)}</b><small>${esc(role)}</small></div><div class="pp-fa"><button type="button" data-pp="edge-up" data-edge="${esc(e.id)}" title="Move frame earlier"${idx === 0 ? ' disabled' : ''}>↑</button><button type="button" data-pp="edge-down" data-edge="${esc(e.id)}" title="Move frame later"${idx === es.length - 1 ? ' disabled' : ''}>↓</button><button type="button" data-pp="unlink" data-edge="${esc(e.id)}" title="Remove this link">✕</button></div></div>${segMode && idx < es.length - 1 ? segRow(idx) : ''}`;
        }).join('');
        links = `<div class="pp-frames">${rows}</div>`;
      } else {
        links = es.map((e) => { const A = this.g.nodes.find((x) => x.id === e.from.node); return `<span class="pp-chip" style="--tc:${TYPE_COLOR[p.type]}">${esc(A?.label || e.from.node)} · ${esc(e.from.port)}<button type="button" data-pp="unlink" data-edge="${esc(e.id)}" title="Remove this link">✕</button></span>`; }).join('');
      }
      const ph = p.key === 'prompt' && (n.cap === 'local.video' || n.cap === 'local.chat' || n.cap === 'local.blip3d')
        ? (n.cap === 'local.chat'
          ? 'Type prompt (use {{inputs}} for attached images, or {{nodeId.output}}), or link a node'
          : n.cap === 'local.blip3d'
            ? 'Optional text-to-3D prompt (used when no images are connected), or link an AI node'
            : (vProf && !vProf.keyframes
              ? 'Describe the shot and refer to images as <Picture 1>, <Picture 2>… (or link an AI node)'
              : 'Type prompt (use {{nodeId.output}} for upstream text), or link an AI node'))
        : `Type ${p.label.toLowerCase()}, or link a node into it`;
      const inline = p.inline && !es.length ? `<textarea data-cfg="${esc(p.key)}" rows="${p.key === 'prompt' || p.key === 'text' || p.key === 'script' ? 4 : 2}" placeholder="${esc(ph)}">${esc(n.config[p.key] ?? '')}</textarea>` : '';
      const tip = n.cap === 'local.chat' && p.key === 'image' && es.length > 0
        ? `<small class="muted">All ${es.length} image${es.length > 1 ? 's' : ''} attach in order. Use <code>{{inputs}}</code> in Prompt to reference them.</small>`
        : '';
      return `<div class="pp-f"><label><span class="pp-ty" style="--tc:${TYPE_COLOR[p.type]}"></span>${esc(p.label)} <small>${p.type}${p.multi ? ' · many' : ''}${p.required ? ' · required' : ''}</small></label>${links || (inline ? '' : '<small class="muted">not linked</small>')}${inline}${tip}</div>`;
    }).join('');
    const videoInfo = n.cap === 'local.video' ? this.videoBackendInfoHTML(n) : (n.cap === 'local.upscale' ? this.upscaleInfoHTML(n) : (n.cap === 'local.wan' ? this.wanInfoHTML(n) : (n.cap === 'local.flito' ? this.flitoInfoHTML(n) : (n.cap === 'local.blip3d' ? this.blip3dInfoHTML(n) : ''))));
    const cfg = (c?.config || []).filter((f) => fieldVisible(f, n, c)).map((f) => fieldHTML(f, n.config[f.key])).join('');
    const hasCached = !!this.cachedOf(n);
    const frzRow = `<div class="pp-f pp-fb pp-frz-row${n.frozen ? ' on' : ''}"><label><input type="checkbox" data-freeze${n.frozen ? ' checked' : ''}> ❄ Freeze node</label><small class="muted">${n.frozen ? (hasCached ? 'Frozen: never generates on Run; its last output flows downstream unchanged.' : 'Frozen with no output yet: Run skips it and makes no artifact (nor do the nodes that need it). Unfreeze it to generate.') : 'Run will never generate this node again; it keeps its last output.'}</small></div>`;
    box.innerHTML = `<div class="pp-ih" style="--pc:${colorOf(c)}"><span class="pp-orb"><i></i></span><input data-label value="${esc(n.label || '')}" placeholder="${esc(c?.name || 'Label')}" aria-label="Node label" maxlength="80"><button type="button" class="icon-btn" data-pp="insp-close" title="Close">✕</button></div>
      <div class="pp-ib">
        <div class="pp-f"><label>Behaves as <small>any node can become any capability</small></label><select data-cap>${capOpts}</select><p class="muted sm">${esc(c?.description || '')}</p></div>
        ${frzRow}
        ${this.memHTML(n)}
        ${warn.map((w) => `<p class="pp-warn">${esc(w)}</p>`).join('')}
        ${ins ? `<h4>Inputs</h4>${ins}` : ''}
        ${videoInfo}
        ${cfg ? `<h4>Settings</h4>${cfg}` : ''}
        <h4>Result</h4><div class="pp-res"></div>
        <div class="pp-iacts"><button type="button" class="btn sm" data-pp="node-dup" data-id="${esc(n.id)}">Duplicate</button><button type="button" class="btn sm danger" data-pp="node-del" data-id="${esc(n.id)}">Delete node</button></div>
      </div>`;
    for (const img of box.querySelectorAll('.pp-attp img[data-src], .pp-frame img[data-src]')) this.loadBlob(img.dataset.src).then((u) => { if (u) { img.src = u; img.classList.remove('loading'); } });
    this.paintInspResult();
  }
  frameThumbSrc(node, port) {
    if (!node) return '';
    if (node.cap === 'io.file') {
      const a = node.config?.artifact;
      if (a?.id && (!a.kind || a.kind === 'image')) return srcOfValue({ artifactId: a.id });
      if (node.config?.path && /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(node.config.path)) return srcOfValue({ path: node.config.path });
    }
    const cached = this.cachedOf(node);
    const v = [cached?.outputs?.[port]].flat().find((x) => x?.type === 'image');
    return v ? srcOfValue(v) : '';
  }
  videoModelsMap() {
    return this.caps.get('local.video')?.meta?.videoModels || DEFAULT_VIDEO_MODELS;
  }
  videoProfileOf(model) {
    const m = this.videoModelsMap();
    return m[model] || m['local-video'] || DEFAULT_VIDEO_MODELS['local-video'];
  }
  // swap the inspector's video plan panel in place (no full repaint, so the focused field keeps focus)
  refreshVideoInfo(n) {
    const info = this.$.insp.querySelector('.pp-info');
    if (!info) return;
    const tmp = document.createElement('div');
    tmp.innerHTML = this.videoBackendInfoHTML(n);
    if (tmp.firstElementChild) info.replaceWith(tmp.firstElementChild);
  }
  videoBackendInfoHTML(n) {
    const es = this.edgesInto(n.id, 'image');
    const prof = this.videoProfileOf(n.config?.model);
    const fps = prof.fixedFps ?? clamp(Math.round(Number(n.config?.fps) || 24), 8, 30);
    const durS = Math.max(0, Number(n.config?.duration) || 0);
    const isLtx = prof.family === 'ltx';
    const snap = (raw) => (isLtx
      ? clamp(Math.round((Math.max(9, raw) - 1) / 8) * 8 + 1, 9, 257)
      : clamp(Math.ceil((Math.max(prof.min, raw) - prof.offset) / prof.step) * prof.step + prof.offset, prof.min, prof.max));
    const defFrames = prof.defaultFrames || (isLtx ? 49 : 124);
    const frames = isLtx
      ? (durS > 0 ? snap(durS * fps + 1) : clamp(Math.round(Number(n.config?.video_frames) || defFrames), 9, 257))
      : (durS > 0 ? snap(durS * fps) : snap(Number(n.config?.video_frames) || defFrames));
    const sec = ((frames - 1) / fps).toFixed(1);
    const gridDesc = isLtx
      ? '8n+1, ≤257 frames (≈10.7 s/pass)'
      : '17n+5, ≤362 frames (15 s/pass), 24 fps fixed';
    const title = prof.attribution ? `${prof.label} · ${prof.attribution}` : `${prof.label} multi-frame support`;
    let plan = `Text-to-video · ${frames} frames (~${sec} s at ${fps} fps).`;
    let foot = '';
    if (!prof.keyframes) {
      if (es.length === 0) {
        plan = `0 reference images → text-to-video · ${frames} frames (~${sec} s at ${fps} fps).`;
      } else {
        const used = Math.min(es.length, prof.refs);
        plan = `${es.length} reference image${es.length > 1 ? 's' : ''} (max ${prof.refs}) → <Picture 1…${used}> · ${frames} frames (~${sec} s at ${fps} fps).${es.length > prof.refs ? ` ${es.length - prof.refs} extra ignored.` : ''}`;
      }
      foot = `Grid: ${gridDesc}. Refer to attached images in your prompt as <code>&lt;Picture 1&gt;</code>, <code>&lt;Picture 2&gt;</code>… (or let a Local LLM node coordinate the prompt). Powered by MiniMax H3.`;
    } else {
      const mode = n.config?.multi_frame_mode === 'first_last' ? 'first_last' : 'chain';
      if (es.length === 1) plan = `1 frame → Start frame (init_image) · ${frames} frames (~${sec} s).`;
      else if (es.length === 2) plan = `2 frames → Start + End frame (init_image + end_image) in 1 ${prof.label} pass · ${frames} frames (~${sec} s).`;
      else if (es.length >= 3) {
        if (mode === 'first_last') plan = `${es.length} frames → 1 clip using Frame #1 (Start) + Frame #${es.length} (End), ${frames} frames (~${sec} s); middle frames are not directly conditioned.`;
        else {
          const segs = es.length - 1;
          const tot = durS > 0 ? Math.max(segs * prof.step + prof.offset, Math.round(durS * fps)) : frames;
          const segF = snap(tot / segs + 1);
          const segSec = ((segF - 1) / fps).toFixed(1);
          const cd = clipDurPlan(n.config?.durations, segs);
          if (cd.error) plan = `⚠ ${cd.error} Without them: ${segs} clips of ~${segSec} s each.`;
          else if (cd.secs) {
            const maxSec = (prof.max - 1) / fps;
            const over = cd.secs.map((s, i) => (s != null && s > maxSec + 0.05 ? i + 1 : 0)).filter(Boolean);
            const fr = cd.secs.map((s) => (s != null ? chainClipFrames(s, prof, fps) : segF));
            const totS = fr.reduce((a, f) => a + (f - 1) / fps, 0);
            plan = over.length
              ? `⚠ Clip ${over.join(', ')} ${over.length > 1 ? 'are' : 'is'} longer than ${prof.label}'s ${maxSec.toFixed(1)} s per-clip limit; the run will fail. Add a keyframe to split ${over.length > 1 ? 'them' : 'it'}.`
              : `${es.length} frames → ${segs} chained Start→End ${prof.label} clips: ${fr.map((f, i) => `${i + 1}: ~${((f - 1) / fps).toFixed(1)} s`).join(' · ')}. Total ~${totS.toFixed(1)} s, stitched via FFmpeg.`;
          } else plan = `${es.length} frames → ${segs} chained Start→End ${prof.label} clips (${segF} frames / ~${segSec} s each), stitched via FFmpeg. Set seconds per clip in the boxes between the frames.`;
        }
      }
      foot = `${prof.label} natively accepts Start (<code>init_image</code>) + End (<code>end_image</code>) frames on a ${gridDesc} grid.${prof.attribution ? ' Powered by MiniMax H3.' : ''} Wire reference images into a Local LLM node too to coordinate the prompt.`;
    }
    return `<div class="pp-info"><b>${esc(title)}</b><p class="pp-vplan">${esc(plan)}</p><small class="muted">${foot}</small></div>`;
  }
  upscaleInfoHTML(n) {
    const sc = Number(n.config?.scale) || 2;
    const maxSide = clamp(Math.round((Number(n.config?.max_side) || 2560) / 16) * 16, 512, 3840);
    const winRaw = Math.max(5, Number(n.config?.window) || 21);
    const win = clamp(Math.round((winRaw - 1) / 4) * 4 + 1, 5, 61);
    const es = this.edgesInto(n.id, 'media');
    let dimLine = `Target scale ${sc}× (max output side ${maxSide} px, ${win}-frame temporal batch).`;
    if (es.length) {
      const A = this.g.nodes.find((x) => x.id === es[0].from.node);
      const wIn = Number(A?.config?.width) || 0;
      const hIn = Number(A?.config?.height) || 0;
      if (wIn > 0 && hIn > 0) {
        const r16 = (v) => Math.max(16, Math.round(v / 16) * 16);
        let ow = r16(wIn * sc), oh = r16(hIn * sc);
        if (Math.max(ow, oh) > maxSide) { const ratio = maxSide / Math.max(ow, oh); ow = r16(ow * ratio); oh = r16(oh * ratio); }
        dimLine = `≈ ${wIn}×${hIn} → ${ow}×${oh} (${sc}×, ${win}-frame batch).`;
      }
    }
    return `<div class="pp-info"><b>SeedVR2-7B restoration / upscaling</b><p class="pp-vplan">${esc(dimLine)}</p><small class="muted">One-step diffusion restoration for videos and still pictures. Output dimensions snap to multiples of 16; temporal batches snap to 4n+1.</small></div>`;
  }
  // Wan-Animate-2: what the chosen mode does with each input (mirrors planWanJob in the gateway's executors.mjs)
  wanInfoHTML(n) {
    const c = n.config || {};
    const mode = WAN_MODE_INFO[c.mode] ? c.mode : 'i2v';
    const M = WAN_MODE_INFO[mode];
    const isControl = mode.startsWith('control');
    const funRef = isControl && c.fun_ref === true;
    const nImg = this.edgesInto(n.id, 'image').length;
    const hasVid = this.edgesInto(n.id, 'video').length > 0;
    const hasFun = this.edgesInto(n.id, 'funref').length > 0;
    const frames = clamp(Math.ceil((clamp(Math.round(Number(c.frames) || 49), 5, 121) - 1) / 4) * 4 + 1, 5, 121);
    const fps = clamp(Math.round(Number(c.fps) || 16), 8, 30);
    const w = clamp(Math.round((Number(c.width) || 832) / 16) * 16, 256, 1280);
    const h = clamp(Math.round((Number(c.height) || 480) / 16) * 16, 256, 1280);
    const ctl = mode === 'control_pose' ? 'pose' : (['canny', 'pose', 'raw'].includes(c.control) ? c.control : 'canny');
    const ctlLabel = { canny: 'canny edges', pose: 'pose skeleton (SDPose)', raw: 'as-is' }[ctl] || ctl;
    const row = (ok, need, text) => `<li class="${need && !ok ? 'pp-wmiss' : ''}">${need ? (ok ? '✓' : '✗') : (ok ? '•' : '○')} ${text}</li>`;
    const items = [row(true, true, 'Prompt: the look and the scene')];
    if (mode === 'i2v') {
      items.push(row(nImg > 0, true, 'Images #1: the character (identity)' + (nImg > 1 ? '; #2: scene/style' : '')));
      items.push(row(hasVid, false, hasVid ? 'Video: its performance (face, body, hands) is transferred' : 'Video (optional): without one, motion is prompt-driven and subtle (use a short direct action prompt; for strong motion link a driving video or try Video · Local)'));
    } else if (mode === 'v2v') {
      items.push(row(hasVid, true, 'Video: the motion'));
      items.push(row(nImg > 0, false, nImg > 0 ? 'Images #1: the restyled first frame = the new look' : 'Images #1 (optional, best results): a restyled version of the video\'s first frame, e.g. from an image node. Without it the video\'s own first frame is the reference and the prompt changes the look only a little'));
    } else if (isControl) {
      items.push(row(hasVid, true, `Video → control signal: ${esc(ctlLabel)}`));
      if (mode === 'control_images') items.push(row(nImg > 0, true, 'Images #1: the character' + (nImg > 1 ? '; #2: scene/style' : ' (#2 optional: scene/style)')));
      if (funRef) items.push(row(hasFun || nImg > 0, true, `Fun-ref: the opening frame is pinned to ${hasFun ? 'the Fun-ref image' : 'Images #1'}${mode !== 'control_images' ? ' (it also sets the look)' : ''}`));
    }
    const ignored = [];
    if (mode === 't2v' && (nImg || hasVid)) ignored.push('Images and Video');
    if ((mode === 'control' || mode === 'control_pose') && !funRef && nImg) ignored.push('Images');
    if (hasFun && !funRef) ignored.push('Fun-ref image (turn on 5a. Fun-ref)');
    if (ignored.length) items.push(`<li class="muted">○ ignored in this mode: ${esc(ignored.join(', '))}</li>`);
    return `<div class="pp-info pp-wan"><b>Wan-Animate-2 · ${esc(M.label)}</b><p class="pp-vplan">${esc(M.what)} → ${w}×${h}, ${frames} frames (~${((frames - 1) / fps).toFixed(1)} s at ${fps} fps), silent.</p><ul class="pp-wlist">${items.join('')}</ul><small class="muted">Frames snap to 4n+1 (max 121). For good motion transfer, frame the character image the way the video starts.</small></div>`;
  }
  refreshWanInfo(n) {
    const info = this.$.insp.querySelector('.pp-info.pp-wan');
    if (!info) return;
    const tmp = document.createElement('div');
    tmp.innerHTML = this.wanInfoHTML(n);
    if (tmp.firstElementChild) info.replaceWith(tmp.firstElementChild);
  }
  flitoInfoHTML(n) {
    const c = n.config || {};
    const mesh = c.mesh !== false;
    const rembg = c.rembg !== false;
    const ply = c.keep_splat === true || !mesh;
    const zUp = c.z_up === true;
    const outs = [mesh ? 'vertex-coloured .glb mesh' : null, '518×518 cut-out preview', ply ? 'Gaussian splat .ply (~150 MB)' : null].filter(Boolean).join(' + ');
    return `<div class="pp-info pp-flito"><b>Apple FLiTo · photo → 3D</b><p class="pp-vplan">Outputs: ${esc(outs)} (${zUp ? 'Z-up' : 'glTF Y-up'}).</p><small class="muted">${rembg ? 'Background removal on (12–26 s on CPU; instant if PNG already has alpha).' : 'Background removal off (expects a pre-cut-out image).'} First run loads the model (~100 s cold); warm runs take 7–17 s. Server auto-starts on :7861 and unloads after 5 idle minutes.</small></div>`;
  }
  blip3dInfoHTML(n) {
    const c = n.config || {};
    const fast = c.fast === true;
    const geomOnly = !fast && c.geometry_only === true;
    const rembg = c.rembg !== false;
    const rembgModel = c.rembg_model === 'u2net' ? 'U²-Net (MIT)' : 'BRIA RMBG-2.0';
    const texSize = Number(c.texture_size) || 2048;
    const dec = Math.round((Number(c.decimation) || 200000) / 1000);
    const keepShape = !geomOnly && c.keep_shape === true;
    const nImg = this.edgesInto(n.id, 'image').length;
    const hasPrompt = this.edgesInto(n.id, 'prompt').length > 0 || String(c.prompt ?? '').trim().length > 0;
    const modeTitle = fast ? '512³ fast cascade' : (geomOnly ? '1024³ geometry-only' : '1024³ PBR quality');
    const eta = fast ? '~4–8 min' : '~15–21 min';
    const row = (ok, need, text) => `<li class="${need && !ok ? 'pp-wmiss' : ''}">${need ? (ok ? '✓' : '✗') : (ok ? '•' : '○')} ${text}</li>`;
    const items = [];
    if (nImg > 0) {
      const used = Math.min(nImg, 4);
      items.push(row(true, true, used === 1
        ? 'Single-image mode: 1 photo → PBR 3D model'
        : `Multi-view mode: ${used} unposed photos of the same object fused into one 3D model (any angles, any order)`));
      if (nImg > 4) items.push(`<li class="muted">○ ${nImg - 4} extra image${nImg - 4 > 1 ? 's' : ''} ignored (max 4 views)</li>`);
      if (hasPrompt) items.push('<li class="muted">○ Text prompt ignored when images are connected</li>');
    } else if (hasPrompt) {
      items.push(row(true, true, 'Text-to-3D mode: generating from text prompt'));
    } else {
      items.push(row(false, true, 'Connect 1–4 photos of one object to Images, or type a Text prompt'));
    }
    const outs = [
      geomOnly ? 'untextured 1024³ shape .glb' : `PBR .glb (${texSize}² colour/metallic/roughness, ~${dec}k faces)`,
      nImg > 0 ? `${Math.min(nImg, 4)} cut-out preview${Math.min(nImg, 4) > 1 ? 's' : ''}` : null,
      keepShape ? 'raw shape .glb (~100–250 MB)' : null,
    ].filter(Boolean).join(' + ');
    items.push(row(true, false, `Outputs: ${esc(outs)}`));
    if (nImg > 0) {
      items.push(row(true, false, rembg ? `Background removal on (${esc(rembgModel)}; instant if PNGs already have alpha)` : 'Background removal off (--no-rembg; expects pre-cut transparent images)'));
    }
    return `<div class="pp-info pp-blip3d"><b>Salesforce BLIP-3D · ${esc(modeTitle)}</b><p class="pp-vplan">Expected time: ${eta} on this PC · runs one at a time (unloads idle local models to fit GPU).</p><ul class="pp-wlist">${items.join('')}</ul><small class="muted">Tip: use FLiTo for ~10 s single-photo previews; use BLIP-3D for 2–4 views or realistic PBR materials. Non-commercial licence (CC BY-NC 4.0).</small></div>`;
  }
  async paintInspResult() {
    const n = this.g.nodes.find((x) => x.id === this.sel.node);
    const box = this.$.insp.querySelector('.pp-res'); if (!n || !box) return;
    const r = this.run && this.run.graphId === this.g.id ? this.run : null;
    let st = r?.nodes?.[n.id];
    if (!st) {
      const cached = this.cachedOf(n);
      if (cached) {
        const sig = JSON.stringify(['cache', n.id, !!n.frozen, !!cached.stale, cached.at, cached.outputs]);
        if (box._sig === sig) return; box._sig = sig;
        this.disposeViewers();
        const head = `<p class="pp-rs st-done"><b>${n.frozen ? (cached.stale ? '❄ Frozen · last output (out of date — unfreeze to regenerate)' : '❄ Frozen · cached output') : 'Last cached output'}</b>${cached.note ? ` · ${esc(cached.note)}` : ''}</p>`;
        const outs = Object.entries(cached.outputs).map(([k, v]) => `<div class="pp-out"><small class="muted">${esc(k)}</small>${[v].flat().map((x) => valueHTML(x, false)).join('')}</div>`).join('');
        box.innerHTML = head + outs;
        for (const img of box.querySelectorAll('img[data-src]')) this.loadBlob(img.dataset.src).then((u) => { if (u) { img.src = u; img.classList.remove('loading'); } });
        return;
      }
      box.innerHTML = `<p class="muted sm">${n.frozen ? '❄ Frozen and never generated: Run skips it and makes no artifact. Unfreeze it to generate.' : 'Run the pipeline to see this node\'s output here.'}</p>`;
      box._sig = '';
      return;
    }
    // events carry clipped text; fetch the full run once it has finished
    const clipped = Object.values(st.outputs || {}).flat().some((v) => v?.type === 'text' && v.length > v.text.length);
    if (clipped && !RUN_LIVE.has(r.status)) {
      let full = this.fullRuns.get(r.id);
      if (!full) { try { full = (await this.client.hub(`/pipelines/runs/${r.id}`)).run; this.fullRuns.set(r.id, full); } catch { full = null; } }
      if (full?.nodes?.[n.id]) st = full.nodes[n.id];
    }
    const sig = JSON.stringify([n.id, st.status, st.progress, st.error, st.note, st.outputs]);
    if (box._sig === sig) return; box._sig = sig;
    this.disposeViewers();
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
    if (t.matches('[data-freeze]') && committed) { this.toggleFreeze(n.id); return; }
    if (t.matches('[data-cap]') && committed) return this.changeCap(n, t.value);
    if (t.matches('[data-att]')) { if (committed && t.files?.[0]) this.attach(n, t.files[0]); return; }
    if (t.matches('[data-segdur]')) {
      // one per-clip seconds box changed: rewrite the whole "durations" list (kept as text, one entry per clip)
      const segs = this.edgesInto(n.id, 'image').length - 1; if (segs < 1) return;
      const cur = splitClipDurs(n.config.durations, segs);
      cur[Number(t.dataset.segdur)] = t.value.trim();
      const s = cur.every((v) => v === '') ? '' : cur.join(', ');
      if (s) n.config.durations = s; else delete n.config.durations;
      const fld = this.$.insp.querySelector('[data-cfg="durations"]'); if (fld) fld.value = s;
      this.refreshVideoInfo(n);
      this.problems.delete(n.id);
      this.markDirty();
      clearTimeout(this._ir); this._ir = setTimeout(() => this.render(), committed ? 0 : 250);
      return;
    }
    const key = t.dataset.cfg; if (!key) return;
    if (n.cap === 'local.video' && key === 'durations') {
      // typed list → keep the per-clip boxes in step without repainting (so focus stays put)
      const boxes = [...this.$.insp.querySelectorAll('[data-segdur]')];
      const vals = splitClipDurs(t.value, boxes.length);
      boxes.forEach((b, i) => { if (b !== document.activeElement) b.value = vals[i]; });
    }
    const prevVal = n.config[key];
    if (t.type === 'checkbox') { if (!committed) return; n.config[key] = t.checked; }
    else if (t.type === 'number') { if (t.value === '') delete n.config[key]; else n.config[key] = Number(t.value); }
    else n.config[key] = t.value;
    if (n.cap === 'local.video' && key === 'model' && committed) {
      const prevProf = this.videoProfileOf(prevVal || 'local-video');
      const nextProf = this.videoProfileOf(n.config.model || 'local-video');
      const curW = n.config.width ?? prevProf.defaultSize[0];
      const curH = n.config.height ?? prevProf.defaultSize[1];
      if (curW === prevProf.defaultSize[0] && curH === prevProf.defaultSize[1]) {
        n.config.width = nextProf.defaultSize[0];
        n.config.height = nextProf.defaultSize[1];
      }
      const curF = n.config.video_frames ?? prevProf.defaultFrames;
      if (curF === prevProf.defaultFrames && nextProf.defaultFrames) {
        n.config.video_frames = nextProf.defaultFrames;
      }
      if (nextProf.fixedFps) n.config.fps = nextProf.fixedFps;
      // steps follow the model's default (fast HyperFlow = 4) unless the user picked something else
      if (nextProf.steps) {
        const prevSteps = String(prevProf.defaultSteps || 6);
        const curS = n.config.steps === undefined ? prevSteps : String(n.config.steps);
        if (curS === prevSteps) n.config.steps = String(nextProf.defaultSteps || 6);
      }
    }
    this.problems.delete(n.id);
    this.markDirty();
    clearTimeout(this._ir); this._ir = setTimeout(() => this.render(), committed ? 0 : 250);
    const cap = this.capOf(n);
    const showIfKeys = new Set((cap?.config || []).flatMap((f) => (f.showIf ? Object.keys(f.showIf) : [])));
    if (n.cap === 'local.video' && ['duration', 'video_frames', 'fps', 'multi_frame_mode', 'model', 'steps', 'durations'].includes(key)) {
      if (!committed || key === 'durations') this.refreshVideoInfo(n);
    } else if (n.cap === 'local.wan' && key === 'fun_ref') {
      this.paintInsp(); // the guide and the image role labels both depend on it
    } else if (n.cap === 'local.wan' && ['frames', 'fps', 'width', 'height'].includes(key)) {
      if (!committed) this.refreshWanInfo(n);
    } else if (n.cap === 'local.upscale' && ['scale', 'max_side', 'window'].includes(key)) {
      const info = this.$.insp.querySelector('.pp-info');
      if (info && !committed) {
        const tmp = document.createElement('div');
        tmp.innerHTML = this.upscaleInfoHTML(n);
        if (tmp.firstElementChild) info.replaceWith(tmp.firstElementChild);
      }
    } else if (n.cap === 'local.flito' && ['rembg', 'mesh', 'keep_splat', 'z_up'].includes(key)) {
      const info = this.$.insp.querySelector('.pp-info.pp-flito');
      if (info) {
        const tmp = document.createElement('div');
        tmp.innerHTML = this.flitoInfoHTML(n);
        if (tmp.firstElementChild) info.replaceWith(tmp.firstElementChild);
      }
    } else if (n.cap === 'local.blip3d') {
      if (key === 'fast' && n.config.fast === true && n.config.geometry_only === true) n.config.geometry_only = false;
      if (['fast', 'geometry_only', 'rembg', 'rembg_model', 'texture_size', 'decimation', 'keep_shape', 'prompt'].includes(key)) {
        const info = this.$.insp.querySelector('.pp-info.pp-blip3d');
        if (info) {
          const tmp = document.createElement('div');
          tmp.innerHTML = this.blip3dInfoHTML(n);
          if (tmp.firstElementChild) info.replaceWith(tmp.firstElementChild);
        }
      }
    }
    if (committed && (t.tagName === 'SELECT' || showIfKeys.has(key))) this.paintInsp();
  }
  // the stem cell becomes another capability: keep what still fits, drop links to ports that no longer exist
  changeCap(n, capId) {
    const c = this.caps.get(capId); if (!c || capId === n.cap) return;
    const keep = new Set([...(c.config || []).map((f) => f.key), ...(c.inputs || []).filter((p) => p.inline).map((p) => p.key)]);
    n.config = Object.fromEntries(Object.entries(n.config || {}).filter(([k]) => keep.has(k)));
    const oldCap = this.capOf(n);
    if (!n.label || n.label === oldCap?.name) n.label = '';
    n.cap = capId;
    delete this.cache[n.id];
    const before = this.g.edges.length;
    const seenSingle = new Set();
    this.g.edges = this.g.edges.filter((e) => {
      if (e.to.node === n.id) {
        const pi = c.inputs?.find((p) => p.key === e.to.port);
        const A = this.g.nodes.find((x) => x.id === e.from.node);
        const to = this.capOf(A)?.outputs?.find((p) => p.key === e.from.port)?.type;
        if (!pi || !canConnect(to, pi.type)) return false;
        if (!pi.multi) { if (seenSingle.has(pi.key)) return false; seenSingle.add(pi.key); }
        return true;
      }
      if (e.from.node === n.id) { const po = c.outputs?.find((p) => p.key === e.from.port); const B = this.g.nodes.find((x) => x.id === e.to.node); const ti = this.capOf(B)?.inputs?.find((p) => p.key === e.to.port)?.type; return po && canConnect(po.type, ti); }
      return true;
    });
    const dropped = before - this.g.edges.length;
    if (dropped) toast(`${dropped} link${dropped > 1 ? 's' : ''} no longer fit${dropped > 1 ? '' : 's'} and ${dropped > 1 ? 'were' : 'was'} removed`);
    this.markDirty(); this.render(); this.paintInsp();
  }

  // the node's memory need: from the running / last run, else from the last plan (validate)
  memHTML(n) {
    const r = this.run && this.run.graphId === this.g.id ? this.run : null;
    const d = r?.nodes?.[n.id]?.demand || this.plan?.nodes?.[n.id];
    if (!d || (!d.gpu && !d.ram && !Object.keys(d.slots || {}).length)) return '';
    const gb = (mb) => (mb >= 1000 ? `${(mb / 1000).toFixed(1)} GB` : `${Math.round(mb)} MB`);
    const what = d.gpu ? `about ${gb(d.gpu)} of GPU memory` : d.kind === 'cloud' ? 'a cloud CLI slot' : `about ${gb(d.ram)} of RAM`;
    return `<p class="pp-mem" title="The hub runs nodes side by side only when their memory fits, and unloads idle models to make room">▦ Needs ${what}${d.why ? ` · ${esc(d.why)}` : ''}</p>`;
  }
  // ❄ freeze / unfreeze: a frozen node never generates on Run. It serves its last output; one that was never
  // generated is skipped with no artifact (and holds back the nodes that need it). On a node that is part of a box
  // selection, the toggle applies to the whole selection.
  toggleFreeze(id) {
    const n = this.g.nodes.find((x) => x.id === id); if (!n) return;
    const ids = this.msel.size > 1 && this.msel.has(id) ? [...this.msel] : [id];
    this.setFrozen(ids, n.frozen !== true);
  }
  setFrozen(ids, on) {
    const ns = this.g.nodes.filter((n) => ids.includes(n.id) && !!n.frozen !== !!on);
    if (!ns.length) return;
    for (const n of ns) { if (on) n.frozen = true; else delete n.frozen; }
    this.markDirty(); this.render(); this.paintInsp();
    const nm = (n) => `"${n.label || this.capOf(n)?.name || 'Node'}"`;
    if (!on) { toast(ns.length === 1 ? `Unfroze ${nm(ns[0])} — Run will generate it` : `Unfroze ${ns.length} nodes — Run will generate them`); return; }
    const empty = ns.filter((n) => !this.cachedOf(n)).length;
    if (ns.length === 1) toast(empty ? `Frozen ${nm(ns[0])} — it has no output yet, so Run will skip it (and the nodes that need it)` : `Frozen ${nm(ns[0])} — Run will keep its last output`);
    else toast(`Froze ${ns.length} nodes${empty ? ` — ${empty} ${empty === 1 ? 'has' : 'have'} no output yet and will be skipped on Run` : ' — Run will keep their last outputs'}`);
  }
  // 🔒 / 🔓 on a Local LLM node: terminal access for that node only (it also needs Local unlocked in the top bar)
  async toggleLock(id) {
    const n = this.g.nodes.find((x) => x.id === id); if (!n || n.cap !== 'local.chat') return;
    if (n.config.terminal !== true) {
      const ok = await confirmBox(`Unlock "${n.label || 'Local LLM'}"? While it runs, this node may run PowerShell commands and read, write and edit files on the home PC to do its job. It also needs Local unlocked in the top bar.`, 'Unlock node', true);
      if (!ok) return;
      n.config.terminal = true;
      if (!this.settings()?.localEdit) toast('Node unlocked. Local is still locked in the top bar, so this node will refuse to run until you unlock Local.');
    } else n.config.terminal = false;
    this.problems.delete(n.id);
    this.markDirty(); this.render(); if (this.sel.node === id) this.paintInsp();
  }
  // upload a file from this device as the node's attachment (an artifact on the hub)
  async attach(n, file) {
    if (!file) return;
    if (file.size > MAX_UPLOAD) { toast(`${file.name} is ${(file.size / 1048576).toFixed(0)} MB; attachments can be up to ${MAX_UPLOAD / 1048576} MB`, 'bad'); return; }
    const st = this.sel.node === n.id ? this.$.insp.querySelector('.pp-attst') : null;
    if (st) st.textContent = `Uploading ${file.name}…`;
    this.setStatus(`Uploading ${file.name} (${(file.size / 1048576).toFixed(1)} MB)…`);
    try {
      const j = await this.client.uploadPipelineAttachment(file);
      const a = j.attachment;
      n.config.artifact = { id: a.id, name: a.name, mime: a.mime, size: a.size, kind: a.kind };
      if (!n.label || n.label === 'File / attachment' || n.label === 'File') n.label = clip(a.name.replace(/\.[^.]+$/, ''), 40);
      this.problems.delete(n.id);
      this.markDirty(); this.render(); if (this.sel.node === n.id) this.paintInsp();
      this.setStatus(`Attached ${a.name} (saved in Artifacts)`, 'ok');
    } catch (e) {
      if (st) st.textContent = '';
      this.setStatus(`Upload failed: ${e.message}`, 'bad'); toast(`Upload failed: ${e.message}`, 'bad');
    }
  }
  // files dropped on the canvas: one attachment node each
  async dropFiles(files, cx, cy) {
    if (!this.caps.get('io.file')) { toast('The inventory has not loaded yet', 'bad'); return; }
    const p = this.toWorld(cx, cy);
    for (const [i, file] of files.slice(0, 8).entries()) {
      const n = this.addNode({ cap: 'io.file', name: clip(file.name.replace(/\.[^.]+$/, ''), 40) }, { x: p.x - W / 2 + i * 30, y: p.y - 30 + i * 40 });
      if (n) await this.attach(n, file);
    }
  }
  // an attachment or artifact dragged from the hub's side panel (or tapped via "+ Graph" on mobile)
  async dropHubAttachment(item, cx, cy) {
    const p = cx != null && cy != null ? this.toWorld(cx, cy) : null;
    return this.addHubAttachment(item, p ? { x: p.x - W / 2, y: p.y - 30 } : null);
  }
  async addHubAttachment(item, pos = null) {
    if (!item) return null;
    if (!this.inv) await this.loadInventory();
    let p = pos;
    if (!p) {
      const r = this.$.canvas.getBoundingClientRect();
      const mid = r.width ? this.toWorld(r.left + r.width / 2, r.top + r.height / 2) : { x: 180, y: 140 };
      const k = this.g.nodes.length;
      p = { x: mid.x - W / 2 + ((k % 4) - 1.5) * 28, y: mid.y - 40 + ((k % 3) - 1) * 28 };
    }
    if (item.source === 'text') {
      if (!this.caps.get('io.text')) { toast('The inventory has not loaded yet', 'bad'); return null; }
      const n = this.addNode({ cap: 'io.text', name: cleanAttLabel(item.name, 'Text'), config: { text: String(item.text || '') } }, p);
      if (n) toast(`Added "${n.label}" to the pipeline`);
      return n;
    }
    if (!this.caps.get('io.file')) { toast('The inventory has not loaded yet', 'bad'); return null; }
    let att = null;
    if (item.source === 'artifact' && item.id) {
      att = { id: item.id, name: item.name || 'attachment', mime: item.mime || '', size: item.size ?? null, kind: kindOfAtt(item.name || item.path, item.mime, item.kind) };
    } else if (item.path) {
      this.setStatus(`Adding ${item.name || 'attachment'}…`);
      try {
        const j = await this.client.hub('/pipelines/attachments/ref', { method: 'POST', body: { path: item.path, name: item.name || '' } });
        const a = j.attachment;
        att = { id: a.id, name: a.name, mime: a.mime || '', size: a.size ?? null, kind: kindOfAtt(a.name || a.path, a.mime, a.kind) };
      } catch (e) {
        this.setStatus(`Could not add attachment: ${e.message}`, 'bad');
        toast(`Could not add attachment: ${e.message}`, 'bad');
        return null;
      }
    } else {
      toast('That item has no file to attach', 'bad');
      return null;
    }
    const label = cleanAttLabel(att.name, att.kind === 'image' ? 'Image' : att.kind === 'audio' ? 'Audio' : att.kind === 'video' ? 'Video' : 'File');
    const n = this.addNode({ cap: 'io.file', name: label, config: { artifact: att } }, p);
    if (n) {
      this.setStatus(`Added ${att.name} to pipeline`, 'ok');
      toast(`Added "${att.name}" to the pipeline`);
    }
    return n;
  }
  // what the GPU / RAM manager sees right now
  async showResources() {
    let s;
    try { s = (await this.client.hub('/pipelines/resources')).resources; } catch (e) { toast(e.status === 404 ? 'The gateway has no resource manager yet: restart it to load the new version.' : e.message, 'bad'); return; }
    const gb = (mb) => (mb == null ? '?' : mb >= 1000 ? `${(mb / 1000).toFixed(1)} GB` : `${Math.round(mb)} MB`);
    const ago2 = (t) => (t ? `${ago(t)} ago` : '');
    const rows = (list, f) => list.map(f).join('') || '<tr><td class="muted">none</td></tr>';
    modal('GPU & memory for pipelines', `<div class="pp-inv">
      <p class="sm">GPU budget <b>${gb(s.pools?.gpu)}</b> of the ${gb(s.totalGpuMB)} carve-out${s.measured ? ` · in use now <b>${gb(s.measured.dedicatedMB)}</b>` : ''} · free RAM ${gb(s.freeRamMB)}${s.online ? '' : ' · <span class="pp-no">model server offline</span>'}</p>
      <p class="muted sm">Nodes run side by side only when their memory fits the budget; idle local models are unloaded (cheapest first) to make room, never while Local is answering, and Local's chat model is loaded again after the run.</p>
      <h4>Loaded local models</h4><table>${rows(s.resident || [], (m) => `<tr><td><b>${esc(m.model)}</b></td><td class="muted">${esc(m.state)}</td><td>${gb(m.gpuMB)}</td></tr>`)}</table>
      <h4>Running nodes</h4><table>${rows(s.leases || [], (l) => `<tr><td><b>${esc(l.label)}</b></td><td class="muted">${esc(l.kind)}${l.models?.length ? ` · ${esc(l.models.join(', '))}` : ''}</td><td>${l.gpu ? gb(l.gpu) : '—'}</td></tr>`)}</table>
      <h4>Waiting</h4><table>${rows(s.waiting || [], (w) => `<tr><td><b>${esc(w.label)}</b></td><td class="muted">${esc(w.why || '…')}</td></tr>`)}</table>
      <h4>Recently unloaded to make room</h4><table>${rows(s.evicted || [], (x) => `<tr><td><b>${esc(x.model)}</b></td><td class="muted">for ${esc(x.for)} · ${ago2(x.at)}</td></tr>`)}</table>
    </div>`, { wide: true, actions: [{ label: 'Refresh', action: () => { setTimeout(() => this.showResources(), 0); } }, { label: 'Close', primary: true }] });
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
      <h4>Tools</h4><table>${row(R.flito?.available, 'Apple FLiTo (photo → 3D)', R.flito?.url || R.flito?.serverScript)}${row(R.blip3d?.available, 'Salesforce BLIP-3D (1–4 photos / text → PBR 3D)', R.blip3d?.script || R.blip3d?.cmd)}${row(R.music?.acestep?.available, 'ACE-Step 1.5 (music)', R.music?.acestep?.script)}${row(R.seedvr2?.available, 'SeedVR2-7B (upscaler)', R.seedvr2?.dit)}${row(R.forecast?.timesfm?.available, 'TimesFM 3.0 (forecasting)', R.forecast?.timesfm?.script)}${row(!!R.media?.ffmpeg, 'FFmpeg', R.media?.ffmpeg)}${row(!!R.media?.blender, 'Blender', R.media?.blender)}${row(!!R.media?.blenderMcp, 'Blender MCP', R.media?.blenderMcp?.note)}</table>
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
// the node picked a model/voice that was uninstalled (Hearth AI tray app › Storage): the label of that choice, else null
function goneChoice(n, c) {
  for (const f of c?.config || []) {
    const v = n.config?.[f.key]; if (v == null || v === '') continue;
    const o = (f.options || []).find((x) => typeof x === 'object' && x.value === v);
    if (o?.disabled) return String(o.label).replace(/ \(uninstalled\)$/, '');
  }
  return null;
}
function configSummary(n, c) {
  const bits = [];
  for (const f of c.config || []) {
    if (!['enum', 'number', 'boolean'].includes(f.type) || ['terminal', 'max_steps'].includes(f.key)) continue;
    const v = n.config?.[f.key] ?? f.default;
    if (v === undefined || v === '' || v === f.default) continue;
    if (f.type === 'boolean') { if (v) bits.push(f.label); continue; }
    const o = f.options?.find((x) => x.value === v);
    bits.push(`${f.label}: ${o ? clip(o.label, 26) : v}`);
  }
  if (n.cap === 'io.text' && n.config?.text) return clip(n.config.text, 90);
  if (n.cap === 'io.file') return n.config?.artifact?.name ? `📎 ${clip(n.config.artifact.name, 40)}` : n.config?.path ? clip(n.config.path, 60) : '';
  return bits.slice(0, 3).join(' · ');
}
// Chain-mode clip durations (mirrors parseChainDurations in gateway/hub/pipeline/executors.mjs).
// splitClipDurs: display values for the per-clip boxes, always `segs` strings long ('' = auto).
function splitClipDurs(raw, segs) {
  const text = String(raw ?? '').trim();
  const parts = text ? text.split(/[,;\n]/).map((s) => s.trim().replace(/s$/i, '').trim()) : [];
  if (parts.length > 1 && parts[parts.length - 1] === '') parts.pop();
  if (parts.length === 1 && parts[0] !== '') return Array(segs).fill(parts[0]);
  return Array.from({ length: segs }, (_, i) => parts[i] ?? '');
}
// clipDurPlan: { secs: [number|null] | null, error } with the same rules the backend enforces at run time
function clipDurPlan(raw, segs) {
  const text = String(raw ?? '').trim();
  if (!text) return { secs: null, error: '' };
  const parts = text.split(/[,;\n]/).map((s) => s.trim());
  if (parts.length > 1 && parts[parts.length - 1] === '') parts.pop();
  const secs = [];
  for (let i = 0; i < parts.length; i++) {
    if (parts[i] === '') { secs.push(null); continue; }
    const v = Number(parts[i].replace(/s$/i, '').trim());
    if (!Number.isFinite(v) || v <= 0) return { secs: null, error: `Clip durations: entry ${i + 1} ("${parts[i]}") is not a positive number of seconds.` };
    secs.push(v);
  }
  if (secs.length === 1 && secs[0] != null) return { secs: Array(segs).fill(secs[0]), error: '' };
  if (secs.length !== segs) return { secs: null, error: `Clip durations has ${secs.length} value${secs.length === 1 ? '' : 's'} but ${segs + 1} frames make ${segs} clips; the run will fail until they match.` };
  return { secs, error: '' };
}
function chainClipFrames(sec, prof, fps) {
  if (prof.family === 'ltx') return clamp(Math.round((Math.max(9, sec * fps + 1) - 1) / 8) * 8 + 1, 9, 257);
  const n = Math.max(prof.min, sec * fps + 1);
  return clamp(Math.round((n - prof.offset) / prof.step) * prof.step + prof.offset, prof.min, prof.max);
}
function fieldVisible(f, n, cap) {
  if (!f?.showIf) return true;
  const defs = Object.fromEntries((cap?.config || []).filter((x) => x.default !== undefined).map((x) => [x.key, x.default]));
  for (const [k, allowed] of Object.entries(f.showIf)) {
    const val = n.config?.[k] !== undefined ? n.config[k] : defs[k];
    const list = Array.isArray(allowed) ? allowed : [allowed];
    if (!list.includes(val) && !list.includes(String(val))) return false;
  }
  return true;
}
function fieldHTML(f, v) {
  const val = v ?? f.default ?? '';
  const help = f.help ? `<small class="muted">${esc(f.help)}</small>` : '';
  if (f.type === 'attachment') {
    const a = v && typeof v === 'object' && v.id ? v : null;
    const cur = a ? `<div class="pp-attc"><div class="pp-attp">${valueHTML({ type: a.kind || 'file', artifactId: a.id, name: a.name, size: a.size }, false)}</div><span class="muted sm">📎 ${esc(a.name)}${a.size ? ` · ${(a.size / 1048576).toFixed(1)} MB` : ''}</span> <button type="button" class="linkbtn" data-pp="att-clear">Remove</button></div>` : '';
    return `<div class="pp-f pp-att"><label>${esc(f.label)}</label>${cur}<label class="btn sm pp-attb">📎 ${a ? 'Replace' : 'Attach from this device'}<input type="file" data-att accept="${ATTACH_ACCEPT}"></label><span class="pp-attst muted sm"></span>${help}</div>`;
  }
  if (f.type === 'enum') {
    const opts = (f.options || []).map((o) => (typeof o === 'string' ? { value: o, label: o } : o));
    if (val !== '' && !opts.some((o) => o.value === val)) opts.unshift({ value: val, label: `${val} (not installed)`, disabled: true });
    // an uninstalled choice (Hearth AI tray app › Storage) is greyed out; if this node picked one, say so under it
    const gone = opts.find((o) => o.disabled && o.value === val);
    const goneNote = gone ? `<small class="pp-gone">${esc(String(gone.label).replace(/ \((uninstalled|not installed)\)$/, ''))} is ${/not installed\)$/.test(gone.label) ? 'not installed' : 'uninstalled'} on the home PC; pick another.</small>` : '';
    return `<div class="pp-f"><label>${esc(f.label)}</label><select data-cfg="${esc(f.key)}"${gone ? ' class="gone"' : ''}>${opts.map((o) => `<option value="${esc(o.value)}"${o.value === val ? ' selected' : ''}${o.disabled ? ' disabled' : ''}>${esc(o.label)}</option>`).join('')}</select>${goneNote}${help}</div>`;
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
  const name = v.name || '';
  const is3d = is3dModel(name || v.path, v.mime);
  const kind = is3d ? '3d' : (v.type || 'file');
  // Open + Download for every file result (a video's buttons sit outside .pp-media, which Play replaces with the player)
  const acts = `<button type="button" class="linkbtn" data-pp="open-art" data-src="${esc(src)}" data-kind="${esc(kind)}" data-name="${esc(name)}">Open</button> <button type="button" class="linkbtn" data-pp="dl-art" data-src="${esc(src)}" data-name="${esc(name)}">⬇ Download</button>`;
  if (v.type === 'image') return `<img class="pp-img loading" data-src="${esc(src)}" alt="${esc(name || 'picture')}">${small ? '' : acts}`;
  if (is3d) {
    if (small) return `<button type="button" class="pp-file pp-mchip pp-3dchip" data-pp="open-art" data-src="${esc(src)}" data-kind="3d" data-name="${esc(name)}" title="Open 3D viewer for ${esc(name || 'model')}">⬡ ${esc(clip(name, 34))}</button>`;
    return `<div class="pp-media pp-media-3d" data-src="${esc(src)}" data-kind="3d"><button type="button" class="btn sm" data-pp="load-media">⬡ View 3D model</button> <span class="muted sm">${esc(name)}${v.size ? ` · ${(v.size / 1048576).toFixed(1)} MB` : ''}</span></div><div class="pp-macts">${acts}</div>`;
  }
  if (v.type === 'audio' || v.type === 'video') {
    if (small) return `<button type="button" class="pp-file pp-mchip" data-pp="open-art" data-src="${esc(src)}" data-kind="${esc(v.type)}" data-name="${esc(name)}" title="Open ${esc(name || v.type)}">${v.type === 'video' ? '▶' : '♪'} ${esc(clip(name, 34))}</button>`;
    return `<div class="pp-media" data-src="${esc(src)}" data-kind="${v.type}"><button type="button" class="btn sm" data-pp="load-media">${v.type === 'video' ? '▶ Play video' : '♪ Play audio'}</button> <span class="muted sm">${esc(name)}${v.size ? ` · ${(v.size / 1048576).toFixed(1)} MB` : ''}</span></div><div class="pp-macts">${acts}</div>`;
  }
  return `<span class="pp-file">▤ ${esc(clip(name, 34))}</span>${small ? '' : ` ${acts}`}`;
}
// a node card's outputs: when the node made a video, its first/last-frame stills (chaining helpers, still on the ports and
// in the inspector) stay off the card, so the source-like first frame is never mistaken for the result
function cardOutsHTML(outputs) {
  const ents = Object.entries(outputs || {});
  const hasVideo = ents.some(([, v]) => [v].flat().some((x) => x?.type === 'video'));
  return ents.filter(([k]) => !(hasVideo && (k === 'first_frame' || k === 'last_frame')))
    .map(([, v]) => [v].flat().map((x) => valueHTML(x, true)).join('')).join('');
}
