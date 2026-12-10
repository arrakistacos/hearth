// The Business Building: the room next door to Caladan in the Mission Control world, joined to it by a
// walkway so both are on one screen. It shows the business pipeline: the Think Farm's idea board and six stations,
// drawn from a world-state snapshot. The only thing a person can change here is a Finance decision.
import { esc, money } from './util.js';
import { modal, h, toast } from './ui.js';

// ------------------------------------------------------------------ layout (room pixels; one tile = 16)
// Everything is placed from here, so positions can be nudged to match new shell art. Coordinates are
// relative to the room's own corner; BIZ_OX / BIZ_OY put that corner in the world, right of Caladan
// (640 wide) with an 8px gap between the two shells.
const BIZ_OX = 648, BIZ_OY = 0;
const ROOM = { x: 0, y: 0, w: 640, h: 480, wall: '#0c111c', trim: '#c9a24a', theme: 'b', floor: ['#161d2e', '#192134'] };
const FARM = { x: 16, y: 64, w: 288, h: 288, color: '#43d17a' };
const BOARD = { x: 28, y: 94, w: 264, h: 222 };
const AIRLOCK = { x: 288, y: 416, w: 64, h: 64 }; // decoration: the building's own front door
const WALKWAY = { y: 372, h: 48 }; // the opening to Caladan, below the Think Farm and clear of the media wing's desks
// `key` is the station's entry in world-state.json
export const STATIONS = [
  { id: 'B1', key: 'thinkFarm', name: 'THINK FARM', title: 'Think Farm console', x: 336, y: 80, w: 128, h: 96 },
  { id: 'B2', key: 'prototypeLab', name: 'PROTO LAB', title: 'Prototyping Lab bench', x: 480, y: 80, w: 128, h: 96 },
  { id: 'B3', key: 'proposalsDesk', name: 'PROPOSALS', title: 'Proposals desk', x: 336, y: 192, w: 128, h: 96 },
  { id: 'B4', key: 'financeDesk', name: 'FINANCE', title: 'Finance & Logistics desk', x: 480, y: 192, w: 128, h: 96 },
  { id: 'B5', key: 'opsTerminal', name: 'OPERATIONS', title: 'Operations terminal', x: 336, y: 304, w: 128, h: 96 },
  { id: 'B6', key: 'expansionTable', name: 'BLUEPRINTS', title: 'World expansion table', x: 480, y: 304, w: 128, h: 96 },
];
// Final background art: one 4:3 picture of the whole room (1280×960 or 640×480). While the file is
// missing, the room is built from the tile and prop sheets instead.
const SHELL_SRC = 'assets/mission/business-shell.png';
const REGISTRY_API = '/api/business/ideas'; // GET only
const SNAPSHOT = 'assets/mission/world-state.json'; // published with the app
const LIVE_SNAPSHOT = '/business/world/world-state.json'; // the local test server only
const DECISION_KEY = 'hearth:biz-decisions';
const MONO = 'ui-monospace, "Cascadia Mono", Consolas, monospace';
const LED = { off: '#4a5268', idle: '#7cc4ff', busy: '#ffb648', ok: '#43d17a', warn: '#f2c14e', fail: '#ff6b6b' };

// the room in world pixels, and the area the camera has to take in for it
export const bizRoom = () => ({ ...ROOM, x: BIZ_OX, y: BIZ_OY, name: 'BUSINESS BUILDING' });
export const bizBounds = () => ({ x: BIZ_OX - 8, y: BIZ_OY - 8, w: ROOM.w + 16, h: ROOM.h + 16 });

let shell = null;
function shellArt(version) {
  if (!shell) { shell = new Image(); shell.src = `${SHELL_SRC}?v=${version}`; }
  return shell.complete && shell.naturalWidth > 0 ? shell : null;
}

// ------------------------------------------------------------------ data: the idea registry and the world snapshot
const readLocal = () => { try { return JSON.parse(localStorage.getItem(DECISION_KEY)) || {}; } catch { return {}; } };
const writeLocal = (v) => { try { localStorage.setItem(DECISION_KEY, JSON.stringify(v)); return true; } catch { return false; } };

async function fetchWorld(ai) {
  // The home PC gateway serves the live world-state privately (kept out of the public repo).
  // The bundled repo snapshot is only a last-resort fallback so the room still renders if the
  // gateway route isn't reachable; the live flag is off then, so prototype links stay disabled.
  try {
    const doc = await ai.api('/api/business/world-state');
    if (doc?.present && doc?.stations && doc?.counts) return { doc, live: true };
  } catch { /* fall through to the snapshot */ }
  const onThisPc = ['localhost', '127.0.0.1'].includes(globalThis.location?.hostname);
  for (const url of onThisPc ? [LIVE_SNAPSHOT, SNAPSHOT] : [SNAPSHOT]) {
    try {
      const r = await fetch(url, { cache: 'no-store' });
      if (!r.ok) continue;
      const doc = await r.json();
      if (doc?.stations && doc?.counts) return { doc, live: url === LIVE_SNAPSHOT };
    } catch { /* try the next one */ }
  }
  return null;
}

export function createRegistry(ai) {
  const reg = { state: 'loading', ideas: [], updated: '', at: 0, world: null, live: false };
  let running = null;
  const load = async () => {
    const [ideas, world] = await Promise.allSettled([ai.api(REGISTRY_API), fetchWorld(ai)]);
    const doc = ideas.value;
    if (ideas.status === 'fulfilled' && Array.isArray(doc?.ideas)) Object.assign(reg, { state: 'ok', ideas: doc.ideas, updated: String(doc.updatedAt || doc.updated_at || '') });
    else Object.assign(reg, { state: 'off', ideas: [], updated: '' }); // never show numbers we don't have
    reg.world = world.value?.doc || null;
    reg.live = !!world.value?.live;
  };
  reg.refresh = (force) => {
    if (running) return running;
    if (!force && Date.now() - reg.at < 15000) return Promise.resolve();
    reg.at = Date.now();
    running = load().finally(() => { running = null; });
    return running;
  };
  // saved on the home PC (shared across every device); otherwise kept on this device
  reg.decide = async (id, status) => {
    const local = readLocal();
    try {
      // the buttons send approved/parked/rejected; map to the gateway's decision verbs (it sets the pipeline status)
      const decision = status === 'approved' || status === 'active' ? 'approve' : status === 'rejected' || status === 'archived' ? 'reject' : status === 'parked' || status === 'proposed' ? 'park' : status;
      await ai.api('/api/business/decisions', { method: 'POST', body: { id, decision, status } });
    } catch {
      local[id] = { status, at: new Date().toISOString() };
      return writeLocal(local) ? 'device' : 'failed';
    }
    delete local[id]; writeLocal(local);
    if (running) await running;
    await reg.refresh(true);
    return 'saved';
  };
  return reg;
}

// the registry's ideas, or the snapshot's when the registry isn't connected
function ideasOf(reg) {
  if (reg.state === 'ok') return { list: reg.ideas, from: 'registry' };
  if (reg.world?.ideas) return { list: reg.world.ideas, from: 'snapshot' };
  return { list: null, from: reg.state };
}
function ideaStatus(i) {
  if (i.status === 'rejected') return ['REJECTED', '#ff8a8a'];
  if (i.status === 'handed-over') return ['HANDED OVER', '#43d17a'];
  const s = i.pipelineStatus || i.status;
  const known = { active: ['APPROVED', '#43d17a'], approved: ['APPROVED', '#43d17a'], prototyping: ['PROTOTYPING', '#ffb648'], prototyped: ['PROTOTYPED', '#43d17a'], proposed: ['PROPOSED', '#d9a6ff'], researched_non_ai: ['RESEARCHED · NOT AI', '#9fd8b8'], archived: ['ARCHIVED', '#8b97b3'] };
  if (known[s]) return known[s];
  return i.researched || s === 'researched' ? ['RESEARCHED', '#43d17a'] : ['NEW · NOT RESEARCHED', '#7cc4ff'];
}
function proposalsOf(reg) {
  const local = readLocal();
  return (reg.world?.proposals || []).filter(Boolean).map((p) => {
    const mine = local[p.id];
    return mine && String(mine.at) > String(p.decidedAt || '') ? { ...p, decisionStatus: mine.status, decidedAt: mine.at, onDevice: true } : p;
  });
}
const when = (iso) => { const d = new Date(iso); return iso && !isNaN(d) ? d.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—'; };
const previewLink = (reg, url) => (reg.live && /^\/business\/prototype-lab\/[\w-]+\/[\w./-]*$/.test(url || '') && !url.includes('..')
  ? `<a href="${esc(url)}" target="_blank" rel="noopener">Open prototype ↗</a>` : `<span class="muted">${url ? 'Preview is on the home PC' : 'No preview'}</span>`);
const NO_DATA = '<p class="muted sm">No pipeline data yet. It appears after the first hourly run.</p>';

// open a window now, fill it again once the data is fresh
function liveModal(reg, title, paint, opts) {
  const m = modal(title, h('<div></div>'), opts);
  const box = m.body.firstElementChild;
  const draw = () => paint(box);
  draw();
  reg.refresh(true).then(draw);
  return { box, draw };
}

export function showIdeas(reg) {
  liveModal(reg, 'Think Farm · idea registry', (box) => {
    const { list, from } = ideasOf(reg);
    box.innerHTML = !list
      ? `<p class="muted sm">${from === 'loading' ? 'Reading the registry…' : 'The idea registry is not connected, so there is nothing to show.'}</p>`
      : `<p class="muted sm">Research only. The Think Farm makes no decisions and spends nothing.${from === 'snapshot' ? ` Snapshot from ${esc(when(reg.world.updatedAt))}.` : reg.updated ? ` Registry updated ${esc(reg.updated.slice(0, 10))}.` : ''}</p>
        ${list.map((i) => { const [name, color] = ideaStatus(i); return `<div style="margin:10px 0;border-left:3px solid ${color};padding-left:8px"><b>${esc(i.title)}</b>
          <div class="sm muted">${esc(i.id)} · ${esc(name.toLowerCase())}</div>
          ${i.summary ? `<div class="sm">${esc(i.summary)}</div>` : ''}</div>`; }).join('') || '<p class="muted sm">No ideas logged yet.</p>'}`;
  });
}

// ------------------------------------------------------------------ proposals and finance decisions
const SORTS = [['byComposite', 'Composite'], ['bySuccess', 'Success'], ['byRevenue', 'Revenue'], ['byLowestCost', 'Lowest cost']];
const DECIDE = [['approved', 'Approve'], ['parked', 'Park'], ['rejected', 'Reject']];

export function showProposals(reg, { finance = false } = {}) {
  let sort = 'byComposite';
  const view = liveModal(reg, finance ? 'Finance & Logistics · decisions' : 'Proposals · ranked', (box) => {
    const all = proposalsOf(reg);
    if (!all.length) {
      box.innerHTML = !reg.world ? NO_DATA : `<p class="muted sm">${reg.world.proposalsHidden ? 'There are proposals, but their details stay on the home PC and are not published with the app.' : 'No proposals yet. One is written when a prototype passes its check.'}</p>`;
      return;
    }
    const board = reg.world.leaderboards?.[sort] || [];
    const place = (p) => { if (p.decisionStatus === 'rejected') return 1e6; const i = board.indexOf(p.id); return i < 0 ? 1e5 : i; };
    const list = [...all].sort((a, b) => place(a) - place(b));
    let rank = 0;
    box.innerHTML = `<div class="seg" role="tablist" style="margin-bottom:10px">${SORTS.map(([k, name]) => `<button type="button" role="tab" data-sort="${k}" class="${k === sort ? 'on' : ''}" aria-selected="${k === sort}">${name}</button>`).join('')}</div>
      <p class="muted sm">Approving records your decision. It spends nothing and publishes nothing.</p>
      ${list.map((p) => `<div data-proposal="${esc(p.id)}" style="border:1px solid var(--line2);border-radius:8px;padding:10px;margin:8px 0;${p.decisionStatus === 'rejected' ? 'opacity:.65' : ''}">
        <div style="display:flex;justify-content:space-between;gap:8px"><b>${p.decisionStatus === 'rejected' ? '–' : `#${++rank}`} ${esc(p.title)}</b><b title="Composite score out of 100" style="white-space:nowrap">${esc(p.scores?.composite)} / 100</b></div>
        <div class="sm" style="margin:4px 0">Success <b>${esc(p.estimatedSuccessRatePct)}%</b> (estimate) · Revenue <b>${esc(money(p.revenueMidUsd))}/mo</b> (estimate) · Startup cost <b>${esc(money(p.startupCostUsd))}</b>${p.ongoingMonthlyCostUsd != null ? ` · Running <b>${esc(money(p.ongoingMonthlyCostUsd))}/mo</b>` : ''}</div>
        <div class="sm"><b style="color:#43d17a">Pass:</b> ${esc(p.successCriteria)}</div>
        <div class="sm"><b style="color:#ff8a8a">Fail:</b> ${esc(p.failureCriteria)}</div>
        ${p.nextActions?.length ? `<div class="sm muted">Next: ${p.nextActions.map(esc).join(' · ')}</div>` : ''}
        <div class="sm" style="margin:4px 0">${previewLink(reg, p.previewUrl)}</div>
        <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center">${DECIDE.map(([k, name]) => `<button type="button" class="btn sm ${p.decisionStatus === k ? 'primary' : ''}" data-decide="${k}" aria-pressed="${p.decisionStatus === k}">${name}</button>`).join('')}
          <span class="sm muted">${esc(String(p.decisionStatus).replace('_', ' '))}${p.decidedAt ? ` · ${esc(when(p.decidedAt))}` : ''}${p.onDevice ? ' · saved on this device only' : ''}</span></div>
      </div>`).join('')}`;
  }, { wide: true });
  view.box.addEventListener('click', async (e) => {
    const tab = e.target.closest('[data-sort]');
    if (tab) { sort = tab.dataset.sort; return view.draw(); }
    const btn = e.target.closest('[data-decide]');
    if (!btn) return;
    btn.disabled = true;
    const how = await reg.decide(btn.closest('[data-proposal]').dataset.proposal, btn.dataset.decide);
    toast(how === 'saved' ? 'Decision saved.' : how === 'device' ? 'Saved on this device only.' : 'Could not save the decision.', how === 'saved' ? 'ok' : how === 'device' ? 'warn' : 'err');
    view.draw();
  });
}

// ------------------------------------------------------------------ the other stations
const STATION_BODY = {
  prototypeLab(reg) {
    const w = reg.world;
    if (w.publicCopy) return `<p class="sm">${esc(w.counts.prototypesWorking)} working, ${esc(w.counts.prototypesBuilding)} building. The prototypes themselves are on the home PC.</p>`;
    return (w.prototypes || []).map((p) => `<div style="margin:10px 0"><b>${esc(p.title)}</b><div class="sm muted">${esc(p.status)} · ${esc(p.ticksSpent)} run(s) spent</div>
      ${p.verification ? `<div class="sm">${esc(p.verification)}</div>` : ''}${p.failureReason ? `<div class="sm">${esc(p.failureReason)}</div>` : ''}<div class="sm">${previewLink(reg, p.previewUrl)}</div></div>`).join('')
      || '<p class="muted sm">The bench is free. Prototypes are built only for ideas that AI can carry out, inside a sandbox.</p>';
  },
  opsTerminal(reg) {
    const p = reg.world.pipeline;
    return `<div class="mc-kv"><span>Last run</span><b>${esc(when(p.lastTickAt))}</b><span>Outcome</span><b>${esc(p.lastOutcome || '—')}</b>
      <span>Next hourly run</span><b>in about ${60 - new Date().getMinutes()} min</b><span>Latest build used</span><b>${p.usedCloud ? 'cloud' : 'local only'}</b><span>Data from</span><b>${esc(when(reg.world.updatedAt))}</b></div>
      <div class="mc-sub">Recent</div>${(reg.world.ticker || []).map((t) => `<div class="sm">${esc(t)}</div>`).join('') || '<p class="muted sm">Nothing yet.</p>'}`;
  },
  expansionTable(reg) {
    const { milestones: m, counts: c, expansionQueue: queue = [] } = reg.world;
    const rows = [
      [m.prototypeAnnexUnlocked, 'Prototyping Lab Annex', `needs 3 working prototypes (${c.prototypesWorking} now)`],
      [m.financeWarRoomUnlocked, 'Finance War Room', 'needs 10 ranked proposals'],
      [m.venturePodsUnlocked, 'Venture Pod', 'needs the first approved venture'],
    ];
    return `${rows.map(([done, name, note]) => `<div style="margin:8px 0"><b>${done ? '✓' : '○'} ${name}</b><div class="sm muted">${done ? 'Unlocked' : `Locked · ${esc(note)}`}</div></div>`).join('')}
      <div class="mc-sub">Queued additions</div>${queue.map((q) => `<div class="sm">${esc(q.title)} · ${esc(q.status)}</div>`).join('') || '<p class="muted sm">Nothing queued. New rooms are added only after a visual check.</p>'}`;
  },
};

export function showStation(id, reg) {
  const s = STATIONS.find((q) => q.id === id);
  if (!s) return;
  if (s.key === 'thinkFarm') return showIdeas(reg);
  if (s.key === 'proposalsDesk') return showProposals(reg);
  if (s.key === 'financeDesk') return showProposals(reg, { finance: true });
  liveModal(reg, s.title, (box) => { box.innerHTML = reg.world ? STATION_BODY[s.key](reg) : NO_DATA; });
}

// ------------------------------------------------------------------ hit testing
export function bizHit(world, inR, reg) {
  const p = { x: world.x - BIZ_OX, y: world.y - BIZ_OY };
  if (inR(p, BOARD)) return { kind: 'biz-ideas', tip: 'The Big Board: click to read the ideas' };
  const s = STATIONS.find((q) => inR(p, q));
  if (s) return { kind: 'biz-station', id: s.id, tip: `${s.title} · ${reg?.world?.stations?.[s.key]?.label || 'no data yet'}` };
  return null;
}

// ------------------------------------------------------------------ drawing
// kit: the pixel helpers from mission.js
function text(ctx, str, x, y, size, color, align = 'left', bold = true) {
  ctx.font = `${bold ? 'bold ' : ''}${size}px ${MONO}`; ctx.textBaseline = 'top'; ctx.textAlign = align;
  ctx.fillStyle = color; ctx.fillText(str, x, y); ctx.textAlign = 'left';
}
// break into at most `max` lines that fit `width`, ending with … when cut
function wrap(ctx, str, width, size, max) {
  ctx.font = `bold ${size}px ${MONO}`;
  const fits = (s) => ctx.measureText(s).width <= width;
  const lines = [];
  let rest = String(str || '').trim();
  while (rest && lines.length < max) {
    if (fits(rest)) { lines.push(rest); break; }
    let n = rest.length - 1;
    while (n > 1 && !fits(rest.slice(0, n))) n--;
    if (lines.length === max - 1) { while (n > 1 && !fits(`${rest.slice(0, n)}…`)) n--; lines.push(`${rest.slice(0, n).trimEnd()}…`); break; }
    const space = rest.lastIndexOf(' ', n);
    if (space > n * 0.4) n = space;
    lines.push(rest.slice(0, n).trimEnd()); rest = rest.slice(n).trimStart();
  }
  return lines;
}

// the lit walkway through both walls (world pixels); draw it after both rooms
export function drawWalkway(ctx, { px, label }, ss, now) {
  const x = 624, w = BIZ_OX + 16 - x, y = BIZ_OY + WALKWAY.y, h = WALKWAY.h;
  px(ctx, x, y, w, h, '#2a3045');
  const step = Math.floor(now / 300) % 3;
  for (let i = 0; i < 3; i++) px(ctx, x + 8 + i * 12, y + h / 2 - 3, 4, 6, i === step ? '#f2c14e' : '#7a6228'); // chasing floor lights
  for (const jy of [y - 4, y + h]) { px(ctx, x, jy, w, 4, ROOM.trim); px(ctx, x, jy, w, 1, 'rgba(255,255,255,.25)'); }
  ctx.font = `bold ${ss}px ${MONO}`;
  const to = 'BUSINESS ▸';
  label(ctx, x - ctx.measureText(to).width - 2, y - ss - 8, to, ROOM.trim, ss);
  label(ctx, x + w + 6, y - ss - 8, '◂ CALADAN', '#7cc4ff', ss);
}

export function drawBusiness(ctx, kit, { reg, now, ss, art, version }) {
  const { px, spr, label, roomArt, room } = kit;
  const picture = shellArt(version);
  ctx.save(); ctx.translate(BIZ_OX, BIZ_OY);
  if (picture) {
    ctx.imageSmoothingEnabled = true; ctx.drawImage(picture, ROOM.x, ROOM.y, ROOM.w, ROOM.h); ctx.imageSmoothingEnabled = false;
  } else placeholder();

  // Think Farm bay
  px(ctx, FARM.x, FARM.y, FARM.w, FARM.h, 'rgba(10,28,24,.55)');
  ctx.strokeStyle = FARM.color; ctx.lineWidth = 1.5; ctx.strokeRect(FARM.x, FARM.y, FARM.w, FARM.h);
  bigBoard(ctx, px, reg, now);
  label(ctx, FARM.x + 8, FARM.y + 7, 'THINK FARM', FARM.color, ss);
  text(ctx, 'RESEARCH ONLY · NO DECISIONS', FARM.x + FARM.w / 2, BOARD.y + BOARD.h + 15, 11, '#9fd8b8', 'center');

  for (const s of STATIONS) station(ctx, kit, s, reg.world?.stations?.[s.key], art, now);

  label(ctx, 12, 12, 'BUSINESS BUILDING', ROOM.trim, ss);
  ctx.restore();

  function placeholder() {
    (art ? roomArt : room)(ctx, ROOM);
    px(ctx, 0, 40, ROOM.w, ROOM.h - 40, 'rgba(5,8,16,.28)'); // dim the floor to the control-room tone
    // a walkway from the front door up the middle
    for (let y = 64; y < AIRLOCK.y; y += 16) { px(ctx, 312, y, 16, 15, '#222b42'); px(ctx, 319, y + 4, 2, 7, '#c9a24a66'); }
    spr(ctx, 'facilities', 'airlock', AIRLOCK.x + 4, AIRLOCK.y + 8, 56) || px(ctx, AIRLOCK.x + 4, AIRLOCK.y + 8, 56, 52, '#2b3550');
    spr(ctx, 'props', 'fern', 8, 424, 40);
    spr(ctx, 'props', 'fern', 592, 424, 40);
    spr(ctx, 'props', 'table', 64, 384, 52);
    spr(ctx, 'props', 'crate', 128, 396, 32);
    spr(ctx, 'facilities', 'coffee', 200, 388, 48);
  }
}

// tier 0 empty (dashed, dark desk) → 1 powered → 2 active (lit floor) → 3 upgraded (gold)
function station(ctx, { px, spr }, s, data, art, now) {
  const tier = data?.tier || 0, led = data?.led || 'off';
  px(ctx, s.x, s.y, s.w, s.h, 'rgba(6,9,16,.78)');
  if (tier >= 2) px(ctx, s.x + 14, s.y + 22, s.w - 28, 46, tier >= 3 ? 'rgba(242,193,78,.22)' : 'rgba(67,209,122,.18)');
  ctx.strokeStyle = tier >= 3 ? '#f2c14e' : tier ? '#c9a24a' : '#8c7a44'; ctx.lineWidth = tier >= 3 ? 2.5 : 1.5;
  if (!tier) ctx.setLineDash([6, 4]);
  ctx.strokeRect(s.x, s.y, s.w, s.h); ctx.setLineDash([]);
  if (art) { ctx.save(); ctx.globalAlpha = tier ? 1 : 0.4; spr(ctx, 'props', tier ? 'desk_on' : 'desk_off', s.x + 40, s.y + 21, 48); ctx.restore(); }
  else px(ctx, s.x + 40, s.y + 34, 48, 26, tier ? '#3b5170' : '#252c3d');
  if (tier >= 3 && art) spr(ctx, 'props', 'crate', s.x + 96, s.y + 44, 22);
  text(ctx, s.name, s.x + 8, s.y + 7, 12, '#f2e7bd');
  const blink = led === 'busy' && Math.floor(now / 400) % 2;
  px(ctx, s.x + s.w - 17, s.y + 8, 10, 10, '#05070c'); px(ctx, s.x + s.w - 16, s.y + 9, 8, 8, blink ? '#6b4d20' : LED[led] || LED.off);
  text(ctx, String(data?.label || 'no data').toUpperCase(), s.x + s.w / 2, s.y + 71, 10, data ? '#eef3ff' : '#8b97b3', 'center');
  for (let i = 0; i < 3; i++) px(ctx, s.x + s.w / 2 - 17 + i * 12, s.y + 85, 10, 4, i < tier ? '#f2c14e' : '#333b52');
}

// the wall board: a thin strip of counts, then one card per idea
function bigBoard(ctx, px, reg, now) {
  const b = BOARD;
  px(ctx, b.x - 6, b.y - 6, b.w + 12, b.h + 12, '#1b1410'); px(ctx, b.x - 5, b.y - 5, b.w + 10, b.h + 10, '#8a6634'); px(ctx, b.x - 5, b.y - 5, b.w + 10, 2, '#d9b36a');
  px(ctx, b.x, b.y, b.w, b.h, '#04101a');
  text(ctx, 'THE BIG BOARD', b.x + 8, b.y + 6, 12, '#7cffb2');
  const { list, from } = ideasOf(reg);
  if (!list) text(ctx, from === 'loading' ? 'READING…' : 'NOT CONNECTED', b.x + b.w / 2, b.y + 106, 15, '#ffb648', 'center');
  else {
    const done = list.filter((i) => i.researched).length;
    const pending = reg.world?.counts ? ` · ${reg.world.counts.proposalsPending} TO DECIDE` : '';
    text(ctx, `${list.length} ${list.length === 1 ? 'IDEA' : 'IDEAS'} · ${done} RESEARCHED${pending}`, b.x + 8, b.y + 22, 10, '#9fb0cc');
    px(ctx, b.x + 6, b.y + 35, b.w - 12, 1, '#7cffb244');
    if (!list.length) text(ctx, 'NO IDEAS YET', b.x + b.w / 2, b.y + 106, 13, '#9fb0cc', 'center');
    else cards(ctx, px, list);
  }
  if (Math.floor(now / 500) % 2) px(ctx, b.x + b.w - 12, b.y + 8, 4, 8, '#7cffb2');
  for (let y = b.y; y < b.y + b.h; y += 3) px(ctx, b.x, y, b.w, 1, 'rgba(0,0,0,.12)');
}

// up to 4 ideas get full-width cards; more go two across, newest first, with a "+N more" card past 8
function cards(ctx, px, list) {
  const b = BOARD, cols = list.length > 4 ? 2 : 1;
  const w = (b.w - 12 - (cols - 1) * 4) / cols, tall = 43, size = cols === 1 ? 11 : 10;
  const ordered = cols === 1 ? list : [...list].reverse();
  const shown = ordered.length > 8 ? ordered.slice(0, 7) : ordered;
  const spot = (n) => ({ x: b.x + 6 + (n % cols) * (w + 4), y: b.y + 40 + Math.floor(n / cols) * (tall + 2) });
  shown.forEach((idea, n) => {
    const { x, y } = spot(n);
    const [status, color] = ideaStatus(idea);
    px(ctx, x, y, w, tall, '#0f2233'); px(ctx, x, y, 3, tall, color);
    wrap(ctx, idea.title, w - 12, size, 2).forEach((line, k) => text(ctx, line, x + 8, y + 4 + k * (size + 2), size, '#eef3ff'));
    text(ctx, cols === 1 ? status : status.split(' · ')[0], x + 8, y + tall - 12, 9, color);
  });
  if (ordered.length > shown.length) {
    const { x, y } = spot(shown.length);
    px(ctx, x, y, w, tall, '#0f2233');
    text(ctx, `+${ordered.length - shown.length} MORE`, x + w / 2, y + 10, 11, '#7cffb2', 'center');
    text(ctx, 'CLICK TO READ', x + w / 2, y + 26, 9, '#9fb0cc', 'center');
  }
}
