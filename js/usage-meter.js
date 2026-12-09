// Cloud budget meters: Claude's and Gemini's plan limits as 16-bit pixel-art energy tanks in Mission Control's top bar.
// Each tank is what is LEFT of the 5-hour window (big bar) and the week (thin bar). The agents switch to other models
// when a tank drops to the yellow notch (80% used) and stop using that provider at the red notch (95% used).
// Data: the gateway's telemetry (usage), which Mission Control already fetches. Tap a tank for the details.
// Adds itself next to the VRAM gauge whenever the top bar is drawn, so mission.js needs no changes.

const W = 78, H = 16, SCALE = 2;
const C = {
  ok: ['#9dff8a', '#38b84c', '#1e6e34'], save: ['#ffe66b', '#e0b020', '#8a6410'], out: ['#ff8a7b', '#d83a2e', '#7a1a16'],
  unknown: ['#8a96ad', '#56627a', '#353e52'], empty: '#182033', emptyLo: '#0e1320', line: '#05070c', rim: '#3a4660', label: '#71809e',
};
const FONT = { // 3x5
  0: '111101101101111', 1: '010110010010111', 2: '111001111100111', 3: '111001111001111', 4: '101101111001001',
  5: '111100111001111', 6: '111100111101111', 7: '111001010010010', 8: '111101111101111', 9: '111101111001111',
  '%': '101001010100101', '?': '111001011000010', H: '101101111101101', W: '101101101111101', K: '101110100110101',
};
const PIVOT = { save: 0.8, out: 0.95 };

function px(g, x, y, c, w = 1, h = 1) { g.fillStyle = c; g.fillRect(x, y, w, h); }
function text(g, s, x, y, c) { for (const ch of String(s)) { const f = FONT[ch]; if (f) for (let i = 0; i < 15; i++) if (f[i] === '1') px(g, x + (i % 3), y + ((i / 3) | 0), c); x += 4; } }

// 12x12 crests (generic shapes, not logos): Claude an orange starburst, Gemini a blue-violet four-point sparkle
function crest(g, who, x0, y0, dim) {
  if (who === 'claude') {
    const [hi, mid, lo] = dim ? ['#8a7466', '#6a5446', '#4a3a30'] : ['#ffc29a', '#e8875a', '#a8502c'];
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]];
    for (const [dx, dy] of dirs) for (let t = 2; t <= (dx && dy ? 4 : 5); t++) px(g, x0 + 5 + dx * t + (dx > 0 ? 1 : 0), y0 + 5 + dy * t + (dy > 0 ? 1 : 0), t > 3 ? lo : mid);
    px(g, x0 + 4, y0 + 4, mid, 4, 4); px(g, x0 + 4, y0 + 4, hi, 2, 2); px(g, x0 + 7, y0 + 7, lo);
  } else {
    for (let y = 0; y < 12; y++) for (let x = 0; x < 12; x++) {
      const dx = Math.abs(x - 5.5) / 6.2, dy = Math.abs(y - 5.5) / 6.2;
      if (dx ** 0.72 + dy ** 0.72 > 0.98) continue;
      const t = y / 11;
      const c = dim ? '#5a6078' : `rgb(${Math.round(110 + 70 * t)},${Math.round(160 - 40 * t)},255)`;
      px(g, x0 + x, y0 + y, c);
    }
    if (!dim) { px(g, x0 + 5, y0 + 4, '#e6eeff', 2, 4); px(g, x0 + 4, y0 + 5, '#e6eeff', 4, 2); }
  }
}

// one tank: outline, empty well, segmented fill with a bevel, notches at the pivot points
function tank(g, x, y, w, h, left, colors, blink) {
  px(g, x - 1, y - 1, C.line, w + 2, h + 2);
  px(g, x, y, C.empty, w, h); px(g, x, y + h - 1, C.emptyLo, w, 1);
  const f = left == null ? 0 : Math.round(Math.max(0, Math.min(1, left)) * w);
  if (f) {
    px(g, x, y, colors[1], f, h);
    px(g, x, y, colors[0], f, 1);
    if (h > 2) px(g, x, y + h - 1, colors[2], f, 1);
    for (let s = x + 3; s < x + f; s += 4) px(g, s, y + (h > 2 ? 1 : 0), 'rgba(0,0,0,.28)', 1, h > 2 ? h - 2 : h);
  }
  const notch = (share, c) => { const nx = x + Math.round((1 - share) * w); px(g, nx, y - 2, c, 1, 1); px(g, nx, y + h + 1, c, 1, 1); };
  notch(PIVOT.save, blink === 'save' ? '#fff3a0' : C.save[1]);
  notch(PIVOT.out, blink === 'out' ? '#ffd0c8' : C.out[1]);
}

const live = (w) => (!w ? null : w.resetsAt && Date.now() > w.resetsAt ? { used: 0 } : w);

export function drawMeter(canvas, who, u, tick = 0, preferred = false) {
  const g = canvas.getContext('2d'); g.imageSmoothingEnabled = false; g.clearRect(0, 0, W, H);
  const level = u?.level || 'unknown';
  const five = live(u?.five), week = live(u?.week);
  const colors = C[level] || C.unknown;
  const blinkOn = tick % 2 === 1;
  crest(g, who, 1, 2, level === 'unknown' || (level === 'out' && blinkOn));
  if (level === 'out' && !blinkOn) for (let i = 0; i < 10; i++) { px(g, 2 + i, 3 + i, C.out[1]); px(g, 11 - i, 3 + i, C.out[1]); } // red X: at its limit
  if (preferred) { px(g, 2, 15, '#9dff8a', 10, 1); px(g, 4, 14, '#38b84c', 6, 1); } // gets the next shared job (check, research)
  text(g, '5H', 15, 2, C.label); text(g, 'WK', 15, 9, C.label);
  tank(g, 24, 2, 32, 5, five ? 1 - five.used : null, colors, level !== 'ok' && blinkOn ? level : '');
  tank(g, 24, 11, 32, 2, week ? 1 - week.used : null, colors, '');
  const worst = Math.max(five?.used ?? 0, week?.used ?? 0);
  const left = level === 'unknown' ? '??' : `${Math.round((1 - worst) * 100)}%`;
  text(g, left, W - left.length * 4, 6, level === 'unknown' ? C.label : colors[0]);
}

const fmtTime = (t) => (t ? new Date(t).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' }) : '');
const pct = (w) => (w ? `${Math.round(w.used * 100)}%` : '?');
function details(who, u) {
  const name = who === 'claude' ? 'Claude' : 'Gemini';
  if (!u || u.level === 'unknown') return `<b>${name}</b>: no numbers yet. They appear after the first ${name} call, or within a few minutes.`;
  const five = live(u.five), week = live(u.week);
  const lvl = { ok: 'OK: agents use it freely', save: 'SAVING: agents keep it for what needs it', out: 'AT LIMIT: agents use other models until it resets' }[u.level];
  const old = u.at && Date.now() - u.at > 60 * 60_000 ? ` <i>(numbers from ${fmtTime(u.at)})</i>` : '';
  return `<b>${name}</b> · ${lvl}${old}<br>5-hour: ${pct(five)} used${five?.resetsAt ? `, resets ${fmtTime(five.resetsAt)}` : ''}<br>Week: ${pct(week)} used${week?.resetsAt ? `, resets ${fmtTime(week.resetsAt)}` : ''}`
    + `${u.blocked ? `<br>Refused a call for its limit; switched away until ${fmtTime(u.blocked)}.` : ''}${u.policy ? `<br><span class="um-pol">${u.policy}</span>` : ''}`;
}

const CSS = `
.um { position: relative; display: inline-flex; align-items: center; gap: 6px; background: #0b0f17; border: 1px solid #232c40; border-radius: 6px; padding: 3px 6px; cursor: pointer; }
.um canvas { width: ${W * SCALE}px; height: ${H * SCALE}px; image-rendering: pixelated; display: block; }
@media (max-width: 520px) { .um canvas { width: ${W * 1.5}px; height: ${H * 1.5}px; } .um { gap: 4px; padding: 2px 4px; } }
.um-pop { position: absolute; top: calc(100% + 6px); left: 0; z-index: 40; width: min(320px, 86vw); background: #0b0f17; border: 1px solid #3a4660; border-radius: 8px; padding: 8px 10px; color: #c9d5ec; font: 12px/1.45 system-ui, sans-serif; box-shadow: 0 6px 24px rgba(0,0,0,.5); cursor: default; }
.um-pop p { margin: 0 0 6px; } .um-pop p:last-child { margin: 0; color: #8a96ad; }
.um-pop .um-pol { color: #ffe66b; }
`;

function addCss() { if (!document.getElementById('um-css')) { const s = document.createElement('style'); s.id = 'um-css'; s.textContent = CSS; document.head.append(s); } }

export function createMeters() {
  addCss();
  const el = document.createElement('div');
  el.className = 'um'; el.setAttribute('role', 'button'); el.tabIndex = 0;
  el.title = 'Claude and Gemini plan limits: tap for details';
  const cv = { claude: document.createElement('canvas'), gemini: document.createElement('canvas') };
  for (const [who, c] of Object.entries(cv)) { c.width = W; c.height = H; c.setAttribute('aria-label', `${who} budget`); el.append(c); }
  const pop = document.createElement('div'); pop.className = 'um-pop'; pop.hidden = true; el.append(pop);
  let data = null, tick = 0, sig = '';
  const paint = () => { for (const who of ['claude', 'gemini']) drawMeter(cv[who], who, data?.[who], tick, data?.prefer === who); if (!pop.hidden) fill(); };
  const fill = () => { pop.innerHTML = `<p>${details('claude', data?.claude)}</p><p>${details('gemini', data?.gemini)}</p><p>${data?.prefer && data.prefer !== 'none' ? `Next check or research → <b>${data.prefer === 'claude' ? 'Claude' : 'Gemini'}</b> (green mark: more left). ` : data?.prefer === 'none' ? 'Both at their limit: FLIGHT does checks and research itself. ' : ''}Pictures → ${data?.pictures === 'local' ? '<b>local model</b> (Gemini is dry)' : 'Nano Banana until Gemini runs dry, then the local model'}. Code → Claude.</p><p>Tanks show what is left. FLIGHT alternates Claude and Gemini so both drain evenly. At the yellow notch (80% used) a provider is kept for what only it can do; at the red notch (95%) it is skipped until it resets (pictures then go to the local model).</p>`; };
  el.addEventListener('click', (e) => { if (pop.contains(e.target)) return; pop.hidden = !pop.hidden; paint(); });
  el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); el.click(); } });
  el.set = (u) => { const s = JSON.stringify(u || null); if (s !== sig) { sig = s; data = u; paint(); } };
  el.blink = () => { if (!data || !['claude', 'gemini'].some((w) => data[w]?.level === 'save' || data[w]?.level === 'out')) return; tick++; paint(); };
  paint();
  return el;
}

// mount next to the VRAM gauge every time Mission Control draws its top bar
export function mountUsageMeters(ai) {
  addCss();
  const usage = () => ai?.mission?.tel?.usage || null;
  let queued = false;
  const ensure = () => {
    queued = false;
    for (const hud of document.querySelectorAll('.mc-hud')) {
      if (hud.querySelector('.um')) continue;
      const m = createMeters(); m.set(usage());
      const v = hud.querySelector('.mc-vram'); if (v) v.after(m); else hud.prepend(m);
    }
  };
  new MutationObserver(() => { if (!queued) { queued = true; requestAnimationFrame(ensure); } }).observe(document.body, { childList: true, subtree: true });
  ensure();
  // low power: one cheap check every 2 s while the page is visible; a blink only when a tank is past a notch
  setInterval(() => {
    if (document.hidden) return;
    for (const m of document.querySelectorAll('.um')) { m.set(usage()); m.blink(); }
  }, 2000);
}
