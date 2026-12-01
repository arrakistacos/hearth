// Receipts: parsing OCR text, return-window reminders, search, retention, and image helpers.
// Everything here runs in the browser; receipt photos are never sent to an outside service.
import { num, norm, rowsOf, pad, money } from './util.js';

export const RETURN_WARN_DAYS = 5;      // heads-up this many days before a return window closes
export const DEFAULT_RETURN_DAYS = 30;  // used when a store has no earlier receipt to learn from
export const KEEP_YEARS = 1;            // receipts are deleted once they are more than a year old

// ---- dates (ISO 'YYYY-MM-DD', local calendar days) ----
const toD = (iso) => { const [y, m, d] = String(iso).split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
const fromD = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
export const isISO = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
export const addDays = (iso, n) => { const d = toD(iso); d.setUTCDate(d.getUTCDate() + Math.round(num(n))); return fromD(d); };
export const addYears = (iso, n) => { const [y, m, d] = iso.split('-').map(Number); const last = new Date(Date.UTC(y + n, m, 0)).getUTCDate(); return `${y + n}-${pad(m)}-${pad(Math.min(d, last))}`; };
export const daysBetween = (a, b) => Math.round((toD(b) - toD(a)) / 864e5); // b − a
export const niceDate = (iso, opts = { weekday: 'short', month: 'short', day: 'numeric' }) => (isISO(iso) ? toD(iso).toLocaleDateString(undefined, { ...opts, timeZone: 'UTC' }) : '—');

// ---- receipt helpers ----
export const itemsOf = (r) => rowsOf(r?.items);
export const receiptDate = (r) => (isISO(r.date) ? r.date : r.createdAt ? fromD(new Date(r.createdAt - new Date(r.createdAt).getTimezoneOffset() * 6e4)) : null);
export const returnBy = (r) => { const d = receiptDate(r); return d && num(r.returnDays) > 0 ? addDays(d, r.returnDays) : null; };
// kept through the same calendar date next year, e.g. 2026-11-30 → kept until 2027-11-30
export const keptUntil = (r) => { const d = receiptDate(r); return d ? addYears(d, KEEP_YEARS) : null; };
export const isExpired = (r, today) => { const k = keptUntil(r); return !!k && today > k; };
export const returnedAmount = (r) => itemsOf(r).filter((i) => i.returned).reduce((s, i) => s + num(i.price), 0);
export const expenseAmount = (r) => Math.round((num(r.total) - returnedAmount(r)) * 100) / 100;
export const pendingReturns = (r) => itemsOf(r).filter((i) => i.ret && !i.returned);

// Items flagged "might return" whose window is still open: [{ r, item, by, left }]
export function returnQueue(receipts, today) {
  const out = [];
  for (const r of receipts) {
    const by = returnBy(r); if (!by) continue; const left = daysBetween(today, by);
    for (const item of pendingReturns(r)) out.push({ r, item, by, left });
  }
  return out.sort((a, b) => a.left - b.left || String(a.r.store).localeCompare(String(b.r.store)));
}

// Dashboard flags: a heads-up once a return window is RETURN_WARN_DAYS or fewer days from closing
export function returnAlerts(receipts, today) {
  const by = new Map();
  for (const q of returnQueue(receipts, today)) {
    if (q.left < 0 || q.left > RETURN_WARN_DAYS) continue;
    const k = q.r.id; if (!by.has(k)) by.set(k, { ...q, items: [] }); by.get(k).items.push(q.item);
  }
  return [...by.values()].map(({ r, items, by: date, left }) => ({
    sev: left <= 1 ? 'red' : 'amber', kind: 'return', receiptId: r.id, nodeId: null, nodeTitle: 'Receipts', key: `return:${r.id}`,
    msg: `Return ${items.map((i) => i.name || 'item').join(', ')} to ${r.store || 'the store'} by ${niceDate(date)} — ${left === 0 ? 'last day today' : left === 1 ? '1 day left' : `${left} days left`}`,
  }));
}

// Search: every word must appear somewhere on the receipt (store, items, notes, scanned text, amounts).
export function searchReceipts(receipts, q) {
  const terms = norm(q).split(/\s+/).filter(Boolean);
  const all = [...receipts].sort((a, b) => String(receiptDate(b)).localeCompare(String(receiptDate(a))) || (b.createdAt || 0) - (a.createdAt || 0));
  if (!terms.length) return all.map((r) => ({ r, hits: [] }));
  const out = [];
  for (const r of all) {
    const items = itemsOf(r);
    const hay = norm([r.store, r.notes, r.line, r.owner, r.date, niceDate(r.date, { month: 'long', year: 'numeric' }), num(r.total).toFixed(2), r.ocr, ...items.map((i) => `${i.name} ${num(i.price).toFixed(2)}`)].join(' \n '));
    if (!terms.every((t) => hay.includes(t))) continue;
    const hits = items.filter((i) => terms.some((t) => norm(i.name).includes(t)));
    // a word found only in the scanned text (not in a typed item) still shows the line it was on
    const ocrHits = hits.length ? [] : String(r.ocr || '').split('\n').filter((l) => terms.some((t) => norm(l).includes(t))).slice(0, 3);
    out.push({ r, hits, ocrHits });
  }
  return out;
}

// Learn a store's return window from its most recent earlier receipt
export function returnDaysFor(receipts, store) {
  const k = norm(store); if (!k) return DEFAULT_RETURN_DAYS;
  const prev = [...receipts].filter((r) => norm(r.store) === k && num(r.returnDays) > 0).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))[0];
  return prev ? num(prev.returnDays) : DEFAULT_RETURN_DAYS;
}

// ---- OCR text → store, date, total, items (a best guess; the form lets you fix it) ----
const PRICE = /(-?\$?\s?\d{1,5}[.,]\d{2})(?:\s*-)?\s*[A-Z*]{0,2}\s*$/;
const NOT_ITEM = /\b(sub\s*-?\s*total|total|tax|vat|hst|gst|change|cash|tender|visa|master\s*card|mastercard|amex|american express|discover|debit|credit|card|balance|payment|paid|auth|approv|account|acct|ref\b|tip|gratuity|points|rewards|you saved|savings|saved|coupon|discount|loyalty|member|items? sold|qty sold|refund|amount|due|bal\b|eft|chip|contactless|tend)/i;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const toNum = (s) => num(String(s).replace(/\s/g, '').replace(/,(\d{2})$/, '.$1'));

export function parseDate(text, today) {
  const cands = [];
  const ok = (y, m, d) => { if (y < 100) y += 2000; if (m < 1 || m > 12 || d < 1 || d > 31 || y < 2000) return; const iso = `${y}-${pad(m)}-${pad(d)}`; if (!today || iso <= addDays(today, 1)) cands.push(iso); };
  for (const m of text.matchAll(/\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/g)) ok(+m[1], +m[2], +m[3]);
  for (const m of text.matchAll(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})\b/g)) ok(+m[3], +m[1], +m[2]);
  for (const m of text.matchAll(/\b([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})\b/g)) { const i = MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()); if (i >= 0) ok(+m[3], i + 1, +m[2]); }
  for (const m of text.matchAll(/\b(\d{1,2})\s+([A-Za-z]{3,9})\.?,?\s+(\d{4})\b/g)) { const i = MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()); if (i >= 0) ok(+m[3], i + 1, +m[1]); }
  return cands[0] || null;
}

export function parseReceiptText(text, { today } = {}) {
  const lines = String(text || '').split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const out = { store: '', date: parseDate(lines.join('\n'), today), total: null, items: [] };
  // store: the first line near the top that reads like a name
  for (const l of lines.slice(0, 6)) {
    const letters = (l.match(/[A-Za-z]/g) || []).length;
    if (letters >= 3 && letters >= l.replace(/\s/g, '').length * 0.6 && !/receipt|welcome|thank|store\s*#|tel|phone|www\.|\.com/i.test(l)) { out.store = l.replace(/[^A-Za-z0-9&'.\- ]/g, '').trim().replace(/\b([A-Z])([A-Z]+)\b/g, (w, a, b) => a + b.toLowerCase()); break; }
  }
  // total: the first "TOTAL"-style line that isn't a subtotal / tax / savings line
  let totalIdx = -1;
  lines.forEach((l, i) => {
    if (totalIdx >= 0) return;
    if (/\b(total|amount due|balance due|grand total)\b/i.test(l) && !/sub\s*-?\s*total|tax|sav|discount|items?|before/i.test(l)) { const m = l.match(PRICE); if (m) { out.total = toNum(m[1].replace('$', '')); totalIdx = i; } }
  });
  if (out.total == null) { // fall back to the card/cash payment line, then the largest amount
    for (const l of lines) if (/visa|master|amex|debit|credit|cash|paid/i.test(l)) { const m = l.match(PRICE); if (m) { out.total = toNum(m[1].replace('$', '')); break; } }
    if (out.total == null) { const all = lines.map((l) => l.match(PRICE)).filter(Boolean).map((m) => toNum(m[1].replace('$', ''))); if (all.length) out.total = Math.max(...all); }
  }
  // items: priced lines above the total that aren't payment/tax/summary lines
  const end = totalIdx >= 0 ? totalIdx : lines.length;
  for (const l of lines.slice(0, end)) {
    const m = l.match(PRICE); if (!m || NOT_ITEM.test(l)) continue;
    let name = l.slice(0, m.index).replace(/\b\d{5,}\b/g, ' ').replace(/^\s*\d+\s*[x@]\s*(\$?\d+[.,]\d{2})?\s*/i, '').replace(/[|_~=*#]+/g, ' ').replace(/\s+/g, ' ').trim();
    name = name.replace(/\s+\d+(\.\d+)?\s*(@|x)\s*[\d.]+$/i, '').replace(/[\s.:-]+$/, '');
    if ((name.match(/[A-Za-z]/g) || []).length < 2) continue;
    const price = toNum(m[1].replace('$', ''));
    if (!price || Math.abs(price) > 10000) continue;
    out.items.push({ name, price });
  }
  return out;
}

// ---- images: compress for storage, small thumbnail for the list, OCR ----
export async function loadImage(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image(); img.decoding = 'async'; img.src = url;
    await img.decode().catch(() => { throw new Error(`Couldn't open ${file.name || 'that file'} — use a JPG or PNG photo (iPhone: Settings → Camera → Formats → Most Compatible)`); });
    return img;
  } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
}
function draw(img, maxW, maxH, { gray = false, crop = false } = {}) {
  const w0 = img.naturalWidth || img.width, h0 = img.naturalHeight || img.height;
  const s = Math.min(1, maxW / w0, crop ? Infinity : maxH / h0);
  const w = Math.max(1, Math.round(w0 * s)), h = Math.max(1, Math.round(Math.min(h0 * s, crop ? maxH : Infinity)));
  const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, w, h);
  if (gray) g.filter = 'grayscale(1) contrast(1.35)';
  g.drawImage(img, 0, 0, Math.round(w0 * s), Math.round(h0 * s));
  return c;
}
// Firestore documents max out at 1 MiB, so each stored page is kept under ~850 KB
export function compressPage(img) {
  let maxW = 1500, q = 0.78, url = '';
  for (let i = 0; i < 8; i++) {
    const c = draw(img, maxW, maxW * 3.2); url = c.toDataURL('image/jpeg', q);
    if (url.length < 850_000) return { data: url, w: c.width, h: c.height };
    if (q > 0.55) q -= 0.1; else maxW = Math.round(maxW * 0.8);
  }
  return { data: url, w: 0, h: 0 };
}
export const thumbOf = (img) => draw(img, 160, 210, { crop: true }).toDataURL('image/jpeg', 0.6);

let ocrLib = null;
function loadOCR() {
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  ocrLib ||= new Promise((res, rej) => { const s = document.createElement('script'); s.src = new URL('../vendor/tesseract/tesseract.min.js', import.meta.url).href; s.onload = () => res(window.Tesseract); s.onerror = () => { ocrLib = null; rej(new Error('Could not load the receipt reader')); }; document.head.append(s); });
  return ocrLib;
}
// Read the text of one or more receipt photos. onProgress(0..1, label)
export async function readReceipt(images, onProgress = () => {}) {
  const T = await loadOCR(); const base = new URL('../vendor/tesseract/', import.meta.url).href;
  let page = 0;
  const worker = await T.createWorker('eng', 1, {
    workerPath: `${base}worker.min.js`, corePath: base, langPath: base.replace(/\/$/, ''), gzip: true,
    logger: (m) => { if (m.status === 'recognizing text') onProgress((page + m.progress) / images.length, `Reading page ${page + 1} of ${images.length}…`); else onProgress(0, 'Loading the receipt reader…'); },
  });
  try {
    await worker.setParameters({ preserve_interword_spaces: '1' });
    const texts = [];
    for (; page < images.length; page++) { const { data } = await worker.recognize(draw(images[page], 2000, 8000, { gray: true })); texts.push(data.text); }
    onProgress(1, 'Done');
    return texts.join('\n');
  } finally { await worker.terminate(); }
}

export const fmtMoney = (v) => money(num(v), true);
