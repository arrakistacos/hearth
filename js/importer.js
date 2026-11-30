// Importers: the Overall_Outlook.xlsx workbook → graph, and Google Sheet / CSV feeds → transactions.
// buildFromWorkbook is pure (works in the browser with window.XLSX, or in Node for testing).
import { uid, num, toISODate, parseMonthLabel, parseCSV, norm, toMap, assignFrames } from './util.js';
import { NODE_TYPES } from './model.js';

// ----------------------------------------------------------------- sheet helpers
function mkReader(XLSX, ws) {
  const range = XLSX.utils.decode_range(ws['!ref'] || 'A1:A1');
  const v = (r, c) => { const cell = ws[XLSX.utils.encode_cell({ r, c })]; if (!cell) return null; const x = cell.v; return typeof x === 'string' ? x.trim() : x; };
  const findHeader = (labels, from = 0) => {
    const L = labels.map((l) => (l instanceof RegExp ? l : norm(l)));
    const eq = (l, x) => (l instanceof RegExp ? l.test(String(x ?? '')) : norm(x) === l);
    for (let r = from; r <= range.e.r; r++) for (let c = range.s.c; c <= range.e.c; c++) {
      if (!eq(L[0], v(r, c))) continue;
      if (L.slice(1).every((l, i) => eq(l, v(r, c + 1 + i)))) {
        const cols = {}; for (let cc = c; cc <= range.e.c; cc++) { const h = v(r, cc); if (h != null && h !== '') cols[String(h)] = cc; }
        return { row: r, col: c, cols };
      }
    }
    return null;
  };
  const readTable = (hdr, { stop, gaps = 0 } = {}) => {
    if (!hdr) return [];
    const out = []; let blank = 0;
    for (let r = hdr.row + 1; r <= range.e.r; r++) {
      const key = v(r, hdr.col); if (key == null || key === '') { if (++blank > gaps) break; continue; } blank = 0;
      if (stop && stop(key)) break;
      const o = {}; for (const [h, c] of Object.entries(hdr.cols)) o[h] = v(r, c); o.__months = {};
      for (const [h, c] of Object.entries(hdr.cols)) { const m = parseMonthLabel(h); const val = v(r, c); if (m && typeof val === 'number') o.__months[m] = val; }
      out.push(o);
    }
    return out;
  };
  const kv = (label) => { for (let r = 0; r <= range.e.r; r++) for (let c = 0; c <= range.e.c; c++) if (norm(v(r, c)) === norm(label)) return v(r, c + 1); return null; };
  return { v, findHeader, readTable, kv, range };
}
const latest = (row, fallbackKey = 'Current') => {
  const ms = Object.keys(row.__months || {}).sort(); if (ms.length) return row.__months[ms[ms.length - 1]];
  return typeof row[fallbackKey] === 'number' ? row[fallbackKey] : 0;
};
const isTotal = (s) => /^(total|current lifestyle|minimal lifestyle)/i.test(String(s || ''));
const PERIOD_FROM_FREQ = (f) => ({ biweekly: 'month', monthly: 'month', yearly: 'year', weekly: 'month' })[norm(f)] || 'month';

// ----------------------------------------------------------------- workbook → graph
export function buildFromWorkbook(XLSX, wb, { month } = {}) {
  const nodes = []; const edges = [];
  // Everything is found by table structure, not by sheet names, so nothing personal is hard-coded here.
  const readers = new Map(wb.SheetNames.map((n) => [n, mkReader(XLSX, wb.Sheets[n])]));
  const sh = (name) => { const k = wb.SheetNames.find((n) => norm(n) === norm(name)); return k ? readers.get(k) : null; };
  const findSheet = (...headers) => { for (const [n, R] of readers) if (headers.every((h) => R.findHeader(h))) return R; return null; };
  const findSheetName = (...headers) => { for (const [n, R] of readers) if (headers.every((h) => R.findHeader(h))) return n; return null; };
  const node = (type, title, x, y, data = {}, extra = {}) => { const n = { id: uid(), type, title, x, y, w: { person: 270, categories: 210, ledger: 240, goal: 230, trip: 240, property: 250, business: 240, points: 230, checklist: 240, dashboard: 230, note: 260, sheetfeed: 250 }[type] || 230, collapsed: false, data, ...extra }; nodes.push(n); return n; };
  const link = (a, as, b, bs, data, extra = {}) => { const e = { id: uid(), from: { n: a.id, s: as }, to: { n: b.id, s: bs }, ...extra }; if (data) e.data = data; edges.push(e); return e; };
  const frame = (title, x, y, w, h, tint) => node('frame', title, x, y, { tint }, { w, h });
  const notes = [];

  // ---- people sheets
  const people = [];
  const personFrom = (sheetName, owner, kind) => {
    const R = sh(sheetName); if (!R) return null;
    const assets = R.readTable(R.findHeader(['Account', 'Type'])).filter((r) => r.Account);
    const liabs = R.readTable(R.findHeader(['Debt', 'Type'])).filter((r) => r.Debt);
    const income = R.readTable(R.findHeader(['Source', 'Kind']));
    const budget = R.readTable(R.findHeader(['Line item', 'Category']), { stop: isTotal });
    const profile = R.readTable(R.findHeader(['Item', 'Value', 'Notes']));
    const cardsA = R.readTable(R.findHeader(['Card', 'Limit'])); const cardsB = R.readTable(R.findHeader(['Card', 'Type', 'Opened']));
    const loans = [...R.readTable(R.findHeader(['Loan', 'Balance', 'Rate'])), ...R.readTable(R.findHeader(['Debt', 'Balance', 'Rate']))];
    const benefits = R.readTable(R.findHeader(['Benefit', 'Status', 'To do']));
    const equity = R.readTable(R.findHeader(['Grant / tranche', 'Shares']));
    const loanBy = new Map(loans.map((l) => [norm(l.Loan || l.Debt), l]));
    const hist = (r) => { const h = {}; for (const [m, val] of Object.entries(r.__months || {})) h[m] = val; return h; };
    const balances = [];
    for (const a of assets) balances.push({ name: a.Account, side: 'asset', type: a.Type || '', institution: a.Institution || '', value: latest(a), history: hist(a), notes: a.Details || '' });
    for (const l of liabs) { const ln = loanBy.get(norm(l.Debt)); const rate = typeof ln?.Rate === 'number' ? ln.Rate : parseFloat(String(l.Details || '').match(/([\d.]+)%/)?.[1]) / 100 || ''; balances.push({ name: l.Debt, side: 'liability', type: l.Type || '', institution: l.Institution || '', value: latest(l), history: hist(l), rate, payment: num(ln?.['Monthly payment']) || '', notes: l.Details || '' }); }
    const inc = income.filter((r) => r.Source).map((r) => ({ name: r.Source, category: r.Kind || '', amount: num(r['Expected per month']), period: 'month', notes: [r.Frequency && `paid ${String(r.Frequency).toLowerCase()}`, r.Notes].filter(Boolean).join(' · ') }));
    const bud = budget.filter((r) => r['Line item']).map((r) => ({ name: r['Line item'], category: r.Category || '', kind: r.Kind || 'Expense', amount: num(r['Budget per month']), period: 'month', household: norm(r['In household']) !== 'no', notes: r.Notes || '' }));
    const prof = [...profile.map((p) => ({ item: p.Item, value: p.Value == null ? '' : String(p.Value), notes: p.Notes || '' })), ...benefits.map((b) => ({ item: `Benefit: ${b.Benefit}`, value: b.Status ?? '', notes: b['To do'] || '' })), ...equity.map((e) => ({ item: `Equity: ${e['Grant / tranche']}`, value: `${e.Shares ?? ''} shares`, notes: [e['Current value'] && `value ${e['Current value']}`, e['Cost to buy'] && `cost ${e['Cost to buy']}`, e.Notes].filter(Boolean).join(' · ') }))];
    const cards = (cardsA.length ? cardsA : cardsB).filter((c) => c.Card).map((c) => ({ name: c.Card, limit: num(c.Limit) || '', dueDay: num(c['Due day']) || '', annualFee: num(c['Annual fee']) || '', feeMonth: c['Fee month'] || '', notes: [c.Type, c.Opened && `opened ${c.Opened}`, c['Last used'], c.Notes].filter(Boolean).join(' · ') }));
    // a "To do list" column on a profile sheet (column I)
    for (let r = 0; r <= R.range.e.r; r++) if (norm(R.v(r, 8)) === 'to do list') for (let rr = r + 1; rr <= r + 12; rr++) { const t = R.v(rr, 8); if (t) prof.push({ item: 'To do', value: String(t), notes: '' }); }
    return { owner, kind, balances, inc, bud, prof, cards };
  };
  const nameOf = (s) => { s = String(s).trim(); return s === s.toUpperCase() ? s.charAt(0) + s.slice(1).toLowerCase() : s; };
  // a budget sheet = any tab with both an accounts table and a budget table
  const personSheets = [...readers].filter(([, R]) => R.findHeader(['Account', 'Type']) && R.findHeader(['Line item', 'Category'])).map(([n]) => n);
  personSheets.sort((a, b) => /joint/i.test(a) - /joint/i.test(b));
  for (const sheet of personSheets) { const joint = /joint|shared|household/i.test(sheet); const p = personFrom(sheet, nameOf(sheet), joint ? 'joint' : 'individual'); if (p) { p.sheet = sheet; people.push(p); } }

  // ---- properties pulled out of Joint (real estate + mortgages)
  const joint = people.find((p) => p.kind === 'joint');
  const propNames = [...readers].filter(([, R]) => R.findHeader(['Field', 'Value', 'Notes']) && (R.findHeader(['Task', 'How often']) || R.kv('Mortgage balance') != null)).map(([n]) => n);
  const props = [];
  for (const pn of propNames) {
    const R = sh(pn);
    const info = R.readTable(R.findHeader(['Field', 'Value', 'Notes']));
    const maint = R.readTable(R.findHeader(['Task', 'How often']));
    const impr = R.readTable(R.findHeader(['Date', 'Improvement']), {}).concat([]);
    // improvements table has empty Date col → read by Improvement column instead
    const hdrI = R.findHeader(['Date', 'Improvement', 'Cost']); const improvements = [];
    if (hdrI) for (let r = hdrI.row + 1; r <= hdrI.row + 20; r++) { const it = R.v(r, hdrI.col + 1); if (!it) break; improvements.push({ date: toISODate(R.v(r, hdrI.col)), item: it, cost: num(R.v(r, hdrI.col + 2)) || '', notes: R.v(r, hdrI.col + 4) || '' }); }
    void impr;
    const use = String(info.find((f) => norm(f.Field) === 'use')?.Value || '');
    let value = 0, mortgage = 0, valueHist = {}, mortHist = {};
    if (joint) {
      const vi = joint.balances.findIndex((b) => norm(b.name).startsWith(norm(pn)) && b.side === 'asset'); if (vi >= 0) { value = joint.balances[vi].value; valueHist = joint.balances[vi].history; joint.balances.splice(vi, 1); }
      const mi = joint.balances.findIndex((b) => norm(b.name).startsWith(norm(pn)) && b.side === 'liability'); if (mi >= 0) { mortgage = joint.balances[mi].value; mortHist = joint.balances[mi].history; joint.balances.splice(mi, 1); }
    }
    if (!mortgage) mortgage = num(R.kv('Mortgage balance'));
    const rate = num(R.kv('Interest rate')); const payment = num(R.kv('Monthly payment (incl. tax + insurance)'));
    props.push({
      title: nameOf(pn), data: {
        use: /airbnb|short-term/i.test(use) ? 'Airbnb' : /rent/i.test(use) && !/primary/i.test(use) ? 'Long-term rental' : 'Primary', value, mortgage, rate, payment, escrow: true, taxYear: num(R.kv('Yearly property tax')), insYear: 0, hoaYear: 0, rent: 0, vacancy: 0,
        details: toMap(info.filter((f) => f.Field && norm(f.Field) !== 'use').map((f) => ({ field: f.Field, value: f.Value == null ? '' : String(f.Value), notes: f.Notes || '' }))),
        maintenance: toMap(maint.filter((m) => m.Task).map((m) => ({ task: m.Task, every: m['How often'] || '', last: toISODate(m['Last done']), notes: m.Notes || '' }))),
        improvements: toMap(improvements), history: { value: valueHist, mortgage: mortHist },
        notes: [use, R.kv('Lender') && `Lender: ${R.kv('Lender')}`, R.kv('Original loan amount') && `Original loan ${R.kv('Original loan amount')}`, R.kv('Years left') && `${R.kv('Years left')} years left`].filter(Boolean).join('\n'),
      },
    });
  }

  // ---- category lists (union of what the sheets use)
  const uniq = (a) => [...new Set(a.filter(Boolean).map((x) => String(x).trim()))];
  const T = findSheet(['Category', /budget$/i]) || findSheet(['Category', 'Budget']);
  const hhCats = T ? T.readTable(T.findHeader(['Category', /budget$/i])).map((r) => r.Category) : [];
  const expenseCats = uniq([...hhCats, ...people.flatMap((p) => p.bud.map((b) => b.category))]);
  const assetCats = uniq(people.flatMap((p) => p.balances.filter((b) => b.side === 'asset').map((b) => b.type)).concat(['Real estate']));
  const debtCats = uniq(people.flatMap((p) => p.balances.filter((b) => b.side === 'liability').map((b) => b.type)).concat(['Mortgage']));
  const incomeCats = uniq(people.flatMap((p) => p.inc.map((i) => i.category)));
  const accountCats = uniq(people.flatMap((p) => p.balances.map((b) => b.institution)));
  const listData = (kind, arr) => ({ kind, items: toMap(arr.map((name) => ({ name }))) });

  // ---- layout
  const X = { lists: 0, logs: 320, people: 700, plans: 1150, assets: 1880, dash: 2400 };
  frame('Shared lists', X.lists - 30, -60, 270, 1120, 'gray');
  const L = {
    expense: node('categories', 'Expense categories', X.lists, 0, listData('expense', expenseCats)),
    asset: node('categories', 'Asset categories', X.lists, 330, listData('asset', assetCats)),
    debt: node('categories', 'Debt categories', X.lists, 520, listData('debt', debtCats)),
    income: node('categories', 'Income categories', X.lists, 700, listData('income', incomeCats)),
    account: node('categories', 'Account list', X.lists, 860, listData('account', accountCats)),
  };
  for (const l of Object.values(L)) l.collapsed = false;

  // ---- expense logs
  frame('Expense logs', X.logs - 30, -60, 310, 760, 'green');
  const logs = {};
  let ly = 0;
  for (const p of people.filter((x) => x.kind === 'individual')) {
    const en = wb.SheetNames.find((n) => norm(n).startsWith(norm(p.sheet)) && /expense/i.test(n)); const R = en && readers.get(en); if (!R) continue; p.expenseSheet = en;
    const rows = R.readTable(R.findHeader(['Date', 'Line item']), { gaps: 40 }).filter((r) => r.Amount != null && r.Amount !== '');
    const data = { owner: p.owner, rows: toMap(rows.map((r) => ({ date: toISODate(r.Date), line: r['Line item'] || '', desc: r['Description / store'] || '', amount: num(r.Amount), category: r['Category (auto)'] || '', notes: r.Notes || '' }))) };
    logs[p.owner] = node('ledger', `${p.owner} expenses`, X.logs, ly, data); link(L.expense, 'list', logs[p.owner], 'cats');
    ly += 260;
  }
  const feed = node('sheetfeed', 'Gemini feed (Google Sheet)', X.logs, ly + 20, { mode: 'api', url: '', tab: '', range: '', owner: people.find((p) => p.expenseSheet)?.owner || '', auto: true, map: { date: 'Date', line: 'Line item', desc: 'Description / store', amount: 'Amount', category: 'Category', notes: 'Notes' }, cache: null });
  notes.push(node('note', 'Live feed', X.logs, ly + 250, { text: 'The two logs above are a snapshot of the workbook.\nTo go live: paste the published-CSV link (or sign in with Google + sheet URL) into the feed node, then wire it into a budget sheet’s Expenses socket instead of the snapshot log — otherwise rows are counted twice.', tint: 'yellow' }));
  link(L.expense, 'list', feed, 'cats');
  void feed;

  // ---- people nodes
  frame('Budget sheets', X.people - 30, -60, 330, 1560, 'blue');
  const P = {}; let py = 0;
  for (const p of people) {
    const n = node('person', p.owner, X.people, py, { owner: p.owner, kind: p.kind, income: toMap(p.inc), budget: toMap(p.bud), balances: toMap(p.balances), cards: toMap(p.cards), profile: toMap(p.prof), notes: '' });
    P[p.owner] = n; py += 500;
    link(L.expense, 'list', n, 'expenseCats'); link(L.asset, 'list', n, 'assetCats'); link(L.debt, 'list', n, 'debtCats'); link(L.income, 'list', n, 'incomeCats'); link(L.account, 'list', n, 'accountCats');
    if (logs[p.owner]) link(logs[p.owner], 'ledger', n, 'expenses');
  }
  const J = P.Joint || Object.values(P)[0];

  // ---- goals (Joint)
  const dashItems = [];
  const GS = findSheet(['Goal', 'Target', 'Saved']); const goalsTbl = GS ? GS.readTable(GS.findHeader(['Goal', 'Target', 'Saved'])) : [];
  frame('Shared goals', X.plans - 30, -60, 560, 620, 'purple');
  let gx = 0, gy = 0; const wish = [];
  for (const g of goalsTbl) {
    const target = num(g.Target), saved = num(g.Saved), monthly = num(g.Monthly);
    if (/travel/i.test(g.Goal)) continue;
    if (!target && !monthly && !saved) { wish.push(g); continue; }
    const n = node('goal', g.Goal, X.plans + gx, gy, { stage: saved >= target && target > 0 ? 'Completed' : 'Open', target, saved, due: '', priority: 'Medium', notes: g.Notes || '' });
    if (monthly && J) link(J, 'allocate', n, 'funding', { amount: monthly, period: 'month', label: '' });
    dashItems.push(n); gx = gx ? 0 : 260; if (!gx) gy += 190;
  }
  if (wish.length) { const w = node('checklist', 'Wishlist', X.plans + gx, gy, { items: toMap(wish.map((g) => ({ text: g.Goal, owner: '', notes: g.Notes || '' }))) }); dashItems.push(w); }

  // ---- travel
  const TR = findSheet(['Program', 'Owner']) || findSheet(['Trip', 'Dates', 'Status']); const T27 = findSheet(['Destination', 'Sub cat']);
  frame('Travel', X.plans - 30, 620, 560, 560, 'orange');
  let points = null;
  if (TR) {
    const pts = TR.readTable(TR.findHeader(['Program', 'Owner'])).filter((r) => r.Program);
    points = node('points', 'Points & miles', X.plans + 270, 680, { programs: toMap(pts.map((p) => ({ program: p.Program, owner: p.Owner || '', card: p.Card || '', balance: num(p.Balance), cpp: num(p['Cents / pt']), fee: num(p['Annual fee']) || '', feeMonth: p['Fee month'] || '', notes: p.Notes || '' }))) });
    dashItems.push(points);
  }
  const trips = [];
  if (T27) {
    // block format: Destination | Sub cat | Goal | Travel Date | Paycheck | Which Account
    const hdr = T27.findHeader(['Destination', 'Sub cat']); let cur = null;
    if (hdr) for (let r = hdr.row + 1; r <= T27.range.e.r; r++) {
      const dest = T27.v(r, hdr.col), sub = T27.v(r, hdr.col + 1), goal = T27.v(r, hdr.col + 2);
      if (dest && norm(sub) !== 'line items') { cur = trips.find((t) => norm(t.dest) === norm(dest)); if (!cur) { cur = { dest: String(dest).trim(), goal: num(goal), date: toISODate(T27.v(r, hdr.col + 3)), pay: num(T27.v(r, hdr.col + 4)), acct: T27.v(r, hdr.col + 5) || '', items: [] }; trips.push(cur); } }
      else if (dest && norm(sub) === 'line items') cur = trips.find((t) => norm(t.dest) === norm(dest)) || cur;
      if (sub && cur && norm(sub) !== 'line items' && norm(sub) !== 'items' && !/^total/i.test(String(T27.v(r, hdr.col) || ''))) {
        const ex = cur.items.find((i) => norm(i.name) === norm(String(sub).replace(/\s*\d+$/, '')));
        if (ex) { if (num(goal)) ex.budget = num(goal); } else cur.items.push({ name: String(sub).replace(/\s+\d+$/, '').trim(), budget: num(goal) || '' });
      }
    }
  }
  const tripsTbl = TR ? TR.readTable(TR.findHeader(['Trip', 'Dates', 'Status'])).filter((t) => t.Trip) : [];
  for (const t of tripsTbl) if (!trips.find((x) => norm(x.dest) === norm(t.Trip))) trips.push({ dest: t.Trip, status: t.Status, goal: num(t['Total cash']), items: [], notes: t.Notes || '' });
  let ty = 680, tcol = 0;
  for (const t of trips) {
    const active = t.goal || t.items.some((i) => i.budget) || t.date;
    const n = node('trip', t.dest, X.plans + (active ? 0 : tcol * 260), active ? ty : ty + 10, { destination: t.dest, start: t.date || '', end: '', status: active ? 'Planning' : t.status || 'Idea', saved: 0, usePoints: 0, budget: t.goal, items: toMap(t.items.filter((i) => i.name).map((i) => ({ name: i.name, budget: i.budget || '', actual: '' }))), notes: [t.acct && `Account: ${t.acct}`, t.notes].filter(Boolean).join('\n') }, { collapsed: !active });
    if (active) { if (t.pay && J) link(J, 'allocate', n, 'funding', { amount: t.pay, period: 'paycheck', label: t.acct ? String(t.acct).trim() : '' }); if (points) link(points, 'value', n, 'points'); ty += 300; dashItems.push(n); }
    else { tcol = (tcol + 1) % 2; if (!tcol) ty += 40; dashItems.push(n); }
  }

  // ---- properties & business
  frame('Properties & business', X.assets - 30, -60, 310, 1240, 'green');
  let ay = 0;
  for (const p of props) { const n = node('property', p.title, X.assets, ay, p.data); dashItems.push(n); ay += 300; }
  for (const p of props.filter((x) => x.data.use === 'Airbnb')) { const air = node('business', `${p.title} (Airbnb)`, X.assets, ay, { kind: 'Short-term rental', target: 0, entries: {}, notes: 'Airbnb payouts & costs by month. Wire a Filter node (e.g. description contains “Airbnb”) into Income/Expenses, or add monthly entries here.' }); dashItems.push(air); ay += 230; }
  const B = findSheet(['Venture', 'Expense']);
  if (B) {
    const side = B.readTable(B.findHeader(['Venture', 'Expense']));
    const ideas = side.filter((s) => s.Venture && !/^airbnb$/i.test(s.Venture));
    if (ideas.length) { const c = node('checklist', 'Business ideas & deductible costs', X.assets, ay, { items: toMap(ideas.map((s) => ({ text: `${s.Venture}: ${s.Expense || ''}`, owner: '', notes: [s['Monthly est.'] && `~$${s['Monthly est.']}/mo`, s['Business purpose']].filter(Boolean).join(' · ') }))) }); dashItems.push(c); ay += 230; }
  }
  // tax planning checklist
  const TX = findSheet(['Topic', 'Status', 'Owner']);
  if (TX) {
    const ck = TX.readTable(TX.findHeader(['Topic', 'Status', 'Owner']));
    const ch = TX.findHeader(['Account', 'Owner', /limit$/i]); const contrib = TX.readTable(ch); const lim = Object.keys(ch?.cols || {}).find((k) => /limit$/i.test(k)) || 'limit';
    const items = [...ck.filter((c) => c.Topic).map((c) => ({ text: c.Topic, owner: c.Owner || '', done: /done/i.test(c.Status || ''), notes: [c.Status && `[${c.Status}]`, c.Notes].filter(Boolean).join(' ') })),
      ...contrib.filter((c) => c.Account).map((c) => ({ text: `Contribute: ${c.Account}`, owner: c.Owner || '', done: num(c['Room left']) === 0 && num(c[lim]) > 0, notes: [c[lim] && `limit ${c[lim]}`, c['Contributed so far'] != null && `in ${c['Contributed so far']}`, c['Room left'] != null && `room ${c['Room left']}`, c.Notes].filter(Boolean).join(' · ') }))];
    const n = node('checklist', 'Tax planning', X.assets, ay, { items: toMap(items) }, { collapsed: true }); dashItems.push(n); ay += 60;
  }
  const gn = wb.SheetNames.find((n) => /good at/i.test(n)); const G = gn && readers.get(gn);
  if (G) {
    const lines = []; for (let r = 0; r <= G.range.e.r; r++) { const row = []; for (let c = 0; c <= G.range.e.c; c++) { const x = G.v(r, c); if (x != null && x !== '') row.push(String(x)); } if (row.length) lines.push(row.join(' · ')); }
    notes.push(node('note', gn.trim(), X.assets, ay + 20, { text: lines.join('\n'), tint: 'blue' }));
  }

  // ---- dashboard
  const dash = node('dashboard', 'Household dashboard', X.dash, 200, {
    widgets: null,
    rules: toMap([
      { name: 'Cut food & eating out 10%', kind: 'cut', match: 'Food', pct: 0.1, scope: 'each', apply: false, enabled: true, sev: 'red' },
      { name: 'Planned savings rate ≥ 30%', kind: 'savingsRate', pct: 0.3, scope: 'household', enabled: true, sev: 'amber' },
      { name: 'Goals & trips on track', kind: 'plansOnTrack', scope: 'household', enabled: true, sev: 'amber' },
    ]),
  });
  for (const p of Object.values(P)) link(p, 'summary', dash, 'items', null, { folded: true });
  for (const n of dashItems) link(n, 'summary', dash, 'items', null, { folded: true });

  assignFrames(nodes); tidy(nodes, dash);
  const settings = { trackStart: T ? (toISODate(T.kv('Tracking starts (first month column)')) || '').slice(0, 7) || '2026-10' : '2026-10' };
  return { nodes, edges, settings, stats: { people: people.length, transactions: Object.values(logs).reduce((s, l) => s + Object.keys(l.data.rows).length, 0), goals: dashItems.filter((n) => n.type === 'goal').length, trips: trips.length, properties: props.length } };
}

// ----------------------------------------------------------------- layout
const PREV_ROWS = { person: 7, goal: 6, trip: 7, property: 7, business: 4, checklist: 6, points: 5, ledger: 3, sheetfeed: 3, categories: 3, dashboard: 1 };
export function estHeight(n) {
  if (n.collapsed) return 26;
  if (n.type === 'note') return 50 + String(n.data?.text || '').split('\n').reduce((s, l) => s + Math.max(1, Math.ceil(l.length / 34)), 0) * 17;
  const T = NODE_TYPES[n.type]; const socks = (T?.inputs?.length || 0) + (T?.outputs?.length || 0);
  return 26 + 10 + socks * 22 + (PREV_ROWS[n.type] || 3) * 20 + 10;
}
// stack nodes inside each frame (1 or 2 sub-columns), size frames to fit, stack frames per column
function tidy(nodes, dash) {
  const frames = nodes.filter((n) => n.type === 'frame').sort((a, b) => a.x - b.x || a.y - b.y);
  const colY = new Map(); const GAP = 28, PAD = 30, HEAD = 34;
  for (const f of frames) {
    const kids = nodes.filter((n) => n.frame === f.id).sort((a, b) => a.y - b.y || a.x - b.x);
    const cols = f.w > 420 ? 2 : 1; const colW = Math.max(...kids.map((k) => k.w), 200) + (cols > 1 ? 150 : 30);
    const y0 = colY.get(f.x) ?? -60; f.y = y0;
    const hs = Array(cols).fill(f.y + HEAD + 10);
    for (const k of kids) { const c = hs.indexOf(Math.min(...hs)); k.x = f.x + PAD + c * colW; k.y = hs[c]; hs[c] += estHeight(k) + GAP; }
    f.w = PAD * 2 + cols * colW - 30; f.h = Math.max(...hs) - f.y + 4;
    colY.set(f.x, f.y + f.h + 60);
  }
  if (dash) { dash.x = Math.max(...frames.map((f) => f.x + f.w)) + 140; dash.y = 120; }
}

// ----------------------------------------------------------------- feeds
export function rowsFromGrid(grid, map, owner) {
  // find header row: first row containing the date & amount headers
  const want = Object.fromEntries(Object.entries(map).map(([k, v]) => [k, norm(v)]));
  let hi = grid.findIndex((r) => r.some((c) => norm(c) === want.date) && r.some((c) => norm(c) === want.amount));
  if (hi < 0) hi = grid.findIndex((r) => r.some((c) => /date/i.test(c)) && r.some((c) => /amount/i.test(c)));
  if (hi < 0) throw new Error(`Couldn't find a header row with “${map.date}” and “${map.amount}”`);
  const hdr = grid[hi].map(norm); const col = {};
  for (const [k, v] of Object.entries(want)) { let i = hdr.indexOf(v); if (i < 0) i = hdr.findIndex((h) => h && h.startsWith(v.split(' ')[0])); col[k] = i; }
  const out = [];
  for (const r of grid.slice(hi + 1)) {
    const amt = r[col.amount]; const date = toISODate(r[col.date]);
    if ((amt == null || amt === '') && !date) continue;
    if (amt == null || String(amt).trim() === '') continue;
    const g = (k) => (col[k] >= 0 ? String(r[col[k]] ?? '').trim() : '');
    out.push({ date, line: g('line'), desc: g('desc'), amount: num(amt), category: g('category'), notes: g('notes'), owner });
  }
  return out;
}

const sheetIdOf = (s) => { s = String(s || '').trim(); const m = s.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]{20,})/); if (m) return m[1]; return /^[a-zA-Z0-9-_]{25,}$/.test(s) ? s : null; };
const gidOf = (s) => (String(s || '').match(/[#&?]gid=(\d+)/) || [])[1];
const quoteTab = (t) => `'${String(t).replace(/'/g, "''")}'`;

export async function fetchFeed(node, { token } = {}) {
  const d = node.data; const tab = String(d.tab || '').trim();
  if (d.mode === 'api') {
    const id = sheetIdOf(d.url) || sheetIdOf(d.sheetId);
    if (!id) throw new Error('Paste the Google Sheet link');
    if (!token) throw new Error('Click “Connect Google Sheets” below (or in your avatar menu) to let the app read your sheets');
    const range = tab ? quoteTab(tab) : String(d.range || '').trim() || 'A:Z';
    const url = `https://sheets.googleapis.com/v4/spreadsheets/${id}/values/${encodeURIComponent(range)}?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=FORMATTED_STRING`;
    const r = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    let gmsg = ''; if (!r.ok) { try { gmsg = (await r.clone().json())?.error?.message || ''; } catch { } }
    const fail = (msg) => { const e = new Error(msg); e.authFailed = r.status === 401 || r.status === 403; return e; };
    if (r.status === 401) throw fail('Google access expired — click Connect Google Sheets again');
    if (r.status === 403 && /has not been used|is disabled|SERVICE_DISABLED/i.test(gmsg)) throw new Error('The Google Sheets API is turned off for this project — enable it in Google Cloud (APIs & Services → Library → Google Sheets API → Enable), wait a minute, then fetch again');
    if (r.status === 403 && /insufficient|scope/i.test(gmsg)) throw fail('This Google sign-in didn’t include Sheets access — click Connect Google Sheets and allow read access');
    if (r.status === 403) throw fail(`Google refused access${gmsg ? `: ${gmsg}` : ''} — make sure the account you connect with can open this sheet`);
    if (r.status === 400) throw new Error(`Tab “${tab || range}” not found in that sheet — check the spelling`);
    if (r.status === 404) throw new Error('Sheet not found — check the link');
    if (!r.ok) throw new Error(`Sheets API error ${r.status}`);
    const j = await r.json(); return rowsFromGrid(j.values || [], d.map, d.owner);
  }
  if (!d.url) throw new Error('Paste the Google Sheet link');
  let url = String(d.url).trim(); const id = sheetIdOf(url);
  const published = /\/spreadsheets\/d\/e\//.test(url) || /output=csv|\/pub(html)?\b/.test(url);
  if (id && !published) { // a normal sheet link: read one tab as CSV (needs “anyone with the link can view”)
    const gid = gidOf(url);
    url = `https://docs.google.com/spreadsheets/d/${id}/gviz/tq?tqx=out:csv&headers=1${tab ? `&sheet=${encodeURIComponent(tab)}` : gid ? `&gid=${gid}` : ''}`;
  }
  let r;
  try { r = await fetch(url, { cache: 'no-store' }); } catch { throw new Error('The browser couldn’t read that link. Share the sheet as “Anyone with the link → Viewer”, publish the tab to the web as CSV, or switch Source to Private.'); }
  if (!r.ok) throw new Error(r.status === 400 ? `Tab “${tab}” not found — check the spelling` : `Fetch failed (${r.status})`);
  const text = await r.text();
  if (/^\s*<!doctype html|<html/i.test(text)) throw new Error('Google asked for a sign-in — this sheet isn’t shared by link. Switch Source to Private, or share it as “Anyone with the link → Viewer”.');
  return rowsFromGrid(parseCSV(text), d.map, d.owner);
}

// CSV/XLSX file into an Expense Log node's rows
export function rowsFromFile(XLSX, buf, map, owner) {
  const wb = XLSX.read(buf, { cellDates: true }); const out = [];
  for (const name of wb.SheetNames) { const grid = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, defval: '' }); try { out.push(...rowsFromGrid(grid, map, owner)); } catch { } }
  return out;
}
