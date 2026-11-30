// Fictional demo household (Alex & Sam) — used for first run and the public preview. No real data.
import { uid, toMap, addMonths, thisMonth, pad, assignFrames } from './util.js';

export function buildDemo(month = thisMonth()) {
  const nodes = [], edges = [];
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const node = (type, title, x, y, data, extra = {}) => { const n = { id: uid(), type, title, x, y, w: { person: 270, frame: 300 }[type] || 235, collapsed: false, data, ...extra }; nodes.push(n); return n; };
  const acct = (p, name) => Object.entries(p.data.balances).find(([, b]) => b.name === name)?.[0] || null;
  const link = (a, as, b, bs, data, extra = {}) => { const e = { id: uid(), from: { n: a.id, s: as }, to: { n: b.id, s: bs }, ...extra }; if (data) e.data = data; edges.push(e); };
  const list = (kind, names) => ({ kind, items: toMap(names.map((name) => ({ name }))) });
  const prev = addMonths(month, -1), prev2 = addMonths(month, -2);
  const day = (m, d) => `${m}-${pad(Math.min(d, 28))}`;

  node('frame', 'Shared lists', -30, -60, { tint: 'gray' }, { w: 270, h: 860 });
  const EC = node('categories', 'Expense categories', 0, 0, list('expense', ['Housing', 'Utilities', 'Food', 'Dining out', 'Transportation', 'Insurance', 'Debt payments', 'Subscriptions', 'Pets', 'Personal', 'Hobbies', 'Gifts', 'Travel', 'Savings']));
  const AC = node('categories', 'Asset categories', 0, 330, list('asset', ['Cash', 'Retirement', 'HSA', 'Taxable investing', 'Real estate', 'Vehicle']));
  const DC = node('categories', 'Debt categories', 0, 520, list('debt', ['Credit card', 'Car loan', 'Student loan', 'Mortgage']));
  const IC = node('categories', 'Income categories', 0, 680, list('income', ['Paycheck', 'Side', 'Rental']));

  const tx = (owner, m, specs) => specs.map(([d, line, desc, amt, cat]) => ({ date: day(m, d), line, desc, amount: +(amt * (0.85 + rnd() * 0.3)).toFixed(2), category: cat, notes: '', owner }));
  const alexRows = [prev2, prev, month].flatMap((m, i) => tx('Alex', m, [[2, 'Groceries', 'H-E-B', 92, 'Food'], [6, 'Gas', 'Shell', 48, 'Transportation'], [9, 'Dining out', 'Tacodeli', 38, 'Dining out'], [12, 'Groceries', 'Costco', 160, 'Food'], [14, 'Phone', 'Mint Mobile', 30, 'Utilities'], [16, 'Dining out', 'Ramen Tatsu-ya', i === 2 ? 95 : 44, 'Dining out'], [19, 'Gym', 'Gym', 45, 'Personal'], [21, 'Car insurance', 'Progressive', 118, 'Insurance'], [24, 'Hobbies', 'Micro Center', i === 2 ? 240 : 60, 'Hobbies'], [26, 'Gas', 'Buc-ee’s', 52, 'Transportation']]));
  const samRows = [prev2, prev, month].flatMap((m, i) => tx('Sam', m, [[1, 'Groceries', 'Trader Joe’s', 85, 'Food'], [4, 'Streaming', 'Netflix', 15.49, 'Subscriptions'], [7, 'Dining out', 'DoorDash', 31, 'Dining out'], [10, 'Clothing', 'Uniqlo', i === 2 ? 210 : 60, 'Personal'], [13, 'Groceries', 'Sprouts', 74, 'Food'], [15, 'Cat food', 'Chewy', 48, 'Pets'], [18, 'Dining out', 'Coffee shop', 22, 'Dining out'], [22, 'Garden', 'Home Depot', 35, 'Hobbies'], [25, 'Dining out', 'Uchi', i === 1 ? 140 : 60, 'Dining out']]));

  node('frame', 'Expense logs', 290, -60, { tint: 'green' }, { w: 310, h: 620 });
  const LA = node('ledger', 'Alex expenses', 320, 0, { owner: 'Alex', rows: toMap(alexRows) });
  const LS = node('ledger', 'Sam expenses', 320, 260, { owner: 'Sam', rows: toMap(samRows) });
  const FEED = node('sheetfeed', 'Receipts feed (Google Sheet)', 320, 520, { mode: 'api', url: '', tab: '', range: '', owner: '', auto: true, map: { date: 'Date', line: 'Line item', desc: 'Description / store', amount: 'Amount', category: 'Category', notes: 'Notes' }, cache: null }, { collapsed: true });
  link(EC, 'list', LA, 'cats'); link(EC, 'list', LS, 'cats'); link(EC, 'list', FEED, 'cats');

  const B = (name, category, amount, kind = 'Expense', household = true, period = 'month') => ({ name, category, amount, kind, household, period });
  const bal = (name, side, type, value, extra = {}) => ({ name, side, type, value, history: { [addMonths(month, -2)]: Math.round(value * 0.96), [addMonths(month, -1)]: Math.round(value * 0.98) }, ...extra });
  node('frame', 'Budget sheets', 670, -60, { tint: 'blue' }, { w: 330, h: 1520 });
  const A = node('person', 'Alex', 700, 0, { tl: { on: true }, owner: 'Alex', kind: 'individual', income: toMap([{ name: 'Take-home pay', category: 'Paycheck', amount: 2450, period: 'biweekly' }]),
    budget: toMap([B('Groceries', 'Food', 260), B('Dining out', 'Dining out', 120), B('Gas', 'Transportation', 110), B('Car insurance', 'Insurance', 1400, 'Expense', true, 'year'), B('Phone', 'Utilities', 30), B('Gym', 'Personal', 45), B('Hobbies', 'Hobbies', 120), B('Car payment', 'Debt payments', 389), B('401(k)', 'Savings', 500, 'Saving')]),
    balances: toMap([bal('Checking', 'asset', 'Cash', 6200, { institution: 'Credit union' }), bal('401(k)', 'asset', 'Retirement', 84000, { institution: 'Fidelity' }), bal('Car', 'asset', 'Vehicle', 14000), bal('Car loan', 'liability', 'Car loan', 9800, { rate: 0.059, payment: 389 }), bal('Visa', 'liability', 'Credit card', 640)]),
    cards: toMap([{ name: 'Travel Visa', limit: 15000, dueDay: 7, annualFee: 95, feeMonth: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][+addMonths(month, 1).slice(5) - 1] }]), profile: {}, notes: '' });
  const S = node('person', 'Sam', 700, 500, { owner: 'Sam', kind: 'individual', income: toMap([{ name: 'Salary', category: 'Paycheck', amount: 2650, period: 'semimonthly' }, { name: 'Etsy shop', category: 'Side', amount: 300, period: 'month' }]),
    budget: toMap([B('Groceries', 'Food', 220), B('Dining out', 'Dining out', 100), B('Streaming', 'Subscriptions', 16), B('Clothing', 'Personal', 80), B('Cat food', 'Pets', 50), B('Garden', 'Hobbies', 40), B('Student loan', 'Debt payments', 310), B('Roth IRA', 'Savings', 583, 'Saving')]),
    balances: toMap([bal('Savings', 'asset', 'Cash', 11500, { institution: 'Ally' }), bal('Roth IRA', 'asset', 'Retirement', 41000), bal('HSA', 'asset', 'HSA', 5200), bal('Student loan', 'liability', 'Student loan', 18400, { rate: 0.045, payment: 310 })]), cards: {}, profile: {}, notes: '' });
  const J = node('person', 'Joint', 700, 1000, { owner: 'Joint', kind: 'joint', income: {}, budget: toMap([B('Mortgage', 'Housing', 2150), B('Electric', 'Utilities', 160), B('Internet', 'Utilities', 65), B('Home insurance', 'Insurance', 2100, 'Expense', true, 'year')]), balances: toMap([bal('Joint checking', 'asset', 'Cash', 4300)]), cards: {}, profile: {}, notes: 'Bills we split. Alex and Sam each allocate into this sheet’s goals.' });
  for (const p of [A, S, J]) { link(EC, 'list', p, 'expenseCats'); link(AC, 'list', p, 'assetCats'); link(DC, 'list', p, 'debtCats'); link(IC, 'list', p, 'incomeCats'); }
  link(LA, 'ledger', A, 'expenses'); link(LS, 'ledger', S, 'expenses');
  link(A, 'allocate', J, 'funding', { amount: 1350, period: 'month', label: 'bills', account: acct(A, 'Checking') }, { folded: true }); link(S, 'allocate', J, 'funding', { amount: 1350, period: 'month', label: 'bills', account: acct(S, 'Savings') }, { folded: true });

  node('frame', 'Goals & travel', 1120, -60, { tint: 'purple' }, { w: 560, h: 900 });
  const EF = node('goal', 'Emergency fund', 1150, 0, { tl: { on: true }, stage: 'Open', target: 24000, saved: 15800, due: `${addMonths(month, 10)}-01`, priority: 'High', notes: '3 months of household budget' });
  const CAR = node('goal', 'Next car', 1410, 0, { stage: 'Open', target: 12000, saved: 2500, due: `${addMonths(month, 14)}-01`, priority: 'Medium', notes: '' });
  link(A, 'allocate', EF, 'funding', { amount: 400, period: 'month', label: '', account: acct(A, 'Checking') }); link(S, 'allocate', EF, 'funding', { amount: 250, period: 'month', label: '', account: acct(S, 'Savings') });
  link(S, 'allocate', CAR, 'funding', { amount: 150, period: 'paycheck', label: 'B12', account: acct(S, 'Savings') });
  const PTS = node('points', 'Points & miles', 1410, 260, { programs: toMap([{ program: 'Airline miles', owner: 'Sam', card: 'Airline card', balance: 64000, cpp: 1.2 }, { program: 'Bank points', owner: 'Alex', card: 'Travel Visa', balance: 38000, cpp: 1.25 }]) });
  const JP = node('trip', 'Japan', 1150, 260, { tl: { on: true }, destination: 'Tokyo & Kyoto', start: `${addMonths(month, 7)}-10`, end: `${addMonths(month, 7)}-24`, status: 'Planning', saved: 1900, usePoints: 900, items: toMap([{ name: 'Flights', budget: 2200 }, { name: 'Hotels', budget: 2400 }, { name: 'Food', budget: 1100 }, { name: 'Rail pass & transport', budget: 650 }, { name: 'Activities', budget: 500 }]), notes: '' });
  link(A, 'allocate', JP, 'funding', { amount: 300, period: 'month', label: 'Japan', account: acct(A, 'Checking') }); link(PTS, 'value', JP, 'points');
  node('trip', 'Iceland', 1150, 620, { destination: 'Iceland', status: 'Idea', items: {}, saved: 0 }, { collapsed: true });
  node('trip', 'Costa Rica', 1410, 620, { destination: 'Costa Rica', status: 'Idea', items: {}, saved: 0 }, { collapsed: true });

  node('frame', 'Properties & business', 1720, -60, { tint: 'green' }, { w: 310, h: 1020 });
  const HOME = node('property', 'Home', 1750, 0, { use: 'Primary', value: 465000, mortgage: 318000, rate: 0.0325, payment: 2150, escrow: true, taxYear: 9400, insYear: 2100, hoaYear: 0, rent: 0, vacancy: 0, details: {}, maintenance: toMap([{ task: 'HVAC service', every: 'Yearly', last: `${addMonths(month, -14)}-03` }, { task: 'Gutters', every: 'Twice a year', last: `${addMonths(month, -2)}-12` }]), improvements: {}, notes: '' });
  const CABIN = node('property', 'Lake cabin (Airbnb)', 1750, 340, { tl: { on: true, open: 1500 }, use: 'Airbnb', value: 285000, mortgage: 231000, rate: 0.071, payment: 1980, escrow: true, hoaYear: 480, rent: 2300, vacancy: 0.25, details: {}, maintenance: {}, improvements: {}, notes: 'Occupancy has been soft this season.' });
  const ETSY = node('business', 'Etsy shop', 1750, 690, { kind: 'Handmade goods', target: 400, entries: toMap([[prev2, 'Income', 'Sales', 520], [prev2, 'Expense', 'Supplies & fees', 210], [prev, 'Income', 'Sales', 610], [prev, 'Expense', 'Supplies & fees', 240], [month, 'Income', 'Sales', 340], [month, 'Expense', 'Supplies & fees', 180]].map(([m, type, category, amount]) => ({ month: m, type, category, amount }))) });
  const TAX = node('checklist', 'Tax prep', 1150, 700, { items: toMap([{ text: 'Collect 1099s', owner: 'Sam', due: `${addMonths(month, 2)}-15` }, { text: 'Max HSA before April', owner: 'Sam', due: '' }, { text: 'Cabin depreciation schedule', owner: 'Alex', due: `${addMonths(month, -1)}-20` }, { text: 'Pick filing status with CPA', owner: 'Both', done: true }]) }, { collapsed: false });

  const D = node('dashboard', 'Household dashboard', 2150, 160, { widgets: null, rules: toMap([
    { name: 'Cut dining out 10%', kind: 'cut', match: 'Dining out', pct: 0.1, scope: 'each', apply: false, enabled: true, sev: 'red' },
    { name: 'Planned savings rate ≥ 20%', kind: 'savingsRate', pct: 0.2, scope: 'household', enabled: true, sev: 'amber' },
    { name: 'Goals & trips on track', kind: 'plansOnTrack', scope: 'household', enabled: true, sev: 'amber' },
  ]) });
  for (const n of [A, S, J, EF, CAR, JP, PTS, HOME, CABIN, ETSY, TAX]) link(n, 'summary', D, 'items', null, { folded: true });
  node('note', 'Start here', 2150, -60, { text: 'Demo household (fictional).\n• Orange links carry money: double-click a $ label to change it.\n• Drag from a socket to link; Ctrl+right-drag to cut.\n• Frames fold their nodes; the ⇥ tool folds the links into the dashboard.\n• Press 2 for the dashboard, 1 for the graph.', tint: 'yellow' }, { w: 280 });

  assignFrames(nodes);
  return { nodes, edges, settings: { trackStart: addMonths(month, -2) } };
}
