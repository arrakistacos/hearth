// Timeline drawer: plays every node that has money coming in and costs going out forward, month by month,
// as a "financial battery". Each month is a candle: opening charge → closing charge, the wick shows the
// month's gross money in (up) and out (down). Hollow = charging, filled = draining; colour = health.
import { NODE_TYPES, propertyCosts, costAt } from './model.js';
import { DEL } from './store.js';
import { flowAt, num, esc, money, moneyShort, pct, monthLabel, monthRange, monthDiff, addMonths, monthOf, rowsOf, sum, uid, PERIODS } from './util.js';
import { h, showPop, closePop, toast, modal } from './ui.js';
import { defaultAccount, mainAccount } from './inspector.js';

// month states, worst first. Icons make the state readable without colour.
export const ST = {
  starving: { rank: 0, label: 'Short', icon: '✕', color: 'var(--critical)' },
  unsupplied: { rank: 1, label: 'Nothing coming in', icon: '○', color: 'var(--text3)' },
  draining: { rank: 2, label: 'Draining', icon: '▼', color: 'var(--warning)' },
  behind: { rank: 2, label: 'Behind pace', icon: '▼', color: 'var(--warning)' },
  happy: { rank: 3, label: 'Healthy', icon: '✓', color: 'var(--good)' },
  full: { rank: 3, label: 'Target reached', icon: '◆', color: 'var(--good)' },
  idle: { rank: 4, label: 'Not tracked', icon: '–', color: 'var(--text3)' },
};
const worst = (a, b) => (ST[a].rank <= ST[b].rank ? a : b);
const LIQ = /cash|checking|saving|money market/i;

// ---------------------------------------------------------------- per-month money
export { flowAt };
export const whenText = (f) => (f.start && f.end ? `${monthLabel(f.start)}–${monthLabel(f.end)}` : f.start ? `from ${monthLabel(f.start)}` : f.end ? `until ${monthLabel(f.end)}` : '');
const byMonth = (rows, abs = true) => { const m = new Map(); for (const r of rows || []) { const k = r.month || monthOf(r.date); if (k) m.set(k, (m.get(k) || 0) + (abs ? Math.abs(num(r.amount)) : num(r.amount))); } return m; };
const recentAvg = (map, before) => { const ks = [...map.keys()].filter((k) => k < before).sort().slice(-3); return ks.length ? sum(ks, (k) => map.get(k)) / ks.length : null; };
const flowsIn = (flows, x, only) => (flows || []).flat().filter(Boolean).filter((f) => !only || only(f)).map((f) => ({ label: `From ${f.from || 'transfer'}${f.accountName ? ` (${f.accountName})` : ''}${f.forName ? ` · for ${f.forName}` : ''}${f.label ? ` · ${f.label}` : ''}`, at: (m) => flowAt(f, m, x.first), edgeId: f.edgeId }));

// Each adapter says what a node holds at the start, what feeds it and what it costs, month by month.
const ADAPT = {
  person(n, r, x) {
    if (x.account) return personAccount(n, r, x);
    const S = r.summary || {}; const liquid = (S.balances || []).filter((b) => b.side !== 'liability' && LIQ.test(`${b.type} ${b.name}`));
    const spent = byMonth(r.out?.ledger, false); const budget = S.expenseBudget || 0;
    const actual = (m) => m < x.today && spent.has(m);
    return {
      kind: 'reservoir', open: sum(liquid, 'value'), openNote: liquid.length ? `${liquid.map((b) => b.name).join(' + ')} today` : 'No checking or savings accounts on this sheet',
      supply: [...(S.income || []).filter((i) => i.monthly).map((i) => ({ label: i.name || 'Income', at: () => i.monthly })), ...flowsIn(S.flowsIn, x)],
      demand: [{ label: 'Budgeted spending', labelAt: (m) => (actual(m) ? 'Spending (actual)' : 'Budgeted spending'), at: (m) => (actual(m) ? spent.get(m) : budget) },
        ...(S.flowsOut || []).map((f) => ({ label: `To ${f.to}${f.forName ? ` · ${f.forName}` : ''}${f.label ? ` · ${f.label}` : ''}`, at: (m) => flowAt(f, m, x.first), edgeId: f.edgeId }))],
      help: 'Saving lines stay in your own accounts, so they are not counted as money leaving.',
    };
  },
  property(n, r, x) {
    const d = n.data || {}; const rental = d.use !== 'Primary' && d.use !== 'Land';
    const inc = byMonth(r.inputs?.income), exp = byMonth(r.inputs?.expenses);
    const rent = recentAvg(inc, x.today) ?? (rental ? num(d.rent) * (1 - num(d.vacancy)) : 0); const expAvg = recentAvg(exp, x.today) || 0;
    const hoa = d.hoaYear !== undefined ? num(d.hoaYear) / 12 : num(d.hoa);
    const act = (map, m) => m <= x.today && map.has(m);
    const supply = [];
    if ((rent || inc.size) && d.rentTo !== 'Someone else') supply.push({ label: 'Rent (after vacancy)', labelAt: (m) => (act(inc, m) ? 'Rent / payouts (actual)' : 'Rent (after vacancy)'), at: (m) => (act(inc, m) ? inc.get(m) : m < x.today ? 0 : rent) });
    const managed = (r.inputs?.funding || []).flat().some((f) => f?.fromType === 'custom');
    if (managed) supply.length = 0; // its rent arrives through the Custom node (e.g. a property manager's payout)
    supply.push(...flowsIn(r.inputs?.funding, x));
    const demand = [];
    if (num(d.payment)) demand.push({ label: d.escrow ? 'Mortgage (with tax & insurance)' : 'Mortgage', at: () => num(d.payment) });
    if (hoa) demand.push({ label: 'HOA', at: () => hoa });
    if (!d.escrow && (num(d.taxYear) || num(d.insYear))) demand.push({ label: 'Tax & insurance', at: () => (num(d.taxYear) + num(d.insYear)) / 12 });
    for (const c of propertyCosts(n)) if (!c.fixed) demand.push({ label: c.name, at: (m) => costAt(c, m) });
    if (exp.size) demand.push({ label: 'Other expenses', labelAt: (m) => (act(exp, m) ? 'Expenses (actual)' : 'Expenses (recent average)'), at: (m) => (act(exp, m) ? exp.get(m) : m < x.today ? 0 : expAvg) });
    return { kind: 'reservoir', open: 0, openNote: 'Cash set aside for this property', supply, demand };
  },
  goal(n, r, x) {
    const d = n.data || {}; const stage = d.stage || 'Open';
    if (stage === 'Completed' || stage === 'Closed') return { idle: `${stage} — nothing to track` };
    const spend = byMonth(r.inputs?.spend);
    return { kind: 'fill', open: num(d.saved), openNote: 'Saved so far', target: num(d.target), due: monthOf(r.inputs?.due || d.due) || null, draft: stage === 'Draft',
      supply: flowsIn(r.inputs?.funding, x), demand: spend.size ? [{ label: 'Spent from it', at: (m) => spend.get(m) || 0 }] : [] };
  },
  trip(n, r, x) {
    const d = n.data || {}; if (d.status === 'Done') return { idle: 'Trip done' };
    const due = monthOf(d.start) || null; const cost = num(r.summary?.target);
    return { kind: 'fill', open: num(d.saved), openNote: 'Saved so far', target: cost, due, spendAt: due && cost ? due : null, draft: d.status === 'Idea',
      supply: flowsIn(r.inputs?.funding, x), demand: due && cost ? [{ label: 'The trip', at: (m) => (m === due ? cost : 0) }] : [] };
  },
  business(n, r, x) {
    const d = n.data || {}; const inc = new Map(), exp = new Map();
    for (const e of rowsOf(d.entries)) if (e.month) { const mm = e.type === 'Expense' ? exp : inc; mm.set(e.month, (mm.get(e.month) || 0) + Math.abs(num(e.amount))); }
    for (const [k, v] of byMonth(r.inputs?.income)) inc.set(k, (inc.get(k) || 0) + v);
    for (const [k, v] of byMonth(r.inputs?.expenses)) exp.set(k, (exp.get(k) || 0) + v);
    const ia = recentAvg(inc, x.today) || 0, ea = recentAvg(exp, x.today) || 0;
    const at = (map, avg) => (m) => (m < x.today ? map.get(m) || 0 : m === x.today && map.has(m) ? Math.max(map.get(m), avg) : avg);
    return { kind: 'reservoir', open: 0, openNote: 'Business cash on hand',
      supply: [{ label: 'Income', labelAt: (m) => (m < x.today ? 'Income (actual)' : 'Income (recent average)'), at: at(inc, ia) }, ...flowsIn(r.inputs?.funding, x)],
      demand: [{ label: 'Expenses', labelAt: (m) => (m < x.today ? 'Expenses (actual)' : 'Expenses (recent average)'), at: at(exp, ea) }] };
  },
  custom(n, r, x) {
    const C = r.out?._calc; const S = r.summary || {}; if (!C) return { idle: 'Not calculated yet' };
    const L = S.lines || []; const d = n.data || {};
    const line = (l) => ({ label: l.name, at: (m) => C(m).per.get(l.id) || 0 });
    return { kind: num(d.target) > 0 ? 'fill' : 'reservoir', open: num(d.balance), openNote: 'Holds now', target: num(d.target), due: monthOf(d.due) || null,
      supply: [...L.filter((l) => l.dir === 'In').map(line), ...flowsIn(S.flowsIn, x)],
      demand: [...L.filter((l) => l.dir === 'Out').map(line), ...(S.flowsOut || []).map((f) => ({ label: `To ${f.to}${f.rest ? ' (what’s left)' : ''}${f.label ? ` · ${f.label}` : ''}`, at: (m) => flowAt(f, m, x.first) }))],
      help: 'Lines use their actuals where you have them, estimates otherwise.' };
  },
  generic(n, r, x) { return { kind: 'reservoir', open: 0, openNote: 'Set a starting balance', supply: flowsIn(r.inputs?.funding, x), demand: [] }; },
};
// One account on a budget sheet. Rows without an account use the sheet's main account (Checking by default).
function personAccount(n, r, x) {
  const d = n.data || {}, S = r.summary || {}; const id = x.account; const b = d.balances?.[id];
  if (!b) return { idle: 'That account no longer exists — pick another in ⚙' };
  const main = mainAccount(n); const isMain = id === main; const where = (a) => (a && d.balances?.[a] ? a : main);
  const debt = b.side === 'liability'; const rate = num(b.rate);
  const rows = rowsOf(d.budget); const acctOf = new Map(rows.map((l) => [l.id, l.account || '']));
  const lines = (S.lines || []).map((l) => ({ ...l, account: acctOf.get(l.id) || '' }));
  const mine = lines.filter((l) => l.kind === 'Expense' && where(l.account) === id); const plan = sum(mine, 'monthly');
  const spent = new Map(); for (const row of r.out?.ledger || []) { const a = row.lineId ? where(acctOf.get(row.lineId)) : main; if (a === id && row.month) spent.set(row.month, (spent.get(row.month) || 0) + num(row.amount)); }
  const actual = (m) => m < x.today && spent.has(m);
  const supply = [], demand = [];
  for (const i of S.income || []) if (i.monthly && where(i.account) === id) supply.push({ label: i.name || 'Income', at: () => (debt ? 0 : i.monthly) });
  supply.push(...flowsIn(S.flowsIn, x, (f) => where(f.toAccount) === id));
  for (const l of lines) if (l.kind === 'Saving' && l.account && where(l.account) !== main) { // saving moves money from the main account into its own
    if (where(l.account) === id) supply.push({ label: `Saving · ${l.name}`, at: () => l.monthly });
    else if (isMain) demand.push({ label: `Saving · ${l.name} → ${d.balances[l.account]?.name || ''}`, at: () => l.monthly });
  }
  if (plan || spent.size) demand.push({ label: debt ? 'Charges' : 'Budgeted spending', labelAt: (m) => (actual(m) ? (debt ? 'Charges (actual)' : 'Spending (actual)') : debt ? 'Charges (budgeted)' : 'Budgeted spending'), at: (m) => (actual(m) ? spent.get(m) : plan) });
  for (const f of S.flowsOut || []) if (where(f.account) === id) demand.push({ label: `To ${f.to}${f.toAccountName ? ` (${f.toAccountName})` : ''}${f.forName ? ` · ${f.forName}` : ''}${f.label ? ` · ${f.label}` : ''}`, at: (m) => flowAt(f, m, x.first) });
  if (debt) {
    if (num(b.payment)) supply.push({ label: 'Payment', at: (m, bal) => Math.min(num(b.payment), Math.max(0, -bal)) });
    if (rate) demand.push({ label: 'Interest', at: (m, bal) => (Math.max(0, -bal) * rate) / 12 });
    return { kind: 'debt', open: -num(b.value), openNote: `${b.name} owed today`, supply, demand, acctName: b.name };
  }
  if (rate) supply.push({ label: 'Interest / growth', at: (m, bal) => (Math.max(0, bal) * rate) / 12 });
  return { kind: 'reservoir', open: num(b.value), openNote: `${b.name} balance today`, supply, demand, acctName: b.name,
    help: isMain ? 'This is the main account: income, spending and transfers that don’t name an account land here.' : `Only rows that name ${b.name} land here — set the Account column on the budget sheet, or the account on each transfer.` };
}
const acctOptionsFor = (n, sel) => { const m = mainAccount(n); return `<option value="">${esc(m ? `${n.data.balances[m]?.name} (main)` : 'Main account')}</option>${rowsOf(n.data?.balances).filter((b) => b.name && b.id !== m).map((b) => `<option value="${b.id}" ${b.id === sel ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}`; };
export const hasBattery = (n) => !!n && !n.muted && (n.type in ADAPT || !!NODE_TYPES[n.type]?.inputs?.some((i) => i.k === 'funding'));

// ---------------------------------------------------------------- simulation
export function simulate(node, r, range, today) {
  const tl = node.data?.tl || {};
  let wf = tl.from || range.from, wt = tl.to || range.to; if (wt < wf) [wf, wt] = [wt, wf];
  const x = { first: wf, today, account: node.type === 'person' ? tl.account || null : null };
  let spec; try { spec = r ? (ADAPT[node.type] || ADAPT.generic)(node, r, x) : { idle: 'Not calculated yet' }; } catch (e) { console.error(e); spec = { idle: `Error: ${e.message}` }; }
  const sim = { id: node.id, node, wf, wt, spec, tl, months: new Map(), list: [], state: 'idle', verdict: spec.idle || '', acctName: spec.acctName || (x.account ? '?' : '') };
  if (spec.idle) return sim;
  if (spec.kind === 'fill' && !(spec.target > 0)) { spec.kind = 'reservoir'; spec.spendAt = null; }
  if (spec.spendAt) { if (spec.spendAt < wf) { sim.verdict = `Trip was ${monthLabel(spec.spendAt)}`; return sim; } if (spec.spendAt < wt) wt = spec.spendAt; sim.wt = wt; }
  const floor = num(tl.floor), upkeep = num(tl.upkeep);
  const open = tl.open !== undefined && tl.open !== null && tl.open !== '' ? (spec.kind === 'debt' ? -Math.abs(num(tl.open)) : num(tl.open)) : spec.open;
  const events = rowsOf(tl.events).filter((e) => e.month && num(e.amount));
  const demand = upkeep ? [...spec.demand, { label: 'Upkeep', at: () => upkeep }] : spec.demand;
  let bal = open;
  for (const m of monthRange(wf, wt)) {
    const ins = [], outs = [];
    for (const s of spec.supply) { const v = s.at(m, bal); if (v > 0.004) ins.push({ label: s.labelAt?.(m) || s.label, v }); }
    for (const s of demand) { const v = s.at(m, bal); if (v > 0.004) outs.push({ label: s.labelAt?.(m) || s.label, v }); else if (v < -0.004) ins.push({ label: `${s.labelAt?.(m) || s.label} (refund)`, v: -v }); }
    for (const e of events) if (e.month === m) (num(e.amount) > 0 ? ins : outs).push({ label: e.label || 'One-off', v: Math.abs(num(e.amount)), event: true });
    const inn = sum(ins, 'v'), out = sum(outs, 'v'), o = bal, c = o + inn - out;
    sim.list.push({ m, o, c, inn, out, ins, outs, hi: Math.max(o, c, o + inn), lo: Math.min(o, c, o - out) });
    bal = c;
  }
  const L = sim.list; L.forEach((p) => sim.months.set(p.m, p));
  Object.assign(sim, { open, floor, kind: spec.kind, target: spec.target, due: spec.due, spendAt: spec.spendAt, draft: !!spec.draft });
  if (!L.length) { sim.verdict = 'Outside the timeline'; return sim; }
  const last = L[L.length - 1]; const idx = (m) => L.findIndex((p) => p.m === m);
  const needFor = (gap, n) => Math.ceil(gap / Math.max(1, n));

  const noSource = !spec.supply.length && !events.some((e) => num(e.amount) > 0);
  if (spec.kind === 'debt') {
    for (const p of L) p.st = p.c >= -0.5 ? 'full' : p.c > p.o + 0.5 ? 'happy' : p.c < p.o - 0.5 ? 'draining' : p.inn <= 0.004 ? 'unsupplied' : 'happy';
    const paid = L.find((p) => p.c >= -0.5); const net = (last.c - open) / L.length;
    if (open >= -0.5) sim.verdict = 'Nothing owed';
    else if (paid) sim.verdict = `Paid off ${monthLabel(paid.m)}`;
    else if (net > 0.5) sim.verdict = `Paying down ${money(net)}/mo · owe ${moneyShort(-last.c)} by ${monthLabel(last.m)} · paid off ≈${monthLabel(addMonths(last.m, Math.ceil(-last.c / net)))}`;
    else if (net < -0.5) sim.verdict = `Growing ${money(-net)}/mo · owe ${moneyShort(-last.c)} by ${monthLabel(last.m)}`;
    else sim.verdict = `Owe ${moneyShort(-last.c)} — no payments set`;
  } else if (spec.kind === 'reservoir') {
    for (const p of L) p.st = noSource && p.out > 0.004 ? 'unsupplied' : p.c < floor - 0.5 ? 'starving' : p.inn <= 0.004 && p.out > 0.004 ? 'unsupplied' : p.c < p.o - 0.5 ? 'draining' : 'happy';
    const short = L.find((p) => p.st === 'starving');
    const net = (last.c - open) / L.length; const drains = L.filter((p) => p.st === 'draining').length;
    if (noSource && L.some((p) => p.out > 0.004)) {
      sim.need = Math.ceil(sum(L, 'out') / L.length); const dry = L.find((p) => p.c < floor - 0.5);
      sim.verdict = `Nothing linked to pay its ${money(sim.need)}/mo${dry ? ` · reserve gone ${monthLabel(dry.m)}` : ''} — add support in ⚙`;
    } else if (short) {
      let need = 0; L.forEach((p, i) => { if (p.c < floor) need = Math.max(need, (floor - p.c) / (i + 1)); });
      sim.need = Math.ceil(need); sim.verdict = `Runs short ${monthLabel(short.m)} · needs +${money(sim.need)}/mo`;
    } else if (net < -0.5) {
      const left = Math.floor((last.c - floor) / -net);
      sim.verdict = `${L.every((p) => p.inn <= 0.004) ? 'Nothing coming in' : 'Draining'} ${money(-net)}/mo · ${left >= 1 ? `cushion lasts ≈${left} mo past ${monthLabel(last.m)}` : `ends at ${money(last.c)}, just above ${floor ? 'your floor' : 'zero'}`}`;
    } else if (L.every((p) => p.inn <= 0.004 && p.out <= 0.004)) sim.verdict = 'No money in or out yet';
    else if (drains) sim.verdict = `Holds up · ends at ${moneyShort(last.c)}, but drains in ${drains} of ${L.length} months`;
    else sim.verdict = `Healthy · ${net >= 0.5 ? `+${money(net)}/mo, ` : ''}ends at ${moneyShort(last.c)}`;
  } else {
    const T = spec.target, due = spec.due;
    const level = (p) => (spec.spendAt === p.m ? p.o + p.inn : p.c);
    const hit = L.find((p) => level(p) >= T - 0.5); const reach = hit?.m || null; sim.reach = reach;
    const onTrack = !!reach && (!due || reach <= due);
    for (const p of L) {
      if (spec.spendAt === p.m) p.st = level(p) >= T - 0.5 ? 'full' : 'starving';
      else if (reach && p.m >= reach) p.st = 'full';
      else if (due && p.m >= due) p.st = 'starving';
      else if (p.inn <= 0.004) p.st = 'unsupplied';
      else p.st = onTrack || !due ? 'happy' : 'behind';
    }
    const T$ = moneyShort(T);
    if (spec.spendAt) {
      const p = sim.months.get(spec.spendAt);
      if (p && p.st === 'full') sim.verdict = `Covered for ${monthLabel(due)} · ${money(level(p) - T)} to spare`;
      else if (p) { const gap = T - level(p); sim.need = needFor(gap, idx(p.m) + 1); sim.verdict = `Short ${money(gap)} for ${monthLabel(due)} · needs +${money(sim.need)}/mo`; }
      else sim.verdict = `${pct(Math.max(0, last.c) / T)} of ${T$} by ${monthLabel(last.m)} · trip ${monthLabel(due)}`;
    } else if (reach) {
      const d = due ? monthDiff(reach, due) : null;
      if (d === null) sim.verdict = `Hits ${T$} ${monthLabel(reach)}`;
      else if (d > 0) sim.verdict = `Hits ${T$} ${monthLabel(reach)} · ${d} mo before due`;
      else if (d === 0) sim.verdict = `Hits ${T$} ${monthLabel(reach)} · right on time`;
      else { const p = sim.months.get(due); const gap = p ? T - p.c : 0; if (p) sim.need = needFor(gap, idx(due) + 1); sim.verdict = `Hits ${T$} ${monthLabel(reach)} · ${-d} mo late${p ? ` · +${money(sim.need)}/mo makes it on time` : ''}`; }
    } else if (due && due < wf) sim.verdict = `Past due ${monthLabel(due)} · ${money(T - last.c)} to go`;
    else if (due && sim.months.has(due)) { const p = sim.months.get(due); const gap = T - p.c; sim.need = needFor(gap, idx(due) + 1); sim.verdict = `Short ${money(gap)} at due ${monthLabel(due)} · needs +${money(sim.need)}/mo`; }
    else if (L.every((p) => p.inn <= 0.004)) sim.verdict = `No funding linked · ${money(T - open)} to go`;
    else if (due) { const gap = T - last.c; const per = (last.c - open) / L.length; const need = (T - open) / (monthDiff(wf, due) + 1); sim.verdict = `${pct(Math.max(0, last.c) / T)} of ${T$} by ${monthLabel(last.m)} · ${per >= need - 0.5 ? 'on pace' : `needs +${money(Math.ceil(need - per))}/mo`} for ${monthLabel(due)}`; if (per < need - 0.5) sim.need = Math.ceil(need - per); void gap; }
    else sim.verdict = `${pct(Math.max(0, last.c) / T)} of ${T$} by ${monthLabel(last.m)}`;
  }
  sim.state = L.every((p) => p.inn <= 0.004 && p.out <= 0.004) && !(spec.kind === 'fill' && open > 0) ? 'idle' : L.reduce((s, p) => worst(s, p.st === 'full' ? 'happy' : p.st), 'happy');
  if (sim.draft) sim.verdict = `Draft · ${sim.verdict}`;
  return sim;
}

// ---------------------------------------------------------------- drawer UI
const HATCH = (id) => `<pattern id="${id}" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" fill="transparent"/><line x1="0" y1="0" x2="0" y2="6" stroke="var(--line2)" stroke-width="1.4"/></pattern>`;
const TYPE_ORDER = { person: 0, custom: 1, property: 2, business: 3, goal: 4, trip: 5 };

export class Timeline {
  constructor(app, el) {
    this.app = app; this.el = el; this.store = app.store; this.sims = new Map(); this.hover = null;
    el.addEventListener('click', (e) => this.onClick(e));
    el.addEventListener('change', (e) => this.onChange(e));
    el.addEventListener('pointerdown', (e) => this.onDown(e));
    el.addEventListener('pointermove', (e) => this.onMove(e));
    el.addEventListener('pointerleave', (e) => { if (!e.pointerType || e.pointerType === 'mouse') this.unhover(); });
    window.addEventListener('pointerdown', (e) => { if (this.tipEl && !this.el.contains(e.target)) this.unhover(); }, true);
    el.addEventListener('dblclick', (e) => { const w = e.target.closest('.tl-wh'); if (w) this.setNode(w.dataset.id, { [`data.tl.${w.dataset.w}`]: DEL }, `reset timeline ${w.dataset.w === 'from' ? 'start' : 'end'}`); });
    el.addEventListener('keydown', (e) => e.stopPropagation());
    window.addEventListener('resize', () => { if (this.s.open) this.el.style.height = `${this.height()}px`; });
    let t; new ResizeObserver(() => { clearTimeout(t); t = setTimeout(() => { if (this.s.open && this.app.view === 'graph') this.render(); }, 60); }).observe(el);
  }
  get s() { return (this.app.settings.tl ||= {}); }
  save() { this.app.saveSettings(); }
  range() { const from = this.s.from || this.app.month; const to = this.s.to && this.s.to > from ? this.s.to : addMonths(from, 12); return { from, to }; }
  pinned(n) { return !!n?.data?.tl?.on; }
  ids() {
    const all = [...this.store.nodes.values()].filter((n) => NODE_TYPES[n.type] && hasBattery(n));
    const pick = this.s.mode === 'all' ? all : all.filter((n) => this.pinned(n) || this.app.selection.has(n.id));
    return pick.map((n) => n.id);
  }
  compute() {
    const res = this.app.result?.results; const range = this.range(); this.sims = new Map();
    const want = new Set(this.ids()); for (const n of this.store.nodes.values()) if (this.pinned(n) && hasBattery(n)) want.add(n.id);
    for (const id of want) { const n = this.store.node(id); if (n) this.sims.set(id, simulate(n, res?.get(id), range, this.app.month)); }
  }
  statusOf(id) { return this.sims.get(id); }
  update() { this.compute(); this.render(); }
  toggle(force) { this.s.open = force ?? !this.s.open; this.save(); this.update(); }
  reveal(id) {
    const n = this.store.node(id); if (!n) return;
    if (!this.pinned(n) && !this.app.selection.has(id) && this.s.mode !== 'all') this.app.select([id]);
    this.s.open = true; this.save(); this.update();
    requestAnimationFrame(() => { const lane = this.el.querySelector(`.lane[data-id="${id}"]`); lane?.scrollIntoView({ block: 'nearest' }); lane?.classList.add('flash'); setTimeout(() => lane?.classList.remove('flash'), 900); });
  }
  pin(id, on) {
    const n = this.store.node(id); if (!n) return;
    this.store.patchNode(id, { 'data.tl.on': on ? true : DEL }, `${on ? 'added' : 'removed'} ${n.title} ${on ? 'to' : 'from'} the timeline`);
    if (on && !this.s.open) { this.s.open = true; this.save(); }
  }
  setNode(id, fields, label) { const n = this.store.node(id); if (n) this.store.patchNode(id, fields, `${n.title}: ${label}`); }
  // never cover the whole graph: its toolbar (and the app's top bar above it) stay on screen
  height() { const ph = this.el.parentElement?.clientHeight || innerHeight; const max = Math.max(150, Math.min(ph * 0.8, ph - 110)); return Math.round(Math.min(max, Math.max(140, this.s.h || (innerWidth < 760 ? innerHeight * 0.5 : 300)))); }

  lanes() {
    return this.ids().map((id) => this.sims.get(id)).filter(Boolean).sort((a, b) => ST[a.state].rank - ST[b.state].rank || (TYPE_ORDER[a.node.type] ?? 9) - (TYPE_ORDER[b.node.type] ?? 9) || a.node.title.localeCompare(b.node.title));
  }

  render() {
    const el = this.el; const s = this.s; const open = !!s.open;
    if (this.app.view !== 'graph') return;
    const range = this.range(); const months = monthRange(range.from, range.to); const lanes = this.lanes();
    const counts = {}; for (const l of lanes) counts[l.state] = (counts[l.state] || 0) + 1;
    const cnt = ['starving', 'unsupplied', 'draining', 'happy', 'idle'].filter((k) => counts[k]).map((k) => `<span class="tl-cnt" style="--c:${ST[k].color}" title="${ST[k].label}"><i>${ST[k].icon}</i>${counts[k]} ${k === 'happy' ? 'healthy' : k === 'starving' ? 'short' : k === 'unsupplied' ? 'no supply' : k === 'idle' ? 'idle' : 'draining'}</span>`).join('');
    const scroll = el.querySelector('.tl-lanes')?.scrollTop || 0;
    el.classList.toggle('open', open); el.style.height = open ? `${this.height()}px` : '';
    const mode = s.mode === 'all' ? 'all' : 'focus', style = s.style === 'strip' ? 'strip' : 'candles';
    const spanOn = (n) => monthDiff(range.from, range.to) === n && (!s.from || s.from === this.app.month) ? 'on' : '';
    let html = `<div class="tl-grip" title="Drag to resize"></div><div class="tl-bar">
      <button class="tl-tog" data-a="toggle" title="Timeline (T)"><span class="tl-ico"></span>Timeline <b>${open ? '▾' : '▴'}</b></button>
      <span class="tl-counts">${cnt || `<span class="muted sm">${mode === 'all' ? 'No nodes with money in or out yet' : 'Pin or select a goal, budget, property…'}</span>`}</span>`;
    if (open) html += `<span class="tl-sp"></span>
      <div class="seg" title="Which nodes to show"><button data-mode="focus" class="${mode === 'focus' ? 'on' : ''}">Pinned<span class="lg"> &amp; selected</span></button><button data-mode="all" class="${mode === 'all' ? 'on' : ''}"><span class="lg">Everything</span><span class="sm-only">All</span></button></div>
      <div class="tl-range"><input type="month" data-r="from" value="${range.from}" title="Timeline starts"><span>→</span><input type="month" data-r="to" value="${range.to}" title="Timeline ends">
        ${[[6, '6m'], [12, '1y'], [24, '2y'], [60, '5y']].map(([n, l]) => `<button data-span="${n}" class="${spanOn(n)}" title="From ${monthLabel(this.app.month)} for ${n} months">${l}</button>`).join('')}</div>
      <div class="seg" title="Lane style"><button data-style="candles" class="${style === 'candles' ? 'on' : ''}">Candles</button><button data-style="strip" class="${style === 'strip' ? 'on' : ''}">Strip</button></div>
      <button class="icon-btn" data-a="help" title="How to read the timeline">?</button>`;
    html += '</div>';
    if (open) {
      html += `<div class="tl-body ${style}"><div class="tl-axis"><div class="tl-al">${months.length} months</div><div class="tl-ac"></div></div><div class="tl-lanes">`;
      if (!lanes.length) html += `<div class="tl-empty">${mode === 'all' ? 'Nothing here yet — budget sheets, properties, goals, trips and businesses show up once they exist.' : 'Select nodes on the graph (Shift-click for several) or right-click a node → <b>Add to timeline</b> to keep it here. <button class="linkbtn" data-mode="all">Show everything</button>'}</div>`;
      for (const l of lanes) {
        const n = l.node, pin = this.pinned(n), sel = this.app.selection.has(n.id), st = ST[l.state];
        const win = l.tl.from || l.tl.to ? `<span class="lane-win" title="This lane has its own window">${monthLabel(l.wf)}–${monthLabel(l.wt)}</span>` : '';
        html += `<div class="lane st-${l.state}${pin ? ' pinned' : ''}${sel ? ' sel' : ''}${l.draft ? ' draft' : ''}" data-id="${n.id}" style="--c:${st.color}">
          <div class="lane-l"><div class="lane-t"><button class="lane-name" data-go="${n.id}" title="Show on the graph">${esc(n.title)}${l.acctName ? `<span class="lane-acct"> · ${esc(l.acctName)}</span>` : ''}</button><span class="lane-k">${esc(NODE_TYPES[n.type]?.label || '')}</span>${win}</div>
            <div class="lane-v" title="${esc(st.label)} — ${esc(l.verdict)}"><i>${st.icon}</i>${esc(l.verdict)}</div>
            <div class="lane-a"><button data-pin="${n.id}" class="${pin ? 'on' : ''}" title="${pin ? 'Pinned — click to unpin' : 'Keep on the timeline'}">${pin ? 'Pinned' : 'Pin'}</button><button data-set="${n.id}" title="Timeline settings: window, starting balance, supply, one-offs">⚙</button></div></div>
          <div class="lane-c" data-chart="${n.id}"></div></div>`;
      }
      html += '</div></div>';
    }
    el.innerHTML = html;
    if (!open) return;
    const lanesEl = el.querySelector('.tl-lanes'); lanesEl.scrollTop = scroll;
    const ac = el.querySelector('.tl-ac'); const W = Math.max(60, ac.clientWidth); this._geo = { months, W, band: W / months.length };
    ac.innerHTML = this.axisSVG(months, W);
    for (const l of lanes) { const c = el.querySelector(`[data-chart="${l.id}"]`); if (c) c.innerHTML = this.laneSVG(l, months, W, style === 'strip' ? 18 : Math.max(64, c.clientHeight || 86), style === 'strip'); }
    if (this.hover != null) this.paintHover(this.hover);
    this.refreshPop();
  }

  axisSVG(months, W) {
    const band = W / months.length; const every = Math.max(1, Math.ceil(46 / band)); const today = this.app.month;
    let out = `<svg width="${W}" height="20" class="tl-axsvg">`;
    months.forEach((m, i) => {
      const jan = m.endsWith('-01');
      if (i % every === 0 || (jan && every <= 3)) out += `<text x="${(i + 0.5) * band}" y="13" text-anchor="middle" class="${m === today ? 'now' : ''}${jan ? ' yr' : ''}">${jan || i === 0 ? monthLabel(m) : monthLabel(m).slice(0, 3)}</text>`;
    });
    return `${out}<rect class="tl-hl" y="0" height="20" width="${band}" x="-999"/></svg>`;
  }

  laneSVG(l, months, W, H, strip) {
    const band = W / months.length; const pts = months.map((m) => l.months.get(m)); const hid = `tlh-${l.id}`;
    const inWin = (m) => m >= l.wf && m <= l.wt;
    let out = `<svg width="${W}" height="${H}" data-id="${l.id}"><defs>${HATCH(hid)}<clipPath id="${hid}c"><rect x="0" y="1" width="${W}" height="${H - 2}"/></clipPath></defs>`;
    if (strip) {
      months.forEach((m, i) => { const p = pts[i]; out += p ? `<rect x="${i * band + 1}" y="2" width="${Math.max(1, band - 2)}" height="${H - 4}" rx="2" fill="${ST[p.st].color}" opacity="${p.st === 'unsupplied' ? 0.45 : 0.85}"/>` : `<rect x="${i * band}" y="2" width="${band}" height="${H - 4}" fill="url(#${hid})"/>`; });
      return `${out}<rect class="tl-hl" y="0" height="${H}" width="${band}" x="-999"/></svg>`;
    }
    // scale to the balance itself (bodies); wicks — the month's gross money in/out — are clipped to the lane
    const top = 8, bot = 6; const vals = l.kind === 'fill' ? [] : [0, l.floor || 0]; for (const p of pts) if (p) vals.push(p.o, p.c);
    if (!vals.length) vals.push(0); if (l.kind === 'fill' && Math.min(...vals) <= 0) vals.push(0);
    if (l.kind === 'fill' && l.target) vals.push(l.target);
    let lo = Math.min(...vals), hi = Math.max(...vals); if (hi - lo < 1) hi = lo + 1; const padv = (hi - lo) * 0.06; lo -= padv; hi += padv;
    const y = (v) => top + ((hi - v) / (hi - lo)) * (H - top - bot);
    // outside this lane's own window
    let run = null; const flush = (i) => { if (run != null) { out += `<rect x="${run * band}" y="0" width="${(i - run) * band}" height="${H}" fill="url(#${hid})" opacity=".7"/>`; run = null; } };
    months.forEach((m, i) => { if (!pts[i]) { if (run == null) run = i; } else flush(i); }); flush(months.length);
    // short months tint
    months.forEach((m, i) => { const p = pts[i]; if (p?.st === 'starving') out += `<rect x="${i * band}" y="0" width="${band}" height="${H}" fill="var(--critical)" opacity=".09"/>`; });
    const today = months.indexOf(this.app.month); if (today >= 0) out += `<line x1="${(today + 0.5) * band}" x2="${(today + 0.5) * band}" y1="0" y2="${H}" class="tl-now"/>`;
    out += `<line x1="0" x2="${W}" y1="${y(0)}" y2="${y(0)}" class="tl-zero"/>`;
    if (l.floor) out += `<line x1="0" x2="${W}" y1="${y(l.floor)}" y2="${y(l.floor)}" class="tl-floor"/><text x="${W - 3}" y="${y(l.floor) - 3}" text-anchor="end" class="tl-lab">keep ${moneyShort(l.floor)}</text>`;
    if (l.kind === 'fill' && l.target) out += `<line x1="0" x2="${W}" y1="${y(l.target)}" y2="${y(l.target)}" class="tl-target"/><text x="${W - 3}" y="${y(l.target) - 3}" text-anchor="end" class="tl-lab">target ${moneyShort(l.target)}</text>`;
    const di = l.due ? months.indexOf(l.due) : -1;
    if (di >= 0) out += `<line x1="${(di + 0.5) * band}" x2="${(di + 0.5) * band}" y1="0" y2="${H}" class="tl-due"/><text x="${(di + 0.5) * band + 3}" y="9" class="tl-lab">${l.spendAt ? 'trip' : 'due'}</text>`;
    // candles
    const bw = Math.max(2, Math.min(16, band * 0.62));
    months.forEach((m, i) => {
      const p = pts[i]; if (!p) return; const cx = (i + 0.5) * band; const col = ST[p.st].color; const up = p.c >= p.o - 0.004;
      const yt = y(Math.max(p.o, p.c)), yb = y(Math.min(p.o, p.c)); const hgt = Math.max(1.5, yb - yt);
      out += `<line x1="${cx}" x2="${cx}" y1="${y(p.hi)}" y2="${y(p.lo)}" stroke="${col}" stroke-width="1" opacity=".55" clip-path="url(#${hid}c)"/>`;
      out += up ? `<rect x="${cx - bw / 2 + 0.75}" y="${yt + 0.75}" width="${bw - 1.5}" height="${Math.max(0.5, hgt - 1.5)}" rx="1.5" fill="var(--bg2)" stroke="${col}" stroke-width="1.5"/>`
        : `<rect x="${cx - bw / 2}" y="${yt}" width="${bw}" height="${hgt}" rx="1.5" fill="${col}"/>`;
    });
    const ri = l.reach ? months.indexOf(l.reach) : -1;
    if (ri >= 0 && !l.spendAt) { const cx = (ri + 0.5) * band, cy = y(l.target); out += `<path d="M${cx} ${cy - 5}l5 5-5 5-5-5z" fill="var(--good)" stroke="var(--bg2)" stroke-width="1.5"/>`; }
    // y extents (text uses text inks)
    out += `<text x="3" y="${top + 2}" class="tl-ylab">${moneyShort(hi - padv)}</text><text x="3" y="${H - 2}" class="tl-ylab">${moneyShort(lo + padv)}</text>`;
    // window handles
    const fi = months.indexOf(l.wf), ti = months.indexOf(l.wt);
    if (fi >= 0) out += `<rect class="tl-wh" data-id="${l.id}" data-w="from" x="${fi * band - 4}" y="0" width="8" height="${H}"><title>Drag to change when this lane starts · double-click to reset</title></rect>`;
    if (ti >= 0) out += `<rect class="tl-wh" data-id="${l.id}" data-w="to" x="${(ti + 1) * band - 4}" y="0" width="8" height="${H}"><title>Drag to change when this lane ends · double-click to reset</title></rect>`;
    void inWin;
    return `${out}<rect class="tl-hl" y="0" height="${H}" width="${band}" x="-999"/></svg>`;
  }

  // ---------------------------------------------------------------- hover + tooltip
  idxAt(svg, clientX) { const g = this._geo; if (!g) return null; const r = svg.getBoundingClientRect(); const i = Math.floor((clientX - r.left) / g.band); return i >= 0 && i < g.months.length ? i : null; }
  paintHover(i) {
    const g = this._geo; if (!g) return;
    for (const r of this.el.querySelectorAll('.tl-hl')) r.setAttribute('x', i == null ? -999 : i * g.band);
  }
  unhover() { this.hover = null; this.paintHover(null); this.tipEl?.remove(); this.tipEl = null; }
  onMove(e) {
    if (this.drag) return;
    const svg = e.target.closest?.('.lane-c svg'); if (!svg) { if (!e.target.closest?.('.tl-ac')) { if (this.hover != null) this.unhover(); } else { const i = this.idxAt(e.target.closest('.tl-ac').querySelector('svg'), e.clientX); this.hover = i; this.paintHover(i); } return; }
    const i = this.idxAt(svg, e.clientX); this.hover = i; this.paintHover(i);
    if (i == null) { this.tipEl?.remove(); this.tipEl = null; return; }
    this.showTip(svg.dataset.id, this._geo.months[i], e.clientX, e.clientY);
  }
  showTip(id, m, x, y) {
    const l = this.sims.get(id); if (!l) return; const p = l.months.get(m);
    let html = `<div class="tt-h"><b>${esc(l.node.title)}${l.acctName ? ` · ${esc(l.acctName)}` : ''}</b> · ${monthLabel(m, true)}</div>`;
    if (!p) html += `<div class="muted">Outside this lane's window (${monthLabel(l.wf)} – ${monthLabel(l.wt)})</div>`;
    else {
      const st = ST[p.st];
      html += `<div class="tt-st" style="color:${st.color}">${st.icon} ${st.label}</div><div class="tt-g"><span>Start</span><b>${money(p.o)}</b>`;
      for (const r of p.ins) html += `<span class="pos">+ ${esc(r.label)}</span><b>${money(r.v)}</b>`;
      for (const r of p.outs) html += `<span class="neg">− ${esc(r.label)}</span><b>${money(r.v)}</b>`;
      if (!p.ins.length && !p.outs.length) html += '<span class="muted">No money in or out</span><b></b>';
      html += `<span>End</span><b class="${p.c < (l.floor || 0) ? 'neg' : ''}">${money(p.c)}</b></div>`;
      const net = p.c - p.o; html += `<div class="tt-f">${l.kind === 'debt' ? (net >= 0 ? 'Paid down' : 'Debt grew') : net >= 0 ? 'Charging' : 'Draining'} ${money(Math.abs(net))} this month${l.kind === 'fill' && l.target ? ` · ${pct(Math.max(0, p.c) / l.target)} of target` : ''}</div>`;
    }
    if (!this.tipEl) { this.tipEl = h('<div class="tl-tip"></div>'); document.body.append(this.tipEl); }
    this.tipEl.innerHTML = html; const r = this.tipEl.getBoundingClientRect();
    let left = x + 14, top = y - r.height - 12; if (left + r.width > innerWidth - 6) left = x - r.width - 14; if (top < 6) top = y + 16;
    this.tipEl.style.left = `${Math.max(6, left)}px`; this.tipEl.style.top = `${Math.max(6, Math.min(top, innerHeight - r.height - 6))}px`;
  }

  // ---------------------------------------------------------------- pointer: resize drawer, drag lane windows, touch tooltips
  onDown(e) {
    if (e.target.closest('.tl-grip')) {
      e.preventDefault(); const h0 = this.el.offsetHeight, y0 = e.clientY; document.body.classList.add('resizing');
      const mv = (ev) => { this.s.h = Math.round(h0 + (y0 - ev.clientY)); this.el.style.height = `${this.height()}px`; };
      const up = () => { document.body.classList.remove('resizing'); window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); this.s.h = this.height(); this.save(); this.render(); };
      window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up); return;
    }
    const wh = e.target.closest('.tl-wh');
    if (wh) {
      e.preventDefault(); e.stopPropagation(); this.drag = { id: wh.dataset.id, w: wh.dataset.w, svg: wh.ownerSVGElement, el: wh, i: null };
      const mv = (ev) => this.dragMove(ev); const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); this.endDrag(); };
      window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up); return;
    }
    if (e.pointerType && e.pointerType !== 'mouse') { const svg = e.target.closest('.lane-c svg'); if (svg) { const i = this.idxAt(svg, e.clientX); this.hover = i; this.paintHover(i); if (i != null) this.showTip(svg.dataset.id, this._geo.months[i], e.clientX, e.clientY); } else this.unhover(); }
  }
  dragMove(e) {
    const d = this.drag; const g = this._geo; const r = d.svg.getBoundingClientRect();
    const i = Math.max(0, Math.min(g.months.length - 1, Math.round((e.clientX - r.left) / g.band - (d.w === 'to' ? 1 : 0))));
    d.i = i; d.el.setAttribute('x', (d.w === 'to' ? i + 1 : i) * g.band - 4); d.el.classList.add('drag');
    this.showTip(d.id, g.months[i], e.clientX, e.clientY);
    if (this.tipEl) this.tipEl.innerHTML = `<div class="tt-h"><b>${esc(this.store.node(d.id)?.title || '')}</b></div>${d.w === 'from' ? 'Starts' : 'Ends'} ${monthLabel(g.months[i], true)}`;
  }
  endDrag() {
    const d = this.drag; this.drag = null; this.unhover(); if (!d || d.i == null) return;
    const g = this._geo; const m = g.months[d.i]; const l = this.sims.get(d.id); if (!l) return;
    const fields = {}; const range = this.range();
    if (d.w === 'from') { fields['data.tl.from'] = m === range.from ? DEL : m; if (l.tl.to && l.tl.to < m) fields['data.tl.to'] = DEL; }
    else { fields['data.tl.to'] = m === range.to ? DEL : m; if (l.tl.from && l.tl.from > m) fields['data.tl.from'] = DEL; }
    this.setNode(d.id, fields, `timeline ${d.w === 'from' ? 'starts' : 'ends'} ${monthLabel(m)}`);
  }

  // ---------------------------------------------------------------- controls
  onClick(e) {
    const t = e.target.closest('button'); if (!t || !this.el.contains(t)) return;
    if (t.dataset.a === 'toggle') return this.toggle();
    if (t.dataset.a === 'help') return this.help();
    if (t.dataset.mode) { this.s.mode = t.dataset.mode; this.save(); return this.update(); }
    if (t.dataset.style) { this.s.style = t.dataset.style; this.save(); return this.render(); }
    if (t.dataset.span) { this.s.from = null; this.s.to = addMonths(this.app.month, +t.dataset.span); this.save(); return this.update(); }
    if (t.dataset.pin) return this.pin(t.dataset.pin, !this.pinned(this.store.node(t.dataset.pin)));
    if (t.dataset.set) { const r = t.getBoundingClientRect(); return this.openSettings(t.dataset.set, r.left, r.top); }
    if (t.dataset.go) return this.app.focusNode(t.dataset.go);
  }
  onChange(e) {
    const t = e.target;
    if (t.dataset.r) {
      const v = t.value; if (!/^\d{4}-\d{2}$/.test(v)) return;
      const r = this.range(); if (t.dataset.r === 'from') { this.s.from = v; if (r.to <= v) this.s.to = addMonths(v, 12); } else { this.s.to = v > r.from ? v : addMonths(r.from, 1); if (!this.s.from) this.s.from = r.from; }
      this.save(); this.update();
    }
  }
  help() {
    modal('Reading the timeline', `<div class="tl-help">
      <p>Each lane treats one node as a <b>battery</b>: what it holds at the start, what flows in each month (income, rent, allocations) and what drains it (budget, mortgage, upkeep, the trip itself).</p>
      <p><b>Candles</b> — one per month. The body runs from the month's opening balance to its closing balance; the wick reaches up by the money coming in and down by the money going out. <b>Hollow</b> = it charged that month, <b>filled</b> = it drained.</p>
      <p><span style="color:var(--good)">✓ Healthy</span> · <span style="color:var(--warning)">▼ Draining / behind pace</span> · <span style="color:var(--critical)">✕ Short</span> (below zero, below your “keep at least”, or a goal/trip that misses its date) · <span style="color:var(--text3)">○ Nothing coming in</span>. Goals show their target line and a ◆ where they reach it.</p>
      <p>When something runs short, the lane says how much extra per month would keep it whole — add that as an allocation in ⚙ (for example, from a budget sheet's checking account) and give it a start and end month.</p>
      <p><b>Per-lane window</b>: drag the edges of a lane (or set them in ⚙) to track it over its own months; double-click an edge to reset. <b>Pin</b> keeps a node on the timeline for both of you; anything selected on the graph shows up too.</p>
      <p>Past months use actual spending where you have it; future months use the plan.</p></div>`);
  }

  // ---------------------------------------------------------------- per-lane settings
  openSettings(id, x, y) {
    this.popId = id; this.popXY = { x, y };
    const el = h('<div class="tl-set"></div>'); this.fillSettings(el, id);
    el.addEventListener('change', (e) => this.onSetChange(e, id)); el.addEventListener('click', (e) => this.onSetClick(e, id)); el.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter' && e.target.tagName === 'INPUT') e.target.blur(); });
    this.pop = showPop(x - 330, y - 20, el); this.popEl = el;
  }
  refreshPop() {
    const el = this.popEl; if (!el || !el.isConnected) { this.popEl = null; return; }
    if (!this.store.node(this.popId)) { closePop(); return; }
    if (this.popForce || !el.contains(document.activeElement)) { this.popForce = false; const f = this.popFocus; this.fillSettings(el, this.popId); if (f) { el.querySelector(f)?.focus(); el.querySelector(f)?.select?.(); this.popFocus = null; } }
  }
  fillSettings(el, id) {
    const n = this.store.node(id); const tl = n.data?.tl || {}; const l = this.sims.get(id) || simulate(n, this.app.result?.results.get(id), this.range(), this.app.month);
    const flows = [...this.store.edges.values()].filter((e) => e.to.n === id && e.to.s === 'funding');
    const sources = [...this.store.nodes.values()].filter((x) => x.id !== id && NODE_TYPES[x.type]?.outputs?.some((o) => o.k === 'allocate')).sort((a, b) => a.title.localeCompare(b.title));
    const ev = rowsOf(tl.events);
    const val = (k) => (tl[k] === undefined || tl[k] === null ? '' : esc(tl[k]));
    el.innerHTML = `<div class="ep-h">${esc(n.title)} · timeline</div>
      <label class="chk"><input type="checkbox" data-k="on" ${tl.on ? 'checked' : ''}> Keep on the timeline (pinned for both of you)</label>
      ${n.type === 'person' ? `<div class="ts-row"><label>Show<select data-k="account"><option value="">Whole sheet — checking + savings together</option>${rowsOf(n.data?.balances).filter((b) => b.name).map((b) => `<option value="${b.id}" ${b.id === tl.account ? 'selected' : ''}>${esc(b.name)} only${b.side === 'liability' ? ' (debt)' : ''}</option>`).join('')}</select></label>
        ${tl.account ? `<label>Main account<select data-main>${rowsOf(n.data?.balances).filter((b) => b.name && (b.side || 'asset') === 'asset').map((b) => `<option value="${b.id}" ${b.id === mainAccount(n) ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}</select></label>` : ''}</div>
        ${tl.account ? '<div class="muted sm">Income, spending and transfers that don’t name an account land in the main account. Set the <b>Deposits to</b> / <b>Account</b> columns on the budget sheet, or <b>Into</b> on each transfer below, to route them.</div>' : ''}` : ''}
      <div class="ts-row"><label>Track from<input type="month" data-k="from" value="${val('from')}"></label><label>until<input type="month" data-k="to" value="${val('to')}"></label></div>
      <div class="muted sm">Blank follows the timeline (${monthLabel(this.range().from)} – ${monthLabel(this.range().to)}).</div>
      ${l.spec?.idle ? `<div class="muted sm pad0">${esc(l.spec.idle)}</div>` : `<div class="ts-row"><label>${l.spec?.kind === 'debt' ? 'Owed at start' : 'Starting balance'}<input type="number" step="any" data-k="open" value="${val('open')}" placeholder="${Math.round(Math.abs(l.spec?.open || 0))}"></label>${l.spec?.kind === 'debt' ? '' : `<label>Keep at least<input type="number" step="any" data-k="floor" value="${val('floor')}" placeholder="0"></label>`}<label>Extra upkeep /mo<input type="number" step="any" data-k="upkeep" value="${val('upkeep')}" placeholder="0"></label></div>
      <div class="muted sm">${l.spec?.kind === 'debt' ? 'Owed' : 'Starting balance'} in ${monthLabel(l.wf)} — blank uses ${esc(l.spec?.openNote || 'the node')} (${money(Math.abs(l.spec?.open || 0))}).${l.spec?.kind === 'debt' ? ' Payments come from the debt’s Pmt/mo; interest from its Rate; charges from budget lines whose Account is this debt.' : ''}${l.spec?.help ? ` ${esc(l.spec.help)}` : ''}</div>`}
      <div class="ts-sec">Money coming in <small>${flows.length}</small></div>
      ${flows.length ? `<div class="ts-flows${n.type === 'person' ? ' into' : ''}"><div class="th"><span>From</span>${n.type === 'person' ? '<span>Into</span>' : ''}<span>Amount</span><span>Per</span><span>Starts</span><span>Ends</span><span></span></div>${flows.map((e) => { const d = e.data || {}; const src = this.store.node(e.from.n); const acct = d.account ? src?.data?.balances?.[d.account]?.name : ''; return `<div class="tr"><span class="ts-from" title="${esc(src?.title || '')}${acct ? ` · ${esc(acct)}` : ''}">${esc(src?.title || '?')}${acct ? `<small>${esc(acct)}</small>` : ''}</span>
        ${n.type === 'person' ? `<select data-fe="${e.id}" data-fk="toAccount">${acctOptionsFor(n, d.toAccount)}</select>` : ''}
        <input type="number" step="any" data-fe="${e.id}" data-fk="amount" value="${d.amount || ''}" placeholder="0">
        <select data-fe="${e.id}" data-fk="period">${PERIODS.map(([k, lb]) => `<option value="${k}" ${k === (d.period || 'month') ? 'selected' : ''}>${lb}</option>`).join('')}</select>
        <input type="month" data-fe="${e.id}" data-fk="start" value="${esc(d.start || '')}"><input type="month" data-fe="${e.id}" data-fk="end" value="${esc(d.end || '')}">
        <button class="rdel" data-delflow="${e.id}" title="Remove this allocation">×</button></div>`; }).join('')}</div>` : '<div class="muted sm">Nothing allocated to it yet.</div>'}
      ${sources.length ? `<select data-addsup><option value="">＋ Add support from…</option>${sources.map((x) => `<option value="${x.id}">${esc(x.title)}${defaultAccount(x) ? ` · ${esc(x.data.balances[defaultAccount(x)]?.name || '')}` : ''}</option>`).join('')}</select>` : ''}
      ${l.need ? `<div class="ts-hint">To stay whole it needs about <b>+${money(l.need)}/mo</b> more${l.wf ? ` from ${monthLabel(l.wf)}` : ''}.</div>` : ''}
      <div class="ts-sec">One-off events <small>${ev.length}</small></div>
      ${ev.length ? `<div class="ts-ev"><div class="th"><span>Month</span><span>What</span><span>Amount (+ in / − out)</span><span></span></div>${ev.map((r) => `<div class="tr"><input type="month" data-ev="${r.id}" data-evk="month" value="${esc(r.month || '')}"><input data-ev="${r.id}" data-evk="label" value="${esc(r.label || '')}" placeholder="e.g. Roof repair"><input type="number" step="any" data-ev="${r.id}" data-evk="amount" value="${r.amount ?? ''}" placeholder="-4000"><button class="rdel" data-delev="${r.id}" title="Remove">×</button></div>`).join('')}</div>` : ''}
      <button class="btn sm" data-addev>＋ Add one-off (repair, bonus, tax refund…)</button>`;
  }
  onSetChange(e, id) {
    const t = e.target; const n = this.store.node(id); if (!n) return;
    if (t.dataset.k) {
      const k = t.dataset.k; let v = t.type === 'checkbox' ? t.checked : t.value;
      if (k === 'on') { this.pin(id, v); return; }
      if (k === 'account') { this.setNode(id, { 'data.tl.account': v || DEL, 'data.tl.open': DEL }, `timeline shows ${v ? n.data?.balances?.[v]?.name : 'the whole sheet'}`); this.popForce = true; return; }
      if (['open', 'floor', 'upkeep'].includes(k)) v = v === '' ? DEL : num(v); else v = v || DEL;
      const lbl = { from: 'timeline starts', to: 'timeline ends', open: 'starting balance', floor: 'keep at least', upkeep: 'extra upkeep' }[k];
      this.setNode(id, { [`data.tl.${k}`]: v }, `${lbl} ${v === DEL ? 'reset' : k === 'from' || k === 'to' ? monthLabel(v) : money(v)}`); return;
    }
    if (t.dataset.fe) {
      const e2 = this.store.edges.get(t.dataset.fe); if (!e2) return; const k = t.dataset.fk; const v = k === 'amount' ? num(t.value) : k === 'toAccount' ? t.value || null : t.value;
      const src = this.store.node(e2.from.n)?.title;
      this.store.patchEdge(e2.id, { [`data.${k}`]: v }, `${src} → ${n.title}: ${k === 'amount' ? money(v) : k === 'period' ? `per ${v}` : k === 'toAccount' ? `goes into ${n.data?.balances?.[v]?.name || 'main account'}` : k === 'start' ? (v ? `starts ${monthLabel(v)}` : 'starts now') : v ? `ends ${monthLabel(v)}` : 'no end'}`); return;
    }
    if (t.dataset.main !== undefined) { this.setNode(id, { 'data.mainAccount': t.value }, `main account → ${n.data?.balances?.[t.value]?.name}`); return; }
    if (t.dataset.ev) { const k = t.dataset.evk; const v = k === 'amount' ? num(t.value) : t.value; this.setNode(id, { [`data.tl.events.${t.dataset.ev}.${k}`]: v }, `one-off ${k} → ${k === 'amount' ? money(v) : v}`); return; }
    if (t.dataset.addsup !== undefined && t.value) {
      const src = this.store.node(t.value); if (!src) return; const eid = uid();
      const l = this.sims.get(id);
      this.store.addEdge({ id: eid, from: { n: src.id, s: 'allocate' }, to: { n: id, s: 'funding' }, data: { amount: l?.need || 0, period: 'month', label: '', account: defaultAccount(src), start: n.data?.tl?.from || '', end: '' } }, `allocated ${src.title} → ${n.title}`);
      this.popForce = true; this.popFocus = `[data-fe="${eid}"][data-fk="amount"]`;
      toast(l?.need ? `Added ${money(l.need)}/mo from ${src.title} — adjust it here` : `Linked ${src.title} → ${n.title} — set the amount`);
    }
  }
  onSetClick(e, id) {
    const t = e.target.closest('button'); if (!t) return;
    if (t.dataset.delflow) { this.store.removeEdges([t.dataset.delflow], 'removed allocation'); this.popForce = true; }
    if (t.dataset.delev) { this.setNode(id, { [`data.tl.events.${t.dataset.delev}`]: DEL }, 'removed one-off'); this.popForce = true; }
    if (t.dataset.addev !== undefined) { const k = uid(); const l = this.sims.get(id); this.setNode(id, { [`data.tl.events.${k}`]: { month: l?.wf || this.range().from, label: '', amount: 0, o: Date.now() } }, 'added one-off'); this.popForce = true; this.popFocus = `[data-ev="${k}"][data-evk="label"]`; }
  }
}
