// Node type registry: sockets, defaults, inspector layout and compute functions.
import { toMap, flowAt, slugOf, keyRows, num, rowsOf, toMonthly, monthOf, monthDiff, addMonths, norm, sum, money, moneyShort, pct, PERIOD_SHORT, todayISO, monthLabel } from './util.js';

export const TYPES = {
  list: { label: 'List', color: '#c7c729' },
  ledger: { label: 'Transactions', color: '#63c763' },
  budget: { label: 'Budget lines', color: '#00c49a' },
  balances: { label: 'Balances', color: '#6c8cff' },
  flow: { label: 'Money flow', color: '#f0a040' },
  number: { label: 'Number', color: '#a1a1a1' },
  date: { label: 'Date', color: '#b07cf0' },
  table: { label: 'Table', color: '#45c8e6' },
  summary: { label: 'Summary', color: '#e86a9e' },
  any: { label: 'Any', color: '#d0d0d0' },
};

export function canConnect(from, to) {
  if (from === to) return true;
  if (to === 'any' || from === 'any' || to === 'summary') return true;
  if (to === 'number' && ['ledger', 'balances', 'table', 'list', 'budget'].includes(from)) return true;
  return false;
}

// header colors per category (Blender-ish)
export const CATS = {
  Lists: '#7a7a2e', Custom: '#7d5fb0', Sheets: '#2f6f8f', Plans: '#8a4a6f', Assets: '#3e6a46', Data: '#3d5c99', Math: '#4b4b8f', Output: '#933c3c', Layout: '#555',
};

const MONEY = { type: 'money' };
const flag = (sev, msg, extra = {}) => ({ sev, msg, ...extra });
const statusOf = (flags) => (flags.some((f) => f.sev === 'red') ? 'bad' : flags.some((f) => f.sev === 'amber') ? 'warn' : 'ok');
const listNames = (l) => (Array.isArray(l) ? l.map((x) => (typeof x === 'string' ? x : x?.name)).filter(Boolean) : []);
const flat = (arr) => (arr || []).flat().filter(Boolean);

// normalise ledger rows from a node's own rows map
export function normRows(map, owner, src) {
  return rowsOf(map).filter((r) => r.date || r.amount).map((r) => ({
    id: r.id, date: r.date || '', month: monthOf(r.date), line: r.line || '', desc: r.desc || '', amount: num(r.amount),
    category: r.category || '', owner: r.owner || owner || '', notes: r.notes || '', src,
  }));
}
const inPeriod = (row, ctx, period) => {
  if (period === 'month') return row.month === ctx.month;
  if (period === 'toDate') return row.month >= ctx.start && row.month <= ctx.month;
  if (period === 'year') return row.month.slice(0, 4) === ctx.month.slice(0, 4) && row.month <= ctx.month;
  if (period === 'last3') return row.month <= ctx.month && row.month > addMonths(ctx.month, -3);
  return true;
};

// funding math shared by goals / trips
function funding({ target, saved, monthly, due, ctx, status }) {
  const out = { target, saved, monthly, remaining: Math.max(0, target - saved) };
  out.progress = target > 0 ? Math.min(1, saved / target) : null;
  if (target <= 0) return { ...out, state: 'idle', text: 'No target' };
  if (saved >= target) return { ...out, state: 'done', text: 'Funded' };
  const dueM = due ? monthOf(due) : null;
  if (!dueM) {
    if (monthly > 0) { const m = Math.ceil(out.remaining / monthly); return { ...out, state: 'ok', text: `≈ ${m} mo to go`, eta: addMonths(ctx.month, m) }; }
    return { ...out, state: 'idle', text: 'Not funded yet' };
  }
  const left = Math.max(0, monthDiff(ctx.month, dueM));
  out.monthsLeft = left; out.needed = left > 0 ? out.remaining / left : out.remaining;
  out.projected = saved + monthly * left;
  if (left === 0 && saved < target) return { ...out, state: 'bad', text: `Due ${monthLabel(dueM)} — short ${money(out.remaining)}` };
  if (out.projected >= target - 0.5) return { ...out, state: 'ok', text: `On track for ${monthLabel(dueM)}` };
  return { ...out, state: status === 'Idea' ? 'idle' : 'bad', text: `Needs ${money(out.needed)}/mo, getting ${money(monthly)}` };
}

function flowSum(flows) { return sum(flat(flows), (f) => f.monthly); }

// ---------------------------------------------------------------------------
export const GOAL_STAGES = [
  { k: 'Draft', hint: 'proposal in work' }, { k: 'Open', hint: 'seeking funding' },
  { k: 'Completed', hint: 'funded & secured' }, { k: 'Closed', hint: 'abandoned' },
];

// Everything a property costs, one entry per thing someone can pay for: the fixed fields plus its Recurring costs table.
export function propertyCosts(n) {
  const d = n?.data || {}; const out = [];
  if (num(d.payment)) out.push({ key: 'payment', name: d.escrow ? 'Mortgage (with tax & insurance)' : 'Mortgage', monthly: num(d.payment), amount: num(d.payment), period: 'month', fixed: true });
  const hoa = d.hoaYear !== undefined ? num(d.hoaYear) / 12 : num(d.hoa); if (hoa) out.push({ key: 'hoa', name: 'HOA', monthly: hoa, amount: hoa, period: 'month', fixed: true });
  if (!d.escrow && (num(d.taxYear) || num(d.insYear))) out.push({ key: 'taxins', name: 'Property tax & insurance', monthly: (num(d.taxYear) + num(d.insYear)) / 12, amount: (num(d.taxYear) + num(d.insYear)) / 12, period: 'month', fixed: true });
  for (const c of rowsOf(d.costs)) if (String(c.item || '').trim()) out.push({ key: c.id, name: c.item, amount: num(c.amount), period: c.period || 'month', monthly: c.period === 'once' ? 0 : toMonthly(c.amount, c.period || 'month'), start: c.start || '', end: c.end || '', category: c.category || '' });
  return out;
}
// a cost's money in month m (respects Starts/Ends; one-time costs land in their Starts month)
export const costAt = (c, m) => ((c.start && m < c.start) || (c.end && m > c.end) ? 0 : c.period === 'once' ? (m === c.start ? c.amount : 0) : c.monthly);

export const NODE_TYPES = {
  // ------------------------------------------------------------------ lists
  categories: {
    label: 'Category List', cat: 'Lists', w: 200,
    desc: 'A shared list of categories (expense, asset, debt, income, account…). Wire it into budget sheets and logs so everyone uses the same names.',
    inputs: [{ k: 'base', label: 'Extend list', t: 'list' }],
    outputs: [{ k: 'list', label: 'List', t: 'list' }],
    defaults: () => ({ kind: 'expense', items: {} }),
    ui: [
      { f: 'kind', label: 'Kind', type: 'select', options: ['expense', 'asset', 'debt', 'income', 'account', 'custom'] },
      { table: 'items', label: 'Items', cols: [{ k: 'name', label: 'Name', type: 'text', w: 3 }, { k: 'color', label: 'Color', type: 'color', w: 1 }] },
    ],
    compute(node, inp) {
      const base = Array.isArray(inp.base) ? inp.base : [];
      const own = rowsOf(node.data.items).filter((r) => r.name).map((r) => ({ name: r.name, color: r.color }));
      const seen = new Set(); const list = [];
      for (const x of [...base, ...own]) { const k = norm(x.name); if (!seen.has(k)) { seen.add(k); list.push(x); } }
      return { out: { list }, preview: [{ chips: list.slice(0, 8).map((x) => x.name), more: Math.max(0, list.length - 8) }], summary: { metrics: [{ label: 'Items', value: list.length }] } };
    },
  },
  value: {
    label: 'Value', cat: 'Math', w: 170,
    desc: 'A single number — a rate, a target, a constant.',
    inputs: [], outputs: [{ k: 'value', label: 'Value', t: 'number' }],
    defaults: () => ({ value: 0, format: 'money' }),
    ui: [{ f: 'value', label: 'Value', type: 'number' }, { f: 'format', label: 'Format', type: 'select', options: ['money', 'percent', 'number'] }],
    compute(node) { const v = num(node.data.value); return { out: { value: v }, preview: [{ big: fmtVal(v, node.data.format) }] }; },
  },
  date: {
    label: 'Date', cat: 'Math', w: 170,
    desc: 'A date: fixed, today, or N months from now.',
    inputs: [], outputs: [{ k: 'date', label: 'Date', t: 'date' }],
    defaults: () => ({ mode: 'fixed', date: todayISO(), offset: 0 }),
    ui: [{ f: 'mode', label: 'Mode', type: 'select', options: ['fixed', 'today', 'offset'] }, { f: 'date', label: 'Date', type: 'date', show: (d) => d.mode === 'fixed' }, { f: 'offset', label: 'Months from viewing month', type: 'number', show: (d) => d.mode === 'offset' }],
    compute(node, inp, ctx) {
      const d = node.data; let v = d.date;
      if (d.mode === 'today') v = todayISO(); else if (d.mode === 'offset') v = `${addMonths(ctx.month, num(d.offset))}-01`;
      return { out: { date: v }, preview: [{ big: v || '—' }] };
    },
  },
  math: {
    label: 'Math', cat: 'Math', w: 180,
    desc: 'Combine two numbers. Unconnected inputs use the values typed here.',
    inputs: [{ k: 'a', label: 'A', t: 'number' }, { k: 'b', label: 'B', t: 'number' }],
    outputs: [{ k: 'value', label: 'Result', t: 'number' }],
    defaults: () => ({ op: 'add', a: 0, b: 0, format: 'money' }),
    ui: [{ f: 'op', label: 'Operation', type: 'select', options: ['add', 'subtract', 'multiply', 'divide', 'min', 'max', 'percent of'] }, { f: 'a', label: 'A (if unlinked)', type: 'number' }, { f: 'b', label: 'B (if unlinked)', type: 'number' }, { f: 'format', label: 'Format', type: 'select', options: ['money', 'percent', 'number'] }],
    compute(node, inp) {
      const a = inp.a ?? num(node.data.a), b = inp.b ?? num(node.data.b);
      const v = { add: a + b, subtract: a - b, multiply: a * b, divide: b ? a / b : 0, min: Math.min(a, b), max: Math.max(a, b), 'percent of': b ? a / b : 0 }[node.data.op] ?? 0;
      return { out: { value: v }, preview: [{ big: fmtVal(v, node.data.format) }] };
    },
  },
  formula: {
    label: 'Formula', cat: 'Math', w: 220,
    desc: 'JavaScript expression over inputs a–d plus helpers (sum, by, money…). Returns a number, list or table.',
    inputs: ['a', 'b', 'c', 'd'].map((k) => ({ k, label: k.toUpperCase(), t: 'any' })),
    outputs: [{ k: 'value', label: 'Result', t: 'any' }],
    defaults: () => ({ expr: 'sum(a, "amount")', format: 'money' }),
    ui: [{ f: 'expr', label: 'Expression', type: 'code' }, { f: 'format', label: 'Format', type: 'select', options: ['money', 'percent', 'number'] }],
    compute(node, inp, ctx) {
      try {
        const v = ctx.evalExpr(node.data.expr, { a: inp.a, b: inp.b, c: inp.c, d: inp.d });
        const big = typeof v === 'number' ? fmtVal(v, node.data.format) : Array.isArray(v) ? `${v.length} items` : String(v ?? '—').slice(0, 40);
        return { out: { value: v }, preview: [{ big }] };
      } catch (e) { return { out: { value: null }, flags: [flag('amber', `Formula error: ${e.message}`)], preview: [{ l: 'Error', v: e.message.slice(0, 40), c: 'neg' }] }; }
    },
  },

  // ------------------------------------------------------------------ data
  ledger: {
    label: 'Expense Log', cat: 'Data', w: 230,
    desc: 'Transactions (receipts, statement lines). Line item should match a budget line; category is filled from it.',
    inputs: [{ k: 'cats', label: 'Categories', t: 'list' }, { k: 'merge', label: 'Merge logs', t: 'ledger', multi: true }],
    outputs: [{ k: 'ledger', label: 'Transactions', t: 'ledger' }, { k: 'total', label: 'This month', t: 'number' }],
    defaults: () => ({ owner: '', rows: {} }),
    ui: [
      { f: 'owner', label: 'Owner', type: 'text' },
      { table: 'rows', label: 'Transactions', ledger: true, sort: (a, b) => String(b.date).localeCompare(String(a.date)), cols: [
        { k: 'date', label: 'Date', type: 'date', w: 1.3 }, { k: 'line', label: 'Line item', type: 'text', w: 1.6, options: 'lines' }, { k: 'desc', label: 'Description / store', type: 'text', w: 2 },
        { k: 'amount', label: 'Amount', type: 'money', w: 1 }, { k: 'category', label: 'Category', type: 'select', options: 'in:cats', w: 1.4 }, { k: 'notes', label: 'Notes', type: 'text', w: 1.5 }] },
    ],
    compute(node, inp, ctx) {
      const own = normRows(node.data.rows, node.data.owner, node.title);
      const rows = [...own, ...flat(inp.merge)];
      const m = rows.filter((r) => r.month === ctx.month);
      const last = own.reduce((a, r) => (r.date > a ? r.date : a), '');
      const flags = [];
      const nocat = own.filter((r) => !r.category && !r.line).length;
      if (nocat) flags.push(flag('info', `${nocat} transaction${nocat > 1 ? 's' : ''} without a line item or category`));
      return { out: { ledger: rows, total: sum(m, 'amount') }, flags, preview: [{ l: `${monthLabel(ctx.month)}`, v: money(sum(m, 'amount')) }, { l: 'Rows', v: rows.length }, { l: 'Latest', v: last || '—' }], summary: { metrics: [{ label: 'This month', value: sum(m, 'amount'), fmt: 'money' }] } };
    },
  },
  sheetfeed: {
    label: 'Google Sheet Feed', cat: 'Data', w: 240,
    desc: 'Pulls expense rows from one tab of a Google Sheet (the one Gemini updates). Paste the sheet link and the tab name. “Link” mode needs the sheet shared as “anyone with the link can view” (or published to the web); “Private” mode reads it through your own Google sign-in.',
    inputs: [{ k: 'cats', label: 'Categories', t: 'list' }], outputs: [{ k: 'ledger', label: 'Transactions', t: 'ledger' }, { k: 'total', label: 'This month', t: 'number' }],
    defaults: () => ({ mode: 'api', url: '', tab: '', range: '', owner: '', auto: true, overrides: {}, map: { date: 'Date', line: 'Line item', desc: 'Description / store', amount: 'Amount', category: 'Category', notes: 'Notes' }, cache: null }),
    ui: [
      { f: 'owner', label: 'Owner', type: 'text' },
      { f: 'mode', label: 'Source', type: 'select', options: ['api', 'csv'], labels: { api: 'Private — Google Sheets API (your Google sign-in)', csv: 'Link — shared or published sheet' } },
      { f: 'url', label: 'Google Sheet link', type: 'text', placeholder: 'https://docs.google.com/spreadsheets/d/…' },
      { f: 'tab', label: 'Tab name', type: 'text', placeholder: 'e.g. Orlando (blank = first tab)' },
      { f: 'auto', label: 'Refresh when the app opens', type: 'bool' },
      { group: 'Advanced: range & column headers', fields: [{ f: 'range', label: 'Range (Private mode, used when Tab name is blank)', type: 'text', placeholder: "'Tab name'!A:G" }, ...['date', 'line', 'desc', 'amount', 'category', 'notes'].map((k) => ({ f: `map.${k}`, label: `${k} column`, type: 'text' }))] },
      { action: 'syncFeed', label: 'Fetch now' },
      { preview: 'feed' },
      { preview: 'feedrows' },
    ],
    compute(node, inp, ctx) {
      const c = node.data.cache; const flags = []; const ov = node.data.overrides || {};
      // your edits (line item / category / skip) live in overrides keyed by a stable row hash, so refetching never undoes or duplicates them
      const feedRows = keyRows(c?.rows).map((r) => {
        const o = ov[r.k] || {};
        return { ...r, id: r.k, month: monthOf(r.date), amount: num(r.amount), owner: r.owner || node.data.owner || '', src: node.title,
          sheetLine: r.line || '', sheetCategory: r.category || '', line: o.line ?? r.line ?? '', category: o.category ?? r.category ?? '', skip: !!o.skip, edited: Object.keys(o).length > 0 };
      });
      const rows = feedRows.filter((r) => !r.skip);
      const cats = listNames(inp.cats).map(norm);
      if (cats.length) { const off = rows.filter((r) => r.category && !cats.includes(norm(r.category))); if (off.length) flags.push(flag('info', `${off.length} row${off.length > 1 ? 's use' : ' uses'} categories not in the list (${[...new Set(off.map((r) => r.category))].slice(0, 4).join(', ')})`, { key: 'offcats' })); }
      const orphan = Object.keys(ov).filter((k) => !feedRows.some((r) => r.k === k)).length;
      if (c?.error) flags.push(flag('amber', `Feed error: ${c.error}`));
      else if (!c?.fetchedAt) flags.push(flag('info', 'Feed has not been fetched yet'));
      else if (Date.now() - c.fetchedAt > 3 * 864e5) flags.push(flag('info', `Feed last fetched ${new Date(c.fetchedAt).toLocaleDateString()}`));
      const m = rows.filter((r) => r.month === ctx.month);
      return { out: { ledger: rows, total: sum(m, 'amount') }, flags, feedRows, orphan, preview: [{ l: monthLabel(ctx.month), v: money(sum(m, 'amount')) }, { l: 'Rows', v: rows.length }, ...(feedRows.some((r) => r.edited) ? [{ l: 'Edited by you', v: feedRows.filter((r) => r.edited).length }] : []), { l: 'Fetched', v: c?.fetchedAt ? new Date(c.fetchedAt).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'never' }] };
    },
  },
  filter: {
    label: 'Filter Transactions', cat: 'Data', w: 220,
    desc: 'Keep only matching transactions — by owner, category, text, period or amount. Feed the result to a trip, property or business.',
    inputs: [{ k: 'ledger', label: 'Transactions', t: 'ledger', multi: true }, { k: 'cats', label: 'Only these categories', t: 'list' }],
    outputs: [{ k: 'ledger', label: 'Transactions', t: 'ledger' }, { k: 'total', label: 'Total', t: 'number' }],
    defaults: () => ({ owner: '', categories: '', lines: '', text: '', period: 'all', min: '', max: '' }),
    ui: [
      { f: 'owner', label: 'Owner is', type: 'text', placeholder: 'any' }, { f: 'categories', label: 'Category in (comma list)', type: 'text' },
      { f: 'lines', label: 'Line item in (comma list)', type: 'text' }, { f: 'text', label: 'Description contains', type: 'text' },
      { f: 'period', label: 'Period', type: 'select', options: ['all', 'month', 'last3', 'year', 'toDate', 'range'], labels: { all: 'All time', month: 'Viewing month', last3: 'Last 3 months', year: 'This year to date', toDate: 'Since tracking start', range: 'Date range' } },
      { f: 'from', label: 'From', type: 'date', show: (d) => d.period === 'range' }, { f: 'to', label: 'To', type: 'date', show: (d) => d.period === 'range' },
      { f: 'min', label: 'Min amount', type: 'number' }, { f: 'max', label: 'Max amount', type: 'number' },
    ],
    compute(node, inp, ctx) {
      const d = node.data; let rows = flat(inp.ledger);
      const list = (s) => String(s || '').split(',').map(norm).filter(Boolean);
      const cats = [...list(d.categories), ...listNames(inp.cats).map(norm)], lines = list(d.lines), txt = norm(d.text);
      rows = rows.filter((r) => (!d.owner || norm(r.owner) === norm(d.owner)) && (!cats.length || cats.includes(norm(r.category))) && (!lines.length || lines.includes(norm(r.line)))
        && (!txt || norm(`${r.desc} ${r.notes} ${r.line}`).includes(txt)) && (d.min === '' || d.min == null || r.amount >= num(d.min)) && (d.max === '' || d.max == null || r.amount <= num(d.max))
        && (d.period === 'range' ? (!d.from || r.date >= d.from) && (!d.to || r.date <= d.to) : inPeriod(r, ctx, d.period)));
      return { out: { ledger: rows, total: sum(rows, 'amount') }, preview: [{ l: 'Matches', v: rows.length }, { l: 'Total', v: money(sum(rows, 'amount')) }] };
    },
  },
  aggregate: {
    label: 'Sum By', cat: 'Data', w: 210,
    desc: 'Group transactions and total them — by category, month, owner, line item or store.',
    inputs: [{ k: 'ledger', label: 'Transactions', t: 'ledger', multi: true }],
    outputs: [{ k: 'table', label: 'Table', t: 'table' }, { k: 'total', label: 'Total', t: 'number' }],
    defaults: () => ({ by: 'category', period: 'month' }),
    ui: [{ f: 'by', label: 'Group by', type: 'select', options: ['category', 'month', 'owner', 'line', 'desc'] }, { f: 'period', label: 'Period', type: 'select', options: ['all', 'month', 'last3', 'year', 'toDate'] }],
    compute(node, inp, ctx) {
      const rows = flat(inp.ledger).filter((r) => inPeriod(r, ctx, node.data.period));
      const m = new Map(); for (const r of rows) { const k = r[node.data.by] || '(none)'; const o = m.get(k) || { key: k, value: 0, count: 0 }; o.value += r.amount; o.count++; m.set(k, o); }
      let table = [...m.values()]; table.sort(node.data.by === 'month' ? (a, b) => a.key.localeCompare(b.key) : (a, b) => b.value - a.value);
      return { out: { table, total: sum(rows, 'amount') }, preview: table.slice(0, 5).map((r) => ({ l: node.data.by === 'month' ? monthLabel(r.key) : r.key, v: money(r.value) })) };
    },
  },

  // ------------------------------------------------------------------ sheets
  person: {
    label: 'Budget Sheet', cat: 'Sheets', w: 260,
    desc: 'One person (or the joint household): income, monthly budget lines, account balances, debts and cards. Spending comes in from expense logs; allocations go out to goals, trips and properties on the orange socket.',
    inputs: [
      { k: 'expenseCats', label: 'Expense categories', t: 'list' }, { k: 'assetCats', label: 'Asset categories', t: 'list' }, { k: 'debtCats', label: 'Debt categories', t: 'list' },
      { k: 'incomeCats', label: 'Income categories', t: 'list' }, { k: 'accountCats', label: 'Account list', t: 'list' }, { k: 'expenses', label: 'Expenses', t: 'ledger', multi: true },
      { k: 'funding', label: 'Transfers in', t: 'flow', multi: true },
    ],
    outputs: [
      { k: 'summary', label: 'Summary', t: 'summary' }, { k: 'allocate', label: 'Allocate $', t: 'flow' }, { k: 'budget', label: 'Budget lines', t: 'budget' },
      { k: 'balances', label: 'Balances', t: 'balances' }, { k: 'ledger', label: 'Transactions', t: 'ledger' }, { k: 'surplus', label: 'Free cash /mo', t: 'number' }, { k: 'netWorth', label: 'Net worth', t: 'number' },
    ],
    defaults: () => ({ owner: '', kind: 'individual', income: {}, budget: {}, balances: {}, cards: {}, profile: {}, notes: '' }),
    ui: [
      { f: 'owner', label: 'Owner name', type: 'text' }, { f: 'kind', label: 'Kind', type: 'select', options: ['individual', 'joint'] },
      { f: 'mainAccount', label: 'Main account (income, spending and transfers that don’t name one)', type: 'account' },
      { table: 'income', label: 'Income', cols: [{ k: 'name', label: 'Source', type: 'text', w: 2 }, { k: 'category', label: 'Kind', type: 'select', options: 'in:incomeCats', w: 1.3 }, { k: 'amount', label: 'Amount', type: 'money', w: 1.1 }, { k: 'period', label: 'Per', type: 'period', w: 1.2 }, { k: 'account', label: 'Deposits to', type: 'account', w: 1.3, title: 'Which account this income lands in (blank = main account)' }, { k: 'notes', label: 'Notes', type: 'text', w: 1.5 }] },
      { preview: 'plan' },
      { table: 'budget', label: 'Monthly budget', computed: 'lineStats', cols: [{ k: 'name', label: 'Line item', type: 'text', w: 2 }, { k: 'category', label: 'Category', type: 'select', options: 'in:expenseCats', w: 1.4 }, { k: 'kind', label: 'Kind', type: 'select', options: ['Expense', 'Saving'], w: 1 }, { k: 'amount', label: 'Amount', type: 'money', w: 1 }, { k: 'period', label: 'Per', type: 'period', w: 1.1 }, { k: 'account', label: 'Account', type: 'account', w: 1.3, title: 'Expense: the account it is paid from (a credit card adds to that debt). Saving: the account it saves into. Blank = main account' }, { k: 'household', label: 'In household', type: 'bool', w: 0.8, def: true, title: 'Count in household totals (untick when the same bill is already on Joint)' }, { k: '_spent', label: 'Spent', type: 'computed', w: 1 }] },
      { preview: 'allocations' },
      { table: 'balances', label: 'Accounts, assets & debts', cols: [{ k: 'name', label: 'Account', type: 'text', w: 2 }, { k: 'side', label: 'Side', type: 'select', options: ['asset', 'liability'], w: 1 }, { k: 'type', label: 'Type', type: 'select', options: (d, inp, row) => listNames(row?.side === 'liability' ? inp.debtCats : inp.assetCats), w: 1.3 }, { k: 'institution', label: 'Institution', type: 'select', options: 'in:accountCats', w: 1.2 }, { k: 'value', label: 'Balance', type: 'money', w: 1.1, history: true }, { k: 'rate', label: 'Rate', type: 'percent', w: 0.8 }, { k: 'payment', label: 'Pmt/mo', type: 'money', w: 0.9 }, { k: '_out', label: 'Allocated', type: 'computed', fmt: 'out', w: 1 }, { k: 'notes', label: 'Notes', type: 'text', w: 1.3 }], computed: 'acctStats' },
      { table: 'cards', label: 'Credit cards', collapsed: true, cols: [{ k: 'name', label: 'Card', type: 'text', w: 2 }, { k: 'limit', label: 'Limit', type: 'money', w: 1 }, { k: 'dueDay', label: 'Due day', type: 'number', w: 0.7 }, { k: 'annualFee', label: 'Annual fee', type: 'money', w: 0.9 }, { k: 'feeMonth', label: 'Fee month', type: 'select', options: ['', 'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'], w: 1.1 }, { k: 'notes', label: 'Notes', type: 'text', w: 1.5 }] },
      { table: 'profile', label: 'Profile & to-dos', collapsed: true, cols: [{ k: 'item', label: 'Item', type: 'text', w: 2 }, { k: 'value', label: 'Value', type: 'text', w: 1.5 }, { k: 'notes', label: 'Notes', type: 'text', w: 2 }] },
      { f: 'notes', label: 'Notes', type: 'textarea' },
    ],
    compute(node, inp, ctx) {
      const d = node.data, owner = d.owner || node.title, flags = [];
      const rows = flat(inp.expenses).map((r) => (r.owner ? r : { ...r, owner }));
      const lines = rowsOf(d.budget).filter((l) => l.name || l.amount).map((l) => {
        const factor = ctx.adjust(l, node);
        const base = toMonthly(l.amount, l.period || 'month');
        return { id: l.id, name: l.name || '(unnamed)', category: l.category || '', kind: l.kind || 'Expense', household: l.household !== false, period: l.period || 'month', amount: num(l.amount), baseMonthly: base, monthly: base * factor, factor, owner, spent: 0, spentToDate: 0, notes: l.notes };
      });
      const byName = new Map(lines.map((l) => [norm(l.name), l]));
      const nToDate = Math.max(1, monthDiff(ctx.start, ctx.month) + 1);
      const cat = new Map(); const ensure = (c) => { if (!cat.has(c)) cat.set(c, { name: c, budget: 0, spent: 0, spentToDate: 0, budgetToDate: 0, hBudget: 0, hSpent: 0 }); return cat.get(c); };
      for (const l of lines) { if (l.kind !== 'Expense') continue; const c = ensure(l.category || 'Uncategorized'); c.budget += l.monthly; c.budgetToDate += l.monthly * nToDate; if (l.household) c.hBudget += l.monthly; }
      let spentMonth = 0, spentHousehold = 0, spentToDate = 0; const unmatched = [];
      const rowsOut = rows.map((r) => {
        const l = byName.get(norm(r.line));
        const category = (l && l.category) || r.category || 'Uncategorized';
        const household = l ? l.household : true;
        const row = { ...r, category, household, lineId: l?.id };
        const inMonth = r.month === ctx.month, toDate = r.month >= ctx.start && r.month <= ctx.month;
        if (l) { if (inMonth) l.spent += r.amount; if (toDate) l.spentToDate += r.amount; } else if (inMonth) unmatched.push(row);
        const c = ensure(category);
        if (inMonth) { c.spent += r.amount; spentMonth += r.amount; if (household) { c.hSpent += r.amount; spentHousehold += r.amount; } }
        if (toDate) { c.spentToDate += r.amount; spentToDate += r.amount; }
        return row;
      });
      for (const l of lines) l.budgetToDate = l.monthly * nToDate;
      // flags: budget violations (actual > plan)
      for (const l of lines) {
        if (l.kind !== 'Expense') continue;
        if (l.monthly > 0 && l.spent > l.monthly + 0.5) flags.push(flag(l.spent > l.monthly * 1.25 ? 'red' : 'amber', `${l.name}: ${money(l.spent)} spent vs ${money(l.monthly)} budget`, { key: `line:${l.id}`, kind: 'budget', category: l.category, line: l.name }));
        else if (l.monthly <= 0 && l.spent > 0.5) flags.push(flag('amber', `${l.name}: ${money(l.spent)} spent with no budget`, { key: `line:${l.id}`, kind: 'budget', category: l.category, line: l.name }));
      }
      if (unmatched.length) {
        const byCat = new Map(); unmatched.forEach((r) => byCat.set(r.category, (byCat.get(r.category) || 0) + r.amount));
        for (const [c, v] of byCat) { const cc = cat.get(c); if (cc && cc.budget <= 0 && v > 0.5) flags.push(flag('amber', `${money(v)} of ${c} spending isn't on any budget line`, { key: `cat:${c}`, kind: 'budget', category: c })); }
      }
      const ecats = listNames(inp.expenseCats).map(norm);
      if (ecats.length) {
        const bad = [...new Set(lines.filter((l) => l.category && !ecats.includes(norm(l.category))).map((l) => l.category))];
        if (bad.length) flags.push(flag('info', `Categories not in the shared list: ${bad.join(', ')}`));
      }
      const income = rowsOf(d.income).map((r) => ({ ...r, monthly: toMonthly(r.amount, r.period || 'month') }));
      const incomeMonthly = sum(income, 'monthly');
      const expenseBudget = sum(lines.filter((l) => l.kind === 'Expense'), 'monthly');
      const savingLines = sum(lines.filter((l) => l.kind === 'Saving'), 'monthly');
      const flowsOut = ctx.flowsOut(node.id);
      // every allocation should name the account (asset or debt) that pays for it
      const acctStats = {};
      for (const f of flowsOut) if (f.account && !f.accountMissing) { const a = (acctStats[f.account] ||= { out: 0, to: [] }); a.out += f.monthly; a.to.push(f.to); }
      const noAcct = flowsOut.filter((f) => !f.account), gone = flowsOut.filter((f) => f.accountMissing), onDebt = flowsOut.filter((f) => f.accountSide === 'liability');
      if (noAcct.length) flags.push(flag('amber', `Pick the account that pays for: ${noAcct.map((f) => f.to).join(', ')}`, { key: 'noacct' }));
      if (gone.length) flags.push(flag('amber', `Allocation to ${gone.map((f) => f.to).join(', ')} uses an account that was deleted`, { key: 'goneacct' }));
      for (const f of onDebt) flags.push(flag('info', `${f.to} is funded from ${f.accountName} (debt) — ${money(f.monthly)}/mo added to what you owe`, { key: `debt:${f.edgeId}` }));
      const allocations = sum(flowsOut, 'monthly');
      const transfersIn = flowSum(inp.funding);
      const surplus = incomeMonthly + transfersIn - expenseBudget - savingLines - allocations;
      const unfunded = incomeMonthly + transfersIn <= 0 && expenseBudget + savingLines > 0;
      if (unfunded) flags.push(flag('amber', `Nothing funds this sheet's ${money(expenseBudget + savingLines)}/mo — drag each person's “Allocate $” into its “Transfers in” socket`, { key: 'unfunded' }));
      else if (surplus < -0.5) flags.push(flag('red', `Over-allocated: plan spends ${money(-surplus)}/mo more than ${transfersIn ? 'income + transfers' : 'income'}`, { key: 'surplus' }));
      const balances = rowsOf(d.balances).filter((b) => b.name || b.value).map((b) => ({ id: b.id, name: b.name, type: b.type || '', side: b.side || 'asset', institution: b.institution || '', value: num(b.value), rate: b.rate, payment: num(b.payment), history: b.history || {}, owner, nodeId: node.id }));
      const assets = sum(balances.filter((b) => b.side !== 'liability'), 'value');
      const liabilities = sum(balances.filter((b) => b.side === 'liability'), 'value');
      const netWorth = assets - liabilities;
      // cards: fees due soon, utilisation
      const nextM = addMonths(ctx.month, 1); const MN = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
      for (const c of rowsOf(d.cards)) {
        if (num(c.annualFee) > 0 && c.feeMonth) { const fm = MN.indexOf(norm(c.feeMonth)) + 1; if (fm && (fm === +ctx.month.slice(5) || fm === +nextM.slice(5))) flags.push(flag('info', `${c.name}: ${money(num(c.annualFee))} annual fee in ${c.feeMonth}`, { key: `fee:${c.id}` })); }
      }
      const left = expenseBudget - spentMonth;
      const status = statusOf(flags);
      return {
        out: { summary: null, allocate: null, budget: lines, balances, ledger: rowsOut, surplus, netWorth },
        flags, lineStats: Object.fromEntries(lines.map((l) => [l.id, l])), acctStats,
        preview: [
          transfersIn ? { l: 'Transfers in', v: `${moneyShort(transfersIn)}/mo` } : { l: 'Income', v: `${moneyShort(incomeMonthly)}/mo` }, { l: 'Budget', v: `${moneyShort(expenseBudget)}/mo` }, ...(allocations ? [{ l: 'Allocated', v: `${moneyShort(allocations)}/mo` }] : []),
          { l: `Spent ${monthLabel(ctx.month)}`, v: moneyShort(spentMonth), c: spentMonth > expenseBudget ? 'neg' : '' },
          unfunded ? { l: 'Needs funding', v: `${moneyShort(-surplus)}/mo`, c: 'warn' } : { l: 'Free cash', v: `${moneyShort(surplus)}/mo`, c: surplus < 0 ? 'neg' : 'pos' }, { l: 'Net worth', v: moneyShort(netWorth), c: netWorth < 0 ? 'neg' : '' },
          ...(flags.length ? [{ l: 'Flags', v: flags.filter((f) => f.sev !== 'info').length, c: status === 'bad' ? 'neg' : status === 'warn' ? 'warn' : '' }] : []),
        ],
        summary: {
          kind: d.kind === 'joint' ? 'Joint sheet' : 'Budget sheet', owner, status, statusText: status === 'ok' ? 'Within budget' : `${flags.filter((f) => f.sev !== 'info').length} issues`,
          progress: expenseBudget > 0 ? spentMonth / expenseBudget : null,
          metrics: [{ label: transfersIn ? 'In/mo' : 'Income/mo', value: incomeMonthly + transfersIn, fmt: 'money' }, { label: 'Budget/mo', value: expenseBudget, fmt: 'money' }, { label: 'Spent', value: spentMonth, fmt: 'money' }, { label: 'Left', value: left, fmt: 'money' }, { label: 'Free cash/mo', value: surplus, fmt: 'money' }, { label: 'Net worth', value: netWorth, fmt: 'money' }],
          incomeMonthly, transfersIn, flowsIn: flat(inp.funding), expenseBudget, savingLines, allocations, surplus, spentMonth, spentHousehold, spentToDate, left, assets, liabilities, netWorth, balances, lines, categories: [...cat.values()], income, flowsOut,
          householdBudget: sum(lines.filter((l) => l.kind === 'Expense' && l.household), 'monthly'), householdSavings: sum(lines.filter((l) => l.kind === 'Saving' && l.household), 'monthly'),
        },
      };
    },
  },

  // ------------------------------------------------------------------ plans
  goal: {
    label: 'Goal', cat: 'Plans', w: 230,
    desc: 'Something to save toward — with a target and optional due date. Money flows in on the orange socket; the goal tells you if it is on track. Lifecycle: Draft (proposal in work) → Open (seeking funding) → Completed (funded & secured) or Closed (abandoned).',
    inputs: [{ k: 'funding', label: 'Funding', t: 'flow', multi: true }, { k: 'spend', label: 'Spending', t: 'ledger', multi: true }, { k: 'due', label: 'Due date', t: 'date' }],
    outputs: [{ k: 'summary', label: 'Summary', t: 'summary' }, { k: 'remaining', label: 'Remaining', t: 'number' }, { k: 'needed', label: 'Needed /mo', t: 'number' }],
    defaults: () => ({ stage: 'Draft', target: 0, saved: 0, due: '', priority: 'Medium', notes: '' }),
    ui: [{ f: 'stage', label: 'Status', type: 'select', def: 'Open', options: GOAL_STAGES.map((s) => s.k), labels: Object.fromEntries(GOAL_STAGES.map((s) => [s.k, `${s.k} — ${s.hint}`])) },
      { f: 'target', label: 'Target', type: 'money' }, { f: 'saved', label: 'Saved so far', type: 'money' }, { f: 'due', label: 'Due date', type: 'date' }, { f: 'priority', label: 'Priority', type: 'select', options: ['High', 'Medium', 'Low', 'Someday'] }, { preview: 'funding' }, { f: 'notes', label: 'Notes', type: 'textarea' }],
    compute(node, inp, ctx) {
      const d = node.data; const stage = d.stage || 'Open'; const monthly = flowSum(inp.funding); const due = inp.due || d.due;
      const f = funding({ target: num(d.target), saved: num(d.saved), monthly, due, ctx });
      const spent = sum(flat(inp.spend), 'amount'); const flags = [];
      let st, text;
      if (stage === 'Open') {
        if (f.state === 'bad') flags.push(flag(d.priority === 'Someday' ? 'amber' : (f.monthsLeft ?? 0) <= 6 ? 'red' : 'amber', `${node.title}: ${f.text}`, { key: 'funding' }));
        if (num(d.target) > 0 && spent > num(d.target)) flags.push(flag('red', `${node.title}: spent ${money(spent)} — over the ${money(num(d.target))} target`, { key: 'spend' }));
        st = flags.length ? statusOf(flags) : f.state; text = f.text;
      } else if (stage === 'Draft') {
        st = 'draft'; text = num(d.target) > 0 ? (f.needed != null ? `Draft · would need ${money(f.needed)}/mo` : `Draft · ${money(num(d.target))} target`) : 'Draft';
        if (monthly > 0) flags.push(flag('info', `${node.title} is still a draft but already receives ${money(monthly)}/mo`, { key: 'draftfunded' }));
      } else { // Completed / Closed: money should stop flowing in
        st = stage === 'Completed' ? 'done' : 'closed'; text = stage === 'Completed' ? `Completed${num(d.saved) ? ` · ${money(num(d.saved))} secured` : ''}` : 'Closed';
        if (monthly > 0) flags.push(flag('amber', `${node.title} is ${stage.toLowerCase()} but still receives ${money(monthly)}/mo — stop the allocation`, { key: 'stillfunded' }));
      }
      return {
        out: { summary: null, remaining: stage === 'Open' || stage === 'Draft' ? f.remaining : 0, needed: stage === 'Open' ? f.needed ?? 0 : 0 }, flags, funding: { ...f, flows: flat(inp.funding) },
        preview: [{ chip: stage, cls: `stage-${stage.toLowerCase()}` }, { bar: stage === 'Completed' ? 1 : f.progress ?? 0, state: st }, { l: 'Target', v: money(num(d.target)) }, { l: 'Funding', v: `${money(monthly)}/mo` }, { l: text, v: '', c: st === 'bad' ? 'neg' : st === 'ok' || st === 'done' ? 'pos' : '' }],
        summary: { kind: `Goal · ${stage}`, stage, status: st, statusText: text, progress: stage === 'Completed' ? 1 : f.progress, target: f.target, saved: f.saved, monthly, needed: stage === 'Open' ? f.needed : null, due, spent, metrics: [{ label: 'Target', value: f.target, fmt: 'money' }, { label: 'Saved', value: f.saved, fmt: 'money' }, { label: 'Funding/mo', value: monthly, fmt: 'money' }, ...(stage === 'Open' && f.needed != null ? [{ label: 'Needed/mo', value: f.needed, fmt: 'money' }] : [])] },
      };
    },
  },
  trip: {
    label: 'Trip', cat: 'Plans', w: 240,
    desc: 'A trip with line-item budget (flights, hotel, food…), funding flows and actual spending. Points can offset the cash cost.',
    inputs: [{ k: 'funding', label: 'Funding', t: 'flow', multi: true }, { k: 'spend', label: 'Spending', t: 'ledger', multi: true }, { k: 'points', label: 'Points value', t: 'number' }],
    outputs: [{ k: 'summary', label: 'Summary', t: 'summary' }, { k: 'cost', label: 'Cash cost', t: 'number' }],
    defaults: () => ({ destination: '', start: '', end: '', status: 'Idea', saved: 0, usePoints: 0, items: {}, notes: '' }),
    ui: [{ f: 'destination', label: 'Destination', type: 'text' }, { f: 'status', label: 'Status', type: 'select', options: ['Idea', 'Planning', 'Booked', 'Done'] }, { f: 'start', label: 'Leave', type: 'date' }, { f: 'end', label: 'Return', type: 'date' }, { f: 'saved', label: 'Saved so far', type: 'money' }, { f: 'usePoints', label: 'Points $ to apply', type: 'money' },
      { table: 'items', label: 'Budget items', cols: [{ k: 'name', label: 'Item', type: 'text', w: 2 }, { k: 'budget', label: 'Budget', type: 'money', w: 1 }, { k: 'actual', label: 'Actual', type: 'money', w: 1 }, { k: 'notes', label: 'Notes', type: 'text', w: 2 }] }, { preview: 'funding' }, { f: 'notes', label: 'Notes', type: 'textarea' }],
    compute(node, inp, ctx) {
      const d = node.data; const items = rowsOf(d.items); const flags = [];
      const budget = sum(items, 'budget') || num(d.budget);
      const pts = Math.min(num(d.usePoints) || 0, inp.points ?? Infinity);
      const cost = Math.max(0, budget - pts);
      const spentLedger = sum(flat(inp.spend), 'amount'); const spentItems = sum(items, 'actual'); const spent = spentItems + spentLedger;
      for (const it of items) if (num(it.budget) > 0 && num(it.actual) > num(it.budget) + 0.5) flags.push(flag('amber', `${node.title} · ${it.name}: ${money(num(it.actual))} vs ${money(num(it.budget))}`, { key: `item:${it.id}` }));
      if (budget > 0 && spent > budget + 0.5) flags.push(flag('red', `${node.title}: spent ${money(spent)} of ${money(budget)} budget`, { key: 'spent' }));
      const monthly = flowSum(inp.funding);
      const f = funding({ target: cost, saved: num(d.saved), monthly, due: d.start, ctx, status: d.status });
      if (d.status !== 'Done' && f.state === 'bad') flags.push(flag(d.status === 'Booked' ? 'red' : 'amber', `${node.title}: ${f.text}`, { key: 'funding' }));
      const st = d.status === 'Done' ? 'done' : flags.length ? statusOf(flags) : f.state;
      return {
        out: { summary: null, cost }, flags, funding: { ...f, flows: flat(inp.funding) },
        preview: [{ chip: d.status || 'Idea' }, { bar: f.progress ?? 0, state: st }, { l: 'Cost', v: money(cost) }, ...(d.start ? [{ l: 'Leave', v: d.start }] : []), { l: 'Funding', v: `${money(monthly)}/mo` }, ...(spent ? [{ l: 'Spent', v: money(spent), c: spent > budget ? 'neg' : '' }] : [])],
        summary: { kind: `Trip · ${d.status || 'Idea'}`, status: st, statusText: d.status === 'Idea' && !monthly ? 'Idea' : f.text, progress: f.progress, target: cost, saved: num(d.saved), monthly, needed: f.needed, due: d.start, spent, metrics: [{ label: 'Cost', value: cost, fmt: 'money' }, { label: 'Saved', value: num(d.saved), fmt: 'money' }, { label: 'Funding/mo', value: monthly, fmt: 'money' }, { label: 'Spent', value: spent, fmt: 'money' }] },
      };
    },
  },
  property: {
    label: 'Property', cat: 'Assets', w: 250,
    desc: 'A home, rental or Airbnb: value, mortgage, carrying costs and rent. Flags when a rental runs negative or maintenance is overdue.',
    inputs: [{ k: 'income', label: 'Rent / payouts', t: 'ledger', multi: true }, { k: 'expenses', label: 'Expenses', t: 'ledger', multi: true }, { k: 'funding', label: 'Funding', t: 'flow', multi: true }],
    outputs: [{ k: 'summary', label: 'Summary', t: 'summary' }, { k: 'balances', label: 'Balances', t: 'balances' }, { k: 'cashflow', label: 'Cash flow /mo', t: 'number' }, { k: 'equity', label: 'Equity', t: 'number' }, { k: 'rent', label: 'Rent /mo', t: 'number' }],
    defaults: () => ({ use: 'Primary', value: 0, mortgage: 0, rate: 0, payment: 0, taxYear: 0, insYear: 0, escrow: true, hoaYear: 0, rent: 0, vacancy: 0, costs: {}, details: {}, maintenance: {}, improvements: {}, notes: '' }),
    ui: [
      { f: 'use', label: 'Use', type: 'select', options: ['Primary', 'Long-term rental', 'Airbnb', 'Land', 'Other'] }, { f: 'value', label: 'Estimated value', type: 'money', history: true }, { f: 'mortgage', label: 'Mortgage balance', type: 'money', history: true },
      { f: 'rate', label: 'Interest rate', type: 'percent' }, { f: 'payment', label: 'Monthly payment', type: 'money' }, { f: 'escrow', label: 'Payment includes tax + insurance', type: 'bool' },
      { f: 'taxYear', label: 'Property tax / yr', type: 'money' }, { f: 'insYear', label: 'Insurance / yr', type: 'money' }, { f: 'hoaYear', label: 'HOA / yr', type: 'money' },
      { table: 'costs', label: 'Recurring costs', cols: [{ k: 'item', label: 'Cost', type: 'text', w: 1.8 }, { k: 'amount', label: 'Amount', type: 'money', w: 1 }, { k: 'period', label: 'Per', type: 'period', w: 1.1 },
        { k: 'start', label: 'Starts', type: 'month', w: 1.15, title: 'Blank = already running. One-time costs happen in this month' }, { k: 'end', label: 'Ends', type: 'month', w: 1.15, title: 'Blank = keeps going' }, { k: 'category', label: 'Category', type: 'text', w: 1.1 }, { k: 'notes', label: 'Notes', type: 'text', w: 1.4 }] },
      { preview: 'paidby' },
      { f: 'rent', label: 'Expected rent / mo', type: 'money', show: (d) => d.use !== 'Primary' },
      { f: 'rentTo', label: 'Who collects the rent', title: 'Someone else (e.g. a property manager) keeps the rent out of this property’s cash flow — wire its Rent /mo output to them', type: 'select', options: ['This property', 'Someone else'], show: (d) => d.use !== 'Primary' && d.use !== 'Land' }, { f: 'vacancy', label: 'Vacancy', type: 'percent', show: (d) => d.use !== 'Primary' },
      { table: 'maintenance', label: 'Maintenance schedule', cols: [{ k: 'task', label: 'Task', type: 'text', w: 2 }, { k: 'every', label: 'How often', type: 'text', w: 1.3 }, { k: 'last', label: 'Last done', type: 'date', w: 1.2 }, { k: 'notes', label: 'Notes', type: 'text', w: 1.5 }] },
      { table: 'improvements', label: 'Capital improvements', collapsed: true, cols: [{ k: 'date', label: 'Date', type: 'date', w: 1.2 }, { k: 'item', label: 'Improvement', type: 'text', w: 2 }, { k: 'cost', label: 'Cost', type: 'money', w: 1 }, { k: 'notes', label: 'Notes', type: 'text', w: 2 }] },
      { table: 'details', label: 'Property details', collapsed: true, cols: [{ k: 'field', label: 'Field', type: 'text', w: 1.5 }, { k: 'value', label: 'Value', type: 'text', w: 1.5 }, { k: 'notes', label: 'Notes', type: 'text', w: 2 }] },
      { f: 'notes', label: 'Notes', type: 'textarea' },
    ],
    compute(node, inp, ctx) {
      const d = node.data, flags = []; const isRental = d.use !== 'Primary' && d.use !== 'Land';
      const value = num(d.value), mortgage = num(d.mortgage), equity = value - mortgage, ltv = value ? mortgage / value : null;
      const incRows = flat(inp.income), expRows = flat(inp.expenses);
      const recent = (rows) => { const r = rows.filter((x) => inPeriod(x, ctx, 'last3')); const months = new Set(r.map((x) => x.month)).size; return months ? sum(r, 'amount') / Math.max(months, 1) : null; };
      const actualIncome = recent(incRows); const actualExp = recent(expRows) || 0;
      // a Custom node (e.g. a property manager) paying into this property replaces its own Rent field
      const managed = flat(inp.funding).filter((f) => f.fromType === 'custom'); const payout = sum(managed, 'monthly');
      const expected = isRental ? num(d.rent) * (1 - num(d.vacancy)) : 0;
      const income = managed.length ? payout : actualIncome ?? expected;
      const hoaMonthly = d.hoaYear !== undefined ? num(d.hoaYear) / 12 : num(d.hoa); // `hoa` (per month) is the old field, kept for older data
      const costs = propertyCosts(node); const recurring = sum(costs.filter((c) => !c.fixed), (c) => costAt(c, ctx.month));
      const carrying = num(d.payment) + hoaMonthly + (d.escrow ? 0 : (num(d.taxYear) + num(d.insYear)) / 12) + recurring;
      // who pays what: allocations into Funding that name a cost ('pays for')
      const support = flat(inp.funding).filter((f) => f.fromType !== 'custom');
      const costRows = costs.map((c) => { const now = c.fixed ? c.monthly : costAt(c, ctx.month); const payers = support.filter((f) => f.for === c.key); const paid = sum(payers, (f) => (f.period === 'once' ? (f.start === ctx.month ? f.amount : 0) : f.monthly)); return { ...c, now, paid, payers, gap: Math.max(0, now - paid) }; });
      if (support.some((f) => f.for)) for (const c of costRows) if (c.payers.length && c.gap > 0.5) flags.push(flag('amber', `${node.title}: ${c.name} is short ${money(c.gap)} this month (${money(c.paid)} of ${money(c.now)} covered)`, { key: `cov:${c.key}` }));
      for (const f of support.filter((x) => x.forMissing)) flags.push(flag('amber', `${node.title}: ${f.from}'s allocation pays for a cost that no longer exists`, { key: `covx:${f.edgeId}` }));
      // cash flow = everything paying into the property (rent if it collects it, payouts, budget payments) − everything it costs
      const rentCounts = managed.length > 0 || d.rentTo !== 'Someone else'; const rentIn = rentCounts ? income : 0;
      const paidByBudgets = sum(support, (f) => (f.period === 'once' ? (f.start === ctx.month ? f.amount : 0) : f.monthly));
      const costsTotal = carrying + actualExp; const moneyIn = rentIn + paidByBudgets;
      const cashflow = moneyIn - costsTotal; const covered = cashflow >= -0.5;
      const noIncomeInfo = isRental && !num(d.rent) && actualIncome == null && !managed.length;
      if (noIncomeInfo) flags.push(flag('info', `${node.title}: add expected rent or wire in payouts to check cash flow`, { key: 'norent' }));
      else if ((isRental || support.length) && !covered) flags.push(flag(rentIn ? 'red' : 'amber', rentIn ? `${node.title}: under water ${money(cashflow)}/mo` : `${node.title}: ${money(-cashflow)}/mo of its costs has no one paying`, { key: 'cashflow' }));
      if (value > 0 && equity < 0) flags.push(flag('red', `${node.title}: negative equity ${money(equity)}`, { key: 'equity' }));
      else if (ltv != null && ltv > 0.9) flags.push(flag('amber', `${node.title}: loan-to-value ${pct(ltv)}`, { key: 'ltv' }));
      if (!value && mortgage) flags.push(flag('info', `${node.title}: add an estimated value`, { key: 'novalue' }));
      const everyM = (s) => { const t = norm(s); if (!t) return 0; const n = parseFloat(t.match(/(\d+)/g)?.slice(-1)[0] || '0'); if (t.includes('year') && t.includes('twice')) return 6; if (t.includes('year')) return n && !t.includes('every 1') ? n * 12 : 12; if (t.includes('quarter')) return 3; if (t.includes('week')) return 0.25; if (t.includes('month')) return n || 1; return n || 0; };
      for (const m of rowsOf(d.maintenance)) { const e = everyM(m.every); if (m.last && e) { const due = addMonths(monthOf(m.last), Math.ceil(e)); if (due < ctx.month) flags.push(flag('amber', `${node.title}: ${m.task} overdue (last ${m.last})`, { key: `mt:${m.id}` })); } }
      const balances = [{ name: `${node.title}`, type: 'Real estate', side: 'asset', value, owner: 'Joint', nodeId: node.id, history: d.history?.value || {} }];
      if (mortgage) balances.push({ name: `${node.title} mortgage`, type: 'Mortgage', side: 'liability', value: mortgage, owner: 'Joint', nodeId: node.id, rate: d.rate, payment: num(d.payment), history: d.history?.mortgage || {} });
      const st = statusOf(flags);
      return {
        out: { summary: null, balances, cashflow, equity, rent: income }, flags,
        preview: [{ chip: d.use }, { l: 'Value', v: moneyShort(value) }, { l: 'Equity', v: moneyShort(equity), c: equity < 0 ? 'neg' : '' },
          ...(income ? [{ l: rentCounts ? (managed.length ? 'Payout' : 'Rent') : 'Rent (collected elsewhere)', v: `${moneyShort(income)}/mo`, c: rentCounts ? 'pos' : '' }] : []),
          ...(support.length ? [{ l: 'Paid by budgets', v: `${moneyShort(paidByBudgets)}/mo`, c: 'pos' }] : []),
          { l: 'Costs', v: `${moneyShort(costsTotal)}/mo` },
          ...(rentIn || support.length ? [{ l: 'Cash flow', v: `${moneyShort(cashflow)}/mo${covered ? (Math.abs(cashflow) <= 0.5 ? ' ✓' : '') : ''}`, c: covered ? '' : 'neg' }] : [])],
        summary: { kind: `Property · ${d.use}`, status: noIncomeInfo && st === 'ok' ? 'idle' : st, statusText: noIncomeInfo ? 'Add expected rent to check cash flow' : rentIn || support.length ? (Math.abs(cashflow) <= 0.5 ? 'All costs covered' : cashflow > 0 ? `+${money(cashflow)}/mo` : rentIn ? `Under water ${money(cashflow)}/mo` : `${money(-cashflow)}/mo not covered`) : `Costs ${money(costsTotal)}/mo`, progress: value ? Math.max(0, equity / value) : null, equity, value, mortgage, cashflow, costs: costRows, supported: paidByBudgets, carrying, rentIn, rentCounts, income, moneyIn, costsTotal, otherExpenses: actualExp, covered, balances, metrics: [{ label: 'Value', value, fmt: 'money' }, { label: 'Mortgage', value: mortgage, fmt: 'money' }, { label: 'Equity', value: equity, fmt: 'money' }, { label: isRental || support.length ? 'Cash flow/mo' : 'Cost/mo', value: isRental || support.length ? cashflow : costsTotal, fmt: 'money' }] },
      };
    },
  },
  business: {
    label: 'Business', cat: 'Assets', w: 240,
    desc: 'A side business (Airbnb, reselling…): income and expenses by month, with a monthly net target. Flags when it is under water or below target.',
    inputs: [{ k: 'income', label: 'Income', t: 'ledger', multi: true }, { k: 'expenses', label: 'Expenses', t: 'ledger', multi: true }, { k: 'funding', label: 'Funding', t: 'flow', multi: true }],
    outputs: [{ k: 'summary', label: 'Summary', t: 'summary' }, { k: 'net', label: 'Net YTD', t: 'number' }, { k: 'ledger', label: 'Transactions', t: 'ledger' }],
    defaults: () => ({ kind: '', target: 0, entries: {}, notes: '' }),
    ui: [{ f: 'kind', label: 'What it is', type: 'text' }, { f: 'target', label: 'Target net / month', type: 'money' },
      { table: 'entries', label: 'Monthly entries', sort: (a, b) => String(b.month).localeCompare(String(a.month)), cols: [{ k: 'month', label: 'Month', type: 'month', w: 1.2 }, { k: 'type', label: 'Type', type: 'select', options: ['Income', 'Expense'], w: 1 }, { k: 'category', label: 'Category', type: 'text', w: 1.8 }, { k: 'amount', label: 'Amount', type: 'money', w: 1 }, { k: 'notes', label: 'Notes', type: 'text', w: 1.6 }] },
      { f: 'notes', label: 'Notes', type: 'textarea' }],
    compute(node, inp, ctx) {
      const d = node.data, flags = [], yr = ctx.month.slice(0, 4);
      const ent = rowsOf(d.entries).map((e) => ({ month: e.month, amount: num(e.amount) * (e.type === 'Expense' ? -1 : 1) }));
      const inc = flat(inp.income).map((r) => ({ month: r.month, amount: Math.abs(r.amount) })), exp = flat(inp.expenses).map((r) => ({ month: r.month, amount: -Math.abs(r.amount) }));
      const all = [...ent, ...inc, ...exp].filter((x) => x.month && x.month.slice(0, 4) === yr && x.month <= ctx.month);
      const byM = new Map(); all.forEach((x) => byM.set(x.month, (byM.get(x.month) || 0) + x.amount));
      const income = sum(all.filter((x) => x.amount > 0), 'amount'), expense = -sum(all.filter((x) => x.amount < 0), 'amount'), net = income - expense;
      const months = byM.size; const avg = months ? net / months : 0;
      if (!all.length) { /* idle */ } else if (net < 0) flags.push(flag('red', `${node.title}: under water ${money(net)} this year`, { key: 'net' }));
      else if (num(d.target) > 0 && avg < num(d.target)) flags.push(flag('amber', `${node.title}: averaging ${money(avg)}/mo vs ${money(num(d.target))} target`, { key: 'target' }));
      const st = !all.length ? 'idle' : statusOf(flags);
      const series = [...byM.entries()].sort().map(([m, v]) => ({ x: m, y: v }));
      return {
        out: { summary: null, net, ledger: [...flat(inp.income), ...flat(inp.expenses)] }, flags,
        preview: [{ l: `Net ${yr}`, v: money(net), c: net < 0 ? 'neg' : 'pos' }, { l: 'Avg / mo', v: money(avg) }, ...(num(d.target) ? [{ l: 'Target', v: `${money(num(d.target))}/mo` }] : []), ...(!all.length ? [{ l: 'No entries yet', v: '' }] : [])],
        summary: { kind: 'Business', status: st, statusText: !all.length ? 'No data yet' : net < 0 ? 'Under water' : `${money(avg)}/mo avg`, progress: num(d.target) > 0 ? Math.max(0, Math.min(1, avg / num(d.target))) : null, net, income, expense, avg, series, metrics: [{ label: 'Income YTD', value: income, fmt: 'money' }, { label: 'Expense YTD', value: expense, fmt: 'money' }, { label: 'Net YTD', value: net, fmt: 'money' }, { label: 'Target/mo', value: num(d.target), fmt: 'money' }] },
      };
    },
  },
  custom: {
    label: 'Custom', cat: 'Custom', w: 250,
    desc: 'Your own money node: list what comes in and goes out (amounts can be formulas), log actuals, and send what is left anywhere. Property manager, side income, reimbursements — anything.',
    inputs: [{ k: 'funding', label: 'Money in', t: 'flow', multi: true }, { k: 'vars', label: 'Use in formulas', t: 'any', multi: true }, { k: 'actuals', label: 'Actuals feed', t: 'ledger', multi: true }],
    outputs: [{ k: 'allocate', label: 'Send money', t: 'flow' }, { k: 'summary', label: 'Summary', t: 'summary' }, { k: 'net', label: 'Net / mo', t: 'number' }, { k: 'ledger', label: 'Actuals', t: 'ledger' }],
    defaults: () => ({ kind: '', lines: {}, actuals: {}, balance: 0, target: 0, due: '', unmatched: 'Ignore', notes: '' }),
    templates: [
      { key: 'manager', label: 'Property manager', desc: 'Collects rent, keeps a fee, pays out the rest — wire the payout to the property or a checking account', title: 'Property manager',
        data: () => ({ kind: 'Property manager', lines: toMap([
          { name: 'Rent', dir: 'In', amount: '2400', period: 'month', notes: 'What the tenant pays' },
          { name: 'Management fee', dir: 'Out', amount: '=rent * 0.09', period: 'month', notes: 'Their cut' },
          { name: 'Repairs & turnover', dir: 'Out', amount: '1200', period: 'year', notes: 'Deducted from payouts' },
          { name: 'Leasing fee', dir: 'Out', amount: '=rent * 0.5', period: 'once', notes: 'Set Starts to the month a new lease signs' }]) }) },
      { key: 'side', label: 'Side income', desc: 'Money in, costs out, the profit sent to a sheet or goal', title: 'Side income',
        data: () => ({ kind: 'Side income', lines: toMap([{ name: 'Sales', dir: 'In', amount: '600', period: 'month' }, { name: 'Supplies', dir: 'Out', amount: '=sales * 0.3', period: 'month' }, { name: 'Taxes set aside', dir: 'Out', amount: '=(sales - supplies) * 0.25', period: 'month' }]) }) },
      { key: 'reimb', label: 'Reimbursements', desc: 'Money you front and get paid back later (work travel, HSA)', title: 'Reimbursements',
        data: () => ({ kind: 'Reimbursements', lines: toMap([{ name: 'Paid out of pocket', dir: 'Out', amount: '300', period: 'month' }, { name: 'Paid back', dir: 'In', amount: '=paid_out_of_pocket', period: 'month' }]) }) },
    ],
    ui: [{ f: 'kind', label: 'What it is', type: 'text', placeholder: 'e.g. Property manager' },
      { preview: 'custom' },
      { table: 'lines', label: 'Money in & out', cols: [{ k: 'name', label: 'Line', type: 'text', w: 1.7 }, { k: 'dir', label: 'In / Out', type: 'select', options: ['In', 'Out'], w: 0.8, def: 'In' },
        { k: 'amount', label: 'Amount or =formula', type: 'text', w: 1.6, title: 'A number, or a formula starting with = that can use other lines by name (=rent * 0.09), connected values (a, b, c…), node("Name").field and month' },
        { k: 'period', label: 'Per', type: 'period', w: 1.1 }, { k: 'start', label: 'Starts', type: 'month', w: 1.2, title: 'Blank = already running. For "one time" lines: the month it happens' }, { k: 'end', label: 'Ends', type: 'month', w: 1.2, title: 'Blank = keeps going' }, { k: 'notes', label: 'Notes', type: 'text', w: 1.5 }] },
      { preview: 'allocations' },
      { table: 'actuals', label: 'Actuals (statements)', sort: (a, b) => String(b.month || '').localeCompare(String(a.month || '')), cols: [{ k: 'month', label: 'Month', type: 'month', w: 1.2 }, { k: 'line', label: 'Line', type: 'select', options: (d) => rowsOf(d.lines).map((l) => l.name).filter(Boolean), w: 1.6 }, { k: 'amount', label: 'Amount', type: 'money', w: 1 }, { k: 'notes', label: 'Notes', type: 'text', w: 1.8 }] },
      { f: 'balance', label: 'Holds now (starting balance on the timeline)', type: 'money' },
      { f: 'target', label: 'Target to build up to (optional)', type: 'money' }, { f: 'due', label: 'Target month (optional)', type: 'month' },
      { f: 'unmatched', label: 'Feed rows that match no line count as', type: 'select', options: ['Ignore', 'In', 'Out'] },
      { f: 'notes', label: 'Notes', type: 'textarea' }],
    compute(node, inp, ctx) {
      const d = node.data || {}; const flags = [];
      const lines = rowsOf(d.lines).filter((l) => String(l.name || '').trim()).map((l) => ({ ...l, slug: slugOf(l.name), dir: l.dir === 'Out' ? 'Out' : 'In', expr: String(l.amount ?? '').trim() }));
      const bySlug = new Map(lines.map((l) => [l.slug, l]));
      // actuals: the table, plus any feed whose line / category / description names a line
      const act = new Map(); const addAct = (slug, m, v) => { const k = `${slug}|${m}`; act.set(k, (act.get(k) || 0) + v); };
      for (const r of rowsOf(d.actuals)) { const l = bySlug.get(slugOf(r.line)); if (l && r.month) addAct(l.slug, r.month, num(r.amount)); }
      const feed = flat(inp.actuals); let unmatched = 0;
      if (d.unmatched === 'In' || d.unmatched === 'Out') lines.push({ id: '_other', name: 'Other (from feed)', slug: 'other_from_feed', dir: d.unmatched, expr: '0', synthetic: true });
      for (const r of feed) {
        const m = r.month || monthOf(r.date); if (!m) continue;
        const hit = [r.line, r.category, r.desc].map(slugOf).find((k) => k && bySlug.has(k));
        if (hit) addAct(hit, m, Math.abs(num(r.amount))); else { unmatched++; if (d.unmatched === 'In' || d.unmatched === 'Out') addAct('other_from_feed', m, Math.abs(num(r.amount))); }
      }
      // connected values: a, b, c… in link order; summaries also by their node's name
      const scope0 = { balance: num(d.balance) };
      (inp.vars || []).forEach((v, i) => { scope0[String.fromCharCode(97 + i)] = v; if (v && typeof v === 'object' && v.title) scope0[slugOf(v.title)] = v; });
      const own = ctx.flowsOut(node.id); const fixed = own.filter((f) => !f.rest), rests = own.filter((f) => f.rest);
      const funding = flat(inp.funding);
      const errs = new Map(); const cache = new Map();
      const calc = (m) => {
        if (cache.has(m)) return cache.get(m);
        // every line name is in scope from the start (undefined until worked out), so formulas can list lines in any order
        const vals = { ...scope0, month: m }, per = new Map(), seen = new Set(); for (const l of lines) if (!(l.slug in vals)) vals[l.slug] = undefined;
        const todo = [...lines];
        for (let pass = 0; todo.length && pass <= lines.length; pass++) {
          for (let i = 0; i < todo.length; i++) {
            const l = todo[i]; let v = 0; const a = act.get(`${l.slug}|${m}`); const inWin = (!l.start || m >= l.start) && (!l.end || m <= l.end);
            if (a !== undefined) v = a;
            else if (!inWin || l.synthetic) v = 0;
            else if (l.period === 'once' && m !== l.start) v = 0; // a one-time line happens in its Starts month (none set = not scheduled)
            else {
              let raw;
              if (l.expr.startsWith('=')) {
                try { raw = Number(ctx.evalExpr(l.expr.slice(1), vals)); } catch (e) { if (pass < lines.length) continue; errs.set(l.name, e.message); raw = 0; }
                if (!Number.isFinite(raw)) { if (pass < lines.length) continue; errs.set(l.name, 'is not a number (does it use a line that does not exist, or refer to itself?)'); raw = 0; }
              } else raw = num(l.expr);
              v = l.period === 'once' ? raw : toMonthly(raw, l.period || 'month');
            }
            if (!Number.isFinite(v)) v = 0;
            per.set(l.id, v); vals[l.slug] = (seen.has(l.slug) ? vals[l.slug] : 0) + v; seen.add(l.slug);
            todo.splice(i--, 1);
          }
        }
        const ins = sum(lines.filter((l) => l.dir === 'In'), (l) => per.get(l.id) || 0), outs = sum(lines.filter((l) => l.dir === 'Out'), (l) => per.get(l.id) || 0);
        const fundIn = sum(funding, (f) => flowAt(f, m, ctx.month)); const sentFixed = sum(fixed, (f) => flowAt(f, m, ctx.month));
        const r = { m, per, ins, outs, fundIn, sentFixed, left: ins + fundIn - outs - sentFixed };
        cache.set(m, r); return r;
      };
      // how 'whatever is left' links split it: a set Share % each, the rest shared equally
      const setShare = sum(rests.filter((f) => num(f.share) > 0), (f) => num(f.share) / 100); const nFree = rests.filter((f) => !(num(f.share) > 0)).length;
      for (const f of rests) {
        const sh = num(f.share) > 0 ? num(f.share) / 100 : nFree ? Math.max(0, 1 - setShare) / nFree : 0;
        f.restAt = (m) => Math.max(0, calc(m).left) * sh; f.restMonthly = f.restAt(ctx.month);
        f.amount = f.baseMonthly = f.restMonthly; f.monthly = f.active ? f.restMonthly : 0;
      }
      const c = calc(ctx.month); const restSent = sum(rests, 'monthly');
      for (const [name, msg] of errs) flags.push(flag('red', `${node.title}: formula for “${name}” — ${msg}`, { key: `f:${name}` }));
      const net = c.ins + c.fundIn - c.outs; const kept = c.left - restSent;
      if (lines.length && net < -0.5) flags.push(flag('amber', `${node.title}: costs ${money(-net)}/mo more than it brings in`, { key: 'neg' }));
      if (c.left < -0.5) flags.push(flag('amber', `${node.title}: sends ${money(-c.left)}/mo more than it has`, { key: 'over' }));
      if (rests.length && c.left <= 0.5 && lines.length) flags.push(flag('amber', `${node.title}: nothing left to pay out this month`, { key: 'rest0' }));
      if (unmatched && d.unmatched !== 'In' && d.unmatched !== 'Out') flags.push(flag('info', `${node.title}: ${unmatched} feed row${unmatched === 1 ? '' : 's'} match no line`, { key: 'unm' }));
      const lineStats = lines.map((l) => ({ id: l.id, name: l.name, slug: l.slug, dir: l.dir, expr: l.expr, period: l.period || 'month', start: l.start, end: l.end, monthly: c.per.get(l.id) || 0, actual: act.has(`${l.slug}|${ctx.month}`) }));
      const ledger = [...act.entries()].map(([k, v]) => { const [slug, month] = k.split('|'); const l = bySlug.get(slug) || lines.find((x) => x.slug === slug); return { month, date: `${month}-01`, desc: l?.name || slug, category: d.kind || node.title, line: l?.name, amount: l?.dir === 'In' ? v : -v }; });
      const st = !lines.length && !funding.length ? 'idle' : statusOf(flags);
      return {
        out: { summary: null, net, ledger, _calc: calc },
        flags,
        preview: [...(d.kind ? [{ l: d.kind, v: '' }] : []), { l: 'Money in', v: `${money(c.ins + c.fundIn)}/mo`, c: 'pos' }, { l: 'Money out', v: `${money(c.outs)}/mo` },
          ...(own.length ? [{ l: `Sends (${own.length})`, v: `${money(c.sentFixed + restSent)}/mo` }] : []), { l: own.length ? 'Keeps' : 'Net', v: `${money(own.length ? kept : net)}/mo`, c: (own.length ? kept : net) < -0.5 ? 'neg' : '' },
          ...(!lines.length && !funding.length ? [{ l: 'Add lines in the inspector', v: '' }] : [])],
        summary: { kind: d.kind || 'Custom', status: st, statusText: !lines.length && !funding.length ? 'Empty' : `${money(net)}/mo net`, net, in: c.ins + c.fundIn, out: c.outs, sent: c.sentFixed + restSent, kept, allocations: c.sentFixed + restSent,
          lines: lineStats, flowsOut: own, flowsIn: funding, balance: num(d.balance), target: num(d.target), due: d.due || null,
          metrics: [{ label: 'In / mo', value: c.ins + c.fundIn, fmt: 'money' }, { label: 'Out / mo', value: c.outs, fmt: 'money' }, { label: 'Sent / mo', value: c.sentFixed + restSent, fmt: 'money' }, { label: 'Net / mo', value: net, fmt: 'money' }] },
      };
    },
  },
  points: {
    label: 'Points & Miles', cat: 'Assets', w: 230,
    desc: 'Rewards balances and their estimated cash value. Wire "Value" into a trip to offset its cost.',
    inputs: [], outputs: [{ k: 'summary', label: 'Summary', t: 'summary' }, { k: 'value', label: 'Value $', t: 'number' }],
    defaults: () => ({ programs: {} }),
    ui: [{ table: 'programs', label: 'Programs', cols: [{ k: 'program', label: 'Program', type: 'text', w: 2 }, { k: 'owner', label: 'Owner', type: 'text', w: 1 }, { k: 'card', label: 'Card', type: 'text', w: 1.3 }, { k: 'balance', label: 'Balance', type: 'number', w: 1 }, { k: 'cpp', label: '¢/pt', type: 'number', w: 0.7 }, { k: 'fee', label: 'Fee', type: 'money', w: 0.8 }, { k: 'feeMonth', label: 'Fee month', type: 'text', w: 1 }, { k: 'notes', label: 'Notes', type: 'text', w: 1.5 }] }],
    compute(node) {
      const ps = rowsOf(node.data.programs); const value = sum(ps, (p) => (num(p.balance) * num(p.cpp)) / 100); const fees = sum(ps, 'fee');
      return { out: { summary: null, value }, preview: [{ big: money(value) }, ...ps.slice(0, 4).map((p) => ({ l: `${p.program}${p.owner ? ` · ${p.owner}` : ''}`, v: Number(num(p.balance)).toLocaleString() }))], summary: { kind: 'Rewards', status: 'ok', statusText: `${money(value)} est.`, value, fees, metrics: [{ label: 'Est. value', value, fmt: 'money' }, { label: 'Annual fees', value: fees, fmt: 'money' }] } };
    },
  },
  checklist: {
    label: 'Checklist', cat: 'Plans', w: 230,
    desc: 'To-dos with owner and due date (tax planning, calls to make, wishlist). Overdue items raise flags.',
    inputs: [], outputs: [{ k: 'summary', label: 'Summary', t: 'summary' }, { k: 'open', label: 'Open items', t: 'number' }],
    defaults: () => ({ items: {} }),
    ui: [{ table: 'items', label: 'Items', cols: [{ k: 'done', label: '✓', type: 'bool', w: 0.4 }, { k: 'text', label: 'Item', type: 'text', w: 2.4 }, { k: 'owner', label: 'Owner', type: 'text', w: 1 }, { k: 'due', label: 'Due', type: 'date', w: 1.2 }, { k: 'notes', label: 'Notes', type: 'text', w: 2.4 }] }],
    compute(node, inp, ctx) {
      const items = rowsOf(node.data.items).filter((i) => i.text); const open = items.filter((i) => !i.done); const flags = [];
      const today = todayISO();
      for (const i of open) if (i.due && i.due < today) flags.push(flag('amber', `${node.title}: “${i.text}” overdue`, { key: `ck:${i.id}` }));
      return { out: { summary: null, open: open.length }, flags, preview: [{ bar: items.length ? 1 - open.length / items.length : 0, state: 'ok' }, ...open.slice(0, 4).map((i) => ({ l: `☐ ${i.text}`, v: i.owner || '' })), ...(open.length > 4 ? [{ l: `+${open.length - 4} more`, v: '' }] : [])], summary: { kind: 'Checklist', status: flags.length ? 'warn' : 'ok', statusText: `${open.length} open of ${items.length}`, progress: items.length ? 1 - open.length / items.length : null, metrics: [{ label: 'Open', value: open.length }, { label: 'Done', value: items.length - open.length }] } };
    },
  },

  // ------------------------------------------------------------------ output / layout
  dashboard: {
    label: 'Dashboard', cat: 'Output', w: 220,
    desc: 'Everything wired into this node rolls up into the dashboard view: net worth, flags, plans and your custom widgets and rules. With nothing wired in, it uses the whole graph.',
    inputs: [{ k: 'items', label: 'Items', t: 'summary', multi: true }], outputs: [],
    defaults: () => ({ widgets: null, rules: {} }),
    ui: [{ action: 'openDashboard', label: 'Open dashboard' }, { preview: 'dashInputs' }],
    compute(node, inp) { const n = flat(inp.items).length; return { out: {}, preview: [{ big: n ? `${n} inputs` : 'Whole graph' }] }; },
  },
  note: {
    label: 'Note', cat: 'Layout', w: 220, inputs: [], outputs: [],
    desc: 'A sticky note on the canvas.',
    defaults: () => ({ text: 'Note…', tint: 'yellow' }),
    ui: [{ f: 'text', label: 'Text', type: 'textarea' }, { f: 'tint', label: 'Color', type: 'select', options: ['yellow', 'blue', 'green', 'pink', 'gray'] }],
    compute() { return { out: {} }; },
  },
  reroute: {
    label: 'Reroute', cat: 'Layout', w: 16, inputs: [{ k: 'in', label: '', t: 'any' }], outputs: [{ k: 'out', label: '', t: 'any' }],
    desc: 'A dot to tidy up long links.', defaults: () => ({}), ui: [],
    compute(node, inp) { return { out: { out: inp.in } }; },
  },
  frame: {
    label: 'Frame', cat: 'Layout', w: 400, inputs: [], outputs: [],
    desc: 'A labelled box that groups nodes. Drag it to move everything inside; collapse it to fold its links.',
    defaults: () => ({ tint: 'blue' }), ui: [{ f: 'tint', label: 'Color', type: 'select', options: ['blue', 'green', 'purple', 'orange', 'red', 'gray'] }],
    compute() { return { out: {} }; },
  },
};

export function fmtVal(v, f) { return f === 'percent' ? pct(v, 1) : f === 'number' ? Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 }) : money(v); }
export const periodShort = (p) => PERIOD_SHORT[p] || '/mo';

export const ADD_MENU = [
  ['Lists', ['categories']], ['Sheets', ['person']], ['Data', ['ledger', 'sheetfeed', 'filter', 'aggregate']],
  ['Plans', ['goal', 'trip', 'checklist']], ['Assets', ['property', 'business', 'points']], ['Custom', ['custom', 'custom:manager', 'custom:side', 'custom:reimb']], ['Math', ['value', 'date', 'math', 'formula']],
  ['Output', ['dashboard']], ['Layout', ['note', 'frame', 'reroute']],
];
