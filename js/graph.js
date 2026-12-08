// Blender-style node editor: pan/zoom, sockets, noodles, frames, folding, knife, add menu, minimap.
import { propertyCosts, NODE_TYPES, TYPES, CATS, ADD_MENU, canConnect, periodShort } from './model.js';
import { socketsOf, socketDef } from './engine.js';
import { uid, esc, clamp, money, PERIODS, num, monthLabel } from './util.js';
import { h, showMenu, showPop, closePop, toast } from './ui.js';
import { acctOptions, defaultAccount, mainAccount } from './inspector.js';
import { hasBattery } from './timeline.js';

const HEAD = 26, ROW = 22, TOP = 4;
export const FRAME_TINTS = { blue: '#3b5a80', green: '#3d6b48', purple: '#5f4a80', orange: '#806040', red: '#7a3e3e', gray: '#555' };
const NOTE_TINTS = { yellow: '#e9d98a', blue: '#9cc3e6', green: '#a9d6a0', pink: '#ecb0c8', gray: '#cfcfcf' };

// 'custom:manager' = the Custom node with its Property manager template
function typeInfo(t) { const [base, k] = t.split(':'); const T = NODE_TYPES[base]; if (!k) return T; const tp = T?.templates?.find((x) => x.key === k); return tp ? { ...T, label: `${tp.label}`, desc: `${tp.desc}. A Custom node you can change.` } : null; }
export function makeNode(type, x, y, extra = {}) {
  const T = NODE_TYPES[type];
  const n = { id: uid(), type, title: T.label, x: Math.round(x), y: Math.round(y), w: T.w || 220, collapsed: false, data: T.defaults() };
  if (type === 'frame') { n.h = 260; n.title = 'Frame'; }
  return Object.assign(n, extra, { data: { ...n.data, ...(extra.data || {}) } });
}

export class GraphEditor {
  constructor(app, root) {
    this.app = app; this.root = root; this.store = app.store;
    this.viewKey = app.space && app.space !== (app.defaultSpace || 'household') ? `hearth:view:${app.space}` : 'hearth:view'; // pan/zoom remembered per session
    this.view = JSON.parse(localStorage.getItem(this.viewKey) || 'null') || { x: 80, y: 60, z: 0.85 };
    this.els = new Map(); this.frameEls = new Map(); this.sig = new Map();
    root.innerHTML = `
      <div class="world"><div class="frames"></div><svg class="wires" width="1" height="1"></svg><div class="nodes"></div></div>
      <svg class="overlay"></svg>
      <div class="gtools">
        <button data-t="add" title="Add node (Shift+A)">＋ Add</button>
        <button data-t="fit" title="Frame all (Home)">⤢</button>
        <span class="xgrp"><button data-t="explode" title="Explode / compact (E)">✷ Explode</button><button data-t="explodeOpts" title="Exploded view options">▾</button></span>
        <button data-t="style" title="Link style">∿</button>
        <button data-t="links" title="Show links: all / selected only">⇄</button>
        <button data-t="fold" title="Fold / unfold links going into Dashboard">⇥</button>
        <button data-t="knife" title="Knife: cut links (or Ctrl + right-drag)">✂</button>
        <button data-t="wheel" title="Mouse wheel: zoom or pan">🖱</button>
        <button data-t="help" title="Shortcuts">?</button>
      </div>
      <canvas class="minimap" width="200" height="130"></canvas>
      <div class="gempty hidden"></div>`;
    this.world = root.querySelector('.world'); this.wires = root.querySelector('.wires'); this.nodesEl = root.querySelector('.nodes');
    this.framesEl = root.querySelector('.frames'); this.overlay = root.querySelector('.overlay'); this.mini = root.querySelector('.minimap');
    this.bind(); this.applyView();
  }
  get s() { return this.app.settings; }

  // ------------------------------------------------------------ view
  applyView() {
    const { x, y, z } = this.view;
    this.world.style.transform = `translate(${x}px,${y}px) scale(${z})`;
    this.root.style.setProperty('--gx', `${x}px`); this.root.style.setProperty('--gy', `${y}px`); this.root.style.setProperty('--gs', `${24 * z}px`);
    this.root.classList.toggle('far', z < 0.28);
    clearTimeout(this._vt); this._vt = setTimeout(() => localStorage.setItem(this.viewKey, JSON.stringify(this.view)), 300);
    this.drawMini();
  }
  toWorld(cx, cy) { const r = this.root.getBoundingClientRect(); return { x: (cx - r.left - this.view.x) / this.view.z, y: (cy - r.top - this.view.y) / this.view.z }; }
  zoomAt(cx, cy, f) {
    const r = this.root.getBoundingClientRect(); const p = this.toWorld(cx, cy);
    this.view.z = clamp(this.view.z * f, 0.15, 2.5);
    this.view.x = cx - r.left - p.x * this.view.z; this.view.y = cy - r.top - p.y * this.view.z; this.applyView();
  }
  fit(ids) {
    const ns = [...this.store.nodes.values()].filter((n) => (!ids || ids.has(n.id)) && this.visible(n)); if (!ns.length) return;
    const bb = ns.reduce((b, n) => { const r = this.rect(n); return { x0: Math.min(b.x0, r.x), y0: Math.min(b.y0, r.y), x1: Math.max(b.x1, r.x + r.w), y1: Math.max(b.y1, r.y + r.h) }; }, { x0: 1e9, y0: 1e9, x1: -1e9, y1: -1e9 });
    const R = this.root.getBoundingClientRect(); const pad = 60;
    const z = clamp(Math.min((R.width - pad * 2) / (bb.x1 - bb.x0 || 1), (R.height - pad * 2) / (bb.y1 - bb.y0 || 1)), 0.2, 1.2);
    this.view = { z, x: (R.width - (bb.x1 - bb.x0) * z) / 2 - bb.x0 * z, y: (R.height - (bb.y1 - bb.y0) * z) / 2 - bb.y0 * z };
    this.applyView();
  }
  centerOn(id) { const n = this.store.node(id); if (!n) return; const R = this.root.getBoundingClientRect(); const r = this.rect(n); this.view.x = R.width / 2 - (r.x + r.w / 2) * this.view.z; this.view.y = R.height / 2 - (r.y + Math.min(r.h, 200) / 2) * this.view.z; this.applyView(); this.flash(id); }
  flash(id) { const el = this.els.get(id); if (!el) return; el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash'); }

  // ------------------------------------------------------------ explode (view-only, per device)
  // k = 0 compact (stored positions) … 1 exploded. "spread" scales the saved layout around its
  // centre (node sizes stay fixed, so gaps grow); "flow" lays nodes out left→right by data flow.
  get exStyle() { return this.s.explodeStyle || 'spread'; }
  get exAmount() { return this.s.explodeAmount || 1.8; }
  get flowOn() { return this.exStyle === 'flow' && this.k > 0; }
  scaleNow() { return 1 + (this.exAmount - 1) * (this.k || 0); }
  centre() {
    const ns = [...this.store.nodes.values()].filter((n) => NODE_TYPES[n.type]); if (!ns.length) return { x: 0, y: 0 };
    return { x: ns.reduce((s, n) => s + n.x, 0) / ns.length, y: ns.reduce((s, n) => s + n.y, 0) / ns.length };
  }
  target(n) {
    if (this.exStyle === 'flow') return this.flow?.get(n.id) || { x: n.x, y: n.y };
    const C = this.C, s = this.exAmount; return { x: C.x + (n.x - C.x) * s, y: C.y + (n.y - C.y) * s };
  }
  px(n) { const k = this.k || 0; if (!k) return { x: n.x, y: n.y }; const t = this.target(n); return { x: n.x + (t.x - n.x) * k, y: n.y + (t.y - n.y) * k }; }
  toLayout(p) { const k = this.k || 0; if (!k || !this.C) return p; const S = this.scaleNow(); return { x: Math.round(this.C.x + (p.x - this.C.x) / S), y: Math.round(this.C.y + (p.y - this.C.y) / S) }; }
  toggleExplode(on = !this.s.explode) {
    this.s.explode = on; this.app.saveSettings();
    this.root.querySelector('[data-t=explode]')?.classList.toggle('on', on);
    if (on) { this.C = this.centre(); if (this.exStyle === 'flow') this.computeFlow(); }
    const R = this.root.getBoundingClientRect(); const anchor = this.toLayout(this.toWorld(R.left + R.width / 2, R.top + R.height / 2));
    const from = this.k || 0, to = on ? 1 : 0, t0 = performance.now(), dur = 380;
    cancelAnimationFrame(this._anim);
    const step = (now) => {
      const t = Math.min(1, (now - t0) / dur); const e = t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
      this.k = from + (to - from) * e;
      if (this.exStyle !== 'flow' && this.C) { const S = this.scaleNow(); const p = { x: this.C.x + (anchor.x - this.C.x) * S, y: this.C.y + (anchor.y - this.C.y) * S }; this.view.x = R.width / 2 - p.x * this.view.z; this.view.y = R.height / 2 - p.y * this.view.z; this.applyView(); }
      this.relayout();
      if (t < 1) this._anim = requestAnimationFrame(step); else { this.render(); if (this.exStyle === 'flow') this.fit(); }
    };
    this._anim = requestAnimationFrame(step);
    toast(on ? (this.exStyle === 'flow' ? 'Exploded: arranged by data flow (view only — your layout is untouched)' : `Exploded ×${this.exAmount} — press E to go back`) : 'Compact view');
  }
  relayout() {
    for (const n of this.store.nodes.values()) if (n.type !== 'frame' && this.els.get(n.id)) { this.place(n); this.els.get(n.id).style.display = this.visible(n) ? '' : 'none'; }
    this.renderFrames(this.app.selection); this.renderWires(); this.drawMini();
  }
  explodeOptions(x, y) {
    const el = h(`<div class="xpop"><div class="ep-h">Exploded view</div>
      <label class="xr"><input type="radio" name="xs" value="spread" ${this.exStyle === 'spread' ? 'checked' : ''}><span><b>Spread</b><small>Your layout with more room between nodes. Moving nodes here still saves.</small></span></label>
      <label class="xr"><input type="radio" name="xs" value="flow" ${this.exStyle === 'flow' ? 'checked' : ''}><span><b>Flow</b><small>Re-arranged left→right by what feeds what, to untangle links. View only.</small></span></label>
      <label class="xr"><input type="checkbox" name="xu" ${this.s.explodeUnfold !== false ? 'checked' : ''}><span><b>Show folded links</b><small>Draw links you folded (like the ones into the Dashboard) as full wires while exploded.</small></span></label>
      <label class="xa">Spread amount <input type="range" min="1.2" max="3.5" step="0.1" value="${this.exAmount}"><b>×${this.exAmount}</b></label>
      <button class="btn sm primary block">${this.s.explode ? 'Back to compact (E)' : 'Explode (E)'}</button></div>`);
    el.addEventListener('change', (e) => {
      if (e.target.name === 'xu') { this.s.explodeUnfold = e.target.checked; this.app.saveSettings(); this.renderWires(); return; }
      if (e.target.name === 'xs') { this.s.explodeStyle = e.target.value; this.app.saveSettings(); if (this.s.explode) { this.C = this.centre(); if (this.exStyle === 'flow') this.computeFlow(); this.relayout(); this.fit(); } }
    });
    el.addEventListener('input', (e) => { if (e.target.type === 'range') { this.s.explodeAmount = +e.target.value; el.querySelector('.xa b').textContent = `×${this.s.explodeAmount}`; this.app.saveSettings(); if (this.s.explode && this.exStyle === 'spread') this.relayout(); } });
    el.querySelector('.btn').onclick = () => { closePop(); this.toggleExplode(); };
    showPop(x, y, el);
  }
  // layered layout: column = longest path from sources; order by barycentre sweeps
  computeFlow() {
    const ns = [...this.store.nodes.values()].filter((n) => NODE_TYPES[n.type] && n.type !== 'frame' && n.type !== 'note');
    const ids = new Set(ns.map((n) => n.id));
    const es = [...this.store.edges.values()].filter((e) => ids.has(e.from.n) && ids.has(e.to.n) && e.from.n !== e.to.n);
    const preds = new Map(), succ = new Map();
    for (const e of es) { (preds.get(e.to.n) || preds.set(e.to.n, []).get(e.to.n)).push(e.from.n); (succ.get(e.from.n) || succ.set(e.from.n, []).get(e.from.n)).push(e.to.n); }
    // column = longest path from sources, but never left of the node's natural stage
    // (lists → logs → budget sheets → plans/assets → dashboard) so peers line up
    const FLOOR = { categories: 0, ledger: 1, sheetfeed: 1, person: 2, points: 2, goal: 3, trip: 3, property: 3, business: 3, checklist: 3, dashboard: 4 };
    const RANK = { person: 0, goal: 1, trip: 2, points: 2, property: 3, business: 4, checklist: 5 };
    const byId = new Map(ns.map((n) => [n.id, n]));
    const layer = new Map(), busy = new Set();
    const L = (id) => { if (layer.has(id)) return layer.get(id); if (busy.has(id)) return 0; busy.add(id); let l = FLOOR[byId.get(id).type] ?? 0; for (const p of preds.get(id) || []) l = Math.max(l, L(p) + 1); busy.delete(id); layer.set(id, l); return l; };
    ns.forEach((n) => L(n.id));
    // helper sources without a natural stage (Value, Date, Math…) sit right next to their first consumer
    for (const n of ns) if (FLOOR[n.type] === undefined && !(preds.get(n.id) || []).length && (succ.get(n.id) || []).length) layer.set(n.id, Math.max(0, Math.min(...succ.get(n.id).map((x) => layer.get(x))) - 1));
    const cols = []; for (const n of ns) (cols[layer.get(n.id)] ||= []).push(n);
    for (let i = 0; i < cols.length; i++) cols[i] ||= [];
    cols.forEach((c) => c.sort((a, b) => a.y - b.y || a.x - b.x));
    const pos = new Map(); const idx = () => cols.forEach((c) => c.forEach((n, i) => pos.set(n.id, (i + 0.5) / c.length)));
    idx();
    for (let it = 0; it < 8; it++) {
      const down = it % 2 === 0; const order = cols.map((_, i) => i); if (!down) order.reverse();
      for (const li of order) {
        const c = cols[li]; const bc = new Map();
        for (const n of c) { const nb = (down ? preds.get(n.id) : succ.get(n.id)) || []; const o = nb.filter((x) => layer.get(x) !== li); bc.set(n.id, o.length ? o.reduce((s, x) => s + pos.get(x), 0) / o.length : pos.get(n.id)); }
        c.sort((a, b) => bc.get(a.id) - bc.get(b.id)); c.forEach((n, i) => pos.set(n.id, (i + 0.5) / c.length));
      }
    }
    const C = this.C || this.centre(); const GX = 170, GY = 46; const flow = new Map();
    const H = (n) => (n.type === 'reroute' ? 16 : n.collapsed ? HEAD : this.els.get(n.id)?.offsetHeight || 140);
    // very tall columns (e.g. every goal/trip feeding the dashboard) wrap into side-by-side sub-columns
    const heights = cols.map((c) => c.reduce((s, n) => s + H(n) + GY, -GY)).sort((a, b) => b - a);
    const maxH = Math.max(1500, heights[1] || 0);
    let x = Math.min(...ns.map((n) => n.x), 0);
    for (const c of cols) {
      if (!c.length) continue; const w = Math.max(...c.map((n) => (n.type === 'reroute' ? 16 : n.w)));
      const total = c.reduce((s, n) => s + H(n) + GY, -GY);
      const parts = total > maxH * 1.15 ? Math.ceil(total / maxH) : 1; const per = total / parts;
      if (parts > 1) c.sort((a, b) => (RANK[a.type] ?? 9) - (RANK[b.type] ?? 9)); // keep kinds together when a column wraps
      const subs = [[]]; let acc = 0;
      for (const n of c) { if (acc > 0 && acc + H(n) > per + 40 && subs.length < parts) { subs.push([]); acc = 0; } subs[subs.length - 1].push(n); acc += H(n) + GY; }
      for (const sc of subs) {
        const th = sc.reduce((s, n) => s + H(n) + GY, -GY); let y = C.y - th / 2;
        for (const n of sc) { flow.set(n.id, n.type === 'reroute' ? { x: x + w / 2, y: y + 8 } : { x, y }); y += H(n) + GY; }
        x += w + (sc === subs[subs.length - 1] ? GX : 80);
      }
    }
    const notes = [...this.store.nodes.values()].filter((n) => n.type === 'note'); let ny = C.y - 200;
    for (const n of notes) { flow.set(n.id, { x, y: ny }); ny += H(n) + GY; }
    this.flow = flow; this._flowSig = this.flowSig();
  }
  flowSig() { return `${this.store.nodes.size}|${this.store.edges.size}`; }

  // ------------------------------------------------------------ geometry
  frameOf(n) { return n.frame ? this.store.node(n.frame) : null; }
  hiddenByFrame(n) { if (this.flowOn) return false; const f = this.frameOf(n); return !!(f && f.data?.collapsed); }
  visible(n) { return !!NODE_TYPES[n.type] && !(this.flowOn && n.type === 'frame') && !this.hiddenByFrame(n); }
  connectedKeys(n) { const s = new Set(); for (const e of this.store.edges.values()) { if (e.from.n === n.id) s.add(`out:${e.from.s}`); if (e.to.n === n.id) s.add(`in:${e.to.s}`); } return s; }
  rows(n) {
    const { inputs, outputs } = socketsOf(n); let rows = [...outputs.map((s) => ({ ...s, side: 'out' })), ...inputs.map((s) => ({ ...s, side: 'in' }))];
    if (n.hideUnused) { const c = this.connectedKeys(n); rows = rows.filter((r) => c.has(`${r.side}:${r.k}`)); }
    return rows;
  }
  rect(n, compact = false) {
    const p = compact ? { x: n.x, y: n.y } : this.px(n);
    if (n.type === 'frame') {
      const S = compact || this.exStyle === 'flow' ? 1 : this.scaleNow();
      return n.data?.collapsed ? { x: p.x, y: p.y, w: Math.min(n.w, 240), h: HEAD + 8 } : { x: p.x, y: p.y, w: n.w * S, h: (n.h || 200) * S };
    }
    if (n.type === 'reroute') return { x: p.x - 8, y: p.y - 8, w: 16, h: 16 };
    const el = this.els.get(n.id); const hh = el?.offsetHeight || 120;
    return { x: p.x, y: p.y, w: n.w, h: n.collapsed ? HEAD : hh };
  }
  sockPos(n, side, k) {
    const f = this.frameOf(n);
    if (f && f.data?.collapsed && !this.flowOn) { const r = this.rect(f); return { x: side === 'out' ? r.x + r.w : r.x, y: r.y + r.h / 2, folded: true }; }
    const p = this.px(n);
    if (n.type === 'reroute') return { x: p.x, y: p.y };
    if (n.collapsed) return { x: side === 'out' ? p.x + n.w : p.x, y: p.y + HEAD / 2 };
    const i = this.rows(n).findIndex((r) => r.side === side && r.k === k);
    return { x: side === 'out' ? p.x + n.w : p.x, y: p.y + HEAD + TOP + Math.max(0, i) * ROW + ROW / 2 };
  }
  // off: parallel links between the same two sockets bow apart so each keeps its own label
  path(a, b, off = 0) {
    const st = this.s.linkStyle || 'curve';
    if (off && st === 'curve') { const dx = Math.max(40, Math.abs(b.x - a.x) * 0.5); const o = off * 1.6; return `M${a.x},${a.y} C${a.x + dx},${a.y + o} ${b.x - dx},${b.y + o} ${b.x},${b.y}`; }
    if (st === 'straight') return `M${a.x},${a.y} L${b.x},${b.y}`;
    if (st === 'step') { const mx = a.x + Math.max(20, (b.x - a.x) / 2); return `M${a.x},${a.y} H${mx} V${b.y} H${b.x}`; }
    const dx = Math.max(40, Math.abs(b.x - a.x) * 0.5);
    return `M${a.x},${a.y} C${a.x + dx},${a.y} ${b.x - dx},${b.y} ${b.x},${b.y}`;
  }
  mid(a, b, off = 0) {
    const st = this.s.linkStyle || 'curve';
    if (st !== 'curve') return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 + off };
    if (off) { const m = this.mid(a, b); return { x: m.x, y: m.y + off * 1.2 }; }
    const dx = Math.max(40, Math.abs(b.x - a.x) * 0.5); const t = 0.5, u = 0.5;
    const p1 = { x: a.x + dx, y: a.y }, p2 = { x: b.x - dx, y: b.y };
    return { x: u ** 3 * a.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t ** 3 * b.x, y: u ** 3 * a.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t ** 3 * b.y };
  }

  // ------------------------------------------------------------ render
  render() {
    if (this.k === undefined) { this.k = this.s.explode ? 1 : 0; if (this.k) { this.C = this.centre(); this._needFlow = this.exStyle === 'flow'; } this.root.querySelector('[data-t=explode]')?.classList.toggle('on', !!this.s.explode); }
    if (this.flowOn && !this._flowDrag && this._flowSig !== this.flowSig()) this._needFlow = true;
    const res = this.app.result?.results; const sel = this.app.selection;
    const pres = this.presenceMap();
    const seen = new Set();
    for (const n of this.store.nodes.values()) {
      if (n.type === 'frame' || !NODE_TYPES[n.type]) continue;
      seen.add(n.id);
      let el = this.els.get(n.id);
      if (!el) { el = document.createElement('div'); el.dataset.id = n.id; this.nodesEl.append(el); this.els.set(n.id, el); }
      const r = res?.get(n.id);
      const sig = JSON.stringify([n.title, n.type, n.w, n.collapsed, n.hideUnused, n.muted, n.data?.tint, n.type === 'note' ? n.data?.text : '', r?.preview, r?.status, r?.flags?.length, this.app.commentCount(n.id), pres.get(n.id), n.hideUnused ? [...this.connectedKeys(n)] : 0]);
      if (this.sig.get(n.id) !== sig) { this.sig.set(n.id, sig); el.innerHTML = this.nodeHTML(n, r, pres.get(n.id)); }
      el.className = `node t-${n.type} st-${r?.status || 'idle'}${sel.has(n.id) ? ' sel' : ''}${n.collapsed ? ' collapsed' : ''}${n.muted ? ' muted' : ''}${pres.get(n.id) ? ' other' : ''}`;
      if (pres.get(n.id)) el.style.setProperty('--pc', pres.get(n.id).color);
      el.style.display = this.visible(n) ? '' : 'none';
      this.place(n);
    }
    for (const [id, el] of this.els) if (!seen.has(id)) { el.remove(); this.els.delete(id); this.sig.delete(id); }
    if (this._needFlow) { this._needFlow = false; this.computeFlow(); for (const n of this.store.nodes.values()) if (n.type !== 'frame' && this.els.get(n.id)) { this.place(n); this.els.get(n.id).style.display = this.visible(n) ? '' : 'none'; } }
    this.root.classList.toggle('flowview', this.flowOn);
    this.renderFrames(sel);
    this.renderWires();
    this.drawMini();
    const empty = this.root.querySelector('.gempty'); const any = [...this.store.nodes.values()].some((n) => NODE_TYPES[n.type]);
    empty.classList.toggle('hidden', any);
    if (!any) empty.innerHTML = `<div><b>Empty graph.</b><br>Press <kbd>Shift</kbd>+<kbd>A</kbd> or right-click to add a node — or use <b>Workspace → Import Excel</b> / <b>Load demo</b>.</div>`;
  }
  place(n) {
    const el = this.els.get(n.id); if (!el) return;
    const p = this.px(n);
    if (n.type === 'reroute') { el.style.transform = `translate(${p.x - 8}px,${p.y - 8}px)`; return; }
    el.style.transform = `translate(${p.x}px,${p.y}px)`; el.style.width = `${n.w}px`;
    if (n.frame) el.style.setProperty('--ft', FRAME_TINTS[this.store.node(n.frame)?.data?.tint] || 'transparent');
  }
  presenceMap() {
    const m = new Map(); for (const p of this.store.presence.values()) for (const id of p.selected || []) m.set(id, { name: p.name, color: p.color }); return m;
  }
  nodeHTML(n, r, pres) {
    const T = NODE_TYPES[n.type];
    if (n.type === 'reroute') { const t = n._inType || 'any'; return `<i class="sock rr" data-sock="in:in" style="--sc:${TYPES[t]?.color}"></i><i class="sock rr out" data-sock="out:out" style="--sc:${TYPES[t]?.color}"></i>`; }
    if (n.type === 'note') return `<div class="note-body" style="--nt:${NOTE_TINTS[n.data?.tint] || NOTE_TINTS.yellow}"><div class="nh note-h"><span class="nh-title">${esc(n.title)}</span>${this.badges(n, r, pres)}</div><div class="note-text">${esc(n.data?.text || '').replace(/\n/g, '<br>')}</div><div class="rs" title="Resize"></div></div>`;
    const flags = (r?.flags || []).filter((f) => f.sev !== 'info').length;
    let html = `<div class="nh" style="--hc:${CATS[T.cat] || '#555'}"><button class="nh-tog" data-act="collapse" title="Collapse (H)">${n.collapsed ? '▸' : '▾'}</button><span class="nh-title" title="${esc(T.label)}">${esc(n.title)}</span>${flags ? `<span class="nflag ${r.status}">${flags}</span>` : ''}${this.badges(n, r, pres)}</div>`;
    if (n.collapsed) {
      const { inputs, outputs } = socketsOf(n);
      if (inputs.length) html += `<i class="sock cin" data-sock="in:${inputs[0].k}" style="--sc:#888"></i>`;
      if (outputs.length) html += `<i class="sock cout" data-sock="out:${outputs[0].k}" style="--sc:#888"></i>`;
      return html;
    }
    html += '<div class="nb">';
    const conn = this.connectedKeys(n);
    for (const s of this.rows(n)) {
      const t = s.t === 'any' && n.type === 'reroute' ? n._inType : s.t; const c = TYPES[t]?.color || '#999';
      const shape = s.t === 'flow' ? ' dia' : s.multi ? ' multi' : '';
      html += s.side === 'out'
        ? `<div class="srow out"><span>${esc(s.label)}</span><i class="sock${shape}${conn.has(`out:${s.k}`) ? ' on' : ''}" data-sock="out:${s.k}" style="--sc:${c}" title="${esc(TYPES[s.t]?.label)}"></i></div>`
        : `<div class="srow in"><i class="sock${shape}${conn.has(`in:${s.k}`) ? ' on' : ''}" data-sock="in:${s.k}" style="--sc:${c}" title="${esc(TYPES[s.t]?.label)}${s.multi ? ' (many)' : ''}"></i><span>${esc(s.label)}</span></div>`;
    }
    html += `<div class="prev">${(r?.preview || []).map((p) => this.prevHTML(p)).join('')}</div></div><div class="rs" title="Resize"></div>`;
    return html;
  }
  badges(n, r, pres) {
    const c = this.app.commentCount(n.id);
    const tl = n.data?.tl?.on ? this.app.timeline?.statusOf(n.id) : null;
    const tlb = tl ? `<button class="nbadge tlb st-${tl.state}" data-act="timeline" title="On the timeline — ${esc(tl.verdict)}"><svg viewBox="0 0 14 8" width="13" height="8"><rect x=".6" y=".6" width="11" height="6.8" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.2"/><rect x="12" y="2.6" width="1.4" height="2.8" rx=".5" fill="currentColor"/><rect x="2" y="2" width="${tl.state === 'starving' ? 2 : tl.state === 'draining' || tl.state === 'unsupplied' ? 5 : 8}" height="4" rx=".6" fill="currentColor"/></svg></button>` : '';
    return `${tlb}${c ? `<button class="nbadge cm" data-act="comments" title="${c} open note(s)">💬${c}</button>` : ''}${pres ? `<span class="nbadge pr" style="--pc:${pres.color}" title="${esc(pres.name)} is looking at this">${esc(pres.name[0])}</span>` : ''}`;
  }
  prevHTML(p) {
    if (p.chips) return `<div class="pchips">${p.chips.map((c) => `<span>${esc(c)}</span>`).join('')}${p.more ? `<span class="more">+${p.more}</span>` : ''}</div>`;
    if (p.big != null) return `<div class="pbig">${esc(p.big)}</div>`;
    if (p.bar != null) return `<div class="pbar st-${p.state}"><i style="width:${clamp(p.bar * 100, 0, 100)}%"></i></div>`;
    if (p.chip) return `<div class="pchip ${p.cls || ''}">${esc(p.chip)}</div>`;
    return `<div class="pl"><span>${esc(p.l)}</span><b class="${p.c || ''}">${esc(p.v)}</b></div>`;
  }
  renderFrames(sel) {
    const seen = new Set();
    for (const f of this.store.nodes.values()) {
      if (f.type !== 'frame') continue; seen.add(f.id);
      let el = this.frameEls.get(f.id);
      if (!el) { el = document.createElement('div'); el.dataset.id = f.id; this.framesEl.append(el); this.frameEls.set(f.id, el); }
      const kids = [...this.store.nodes.values()].filter((n) => n.frame === f.id);
      const res = this.app.result?.results; const bad = kids.some((k) => res?.get(k.id)?.status === 'bad'), warn = kids.some((k) => res?.get(k.id)?.status === 'warn');
      const col = f.data?.collapsed; const r = this.rect(f);
      el.className = `frame${sel.has(f.id) ? ' sel' : ''}${col ? ' fcol' : ''}`;
      el.style.cssText = `transform:translate(${r.x}px,${r.y}px);width:${r.w}px;height:${r.h}px;--ft:${FRAME_TINTS[f.data?.tint] || FRAME_TINTS.blue}${this.exStyle === 'flow' && this.k ? `;opacity:${1 - this.k};pointer-events:${this.k > 0.5 ? 'none' : 'auto'}` : ''}`;
      const sig = JSON.stringify([f.title, col, kids.length, bad, warn]);
      if (el._sig !== sig) {
        el._sig = sig;
        el.innerHTML = `<div class="fh"><button class="nh-tog" data-act="fcollapse" title="Collapse frame">${col ? '▸' : '▾'}</button><span class="fh-title">${esc(f.title)}</span>${col ? `<span class="fcount">${kids.length} nodes</span>${bad ? '<span class="nflag bad">!</span>' : warn ? '<span class="nflag warn">!</span>' : ''}` : ''}</div>${col ? '' : '<div class="rs"></div>'}`;
      }
    }
    for (const [id, el] of this.frameEls) if (!seen.has(id)) { el.remove(); this.frameEls.delete(id); }
  }
  renderWires() {
    const nodes = this.store.nodes; const res = this.app.result; const sel = this.app.selection;
    const mode = this.s.linkMode || 'all';
    let out = ''; const bundled = new Map(); const labels = []; const foldIn = new Map();
    const par = new Map(); for (const e of this.store.edges.values()) { const k = `${e.from.n}.${e.from.s}>${e.to.n}.${e.to.s}`; (par.get(k) || par.set(k, []).get(k)).push(e.id); }
    const offOf = (e) => { const g = par.get(`${e.from.n}.${e.from.s}>${e.to.n}.${e.to.s}`); return g.length < 2 ? 0 : (g.indexOf(e.id) - (g.length - 1) / 2) * 26; };
    for (const e of this.store.edges.values()) {
      const a = nodes.get(e.from.n), b = nodes.get(e.to.n); if (!a || !b) continue;
      const fa = this.frameOf(a), fb = this.frameOf(b);
      if (fa && fb && fa.id === fb.id && fa.data?.collapsed) continue; // internal to collapsed frame
      const fs = socketDef(a, 'out', e.from.s); const t = a.type === 'reroute' ? a._inType : fs?.t;
      const color = TYPES[t]?.color || '#999';
      const p1 = this.sockPos(a, 'out', e.from.s), p2 = this.sockPos(b, 'in', e.to.s);
      const invalid = res?.invalid?.has(e.id); const isSel = this.app.selectedEdge === e.id;
      const touch = sel.has(a.id) || sel.has(b.id);
      if (mode === 'selected' && !touch && !isSel && t !== 'flow') continue;
      if (p1.folded || p2.folded) { const k = `${Math.round(p1.x)},${Math.round(p1.y)}>${Math.round(p2.x)},${Math.round(p2.y)}`; if (bundled.has(k)) { bundled.get(k).n++; continue; } bundled.set(k, { n: 1 }); }
      const cls = `w${invalid ? ' bad' : ''}${e.muted ? ' muted' : ''}${isSel ? ' sel' : ''}${t === 'flow' ? ' flow' : ''}${touch ? ' hot' : ''}`;
      if (e.folded && !(this.k > 0.5 && this.s.explodeUnfold !== false)) {
        const L = 34;
        out += `<g class="${cls}" data-edge="${e.id}"><path class="hit" d="M${p1.x},${p1.y} h${L}"/><path d="M${p1.x},${p1.y} h${L}" stroke="${color}"/><path class="hit" d="M${p2.x - L},${p2.y} h${L}"/><path d="M${p2.x - L},${p2.y} h${L}" stroke="${color}"/></g>`;
        labels.push(`<div class="ftag out" data-edge="${e.id}" style="transform:translate(${p1.x + L + 2}px,${p1.y}px);--sc:${color}">→ ${esc(b.title)}${t === 'flow' ? ` · ${esc(this.flowText(e))}` : ''}</div>`);
        const gk = `${Math.round(p2.x)},${Math.round(p2.y)}`; const g = foldIn.get(gk) || { p2, color, es: [] }; g.es.push({ e, a, t }); foldIn.set(gk, g);
        continue;
      }
      const off = offOf(e); const d = this.path(p1, p2, off);
      out += `<g class="${cls}" data-edge="${e.id}"><path class="hit" d="${d}"/><path d="${d}" stroke="${invalid ? '#e04848' : color}"/></g>`;
      if (t === 'flow') { const m = this.mid(p1, p2, off); labels.push(`<div class="flabel${isSel ? ' sel' : ''}" data-edge="${e.id}" style="transform:translate(${m.x}px,${m.y}px)">${esc(this.flowText(e))}</div>`); }
    }
    for (const { p2, color, es } of foldIn.values()) {
      const L = 34; const pos = `transform:translate(${p2.x - L - 2}px,${p2.y}px);--sc:${color}`;
      if (es.length === 1) { const { e, a, t } = es[0]; labels.push(`<div class="ftag in" data-edge="${e.id}" style="${pos}">${esc(a.title)}${t === 'flow' ? ` · ${esc(this.flowText(e))}` : ''} →</div>`); }
      else  labels.push(`<div class="ftag in grp" data-edge="${es[0].e.id}" data-edges="${es.map((x) => x.e.id).join(',')}" style="${pos}" title="${esc(es.map((x) => x.a.title).join('\n'))}">${es.length} folded links →</div>`);
    }
    for (const [k, v] of bundled) if (v.n > 1) { const [p1] = k.split('>'); const [x, y] = p1.split(',').map(Number); labels.push(`<div class="bcount" style="transform:translate(${x + 8}px,${y - 16}px)">×${v.n}</div>`); }
    if (this.drag?.kind === 'wire') { const w = this.drag; out += `<g class="w live"><path d="${w.side === 'out' ? this.path(w.p, w.cur) : this.path(w.cur, w.p)}" stroke="${w.color}"/></g>`; }
    this.wires.innerHTML = out;
    let lab = this.world.querySelector('.labels'); if (!lab) { lab = h('<div class="labels"></div>'); this.world.append(lab); }
    lab.innerHTML = labels.join('');
  }
  flowText(e) {
    const d = e.data || {}; const src = this.store.node(e.from.n); const acct = d.account ? src?.data?.balances?.[d.account]?.name : null;
    const dst = this.store.node(e.to.n); const into = dst?.type === 'person' ? (dst.data?.balances?.[d.toAccount]?.name || dst.data?.balances?.[mainAccount(dst)]?.name || '') : '';
    const from = src?.type === 'person' ? (acct ? ` · ${acct}${into ? ` → ${into}` : ''}` : ` · pick account${into ? ` → ${into}` : ''}`) : into ? ` · into ${into}` : '';
    const when = d.start && d.end ? ` · ${monthLabel(d.start)}–${monthLabel(d.end)}` : d.start ? ` · from ${monthLabel(d.start)}` : d.end ? ` · until ${monthLabel(d.end)}` : '';
    const dstN = this.store.node(e.to.n); const cost = d.for && dstN?.type === 'property' ? propertyCosts(dstN).find((c) => c.key === d.for) : null;
    if (cost) { const live = this.app.result?.flowsOut?.get(e.from.n)?.find((x) => x.edgeId === e.id); const amt = d.mode === 'remain' ? `rest ≈ ${money(live?.amount || 0)}${cost.period === 'once' ? ' once' : '/mo'}` : d.mode === 'match' ? (cost.period === 'once' ? `${money(cost.amount)} once` : `${money(cost.monthly)}/mo`) : `${money(num(d.amount))}${periodShort(d.period)}`; return `${amt}${from} · ${cost.name}${when}`; }
    if (d.mode === 'rest') { const f = this.app.result?.flowsOut?.get(e.from.n)?.find((x) => x.edgeId === e.id); return `what’s left${num(d.share) > 0 ? ` (${num(d.share)}%)` : ''} ≈ ${money(f?.monthly || 0)}/mo${from}${when}${d.label ? ` · ${d.label}` : ''}`; }
    return d.amount ? `${money(num(d.amount))}${periodShort(d.period)}${from}${when}${d.label ? ` · ${d.label}` : ''}` : `set amount${from}`;
  }

  drawMini() {
    const c = this.mini; if (!c) return; const g = c.getContext('2d'); const W = c.width, H = c.height; g.clearRect(0, 0, W, H);
    const ns = [...this.store.nodes.values()].filter((n) => this.visible(n)); if (!ns.length) { c.style.display = 'none'; return; } c.style.display = '';
    const rs = ns.map((n) => [n, this.rect(n)]);
    const R = this.root.getBoundingClientRect();
    const vw = { x: -this.view.x / this.view.z, y: -this.view.y / this.view.z, w: R.width / this.view.z, h: R.height / this.view.z };
    let x0 = Math.min(vw.x, ...rs.map(([, r]) => r.x)), y0 = Math.min(vw.y, ...rs.map(([, r]) => r.y)), x1 = Math.max(vw.x + vw.w, ...rs.map(([, r]) => r.x + r.w)), y1 = Math.max(vw.y + vw.h, ...rs.map(([, r]) => r.y + r.h));
    const sc = Math.min((W - 8) / (x1 - x0), (H - 8) / (y1 - y0)); this._mini = { x0, y0, sc };
    const st = getComputedStyle(document.documentElement);
    for (const [n, r] of rs) {
      const res = this.app.result?.results.get(n.id);
      g.fillStyle = n.type === 'frame' ? 'rgba(120,140,180,.18)' : res?.status === 'bad' ? '#d9534f' : res?.status === 'warn' ? '#e0a030' : st.getPropertyValue('--mini-node') || '#888';
      g.fillRect(4 + (r.x - x0) * sc, 4 + (r.y - y0) * sc, Math.max(2, r.w * sc), Math.max(2, r.h * sc));
    }
    g.strokeStyle = st.getPropertyValue('--accent') || '#4af'; g.lineWidth = 1.5; g.strokeRect(4 + (vw.x - x0) * sc, 4 + (vw.y - y0) * sc, vw.w * sc, vw.h * sc);
  }

  // ------------------------------------------------------------ interaction
  bind() {
    const root = this.root;
    root.addEventListener('contextmenu', (e) => e.preventDefault());
    root.addEventListener('wheel', (e) => {
      if (e.target.closest('.prev') && e.target.closest('.node')?.querySelector('.prev')?.scrollHeight > 300) return;
      e.preventDefault();
      if (e.ctrlKey || (this.s.wheel || 'zoom') === 'zoom' && !e.shiftKey) this.zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)));
      else { this.view.x -= e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX; this.view.y -= e.shiftKey && !e.deltaX ? 0 : e.deltaY; this.applyView(); }
    }, { passive: false });
    root.addEventListener('pointerdown', (e) => (e.pointerType && e.pointerType !== 'mouse' ? this.tDown(e) : this.down(e)));
    window.addEventListener('pointermove', (e) => (e.pointerType && e.pointerType !== 'mouse' ? this.tMove(e) : this.move(e)));
    window.addEventListener('pointerup', (e) => (e.pointerType && e.pointerType !== 'mouse' ? this.tUp(e) : this.up(e)));
    window.addEventListener('pointercancel', (e) => { if (e.pointerType && e.pointerType !== 'mouse') this.tUp(e, true); });
    root.addEventListener('dblclick', (e) => { if (Date.now() - (this._lastTouch || 0) < 800) return; this.dbl(e); });
    root.querySelector('.gtools').addEventListener('click', (e) => { const t = e.target.closest('button')?.dataset.t; if (t) this.tool(t, e); });
    this.mini.addEventListener('pointerdown', (e) => { e.stopPropagation(); this.miniGo(e); this.miniDrag = true; });
    window.addEventListener('pointerup', () => { this.miniDrag = false; });
    this.mini.addEventListener('pointermove', (e) => this.miniDrag && this.miniGo(e));
    root.addEventListener('pointermove', (e) => { this.lastMouse = { x: e.clientX, y: e.clientY }; });
    window.addEventListener('keydown', (e) => { if (e.code === 'Space' && !this.typing(e)) this.space = true; });
    window.addEventListener('keyup', (e) => { if (e.code === 'Space') this.space = false; });
    new ResizeObserver(() => this.drawMini()).observe(root);
  }
  typing(e) { const t = e.target; return t && (t.isContentEditable || /INPUT|TEXTAREA|SELECT/.test(t.tagName)); }
  miniGo(e) { const m = this._mini; if (!m) return; const r = this.mini.getBoundingClientRect(); const R = this.root.getBoundingClientRect(); const wx = (e.clientX - r.left - 4) / m.sc + m.x0, wy = (e.clientY - r.top - 4) / m.sc + m.y0; this.view.x = R.width / 2 - wx * this.view.z; this.view.y = R.height / 2 - wy * this.view.z; this.applyView(); }

  tool(t, e) {
    const S = this.app.settings;
    if (t === 'add') { const r = e.target.getBoundingClientRect(); this.addMenu(r.left, r.bottom + 4); }
    if (t === 'fit') this.fit();
    if (t === 'explode') this.toggleExplode();
    if (t === 'explodeOpts') { const r = e.target.getBoundingClientRect(); this.explodeOptions(r.left, r.bottom + 4); }
    if (t === 'style') { S.linkStyle = { curve: 'straight', straight: 'step', step: 'curve' }[S.linkStyle || 'curve']; toast(`Link style: ${S.linkStyle}`); this.app.saveSettings(); this.renderWires(); }
    if (t === 'links') { S.linkMode = S.linkMode === 'selected' ? 'all' : 'selected'; toast(S.linkMode === 'all' ? 'Showing all links' : 'Showing links of selected nodes (money flows stay visible)'); this.app.saveSettings(); this.renderWires(); }
    if (t === 'fold') this.foldDash();
    if (t === 'knife') { this.knifeMode = !this.knifeMode; this.root.classList.toggle('knife', this.knifeMode); toast(this.knifeMode ? 'Knife: drag across links to cut them' : 'Knife off'); }
    if (t === 'wheel') { S.wheel = S.wheel === 'pan' ? 'zoom' : 'pan'; toast(S.wheel === 'pan' ? 'Wheel / trackpad pans · Ctrl+wheel or pinch zooms' : 'Wheel zooms · Shift+wheel pans'); this.app.saveSettings(); }
    if (t === 'help') this.app.showShortcuts();
  }
  foldDash() {
    const dashIds = new Set([...this.store.nodes.values()].filter((n) => n.type === 'dashboard').map((n) => n.id));
    const es = [...this.store.edges.values()].filter((e) => dashIds.has(e.to.n)); if (!es.length) return toast('Nothing is wired into a Dashboard yet');
    const fold = es.some((e) => !e.folded);
    this.store.batch(es.map((e) => ({ t: 'patch', col: 'edges', id: e.id, fields: { folded: fold } })), fold ? 'folded dashboard links' : 'unfolded dashboard links');
  }

  // fingers are imprecise: pick the socket whose centre is closest to the touch (within ~26px)
  nearestSock(x, y, side) {
    let best = null, bd = 26;
    for (const el of this.root.querySelectorAll('.node .sock')) {
      if (side && !el.dataset.sock?.startsWith(side)) continue;
      const r = el.getBoundingClientRect(); if (!r.width) continue;
      const d = Math.hypot(r.left + r.width / 2 - x, r.top + r.height / 2 - y); if (d < bd) { bd = d; best = el; }
    }
    return best;
  }
  hitSock(t) { if (!t) return null; const s = t.closest?.('[data-sock]'); if (!s) return null; const id = s.closest('.node')?.dataset.id; const [side, k] = s.dataset.sock.split(':'); return { n: id, side, k, el: s }; }

  // ------------------------------------------------------------ touch
  // one finger: drag nodes / sockets like a mouse, or pan on empty canvas · two fingers: pinch-zoom + pan
  // long-press: context menu (add node on empty space) · double-tap a node: open it in the Inspector
  tDown(e) {
    if (e.target.closest('.gtools,.minimap')) return;
    this._lastTouch = Date.now();
    (this.touches ||= new Map()).set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (!this._touchHint) { this._touchHint = localStorage.getItem('hearth:touchhint'); if (!this._touchHint) { this._touchHint = 1; localStorage.setItem('hearth:touchhint', 1); toast('Drag to pan · pinch to zoom · double-tap a node to edit · long-press for the menu'); } }
    if (this.touches.size === 2) {
      clearTimeout(this._lp);
      const d = this.drag; if (d?.kind === 'move' && d.moved) this.commitMove(d); else if (d?.kind === 'move') this.revertMove(d);
      if (d?.kind === 'wire') this.renderWires();
      const [a, b] = [...this.touches.values()];
      this.drag = { kind: 'pinch', d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, z0: this.view.z, m0: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, v0: { ...this.view } };
      return;
    }
    if (this.touches.size > 2) return;
    this._touchSock = e.target.closest('[data-act]') ? null : this.nearestSock(e.clientX, e.clientY);
    const onEmpty = !this._touchSock && !e.target.closest('.node,.frame,[data-edge],[data-sock],[data-act]');
    clearTimeout(this._lp);
    this._lpAt = { x: e.clientX, y: e.clientY, target: e.target, fired: false };
    this._lp = setTimeout(() => { // long-press = right-click
      if (!this._lpAt || this.touches.size !== 1) return; this._lpAt.fired = true;
      const d = this.drag; if (d?.kind === 'move') this.revertMove(d); this.drag = null;
      navigator.vibrate?.(15);
      this.context({ target: this._lpAt.target, clientX: this._lpAt.x, clientY: this._lpAt.y });
    }, 550);
    if (onEmpty) { this.app.closeFloating?.(); this.downAt = { x: e.clientX, y: e.clientY, t: Date.now() }; this.drag = { kind: 'pan', sx: e.clientX, sy: e.clientY, vx: this.view.x, vy: this.view.y, tap: true }; return; }
    this.down(e);
  }
  tMove(e) {
    if (!this.touches?.has(e.pointerId)) return;
    this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this._lpAt && Math.hypot(e.clientX - this._lpAt.x, e.clientY - this._lpAt.y) > 9) { clearTimeout(this._lp); this._lpAt = null; }
    const d = this.drag;
    if (d?.kind === 'pinch' && this.touches.size >= 2) {
      const [a, b] = [...this.touches.values()]; const R = this.root.getBoundingClientRect();
      const dist = Math.hypot(a.x - b.x, a.y - b.y) || 1, m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const z = clamp(d.z0 * dist / d.d0, 0.15, 2.5);
      const wx = (d.m0.x - R.left - d.v0.x) / d.v0.z, wy = (d.m0.y - R.top - d.v0.y) / d.v0.z; // world point under the starting midpoint
      this.view = { z, x: m.x - R.left - wx * z, y: m.y - R.top - wy * z }; this.applyView(); return;
    }
    if (d?.kind === 'pan' && d.tap && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) > 6) d.tap = false;
    this.move(e);
  }
  tUp(e, cancelled) {
    if (!this.touches?.has(e.pointerId)) return;
    this.touches.delete(e.pointerId); clearTimeout(this._lp);
    const lp = this._lpAt; this._lpAt = null;
    const d = this.drag;
    if (d?.kind === 'pinch') { if (!this.touches.size) this.drag = null; return; } // stay idle until all fingers lift
    if (lp?.fired) { this.drag = null; return; }
    if (cancelled) { if (d?.kind === 'move') this.revertMove(d); this.drag = null; this.renderWires(); return; }
    // taps: empty canvas clears selection; double-tap opens a node (or the add menu on empty space)
    const tapNode = e.target.closest?.('.node,.frame'); const now = Date.now();
    const isTap = d?.kind === 'pan' ? d.tap : d?.kind === 'move' && !d.moved;
    if (d?.kind === 'pan' && d.tap) this.app.select([]);
    if (isTap) {
      const id = tapNode?.dataset.id || '';
      if (this._tap && now - this._tap.t < 320 && this._tap.id === id && Math.hypot(e.clientX - this._tap.x, e.clientY - this._tap.y) < 30) {
        this._tap = null; this.drag = null;
        if (id) this.app.openInspector(id); else this.addMenu(e.clientX, e.clientY);
        return;
      }
      this._tap = { t: now, id, x: e.clientX, y: e.clientY };
    }
    this.up(e);
  }
  revertMove(d) { for (const [id, p] of d.start || []) { const n = this.store.node(id); if (n) { n.x = p.x; n.y = p.y; if (n.type !== 'frame') this.place(n); } } this.renderFrames(this.app.selection); this.renderWires(); }

  down(e) {
    if (e.target.closest('.gtools,.minimap')) return;
    this.app.closeFloating?.();
    const t = e.target; const w = this.toWorld(e.clientX, e.clientY);
    this.downAt = { x: e.clientX, y: e.clientY, t: Date.now() };
    // pan
    if (e.button === 1 || (e.button === 0 && (this.space || e.altKey))) { this.drag = { kind: 'pan', sx: e.clientX, sy: e.clientY, vx: this.view.x, vy: this.view.y }; this.root.setPointerCapture(e.pointerId); return; }
    // knife
    if ((e.button === 2 && (e.ctrlKey || e.metaKey)) || (e.button === 0 && this.knifeMode)) { this.drag = { kind: 'knife', pts: [{ x: e.clientX, y: e.clientY }] }; return; }
    if (e.button === 2) { this.drag = { kind: 'rclick' }; return; }
    if (e.button !== 0) return;
    // touch two-finger etc. ignored; buttons
    const act = t.closest('[data-act]');
    if (act) {
      const id = act.closest('[data-id]')?.dataset.id; const n = this.store.node(id); e.stopPropagation();
      if (act.dataset.act === 'collapse') this.store.patchNode(id, { collapsed: !n.collapsed }, n.collapsed ? `expanded ${n.title}` : `collapsed ${n.title}`, { quiet: true });
      if (act.dataset.act === 'fcollapse') this.store.patchNode(id, { 'data.collapsed': !n.data?.collapsed }, `${n.data?.collapsed ? 'expanded' : 'collapsed'} frame ${n.title}`);
      if (act.dataset.act === 'comments') this.app.openNotes(id);
      if (act.dataset.act === 'timeline') this.app.timeline.reveal(id);
      return;
    }
    // socket
    const sk = this.hitSock(this._touchSock || t); this._touchSock = null;
    if (sk) {
      const n = this.store.node(sk.n);
      if (sk.side === 'in') {
        const ex = [...this.store.edges.values()].filter((x) => x.to.n === sk.n && x.to.s === sk.k);
        if (ex.length) { // detach & re-drag from source (Blender)
          const last = ex[ex.length - 1]; const src = this.store.node(last.from.n);
          this.store.removeEdges([last.id], 'detached link');
          this.startWire(src, 'out', last.from.s, w, last); return;
        }
      }
      this.startWire(n, sk.side, sk.k, w); return;
    }
    // edge label / folded tag
    const lab = t.closest('[data-edge]');
    if (lab && lab.dataset.edges) {
      const ids = lab.dataset.edges.split(',');
      showMenu(e.clientX, e.clientY, [{ header: `${ids.length} folded links` }, ...ids.map((id) => { const ed = this.store.edges.get(id); const a = ed && this.store.node(ed.from.n); return a && { label: `Go to ${a.title}`, action: () => this.app.focusNode(a.id) }; }), { sep: true }, { label: 'Unfold all of these', action: () => this.store.batch(ids.map((id) => ({ t: 'patch', col: 'edges', id, fields: { folded: false } })), 'unfolded links') }]);
      return;
    }
    if (lab) { this.app.selectEdge(lab.dataset.edge); if (lab.classList.contains('flabel') || lab.classList.contains('ftag')) this.editEdge(lab.dataset.edge, e.clientX, e.clientY); return; }
    // resize handle
    if (t.classList.contains('rs')) {
      const id = t.closest('[data-id]').dataset.id; const n = this.store.node(id);
      this.drag = { kind: 'resize', id, sx: w.x, sy: w.y, w0: n.w, h0: n.h || 0 }; return;
    }
    // frame header
    const fr = t.closest('.frame');
    if (fr && t.closest('.fh')) {
      const id = fr.dataset.id; this.selectFor(id, e.shiftKey);
      const ids = new Set([...this.app.selection]); for (const n of this.store.nodes.values()) if (n.frame && ids.has(n.frame)) ids.add(n.id);
      this.startMove(ids, w); return;
    }
    // node
    const ne = t.closest('.node');
    if (ne) {
      const id = ne.dataset.id;
      this.selectFor(id, e.shiftKey || e.ctrlKey || e.metaKey);
      if (!this.app.selection.has(id)) return;
      const ids = new Set(this.app.selection); for (const n of this.store.nodes.values()) if (n.type !== 'frame' && n.frame && ids.has(n.frame)) ids.add(n.id);
      this.startMove(ids, w); return;
    }
    // wire click
    const wg = t.closest('g[data-edge]');
    if (wg) { this.app.selectEdge(wg.dataset.edge); return; }
    // empty: box select
    if (!e.shiftKey) { this.app.select([]); }
    this.drag = { kind: 'box', sx: e.clientX, sy: e.clientY, add: e.shiftKey, base: new Set(this.app.selection) };
  }
  selectFor(id, toggle) {
    const sel = this.app.selection;
    if (toggle) { const s = new Set(sel); s.has(id) ? s.delete(id) : s.add(id); this.app.select([...s]); }
    else if (!sel.has(id)) this.app.select([id]);
    else this.app.select([...sel], id);
  }
  startMove(ids, w) {
    const start = new Map(), fstart = new Map(); for (const id of ids) { const n = this.store.node(id); if (n) { start.set(id, { x: n.x, y: n.y }); if (this.flowOn) fstart.set(id, { ...this.px(n) }); } }
    this.drag = { kind: 'move', w0: w, start, fstart, moved: false };
  }
  startWire(n, side, k, w, old) {
    const def = socketDef(n, side, k); const t = n.type === 'reroute' ? n._inType || 'any' : def.t;
    this.drag = { kind: 'wire', n: n.id, side, k, t, p: this.sockPos(n, side, k), cur: w, color: TYPES[t]?.color || '#ccc', old };
    this.renderWires();
  }
  move(e) {
    const d = this.drag; if (!d) return;
    if (d.kind === 'pan') { this.view.x = d.vx + e.clientX - d.sx; this.view.y = d.vy + e.clientY - d.sy; this.applyView(); return; }
    const w = this.toWorld(e.clientX, e.clientY);
    if (d.kind === 'move') {
      const dx = w.x - d.w0.x, dy = w.y - d.w0.y; if (Math.abs(dx) + Math.abs(dy) > 2) d.moved = true;
      if (this.flowOn) { // flow view is temporary: nudge the view positions only
        this._flowDrag = true;
        for (const [id, p] of d.start) { const q = d.fstart.get(id); if (q) this.flow.set(id, { x: Math.round(q.x + dx), y: Math.round(q.y + dy) }); const n = this.store.node(id); if (n && n.type !== 'frame') this.place(n); }
        this.renderWires(); return;
      }
      const S = this.scaleNow();
      for (const [id, p] of d.start) { const n = this.store.node(id); if (!n) continue; n.x = Math.round(p.x + dx / S); n.y = Math.round(p.y + dy / S); if (n.type === 'frame') { const r = this.rect(n); const el = this.frameEls.get(id); if (el) el.style.transform = `translate(${r.x}px,${r.y}px)`; } else this.place(n); }
      this.renderWires(); return;
    }
    if (d.kind === 'resize') {
      const n = this.store.node(d.id); const S = n.type === 'frame' ? this.scaleNow() : 1; n.w = Math.max(n.type === 'frame' ? 160 : 150, Math.round(d.w0 + (w.x - d.sx) / S)); if (n.type === 'frame') n.h = Math.max(80, Math.round(d.h0 + (w.y - d.sy) / S));
      if (n.type === 'frame') this.renderFrames(this.app.selection); else this.place(n);
      d.moved = true; this.renderWires(); return;
    }
    if (d.kind === 'wire') {
      d.cur = w; const sk = this.hitSock(e.pointerType && e.pointerType !== 'mouse' ? this.nearestSock(e.clientX, e.clientY, d.side === 'out' ? 'in' : 'out') : document.elementFromPoint(e.clientX, e.clientY));
      this.root.querySelectorAll('.sock.target').forEach((x) => x.classList.remove('target'));
      if (sk && sk.side !== d.side && sk.n !== d.n) { sk.el.classList.add('target'); d.cur = this.sockPos(this.store.node(sk.n), sk.side, sk.k); }
      this.renderWires(); return;
    }
    if (d.kind === 'box') {
      const x0 = Math.min(d.sx, e.clientX), y0 = Math.min(d.sy, e.clientY), x1 = Math.max(d.sx, e.clientX), y1 = Math.max(d.sy, e.clientY);
      const R = this.root.getBoundingClientRect();
      this.overlay.innerHTML = `<rect class="box" x="${x0 - R.left}" y="${y0 - R.top}" width="${x1 - x0}" height="${y1 - y0}"/>`;
      const a = this.toWorld(x0, y0), b = this.toWorld(x1, y1); const s = new Set(d.base);
      for (const n of this.store.nodes.values()) { if (!this.visible(n)) continue; const r = this.rect(n); if (r.x < b.x && r.x + r.w > a.x && r.y < b.y && r.y + r.h > a.y && (n.type !== 'frame' || (r.x > a.x && r.y > a.y && r.x + r.w < b.x && r.y + r.h < b.y))) s.add(n.id); }
      this.app.select([...s], null, true); return;
    }
    if (d.kind === 'knife') {
      d.pts.push({ x: e.clientX, y: e.clientY }); const R = this.root.getBoundingClientRect();
      this.overlay.innerHTML = `<polyline class="knife" points="${d.pts.map((p) => `${p.x - R.left},${p.y - R.top}`).join(' ')}"/>`; return;
    }
    if (d.kind === 'rclick' && this.downAt && Math.hypot(e.clientX - this.downAt.x, e.clientY - this.downAt.y) > 6 && (e.ctrlKey || e.metaKey)) { this.drag = { kind: 'knife', pts: [this.downAt] }; }
  }
  up(e) {
    const d = this.drag; this.drag = null; this.overlay.innerHTML = '';
    if (!d) return;
    if (d.kind === 'move' && d.moved && this.flowOn) { this._flowDrag = false; if (!this._flowHint) { this._flowHint = true; toast('Flow view is temporary — switch to Spread or Compact to move nodes for real'); } }
    else if (d.kind === 'move' && d.moved) this.commitMove(d);
    if (d.kind === 'resize' && d.moved) { const n = this.store.node(d.id); const nw = n.w, nh = n.h; n.w = d.w0; if (n.type === 'frame') n.h = d.h0; n.w = nw; n.h = nh; const f = n.type === 'frame' ? { w: nw, h: nh } : { w: nw }; n.w = d.w0; if (n.type === 'frame') n.h = d.h0; this.store.patchNode(n.id, f, `resized ${n.title}`, { quiet: true }); }
    if (d.kind === 'wire') this.endWire(d, e);
    if (d.kind === 'knife') this.cut(d.pts);
    if (d.kind === 'rclick') this.context(e);
    if (d.kind === 'box') this.app.select([...this.app.selection]);
  }
  commitMove(d) {
    const ops = []; const moved = [...d.start.keys()].map((id) => this.store.node(id)).filter(Boolean);
    // reparent into frames
    const frames = [...this.store.nodes.values()].filter((n) => n.type === 'frame' && !n.data?.collapsed && !d.start.has(n.id));
    for (const n of moved) {
      const f = { x: n.x, y: n.y }; const s0 = d.start.get(n.id);
      ops.push({ t: 'patch', col: 'nodes', id: n.id, fields: { x: n.x, y: n.y } });
      if (n.type === 'frame' || (n.frame && d.start.has(n.frame))) continue;
      const r = this.rect(n, true); const cx = r.x + r.w / 2, cy = r.y + Math.min(r.h, 60) / 2;
      const host = frames.filter((fr) => cx > fr.x && cx < fr.x + fr.w && cy > fr.y && cy < fr.y + (fr.h || 200)).sort((a, b) => a.w * a.h - b.w * b.h)[0];
      const nf = host?.id || null; if ((n.frame || null) !== nf) ops[ops.length - 1].fields.frame = nf;
      void f;
    }
    for (const n of moved) { const s0 = d.start.get(n.id); n.x = s0.x; n.y = s0.y; } // so undo captures the old spot
    this.store.batch(ops, moved.length === 1 ? `moved ${moved[0].title}` : `moved ${moved.length} nodes`, moved[0]?.id, { quiet: true });
  }
  endWire(d, e) {
    this.root.querySelectorAll('.sock.target').forEach((x) => x.classList.remove('target'));
    const sk = this.hitSock(e.pointerType && e.pointerType !== 'mouse' ? this.nearestSock(e.clientX, e.clientY, d.side === 'out' ? 'in' : 'out') : document.elementFromPoint(e.clientX, e.clientY));
    if (sk && sk.side !== d.side && sk.n !== d.n) { this.connect(d, sk); return; }
    this.renderWires();
    const moved = this.downAt && Math.hypot(e.clientX - this.downAt.x, e.clientY - this.downAt.y) > 10;
    if (moved && !sk) this.addMenu(e.clientX, e.clientY, { pending: d });
  }
  connect(d, sk) {
    const from = d.side === 'out' ? { n: d.n, s: d.k } : { n: sk.n, s: sk.k };
    const to = d.side === 'out' ? { n: sk.n, s: sk.k } : { n: d.n, s: d.k };
    const A = this.store.node(from.n), B = this.store.node(to.n);
    const fs = socketDef(A, 'out', from.s), ts = socketDef(B, 'in', to.s);
    const ft = A.type === 'reroute' ? A._inType || 'any' : fs.t;
    if (!canConnect(ft, ts.t)) { toast(`Can't connect ${TYPES[ft]?.label} → ${TYPES[ts.t]?.label}`, 'err'); this.renderWires(); return; }
    const ops = [];
    if (!ts.multi) for (const x of this.store.edges.values()) if (x.to.n === to.n && x.to.s === to.s) ops.push({ t: 'del', col: 'edges', id: x.id });
    const twin = [...this.store.edges.values()].filter((x) => x.from.n === from.n && x.from.s === from.s && x.to.n === to.n && x.to.s === to.s && x.id !== d.old?.id);
    if (twin.length && ft !== 'flow') { this.renderWires(); return; }
    const edge = { id: uid(), from, to, data: ft === 'flow' ? { ...(d.old?.data || { amount: 0, period: 'month', account: A.type === 'person' ? defaultAccount(A) : null }) } : undefined };
    if (twin.length && !d.old) toast(`Another link ${A.title} → ${B.title} — give it its own amount${B.type === 'person' ? ' and Into account' : ''}`);
    if (!edge.data) delete edge.data;
    ops.push({ t: 'set', col: 'edges', id: edge.id, doc: edge });
    this.store.batch(ops, `linked ${A.title} → ${B.title}`, B.id);
    if (ft === 'flow' && !d.old) setTimeout(() => { const lab = this.root.querySelector(`.flabel[data-edge="${edge.id}"]`); const r = lab?.getBoundingClientRect(); this.editEdge(edge.id, r ? r.left : innerWidth / 2, r ? r.bottom + 4 : innerHeight / 2); }, 60);
  }
  cut(pts) {
    if (pts.length < 2) return;
    const segs = []; for (let i = 1; i < pts.length; i++) segs.push([this.toWorld(pts[i - 1].x, pts[i - 1].y), this.toWorld(pts[i].x, pts[i].y)]);
    const hits = [];
    for (const e of this.store.edges.values()) {
      const a = this.store.node(e.from.n), b = this.store.node(e.to.n); if (!a || !b) continue;
      const p1 = this.sockPos(a, 'out', e.from.s), p2 = this.sockPos(b, 'in', e.to.s);
      const poly = this.samplePath(p1, p2, e.folded);
      if (poly.some((q, i) => i && segs.some(([s1, s2]) => segInt(poly[i - 1], q, s1, s2)))) hits.push(e.id);
    }
    if (hits.length) this.store.removeEdges(hits, `cut ${hits.length} link${hits.length > 1 ? 's' : ''}`);
  }
  samplePath(a, b, folded) {
    if (folded) return [a, { x: a.x + 34, y: a.y }];
    const st = this.s.linkStyle || 'curve';
    if (st === 'straight') return [a, b];
    if (st === 'step') { const mx = a.x + Math.max(20, (b.x - a.x) / 2); return [a, { x: mx, y: a.y }, { x: mx, y: b.y }, b]; }
    const dx = Math.max(40, Math.abs(b.x - a.x) * 0.5); const p1 = { x: a.x + dx, y: a.y }, p2 = { x: b.x - dx, y: b.y }; const out = [];
    for (let i = 0; i <= 24; i++) { const t = i / 24, u = 1 - t; out.push({ x: u ** 3 * a.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t ** 3 * b.x, y: u ** 3 * a.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t ** 3 * b.y }); }
    return out;
  }
  dbl(e) {
    if (e.target.closest('.gtools,.minimap')) return;
    const title = e.target.closest('.nh-title,.fh-title');
    if (title) { const id = title.closest('[data-id]').dataset.id; this.rename(id, title); return; }
    const wg = e.target.closest('g[data-edge]');
    if (wg) { const ed = this.store.edges.get(wg.dataset.edge); if (ed) { const w = this.toWorld(e.clientX, e.clientY); this.insertReroute(ed, w); } return; }
    const ne = e.target.closest('.node,.frame');
    if (ne) { this.app.openInspector(ne.dataset.id); return; }
    this.addMenu(e.clientX, e.clientY);
  }
  rename(id, el) {
    const n = this.store.node(id); el.contentEditable = 'true'; el.focus(); document.execCommand?.('selectAll', false, null);
    const done = (save) => { el.contentEditable = 'false'; const v = el.textContent.trim(); if (save && v && v !== n.title) this.store.patchNode(id, { title: v }, `renamed ${n.title} → ${v}`); else el.textContent = n.title; };
    el.onkeydown = (k) => { if (k.key === 'Enter') { k.preventDefault(); el.blur(); } if (k.key === 'Escape') { done(false); el.blur(); } k.stopPropagation(); };
    el.onblur = () => done(true);
  }
  insertReroute(edge, w) {
    const wl = this.toLayout(w); const rr = makeNode('reroute', wl.x, wl.y);
    const e1 = { id: uid(), from: edge.from, to: { n: rr.id, s: 'in' }, ...(edge.data ? { data: edge.data } : {}) };
    const e2 = { id: uid(), from: { n: rr.id, s: 'out' }, to: edge.to };
    this.store.batch([{ t: 'del', col: 'edges', id: edge.id }, { t: 'set', col: 'nodes', id: rr.id, doc: rr }, { t: 'set', col: 'edges', id: e1.id, doc: e1 }, { t: 'set', col: 'edges', id: e2.id, doc: e2 }], 'added reroute');
  }

  editEdge(id, x, y) {
    const e = this.store.edges.get(id); if (!e) return;
    const A = this.store.node(e.from.n), B = this.store.node(e.to.n);
    const isFlow = socketDef(A, 'out', e.from.s)?.t === 'flow' || A.type === 'reroute' && A._inType === 'flow';
    const d = e.data || {};
    const el = h(`<div class="edge-pop"><div class="ep-h">${esc(A.title)} → ${esc(B.title)}</div>
      ${isFlow && A.type === 'custom' ? `<label>How much<select data-k="mode"><option value="" ${d.mode !== 'rest' ? 'selected' : ''}>A set amount</option><option value="rest" ${d.mode === 'rest' ? 'selected' : ''}>Whatever is left each month</option></select></label>${d.mode === 'rest' ? `<label>Share %<input type="number" data-k="share" value="${esc(d.share ?? '')}" placeholder="all" title="Blank = split what's left equally between 'whatever is left' links"></label>` : ''}` : ''}
      ${isFlow && B.type === 'property' ? `<label>Pays for<select data-k="for"><option value="">Nothing specific</option>${propertyCosts(B).map((c) => `<option value="${esc(c.key)}" ${c.key === d.for ? 'selected' : ''}>${esc(c.name)} · ${money(c.period === 'once' ? c.amount : c.monthly)}${c.period === 'once' ? ' once' : '/mo'}</option>`).join('')}</select></label>${d.for ? `<label>How much<select data-k="mode"><option value="match" ${d.mode === 'match' ? 'selected' : ''}>The full cost</option><option value="remain" ${d.mode === 'remain' ? 'selected' : ''}>The rest of the cost</option><option value="" ${d.mode !== 'match' && d.mode !== 'remain' ? 'selected' : ''}>A set amount</option></select></label>` : ''}` : ''}
      ${isFlow && A.type === 'person' ? `<label>From<select data-k="account">${acctOptions(A, d.account)}</select></label>` : ''}
      ${isFlow && B.type === 'person' ? `<label>Into<select data-k="toAccount">${acctOptions(B, d.toAccount, `${B.data?.balances?.[mainAccount(B)]?.name || 'Main account'} (main)`)}</select></label>` : ''}
      ${isFlow ? `${(d.mode === 'match' || d.mode === 'remain') && d.for ? `<div class="muted sm">Now ${money(this.app.result?.flowsOut?.get(A.id)?.find((f) => f.edgeId === id)?.amount || 0)} — follows the cost${d.mode === 'remain' ? ' minus the other payers' : ''}.</div>` : d.mode === 'rest' ? `<div class="muted sm">Now about ${money(this.app.result?.flowsOut?.get(A.id)?.find((f) => f.edgeId === id)?.monthly || 0)}/mo — changes month to month with ${esc(A.title)}’s lines.</div>` : `<label>Amount<input type="number" step="any" data-k="amount" value="${esc(d.amount || '')}" placeholder="0"></label>
      <label>Per<select data-k="period">${PERIODS.map(([k, l]) => `<option value="${k}" ${k === (d.period || 'month') ? 'selected' : ''}>${l}</option>`).join('')}</select></label>`}
      <label>Label<input data-k="label" value="${esc(d.label || '')}" placeholder="e.g. Mexico, A32"></label>
      <label>Starts<input type="month" data-k="start" value="${esc(d.start || '')}" title="Blank = already running"></label>
      <label>Ends<input type="month" data-k="end" value="${esc(d.end || '')}" title="Blank = keeps going"></label>` : ''}
      <div class="ep-b"><button data-a="fold">${e.folded ? 'Unfold link' : 'Fold link'}</button><button data-a="mute">${e.muted ? 'Unmute' : 'Mute'}</button><button data-a="del" class="danger">Delete</button></div></div>`);
    el.addEventListener('change', (ev) => { const k = ev.target.dataset.k; if (!k) return; if (k === 'mode' && d.for && !ev.target.value && (d.mode === 'match' || d.mode === 'remain')) { const c = propertyCosts(B).find((x) => x.key === d.for); const cur = this.app.result?.flowsOut?.get(A.id)?.find((f) => f.edgeId === id); this.store.patchEdge(id, { 'data.mode': '', 'data.amount': Math.round((cur ? cur.amount : c?.amount || 0) * 100) / 100, 'data.period': c?.period === 'once' ? 'once' : 'month', ...(c?.period === 'once' ? { 'data.start': c.start || '' } : {}) }, `${A.title} → ${B.title}: pays a set amount`); return; } const v = k === 'amount' ? num(ev.target.value) : k === 'share' ? (ev.target.value === '' ? null : num(ev.target.value)) : ev.target.value || (k === 'account' || k === 'toAccount' ? null : ''); this.store.patchEdge(id, { [`data.${k}`]: v }, `set allocation ${A.title} → ${B.title}: ${k === 'mode' ? (v === 'rest' ? 'whatever is left' : v === 'match' ? 'pays the full cost' : v === 'remain' ? 'pays the rest of the cost' : 'a set amount') : k === 'for' ? `pays for ${propertyCosts(B).find((c) => c.key === v)?.name || 'nothing specific'}` : k === 'share' ? (v == null ? 'equal share' : `${v}% of what is left`) : k === 'amount' ? money(v) : k === 'account' ? `paid from ${A.data?.balances?.[v]?.name || 'no account'}` : k === 'toAccount' ? `goes into ${B.data?.balances?.[v]?.name || 'main account'}` : k === 'start' ? (v ? `starts ${monthLabel(v)}` : 'starts now') : k === 'end' ? (v ? `ends ${monthLabel(v)}` : 'no end') : v}`); });
    el.addEventListener('change', (ev) => { if (ev.target.dataset.k === 'mode' || ev.target.dataset.k === 'for') { const r = el.getBoundingClientRect(); closePop(); setTimeout(() => this.editEdge(id, r.left, r.top), 30); } });
    el.addEventListener('keydown', (ev) => { ev.stopPropagation(); if (ev.key === 'Enter') { ev.target.dispatchEvent(new Event('change', { bubbles: true })); closePop(); } });
    el.addEventListener('click', (ev) => {
      const a = ev.target.dataset.a; if (!a) return;
      if (a === 'fold') this.store.patchEdge(id, { folded: !e.folded }, e.folded ? 'unfolded link' : 'folded link');
      if (a === 'mute') this.store.patchEdge(id, { muted: !e.muted }, e.muted ? 'unmuted link' : 'muted link');
      if (a === 'del') this.store.removeEdges([id]);
      closePop();
    });
    showPop(x, y, el); el.querySelector('input')?.focus(); el.querySelector('input')?.select();
  }

  context(e) {
    const t = e.target; const sel = this.app.selection;
    const wg = t.closest('g[data-edge],[data-edge]');
    if (wg) { this.app.selectEdge(wg.dataset.edge); this.editEdge(wg.dataset.edge, e.clientX, e.clientY); return; }
    const ne = t.closest('.node,.frame');
    if (ne) {
      const id = ne.dataset.id; if (!sel.has(id)) this.app.select([id]);
      const n = this.store.node(id); const ids = [...this.app.selection];
      showMenu(e.clientX, e.clientY, [
        { header: ids.length > 1 ? `${ids.length} nodes` : n.title },
        { label: 'Open in inspector', action: () => this.app.openInspector(id) },
        { label: 'Add note for review…', action: () => this.app.openNotes(id, true) },
        ...(hasBattery(n) ? [n.data?.tl?.on ? { label: 'Remove from timeline', action: () => ids.forEach((x) => this.app.timeline.pin(x, false)) } : { label: 'Add to timeline', action: () => ids.filter((x) => hasBattery(this.store.node(x))).forEach((x) => this.app.timeline.pin(x, true)) }] : []),
        { sep: true },
        { label: n.collapsed ? 'Expand' : 'Collapse', hint: 'H', action: () => this.app.key('h') },
        { label: n.hideUnused ? 'Show all sockets' : 'Hide unused sockets', hint: 'Ctrl H', action: () => this.app.key('ctrl+h') },
        { label: n.muted ? 'Unmute' : 'Mute (ignore in totals)', hint: 'M', action: () => this.app.key('m') },
        { label: 'Duplicate', hint: 'Ctrl D', action: () => this.app.key('ctrl+d') },
        { label: 'Put in new frame', hint: 'Ctrl J', action: () => this.app.key('ctrl+j') },
        ...(n.frame ? [{ label: 'Remove from frame', hint: 'Alt P', action: () => this.app.key('alt+p') }] : []),
        { label: 'Fold all its links', action: () => this.foldLinksOf(ids) },
        { sep: true },
        { label: 'Delete', hint: 'X', danger: true, action: () => this.app.key('x') },
      ]);
      return;
    }
    this.addMenu(e.clientX, e.clientY);
  }
  foldLinksOf(ids) { const s = new Set(ids); const es = [...this.store.edges.values()].filter((e) => s.has(e.from.n) || s.has(e.to.n)); const fold = es.some((e) => !e.folded); this.store.batch(es.map((e) => ({ t: 'patch', col: 'edges', id: e.id, fields: { folded: fold } })), fold ? 'folded links' : 'unfolded links'); }

  addMenu(x, y, { pending } = {}) {
    const at = this.toWorld(x, y);
    const items = ADD_MENU.flatMap(([cat, types]) => types.map((t) => ({ cat, t, T: typeInfo(t) })).filter((i) => i.T))
      .filter(({ t }) => { if (!pending) return true; const T = NODE_TYPES[t]; const list = pending.side === 'out' ? T.inputs : T.outputs; return (list || []).some((s) => (pending.side === 'out' ? canConnect(pending.t, s.t) : canConnect(s.t, pending.t))); });
    const el = h(`<div class="addmenu"><input placeholder="Search nodes…"><div class="am-list"></div></div>`);
    const list = el.querySelector('.am-list'); const inp = el.querySelector('input'); let idx = 0;
    const draw = () => {
      const q = inp.value.toLowerCase(); const f = items.filter((i) => !q || `${i.T.label} ${i.cat} ${i.T.desc || ''}`.toLowerCase().includes(q));
      let html = '', last = ''; f.forEach((i, j) => { if (i.cat !== last && !q) { html += `<div class="am-cat">${i.cat}</div>`; last = i.cat; } html += `<button class="am-i${j === idx ? ' on' : ''}" data-t="${i.t}"><i style="background:${CATS[i.cat]}"></i><b>${esc(i.T.label)}</b><small>${esc((i.T.desc || '').split('.')[0])}</small></button>`; });
      list.innerHTML = html || '<div class="am-cat">No match</div>'; el._f = f;
    };
    const pick = (t) => { closePop(); this.addNodeAt(t, at, pending); };
    inp.oninput = () => { idx = 0; draw(); };
    inp.onkeydown = (k) => { k.stopPropagation(); const f = el._f || []; if (k.key === 'ArrowDown') { idx = Math.min(f.length - 1, idx + 1); draw(); } if (k.key === 'ArrowUp') { idx = Math.max(0, idx - 1); draw(); } if (k.key === 'Enter' && f[idx]) pick(f[idx].t); if (k.key === 'Escape') closePop(); };
    list.onclick = (k) => { const b = k.target.closest('[data-t]'); if (b) pick(b.dataset.t); };
    draw(); showPop(x, y, el); inp.focus();
  }
  addNodeAt(type, at, pending) {
    const al = this.toLayout(at); const [base, tk] = type.split(':'); const tpl = tk ? NODE_TYPES[base]?.templates?.find((x) => x.key === tk) : null;
    const n = makeNode(base, al.x, al.y - 14, tpl ? { title: tpl.title, data: tpl.data() } : {}); type = base;
    if (type === 'frame') { n.w = 420; n.h = 280; }
    const ops = [{ t: 'set', col: 'nodes', id: n.id, doc: n }];
    if (pending) {
      const T = NODE_TYPES[type]; const list = pending.side === 'out' ? T.inputs : T.outputs;
      const s = list.find((x) => (pending.side === 'out' ? canConnect(pending.t, x.t) : canConnect(x.t, pending.t)));
      if (s) {
        if (pending.side === 'in') n.x -= n.w;
        const e = pending.side === 'out' ? { id: uid(), from: { n: pending.n, s: pending.k }, to: { n: n.id, s: s.k } } : { id: uid(), from: { n: n.id, s: s.k }, to: { n: pending.n, s: pending.k } };
        if (pending.t === 'flow' || s.t === 'flow') { const src = this.store.node(e.from.n); e.data = pending.old?.data || { amount: 0, period: 'month', account: src?.type === 'person' ? defaultAccount(src) : null }; }
        ops.push({ t: 'set', col: 'edges', id: e.id, doc: e });
      }
    }
    this.store.batch(ops, `added ${n.title}`, n.id);
    this.app.select([n.id]);
  }
}

function segInt(p1, p2, p3, p4) {
  const d = (p2.x - p1.x) * (p4.y - p3.y) - (p2.y - p1.y) * (p4.x - p3.x); if (!d) return false;
  const u = ((p3.x - p1.x) * (p4.y - p3.y) - (p3.y - p1.y) * (p4.x - p3.x)) / d, v = ((p3.x - p1.x) * (p2.y - p1.y) - (p3.y - p1.y) * (p2.x - p1.x)) / d;
  return u >= 0 && u <= 1 && v >= 0 && v <= 1;
}
