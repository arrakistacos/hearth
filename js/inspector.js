// Inspector: edit the selected node's fields and tables (rows are patched individually).
import { NODE_TYPES, TYPES } from './model.js';
import { DEL } from './store.js';
import { esc, uid, num, money, pct, rowsOf, nextOrder, deepGet, PERIODS, relTime, monthLabel } from './util.js';
import { socketsOf } from './engine.js';

const PAGE = 60;
// a column is never narrower than its header text or a usable input for its type
const TYPE_MIN = { bool: 30, money: 76, number: 64, percent: 60, date: 122, month: 112, select: 92, period: 104, color: 44, computed: 70, text: 80 };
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
    const ae = document.activeElement; const keep = ae && this.el.contains(ae) && ae.dataset.path ? { path: ae.dataset.path, val: ae.value, s: ae.selectionStart, e: ae.selectionEnd, search: ae.dataset.search } : ae && this.el.contains(ae) && ae.dataset.search ? { search: ae.dataset.search, s: ae.selectionStart } : null;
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
      const el = keep.path ? this.el.querySelector(`[data-path="${CSS.escape(keep.path)}"]`) : this.el.querySelector(`[data-search="${CSS.escape(keep.search)}"]`);
      if (el) { if (keep.path && el.value !== keep.val && el.type !== 'checkbox') el.value = keep.val; el.focus(); try { el.setSelectionRange(keep.s, keep.e ?? keep.s); } catch { } }
    }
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
    if (item.f) return `<label class="fld"><span>${esc(item.label)}</span>${this.fieldHTML(n, item, `data.${item.f}`, deepGet(d, item.f))}</label>`;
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
  linesFor(n) {
    const out = new Set();
    const walk = (id, depth) => { if (depth > 4) return; for (const e of this.store.edges.values()) if (e.from.n === id) { const t = this.store.node(e.to.n); if (!t) continue; if (t.type === 'person') rowsOf(t.data.budget).forEach((l) => l.name && out.add(l.name)); else walk(t.id, depth + 1); } };
    walk(n.id, 0); return [...out].sort();
  }
  previewHTML(n, kind, r) {
    if (kind === 'funding') {
      const f = r.funding; if (!f) return '';
      const flows = f.flows || [];
      return `<div class="card-mini"><div class="cm-h">Funding</div>${flows.length ? flows.map((x) => `<div class="pl"><span>from ${esc(x.from)}${x.label ? ` · ${esc(x.label)}` : ''}</span><b>${money(x.monthly)}/mo</b></div>`).join('') : '<div class="muted sm">No money flowing in yet. Drag from a budget sheet’s orange <b>Allocate $</b> socket to this node’s <b>Funding</b> socket.</div>'}
        <div class="pl"><span>Status</span><b class="${f.state === 'bad' ? 'neg' : 'pos'}">${esc(f.text)}</b></div>${f.needed != null ? `<div class="pl"><span>Needed per month</span><b>${money(f.needed)}</b></div>` : ''}${f.projected != null ? `<div class="pl"><span>Projected by due date</span><b>${money(f.projected)}</b></div>` : ''}</div>`;
    }
    if (kind === 'feed') {
      const c = n.data.cache; const rows = c?.rows || [];
      const needGoogle = n.data.mode === 'api' && !this.app.fb?.googleToken?.();
      return `<div class="card-mini"><div class="cm-h">Feed</div>${needGoogle ? (this.app.fb ? '<button class="btn sm block" data-action="connectGoogle">Connect Google Sheets (read-only)</button>' : '<div class="flag info">The Sheets API needs Firebase sign-in (not available in local mode).</div>') : ''}${c?.error ? `<div class="flag amber">${esc(c.error)}</div>` : ''}<div class="pl"><span>Rows</span><b>${rows.length}</b></div><div class="pl"><span>Last fetched</span><b>${c?.fetchedAt ? new Date(c.fetchedAt).toLocaleString() : 'never'}</b></div>${c?.by ? `<div class="pl"><span>By</span><b>${esc(c.by)}</b></div>` : ''}
        ${rows.slice(-5).reverse().map((x) => `<div class="pl sm"><span>${esc(x.date)} · ${esc(x.desc || x.line)}</span><b>${money(num(x.amount), true)}</b></div>`).join('')}
        <p class="muted sm">${n.data.mode === 'csv' ? 'In Google Sheets: File → Share → Publish to web → pick the expense tab → CSV → copy the link. Anyone with that link can read the tab.' : 'Uses the Google account you signed in with (read-only Sheets access). Paste the spreadsheet URL; range like <code>'My Expenses'!B5:H</code> — the tab name exactly as it appears, in single quotes.'}</p></div>`;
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
