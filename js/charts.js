// Lightweight SVG charts with hover tooltips. Colors come from CSS vars (--s1..--s8, status).
import { esc, money, moneyShort, pct, clamp } from './util.js';

const SERIES = ['--s1', '--s2', '--s3', '--s4', '--s5', '--s6', '--s7', '--s8'];
const sv = (i) => `var(${SERIES[i % SERIES.length]})`;
const fmtBy = (f) => (f === 'percent' ? (v) => pct(v, 1) : f === 'number' ? (v) => Number(v).toLocaleString() : moneyShort);

// one global tooltip for any element with data-tip
let tip;
export function initTips() {
  tip = document.createElement('div'); tip.className = 'tip'; document.body.append(tip);
  document.addEventListener('pointerover', (e) => { const t = e.target.closest?.('[data-tip]'); if (!t) { tip.style.opacity = 0; return; } tip.innerHTML = t.dataset.tip; tip.style.opacity = 1; });
  document.addEventListener('pointermove', (e) => { if (tip.style.opacity === '1') { const r = tip.getBoundingClientRect(); tip.style.left = `${Math.min(innerWidth - r.width - 8, e.clientX + 14)}px`; tip.style.top = `${Math.max(8, e.clientY - r.height - 10)}px`; } });
  document.addEventListener('pointerout', (e) => { if (!e.relatedTarget?.closest?.('[data-tip]')) tip.style.opacity = 0; });
}
const T = (s) => esc(s).replace(/"/g, '&quot;');

// Horizontal bars: [{label, value, target?}] — budget vs actual when target given
export function hbar(data, { format = 'money', max: maxIn } = {}) {
  const f = fmtBy(format); data = (data || []).filter((d) => d && (d.value || d.target));
  if (!data.length) return empty();
  const max = maxIn || Math.max(...data.map((d) => Math.max(Math.abs(d.value || 0), d.target || 0)), 1);
  return `<div class="hbars">${data.map((d) => {
    const v = d.value || 0, t = d.target; const over = t != null && v > t + 0.5;
    const tipTxt = `<b>${T(d.label)}</b><br>${t != null ? `Spent ${f(v)} of ${f(t)}<br>${over ? `<span class=neg>Over by ${f(v - t)}</span>` : `Left ${f(t - v)}`}` : f(v)}`;
    return `<div class="hb" data-tip="${tipTxt}"><div class="hb-l">${esc(d.label)}</div><div class="hb-track">${t != null ? `<i class="hb-t" style="width:${(t / max) * 100}%"></i>` : ''}<i class="hb-v${over ? ' over' : ''}" style="width:${clamp((Math.abs(v) / max) * 100, 0, 100)}%;${d.color ? `background:${d.color}` : ''}"></i></div><div class="hb-n${over ? ' neg' : ''}">${f(v)}${t != null ? `<small> / ${f(t)}</small>` : ''}</div></div>`;
  }).join('')}</div>`;
}

// Columns over time: [{label|x, y, budget?}]
export function columns(data, { format = 'money', h = 170, w = 560 } = {}) {
  const f = fmtBy(format); data = data || []; if (!data.some((d) => d.y)) return empty('No spending recorded in this window yet');
  const W = w, H = h, pl = 48, pb = 20, pt = 8; const n = data.length;
  const maxV = Math.max(...data.map((d) => Math.max(d.y || 0, d.budget || 0)), 1); const top = nice(maxV);
  const bw = (W - pl) / n; const y = (v) => pt + (H - pb - pt) * (1 - v / top);
  let s = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" class="chart">`;
  for (const g of [0, 0.5, 1]) s += `<line class="grid" x1="${pl}" x2="${W}" y1="${y(top * g)}" y2="${y(top * g)}"/><text class="ax" x="${pl - 6}" y="${y(top * g) + 4}" text-anchor="end">${f(top * g)}</text>`;
  data.forEach((d, i) => {
    const bwid = Math.min(56, bw * 0.64), x = pl + i * bw + (bw - bwid) / 2, w = bwid, v = d.y || 0; const over = d.budget && v > d.budget;
    s += `<g data-tip="<b>${T(d.label || d.x)}</b><br>${f(v)}${d.budget ? ` of ${f(d.budget)} budget` : ''}"><rect class="hit" x="${pl + i * bw}" y="${pt}" width="${bw}" height="${H - pb - pt}"/>${v > 0 ? `<path d="${roundTop(x, y(v), w, y(0) - y(v))}" fill="${over ? 'var(--critical)' : sv(0)}"/>` : ''}</g>`;
    if (bw > 34 || i % 2 === 0) s += `<text class="ax" x="${x + w / 2}" y="${H - 5}" text-anchor="middle">${esc(d.label || d.x)}</text>`;
  });
  const b = data.find((d) => d.budget)?.budget; if (b) s += `<line class="ref" x1="${pl}" x2="${W}" y1="${y(b)}" y2="${y(b)}"/><text class="ax ref-t" x="${W - 2}" y="${y(b) - 4}" text-anchor="end">budget ${f(b)}</text>`;
  return s + '</svg>';
}

// Line: [{label|x, y}] (nulls skipped) — single series, crosshair tooltip bands
export function line(data, { format = 'money', h = 170, w = 560 } = {}) {
  const f = fmtBy(format); const pts = (data || []).map((d, i) => ({ ...d, i })).filter((d) => d.y != null && isFinite(d.y));
  if (pts.length < 1) return empty('Not enough history yet — balances get a monthly stamp each time you update them');
  const W = w, H = h, pl = 56, pb = 20, pt = 10; const n = data.length;
  let lo = Math.min(...pts.map((p) => p.y)), hi = Math.max(...pts.map((p) => p.y)); if (lo === hi) { lo -= Math.abs(lo) * 0.1 || 1; hi += Math.abs(hi) * 0.1 || 1; }
  const pad = (hi - lo) * 0.1; lo -= pad; hi += pad;
  const x = (i) => pl + ((W - pl - 8) * i) / Math.max(1, n - 1); const y = (v) => pt + (H - pb - pt) * (1 - (v - lo) / (hi - lo));
  let s = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" class="chart">`;
  for (const g of [0, 0.5, 1]) { const v = lo + (hi - lo) * g; s += `<line class="grid" x1="${pl}" x2="${W}" y1="${y(v)}" y2="${y(v)}"/><text class="ax" x="${pl - 6}" y="${y(v) + 4}" text-anchor="end">${f(v)}</text>`; }
  if (lo < 0 && hi > 0) s += `<line class="zero" x1="${pl}" x2="${W}" y1="${y(0)}" y2="${y(0)}"/>`;
  s += `<path class="ln" d="${pts.map((p, j) => `${j ? 'L' : 'M'}${x(p.i)},${y(p.y)}`).join(' ')}" stroke="${sv(0)}"/>`;
  const last = pts[pts.length - 1]; s += `<circle cx="${x(last.i)}" cy="${y(last.y)}" r="4" fill="${sv(0)}" stroke="var(--surface)" stroke-width="2"/>`;
  (data || []).forEach((d, i) => {
    const bw = (W - pl) / Math.max(1, n); s += `<g class="xh" data-tip="<b>${T(d.label || d.x)}</b><br>${d.y == null ? 'no data' : f(d.y)}"><rect class="hit" x="${x(i) - bw / 2}" y="${pt}" width="${bw}" height="${H - pb - pt}"/><line x1="${x(i)}" x2="${x(i)}" y1="${pt}" y2="${H - pb}"/></g>`;
    if ((W - pl) / n > 40 || i % 2 === 0) s += `<text class="ax" x="${x(i)}" y="${H - 5}" text-anchor="middle">${esc(d.label || d.x)}</text>`;
  });
  return s + '</svg>';
}

// Donut: [{label, value}] — folds beyond 6 into "Other", legend always shown
export function donut(data, { format = 'money', center } = {}) {
  const f = fmtBy(format); let d = (data || []).filter((x) => x.value > 0).sort((a, b) => b.value - a.value);
  if (!d.length) return empty();
  if (d.length > 7) { const rest = d.slice(6); d = [...d.slice(0, 6), { label: `Other (${rest.length})`, value: rest.reduce((s, x) => s + x.value, 0) }]; }
  const tot = d.reduce((s, x) => s + x.value, 0); const R = 52, r = 34, C = 60; let a = -Math.PI / 2; let s = `<svg viewBox="0 0 120 120" class="donut">`;
  d.forEach((x, i) => {
    const sweep = (x.value / tot) * Math.PI * 2; const gap = d.length > 1 ? 0.025 : 0; const a0 = a + gap / 2, a1 = a + sweep - gap / 2; a += sweep;
    const large = a1 - a0 > Math.PI ? 1 : 0; const p = (rr, t) => `${C + rr * Math.cos(t)},${C + rr * Math.sin(t)}`;
    s += d.length === 1 ? `<circle cx="${C}" cy="${C}" r="${(R + r) / 2}" fill="none" stroke="${sv(i)}" stroke-width="${R - r}" data-tip="<b>${T(x.label)}</b><br>${f(x.value)}"/>`
      : `<path d="M${p(R, a0)} A${R},${R} 0 ${large} 1 ${p(R, a1)} L${p(r, a1)} A${r},${r} 0 ${large} 0 ${p(r, a0)} Z" fill="${sv(i)}" data-tip="<b>${T(x.label)}</b><br>${f(x.value)} · ${pct(x.value / tot)}"/>`;
  });
  s += `<text x="60" y="58" text-anchor="middle" class="dc">${esc(center ?? f(tot))}</text><text x="60" y="72" text-anchor="middle" class="dc-s">total</text></svg>`;
  return `<div class="donut-wrap">${s}<div class="legend">${d.map((x, i) => `<div data-tip="<b>${T(x.label)}</b><br>${f(x.value)}"><i style="background:${sv(i)}"></i><span>${esc(x.label)}</span><b>${f(x.value)}</b><small>${pct(x.value / tot)}</small></div>`).join('')}</div></div>`;
}

export function kpi(v, { format = 'money', label, sub, state } = {}) {
  const f = format === 'money' ? money : fmtBy(format);
  return `<div class="kpi ${state || ''}"><div class="kv">${typeof v === 'number' ? f(v) : esc(v ?? '—')}</div>${sub ? `<div class="ks">${esc(sub)}</div>` : ''}</div>`;
}

export function progressList(items) {
  if (!items?.length) return empty();
  return `<div class="plist">${items.map((p) => `<div class="pi" data-tip="<b>${T(p.label)}</b><br>${T(p.text || '')}"><div class="pi-h"><span>${esc(p.label)}</span><b>${esc(p.text || pct(p.value))}</b></div><div class="pbar st-${p.state || 'ok'}"><i style="width:${clamp((p.value || 0) * 100, 0, 100)}%"></i></div></div>`).join('')}</div>`;
}

export function table(rows, { format = 'money' } = {}) {
  if (!rows?.length) return empty(); const cols = Object.keys(rows[0]).filter((k) => !k.startsWith('_') && typeof rows[0][k] !== 'object');
  const f = fmtBy(format);
  return `<div class="dtable"><table><thead><tr>${cols.map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${rows.slice(0, 200).map((r) => `<tr>${cols.map((c) => `<td class="${typeof r[c] === 'number' ? 'n' : ''}">${typeof r[c] === 'number' ? (/count|n$|qty|rows/i.test(c) ? r[c] : f(r[c])) : esc(r[c] ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}

export function empty(msg = 'No data yet') { return `<div class="wempty">${esc(msg)}</div>`; }
function nice(v) { const p = 10 ** Math.floor(Math.log10(v)); const m = v / p; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p; }
function roundTop(x, y, w, h) { const r = Math.min(4, w / 2, h); return `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z`; }
