// Small shared helpers: ids, money, dates, periods, rows-as-maps.

export const uid = (n = 10) => {
  const a = 'abcdefghijkmnpqrstuvwxyz23456789';
  let s = '';
  const r = crypto.getRandomValues(new Uint8Array(n));
  for (const b of r) s += a[b % a.length];
  return s;
};

export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export const num = (v) => {
  if (v == null || v === '') return 0;
  if (typeof v === 'number') return isFinite(v) ? v : 0;
  const n = parseFloat(String(v).replace(/[$,%\s]/g, ''));
  return isFinite(n) ? n : 0;
};
export const fmtBytes = (n) => (n == null ? '' : n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(n < 10485760 ? 1 : 0)} MB` : `${(n / 1073741824).toFixed(1)} GB`);
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const fmt0 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const fmt2 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const money = (v, cents = false) => (v == null || v === '' || !isFinite(v) ? '—' : (cents ? fmt2 : fmt0).format(v));
export const moneyShort = (v) => {
  if (v == null || !isFinite(v)) return '—';
  const a = Math.abs(v), s = v < 0 ? '-' : '';
  if (a >= 1e6) return `${s}$${(a / 1e6).toFixed(a >= 1e7 ? 1 : 2)}M`;
  if (a >= 1e4) return `${s}$${(a / 1e3).toFixed(a >= 1e5 ? 0 : 1)}k`;
  return money(v);
};
export const pct = (v, d = 0) => (v == null || !isFinite(v) ? '—' : `${(v * 100).toFixed(d)}%`);

// ---- dates (month keys are 'YYYY-MM') ----
export const pad = (n) => String(n).padStart(2, '0');
export const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
export const monthOf = (iso) => (iso ? String(iso).slice(0, 7) : '');
export const thisMonth = () => todayISO().slice(0, 7);
export const addMonths = (mk, n) => {
  let [y, m] = mk.split('-').map(Number);
  m += n; y += Math.floor((m - 1) / 12); m = ((m - 1) % 12 + 12) % 12 + 1;
  return `${y}-${pad(m)}`;
};
export const monthDiff = (a, b) => { // b - a in months
  const [ya, ma] = a.split('-').map(Number), [yb, mb] = b.split('-').map(Number);
  return (yb - ya) * 12 + (mb - ma);
};
export const monthRange = (a, b) => { const out = []; for (let m = a; monthDiff(m, b) >= 0 && out.length < 600; m = addMonths(m, 1)) out.push(m); return out; };
const MN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const monthLabel = (mk, long = false) => { if (!mk) return ''; const [y, m] = mk.split('-'); return long ? `${MN[+m - 1]} ${y}` : `${MN[+m - 1]} ’${y.slice(2)}`; };
export const parseMonthLabel = (s) => { // "Oct 2026" -> 2026-10
  const m = String(s).match(/([A-Za-z]{3})[a-z]*\s+(\d{4})/); if (!m) return null;
  const i = MN.findIndex((x) => x.toLowerCase() === m[1].toLowerCase()); return i < 0 ? null : `${m[2]}-${pad(i + 1)}`;
};
export const toISODate = (v) => {
  if (!v) return '';
  if (v instanceof Date) return `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}`;
  if (typeof v === 'number' && v > 20000 && v < 80000) { // Excel serial
    const d = new Date(Math.round((v - 25569) * 864e5)); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  }
  const s = String(v).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/); if (m) return `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/); if (m) { const y = m[3].length === 2 ? '20' + m[3] : m[3]; return `${y}-${pad(m[1])}-${pad(m[2])}`; }
  const d = new Date(s); return isNaN(d) ? '' : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
export const relTime = (ts) => {
  if (!ts) return '';
  const s = (Date.now() - ts) / 1000;
  if (s < 60) return 'just now'; if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`; if (s < 86400 * 7) return `${Math.floor(s / 86400)}d ago`;
  return new Date(ts).toLocaleDateString();
};

// ---- periods ----
export const PERIODS = [
  ['month', 'per month'], ['year', 'per year'], ['paycheck', 'per paycheck'], ['biweekly', 'every 2 weeks'],
  ['semimonthly', 'twice a month'], ['week', 'per week'], ['quarter', 'per quarter'], ['once', 'one time'],
];
export const PERIOD_SHORT = { month: '/mo', year: '/yr', paycheck: '/paycheck', biweekly: '/2wk', semimonthly: '/½mo', week: '/wk', quarter: '/qtr', once: ' once' };
let paycheckPerYear = 26;
export const setPaychecksPerYear = (n) => { paycheckPerYear = n || 26; };
// one allocation's money in a given month (respects its start/end window; 'rest' links ask their source)
export function flowAt(f, m, first) {
  if (f.start && m < f.start) return 0; if (f.end && m > f.end) return 0;
  if (f.restAt) return f.restAt(m);
  if (f.period === 'once') return m === (f.start || first) ? f.amount : 0;
  return f.baseMonthly ?? f.monthly;
}
// a name usable inside formulas: "Management fee" -> management_fee
export const slugOf = (s) => String(s ?? '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^(\d)/, '_$1');
export const toMonthly = (amount, period = 'month') => {
  const a = num(amount);
  switch (period) {
    case 'year': return a / 12; case 'week': return (a * 52) / 12; case 'biweekly': return (a * 26) / 12;
    case 'semimonthly': return a * 2; case 'quarter': return a / 3; case 'paycheck': return (a * paycheckPerYear) / 12;
    case 'once': return 0; default: return a;
  }
};

// ---- rows stored as maps {id: {..., o}} so concurrent row edits merge ----
export const rowsOf = (map) => Object.entries(map || {}).filter(([, v]) => v && typeof v === 'object').map(([id, v]) => ({ ...v, id })).sort((a, b) => (a.o ?? 0) - (b.o ?? 0));
export const nextOrder = (map) => Object.values(map || {}).reduce((m, r) => Math.max(m, r?.o ?? 0), 0) + 1;
export const toMap = (arr) => { const m = {}; arr.forEach((r, i) => { const id = r.id || uid(8); const { id: _, ...rest } = r; m[id] = { ...rest, o: i + 1 }; }); return m; };

export const sum = (arr, f = (x) => x) => (arr || []).reduce((s, x) => s + num(typeof f === 'string' ? x?.[f] : f(x)), 0);
export const groupBy = (arr, f) => { const m = new Map(); for (const x of arr || []) { const k = typeof f === 'string' ? x[f] : f(x); if (!m.has(k)) m.set(k, []); m.get(k).push(x); } return m; };
export const norm = (s) => String(s ?? '').trim().toLowerCase();

export const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
export const throttle = (fn, ms) => { let last = 0, t; return (...a) => { const now = Date.now(); clearTimeout(t); if (now - last >= ms) { last = now; fn(...a); } else t = setTimeout(() => { last = Date.now(); fn(...a); }, ms - (now - last)); }; };

export const deepGet = (obj, path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
export const deepSet = (obj, path, val) => {
  const ks = path.split('.'); let o = obj;
  for (let i = 0; i < ks.length - 1; i++) { if (o[ks[i]] == null || typeof o[ks[i]] !== 'object') o[ks[i]] = {}; o = o[ks[i]]; }
  if (val === undefined) delete o[ks[ks.length - 1]]; else o[ks[ks.length - 1]] = val;
};
export const clone = (x) => (x == null ? x : JSON.parse(JSON.stringify(x)));

// CSV parser (RFC4180-ish)
export function parseCSV(text) {
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; }
    else f += c;
  }
  if (f !== '' || row.length) { row.push(f); rows.push(row); }
  return rows;
}

export const download = (name, text, type = 'application/json') => {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
};

// put nodes into the frame whose box contains their top-left corner (used by demo/import builders)
export function assignFrames(nodes) {
  const frames = nodes.filter((n) => n.type === 'frame');
  for (const n of nodes) {
    if (n.type === 'frame') continue;
    const f = frames.find((fr) => n.x + 10 > fr.x && n.x + 10 < fr.x + fr.w && n.y + 10 > fr.y && n.y + 10 < fr.y + (fr.h || 200));
    if (f) n.frame = f.id;
  }
  return nodes;
}

// stable short key for a fetched row: same date + store + amount → same key on every refetch
// (a 2nd identical row on the same day gets #2), so manual edits stick to the right row
export function hashKey(s) { let h = 2166136261; for (const ch of String(s)) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); } return `r${(h >>> 0).toString(36)}`; }
export function keyRows(rows) {
  const seen = new Map();
  return (rows || []).map((r) => { const base = `${String(r.date || '')}|${norm(r.desc)}|${num(r.amount).toFixed(2)}`; const n = (seen.get(base) || 0) + 1; seen.set(base, n); return { ...r, k: hashKey(n > 1 ? `${base}#${n}` : base) }; });
}
