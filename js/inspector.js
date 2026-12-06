// Inspector: edit the selected node's fields and tables (rows are patched individually).
import { NODE_TYPES, TYPES, propertyCosts } from './model.js';
import { DEL } from './store.js';
import { esc, uid, num, sum, money, pct, rowsOf, nextOrder, deepGet, PERIODS, relTime, monthLabel } from './util.js';
import { socketsOf } from './engine.js';
import { toast } from './ui.js';

const PAGE = 60;
// account pickers for allocations: assets first, then debts
export function acctOptions(n, sel, blank = '— pick account —') {
  const bs = rowsOf(n?.data?.balances).filter((b) => b.name);
  const grp = (side, label) => { const xs = bs.filter((b) => (b.side || 'asset') === side); return xs.length ? `<optgroup label="${label}">${xs.map((b) => `<option value="${b.id}" ${b.id === sel ? 'selected' : ''}>${esc(b.name)}${b.type ? ` · ${esc(b.type)}` : ''}</option>`).join('')}</optgroup>` : ''; };
  return `<option value="" ${!sel ? 'selected' : ''}>${esc(blank)}</option>${grp('asset', 'Assets')}${grp('liability', 'Debts')}`;
}
// the account a budget sheet's income and spending use when a row doesn't name one
export function mainAccount(n) { const m = n?.data?.mainAccount; return m && n.data.balances?.[m] ? m : defaultAccount(n); }
export function defaultAccount(n) {
  const bs = rowsOf(n?.data?.balances).filter((b) => b.name && (b.side || 'asset') === 'asset');
  return (bs.find((b) => /checking|cash|saving/i.test(`${b.type} ${b.name}`)) || bs[0])?.id || null;
}
// a column is never narrower than its header text or a usable input for its type
const TYPE_MIN = { account: 110, bool: 30, money: 76, number: 64, percent: 60, date: 122, month: 112, select: 92, period: 104, color: 44, computed: 70, text: 80 };
const colMin = (c) => Math.round(Math.max(TYPE_MIN[c.type] ?? 80, (c.w || 1) * 48, String(c.label || '').length * 7.4 + 16));

export class Inspector {
  constructor(app, el) {
    this.app = app; this.el = el; this.store = app.store; this.open = {}; this.page = {}; this.search = {};
    el.addEventListener('change', (e) => this.onChange(e));
    el.addEventListener('click', (e) => this.onClick(e));
    el.addEventListener('input', (e) => { if (e.target.dataset.search) { this.search[e.target.dataset.search] = e.target.value; this.page[e.target.dataset.search] = 0; this.render(true); } });
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') e.target.blur(); });
  }
  get node() { return this.store.node(this.id); }
  show(id) { this.id = id; this.render(); }

  render(force) {
    const ae = document.activeElement; const keep = ae && this.el.contains(ae) && ae.dataset.ov ? { ov: ae.dataset.ov, ok: ae.dataset.ok, val: ae.value, s: ae.selectionStart, e: ae.selectionEnd, path: 1 } : ae && this.el.contains(ae) && ae.dataset.edge ? { edge: ae.dataset.edge, ek: ae.dataset.ek, val: ae.value, s: ae.selectionStart, e: ae.selectionEnd, path: 1 } : ae && this.el.contains(ae) && ae.dataset.path ? { path: ae.dataset.path, val: ae.value, s: ae.selectionStart, e: ae.selectionEnd, search: ae.dataset.search } : ae && this.el.contains(ae) && ae.dataset.search ? { search: ae.dataset.search, s: ae.selectionStart } : null;
    const sel = [...this.app.selection];
    if (sel.length > 1) { this.el.innerHTML = this.multiHTML(sel); return; }
    const n = this.node;
    if (!n) { this.el.innerHTML = `<div class="insp-empty"><p>Select a node to edit it.</p><p class="muted">Tip: <kbd>Shift</kbd>+<kbd>A</kbd> adds a node, drag from a socket to link, <kbd>Ctrl</kbd>+right-drag cuts links.</p></div>`; return; }
    const T = NODE_TYPES[n.type]; const r = this.app.result?.results.get(n.id) || {};
    let html = `<div class="insp-h"><input class="insp-title" data-field="title" value="${esc(n.title)}"><span class="tag">${esc(T.label)}</span></div>`;
    if (n.meta?.by) html += `<div class="insp-meta">Last edited by <b>${esc(n.meta.by)}</b> · ${relTime(n.meta.at)}${n.meta.createdBy ? ` · created by ${esc(n.meta.createdBy)}` : ''}</div>`;
    if (T.desc) html += `<div class="insp-desc">${esc(T.desc)}</div>`;
    const flags = r.flags || [];
    if (flags.length) html += `<div class="insp-flags">${flags.map((f) => `<div class="flag ${f.sev}">${esc(f.msg)}</div>`).join('')}</div>`;
    html += this.socketsHTML(n);
    for (const item of T.ui || []) html += this.itemHTML(n, item, r);
    const cm = this.app.commentCount(n.id);
    html += `<div class="insp-foot"><button class="btn sm" data-act="notes">💬 Notes${cm ? ` (${cm})` : ''}</button><button class="btn sm" data-act="history">History</button><button class="btn sm" data-act="focus">Find on canvas</button></div>`;
    this.el.innerHTML = html;
    if (keep) {
      const el = keep.ov ? this.el.querySelector(`[data-ov="${keep.ov}"][data-ok="${keep.ok}"]`) : keep.edge ? this.el.querySelector(`[data-edge="${keep.edge}"][data-ek="${keep.ek}"]`) : keep.path ? this.el.querySelector(`[data-path="${CSS.escape(keep.path)}"]`) : this.el.querySelector(`[data-search="${CSS.escape(keep.search)}"]`);
      if (el) { if (keep.path && el.value !== keep.val && el.type !== 'checkbox') el.value = keep.val; el.focus(); try { el.setSelectionRange(keep.s, keep.e ?? keep.s); } catch { } }
    }
    if (this.focusEdgeAmount) { const el = this.el.querySelector(`[data-edge="${this.focusEdgeAmount}"][data-ek="amount"]`); if (el) { this.focusEdgeAmount = null; el.scrollIntoView({ block: 'nearest' }); el.focus(); el.select(); } }
  }
  multiHTML(sel) {
    const ns = sel.map((id) => this.store.node(id)).filter(Boolean);
    return `<div class="insp-h"><b>${ns.length} nodes selected</b></div><div class="insp-list">${ns.map((n) => `<div class="pl"><span>${esc(n.title)}</span><small class="muted">${esc(NODE_TYPES[n.type]?.label)}</small></div>`).join('')}</div>
      <div class="insp-foot col"><button class="btn sm" data-key="ctrl+j">Put in a frame (Ctrl J)</button><button class="btn sm" data-key="h">Collapse / expand (H)</button><button class="btn sm" data-key="ctrl+d">Duplicate (Ctrl D)</button><button class="btn sm danger" data-key="x">Delete (X)</button></div>`;
  }
  socketsHTML(n) {
    const { inputs } = socketsOf(n); if (!inputs.length) return '';
    const es = [...this.store.edges.values()].filter((e) => e.to.n === n.id);
    const rows = inputs.map((s) => { const src = es.filter((e) => e.to.s === s.k).map((e) => this.store.node(e.from.n)?.title).filter(Boolean); return `<span class="sk ${src.length ? 'on' : ''}" title="${esc(TYPES[s.t]?.label)}"><i style="background:${TYPES[s.t]?.color}"></i>${esc(s.label)}${src.length ? `: <b>${esc(src.join(', '))}</b>` : ''}</span>`; });
    return `<details class="insp-sockets"><summary>Inputs (${es.length} linked)</summary>${rows.join('')}</details>`;
  }
  inputs() { return this.app.result?.results.get(this.id)?.inputs || {}; }
  options(spec, n, row) {
    let o = spec.options;
    if (typeof o === 'function') o = o(n.data, this.inputs(), row);
    else if (typeof o === 'string' && o.startsWith('in:')) { const v = this.inputs()[o.slice(3)]; o = Array.isArray(v) ? v.map((x) => x?.name ?? x) : []; }
    else if (o === 'lines') o = null;
    return o;
  }
  fieldHTML(n, spec, path, val, row) {
    const p = `data-path="${esc(path)}"`; const t = spec.type;
    if (t === 'bool') return `<input type="checkbox" ${p} ${val ?? spec.def ? 'checked' : ''} ${spec.title ? `title="${esc(spec.title)}"` : ''}>`;
    if (t === 'money' || t === 'number') return `<input type="number" step="any" ${p} value="${val ?? ''}" class="num">`;
    if (t === 'percent') return `<input type="number" step="any" ${p} data-pct="1" value="${val === '' || val == null ? '' : +(num(val) * 100).toFixed(4)}" class="num" placeholder="%">`;
    if (t === 'date') return `<input type="date" ${p} value="${esc(val || '')}">`;
    if (t === 'month') return `<input type="month" ${p} value="${esc(val || '')}">`;
    if (t === 'color') return `<input type="color" ${p} value="${esc(val || '#888888')}">`;
    if (t === 'textarea' || t === 'code') return `<textarea ${p} rows="${t === 'code' ? 4 : 3}" class="${t}" spellcheck="${t !== 'code'}">${esc(val || '')}</textarea>`;
    if (t === 'account') { const m = this.store.node(n.id) && mainAccount(n); const mn = m ? n.data.balances[m]?.name : ''; return `<select ${p}>${acctOptions(n, val, spec.blank || (mn ? `${mn} (main)` : 'Main account'))}</select>`; }
    if (t === 'period') return `<select ${p}>${PERIODS.map(([k, l]) => `<option value="${k}" ${k === (val || 'month') ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
    const opts = spec.options ? this.options(spec, n, row) : null;
    if (t === 'select' && opts) {
      const list = [...new Set(['', ...opts, ...(val && !opts.includes(val) ? [val] : [])])];
      return `<select ${p}>${list.map((o) => `<option value="${esc(o)}" ${o === (val ?? '') ? 'selected' : ''}>${esc(spec.labels?.[o] || o || '—')}</option>`).join('')}</select>`;
    }
    if (spec.options === 'lines') return `<input ${p} value="${esc(val ?? '')}" list="dl-lines-${n.id}">`;
    return `<input ${p} value="${esc(val ?? '')}" ${spec.placeholder ? `placeholder="${esc(spec.placeholder)}"` : ''}>`;
  }
  itemHTML(n, item, r) {
    const d = n.data || {};
    if (item.show && !item.show(d)) return '';
    if (item.f) return `<label class="fld"><span>${esc(item.label)}</span>${this.fieldHTML(n, item, `data.${item.f}`, deepGet(d, item.f) ?? (item.type === 'select' ? item.def : undefined))}</label>`;
    if (item.group) return `<details class="grp"><summary>${esc(item.group)}</summary>${item.fields.map((f) => this.itemHTML(n, f, r)).join('')}</details>`;
    if (item.action) return `<button class="btn primary sm block" data-action="${item.action}">${esc(item.label)}</button>`;
    if (item.preview) return this.previewHTML(n, item.preview, r);
    if (item.table) return this.tableHTML(n, item, r);
    return '';
  }
  tableHTML(n, spec, r) {
    const key = `${n.id}:${spec.table}`; const isOpen = this.open[key] ?? !spec.collapsed;
    let rows = rowsOf(n.data?.[spec.table]);
    const total = rows.length;
    if (spec.sort) rows.sort(spec.sort);
    const q = (this.search[key] || '').toLowerCase();
    if (q) rows = rows.filter((row) => spec.cols.some((c) => String(row[c.k] ?? '').toLowerCase().includes(q)));
    const pg = this.page[key] || 0; const shown = spec.ledger ? rows.slice(pg * PAGE, pg * PAGE + PAGE) : rows;
    const grid = spec.cols.map((c) => `minmax(${colMin(c)}px, ${c.w || 1}fr)`).join(' ') + ' 22px';
    const stats = spec.computed ? r[spec.computed] || {} : {};
    let html = `<details class="tbl" ${isOpen ? 'open' : ''} data-tkey="${esc(key)}"><summary>${esc(spec.label)} <small>${total}</small></summary>`;
    if (spec.ledger) {
      html += `<div class="tbl-tools"><input placeholder="Search…" data-search="${esc(key)}" value="${esc(this.search[key] || '')}"><button class="btn sm" data-add="${spec.table}">＋ Add</button></div>`;
      const lines = this.linesFor(n); html += `<datalist id="dl-lines-${n.id}">${lines.map((l) => `<option value="${esc(l)}">`).join('')}</datalist>`;
    }
    html += `<div class="tg" style="--cols:${grid}"><div class="tr th">${spec.cols.map((c) => `<span ${c.title ? `title="${esc(c.title)}"` : ''}>${esc(c.label)}</span>`).join('')}<span></span></div>`;
    for (const row of shown) {
      html += `<div class="tr" data-row="${row.id}">`;
      for (const c of spec.cols) {
        if (c.type === 'computed' && c.fmt === 'out') { const s = stats[row.id]; html += s ? `<span class="cmp" title="Pays for ${esc(s.to.join(', '))}">${money(s.out)}/mo</span>` : '<span class="cmp muted">—</span>'; continue; }
        if (c.type === 'computed') { const s = stats[row.id]; html += s ? `<span class="cmp ${s.spent > s.monthly + 0.5 && s.kind === 'Expense' ? 'neg' : ''}" title="${money(s.spent)} spent of ${money(s.monthly)} (${monthLabel(this.app.month)})${s.factor !== 1 ? ` · rule-adjusted from ${money(s.baseMonthly)}` : ''}">${money(s.spent)}${s.factor !== 1 ? '*' : ''}</span>` : '<span></span>'; continue; }
        html += this.fieldHTML(n, c, `data.${spec.table}.${row.id}.${c.k}`, row[c.k], row);
      }
      html += `<button class="rdel" data-del="${spec.table}.${row.id}" title="Delete row">×</button></div>`;
    }
    html += '</div>';
    if (spec.ledger && rows.length > PAGE) html += `<div class="pager"><button class="btn sm" data-pg="${key}:-1" ${pg ? '' : 'disabled'}>‹</button><span>${pg * PAGE + 1}–${Math.min(rows.length, pg * PAGE + PAGE)} of ${rows.length}</span><button class="btn sm" data-pg="${key}:1" ${(pg + 1) * PAGE >= rows.length ? 'disabled' : ''}>›</button></div>`;
    if (!spec.ledger) html += `<button class="btn sm ghost" data-add="${spec.table}">＋ Add row</button>`;
    if (spec.table === 'budget' && rows.length) {
      const st = Object.values(stats); const exp = st.filter((s) => s.kind === 'Expense');
      html += `<div class="tbl-sum">Budget ${money(exp.reduce((a, s) => a + s.monthly, 0))}/mo · spent ${money(exp.reduce((a, s) => a + s.spent, 0))} in ${monthLabel(this.app.month)} · savings lines ${money(st.filter((s) => s.kind === 'Saving').reduce((a, s) => a + s.monthly, 0))}/mo</div>`;
    }
    if (spec.table === 'balances' && rows.length) {
      const a = rows.filter((x) => x.side !== 'liability').reduce((s, x) => s + num(x.value), 0), l = rows.filter((x) => x.side === 'liability').reduce((s, x) => s + num(x.value), 0);
      html += `<div class="tbl-sum">Assets ${money(a)} · debts ${money(l)} · net ${money(a - l)}. Balance edits are also stamped into ${monthLabel(this.app.month)}'s history for the net-worth trend.</div>`;
    }
    return html + '</details>';
  }
  // every fetched row, one month per page; line item / category / skip are editable and stored as overrides
  feedRowsHTML(n, r) {
    const rows = r.feedRows || []; if (!rows.length) return '';
    const key = `${n.id}:feedrows`; const isOpen = this.open[key] ?? true;
    const months = [...new Set(rows.map((x) => x.month).filter(Boolean))].sort().reverse();
    let mon = (this.feedMonth ||= {})[n.id]; if (!months.includes(mon)) mon = months.includes(this.app.month) ? this.app.month : months[0];
    this.feedMonth[n.id] = mon; const mi = months.indexOf(mon);
    const q = (this.search[key] || '').toLowerCase();
    let list = q ? rows.filter((x) => `${x.date} ${x.line} ${x.desc} ${x.category} ${x.notes} ${x.amount}`.toLowerCase().includes(q)) : rows.filter((x) => x.month === mon);
    list = [...list].sort((a, b) => String(b.date).localeCompare(String(a.date)));
    const total = list.filter((x) => !x.skip).reduce((s, x) => s + num(x.amount), 0);
    const cats = (Array.isArray(this.inputs().cats) ? this.inputs().cats : []).map((c) => c?.name ?? c).filter(Boolean);
    const catSel = (x) => { const opts = [...new Set(['', ...cats, x.category, x.sheetCategory].filter((v) => v !== undefined))]; return `<select data-ov="${x.k}" data-ok="category" class="${x.category !== x.sheetCategory ? 'ovr' : ''}" title="${x.category !== x.sheetCategory ? `Sheet says “${esc(x.sheetCategory)}”` : ''}">${opts.map((o) => `<option value="${esc(o)}" ${o === x.category ? 'selected' : ''}>${esc(o || '—')}</option>`).join('')}</select>`; };
    const edited = rows.filter((x) => x.edited).length;
    let html = `<details class="tbl" ${isOpen ? 'open' : ''} data-tkey="${esc(key)}"><summary>Transactions <small>${rows.length} fetched${edited ? ` · ${edited} edited by you` : ''}</small></summary>
      <div class="mpager">${q ? `<span>Search results · all months</span>` : `<button class="btn sm" data-fm="${mi + 1}" ${mi >= months.length - 1 ? 'disabled' : ''} title="Older month">‹</button><b>${monthLabel(mon, true)}</b><button class="btn sm" data-fm="${mi - 1}" ${mi <= 0 ? 'disabled' : ''} title="Newer month">›</button>`}<span class="muted">${list.length} rows · ${money(total, true)}</span></div>
      <div class="tbl-tools"><input placeholder="Search all months…" data-search="${esc(key)}" value="${esc(this.search[key] || '')}"></div>
      <datalist id="dl-lines-${n.id}">${this.linesFor(n).map((l) => `<option value="${esc(l)}">`).join('')}</datalist>
      <div class="tg" style="--cols:minmax(92px,.9fr) minmax(120px,1.4fr) minmax(130px,1.8fr) minmax(80px,.9fr) minmax(110px,1.3fr) 30px 22px"><div class="tr th"><span>Date</span><span>Line item</span><span>Description / store</span><span>Amount</span><span>Category</span><span title="Skip: leave this row out of every total">Skip</span><span></span></div>
      ${list.map((x) => `<div class="tr feedrow${x.skip ? ' skipped' : ''}"><span class="ro">${esc(x.date)}</span>
        <input data-ov="${x.k}" data-ok="line" value="${esc(x.line)}" list="dl-lines-${n.id}" class="${x.line !== x.sheetLine ? 'ovr' : ''}" title="${x.line !== x.sheetLine ? `Sheet says “${esc(x.sheetLine)}”` : ''}">
        <span class="ro" title="${esc(x.notes || '')}">${esc(x.desc)}</span><span class="ro n ${num(x.amount) < 0 ? 'pos' : ''}">${money(num(x.amount), true)}</span>${catSel(x)}
        <input type="checkbox" data-ov="${x.k}" data-ok="skip" ${x.skip ? 'checked' : ''}>${x.edited ? `<button class="rdel" data-ovreset="${x.k}" title="Undo your edits to this row (use the sheet's values)">↺</button>` : '<span></span>'}</div>`).join('')}</div>
      <div class="tbl-sum">Line item, category and Skip are yours to change — they're kept by a fingerprint of each row (date + store + amount), so refetching never undoes them or creates duplicates. Edits show with a blue edge; ↺ restores the sheet's values.${r.orphan ? ` ${r.orphan} edit${r.orphan > 1 ? 's are' : ' is'} for rows no longer in the sheet.` : ''}</div></details>`;
    return html;
  }
  allocHTML(n, r) {
    const S = r.summary || {}; const outs = S.flowsOut || []; const ins = S.flowsIn || [];
    const key = `${n.id}:alloc`; const isOpen = this.open[key] ?? true;
    const res = this.app.result?.results;
    const chip = (id) => { const t = res?.get(id)?.summary; if (!t || !t.statusText) return ''; const c = t.status === 'bad' ? 'bad' : t.status === 'warn' ? 'warn' : t.status === 'ok' || t.status === 'done' ? 'good' : ''; return `<span class="chip ${c}" title="${esc(t.statusText)}">${esc(t.statusText)}</span>`; };
    // things that can receive money: any node with a Funding / Transfers in socket (except this one)
    const targets = [...this.store.nodes.values()].filter((x) => x.id !== n.id && NODE_TYPES[x.type]?.inputs?.some((i) => i.k === 'funding')).sort((a, b) => a.title.localeCompare(b.title));
    const cols = 'minmax(120px,1.8fr) minmax(130px,1.6fr) minmax(76px,1fr) minmax(104px,1.1fr) minmax(118px,1fr) minmax(118px,1fr) minmax(90px,1.1fr) minmax(70px,.8fr) 22px';
    const acctOpts = (sel) => acctOptions(n, sel);
    let html = `<details class="tbl" ${isOpen ? 'open' : ''} data-tkey="${esc(key)}"><summary>Allocations — money out <small>${outs.length}</small></summary>`;
    if (outs.length) {
      html += `<div class="tg" style="--cols:${cols}"><div class="tr th"><span>To</span><span>${n.type === 'person' ? 'From account' : 'How much'}</span><span>Amount</span><span>Per</span><span title="Blank = already running">Starts</span><span title="Blank = keeps going">Ends</span><span>Label</span><span>Per month</span><span></span></div>`;
      for (const o of outs) {
        const e = this.store.edges.get(o.edgeId); const d = e?.data || {};
        html += `<div class="tr"><span class="alloc-to"><button class="linkbtn" data-goto="${o.toId}">${esc(o.to)}</button>${o.forName ? `<small class="muted">pays for ${esc(o.forName)}</small>` : o.forMissing ? '<small class="neg">pays for a deleted cost</small>' : ''}${this.store.node(o.toId)?.type === 'person' ? (() => { const t = this.store.node(o.toId); const m = mainAccount(t); return `<select class="into" data-edge="${o.edgeId}" data-ek="toAccount" title="Which of ${esc(t.title)}'s accounts it goes into">${acctOptions(t, o.toAccount, `into ${m ? `${t.data.balances[m]?.name} (main)` : 'main account'}`).replace(/<option value="([^"]+)"([^>]*)>/g, '<option value="$1"$2>into ')}</select>`; })() : ''}${chip(o.toId)}</span>
          ${n.type === 'person' ? `<select data-edge="${o.edgeId}" data-ek="account" class="${!o.account || o.accountMissing ? 'need' : ''}">${acctOpts(o.account)}</select>` : `<select data-edge="${o.edgeId}" data-ek="mode"><option value="">A set amount</option><option value="rest" ${d.mode === 'rest' ? 'selected' : ''}>Whatever is left</option></select>`}
          ${(d.mode === 'match' || d.mode === 'remain') && o.match ? `<span class="muted sm" title="Follows the cost on ${esc(o.to)} — change it there">${d.mode === 'remain' ? '= the rest of the cost' : '= the cost'}</span>` : d.mode === 'rest' ? `<input type="number" step="any" class="num" data-edge="${o.edgeId}" data-ek="share" value="${d.share ?? ''}" placeholder="share %" title="Share of what is left (blank = split equally)">` : `<input type="number" step="any" class="num" data-edge="${o.edgeId}" data-ek="amount" value="${d.amount || ''}" placeholder="0">`}
          <select data-edge="${o.edgeId}" data-ek="period">${PERIODS.map(([k, l]) => `<option value="${k}" ${k === (d.period || 'month') ? 'selected' : ''}>${l}</option>`).join('')}</select>
          <input type="month" data-edge="${o.edgeId}" data-ek="start" value="${esc(d.start || '')}"><input type="month" data-edge="${o.edgeId}" data-ek="end" value="${esc(d.end || '')}">
          <input data-edge="${o.edgeId}" data-ek="label" value="${esc(d.label || '')}" placeholder="e.g. A32">
          <span class="cmp" title="${o.active ? '' : 'Not running in the viewing month'}">${o.active ? money(o.monthly) : `<s>${money(o.baseMonthly)}</s>`}</span><button class="rdel" data-deledge="${o.edgeId}" title="Stop this allocation">×</button></div>`;
      }
      html += `</div><div class="tbl-sum">Total ${money(S.allocations)}/mo going out of ${esc(n.title)}.</div>`;
    } else html += `<div class="muted sm pad0">Nothing allocated yet. Pick a goal, trip, property or another sheet below, or drag from the orange <b>Allocate $</b> socket on the canvas.</div>`;
    html += `<div class="tbl-tools"><select data-alloc><option value="">＋ Allocate to…</option>${targets.map((x) => `<option value="${x.id}">${esc(x.title)} · ${esc(NODE_TYPES[x.type].label)}${outs.some((o) => o.toId === x.id) ? ' (another link)' : ''}</option>`).join('')}</select></div>`;
    if (ins.length) {
      const m = mainAccount(n); const mn = m ? n.data.balances[m]?.name : '';
      html += `<div class="tbl-sub">Coming in — transfers into ${esc(n.title)}</div><div class="tg" style="--cols:minmax(120px,1.6fr) minmax(130px,1.4fr) minmax(80px,.8fr) minmax(90px,.9fr)"><div class="tr th"><span>From</span><span>Into account</span><span>Per month</span><span>When</span></div>`;
      for (const f of ins) html += `<div class="tr"><span class="alloc-to"><button class="linkbtn" data-goto="${f.fromId}">${esc(f.from)}</button><small class="muted">${esc(f.accountName || 'no account picked')}</small></span>
        <select data-edge="${f.edgeId}" data-ek="toAccount" class="${f.toAccountMissing ? 'need' : ''}">${acctOptions(n, f.toAccount, mn ? `${mn} (main)` : 'Main account')}</select>
        <span class="cmp">${f.active ? money(f.monthly) : `<s>${money(f.baseMonthly)}</s>`}</span><span class="muted sm">${esc(f.start || f.end ? `${f.start || '…'} → ${f.end || '…'}` : 'ongoing')}</span></div>`;
      html += '</div>';
    }
    return html + '</details>';
  }
  linesFor(n) {
    const out = new Set();
    const walk = (id, depth) => { if (depth > 4) return; for (const e of this.store.edges.values()) if (e.from.n === id) { const t = this.store.node(e.to.n); if (!t) continue; if (t.type === 'person') rowsOf(t.data.budget).forEach((l) => l.name && out.add(l.name)); else walk(t.id, depth + 1); } };
    walk(n.id, 0); return [...out].sort();
  }
  previewHTML(n, kind, r) {
    if (kind === 'funding') {
      const f = r.funding; if (!f) return '';
      const flows = f.flows || [];
      return `<div class="card-mini"><div class="cm-h">Funding</div>${flows.length ? flows.map((x) => `<div class="pl"><span>from ${esc(x.from)}${x.accountName ? ` · ${esc(x.accountName)}${x.accountSide === 'liability' ? ' (debt)' : ''}` : ' · <i class="neg">no account picked</i>'}${x.label ? ` · ${esc(x.label)}` : ''}</span><b>${money(x.monthly)}/mo</b></div>`).join('') : '<div class="muted sm">No money flowing in yet. Drag from a budget sheet’s orange <b>Allocate $</b> socket to this node’s <b>Funding</b> socket.</div>'}
        ${(() => { const stage = r.summary?.stage; const live = !stage || stage === 'Open'; const txt = live ? f.text : r.summary.statusText; return `<div class="pl"><span>Status</span><b class="${live && f.state === 'bad' ? 'neg' : live ? 'pos' : ''}">${esc(txt)}</b></div>${(live || stage === 'Draft') && f.needed != null ? `<div class="pl"><span>${live ? 'Needed' : 'Would need'} per month</span><b>${money(f.needed)}</b></div>` : ''}${live && f.projected != null ? `<div class="pl"><span>Projected by due date</span><b>${money(f.projected)}</b></div>` : ''}`; })()}</div>`;
    }
    if (kind === 'feed') {
      const c = n.data.cache; const rows = c?.rows || [];
      const api = n.data.mode === 'api'; const has = !!this.app.fb?.googleToken?.();
      return `<div class="card-mini"><div class="cm-h">Feed</div>${api ? (this.app.fb ? `<button class="btn sm block ${has ? '' : 'primary'}" data-action="connectGoogle">${has ? 'Reconnect Google Sheets' : 'Connect Google Sheets (read-only)'}</button>${has ? '<div class="muted sm">Connected for this browser session.</div>' : ''}` : '<div class="flag info">The Sheets API needs Firebase sign-in (not available in local mode).</div>') : ''}${c?.error ? `<div class="flag amber">${esc(c.error)}</div>` : ''}<div class="pl"><span>Rows</span><b>${rows.length}</b></div><div class="pl"><span>Last fetched</span><b>${c?.fetchedAt ? new Date(c.fetchedAt).toLocaleString() : 'never'}</b></div>${c?.by ? `<div class="pl"><span>By</span><b>${esc(c.by)}</b></div>` : ''}
        <p class="muted sm">${n.data.mode === 'csv' ? 'Paste the sheet’s normal link (Share → Copy link) with the sheet set to “Anyone with the link → Viewer”, or a File → Share → Publish to web → CSV link. Either way, anyone holding that link can read the tab.' : 'Reads the sheet through your own Google sign-in (read-only) — nothing is shared or published. Paste the sheet’s normal link and the tab name exactly as it appears at the bottom of the sheet.'}</p></div>`;
    }
    if (kind === 'feedrows') return this.feedRowsHTML(n, r);
    if (kind === 'plan') {
      const S = r.summary; if (!S) return '';
      const row = (l, v, c = '') => `<div class="pl"><span>${l}</span><b class="${c}">${v}</b></div>`;
      return `<div class="card-mini plan-card"><div class="cm-h">Monthly plan</div>
        ${row('Income', money(S.incomeMonthly))}${S.transfersIn ? row('Transfers in', `+ ${money(S.transfersIn)}`) : ''}
        ${row('Expense budget', `− ${money(S.expenseBudget)}`)}${S.savingLines ? row('Saving lines', `− ${money(S.savingLines)}`) : ''}
        ${row(`Allocated to ${(S.flowsOut || []).length} plan${(S.flowsOut || []).length === 1 ? '' : 's'}`, `− ${money(S.allocations)}`)}
        <div class="plan-total">${row('Free cash', `${money(S.surplus)}/mo`, S.surplus < 0 ? 'neg' : 'pos')}</div></div>`;
    }
    if (kind === 'allocations') return this.allocHTML(n, r);
    if (kind === 'paidby') {
      const S = r.summary || {}; const rows = S.costs || []; if (!rows.length) return '';
      const people = [...this.store.nodes.values()].filter((x) => x.type === 'person').sort((a, b) => a.title.localeCompare(b.title));
      const funding = (r.inputs?.funding || []).flat().filter((f) => f && f.fromType !== 'custom'); const loose = funding.filter((f) => !f.for || f.forMissing);
      const payer = (f) => { const src = this.store.node(f.fromId); const e = this.store.edges.get(f.edgeId); const d = e?.data || {};
        return `<div class="pb-p"><button class="linkbtn" data-goto="${f.fromId}">${esc(f.from)}</button>
          ${src?.type === 'person' ? `<select data-edge="${f.edgeId}" data-ek="account" class="${!f.account || f.accountMissing ? 'need' : ''}" title="Paid from">${acctOptions(src, f.account)}</select>` : '<span></span>'}
          <select data-edge="${f.edgeId}" data-ek="mode" title="How much"><option value="match" ${d.mode === 'match' ? 'selected' : ''}>The full cost</option><option value="remain" ${d.mode === 'remain' ? 'selected' : ''}>The rest of the cost</option><option value="" ${d.mode !== 'match' && d.mode !== 'remain' ? 'selected' : ''}>A set amount</option></select>
          ${d.mode === 'match' || d.mode === 'remain' ? `<span class="cmp">${money(f.period === 'once' ? f.amount : f.monthly)}${f.period === 'once' ? ' once' : '/mo'}</span>` : `<input type="number" step="any" class="num" data-edge="${f.edgeId}" data-ek="amount" value="${d.amount || ''}" placeholder="0" title="Per ${esc(d.period || 'month')}">`}
          <button class="rdel" data-deledge="${f.edgeId}" title="Stop this payment">×</button></div>`; };
      let html = `<div class="card-mini pb"><div class="cm-h">Who pays what · ${esc(monthLabel(this.app.month, true))}</div>`;
      for (const c of rows) {
        const st = !c.payers.length ? `<span class="chip">not assigned</span>` : c.gap > 0.5 ? `<span class="chip warn">short ${money(c.gap)}</span>` : `<span class="chip ok">covered</span>`;
        html += `<div class="pb-c"><div class="pb-h"><b>${esc(c.name)}</b><span class="muted sm">${c.period === 'once' ? `${money(c.amount)} once${c.start ? ` · ${esc(monthLabel(c.start))}` : ' · set Starts'}` : `${money(c.now)}/mo${!c.fixed && c.now !== c.monthly ? ` (${money(c.monthly)}/mo when running)` : ''}`}</span>${st}</div>
          ${c.payers.map(payer).join('')}
          ${people.length ? `<select class="pb-add" data-payfor="${esc(c.key)}"><option value="">＋ ${c.payers.length ? 'Add another account…' : 'Pay from a budget sheet…'}</option>${people.map((p) => { const accts = rowsOf(p.data?.balances).filter((b) => b.name); return accts.length ? `<optgroup label="${esc(p.title)}">${accts.map((b) => `<option value="${p.id}|${b.id}">${esc(p.title)} · ${esc(b.name)}${b.side === 'liability' ? ' (debt)' : ''}</option>`).join('')}</optgroup>` : `<option value="${p.id}|">${esc(p.title)}</option>`; }).join('')}</select>` : ''}</div>`;
      }
      if (loose.length) html += `<div class="pb-c"><div class="pb-h"><b>Not tied to a cost</b><span class="muted sm">${money(sum(loose, 'monthly'))}/mo</span></div>${loose.map((f) => `<div class="pb-p loose"><span>${esc(f.from)} · ${money(f.monthly)}/mo</span><select data-edge="${f.edgeId}" data-ek="for"><option value="">Pays for…</option>${rows.map((c) => `<option value="${esc(c.key)}">${esc(c.name)}</option>`).join('')}</select></div>`).join('')}</div>`;
      const sum$ = (l, v, c = '') => `<div class="pl sm${c}"><span>${l}</span><b>${v}</b></div>`;
      html += `<div class="pb-c pb-tot">${S.income ? sum$(S.rentCounts ? 'Rent / payouts' : '<span class="muted">Rent — collected by someone else, not counted</span>', S.rentCounts ? `+ ${money(S.income)}` : `<span class="muted">${money(S.income)}</span>`) : ''}
        ${sum$('Paid by budgets', `+ ${money(S.supported || 0)}`)}${sum$('Costs', `− ${money(S.carrying || 0)}`)}${S.otherExpenses ? sum$('Other expenses (recent average)', `− ${money(S.otherExpenses)}`) : ''}
        ${sum$(`<b>Cash flow</b> ${Math.abs(S.cashflow) <= 0.5 ? '<span class="chip ok">all costs covered</span>' : S.cashflow > 0 ? '<span class="chip ok">covered, money left over</span>' : `<span class="chip warn">${money(-S.cashflow)}/mo not covered</span>`}`, `${money(S.cashflow)}/mo`, ' tot')}</div>`;
      return `${html}<div class="muted sm">Payments come out of the budget sheet as allocations, so don't also keep the same cost as a budget line there.</div></div>`;
    }
    if (kind === 'custom') {
      const S = r.summary || {}; const L = S.lines || [];
      if (!L.length && !(S.flowsIn || []).length) return `<div class="card-mini"><div class="cm-h">How this works</div><div class="muted sm">Add lines below for money that comes <b>In</b> and goes <b>Out</b>. An amount can be a number or a formula starting with <code>=</code> that uses other lines by name — e.g. <code>=rent * 0.09</code>. Then send money from the orange <b>Send money</b> socket: a set amount, or <b>whatever is left</b> each month.</div></div>`;
      const row = (l) => `<div class="pl sm"><span>${esc(l.name)}${l.expr?.startsWith('=') ? ` <code class="muted">${esc(l.expr)}</code>` : ''}${l.actual ? ' <span class="chip">actual</span>' : ''}${l.period === 'once' ? ` <small class="muted">${l.start ? `one time · ${esc(monthLabel(l.start))}` : 'one time · set Starts to schedule it'}</small>` : l.start || l.end ? ` <small class="muted">${esc([l.start, l.end].map((x) => x || '…').join('–'))}</small>` : ''}</span><b class="${l.dir === 'In' ? 'pos' : ''}">${l.dir === 'In' ? '+' : '−'} ${money(l.monthly)}</b></div>`;
      return `<div class="card-mini"><div class="cm-h">${esc(monthLabel(this.app.month, true))}</div>${L.filter((l) => l.dir === 'In').map(row).join('')}${(S.flowsIn || []).map((f) => `<div class="pl sm"><span>From ${esc(f.from)}</span><b class="pos">+ ${money(f.monthly)}</b></div>`).join('')}${L.filter((l) => l.dir === 'Out').map(row).join('')}
        <div class="pl sm tot"><span>Net</span><b>${money(S.net)}</b></div>${(S.flowsOut || []).map((f) => `<div class="pl sm"><span>→ ${esc(f.to)}${f.rest ? ' <small class="muted">(what’s left)</small>' : ''}</span><b>− ${money(f.monthly)}</b></div>`).join('')}${(S.flowsOut || []).length ? `<div class="pl sm tot"><span>Keeps</span><b>${money(S.kept)}</b></div>` : ''}
        <div class="muted sm" style="margin-top:6px">Formulas can use line names (${L.slice(0, 3).map((l) => `<code>${esc(l.slug)}</code>`).join(', ')}${L.length > 3 ? '…' : ''}), connected values <code>a</code>, <code>b</code>…, <code>node("Name").field</code> and <code>month</code>. Actuals for a month replace the estimate.</div></div>`;
    }
    if (kind === 'dashInputs') {
      const es = [...this.store.edges.values()].filter((e) => e.to.n === n.id);
      return `<div class="card-mini"><div class="cm-h">Rolls up</div>${es.length ? es.map((e) => `<div class="pl sm"><span>${esc(this.store.node(e.from.n)?.title)}</span></div>`).join('') : '<div class="muted sm">Nothing wired in — the dashboard uses the whole graph.</div>'}</div>`;
    }
    return '';
  }

  // ---------------------------------------------------------------- events
  onChange(e) {
    const t = e.target; const n = this.node;
    if (t.dataset.field === 'title' && n) { const v = t.value.trim(); if (v && v !== n.title) this.store.patchNode(n.id, { title: v }, `renamed ${n.title} → ${v}`); return; }
    if (t.dataset.ov && n) {
      const k = t.dataset.ov, f = t.dataset.ok; const row = (this.app.result?.results.get(n.id)?.feedRows || []).find((x) => x.k === k); if (!row) return;
      const v = t.type === 'checkbox' ? t.checked : t.value;
      const sheetV = f === 'line' ? row.sheetLine : f === 'category' ? row.sheetCategory : false;
      const cur = { ...(n.data.overrides?.[k] || {}) };
      if (v === sheetV || (f === 'skip' && !v)) delete cur[f]; else cur[f] = v;
      const fields = { [`data.overrides.${k}`]: Object.keys(cur).length ? cur : DEL };
      // a new line item fills in that line's category when you haven't picked one
      if (f === 'line' && v && !('category' in cur)) { const c = this.categoryForLine(n, v); if (c && c !== row.sheetCategory) fields[`data.overrides.${k}`] = { ...cur, category: c }; }
      this.store.patchNode(n.id, fields, `${n.title}: ${row.desc} ${f === 'skip' ? (v ? 'skipped' : 'un-skipped') : `${f} → “${v}”`}`); return;
    }
    if (t.dataset.edge) {
      const e = this.store.edges.get(t.dataset.edge); if (!e) return; const k = t.dataset.ek;
      const v = k === 'amount' ? (t.value === '' ? 0 : num(t.value)) : t.value; const to = this.store.node(e.to.n)?.title;
      const acctName = k === 'account' ? this.store.node(e.from.n)?.data?.balances?.[v]?.name : '';
      if (k === 'mode' && !v && (e.data?.mode === 'match' || e.data?.mode === 'remain')) { const c = propertyCosts(this.store.node(e.to.n)).find((x) => x.key === e.data.for); const cur = (this.app.result?.flowsOut?.get(e.from.n) || []).find((f) => f.edgeId === e.id); if (c) { this.store.patchEdge(e.id, { 'data.mode': '', 'data.amount': Math.round((cur ? cur.amount : c.amount) * 100) / 100, 'data.period': c.period === 'once' ? 'once' : 'month', ...(c.period === 'once' ? { 'data.start': c.start || '' } : {}) }, `${n?.title} → ${to}: pays a set amount`); return; } }
      this.store.patchEdge(e.id, { [`data.${k}`]: v || (k === 'account' || k === 'toAccount' ? null : v) }, `${n?.title} → ${to}: ${k === 'amount' ? money(v) : k === 'period' ? `per ${v}` : k === 'account' ? `paid from ${acctName || 'no account'}` : k === 'mode' ? (v === 'rest' ? 'sends whatever is left' : v === 'match' ? 'pays the full cost' : v === 'remain' ? 'pays the rest of the cost' : 'sends a set amount') : k === 'for' ? `pays for ${propertyCosts(this.store.node(e.to.n)).find((c) => c.key === v)?.name || 'nothing specific'}` : k === 'share' ? (v === '' ? 'equal share of what is left' : `${v}% of what is left`) : k === 'toAccount' ? `goes into ${this.store.node(e.to.n)?.data?.balances?.[v]?.name || 'main account'}` : k === 'start' ? (v ? `starts ${monthLabel(v)}` : 'starts now') : k === 'end' ? (v ? `ends ${monthLabel(v)}` : 'no end') : `label “${v}”`}`); return;
    }
    if (t.dataset.payfor !== undefined && n && t.value) {
      const [pid, acct] = t.value.split('|'); const src = this.store.node(pid); const c = propertyCosts(n).find((x) => x.key === t.dataset.payfor); if (!src || !c) return;
      const account = acct || defaultAccount(src); const aName = src.data?.balances?.[account]?.name || '';
      // first payer pays the full cost; another one pays a set amount (the current gap) and the existing full-cost payer becomes 'the rest'
      const peers = [...this.store.edges.values()].filter((e) => e.to.n === n.id && e.data?.for === c.key);
      const fl = (this.app.result?.results.get(n.id)?.summary?.costs || []).find((x) => x.key === c.key);
      const ops = peers.filter((e) => e.data?.mode === 'match').map((e) => ({ t: 'patch', col: 'edges', id: e.id, fields: { 'data.mode': 'remain' } }));
      const eid = uid(); const gap = Math.round((fl?.gap || 0) * 100) / 100;
      const edge = { id: eid, from: { n: src.id, s: 'allocate' }, to: { n: n.id, s: 'funding' }, data: peers.length ? { for: c.key, mode: '', amount: gap, period: c.period === 'once' ? 'once' : 'month', start: c.period === 'once' ? c.start || '' : '', label: '', account } : { for: c.key, mode: 'match', amount: 0, period: 'month', label: '', account } };
      this.store.batch([{ t: 'set', col: 'edges', id: eid, doc: edge }, ...ops], `${src.title}${aName ? ` (${aName})` : ''} pays ${peers.length ? 'part of ' : ''}${n.title}'s ${c.name}`);
      if (peers.length) { this.focusEdgeAmount = eid; toast(`Type how much ${aName || src.title} pays — ${ops.length ? 'the other account covers the rest' : 'the cost shows what is still short'}`); }
      return;
    }
    if (t.dataset.alloc !== undefined && n) {
      const to = this.store.node(t.value); if (!to) return;
      const edge = { id: uid(), from: { n: n.id, s: 'allocate' }, to: { n: to.id, s: 'funding' }, data: { amount: 0, period: 'month', label: '', account: n.type === 'person' ? defaultAccount(n) : null, ...(n.type === 'custom' && !(this.app.result?.flowsOut?.get(n.id) || []).some((f) => f.rest) ? { mode: 'rest' } : {}) } };
      this.store.addEdge(edge, `allocated ${n.title} → ${to.title}`);
      setTimeout(() => { const f = this.el.querySelector(`[data-edge="${edge.id}"][data-ek="amount"]`); f?.focus(); f?.select?.(); }, 60); return;
    }
    const path = t.dataset.path; if (!path || !n) return;
    let v = t.type === 'checkbox' ? t.checked : t.value;
    if (t.type === 'number') v = t.value === '' ? '' : num(t.value);
    if (t.dataset.pct && v !== '') v = num(v) / 100;
    const fields = { [path]: v };
    const parts = path.split('.');
    // stamp balance history so the net-worth trend fills in month by month
    if (parts[1] === 'balances' && parts[3] === 'value') fields[`data.balances.${parts[2]}.history.${this.app.month}`] = v;
    if (n.type === 'property' && (parts[1] === 'value' || parts[1] === 'mortgage') && parts.length === 2) fields[`data.history.${parts[1]}.${this.app.month}`] = v;
    // ledger: fill category from matching budget line when blank
    if (n.type === 'ledger' && parts[3] === 'line' && v) {
      const row = n.data.rows?.[parts[2]];
      if (row && !row.category) { const cat = this.categoryForLine(n, v); if (cat) fields[`data.rows.${parts[2]}.category`] = cat; }
    }
    const old = deepGet(n, path);
    this.store.patchNode(n.id, fields, describe(n, path, old, v));
  }
  categoryForLine(n, line) {
    const walk = (id, d) => { if (d > 4) return null; for (const e of this.store.edges.values()) if (e.from.n === id) { const t = this.store.node(e.to.n); if (!t) continue; if (t.type === 'person') { const l = rowsOf(t.data.budget).find((x) => String(x.name).toLowerCase() === String(line).toLowerCase()); if (l?.category) return l.category; } else { const r = walk(t.id, d + 1); if (r) return r; } } return null; };
    return walk(n.id, 0);
  }
  onClick(e) {
    const t = e.target.closest('button,summary'); if (!t) return; const n = this.node;
    if (t.tagName === 'SUMMARY') { const d = t.parentElement; if (d.dataset.tkey) setTimeout(() => { this.open[d.dataset.tkey] = d.open; }); return; }
    if (t.dataset.key) { this.app.key(t.dataset.key); return; }
    if (!n) return;
    if (t.dataset.add) {
      const tb = t.dataset.add; const id = uid(8); const T = NODE_TYPES[n.type]; const spec = T.ui.find((x) => x.table === tb);
      const row = { o: nextOrder(n.data[tb]) };
      for (const c of spec.cols) if (c.def !== undefined) row[c.k] = c.def;
      if (tb === 'rows') { row.date = new Date().toISOString().slice(0, 10); row.o = -Date.now(); }
      if (tb === 'budget') { row.kind = 'Expense'; row.period = 'month'; row.household = true; }
      if (tb === 'income') row.period = 'month';
      if (tb === 'balances') row.side = 'asset';
      if (tb === 'entries') { row.month = this.app.month; row.type = 'Income'; }
      this.open[`${n.id}:${tb}`] = true;
      this.store.patchNode(n.id, { [`data.${tb}.${id}`]: row }, `added a row to ${spec.label} in ${n.title}`);
      setTimeout(() => this.el.querySelector(`[data-row="${id}"] input:not([type=checkbox]),[data-row="${id}"] select`)?.focus(), 30);
      return;
    }
    if (t.dataset.del) { const [tb, rid] = t.dataset.del.split('.'); const row = n.data[tb]?.[rid]; this.store.patchNode(n.id, { [`data.${tb}.${rid}`]: DEL }, `removed “${row?.name || row?.desc || row?.text || row?.program || row?.task || 'row'}” from ${n.title}`); return; }
    if (t.dataset.goto) { this.app.focusNode(t.dataset.goto); return; }
    if (t.dataset.fm !== undefined && t.dataset.fm !== '') { const r = this.app.result?.results.get(n.id); const months = [...new Set((r?.feedRows || []).map((x) => x.month).filter(Boolean))].sort().reverse(); const m = months[+t.dataset.fm]; if (m) { this.feedMonth[n.id] = m; this.render(true); } return; }
    if (t.dataset.ovreset) { const row = (this.app.result?.results.get(n.id)?.feedRows || []).find((x) => x.k === t.dataset.ovreset); this.store.patchNode(n.id, { [`data.overrides.${t.dataset.ovreset}`]: DEL }, `${n.title}: restored sheet values for ${row?.desc || 'a row'}`); return; }
    if (t.dataset.deledge) { const e = this.store.edges.get(t.dataset.deledge); this.store.removeEdges([t.dataset.deledge], `stopped allocation ${n.title} → ${this.store.node(e?.to.n)?.title}`); return; }
    if (t.dataset.pg) { const [k1, k2, dir] = t.dataset.pg.split(':'); const key = `${k1}:${k2}`; this.page[key] = Math.max(0, (this.page[key] || 0) + +dir); this.render(true); return; }
    if (t.dataset.action) { this.app.action(t.dataset.action, n.id); return; }
    if (t.dataset.act === 'notes') this.app.openNotes(n.id, true);
    if (t.dataset.act === 'history') this.app.openActivity(n.id);
    if (t.dataset.act === 'focus') this.app.focusNode(n.id);
  }
}

function describe(n, path, old, v) {
  const parts = path.split('.'); const f = (x) => (typeof x === 'number' ? (Math.abs(x) < 1 && x !== 0 && /rate|vacancy|pct/.test(path) ? pct(x, 2) : money(x)) : x === true ? 'yes' : x === false ? 'no' : `“${String(x ?? '').slice(0, 30)}”`);
  if (parts.length >= 4) { const row = n.data[parts[1]]?.[parts[2]]; const nm = row?.name || row?.desc || row?.text || row?.program || row?.task || row?.field || ''; return `${n.title}: ${nm ? `${nm} · ` : ''}${parts[3]} ${old !== undefined && old !== '' ? `${f(old)} → ` : ''}${f(v)}`; }
  return `${n.title}: ${parts.slice(1).join('.')} ${old !== undefined && old !== '' ? `${f(old)} → ` : ''}${f(v)}`;
}
