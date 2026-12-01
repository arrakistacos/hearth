// Dashboard: every widget is a JS expression over the rolled-up node data, rendered by a widget type.
import { HELPERS, evalExpr, RULE_KINDS } from './engine.js';
import { esc, uid, money, moneyShort, pct, monthLabel, rowsOf, nextOrder, num, toMap, relTime } from './util.js';
import { hbar, columns, line, donut, kpi, progressList, table, empty } from './charts.js';
import { DEL } from './store.js';
import { modal, h, toast, confirmBox } from './ui.js';
import { NODE_TYPES } from './model.js';

export const WIDGET_TYPES = {
  kpis: 'KPI row', kpi: 'Single number', flags: 'Flags', plans: 'Plans board', hbar: 'Bars (budget vs actual)', columns: 'Columns over time',
  line: 'Line over time', donut: 'Donut', progress: 'Progress bars', table: 'Table', text: 'Text / markdown', rules: 'Rules',
};
const SIZES = { s: 'Small', m: 'Medium', l: 'Large', xl: 'Full width' };

export const PRESETS = [
  { key: 'kpis', title: 'Household at a glance', type: 'kpis', size: 'xl', expr: `[
  { label: 'Net worth', value: h.netWorth, sub: moneyShort(h.assets) + ' assets · ' + moneyShort(h.liabilities) + ' debts' },
  { label: 'Liquid cash', value: h.liquid, sub: h.emergencyMonths != null ? round(h.emergencyMonths, 1) + ' months of budget' : '' },
  { label: 'Income / mo', value: h.income },
  { label: 'Budget / mo', value: h.budget, sub: '+ ' + money(h.savings) + ' saving lines' },
  { label: 'Spent ' + monthLabel(month), value: h.spent, sub: money(h.left) + ' left', state: h.spent > h.budget ? 'bad' : '' },
  { label: 'Free cash / mo', value: h.surplus, sub: 'after ' + money(h.allocations) + ' allocated', state: h.surplus < 0 ? 'bad' : 'good' },
  { label: 'Planned savings rate', value: h.savingsRate, format: 'percent' },
]` },
  { key: 'flags', title: 'Flags', type: 'flags', size: 'm', expr: 'flags' },
  { key: 'rules', title: 'Rules', type: 'rules', size: 'm', expr: 'rules' },
  { key: 'plans', title: 'Plans, properties & businesses', type: 'plans', size: 'xl', expr: 'plans' },
  { key: 'budget', title: 'Budget vs actual · {month}', type: 'hbar', size: 'l', expr: 'h.categories.map(c => ({ label: c.name, value: c.spent, target: c.budget }))' },
  { key: 'people', title: 'By person', type: 'table', size: 's', expr: `people.map(p => ({ Who: p.owner, 'Income/mo': p.incomeMonthly, 'Spent': p.spentMonth, 'Free cash/mo': p.surplus, 'Net worth': p.netWorth }))` },
  { key: 'trend', title: 'Household spending by month', type: 'columns', size: 'l', expr: 'h.byMonth' },
  { key: 'merchants', title: 'Top stores · {month}', type: 'hbar', size: 's', expr: "top(by(ledger.filter(r => r.month === month && r.amount > 0), 'desc'), 8)" },
  { key: 'nw', title: 'Net worth trend', type: 'line', size: 'm', expr: 'h.nwHistory' },
  { key: 'assets', title: 'What we own', type: 'donut', size: 'm', expr: 'h.composition' },
  { key: 'debts', title: 'What we owe', type: 'donut', size: 'm', expr: 'h.debts' },
];

export class Dashboard {
  constructor(app, el) {
    this.app = app; this.el = el; this.store = app.store;
    el.addEventListener('click', (e) => this.click(e));
    this.bindDrag();
    let t; window.addEventListener('resize', () => { clearTimeout(t); t = setTimeout(() => { if (!el.classList.contains('hidden') && this.app.result) this.render(); }, 150); });
  }
  get dash() { const id = this.app.dashId; const all = [...this.store.nodes.values()].filter((n) => n.type === 'dashboard'); return all.find((n) => n.id === id) || all[0] || null; }
  widgets() {
    const d = this.dash; if (!d || !d.data?.widgets) return PRESETS.map((p, i) => ({ ...p, id: `p_${p.key}`, o: i + 1, preset: p.key }));
    return rowsOf(d.data.widgets);
  }
  data() { const d = this.dash; const R = this.app.result; return (d && R.dashboards.get(d.id)) || R.fallback; }
  scope() {
    const D = this.data(); const h = D.h; const by = (t) => D.nodes.filter((n) => n.type === t);
    return { h, household: h, flags: D.flags, rules: D.rules, plans: h.plans, people: h.people, goals: by('goal'), trips: by('trip'), properties: by('property'), businesses: by('business'), checklists: by('checklist'), nodes: D.nodes, node: (t) => D.nodes.find((n) => n.title === t), ledger: D.ledger, month: this.app.month, months: (n) => Array.from({ length: n }, (_, i) => HELPERS.addMonths(this.app.month, i - n + 1)) };
  }

  render() {
    const D = this.data(); const d = this.dash; const sc = this.scope();
    const dashes = [...this.store.nodes.values()].filter((n) => n.type === 'dashboard');
    const red = D.flags.filter((f) => f.sev === 'red').length, amber = D.flags.filter((f) => f.sev === 'amber').length;
    let html = `<div class="dash-h"><div><h1>${esc(d?.title || 'Dashboard')}</h1><div class="dash-sub">${monthLabel(this.app.month, true)} · ${D.nodes.length} nodes in scope · ${red ? `<span class="chip bad">${red} red</span>` : ''}${amber ? `<span class="chip warn">${amber} amber</span>` : ''}${!red && !amber ? '<span class="chip good">All clear</span>' : ''}</div></div>
      <div class="dash-tools">${dashes.length > 1 ? `<select data-dsel>${dashes.map((x) => `<option value="${x.id}" ${x.id === d?.id ? 'selected' : ''}>${esc(x.title)}</option>`).join('')}</select>` : ''}<button class="btn sm" data-act="rules">Rules${D.rules.length ? ` (${D.rules.filter((r) => !r.pass).length}/${D.rules.length} failing)` : ''}</button><button class="btn sm" data-act="add">＋ Widget</button><button class="btn sm ghost" data-act="reset" title="Restore the default widgets">Reset</button></div></div>`;
    if (!d) html += `<div class="banner">No Dashboard node yet — showing the whole graph with default widgets. <button class="btn sm" data-act="mkdash">Add a Dashboard node</button></div>`;
    html += '<div class="wgrid">';
    for (const w of this.widgets()) html += this.widgetHTML(w, sc);
    html += '</div>';
    this.el.innerHTML = html; this.fillCharts(this.el);
    const sel = this.el.querySelector('[data-dsel]'); if (sel) sel.onchange = () => { this.app.dashId = sel.value; this.render(); };
  }
  widgetHTML(w, sc) {
    let body = ''; let err = null;
    try { const v = evalExpr(w.expr || 'null', sc); body = this.renderType(w, v); } catch (e) { err = e.message; body = `<div class="werr">⚠ ${esc(e.message)}</div>`; }
    const title = String(w.title || '').replace('{month}', monthLabel(this.app.month));
    return `<section class="widget sz-${w.size || 'm'} wt-${w.type}" data-w="${w.id}" draggable="false"><header><span class="wdrag" title="Drag to reorder">⋮⋮</span><b>${esc(title)}</b><button class="icon-btn" data-wedit="${w.id}" title="Edit widget (its data is a function)">ƒ</button></header><div class="wbody">${body}</div>${err ? '' : ''}</section>`;
  }
  renderType(w, v) {
    const f = w.format || 'money';
    switch (w.type) {
      case 'kpis': return `<div class="kpis">${(v || []).map((k) => `<div class="kpi-c ${k.state || ''}"><div class="kl">${esc(k.label)}</div>${kpi(k.value, { format: k.format || f, sub: k.sub })}</div>`).join('')}</div>`;
      case 'kpi': { const o = typeof v === 'object' && v ? v : { value: v }; return `<div class="kpi-c big ${o.state || ''}">${kpi(o.value, { format: o.format || f, sub: o.sub })}</div>`; }
      case 'flags': return this.flagsHTML(v || []);
      case 'rules': return this.rulesHTML(v || []);
      case 'plans': return this.plansHTML(v || []);
      case 'hbar': return hbar(Array.isArray(v) ? v : [], { format: f });
      case 'columns': return this.deferChart((w) => columns(v, { format: f, w }));
      case 'line': return this.deferChart((w) => line(v, { format: f, w }));
      case 'donut': return donut(v, { format: f });
      case 'progress': return progressList(v);
      case 'table': return table(Array.isArray(v) ? v : [v], { format: f });
      case 'text': return `<div class="wtext">${md(String(v ?? ''))}</div>`;
      default: return `<pre class="wraw">${esc(JSON.stringify(v, null, 2)).slice(0, 2000)}</pre>`;
    }
  }
  deferChart(fn) { (this._charts ||= new Map()); const id = `c${this._charts.size + 1}_${Math.random().toString(36).slice(2, 6)}`; this._charts.set(id, fn); return `<div class="chartbox" data-cid="${id}"></div>`; }
  fillCharts(root) { for (const el of root.querySelectorAll('.chartbox[data-cid]')) { const fn = this._charts?.get(el.dataset.cid); if (fn) el.innerHTML = fn(Math.max(260, Math.floor(el.clientWidth))); } this._charts = new Map(); }
  flagsHTML(flags) {
    const showInfo = this.app.settings.showInfo; const fl = flags.filter((f) => showInfo || f.sev !== 'info');
    const nInfo = flags.length - flags.filter((f) => f.sev !== 'info').length;
    if (!fl.length) return `<div class="wempty good">✓ Nothing over budget or off track.${nInfo ? ` <button class="linkbtn" data-act="info">Show ${nInfo} note${nInfo > 1 ? 's' : ''}</button>` : ''}</div>`;
    return `<div class="flist">${fl.slice(0, 60).map((f) => `<button class="flag ${f.sev}" data-node="${f.nodeId || ''}" ${f.receiptId ? `data-receipt="${esc(f.receiptId)}"` : ''} title="${f.receiptId ? 'Open receipt' : 'Show on canvas'}"><span class="sev">${f.sev === 'red' ? '●' : f.sev === 'amber' ? '▲' : 'i'}</span><span class="fm">${esc(f.msg)}</span><small>${esc(f.nodeTitle || '')}</small></button>`).join('')}</div>${nInfo ? `<button class="linkbtn" data-act="info">${showInfo ? 'Hide' : 'Show'} ${nInfo} note${nInfo > 1 ? 's' : ''}</button>` : ''}`;
  }
  rulesHTML(rs) {
    if (!rs.length) return `<div class="wempty">No rules yet. Rules check every budget sheet — e.g. “cut eating out 10%”. <button class="linkbtn" data-act="rules">Add a rule</button></div>`;
    return `<div class="rlist">${rs.map((r) => `<div class="rr ${r.pass ? 'pass' : 'fail'}" ${r.nodeId ? `data-node="${r.nodeId}"` : ''}><span class="ri">${r.pass ? '✓' : '✕'}</span><div><b>${esc(r.name)}</b><small>${esc(r.msg)}</small></div></div>`).join('')}</div>`;
  }
  plansHTML(ps) {
    if (!ps.length) return empty('Add Goal, Trip, Property or Business nodes to see them here');
    const order = { bad: 0, warn: 1, ok: 2, idle: 3, draft: 4, done: 5, closed: 6 };
    ps = [...ps].sort((a, b) => (order[a.status] ?? 5) - (order[b.status] ?? 5));
    const label = { bad: 'Needs attention', warn: 'Watch', ok: 'On track', done: 'Funded', idle: 'Idea / idle', draft: 'Draft', closed: 'Closed' };
    return `<div class="plans">${ps.map((p) => `<button class="plan st-${p.status}" data-node="${p.id}"><div class="pl-h"><b>${esc(p.title)}</b><span class="chip ${p.status === 'bad' ? 'bad' : p.status === 'warn' ? 'warn' : p.status === 'ok' || p.status === 'done' ? 'good' : ''}">${p.status === 'bad' ? '● ' : p.status === 'warn' ? '▲ ' : ''}${p.stage === 'Completed' ? 'Completed' : label[p.status] || p.status}</span></div><div class="pl-k">${esc(p.kind || '')}</div>
      ${p.progress != null ? `<div class="pbar st-${p.status}"><i style="width:${Math.max(0, Math.min(100, p.progress * 100))}%"></i></div>` : ''}<div class="pl-t">${esc(p.statusText || '')}</div>
      <div class="pl-m">${(p.metrics || []).slice(0, 3).map((m) => `<span><small>${esc(m.label)}</small>${m.fmt === 'money' ? moneyShort(m.value) : esc(m.value)}</span>`).join('')}</div></button>`).join('')}</div>`;
  }

  // ------------------------------------------------------------- editing
  ensureDash() {
    let d = this.dash;
    if (!d) { this.app.addNodeQuiet('dashboard', { title: 'Household dashboard' }); d = this.dash; }
    if (!d.data?.widgets) this.store.patchNode(d.id, { 'data.widgets': toMap(PRESETS.map((p) => ({ ...p, preset: p.key }))) }, 'customized dashboard layout');
    return this.dash;
  }
  click(e) {
    const t = e.target.closest('button,[data-node]'); if (!t) return;
    if (t.dataset.receipt) { this.app.openReceipt(t.dataset.receipt); return; }
    if (t.dataset.node !== undefined && t.dataset.node) { this.app.focusNode(t.dataset.node); return; }
    if (t.dataset.wedit) { this.editWidget(t.dataset.wedit); return; }
    const a = t.dataset.act;
    if (a === 'add') this.editWidget(null);
    if (a === 'rules') this.editRules();
    if (a === 'info') { this.app.settings.showInfo = !this.app.settings.showInfo; this.app.saveSettings(); this.render(); }
    if (a === 'mkdash') { this.ensureDash(); }
    if (a === 'reset') confirmBox('Restore the default widgets? Custom widgets on this dashboard will be removed.', 'Reset').then((ok) => { if (ok && this.dash) this.store.patchNode(this.dash.id, { 'data.widgets': DEL }, 'reset dashboard widgets'); });
  }
  bindDrag() {
    let dragId = null;
    this.el.addEventListener('pointerdown', (e) => { const g = e.target.closest('.wdrag'); if (!g) return; const w = g.closest('.widget'); w.draggable = true; dragId = w.dataset.w; });
    this.el.addEventListener('dragstart', (e) => { if (!dragId) return e.preventDefault(); e.dataTransfer.effectAllowed = 'move'; e.target.classList.add('dragging'); });
    this.el.addEventListener('dragover', (e) => { if (!dragId) return; e.preventDefault(); const w = e.target.closest('.widget'); this.el.querySelectorAll('.widget.drop').forEach((x) => x.classList.remove('drop')); if (w && w.dataset.w !== dragId) w.classList.add('drop'); });
    this.el.addEventListener('dragend', () => { this.el.querySelectorAll('.widget').forEach((x) => { x.draggable = false; x.classList.remove('dragging', 'drop'); }); dragId = null; });
    this.el.addEventListener('drop', (e) => {
      e.preventDefault(); const w = e.target.closest('.widget'); if (!w || !dragId || w.dataset.w === dragId) return;
      const d = this.ensureDash(); const list = rowsOf(d.data.widgets); const fromI = list.findIndex((x) => x.id === dragId || `p_${x.preset}` === dragId); const toI = list.findIndex((x) => x.id === w.dataset.w || `p_${x.preset}` === w.dataset.w);
      if (fromI < 0 || toI < 0) return; const [m] = list.splice(fromI, 1); list.splice(toI, 0, m);
      const f = {}; list.forEach((x, i) => { f[`data.widgets.${x.id}.o`] = i + 1; }); this.store.patchNode(d.id, f, 'reordered dashboard widgets', { quiet: true });
    });
  }
  editWidget(id) {
    const cur = id ? this.widgets().find((w) => w.id === id) : { title: 'New widget', type: 'kpi', size: 's', expr: 'h.netWorth', format: 'money' };
    if (!cur) return;
    const sc = this.scope();
    const body = h(`<div class="wedit">
      <div class="we-row"><label>Title<input data-k="title" value="${esc(cur.title)}"></label><label>Type<select data-k="type">${Object.entries(WIDGET_TYPES).map(([k, l]) => `<option value="${k}" ${k === cur.type ? 'selected' : ''}>${l}</option>`).join('')}</select></label><label>Size<select data-k="size">${Object.entries(SIZES).map(([k, l]) => `<option value="${k}" ${k === (cur.size || 'm') ? 'selected' : ''}>${l}</option>`).join('')}</select></label><label>Numbers as<select data-k="format">${['money', 'percent', 'number'].map((k) => `<option ${k === (cur.format || 'money') ? 'selected' : ''}>${k}</option>`).join('')}</select></label></div>
      <label class="we-expr">Data function <small>— a JavaScript expression (or a body with <code>return</code>)</small><textarea data-k="expr" spellcheck="false" rows="8">${esc(cur.expr || '')}</textarea></label>
      <div class="we-help"><details><summary>What can I use?</summary><div class="muted sm">
        <p><code>h</code> household roll-up: <code>netWorth assets liabilities liquid income budget savings spent left surplus allocations savingsRate emergencyMonths categories[] byMonth[] nwHistory[] composition[] debts[]</code></p>
        <p><code>people goals trips properties businesses checklists plans nodes</code> — node summaries (each has <code>title status statusText progress metrics</code> and type-specific numbers like <code>incomeMonthly spentMonth surplus netWorth lines categories</code>). <code>node('Mexico')</code> finds one by title.</p>
        <p><code>ledger</code> all transactions <code>{date month line desc amount category owner}</code>, <code>flags</code>, <code>rules</code>, <code>month</code>, <code>months(6)</code>.</p>
        <p>Helpers: <code>sum(arr,'amount') avg count by(arr,'category') top(arr,5) sortBy where money pct moneyShort monthLabel round</code></p>
        <p>Shapes: KPI row → <code>[{label,value,sub,state}]</code>; bars → <code>[{label,value,target}]</code>; columns/line → <code>[{label,y}]</code>; donut → <code>[{label,value}]</code>; progress → <code>[{label,value:0..1,text,state}]</code>; table → array of objects; text → markdown string.</p>
        <p>Examples: <code>sum(ledger.filter(r => r.month === month && r.category === 'Food'), 'amount')</code> · <code>goals.map(g => ({label: g.title, value: g.progress, text: g.statusText, state: g.status}))</code></p></div></details></div>
      <div class="we-prev"><div class="cm-h">Preview</div><div class="we-out"></div></div></div>`);
    const out = body.querySelector('.we-out');
    const val = () => Object.fromEntries([...body.querySelectorAll('[data-k]')].map((x) => [x.dataset.k, x.value]));
    const preview = () => { const w = { ...cur, ...val() }; try { out.innerHTML = this.renderType(w, evalExpr(w.expr || 'null', sc)); this.fillCharts(out); } catch (e) { out.innerHTML = `<div class="werr">⚠ ${esc(e.message)}</div>`; } };
    body.addEventListener('input', preview); preview();
    body.querySelector('textarea').addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Tab') { e.preventDefault(); document.execCommand('insertText', false, '  '); } });
    const actions = [];
    if (id) actions.push({ label: 'Delete widget', danger: true, action: () => { const d = this.ensureDash(); const real = this.realId(d, id); if (real) this.store.patchNode(d.id, { [`data.widgets.${real}`]: DEL }, `removed widget “${cur.title}”`); } });
    if (cur.preset) { const p = PRESETS.find((x) => x.key === cur.preset); if (p) actions.push({ label: 'Reset to preset', action: () => { const b = body; b.querySelector('[data-k=expr]').value = p.expr; b.querySelector('[data-k=type]').value = p.type; preview(); return false; } }); }
    actions.push({ label: 'Cancel' }, { label: 'Save', primary: true, action: () => {
      const d = this.ensureDash(); const v = val();
      if (id) { const real = this.realId(d, id); const f = {}; for (const [k, x] of Object.entries(v)) f[`data.widgets.${real}.${k}`] = x; this.store.patchNode(d.id, f, `edited widget “${v.title}”`); }
      else { const nid = uid(8); this.store.patchNode(d.id, { [`data.widgets.${nid}`]: { ...v, o: nextOrder(d.data.widgets) } }, `added widget “${v.title}”`); }
    } });
    modal(id ? 'Edit widget' : 'New widget', body, { wide: true, actions });
  }
  realId(d, id) { if (d.data.widgets?.[id]) return id; const key = id.replace(/^p_/, ''); return Object.entries(d.data.widgets || {}).find(([, w]) => w.preset === key)?.[0]; }

  editRules() {
    const d = this.ensureDash();
    const D = this.data(); const cats = [...new Set(D.h.categories.map((c) => c.name).concat(D.h.people.flatMap((p) => (p.lines || []).map((l) => l.name))))].sort();
    const owners = D.h.people.map((p) => p.owner);
    const body = h('<div class="rules-ed"></div>');
    const draw = () => {
      const dd = this.store.node(d.id); const rs = rowsOf(dd.data.rules);
      body.innerHTML = `<p class="muted sm">Rules are checked against every budget sheet wired into this dashboard. A failing rule raises a flag here and on the node. “Match” takes categories or line-item names, comma-separated. “Apply” lowers the matching budgets everywhere (they show with a *).</p>
        <datalist id="dl-cats">${cats.map((c) => `<option value="${esc(c)}">`).join('')}</datalist>
        <div class="rg"><div class="rr-h"><span>On</span><span>Name</span><span>Rule</span><span>Match</span><span>%</span><span>$</span><span>Scope</span><span>Apply</span><span>Severity</span><span></span></div>
        ${rs.map((r) => `<div class="rr-row" data-r="${r.id}"><input type="checkbox" data-k="enabled" ${r.enabled !== false ? 'checked' : ''}><input data-k="name" value="${esc(r.name || '')}" placeholder="${esc(RULE_KINDS[r.kind]?.label || '')}"><select data-k="kind">${Object.entries(RULE_KINDS).map(([k, v]) => `<option value="${k}" ${k === r.kind ? 'selected' : ''}>${v.label}</option>`).join('')}</select>
          <input data-k="match" list="dl-cats" value="${esc(r.match || '')}" ${RULE_KINDS[r.kind]?.needs.includes('match') ? '' : 'disabled'}><input type="number" step="any" data-k="pct" data-pct="1" value="${r.pct != null && r.pct !== '' ? +(num(r.pct) * 100).toFixed(2) : ''}" ${RULE_KINDS[r.kind]?.needs.includes('pct') ? '' : 'disabled'}><input type="number" step="any" data-k="amount" value="${r.amount ?? ''}" ${RULE_KINDS[r.kind]?.needs.includes('amount') ? '' : 'disabled'}>
          <select data-k="scope">${[['each', 'Each sheet'], ['household', 'Household'], ...owners.map((o) => [o, o])].map(([k, l]) => `<option value="${esc(k)}" ${k === (r.scope || 'each') ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
          <input type="checkbox" data-k="apply" ${r.apply ? 'checked' : ''} ${r.kind === 'cut' ? '' : 'disabled'} title="Lower the matching budgets by this %"><select data-k="sev"><option value="red" ${r.sev !== 'amber' ? 'selected' : ''}>Red</option><option value="amber" ${r.sev === 'amber' ? 'selected' : ''}>Amber</option></select><button class="rdel" data-del="${r.id}">×</button></div>
          <div class="rr-help muted sm">${esc(RULE_KINDS[r.kind]?.help || '')}${(D.rules.filter((x) => x.rule.id === r.id)).map((x) => ` <span class="chip ${x.pass ? 'good' : 'bad'}">${x.pass ? '✓' : '✕'} ${esc(x.msg)}</span>`).join('')}</div>`).join('')}</div>
        <button class="btn sm" data-addr>＋ Add rule</button>`;
    };
    body.addEventListener('change', (e) => {
      const row = e.target.closest('[data-r]'); if (!row) return; const k = e.target.dataset.k; let v = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
      if (e.target.type === 'number') v = e.target.value === '' ? '' : num(v) / (e.target.dataset.pct ? 100 : 1);
      this.store.patchNode(d.id, { [`data.rules.${row.dataset.r}.${k}`]: v }, `changed rule ${k}`); setTimeout(draw, 60);
    });
    body.addEventListener('click', (e) => {
      if (e.target.dataset.addr !== undefined) { const id = uid(8); this.store.patchNode(d.id, { [`data.rules.${id}`]: { name: '', kind: 'cut', match: '', pct: 0.1, scope: 'each', enabled: true, sev: 'red', o: nextOrder(this.store.node(d.id).data.rules) } }, 'added a rule'); setTimeout(draw, 60); }
      if (e.target.dataset.del) { this.store.patchNode(d.id, { [`data.rules.${e.target.dataset.del}`]: DEL }, 'removed a rule'); setTimeout(draw, 60); }
    });
    body.addEventListener('keydown', (e) => e.stopPropagation());
    draw(); modal('Dashboard rules', body, { wide: true });
  }
}

export function md(s) {
  return esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(^|\s)_(.+?)_(?=\s|$)/g, '$1<i>$2</i>').replace(/`(.+?)`/g, '<code>$1</code>')
    .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>').replace(/^- (.*)$/gm, '• $1').replace(/\n/g, '<br>');
}
void NODE_TYPES; void relTime; void pct; void money;
