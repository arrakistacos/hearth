// Graph evaluation: topological dataflow over nodes/edges, rules, household roll-up.
import { NODE_TYPES, canConnect, propertyCosts } from './model.js';
import { num, toMonthly, sum, norm, money, pct, moneyShort, monthLabel, addMonths, monthRange, rowsOf } from './util.js';

const PASSIVE = new Set(['frame', 'note']);

export function socketsOf(node) {
  const T = NODE_TYPES[node.type]; if (!T) return { inputs: [], outputs: [] };
  return { inputs: T.inputs || [], outputs: T.outputs || [] };
}
export function socketDef(node, side, k) { return socketsOf(node)[side === 'in' ? 'inputs' : 'outputs'].find((s) => s.k === k); }

export function edgeValid(e, nodes) {
  const a = nodes.get(e.from.n), b = nodes.get(e.to.n); if (!a || !b) return false;
  const fs = socketDef(a, 'out', e.from.s), ts = socketDef(b, 'in', e.to.s); if (!fs || !ts) return false;
  return canConnect(effType(a, fs, nodes), ts.t);
}
// reroute adopts the type of whatever feeds it
function effType(node, sock, nodes, depth = 0) {
  if (node.type !== 'reroute' || depth > 20) return sock.t;
  return node._inType || 'any';
}

// -------- expression helpers (formula nodes + dashboard widgets) --------
export const HELPERS = {
  sum: (arr, k) => sum(arr, k || ((x) => (typeof x === 'number' ? x : x?.amount ?? x?.value ?? 0))),
  avg: (arr, k) => (arr?.length ? HELPERS.sum(arr, k) / arr.length : 0),
  count: (arr) => (arr || []).length,
  min: Math.min, max: Math.max, round: (v, d = 0) => Math.round(v * 10 ** d) / 10 ** d, abs: Math.abs,
  by: (arr, key, val = 'amount') => { const m = new Map(); for (const x of arr || []) { const k = (typeof key === 'function' ? key(x) : x[key]) || '(none)'; m.set(k, (m.get(k) || 0) + num(typeof val === 'function' ? val(x) : x[val])); } return [...m].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value); },
  top: (arr, n = 5, k = 'value') => [...(arr || [])].sort((a, b) => num(b[k]) - num(a[k])).slice(0, n),
  sortBy: (arr, k, desc = false) => [...(arr || [])].sort((a, b) => (desc ? -1 : 1) * (num(a[k]) - num(b[k]) || String(a[k]).localeCompare(String(b[k])))),
  where: (arr, f) => (arr || []).filter(f),
  money, moneyShort, pct, monthLabel, num,
  toMonthly, addMonths,
};

const exprCache = new Map();
export function compileExpr(src) {
  if (exprCache.has(src)) return exprCache.get(src);
  const body = /\breturn\b/.test(src) ? src : `return (${src}\n)`;
  // eslint-disable-next-line no-new-func
  const fn = new Function('S', `with (S) { ${body} }`);
  exprCache.set(src, fn); return fn;
}
export function evalExpr(src, scope) { return compileExpr(src)(new Proxy(scope, { has: (t, k) => k in t || k in HELPERS, get: (t, k) => (k === Symbol.unscopables ? undefined : k in t ? t[k] : HELPERS[k]) })); }

// -------- rules --------
export const RULE_KINDS = {
  cut: { label: 'Cut spending by %', needs: ['match', 'pct'], help: 'Spending on matching lines must stay under budget × (1 − %). Turn on “apply” to also lower those budgets everywhere.' },
  cap: { label: 'Cap spending at $/mo', needs: ['match', 'amount'], help: 'Monthly spending on matching lines must stay under the amount.' },
  savingsRate: { label: 'Planned savings rate ≥ %', needs: ['pct'], help: '(income − expense budget) ÷ income.' },
  freeCash: { label: 'Free cash ≥ $/mo', needs: ['amount'], help: 'Income − budget − savings lines − allocations.' },
  netWorth: { label: 'Net worth ≥ $', needs: ['amount'], help: 'Household net worth for the viewing month.' },
  plansOnTrack: { label: 'Goals & trips on track', needs: [], help: 'Every goal/trip in scope is funded or on track.' },
};
const matchesRule = (rule, l) => { const keys = String(rule.match || '').split(',').map(norm).filter(Boolean); return keys.length && (keys.includes(norm(l.category)) || keys.includes(norm(l.name))); };
const inScope = (rule, node) => !rule.scope || rule.scope === 'each' || rule.scope === 'household' || norm(rule.scope) === norm(node.data?.owner) || norm(rule.scope) === norm(node.title);

// ---------------------------------------------------------------------------
export function evaluate(nodesMap, edgesMap, opts) {
  const ctx0 = { month: opts.month, start: opts.start, settings: opts.settings || {} };
  const nodes = nodesMap; const all = [...nodes.values()];
  const dashes = all.filter((n) => n.type === 'dashboard' && !n.muted);
  const rules = dashes.flatMap((d) => rowsOf(d.data?.rules).filter((r) => r.enabled !== false).map((r) => ({ ...r, dash: d.id })));

  // resolve reroute types (walk back to a real source)
  for (const n of all) if (n.type === 'reroute') n._inType = undefined;
  const incoming = new Map(); for (const e of edgesMap.values()) { if (!incoming.has(e.to.n)) incoming.set(e.to.n, []); incoming.get(e.to.n).push(e); }
  const resolveRR = (n, d = 0) => { if (d > 30) return 'any'; const e = (incoming.get(n.id) || [])[0]; if (!e) return 'any'; const src = nodes.get(e.from.n); if (!src) return 'any'; if (src.type === 'reroute') return resolveRR(src, d + 1); return socketDef(src, 'out', e.from.s)?.t || 'any'; };
  for (const n of all) if (n.type === 'reroute') n._inType = resolveRR(n);

  const valid = [...edgesMap.values()].filter((e) => !e.muted && edgeValid(e, nodes) && !nodes.get(e.from.n).muted);
  const invalid = new Set([...edgesMap.values()].filter((e) => !edgeValid(e, nodes)).map((e) => e.id));

  // flows (allocation edges) out of each node
  const flowsOut = new Map();
  const flowOf = (e) => {
    const d = e.data || {}; const to = nodes.get(e.to.n); const src = nodes.get(e.from.n);
    const acct = d.account ? src?.data?.balances?.[d.account] : null;
    const tacct = d.toAccount ? to?.data?.balances?.[d.toAccount] : null;
    // optional window: an allocation can start and/or stop on a month ('YYYY-MM'); outside it, it moves nothing
    // 'pays for' = this allocation covers one of a property's costs; with mode 'match' its amount follows that cost
    const cost = d.for && to?.type === 'property' ? propertyCosts(to).find((c) => c.key === d.for) : null;
    // 'match' = the full cost; 'remain' = what the other payers of that cost leave (split evenly between 'remain' payers)
    const remain = !!cost && d.mode === 'remain'; const match = !!cost && (d.mode === 'match' || remain);
    const once = cost?.period === 'once'; const costAmt = cost ? (once ? cost.amount : cost.monthly) : 0;
    let share = costAmt;
    if (remain) {
      const peers = valid.filter((x) => x.to.n === e.to.n && x.data?.for === d.for);
      const others = sum(peers.filter((x) => x.data?.mode !== 'remain'), (x) => (x.data?.mode === 'match' ? costAmt : once ? num(x.data?.amount) : toMonthly(x.data?.amount, x.data?.period || 'month')));
      share = Math.max(0, costAmt - others) / Math.max(1, peers.filter((x) => x.data?.mode === 'remain').length);
    }
    const start = d.start || (match ? cost.start || '' : ''), end = d.end || (match ? cost.end || '' : ''); const active = (!start || ctx0.month >= start) && (!end || ctx0.month <= end);
    // 'rest' = send whatever the source has left each month; the source works that out when it computes
    const rest = d.mode === 'rest'; const pre = rest ? flowsOut.get(e.from.n)?.find((f) => f.edgeId === e.id) : null;
    const base = rest ? pre?.restMonthly ?? 0 : match ? (once ? 0 : share) : toMonthly(d.amount, d.period || 'month');
    return { edgeId: e.id, amount: rest || match ? (match && once ? share : base) : num(d.amount), period: rest ? 'month' : match ? (cost.period === 'once' ? 'once' : 'month') : d.period || 'month',
      for: d.for || null, forName: cost?.name || null, forMissing: !!(d.for && !cost), match, remain, monthly: active ? base : 0, baseMonthly: base, start, end, active, rest, share: d.share, restAt: pre?.restAt, label: d.label || '', from: src?.title, fromId: e.from.n, fromType: src?.type, to: to?.title, toId: e.to.n,
      account: d.account || null, accountName: acct?.name || null, accountSide: acct?.side || null, accountMissing: !!(d.account && !acct),
      toAccount: d.toAccount || null, toAccountName: tacct?.name || null, toAccountMissing: !!(d.toAccount && !tacct) };
  };
  for (const e of valid) { const src = nodes.get(e.from.n); const fs = socketDef(src, 'out', e.from.s); if (fs?.t === 'flow') { if (!flowsOut.has(src.id)) flowsOut.set(src.id, []); flowsOut.get(src.id).push(flowOf(e)); } }

  const adjust = (line, node) => {
    let f = 1;
    for (const r of rules) if (r.kind === 'cut' && r.apply && matchesRule(r, line) && inScope(r, node)) f *= 1 - num(r.pct);
    return f;
  };
  const results = new Map();
  const ctx = { ...ctx0, adjust, flowsOut: (id) => flowsOut.get(id) || [], evalExpr: (src, extra) => evalExpr(src, { ...extra, node: (t) => [...results.values()].find((r) => r.node.title === t)?.summary, month: ctx0.month }) };

  // topo order
  const indeg = new Map(all.map((n) => [n.id, 0])); const outE = new Map();
  for (const e of valid) { indeg.set(e.to.n, (indeg.get(e.to.n) || 0) + 1); if (!outE.has(e.from.n)) outE.set(e.from.n, []); outE.get(e.from.n).push(e); }
  const q = all.filter((n) => !indeg.get(n.id)); const order = [];
  while (q.length) { const n = q.shift(); order.push(n); for (const e of outE.get(n.id) || []) { indeg.set(e.to.n, indeg.get(e.to.n) - 1); if (!indeg.get(e.to.n)) q.push(nodes.get(e.to.n)); } }
  const cyc = all.filter((n) => !order.includes(n)); order.push(...cyc);
  const cycSet = new Set(cyc.map((n) => n.id));

  const inEdges = new Map(); for (const e of valid) { if (!inEdges.has(e.to.n)) inEdges.set(e.to.n, []); inEdges.get(e.to.n).push(e); }

  const coerce = (v, from, to, srcRes) => {
    if (to === 'summary') return srcRes?.summary;
    if (to === 'number' && from !== 'number' && from !== 'any') {
      if (from === 'ledger') return sum(v, 'amount'); if (from === 'balances') return sum(v, (b) => (b.side === 'liability' ? -b.value : b.value));
      if (from === 'table') return sum(v, 'value'); if (from === 'list') return (v || []).length; if (from === 'budget') return sum(v, 'monthly');
    }
    return v;
  };

  for (const node of order) {
    const T = NODE_TYPES[node.type];
    if (!T || PASSIVE.has(node.type)) { results.set(node.id, { node, out: {}, flags: [], preview: [], status: 'idle', inputs: {} }); continue; }
    const inputs = {};
    for (const s of T.inputs || []) {
      const es = (inEdges.get(node.id) || []).filter((e) => e.to.s === s.k);
      const vals = es.map((e) => {
        const src = nodes.get(e.from.n); const sr = results.get(src.id); const fs = socketDef(src, 'out', e.from.s);
        const ft = src.type === 'reroute' ? src._inType : fs.t;
        if (fs.t === 'flow') return flowOf(e);
        if (src.type === 'reroute' && s.t === 'summary') return sr?.out?.out?.id ? sr.out.out : sr?.summary;
        return coerce(sr?.out?.[e.from.s], ft, s.t, sr);
      }).filter((v) => v !== undefined);
      inputs[s.k] = s.multi ? vals : vals[0];
    }
    let r;
    if (node.muted) r = { out: {}, flags: [], preview: [{ l: 'Muted', v: '' }] };
    else { try { r = T.compute(node, inputs, ctx) || {}; } catch (err) { console.error(node.title, err); r = { out: {}, flags: [{ sev: 'red', msg: `Error: ${err.message}` }], preview: [{ l: 'Error', v: err.message, c: 'neg' }] }; } }
    const flags = (r.flags || []).map((f) => ({ ...f, nodeId: node.id, nodeTitle: node.title, key: `${node.id}:${f.key || f.msg}` }));
    if (cycSet.has(node.id)) flags.push({ sev: 'red', msg: `${node.title} is part of a loop`, nodeId: node.id, nodeTitle: node.title, key: `${node.id}:cycle` });
    const status = node.muted ? 'muted' : r.summary?.status || (flags.some((f) => f.sev === 'red') ? 'bad' : flags.some((f) => f.sev === 'amber') ? 'warn' : 'ok');
    const summary = { id: node.id, title: node.title, type: node.type, ...(r.summary || {}), status, flags };
    if (r.out && 'summary' in r.out) r.out.summary = summary;
    results.set(node.id, { ...r, node, flags, status, summary, inputs });
  }

  // ---- dashboards: scope, rules, household roll-up ----
  const dashboards = new Map();
  const targets = dashes.length ? dashes : [];
  // flags that don't come from a node (e.g. receipt return reminders) show on every dashboard
  const extra = opts.extraFlags || [];
  for (const d of targets) dashboards.set(d.id, rollup(d, results, valid, nodes, rules.filter((r) => r.dash === d.id), ctx0, extra));
  const fallback = rollup(null, results, valid, nodes, [], ctx0, extra);
  return { results, dashboards, fallback, invalid, valid, flowsOut, ctx: ctx0 };
}

function upstream(id, valid) {
  const back = new Map(); for (const e of valid) { if (!back.has(e.to.n)) back.set(e.to.n, []); back.get(e.to.n).push(e.from.n); }
  const seen = new Set(); const st = [id];
  while (st.length) { const x = st.pop(); for (const y of back.get(x) || []) if (!seen.has(y)) { seen.add(y); st.push(y); } }
  return seen;
}

function rollup(dash, results, valid, nodes, rules, ctx, extra = []) {
  let scopeIds;
  if (dash) { scopeIds = upstream(dash.id, valid); if (!scopeIds.size) scopeIds = new Set([...results.keys()]); } else scopeIds = new Set([...results.keys()]);
  const R = [...scopeIds].map((id) => results.get(id)).filter((r) => r && !r.node.muted && r.node.type !== 'dashboard');
  const S = (t) => R.filter((r) => r.node.type === t).map((r) => r.summary);
  const people = S('person');
  const props = S('property');
  const balances = [...people.flatMap((p) => p.balances || []), ...props.flatMap((p) => p.balances || [])];
  const assets = sum(balances.filter((b) => b.side !== 'liability'), 'value'), liabilities = sum(balances.filter((b) => b.side === 'liability'), 'value');
  const liquid = sum(balances.filter((b) => b.side !== 'liability' && /cash|checking|saving/i.test(`${b.type}`)), 'value');
  const income = sum(people, 'incomeMonthly'), budget = sum(people, 'householdBudget'), savings = sum(people, 'householdSavings');
  const allocations = sum(people, 'allocations') - sum(people, 'transfersIn'), spent = sum(people, 'spentHousehold'), surplus = income - budget - savings - allocations;
  const cats = new Map();
  for (const p of people) for (const c of p.categories || []) { const o = cats.get(c.name) || { name: c.name, budget: 0, spent: 0 }; o.budget += c.hBudget; o.spent += c.hSpent; cats.set(c.name, o); }
  const categories = [...cats.values()].filter((c) => c.budget || c.spent).map((c) => ({ ...c, left: c.budget - c.spent, over: c.spent > c.budget + 0.5 })).sort((a, b) => b.budget - a.budget || b.spent - a.spent);
  // ledger: from source nodes only (avoid double counting pass-throughs)
  const ledger = R.filter((r) => r.node.type === 'ledger' || r.node.type === 'sheetfeed').flatMap((r) => (r.node.type === 'ledger' ? (r.out.ledger || []).filter((x) => x.src === r.node.title) : r.out.ledger || []));
  const personRows = R.filter((r) => r.node.type === 'person').flatMap((r) => r.out.ledger || []).filter((x) => x.household !== false);
  const from = ctx.start && ctx.start > addMonths(ctx.month, -11) && ctx.start <= ctx.month ? addMonths(ctx.start, -1) : addMonths(ctx.month, -11);
  const last12 = monthRange(from, ctx.month);
  const byMonth = last12.map((m) => ({ x: m, label: monthLabel(m), y: sum(personRows.filter((r) => r.month === m), 'amount'), budget }));
  const valueAt = (b, m) => { const h = b.history || {}; const ks = Object.keys(h).filter((k) => k <= m).sort(); if (ks.length) return num(h[ks[ks.length - 1]]); return m === ctx.month ? b.value : undefined; };
  const nwHistory = last12.map((m) => { let any = false, v = 0; for (const b of balances) { const x = m === ctx.month ? b.value : valueAt(b, m); if (x !== undefined) { any = true; v += b.side === 'liability' ? -x : x; } } return { x: m, label: monthLabel(m), y: any ? v : null }; });
  const compMap = new Map(); for (const b of balances.filter((b) => b.side !== 'liability')) compMap.set(b.type || 'Other', (compMap.get(b.type || 'Other') || 0) + b.value);
  const composition = [...compMap].map(([label, value]) => ({ label, value })).filter((x) => x.value > 0).sort((a, b) => b.value - a.value);
  const debtMap = new Map(); for (const b of balances.filter((b) => b.side === 'liability')) debtMap.set(b.type || 'Other', (debtMap.get(b.type || 'Other') || 0) + b.value);
  const debts = [...debtMap].map(([label, value]) => ({ label, value })).filter((x) => x.value > 0).sort((a, b) => b.value - a.value);
  const plans = R.filter((r) => ['goal', 'trip', 'property', 'business'].includes(r.node.type)).map((r) => r.summary);
  const h = {
    netWorth: assets - liabilities, assets, liabilities, liquid, income, budget, savings, allocations, spent, left: budget - spent, surplus,
    savingsRate: income ? (income - budget) / income : null, emergencyMonths: budget ? liquid / budget : null,
    categories, byMonth, nwHistory, composition, debts, balances, people, plans, month: ctx.month,
  };
  // rules
  const ruleResults = []; const ruleFlags = [];
  const peopleR = R.filter((r) => r.node.type === 'person');
  for (const rule of rules) {
    const K = RULE_KINDS[rule.kind]; if (!K) continue;
    const name = rule.name || K.label;
    const scopes = rule.scope === 'household' || ['savingsRate', 'freeCash', 'netWorth', 'plansOnTrack'].includes(rule.kind) && (!rule.scope || rule.scope === 'household')
      ? [{ label: 'Household', people: peopleR }]
      : peopleR.filter((r) => inScope(rule, r.node)).map((r) => ({ label: r.node.data.owner || r.node.title, people: [r], nodeId: r.node.id }));
    for (const sc of scopes) {
      const ps = sc.people.map((r) => r.summary); let pass = true, actual = 0, target = 0, msg = '';
      if (rule.kind === 'cut' || rule.kind === 'cap') {
        const lines = ps.flatMap((p) => (p.lines || []).filter((l) => l.kind === 'Expense' && matchesRule(rule, l)));
        if (!lines.length) continue;
        actual = sum(lines, 'spent');
        target = rule.kind === 'cut' ? sum(lines, 'baseMonthly') * (1 - num(rule.pct)) : num(rule.amount);
        pass = actual <= target + 0.5;
        msg = `${sc.label}: ${rule.match} ${money(actual)} of ${money(target)} ${rule.kind === 'cut' ? `target (−${pct(num(rule.pct))})` : 'cap'}`;
      } else if (rule.kind === 'savingsRate') {
        const inc = sum(ps, 'incomeMonthly'), bud = sum(ps, sc.label === 'Household' ? 'householdBudget' : 'expenseBudget');
        actual = inc ? (inc - bud) / inc : 0; target = num(rule.pct); pass = actual >= target; msg = `${sc.label}: planned savings ${pct(actual)} vs ${pct(target)} goal`;
      } else if (rule.kind === 'freeCash') {
        actual = sum(ps, 'surplus'); target = num(rule.amount); pass = actual >= target; msg = `${sc.label}: free cash ${money(actual)}/mo vs ${money(target)}`;
      } else if (rule.kind === 'netWorth') {
        actual = h.netWorth; target = num(rule.amount); pass = actual >= target; msg = `Net worth ${moneyShort(actual)} vs ${moneyShort(target)} goal`;
      } else if (rule.kind === 'plansOnTrack') {
        const bad = plans.filter((p) => (p.type === 'goal' || p.type === 'trip') && p.status === 'bad'); actual = bad.length; target = 0; pass = !bad.length;
        msg = pass ? 'All goals & trips on track' : `${bad.length} off track: ${bad.map((b) => b.title).join(', ')}`;
      }
      ruleResults.push({ rule, name, scope: sc.label, pass, actual, target, msg, nodeId: sc.nodeId });
      if (!pass) ruleFlags.push({ sev: rule.sev || 'red', msg: `${name} — ${msg}`, kind: 'rule', ruleId: rule.id, nodeId: sc.nodeId || null, nodeTitle: sc.label, key: `rule:${rule.id}:${sc.label}` });
    }
  }
  const flags = [...ruleFlags, ...R.flatMap((r) => r.flags), ...extra];
  const order = { red: 0, amber: 1, info: 2 }; flags.sort((a, b) => order[a.sev] - order[b.sev]);
  return { h, household: h, flags, rules: ruleResults, nodes: R.map((r) => r.summary), ledger, scopeIds };
}
