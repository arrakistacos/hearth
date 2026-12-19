// The AI tab (v2): Local, Claude and Gemini working together on the home PC.
//   top:    VRAM and Claude / Gemini consumption; a Controls toggle opens the row with the Local vs. remote slider,
//           Solo, Uncensored (swaps Local's model, unload-first) and model + effort per agent
//   main:   the stage, switchable between Pipelines (the node-and-graph editor in hub-pipes.js, the default) and
//           Team (the three orbs, Three.js), and the live thinking panel
//   right:  Chat, Artifacts, Schedule and the Magic 8 Ball (can be hidden completely)
// Everything comes from the hub on the home PC (/api/hub/*); see C:\HearthAI\docs\AI-HUB-DESIGN.md there.
// The old Mission Control view is in archive/ai-v1/.
import { esc } from './util.js';
import { toast, modal, confirmBox } from './ui.js';
import { is3dModel, mountModelViewer, openViewerTab } from './viewer3d.js';
import { HubClient } from './hub-client.js';

const AG = ['local', 'claude', 'gemini'];
const NAME = { local: 'Local', claude: 'Claude', gemini: 'Gemini', user: 'You' };
const ROLE = {
  local: 'proxy & lead',
  claude: 'code & systems',
  gemini: 'code, systems & media',
};
const COLOR = { local: '#3ddc84', claude: '#f5c542', gemini: '#4f9bff' };
const STATE_LABEL = { offline: 'offline', idle: 'idle', thinking: 'thinking', working: 'working', waiting: 'waiting', stalled: 'stalled', recovering: 'recovering', error: 'error' };
const SWAP_BUSY = new Set(['unloading', 'loading']);
const MODE = { relay: 'Relay: Local only routes', coordinate: 'Coordinate', 'local-first': 'Local-first', solo: 'Solo: Local only' };
const ICON = {
  chat: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M3 4.5h14v9H8l-4 3v-3H3z" stroke-linejoin="round"/></svg>',
  art: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="3" y="3" width="6" height="6" rx="1"/><rect x="11" y="3" width="6" height="6" rx="1"/><rect x="3" y="11" width="6" height="6" rx="1"/><rect x="11" y="11" width="6" height="6" rx="1"/></svg>',
  sched: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="10" cy="10" r="7"/><path d="M10 6v4l2.8 1.8"/></svg>',
  ball: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="10" cy="10" r="7.5"/><circle cx="10" cy="8.6" r="3.4"/><path d="M8.6 9.8l1.4-2.6 1.4 2.6z" fill="currentColor" stroke="none"/></svg>',
  side: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="2.5" y="3.5" width="15" height="13" rx="2"/><path d="M12.5 3.5v13"/></svg>',
  stop: '<svg viewBox="0 0 20 20" width="14" height="14"><rect x="5" y="5" width="10" height="10" rx="1.5" fill="currentColor"/></svg>',
  send: '<svg viewBox="0 0 20 20" width="16" height="16" fill="currentColor"><path d="M3 10l14-6-5 14-2.5-5.5z"/></svg>',
  fresh: '<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M4 10a6 6 0 1 0 2-4.5M4 3v3.5h3.5" stroke-linecap="round"/></svg>',
  levers: '<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M4 5h12M4 10h12M4 15h12"/><circle cx="8" cy="5" r="1.6" fill="var(--bg2)"/><circle cx="13" cy="10" r="1.6" fill="var(--bg2)"/><circle cx="7" cy="15" r="1.6" fill="var(--bg2)"/></svg>',
  models: '<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M10 3.5L3 7.2l7 3.7 7-3.7z"/><path d="M3 10.6l7 3.7 7-3.7"/><path d="M3 13.8l7 3.7 7-3.7"/></svg>',
  gear: '<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="10" cy="10" r="2.6"/><path d="M10 2.5v2M10 15.5v2M2.5 10h2M15.5 10h2M4.7 4.7l1.4 1.4M13.9 13.9l1.4 1.4M4.7 15.3l1.4-1.4M13.9 6.1l1.4-1.4"/></svg>',
  clip: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M14.8 9.2l-5.6 5.6a3.2 3.2 0 0 1-4.5-4.5l6.4-6.4a2.1 2.1 0 0 1 3 3L7.8 13.2a1 1 0 0 1-1.5-1.5l5.4-5.4"/></svg>',
  file: '<svg viewBox="0 0 20 20" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M5 2.5h6.5L15 6v11.5H5z"/><path d="M11.5 2.5V6H15"/></svg>',
  video: '<svg viewBox="0 0 20 20" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><rect x="2.5" y="4.5" width="11" height="11" rx="1.5"/><path d="M13.5 8.5l4-2.5v8l-4-2.5z"/></svg>',
  audio: '<svg viewBox="0 0 20 20" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 8h3l4-3.5v11l-4-3.5h-3z"/><path d="M13.5 7.5a3.5 3.5 0 0 1 0 5M15.8 5.5a6.5 6.5 0 0 1 0 9"/></svg>',
  chev: '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6l4 4 4-4"/></svg>',
  lock: '<svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="4.5" y="9" width="11" height="8" rx="1.8"/><path d="M7 9V6.5a3 3 0 0 1 6 0V9"/></svg>',
  unlock: '<svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="4.5" y="9" width="11" height="8" rx="1.8"/><path d="M7 9V6.5a3 3 0 0 1 5.6-1.5"/></svg>',
};
const MAX_ATT_BYTES = 50 * 1024 * 1024;
const MAX_ATT_COUNT = 10;
const HEARTH_DRAG_MIME = 'application/x-hearth-attachment';
const ALLOWED_EXT = new Set([
  '.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.avif',
  '.mp4', '.webm', '.mov', '.m4v', '.mkv',
  '.mp3', '.wav', '.ogg', '.m4a',
  '.pdf', '.txt', '.md', '.log', '.csv', '.json', '.xml', '.yaml', '.yml', '.rtf',
  '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx',
  '.glb',
]);
const ACCEPT = 'image/*,video/*,audio/*,.glb,.pdf,.txt,.md,.log,.csv,.json,.xml,.yaml,.yml,.rtf,.doc,.docx,.xls,.xlsx,.ppt,.pptx';
const extOf = (name) => { const m = /(\.[a-z0-9]+)$/i.exec(String(name || '')); return m ? m[1].toLowerCase() : ''; };
const kindOfFile = (name, mime) => {
  const m = String(mime || '').toLowerCase(); const e = extOf(name);
  if (m.startsWith('image/') || ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.avif'].includes(e)) return 'image';
  if (m.startsWith('video/') || ['.mp4', '.webm', '.mov', '.m4v', '.mkv'].includes(e)) return 'video';
  if (m.startsWith('audio/') || ['.mp3', '.wav', '.ogg', '.m4a'].includes(e)) return 'audio';
  if (is3dModel(name, mime)) return '3d';
  return 'file';
};
const get = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const put = (k, v) => { try { localStorage.setItem(k, v); } catch { /* fine */ } };
const pct = (x) => (x == null ? '—' : `${Math.round(x * 100)}%`);
const until = (t) => { if (!t) return ''; const m = Math.max(0, Math.round((t - Date.now()) / 60000)); return m < 60 ? `${m} min` : m < 2880 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} days`; };
const time = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const size = (n) => (n == null ? '' : n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1048576).toFixed(1)} MB`);
const BALL_KEY = 'hearth:hub8ball'; const BALL_MAX = 12;
const BALL_HINT = 'Ask a yes-or-no question (you can attach a picture). A fast Claude or Gemini model researches real data, Local\'s model turns it into numbers, Google TimesFM forecasts them, and the odds come from that forecast.';
const BALL_SRC = { dataset: 'Dataset:', research: 'Research:', image: 'Picture:', knowledge: 'Known figures:', estimate: 'Estimate:' };
// pictures Gemini can read for the 8 Ball (matches the gateway's check)
const BALL_IMG_MAX = 10 * 1024 * 1024; const BALL_IMG_RX = /^image\/(png|jpeg|webp|gif)$/i; const BALL_IMG_EXT = /\.(png|jpe?g|webp|gif)$/i;
const BALL_PHRASES = { certain: ['It is certain', 'It is decidedly so', 'Without a doubt', 'Yes definitely', 'You may rely on it'], likely: ['As I see it, yes', 'Most likely', 'Outlook good', 'Yes', 'Signs point to yes'], hazy: ['Reply hazy, try again', 'Ask again later', 'Better not tell you now', 'Cannot predict now', 'Concentrate and ask again'], unlikely: ['Outlook not so good', 'Very doubtful', 'My sources say no'], no: ["Don't count on it", 'My reply is no'] };
const ballBand = (p) => (p >= 85 ? 'certain' : p >= 60 ? 'likely' : p >= 41 ? 'hazy' : p >= 16 ? 'unlikely' : 'no');
const ballColor = (p) => `hsl(${Math.round(Math.max(0, Math.min(100, p)) * 1.2)} 70% 48%)`; // red -> amber -> green
const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAY_FULL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const fmtClock = (hhmm) => {
  const [h, m] = String(hhmm || '00:00').split(':').map(Number);
  const d = new Date(2000, 0, 1, h || 0, m || 0);
  return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
};
const fmtNextRun = (ts) => {
  if (!ts) return '';
  const d = new Date(ts);
  const now = new Date();
  const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  const tom = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const day = sameDay(d, now) ? 'Today' : sameDay(d, tom) ? 'Tomorrow' : DAY_SHORT[d.getDay()];
  return `${day} ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
};
const fmtDays = (repeat, days = []) => {
  if (!repeat) return 'Once';
  const s = [...new Set(days)].sort((a, b) => a - b);
  if (s.length === 7) return 'Every day';
  if (s.join(',') === '1,2,3,4,5') return 'Weekdays';
  if (s.join(',') === '0,6') return 'Weekends';
  return s.map((d) => DAY_SHORT[d]).filter(Boolean).join(', ');
};

// markdown, escaped first so model output can't inject HTML
function inline(s) {
  const codes = [];
  let t = esc(s).replace(/`([^`\n]+)`/g, (_, c) => { codes.push(c); return `\u0000${codes.length - 1}\u0000`; });
  t = t.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, l, u) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${l}</a>`)
    .replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, (_, p, u) => `${p}<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`)
    .replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>').replace(/(^|[^*\w])\*([^*\n]+)\*(?!\w)/g, '$1<i>$2</i>');
  return t.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[i]}</code>`);
}
export function md(src) {
  return String(src || '').split('```').map((part, i) => {
    if (i % 2) { const nl = part.indexOf('\n'); const lang = nl > 0 ? part.slice(0, nl).trim() : ''; return `<pre class="hub-code"${lang ? ` data-lang="${esc(lang)}"` : ''}><code>${esc(nl >= 0 ? part.slice(nl + 1) : part)}</code></pre>`; }
    const out = []; const lines = part.split('\n'); let list = null;
    const flush = () => { if (list) { out.push(`<${list.t}>${list.items.map((x) => `<li>${inline(x)}</li>`).join('')}</${list.t}>`); list = null; } };
    for (const l of lines) {
      let m;
      if (!l.trim()) { flush(); continue; }
      if ((m = /^(#{1,6})\s+(.*)$/.exec(l))) { flush(); out.push(`<h4>${inline(m[2])}</h4>`); continue; }
      if ((m = /^\s*([-*+]|\d+[.)])\s+(.*)$/.exec(l))) { const t = /\d/.test(m[1]) ? 'ol' : 'ul'; if (!list || list.t !== t) { flush(); list = { t, items: [] }; } list.items.push(m[2]); continue; }
      if ((m = /^\s*>\s?(.*)$/.exec(l))) { flush(); out.push(`<blockquote>${inline(m[1])}</blockquote>`); continue; }
      flush(); out.push(`<p>${inline(l)}</p>`);
    }
    flush(); return out.join('');
  }).join('');
}

export class AIHubView {
  constructor(app, el) {
    this.app = app; this.el = el; this.client = new HubClient(app);
    this.visible = false; this.built = false; this.stream = null; this.orbs = null;
    this.s = { agents: {}, settings: null, catalog: null, messages: [], tasks: new Map(), artifacts: [], attachments: [], schedules: [], metrics: null, mode: 'coordinate', seq: 0 };
    this.sideOpen = get('hearth:hubSide') !== 'closed';
    this.thinkOpen = get('hearth:hubThink') !== 'closed';
    this.ctlOpen = get('hearth:hubCtl') === 'open'; // the controls row starts hidden
    // the main stage: the Pipelines node editor (default) or the Team orbs
    this.stage = get('hearth:hubStage') === 'team' ? 'team' : 'pipes';
    this.pipes = null; this.pipesLoading = null;
    this.swapT0 = 0; this.swapTimer = null;
    const savedPane = get('hearth:hubPane');
    this.pane = ['chat', 'art', 'sched', 'ball'].includes(savedPane) ? savedPane : 'chat';
    this.ball = { busy: false, cur: null, img: null, hist: (() => { try { return JSON.parse(get(BALL_KEY) || '[]').slice(0, BALL_MAX); } catch { return []; } })() };
    this.schedEditing = null; // null | 'new' | scheduleId
    this.schedSaving = false;
    this.thinkFilter = 'all'; this.artFilter = 'all';
    this.blobs = new Map(); // artifact id or file:<path> -> blob: URL promise
    this.pending = []; // queued attachments before send: { id, file, name, size, mime, kind, previewUrl, uploaded }
    this.sending = false;
    this.uploadStatus = '';
    this.lastSeg = null;
  }
  // main.js (the home PC panel) uses these two
  get url() { return this.client.url; }
  api(path, opts) { return this.client.api(path, opts); }

  // ------------------------------------------------------------ shell
  show() {
    this.visible = true;
    if (!this.app.fb) { this.el.innerHTML = '<div class="hub-empty"><p>AI needs Hearth\'s Google sign-in, so it isn\'t available in local mode.</p></div>'; return; }
    if (!this.url) { this.setup(); return; }
    if (!this.built) this.build();
    if (this.stage === 'team') this.orbs?.start();
    this.paintStage();
    this.load();
  }
  hide() { this.visible = false; clearInterval(this.swapTimer); this.swapTimer = null; this.orbs?.stop(); this.pipes?.hide(); this.stream?.stop(); this.stream = null; }

  // ------------------------------------------------------------ stage: Pipelines (node editor) or Team (orbs)
  setStage(stage) {
    this.stage = stage === 'team' ? 'team' : 'pipes'; put('hearth:hubStage', this.stage);
    this.paintStage();
  }
  paintStage() {
    if (!this.$) return;
    const pipes = this.stage === 'pipes';
    for (const b of this.el.querySelectorAll('[data-stage]')) b.setAttribute('aria-pressed', String(b.dataset.stage === this.stage));
    this.$.root.classList.toggle('stage-pipes', pipes);
    this.$.pipes.classList.toggle('hidden', !pipes);
    if (pipes) {
      this.orbs?.stop();
      this.loadPipes().then((p) => { if (p && this.visible && this.stage === 'pipes') p.show(); });
    } else {
      this.pipes?.hide();
      if (this.visible) { this.orbs?.start(); requestAnimationFrame(() => this.orbs?.resize()); }
    }
  }
  // the editor loads on demand: without it (an old cached file, no network) the rest of the tab still works
  loadPipes() {
    if (this.pipes) return Promise.resolve(this.pipes);
    this.pipesLoading ||= import('./hub-pipes.js').then((m) => {
      this.pipes = new m.PipeEditor(this.$.pipes, { client: this.client, settings: () => this.s.settings || {} });
      if (this.s.pipelineRun) this.pipes.onRun(this.s.pipelineRun);
      return this.pipes;
    }).catch((e) => { console.warn('pipelines unavailable:', e?.message || e); this.$.pipes.innerHTML = `<div class="hub-empty"><p>The pipeline editor could not load (${esc(e?.message || 'unknown error')}). Reload the page.</p></div>`; return null; });
    return this.pipesLoading;
  }

  setup(err = '') {
    this.built = false; this.stream?.stop(); this.stream = null; this.clearPending();
    this.el.innerHTML = `<div class="hub-empty"><h2>Connect to the home PC</h2>
      <p class="muted">The AI tab talks to the Hearth AI gateway on the home PC, over Tailscale.</p>
      <form class="hub-setup"><input name="url" placeholder="https://home-pc.your-tailnet.ts.net" value="${esc(this.url)}" autocomplete="off" spellcheck="false"><button class="btn primary">Connect</button></form>
      ${err ? `<p class="neg sm">${esc(err)}</p>` : ''}</div>`;
    this.el.querySelector('form').onsubmit = (e) => { e.preventDefault(); this.client.url = e.target.url.value; if (this.url) { this.built = false; this.show(); } };
  }

  build() {
    this.built = true;
    const dualMeter = (id) => `<div class="hub-meter hub-meter-dual" data-m="${id}"><span class="k"><b class="dot" style="--c:${COLOR[id]}"></b>${NAME[id]}</span><span class="hub-meter-bars"><span class="hub-bar-row" data-w="five"><span class="wl">5h</span><span class="bar"><i></i></span><span class="v">—</span></span><span class="hub-bar-row" data-w="week"><span class="wl">wk</span><span class="bar"><i></i></span><span class="v">—</span></span></span></div>`;
    this.el.innerHTML = `<div class="hub${this.sideOpen ? '' : ' side-closed'}${this.thinkOpen ? '' : ' think-closed'}${this.ctlOpen ? '' : ' ctl-closed'}">
      <header class="hub-top">
        <div class="hub-meters">
          <div class="hub-meter" data-m="vram"><span class="k">VRAM</span><span class="bar"><i></i></span><span class="v">—</span></div>
          ${dualMeter('claude')}
          ${dualMeter('gemini')}
        </div>
        <div class="hub-acts">
          <span class="hub-conn" title="Connection to the home PC"></span>
          <button type="button" class="icon-btn hub-stop-btn" data-act="stop" title="Stop everything" aria-label="Stop everything">${ICON.stop}</button>
          <span class="hub-flags" aria-live="polite"></span>
          <button type="button" class="hub-lock-btn" data-act="local-lock" aria-pressed="false" aria-label="Local AI locked (read-only). Click to unlock filesystem editing, writing, and execution." title="Local AI is LOCKED (read-only). Click to unlock filesystem editing, writing, and command execution for Local.">${ICON.lock}<span>Locked</span></button>
          <button type="button" class="hub-ctl-toggle" data-act="controls" aria-expanded="${this.ctlOpen ? 'true' : 'false'}" title="${this.ctlOpen ? 'Hide controls' : 'Show controls (mode slider, Solo, Uncensored, models, settings)'}">${ICON.levers}<span>Controls</span>${ICON.chev}</button>
          <button type="button" class="icon-btn" data-act="side" title="Show or hide the side pane" aria-label="Show or hide the side pane">${ICON.side}</button>
        </div>
        <div class="hub-ctl">
          <label class="hub-share" title="How much Local does itself versus routing work to Claude and Gemini">
            <span class="k">Remote</span><input type="range" min="0" max="100" step="5" data-share><span class="k">Local</span><output data-share-out></output>
          </label>
          <span class="hub-modes">
            <button type="button" class="hub-solo-btn" data-act="solo" aria-pressed="false" title="Solo mode (manual only): Local works on its own with other local models — no Claude or Gemini calls (file editing follows the top-bar lock/unlock toggle)">Solo</button>
            <button type="button" class="hub-solo-btn hub-unc-btn" data-act="uncensored" aria-pressed="false" disabled title="Checking the local models…">Uncensored</button>
          </span>
          <div class="hub-levers">${AG.map((a) => `<div class="hub-lever" data-agent="${a}" title="${NAME[a]}: ${ROLE[a]}"><b class="dot" style="--c:${COLOR[a]}"></b><select data-model="${a}" aria-label="${NAME[a]} model"></select><select data-effort="${a}" aria-label="${NAME[a]} effort"></select></div>`).join('')}</div>
          <span class="hub-ctl-acts">
            <button class="icon-btn hub-lv-btn" data-act="levers" title="Models and effort">${ICON.models}</button>
            <button class="icon-btn" data-act="reset" title="New conversation">${ICON.fresh}</button>
            <button class="icon-btn" data-act="setup" title="Home PC address">${ICON.gear}</button>
          </span>
        </div>
      </header>
      <div class="hub-body">
        <main class="hub-main">
          <div class="hub-stage"><div class="hub-stage-tabs" role="group" aria-label="Main view"><button type="button" data-stage="pipes" aria-pressed="false" title="Pipelines: link AI models, tools and agents into a graph and run it">Pipelines</button><button type="button" data-stage="team" aria-pressed="false" title="Team: Local, Claude and Gemini as live orbs">Team${AG.map((a) => `<i class="hub-team-dot" data-team-dot="${a}" style="--c:${COLOR[a]}"></i>`).join('')}</button></div><div class="pipes hidden"></div><canvas></canvas><div class="hub-labels">${AG.map((a) => `<div class="hub-label" data-label="${a}" style="--c:${COLOR[a]}"><b>${NAME[a]}</b><span class="st">idle</span><span class="dt">${ROLE[a]}</span></div>`).join('')}</div>
            <div class="hub-fallback hidden">${AG.map((a) => `<div class="hub-fb" data-fb="${a}" style="--c:${COLOR[a]}"><i></i><b>${NAME[a]}</b><span class="st"></span></div>`).join('')}</div></div>
          <section class="hub-think">
            <div class="hub-think-h"><b>Thinking</b>
              <span class="hub-chips">${['all', ...AG].map((a) => `<button type="button" data-tf="${a}"${a !== 'all' ? ` style="--c:${COLOR[a]}"` : ''}>${a === 'all' ? 'All' : NAME[a]}</button>`).join('')}</span>
              <span class="hub-sp"></span><button type="button" class="linkbtn" data-act="think-clear">Clear</button>
              <button type="button" class="hub-think-toggle" data-act="think-toggle" aria-expanded="${this.thinkOpen ? 'true' : 'false'}" title="${this.thinkOpen ? 'Hide thinking pane' : 'Show thinking pane'}">${ICON.chev}<span>${this.thinkOpen ? 'Hide' : 'Show'}</span></button></div>
            <div class="hub-think-log" tabindex="0"><p class="muted sm hub-think-empty">When an agent works, its reasoning and steps stream here.</p></div>
          </section>
          <form class="hub-quick hub-comp"><div class="hub-att-bar"></div><div class="hub-comp-row"><button type="button" class="icon-btn hub-att-btn" data-act="attach" title="Attach files (images, video, documents)">${ICON.clip}</button><textarea rows="1" placeholder="Message the team…"></textarea><button type="submit" class="btn primary" title="Send">${ICON.send}</button></div></form>
        </main>
        <aside class="hub-side">
          <nav class="hub-tabs">
            <button type="button" data-pane="chat" title="Chat">${ICON.chat}<span>Chat</span></button>
            <button type="button" data-pane="art" title="Artifacts">${ICON.art}<span>Artifacts</span><span class="hub-count" data-count="art"></span></button>
            <button type="button" data-pane="sched" title="Scheduled prompts">${ICON.sched}<span>Schedule</span><span class="hub-count" data-count="sched"></span></button>
            <button type="button" data-pane="ball" title="Magic 8 Ball: ask the local model a yes-or-no question">${ICON.ball}<span>8 Ball</span></button>
          </nav>
          <div class="hub-pane hub-chat"><div class="hub-msgs"></div></div>
          <div class="hub-pane hub-art"><div class="hub-chips hub-art-f">${['all', 'attachments', 'image', 'file', 'code', 'link'].map((k) => `<button data-af="${k}">${{ all: 'All', attachments: 'Attachments', image: 'Pictures', file: 'Files', code: 'Code', link: 'Links' }[k]}</button>`).join('')}</div><div class="hub-art-list"></div></div>
          <div class="hub-pane hub-sched">
            <div class="hub-sched-h">
              <span class="muted sm">Automatic prompts</span>
              <button type="button" class="btn sm primary" data-act="sched-new">+ New</button>
            </div>
            <form class="hub-sched-form hidden" novalidate>
              <div class="hub-sched-form-h"><b data-sched-title>New schedule</b></div>
              <label class="hub-sched-field"><span>Model</span><select name="model" required></select></label>
              <label class="hub-sched-field"><span>Prompt</span><textarea name="prompt" rows="3" placeholder="Prompt to send automatically…" required></textarea></label>
              <div class="hub-sched-row">
                <label class="hub-sched-field hub-sched-time"><span>Time</span><input type="time" name="time" required></label>
                <label class="hub-sched-rep"><input type="checkbox" name="repeat"><span>Repeat</span></label>
              </div>
              <div class="hub-sched-days-wrap hidden">
                <div class="hub-sched-days-h">
                  <span class="muted sm">Days</span>
                  <span class="hub-sched-presets">
                    <button type="button" class="linkbtn" data-act="sched-days" data-preset="all">Every day</button>
                    <button type="button" class="linkbtn" data-act="sched-days" data-preset="weekdays">Weekdays</button>
                    <button type="button" class="linkbtn" data-act="sched-days" data-preset="weekends">Weekends</button>
                  </span>
                </div>
                <div class="hub-sched-days">${DAY_SHORT.map((lbl, i) => `<label class="hub-day-pill" title="${DAY_FULL[i]}"><input type="checkbox" name="days" value="${i}"><span>${lbl}</span></label>`).join('')}</div>
              </div>
              <div class="hub-sched-form-acts">
                <button type="button" class="btn sm" data-act="sched-cancel">Cancel</button>
                <button type="submit" class="btn sm primary" data-sched-save>Save schedule</button>
              </div>
            </form>
            <div class="hub-sched-list"></div>
          </div>
          <div class="hub-pane hub-ball">
            <div class="hub-ball-split">
            <div class="hub-ball-stage" aria-label="Current answer">
              <div class="hub-8ball" data-ball-state="idle" aria-live="polite"><div class="hub-8ball-win"><span class="hub-8ball-eight">8</span><div class="hub-8ball-tri"><span data-ball-phrase></span></div></div></div>
              <div class="hub-ball-read hidden">
                <div class="hub-ball-pct"><b data-ball-pct>—</b><span class="muted sm">likely</span></div>
                <div class="hub-ball-gauge" role="meter" aria-valuemin="0" aria-valuemax="100" aria-label="Likelihood"><i></i></div>
                <div class="hub-ball-scale muted"><span>No</span><span>Maybe</span><span>Yes</span></div>
                <p class="hub-ball-q"></p>
                <p class="hub-ball-why muted sm"></p>
                <p class="hub-ball-fc muted sm hidden"></p>
                <p class="hub-ball-src sm hidden"></p>
                <p class="hub-ball-note sm hidden"></p>
              </div>
              <p class="hub-ball-hint muted sm">${BALL_HINT}</p>
            </div>
            <div class="hub-ball-hist" aria-label="Previous questions"></div>
            </div>
            <form class="hub-ball-form"><div class="hub-att-bar hub-ball-att"></div><div class="hub-comp-row"><button type="button" class="icon-btn hub-att-btn" data-act="ball-attach" title="Attach a picture (Gemini describes it for the 8 Ball)" aria-label="Attach a picture">${ICON.clip}</button><textarea rows="2" maxlength="500" placeholder="Ask the Magic 8 Ball…" aria-label="Your question"></textarea><button type="submit" class="btn primary" title="Shake the 8 Ball">Shake</button></div><input type="file" class="hidden" data-ball-file accept="image/png,image/jpeg,image/webp,image/gif"></form>
          </div>
          <form class="hub-comp"><div class="hub-att-bar"></div><div class="hub-comp-row"><button type="button" class="icon-btn hub-att-btn" data-act="attach" title="Attach files (images, video, documents)">${ICON.clip}</button><textarea rows="2" placeholder="Message the team…"></textarea><button type="submit" class="btn primary" title="Send">${ICON.send}</button></div></form>
        </aside>
      </div><input type="file" class="hidden" data-file-input multiple accept="${ACCEPT}"></div>`;
    const q = (s) => this.el.querySelector(s);
    this.$ = { root: q('.hub'), msgs: q('.hub-msgs'), think: q('.hub-think-log'), thinkToggle: q('[data-act="think-toggle"]'), art: q('.hub-art-list'), schedList: q('.hub-sched-list'), schedForm: q('.hub-sched-form'), schedDaysWrap: q('.hub-sched-days-wrap'), schedNewBtn: q('[data-act="sched-new"]'), ball: q('.hub-8ball'), ballStage: q('.hub-ball-stage'), ballRead: q('.hub-ball-read'), ballHint: q('.hub-ball-hint'), ballHist: q('.hub-ball-hist'), ballForm: q('.hub-ball-form'), ballAtt: q('.hub-ball-att'), ballFile: q('[data-ball-file]'), sideComp: q('.hub-side > .hub-comp'), share: q('[data-share]'), shareOut: q('[data-share-out]'), soloBtn: q('[data-act="solo"]'), uncBtn: q('[data-act="uncensored"]'), lockBtn: q('[data-act="local-lock"]'), ctlToggle: q('[data-act="controls"]'), flags: q('.hub-flags'), conn: q('.hub-conn'), canvas: q('.hub-stage > canvas'), labels: q('.hub-labels'), fileInput: q('[data-file-input]'), pipes: q('.hub-stage > .pipes') };
    this.paintPane(); this.paintThinkFilter(); this.paintArtFilter(); this.paintPending(); this.paintSchedules(); this.paintBall();
    this.el.addEventListener('click', (e) => this.click(e));
    this.el.addEventListener('change', (e) => this.change(e));
    this.el.addEventListener('submit', (e) => {
      e.preventDefault();
      if (e.target.matches('.hub-sched-form')) return this.saveSchedule(e.target);
      if (e.target.matches('.hub-ball-form')) return this.askBall(e.target.querySelector('textarea'));
      if (e.target.matches('.hub-comp')) return this.send(e.target.querySelector('textarea'));
    });
    this.el.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
      if (e.target.matches('.hub-comp textarea')) { e.preventDefault(); this.send(e.target); }
      else if (e.target.matches('.hub-ball-form textarea')) { e.preventDefault(); this.askBall(e.target); }
    });
    this.el.addEventListener('input', (e) => { if (e.target.matches('.hub-comp textarea')) { const t = e.target; t.style.height = 'auto'; t.style.height = `${Math.min(t.scrollHeight, 180)}px`; } if (e.target === this.$.share) this.paintShare(Number(e.target.value)); });
    this.el.addEventListener('paste', (e) => {
      const ball = e.target.matches('.hub-ball-form textarea');
      if (!ball && !e.target.matches('.hub-comp textarea')) return;
      const files = [...(e.clipboardData?.files || [])];
      if (files.length) { e.preventDefault(); if (ball) this.setBallImage(files[0]); else this.addFiles(files); }
    });
    // the 8 Ball pane takes one dropped picture
    const ballPane = this.el.querySelector('.hub-ball');
    if (ballPane) {
      ballPane.addEventListener('dragover', (e) => { if (e.dataTransfer?.types?.includes('Files')) { e.preventDefault(); ballPane.classList.add('drag-over'); } });
      ballPane.addEventListener('dragleave', (e) => { if (!ballPane.contains(e.relatedTarget)) ballPane.classList.remove('drag-over'); });
      ballPane.addEventListener('drop', (e) => {
        ballPane.classList.remove('drag-over');
        if (e.dataTransfer?.files?.length) { e.preventDefault(); this.setBallImage(e.dataTransfer.files[0]); }
      });
    }
    for (const dropZone of this.el.querySelectorAll('.hub-comp, .hub-chat')) {
      dropZone.addEventListener('dragover', (e) => { if (e.dataTransfer?.types?.includes('Files')) { e.preventDefault(); dropZone.classList.add('drag-over'); } });
      dropZone.addEventListener('dragleave', (e) => { if (!dropZone.contains(e.relatedTarget)) dropZone.classList.remove('drag-over'); });
      dropZone.addEventListener('drop', (e) => {
        dropZone.classList.remove('drag-over');
        if (e.dataTransfer?.files?.length) { e.preventDefault(); this.addFiles(e.dataTransfer.files); }
      });
    }
    // side-panel artifacts and attachments can be dragged onto the Pipelines canvas as input nodes
    this.el.addEventListener('dragstart', (e) => {
      const item = e.target.closest?.('[data-drag-kind]');
      if (!item) return;
      const payload = this.dragPayloadFor(item);
      if (!payload) return;
      window.__hearthDrag = payload;
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'copy';
        e.dataTransfer.setData(HEARTH_DRAG_MIME, JSON.stringify(payload));
        e.dataTransfer.setData('text/plain', payload.name || 'attachment');
      }
      item.classList.add('hub-dragging');
    });
    this.el.addEventListener('dragend', () => {
      window.__hearthDrag = null;
      for (const x of this.el.querySelectorAll('.hub-dragging')) x.classList.remove('hub-dragging');
    });
    for (const box of [this.$.msgs, this.$.think]) box.addEventListener('scroll', () => { box._pinned = box.scrollHeight - box.scrollTop - box.clientHeight < 60; });
    this.$.msgs._pinned = true; this.$.think._pinned = true;
    // the orbs load on their own: without WebGL (or if the file can't be fetched) the tab still works
    import('./hub-orbs.js').then((m) => {
      try {
        this.orbs = m.createOrbs(this.$.canvas, {
          onPick: (id) => {
            this.thinkFilter = id || 'all';
            this.paintThinkFilter();
          },
        });
        this.orbs.onFrame = () => this.placeLabels();
        for (const a of AG) this.orbs.setState(a, this.s.agents[a]?.state || 'idle');
        if (this.visible && this.stage === 'team') this.orbs.start();
      } catch (e) { this.fallback(e); }
    }).catch((e) => this.fallback(e));
  }
  fallback(e) {
    console.warn('orbs unavailable:', e?.message || e);
    this.$.canvas.classList.add('hidden'); this.$.labels.classList.add('hidden');
    this.el.querySelector('.hub-fallback').classList.remove('hidden'); this.paintAgents();
  }
  placeLabels() {
    if (!this.orbs) return;
    for (const a of AG) {
      const el = this.$.labels.querySelector(`[data-label="${a}"]`); if (!el) continue;
      const s = this.orbs.screen(a);
      el.style.transform = `translate(${Math.round(s.x)}px, ${Math.round(s.y + s.r * 0.98)}px) translateX(-50%)`;
    }
  }

  // ------------------------------------------------------------ data
  async load() {
    this.paintConn('connecting');
    let st;
    try { st = await this.client.hub('/state'); } catch (e) {
      this.paintConn('off', e.message);
      if (e.status === 404) { this.$.msgs.innerHTML = `<p class="hub-note">The home PC's gateway doesn't have the AI hub yet (it answered 404). Restart the Hearth AI gateway there.</p>`; return; }
      clearTimeout(this._retry); this._retry = setTimeout(() => { if (this.visible) this.load(); }, 8000); return;
    }
    this.s.agents = st.agents; this.s.settings = st.settings; this.s.catalog = st.catalog; this.s.messages = st.messages.map((e) => e.msg || e).filter((m) => m && m.id);
    this.s.tasks = new Map(st.tasks.map((t) => [t.id, t])); this.s.artifacts = st.artifacts; this.s.attachments = st.attachments || []; this.s.schedules = st.schedules || []; this.s.metrics = st.metrics; this.s.mode = st.mode; this.s.seq = st.seq;
    this.setLocalModel(st.localModel || null, false);
    if (st.pipelineRun) { this.s.pipelineRun = st.pipelineRun; this.pipes?.onRun(st.pipelineRun); }
    this.paintLevers(); this.paintShare(); this.paintLock(); this.paintMetrics(); this.paintAgents(); this.paintMessages(); this.paintArtifacts(); this.paintSchedules(); this.paintComposer();
    this.stream?.stop();
    this.stream = this.client.stream(st.seq, {
      onEvent: (ev) => this.onEvent(ev),
      onReload: () => { this.stream?.stop(); this.stream = null; this.load(); },
      onStatus: (s, d) => this.paintConn(s, d),
    });
  }
  onEvent(ev) {
    switch (ev.type) {
      case 'msg': {
        const m = ev.msg; if (this.s.messages.some((x) => x.id === m.id)) return;
        this.s.messages.push(m); this.appendMessage(m);
        if (m.to && m.from !== 'user' && m.to !== 'user' && AG.includes(m.to)) this.orbs?.beam(m.from, m.to);
        else if (m.from === 'user') this.orbs?.beam('local', 'local');
        else if (AG.includes(m.from) && m.from !== 'local' && m.to === 'local') this.orbs?.beam(m.from, 'local');
        this.paintComposer(); break;
      }
      case 'agent': this.s.agents[ev.agent.id] = { ...this.s.agents[ev.agent.id], ...ev.agent }; this.paintAgents(); break;
      case 'think': this.addThink(ev); break;
      case 'tool': this.addTool(ev); break;
      case 'guard': this.addGuard(ev.guard); break;
      case 'task': this.s.tasks.set(ev.task.id, ev.task); this.paintComposer(); break;
      case 'artifact': clearTimeout(this._art); this._art = setTimeout(() => this.reloadArtifacts(), 400); break;
      case 'settings': this.s.settings = ev.settings; this.s.mode = ev.mode; this.paintLevers(); this.paintShare(); this.paintLock(); this.paintAgents(); this.paintComposer(); break;
      case 'metrics': this.s.metrics = ev.metrics; this.paintMetrics(); break;
      case 'localModel': this.setLocalModel(ev.localModel, true); break;
      case 'schedules': this.s.schedules = ev.schedules || []; this.paintSchedules(); break;
      case 'round': if (ev.round?.reset) { this.s.messages = []; this.paintMessages(); } break;
      case 'pipeline': this.s.pipelineRun = ev.run; this.pipes?.onRun(ev.run); break;
      case 'pipelines': if (this.pipes?.opened) this.pipes.loadList(); break;
      case 'capabilities': if (this.pipes?.inv) this.pipes.loadInventory(); break;
      default: break;
    }
  }
  async reloadArtifacts() {
    try {
      const [arts, atts] = await Promise.all([
        this.client.hub('/artifacts'),
        this.client.hub('/attachments').catch(() => null),
      ]);
      this.s.artifacts = arts.artifacts;
      if (atts?.attachments) this.s.attachments = atts.attachments;
      this.paintArtifacts();
    } catch { /* next time */ }
  }

  // ------------------------------------------------------------ actions
  addFiles(fileList) {
    const files = [...(fileList || [])];
    if (!files.length) return;
    for (const file of files) {
      if (this.pending.length >= MAX_ATT_COUNT) { toast(`At most ${MAX_ATT_COUNT} attachments per message.`, 'bad'); break; }
      if (!file.size) { toast(`${file.name || 'File'} is empty.`, 'bad'); continue; }
      if (file.size > MAX_ATT_BYTES) { toast(`${file.name || 'File'} is too large (50 MB max).`, 'bad'); continue; }
      const ext = extOf(file.name);
      const mimeOk = /^(image\/(png|jpeg|webp|gif|bmp|avif)|video\/(mp4|webm|quicktime|x-m4v|x-matroska)|audio\/(mpeg|wav|ogg|mp4)|application\/pdf|text\/(plain|markdown|csv)|application\/json)$/i.test(file.type || '');
      if (ext ? !ALLOWED_EXT.has(ext) : !mimeOk) {
        toast(`${file.name || 'File'}: unsupported file type. Use images, video, audio, PDF, Office docs, or text files.`, 'bad');
        continue;
      }
      const kind = kindOfFile(file.name, file.type);
      const id = `att-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
      const previewUrl = kind === 'image' ? URL.createObjectURL(file) : null;
      this.pending.push({ id, file, name: file.name || 'attachment', size: file.size, mime: file.type || '', kind, previewUrl, uploaded: null });
    }
    this.paintPending();
  }
  removePending(id) {
    const idx = this.pending.findIndex((p) => p.id === id);
    if (idx < 0) return;
    const [item] = this.pending.splice(idx, 1);
    if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
    this.paintPending();
  }
  clearPending() {
    for (const p of this.pending) if (p.previewUrl) URL.revokeObjectURL(p.previewUrl);
    this.pending = [];
    this.paintPending();
  }
  paintPending() {
    if (!this.$) return;
    const html = this.pending.map((p) => {
      const thumb = p.previewUrl
        ? `<img class="hub-att-pimg" src="${p.previewUrl}" alt="">`
        : `<span class="hub-att-ico">${p.kind === 'video' ? ICON.video : p.kind === 'audio' ? ICON.audio : ICON.file}</span>`;
      return `<span class="hub-att-pill" title="${esc(p.name)} (${size(p.size)})">${thumb}<span class="hub-att-name">${esc(p.name)}</span><span class="hub-att-sz">${size(p.size)}</span><button type="button" class="hub-att-x" data-act="att-remove" data-att-id="${esc(p.id)}" title="Remove" aria-label="Remove ${esc(p.name)}"${this.sending ? ' disabled' : ''}>✕</button></span>`;
    }).join('') + (this.uploadStatus ? `<span class="hub-att-st muted sm">${esc(this.uploadStatus)}</span>` : '');
    for (const bar of this.el.querySelectorAll('.hub-comp .hub-att-bar')) bar.innerHTML = html;
    for (const btn of this.el.querySelectorAll('.hub-comp .hub-att-btn, .hub-comp button[type="submit"]')) btn.disabled = this.sending;
  }
  async send(ta) {
    if (this.sending) return;
    const text = ta.value.trim();
    const hasPending = this.pending.length > 0;
    if (!text && !hasPending) return;
    if (!hasPending) {
      ta.value = ''; ta.style.height = '';
      try { await this.client.hub('/messages', { method: 'POST', body: { text } }); } catch (e) { ta.value = text; toast(e.message, 'bad'); }
      return;
    }
    this.sending = true;
    try {
      const total = this.pending.length;
      for (let i = 0; i < total; i++) {
        const item = this.pending[i];
        if (item.uploaded) continue;
        this.uploadStatus = total > 1 ? `Uploading ${i + 1}/${total}…` : 'Uploading…';
        this.paintPending();
        const r = await this.client.uploadAttachment(item.file);
        item.uploaded = r.attachment;
      }
      this.uploadStatus = 'Sending…';
      this.paintPending();
      const attachments = this.pending.map((p) => p.uploaded);
      await this.client.hub('/messages', { method: 'POST', body: { text, attachments } });
      ta.value = ''; ta.style.height = '';
      this.uploadStatus = '';
      this.sending = false;
      this.clearPending();
    } catch (e) {
      this.uploadStatus = '';
      this.sending = false;
      this.paintPending();
      toast(e.message, 'bad');
    }
  }
  async setSettings(body) {
    try { const j = await this.client.hub('/settings', { method: 'POST', body }); this.s.settings = j.settings; this.paintLevers(); this.paintShare(); this.paintLock(); this.paintAgents(); this.paintComposer(); return true; } catch (e) { toast(e.message, 'bad'); this.paintLevers(); this.paintShare(); this.paintLock(); this.paintAgents(); this.paintComposer(); return false; }
  }
  click(e) {
    const b = e.target.closest('button'); if (!b) return;
    const act = b.dataset.act;
    if (b.dataset.stage) return this.setStage(b.dataset.stage);
    if (b.dataset.pane) { this.pane = b.dataset.pane; put('hearth:hubPane', this.pane); if (!this.sideOpen) this.toggleSide(true); this.paintPane(); return; }
    if (b.dataset.tf) { this.thinkFilter = b.dataset.tf; this.paintThinkFilter(); return; }
    if (b.dataset.af) { this.artFilter = b.dataset.af; this.paintArtFilter(); this.paintArtifacts(); return; }
    if (act === 'attach') { if (!this.sending && this.$.fileInput) { this.$.fileInput.value = ''; this.$.fileInput.click(); } return; }
    if (act === 'att-remove') { if (!this.sending) this.removePending(b.dataset.attId); return; }
    if (act === 'att-open') return this.openAttachment(b.dataset.path, b.dataset.name, b.dataset.kind, b.dataset.download === '1');
    if (act === 'att-to-graph') return this.sendToGraph(this.dragPayloadFor(b));
    if (act === 'art-to-graph') return this.sendToGraph(this.dragPayloadForArtifact(b.dataset.id));
    if (act === 'side') return this.toggleSide();
    if (act === 'solo') {
      const next = !this.s.settings?.soloMode;
      const unlocked = !!this.s.settings?.localEdit;
      return this.setSettings({ soloMode: next }).then((ok) => ok && toast(next ? (unlocked ? 'Solo mode ON — Local unlocked (no cloud models)' : 'Solo mode ON — Local read-only (no cloud models)') : 'Solo mode OFF — back to team mode'));
    }
    if (act === 'local-lock') {
      const next = !this.s.settings?.localEdit;
      return this.setSettings({ localEdit: next }).then((ok) => ok && toast(
        next
          ? 'Local AI UNLOCKED — full filesystem edit, write & execute enabled'
          : 'Local AI LOCKED — back to read-only mode',
      ));
    }
    if (act === 'uncensored') {
      const lm = this.s.localModel;
      if (!lm?.uncensored || SWAP_BUSY.has(lm.phase)) return;
      return this.switchLocal({ uncensored: !lm.uncensoredOn });
    }
    if (act === 'controls') return this.toggleCtl();
    if (act === 'levers') { this.$.root.classList.toggle('levers-open'); requestAnimationFrame(() => this.orbs?.resize()); return; }
    if (act === 'setup') return this.setup();
    if (act === 'stop') return this.client.hub('/stop', { method: 'POST', body: {} }).then(() => toast('Stopped')).catch((er) => toast(er.message, 'bad'));
    if (act === 'stop-task') return this.client.hub('/stop', { method: 'POST', body: { taskId: b.dataset.task } }).catch((er) => toast(er.message, 'bad'));
    if (act === 'reset') return confirmBox('Start a new conversation? The current one is kept on the home PC, and the shared files stay as they are.', 'New conversation').then((ok) => ok && this.client.hub('/reset', { method: 'POST', body: {} }).then(() => { this.s.messages = []; this.paintMessages(); this.clearThink(); }).catch((er) => toast(er.message, 'bad')));
    if (act === 'think-clear') return this.clearThink();
    if (act === 'think-toggle') return this.toggleThink();
    if (act === 'art-open') return this.openArtifact(b.dataset.id, false);
    if (act === 'art-save') return this.openArtifact(b.dataset.id, true);
    if (act === 'art-copy') { const a = this.s.artifacts.find((x) => x.id === b.dataset.id); navigator.clipboard?.writeText(a?.text || a?.url || '').then(() => toast('Copied')); }
    if (act === 'sched-new') return this.schedEditing ? this.closeScheduleForm() : this.openScheduleForm();
    if (act === 'sched-cancel') return this.closeScheduleForm();
    if (act === 'sched-days') return this.applyScheduleDayPreset(b.dataset.preset);
    if (act === 'sched-edit') return this.openScheduleForm(this.s.schedules.find((x) => x.id === b.dataset.id) || null);
    if (act === 'sched-toggle') return this.toggleSchedule(b.dataset.id);
    if (act === 'sched-run') return this.runScheduleNow(b.dataset.id);
    if (act === 'sched-del') return this.deleteSchedule(b.dataset.id);
    if (act === 'ball-show') { const v = this.ball.hist[Number(b.dataset.i)]; if (v && !this.ball.busy) { this.ball.cur = v; this.paintBall(); } return; }
    if (act === 'ball-clear') { this.ball.hist = []; put(BALL_KEY, '[]'); this.paintBall(); return; }
    if (act === 'ball-attach') { if (!this.ball.busy && this.$.ballFile) { this.$.ballFile.value = ''; this.$.ballFile.click(); } return; }
    if (act === 'ball-img-remove') { if (!this.ball.busy) this.setBallImage(null); return; }
  }
  change(e) {
    const t = e.target;
    if (t === this.$.fileInput) { this.addFiles(t.files); t.value = ''; return; }
    if (t === this.$.ballFile) { this.setBallImage(t.files?.[0] || null); t.value = ''; return; }
    if (t === this.$.share) return this.setSettings({ localShare: Number(t.value) });
    if (t.name === 'repeat' && t.closest('.hub-sched-form')) {
      this.$.schedDaysWrap?.classList.toggle('hidden', !t.checked);
      return;
    }
    // Local's model goes through the unload-first swap (the home PC can't hold two big chat models at once)
    if (t.dataset.model === 'local') return this.switchLocal({ model: t.value });
    if (t.dataset.model) return this.setSettings({ agents: { [t.dataset.model]: { model: t.value } } });
    if (t.dataset.effort) return this.setSettings({ agents: { [t.dataset.effort]: { effort: t.value } } });
  }
  dragPayloadForArtifact(id) {
    const a = (this.s.artifacts || []).find((x) => x.id === id);
    if (!a) return null;
    if (a.path) return { source: 'artifact', id: a.id, name: a.name, mime: a.mime || '', size: a.size ?? null, kind: kindOfFile(a.path || a.name, a.mime) };
    if (a.text != null) return { source: 'text', id: a.id, name: a.name, text: a.text };
    if (a.url) return { source: 'text', id: a.id, name: a.name, text: a.url };
    return null;
  }
  dragPayloadFor(el) {
    if (!el) return null;
    if (el.dataset.dragKind === 'art' || (!el.dataset.dragKind && el.dataset.id)) return this.dragPayloadForArtifact(el.dataset.id);
    if (el.dataset.path) {
      const sz = el.dataset.size !== '' && el.dataset.size != null && Number.isFinite(Number(el.dataset.size)) ? Number(el.dataset.size) : null;
      return { source: 'hub-attachment', path: el.dataset.path, name: el.dataset.name || el.dataset.path.split('/').pop(), mime: el.dataset.mime || '', size: sz, kind: el.dataset.kind || kindOfFile(el.dataset.name || el.dataset.path, el.dataset.mime) };
    }
    return null;
  }
  async sendToGraph(payload) {
    if (!payload) return;
    if (this.stage !== 'pipes') this.setStage('pipes');
    if (window.innerWidth <= 860 && this.sideOpen) this.toggleSide(false);
    const p = await this.loadPipes();
    if (!p) return;
    if (!p.opened) await p.show();
    await p.addHubAttachment(payload);
  }
  async openAttachment(filePath, name, kind, download = false) {
    if (!filePath) return;
    try {
      const apiPath = `/api/hub/file?path=${encodeURIComponent(filePath)}${download ? '&download=1' : ''}`;
      const r = await this.client.api(apiPath, { raw: true });
      const url = URL.createObjectURL(await r.blob());
      const label = name || filePath.split('/').pop();
      const useBtn = { label: 'Use in graph', action: () => this.sendToGraph({ source: 'hub-attachment', path: filePath, name: label, kind: kind || kindOfFile(label, '') }) };
      if (download) {
        const l = document.createElement('a'); l.href = url; l.download = label; document.body.append(l); l.click(); l.remove();
        setTimeout(() => URL.revokeObjectURL(url), 30_000);
      } else if (kind === 'image') {
        modal(label, `<img class="hub-big" src="${url}" alt="${esc(label)}">`, { wide: true, actions: [useBtn, { label: 'Download', action: () => this.openAttachment(filePath, label, kind, true) }, { label: 'Close', primary: true }] });
      } else if (kind === 'video') {
        modal(label, `<video class="hub-big" controls autoplay playsinline src="${url}"></video>`, { wide: true, actions: [useBtn, { label: 'Download', action: () => this.openAttachment(filePath, label, kind, true) }, { label: 'Close', primary: true }] });
      } else if (kind === 'audio') {
        modal(label, `<audio class="hub-audio" controls autoplay src="${url}"></audio>`, { actions: [useBtn, { label: 'Download', action: () => this.openAttachment(filePath, label, kind, true) }, { label: 'Close', primary: true }] });
      } else if (kind === '3d' || is3dModel(label)) {
        const host = document.createElement('div');
        host.className = 'v3d-modal';
        let viewer = null;
        modal(label, host, {
          wide: true,
          actions: [useBtn, { label: 'Download', action: () => this.openAttachment(filePath, label, kind, true) }, { label: 'Close', primary: true }],
          onClose: () => { viewer?.dispose(); setTimeout(() => URL.revokeObjectURL(url), 5000); },
        });
        viewer = mountModelViewer(host, url);
      } else {
        window.open(url, '_blank', 'noopener');
      }
    } catch (er) { toast(er.message, 'bad'); }
  }
  toggleSide(open = !this.sideOpen) { this.sideOpen = open; put('hearth:hubSide', open ? 'open' : 'closed'); this.$.root.classList.toggle('side-closed', !open); if (open && this.pane === 'chat') this.$.root.classList.remove('unread'); requestAnimationFrame(() => this.orbs?.resize()); }
  toggleThink(open = !this.thinkOpen) {
    this.thinkOpen = open;
    put('hearth:hubThink', open ? 'open' : 'closed');
    this.$.root.classList.toggle('think-closed', !open);
    this.paintThinkToggle();
    if (open) requestAnimationFrame(() => this.follow(this.$.think));
    requestAnimationFrame(() => this.orbs?.resize());
  }
  toggleCtl(open = !this.ctlOpen) {
    this.ctlOpen = open;
    put('hearth:hubCtl', open ? 'open' : 'closed');
    this.$.root.classList.toggle('ctl-closed', !open);
    const b = this.$.ctlToggle;
    if (b) { b.setAttribute('aria-expanded', open ? 'true' : 'false'); b.title = open ? 'Hide controls' : 'Show controls (mode slider, Solo, Uncensored, models, settings)'; }
    requestAnimationFrame(() => this.orbs?.resize());
  }

  // ------------------------------------------------------------ Local's model: the Uncensored toggle
  async switchLocal(body) {
    const lm = this.s.localModel;
    if (lm && SWAP_BUSY.has(lm.phase)) { this.paintLevers(); toast('A model switch is already running.'); return; }
    // show the busy state right away; the hub's localModel events take over from here
    this.setLocalModel({ ...(lm || {}), phase: 'unloading', error: '', elapsedMs: 0 }, false);
    try {
      const j = await this.client.hub('/local-model', { method: 'POST', body });
      this.setLocalModel(j.localModel, false);
    } catch (e) {
      this.setLocalModel({ ...(lm || {}), phase: lm?.phase === 'error' ? 'idle' : (lm?.phase || 'idle') }, false);
      this.paintLevers();
      toast(e.message, 'bad');
    }
  }
  setLocalModel(lm, announce) {
    const prev = this.s.localModel;
    this.s.localModel = lm;
    if (lm && SWAP_BUSY.has(lm.phase)) this.swapT0 = Date.now() - (lm.elapsedMs || 0);
    if (announce && prev && SWAP_BUSY.has(prev.phase) && lm) {
      const name = (lm.uncensoredOn ? lm.uncensored?.name : lm.model === lm.normal?.id ? lm.normal?.name : lm.chat?.find((x) => x.id === lm.model)?.name) || lm.model;
      const flag = lm.uncensoredOn ? 'Uncensored ON — ' : lm.model === lm.normal?.id ? 'Uncensored OFF — ' : '';
      if (lm.phase === 'ready') toast(`${flag}Local now runs ${name}`);
      else if (lm.phase === 'error') toast(`Model switch failed: ${lm.error || 'unknown error'}`, 'bad');
    }
    this.paintLocalModel();
  }
  paintLocalModel() {
    const b = this.$?.uncBtn; if (!b) return;
    const lm = this.s.localModel;
    const busy = !!lm && SWAP_BUSY.has(lm.phase);
    const on = !!lm?.uncensoredOn;
    const missing = !lm || !lm.uncensored;
    clearInterval(this.swapTimer); this.swapTimer = null;
    const mmss = () => { const s = Math.max(0, Math.round((Date.now() - this.swapT0) / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
    const label = () => (lm.phase === 'unloading' ? `Unloading… ${mmss()}` : `Loading… ${mmss()}`);
    b.classList.toggle('on', on && !busy);
    b.classList.toggle('busy', busy);
    b.disabled = busy || missing;
    const localSel = this.el.querySelector('[data-model="local"]');
    if (localSel) localSel.disabled = busy;
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
    b.setAttribute('aria-busy', busy ? 'true' : 'false');
    this.$.root.classList.toggle('unc-on', on);
    this.$.root.classList.toggle('swapping', busy);
    if (busy) {
      const target = lm.to === lm.uncensored?.id ? 'uncensored model' : lm.to === lm.normal?.id ? 'standard model' : (lm.chat?.find((x) => x.id === lm.to)?.name || lm.to || 'model');
      b.textContent = label();
      b.title = lm.phase === 'unloading' ? `Freeing memory: unloading the current model before the ${target} loads` : `Loading the ${target} into memory (can take a minute or two)`;
      this.swapTimer = setInterval(() => { if (this.$?.uncBtn) this.$.uncBtn.textContent = label(); this.paintFlags(); }, 1000);
    } else if (missing) {
      b.textContent = 'Uncensored';
      b.title = lm ? 'No uncensored model is installed on the home PC (nothing has the local-uncensored alias in llama-swap)' : 'Checking the local models…';
    } else {
      b.textContent = on ? 'Uncensored ON' : 'Uncensored';
      b.title = on
        ? `Local runs ${lm.uncensored.name}. Click to unload it and go back to ${lm.normal?.name || 'the standard model'}.`
        : `Local runs ${lm.chat?.find((x) => x.id === lm.model)?.name || lm.model}. Click to unload it and load ${lm.uncensored.name} (only one fits in memory, so this takes a minute or two).`;
      if (lm.phase === 'error' && lm.error) b.title += `\nLast switch failed: ${lm.error}`;
    }
    this.paintFlags();
  }
  // compact state chips beside the Controls toggle, so Solo / Uncensored stay visible while the row is hidden
  paintFlags() {
    const f = this.$?.flags; if (!f) return;
    const lm = this.s.localModel; const busy = !!lm && SWAP_BUSY.has(lm.phase);
    const chips = [];
    if (this.s.settings?.soloMode) chips.push('<span class="hub-flag-chip solo" title="Solo mode is on">Solo</span>');
    if (busy) chips.push(`<span class="hub-flag-chip swap" title="Switching Local's model">${lm.phase === 'unloading' ? 'Unloading' : 'Loading'}…</span>`);
    else if (lm?.uncensoredOn) chips.push(`<span class="hub-flag-chip unc" title="Local runs ${esc(lm.uncensored?.name || 'the uncensored model')}">Uncensored</span>`);
    const html = chips.join('');
    if (f.innerHTML !== html) f.innerHTML = html;
  }
  paintThinkToggle() {
    const b = this.$?.thinkToggle; if (!b) return;
    b.setAttribute('aria-expanded', this.thinkOpen ? 'true' : 'false');
    b.title = this.thinkOpen ? 'Hide thinking pane' : 'Show thinking pane';
    b.innerHTML = `${ICON.chev}<span>${this.thinkOpen ? 'Hide' : 'Show'}</span>`;
  }
  async openArtifact(id, download) {
    const a = this.s.artifacts.find((x) => x.id === id); if (!a) return;
    const useBtn = { label: 'Use in graph', action: () => this.sendToGraph(this.dragPayloadForArtifact(id)) };
    if (a.url) { window.open(a.url, '_blank', 'noopener'); return; }
    if (a.text != null) { modal(a.name, `<pre class="hub-code"><code>${esc(a.text)}</code></pre>`, { wide: true, actions: [useBtn, { label: 'Copy', action: () => navigator.clipboard?.writeText(a.text) }, { label: 'Close', primary: true }] }); return; }
    try {
      const r = await this.client.api(`/api/hub/artifacts/${id}${download ? '?download=1' : ''}`, { raw: true });
      const url = URL.createObjectURL(await r.blob());
      const kind = a.kind === 'image' ? 'image' : kindOfFile(a.path || a.name, a.mime);
      const fname = (a.path || a.name).split('/').pop();
      if (download) { const l = document.createElement('a'); l.href = url; l.download = fname; document.body.append(l); l.click(); l.remove(); setTimeout(() => URL.revokeObjectURL(url), 30_000); }
      else if (kind === 'image') modal(a.name, `<img class="hub-big" src="${url}" alt="">`, { wide: true, actions: [useBtn, { label: 'Download', action: () => this.openArtifact(id, true) }, { label: 'Close', primary: true }] });
      else if (kind === 'video') modal(a.name, `<video class="hub-big" controls autoplay playsinline src="${url}"></video>`, { wide: true, actions: [useBtn, { label: 'Download', action: () => this.openArtifact(id, true) }, { label: 'Close', primary: true }] });
      else if (kind === 'audio') modal(a.name, `<audio class="hub-audio" controls autoplay src="${url}"></audio>`, { actions: [useBtn, { label: 'Download', action: () => this.openArtifact(id, true) }, { label: 'Close', primary: true }] });
      else if (kind === '3d' || is3dModel(fname, a.mime)) {
        const host = document.createElement('div');
        host.className = 'v3d-modal';
        let viewer = null;
        modal(a.name, host, {
          wide: true,
          actions: [useBtn, { label: 'Download', action: () => this.openArtifact(id, true) }, { label: 'Close', primary: true }],
          onClose: () => { viewer?.dispose(); setTimeout(() => URL.revokeObjectURL(url), 5000); },
        });
        viewer = mountModelViewer(host, url);
      }
      else window.open(url, '_blank', 'noopener');
    } catch (er) { toast(er.message, 'bad'); }
  }

  // ------------------------------------------------------------ painting: top pane
  paintConn(s, detail = '') {
    const c = this.$?.conn; if (!c) return;
    c.className = `hub-conn ${s === 'live' ? 'ok' : s === 'off' ? 'bad' : 'warn'}`;
    c.title = s === 'live' ? 'Connected to the home PC' : s === 'off' ? `Not connected${detail ? `: ${detail}` : ''}` : 'Reconnecting…';
  }
  paintMetrics() {
    const m = this.s.metrics; if (!m || !this.$) return;
    const set = (k, frac, text, title, level) => {
      const el = this.el.querySelector(`[data-m="${k}"]`); if (!el) return;
      el.querySelector('i').style.width = `${Math.round(Math.min(1, Math.max(0, frac ?? 0)) * 100)}%`;
      el.querySelector('.v').textContent = text; el.title = title; el.dataset.level = level || '';
    };
    if (m.vram) set('vram', m.vram.usedMB / m.vram.totalMB, `${(m.vram.usedMB / 1024).toFixed(1)} / ${Math.round(m.vram.totalMB / 1024)} GB`, 'Graphics memory in use on the home PC', m.vram.usedMB / m.vram.totalMB > 0.9 ? 'save' : 'ok');
    else set('vram', 0, '—', 'No GPU reading yet');
    const age = (t) => { if (!t) return ''; const mins = Math.max(0, Math.round((Date.now() - t) / 60000)); return mins < 1 ? ' · updated just now' : mins < 60 ? ` · updated ${mins}m ago` : ` · updated ${Math.round(mins / 60)}h ago`; };
    const winInfo = (w, blocked) => {
      if (!w) return null;
      const reset = !!(w.resetsAt && Date.now() > w.resetsAt);
      const used = reset ? 0 : Math.min(1, Math.max(0, w.used ?? 0));
      const left = reset ? 1 : (w.remaining != null ? Math.min(1, Math.max(0, w.remaining)) : Math.max(0, 1 - used));
      const level = blocked || used >= 0.95 ? 'out' : used >= 0.80 ? 'save' : 'ok';
      return { used, left, resetsAt: reset ? null : w.resetsAt, level };
    };
    const winLine = (label, info) => (info ? `${label}: ${pct(info.left)} left (${pct(info.used)} used${info.resetsAt ? `, resets in ${until(info.resetsAt)}` : ''})` : `${label}: —`);
    const setWin = (el, key, label, info, provider) => {
      const row = el.querySelector(`[data-w="${key}"]`); if (!row) return;
      if (!info) {
        row.querySelector('i').style.width = '0%';
        row.querySelector('.v').textContent = '—';
        row.dataset.level = '';
        row.title = `${NAME[provider]} ${label} limit: no data yet`;
        return;
      }
      row.querySelector('i').style.width = `${Math.round(info.left * 100)}%`;
      row.querySelector('.v').textContent = pct(info.left);
      row.dataset.level = info.level;
      row.title = `${NAME[provider]} ${winLine(label, info)}`;
    };
    for (const p of ['claude', 'gemini']) {
      const el = this.el.querySelector(`[data-m="${p}"]`); if (!el) continue;
      const u = m[p]; const hub = m.hub?.[p];
      const tok = hub ? ` · this hub: ${hub.tasks} task${hub.tasks === 1 ? '' : 's'}, ${Math.round((hub.in + hub.out) / 1000)}k tokens` : '';
      if (!u || u.level === 'unknown' || (!u.five && !u.week)) {
        el.dataset.level = '';
        el.title = `No ${NAME[p]} usage numbers yet${tok}`;
        setWin(el, 'five', '5-hour', null, p);
        setWin(el, 'week', 'weekly', null, p);
        continue;
      }
      const five = winInfo(u.five, u.blocked);
      const week = winInfo(u.week, u.blocked);
      const worstUsed = Math.max(five?.used ?? 0, week?.used ?? 0);
      const leftFrac = u.left != null ? u.left : (u.level === 'out' ? 0 : Math.max(0, 1 - worstUsed));
      el.dataset.level = u.level || '';
      el.title = `${NAME[p]}: ${pct(leftFrac)} left · ${winLine('5h', five)} · ${winLine('weekly', week)}${age(u.at)}${tok}`;
      setWin(el, 'five', '5-hour', five, p);
      setWin(el, 'week', 'weekly', week, p);
    }
  }
  paintLock() {
    const b = this.$?.lockBtn; if (!b) return;
    const unlocked = !!this.s.settings?.localEdit;
    this.$.root.classList.toggle('local-unlocked', unlocked);
    b.classList.toggle('unlocked', unlocked);
    b.setAttribute('aria-pressed', unlocked ? 'true' : 'false');
    b.setAttribute('aria-label', unlocked ? 'Local AI unlocked (full filesystem edit, write, and execute enabled). Click to lock.' : 'Local AI locked (read-only). Click to unlock filesystem editing, writing, and execution.');
    b.title = unlocked
      ? 'Local AI is UNLOCKED — can edit, write, and execute commands across the whole filesystem. Click to lock back to read-only.'
      : 'Local AI is LOCKED (read-only). Click to unlock filesystem editing, writing, and command execution for Local.';
    b.innerHTML = `${unlocked ? ICON.unlock : ICON.lock}<span>${unlocked ? 'Unlocked' : 'Locked'}</span>`;
  }
  paintShare(v = this.s.settings?.localShare ?? 50) {
    if (!this.$) return;
    const solo = !!this.s.settings?.soloMode;
    this.$.root.classList.toggle('solo-on', solo);
    if (this.$.soloBtn) {
      this.$.soloBtn.classList.toggle('on', solo);
      this.$.soloBtn.setAttribute('aria-pressed', solo ? 'true' : 'false');
      this.$.soloBtn.textContent = solo ? 'Solo ON' : 'Solo';
    }
    this.$.share.disabled = solo;
    if (document.activeElement !== this.$.share) this.$.share.value = v;
    const mode = solo ? 'solo' : (v <= 20 ? 'relay' : v >= 80 ? 'local-first' : 'coordinate');
    this.$.shareOut.textContent = solo ? MODE.solo : `${v}% · ${MODE[mode]}`;
    this.$.share.style.setProperty('--p', `${v}%`);
    this.paintFlags();
  }
  paintLevers() {
    const st = this.s.settings, cat = this.s.catalog; if (!st || !this.$) return;
    for (const a of AG) {
      const ms = this.el.querySelector(`[data-model="${a}"]`); const es = this.el.querySelector(`[data-effort="${a}"]`);
      const models = [...new Set([...(cat?.[a]?.models || []), st.agents[a].model])];
      const efforts = cat?.[a]?.efforts || [st.agents[a].effort];
      // models uninstalled in the Hearth AI tray app › Storage: listed greyed out, can't be picked
      const gone = a === 'local' ? (cat?.local?.uninstalled || []).filter((m) => !models.includes(m) || m === st.agents[a].model) : [];
      ms.innerHTML = models.filter((m) => !gone.includes(m)).map((m) => `<option value="${esc(m)}"${m === st.agents[a].model ? ' selected' : ''}>${esc(m)}</option>`).join('')
        + gone.map((m) => `<option value="${esc(m)}" disabled${m === st.agents[a].model ? ' selected' : ''}>${esc(m)} (uninstalled)</option>`).join('');
      if (a === 'local') ms.disabled = !!this.s.localModel && SWAP_BUSY.has(this.s.localModel.phase);
      es.innerHTML = efforts.map((x) => `<option value="${esc(x)}"${x === st.agents[a].effort ? ' selected' : ''}>${esc(x)}</option>`).join('');
    }
    this.paintScheduleModelOptions();
  }
  paintAgents() {
    if (!this.$) return;
    const solo = !!this.s.settings?.soloMode;
    const unlocked = !!this.s.settings?.localEdit;
    for (const a of AG) {
      const s = this.s.agents[a] || { state: 'idle' };
      this.orbs?.setState(a, s.state);
      for (const el of this.el.querySelectorAll(`[data-label="${a}"], [data-fb="${a}"]`)) {
        el.dataset.state = s.state;
        el.querySelector('.st').textContent = solo && a !== 'local' && s.state === 'idle' ? 'paused' : (STATE_LABEL[s.state] || s.state);
        const dt = el.querySelector('.dt');
        if (dt) {
          const idleRole = solo
            ? (a === 'local' ? (unlocked ? 'solo · full access' : 'solo · read-only') : 'paused (Solo)')
            : (a === 'local' && unlocked ? `${ROLE.local} · unlocked` : ROLE[a]);
          dt.textContent = ['idle', 'offline'].includes(s.state) ? idleRole : (s.detail || '').replace(/\[\[[^\]]*(\]\]|$)/g, '').trim().slice(0, 70);
        }
      }
      this.el.querySelector(`.hub-lever[data-agent="${a}"]`)?.setAttribute('data-state', s.state);
      // while the Pipelines editor fills the stage, the Team button keeps a live dot per agent
      const dot = this.el.querySelector(`[data-team-dot="${a}"]`);
      if (dot) { dot.dataset.state = s.state; dot.title = `${NAME[a]}: ${STATE_LABEL[s.state] || s.state}`; }
    }
  }

  // ------------------------------------------------------------ painting: thinking panel
  clearThink() { this.$.think.innerHTML = ''; this.lastSeg = null; }
  paintThinkFilter() {
    if (!this.$) return;
    this.el.querySelectorAll('[data-tf]').forEach((b) => b.classList.toggle('on', b.dataset.tf === this.thinkFilter));
    this.$.think.dataset.filter = this.thinkFilter;
  }
  seg(agent, kind, taskId, label) {
    const box = this.$.think; box.querySelector('.hub-think-empty')?.remove();
    const s = document.createElement('div'); s.className = `hub-seg k-${kind}`; s.dataset.agent = agent; s.style.setProperty('--c', COLOR[agent] || '#999');
    if (label != null) { const h = document.createElement('div'); h.className = 'hub-seg-h'; h.textContent = label; s.append(h); }
    const body = document.createElement('div'); body.className = 'hub-seg-b'; body.append(document.createTextNode('')); s.append(body);
    box.append(s);
    while (box.children.length > 400) box.firstElementChild.remove();
    this.lastSeg = { agent, kind, taskId, el: s, text: body.firstChild };
    return this.lastSeg;
  }
  follow(box) { if (box._pinned !== false) box.scrollTop = box.scrollHeight; }
  addThink(ev) {
    if (!this.$) return;
    if (ev.kind === 'start') { this.seg(ev.agent, 'start', ev.taskId, `${NAME[ev.agent]}${ev.attempt > 1 ? ` · attempt ${ev.attempt}` : ''}`).text.appendData(String(ev.text || '').replace(/\[\[[^\]]*\]\]/g, '').trim()); this.follow(this.$.think); return; }
    const L = this.lastSeg;
    const seg = L && L.agent === ev.agent && L.kind === ev.kind && L.taskId === ev.taskId ? L : this.seg(ev.agent, ev.kind, ev.taskId, ev.kind === 'think' ? `${NAME[ev.agent]} · thinking` : `${NAME[ev.agent]} · answer`);
    seg.text.appendData(ev.text);
    if (seg.text.length > 60_000) seg.text.deleteData(0, seg.text.length - 50_000);
    this.follow(this.$.think);
  }
  addTool(ev) {
    if (!this.$) return;
    const t = ev.tool; const box = this.$.think;
    let row = t.id ? box.querySelector(`[data-tool="${CSS.escape(t.id)}"]`) : null;
    if (!row) {
      row = document.createElement('details'); row.className = 'hub-seg hub-tool'; row.dataset.agent = ev.agent; row.style.setProperty('--c', COLOR[ev.agent]);
      if (t.id) row.dataset.tool = t.id;
      row.innerHTML = `<summary><span class="tn">${esc(t.name || 'tool')}</span><span class="ti">${esc(t.input || '')}</span><span class="ts"></span></summary><pre class="to"></pre>`;
      box.querySelector('.hub-think-empty')?.remove(); box.append(row); this.lastSeg = null;
    }
    row.dataset.state = t.state || 'done';
    row.querySelector('.ts').textContent = { running: '…', done: '✓', failed: '✗' }[t.state] || '';
    if (t.output) row.querySelector('.to').textContent = t.output;
    this.follow(box);
  }
  addGuard(g) {
    if (!this.$) return;
    const text = { loop: 'Loop guard', stall: 'Stalled', timeout: 'Timed out', crash: 'Crashed', truncated: 'Cut off', error: 'Error', route: 'Routing', restart: 'Hub restarted', conflict: 'File conflict', lease: 'Write claims', limit: 'Limit', handoff: 'Hand-off' }[g.kind] || g.kind;
    const s = this.seg(g.agent || 'local', 'guard', g.taskId, `${text}${g.agent ? ` · ${NAME[g.agent]}` : ''}${g.attempt ? ` · attempt ${g.attempt}` : ''}`);
    s.text.appendData(`${g.why || ''}${['crash', 'truncated', 'stall', 'timeout'].includes(g.kind) ? (g.final ? ' (giving up)' : ' (retrying)') : g.kind === 'loop' ? ' (asking what is missing)' : ''}`);
    this.lastSeg = null; this.follow(this.$.think);
  }

  // ------------------------------------------------------------ painting: chat
  paintPane() {
    this.el.querySelectorAll('[data-pane]').forEach((b) => b.classList.toggle('on', b.dataset.pane === this.pane));
    this.el.querySelector('.hub-chat').classList.toggle('hidden', this.pane !== 'chat');
    this.el.querySelector('.hub-art').classList.toggle('hidden', this.pane !== 'art');
    this.el.querySelector('.hub-sched').classList.toggle('hidden', this.pane !== 'sched');
    this.el.querySelector('.hub-ball').classList.toggle('hidden', this.pane !== 'ball');
    this.$.sideComp?.classList.toggle('hidden', this.pane === 'sched' || this.pane === 'ball');
    if (this.pane === 'chat') { if (this.sideOpen) this.$.root.classList.remove('unread'); requestAnimationFrame(() => this.follow(this.$.msgs)); }
  }
  messageHTML(m) {
    const quiet = ['brief', 'handoff', 'answer', 'note'].includes(m.kind) || (m.question && m.to === 'local');
    const strip = (s) => String(s || '').replace(/\[\[[^\]]*\]\]/g, '').trim();
    const route = m.to && m.to !== 'user' ? `${NAME[m.from] || m.from} → ${NAME[m.to] || m.to}` : NAME[m.from] || m.from;
    const files = (m.files || []).length ? `<div class="hub-files">${m.files.slice(0, 12).map((f) => `<span class="chip" title="${esc(f)}">${esc(f.split('/').pop())}</span>`).join('')}${m.files.length > 12 ? `<span class="chip">+${m.files.length - 12}</span>` : ''}</div>` : '';
    const conf = (m.conflicts || []).length ? `<div class="hub-files">${m.conflicts.map((f) => `<span class="chip hub-flag" title="Gemini's version was kept beside the file someone else changed">${esc(f)}</span>`).join('')}</div>` : '';
    const meta = m.taskId || m.seconds ? `<details class="hub-meta"><summary>${time(m.at)}</summary><div class="muted sm">${m.seconds != null ? `${m.seconds}s · ` : ''}${m.taskId ? `task ${esc(m.taskId.slice(0, 8))}` : ''}</div></details>` : `<span class="hub-time">${time(m.at)}</span>`;
    if (quiet) {
      const label = { brief: 'brief', handoff: 'hand-off', answer: 'answer', note: '' }[m.kind] ?? (m.question ? 'question' : '');
      return `<details class="hub-msg quiet" data-from="${m.from}" style="--c:${COLOR[m.from] || 'var(--text3)'}"><summary><b>${esc(route)}</b>${label ? ` <span class="muted">${label}</span>` : ''} <span class="hub-sum">${esc(strip(m.text).slice(0, 120))}</span></summary><div class="hub-md">${md(strip(m.text))}</div></details>`;
    }
    const atts = m.attachments || [];
    const attImgs = atts.filter((a) => a.kind === 'image' || /^image\//.test(a.mime || ''));
    const attRest = atts.filter((a) => !(a.kind === 'image' || /^image\//.test(a.mime || '')));
    const attImgsHTML = attImgs.length
      ? `<div class="hub-msg-atts">${attImgs.map((a) => `<button type="button" class="hub-thumb hub-att-img" draggable="true" data-drag-kind="att" data-act="att-open" data-path="${esc(a.path)}" data-name="${esc(a.name)}" data-kind="image" data-mime="${esc(a.mime || '')}" data-size="${a.size ?? ''}" title="${esc(a.name)}${a.size ? ` · ${size(a.size)}` : ''} (drag onto the pipeline graph to use as input)"><img draggable="false" data-file-blob="${esc(a.path)}" alt="${esc(a.name)}"><span>${esc(a.name)}</span></button>`).join('')}</div>`
      : '';
    const attRestHTML = attRest.length
      ? `<div class="hub-files hub-att-chips">${attRest.map((a) => {
        const k = a.kind || kindOfFile(a.name, a.mime);
        const ico = k === 'video' ? ICON.video : k === 'audio' ? ICON.audio : ICON.file;
        return `<button type="button" class="chip hub-att-chip" draggable="true" data-drag-kind="att" data-act="att-open" data-path="${esc(a.path)}" data-name="${esc(a.name)}" data-kind="${esc(k)}" data-mime="${esc(a.mime || '')}" data-size="${a.size ?? ''}" title="${esc(a.name)}${a.size ? ` · ${size(a.size)}` : ''} (drag onto the pipeline graph to use as input)">${ico}<span class="hub-att-n">${esc(a.name)}</span>${a.size ? `<span class="hub-att-sz">${size(a.size)}</span>` : ''}</button>`;
      }).join('')}</div>`
      : '';
    const bodyText = strip(m.text);
    const cls = ['hub-msg', m.from === 'user' ? 'mine' : '', m.error ? 'err' : '', m.question && m.to === 'user' ? `q${!m.taskId || this.openQuestion(m.taskId) ? ' ask' : ''}` : '', m.kind === 'wrap' ? 'wrap' : ''].filter(Boolean).join(' ');
    const schedTag = m.scheduled ? `<span class="chip hub-sched-tag" title="Triggered automatically by schedule">Scheduled${m.targetModel ? ` · ${esc(m.targetModel)}` : ''}</span>` : '';
    return `<div class="${cls}" data-from="${m.from}"${m.taskId ? ` data-task="${esc(m.taskId)}"` : ''} style="--c:${COLOR[m.from] || 'var(--accent)'}">
      <div class="hub-msg-h"><b>${esc(route)}</b>${schedTag}${m.question && m.to === 'user' ? '<span class="chip hub-flag q-flag">needs your answer</span>' : ''}${meta}</div>
      ${bodyText ? `<div class="hub-md">${md(bodyText)}</div>` : ''}${attImgsHTML}${attRestHTML}${files}${conf}${m.taskId && m.from !== 'user' ? `<div class="hub-inl" data-task="${esc(m.taskId)}"></div>` : ''}</div>`;
  }
  paintMessages() {
    if (!this.$) return;
    const ms = this.s.messages;
    this.$.msgs.innerHTML = ms.length ? ms.map((m) => this.messageHTML(m)).join('') : `<div class="hub-hello"><p><b>Local</b> is your proxy and makes sure every task gets finished (with local <b>Speech</b> &amp; <b>Video</b> capabilities), <b>Claude</b> does coding &amp; systems, and <b>Gemini</b> does coding, systems &amp; media.</p><p class="muted sm">Ask for anything; Local balances work between Claude and Gemini based on remaining usage.</p></div>`;
    this.$.msgs._pinned = true; this.paintInline(); this.follow(this.$.msgs);
  }
  appendMessage(m) {
    if (!this.$) return;
    this.$.msgs.querySelector('.hub-hello')?.remove();
    this.$.msgs.insertAdjacentHTML('beforeend', this.messageHTML(m));
    if (!this.sideOpen || this.pane !== 'chat') this.$.root.classList.add('unread');
    this.paintInline(); this.follow(this.$.msgs);
  }
  openQuestion(taskId) { const t = taskId && this.s.tasks.get(taskId); return !!(t && t.status === 'needs_input' && t.askedUser); }
  paintComposer() {
    if (!this.$) return;
    // a question stays flagged while its task waits; Local's own questions (no task) until you reply
    let replied = false;
    for (const e of [...this.$.msgs.children].reverse()) {
      if (e.classList.contains('mine')) replied = true;
      else if (e.classList.contains('q')) e.classList.toggle('ask', e.dataset.task ? this.openQuestion(e.dataset.task) : !replied);
    }
    const waiting = [...this.s.tasks.values()].find((t) => t.status === 'needs_input' && t.askedUser);
    const busy = [...this.s.tasks.values()].filter((t) => ['queued', 'running', 'recovering'].includes(t.status));
    const solo = !!this.s.settings?.soloMode;
    const unlocked = !!this.s.settings?.localEdit;
    for (const ta of this.el.querySelectorAll('.hub-comp textarea')) ta.placeholder = waiting ? `Answer ${NAME[waiting.agent]}'s question…` : busy.length ? 'Message the team (they\'re working; this waits its turn)…' : solo ? `Message Local (Solo · ${unlocked ? 'unlocked' : 'read-only'})…` : unlocked ? 'Message the team (Local unlocked)…' : 'Message the team…';
  }

  // ------------------------------------------------------------ painting: artifacts & attachments
  paintArtFilter() { this.el.querySelectorAll('[data-af]').forEach((b) => b.classList.toggle('on', b.dataset.af === this.artFilter)); }
  paintArtifacts() {
    if (!this.$) return;
    const all = this.s.artifacts || [];
    const atts = this.s.attachments || [];
    const artCount = this.el.querySelector('[data-count="art"]');
    if (artCount) artCount.textContent = all.length ? String(all.length) : '';
    const attChip = this.el.querySelector('[data-af="attachments"]');
    if (attChip) attChip.textContent = atts.length ? `Attachments (${atts.length})` : 'Attachments';
    if (this.artFilter === 'attachments') {
      if (!atts.length) {
        this.$.art.innerHTML = '<p class="muted sm hub-note">Files you attach in chat show up here. Drag any item onto the Pipelines canvas, or tap + Graph to use it as a pipeline input.</p>';
        return;
      }
      const imgs = atts.filter((a) => a.kind === 'image');
      const rest = atts.filter((a) => a.kind !== 'image');
      this.$.art.innerHTML = `${imgs.length ? `<div class="hub-grid">${imgs.map((a) => `<div class="hub-thumb-wrap" draggable="true" data-drag-kind="att" data-path="${esc(a.path)}" data-name="${esc(a.name)}" data-kind="image" data-mime="${esc(a.mime || '')}" data-size="${a.size ?? ''}"><button type="button" class="hub-thumb" data-act="att-open" data-path="${esc(a.path)}" data-name="${esc(a.name)}" data-kind="image" title="${esc(a.name)} (drag onto the pipeline graph to use as input)"><img draggable="false" data-file-blob="${esc(a.path)}" alt="${esc(a.name)}"><span>${esc(a.name)}</span></button><button type="button" class="hub-thumb-add" data-act="att-to-graph" data-path="${esc(a.path)}" data-name="${esc(a.name)}" data-kind="image" data-mime="${esc(a.mime || '')}" data-size="${a.size ?? ''}" title="Use in pipeline graph" aria-label="Use ${esc(a.name)} in pipeline graph">＋</button></div>`).join('')}</div>` : ''}
        ${rest.map((a) => `<div class="hub-ai" draggable="true" data-drag-kind="att" data-path="${esc(a.path)}" data-name="${esc(a.name)}" data-kind="${esc(a.kind)}" data-mime="${esc(a.mime || '')}" data-size="${a.size ?? ''}" title="Drag onto the pipeline graph to use as input" style="--c:var(--accent)"><b class="dot"></b><div class="hub-ai-m"><div class="n">${esc(a.name)}</div><div class="muted sm">${{ video: 'Video', audio: 'Audio', file: 'File' }[a.kind] || a.kind} · ${time(a.at)}${a.size ? ` · ${size(a.size)}` : ''}</div></div>
          <span class="hub-ai-a"><button type="button" class="linkbtn hub-to-graph" data-act="att-to-graph" data-path="${esc(a.path)}" data-name="${esc(a.name)}" data-kind="${esc(a.kind)}" data-mime="${esc(a.mime || '')}" data-size="${a.size ?? ''}" title="Add to pipeline graph">+ Graph</button><button type="button" class="linkbtn" data-act="att-open" data-path="${esc(a.path)}" data-name="${esc(a.name)}" data-kind="${esc(a.kind)}">Open</button><button type="button" class="linkbtn" data-act="att-open" data-path="${esc(a.path)}" data-name="${esc(a.name)}" data-kind="${esc(a.kind)}" data-download="1">Save</button></span></div>`).join('')}`;
      this.thumbs(this.$.art);
      return;
    }
    const list = all.filter((a) => this.artFilter === 'all' || a.kind === this.artFilter);
    if (!list.length) { this.$.art.innerHTML = '<p class="muted sm hub-note">Pictures, files, code and links the agents make show up here. Drag any item onto the Pipelines canvas, or tap + Graph to use it as an input.</p>'; return; }
    const imgs = list.filter((a) => a.kind === 'image'); const rest = list.filter((a) => a.kind !== 'image');
    const artTypeLabel = (a) => {
      if (a.kind === 'file') {
        const k = kindOfFile(a.path || a.name, a.mime);
        if (k === 'video') return 'Video';
        if (k === 'audio') return 'Audio';
        if (k === '3d') return '3D model';
      }
      return { file: 'File', code: 'Code', link: 'Link' }[a.kind] || a.kind;
    };
    this.$.art.innerHTML = `${imgs.length ? `<div class="hub-grid">${imgs.map((a) => `<div class="hub-thumb-wrap" draggable="true" data-drag-kind="art" data-id="${a.id}" style="--c:${COLOR[a.by] || '#888'}"><button type="button" class="hub-thumb" data-act="art-open" data-id="${a.id}" title="${esc(a.name)} (drag onto the pipeline graph to use as input)"><img draggable="false" data-blob="${a.id}" alt="${esc(a.name)}"><span>${esc(a.name.split('/').pop())}</span></button><button type="button" class="hub-thumb-add" data-act="art-to-graph" data-id="${a.id}" title="Use in pipeline graph" aria-label="Use ${esc(a.name)} in pipeline graph">＋</button></div>`).join('')}</div>` : ''}
      ${rest.map((a) => `<div class="hub-ai" draggable="true" data-drag-kind="art" data-id="${a.id}" title="Drag onto the pipeline graph to use as input" style="--c:${COLOR[a.by] || '#888'}"><b class="dot"></b><div class="hub-ai-m"><div class="n">${esc(a.name)}</div><div class="muted sm">${artTypeLabel(a)} · ${NAME[a.by] || a.by} · ${time(a.at)}${a.size ? ` · ${size(a.size)}` : ''}</div></div>
        <span class="hub-ai-a"><button type="button" class="linkbtn hub-to-graph" data-act="art-to-graph" data-id="${a.id}" title="Add to pipeline graph">+ Graph</button>${a.kind === 'link' ? `<a class="linkbtn" href="${esc(a.url)}" target="_blank" rel="noopener noreferrer">Open</a>` : `<button class="linkbtn" data-act="art-open" data-id="${a.id}">Open</button>`}${a.kind === 'file' ? `<button class="linkbtn" data-act="art-save" data-id="${a.id}">Save</button>` : ''}${a.kind === 'code' || a.kind === 'link' ? `<button class="linkbtn" data-act="art-copy" data-id="${a.id}">Copy</button>` : ''}</span></div>`).join('')}`;
    this.thumbs(this.$.art);
    this.paintInline();
  }
  // pictures under the message whose task made them (only under that task's latest message)
  paintInline() {
    if (!this.$) return;
    const boxes = [...this.$.msgs.querySelectorAll('.hub-inl')]; const last = new Map();
    for (const b of boxes) last.set(b.dataset.task, b);
    for (const b of boxes) {
      const imgs = last.get(b.dataset.task) === b ? (this.s.artifacts || []).filter((a) => a.kind === 'image' && a.taskId === b.dataset.task).reverse() : [];
      const key = imgs.map((a) => a.id).join(',');
      if (b.dataset.key === key) continue;
      b.dataset.key = key;
      b.innerHTML = imgs.slice(0, 8).map((a) => `<button class="hub-thumb" draggable="true" data-drag-kind="art" data-act="art-open" data-id="${a.id}" title="${esc(a.name)} (drag onto the pipeline graph to use as input)"><img draggable="false" data-blob="${a.id}" alt="${esc(a.name)}"></button>`).join('');
    }
    this.thumbs(this.$.msgs);
  }
  // thumbnails: fetched with the sign-in header when they scroll into view, cached for the session
  thumbs(root) {
    const io = new IntersectionObserver((ents) => {
      for (const en of ents) {
        if (!en.isIntersecting) continue; io.unobserve(en.target);
        const artId = en.target.dataset.blob;
        const filePath = en.target.dataset.fileBlob;
        const key = artId ? artId : `file:${filePath}`;
        const urlPath = artId ? `/api/hub/artifacts/${artId}` : `/api/hub/file?path=${encodeURIComponent(filePath)}`;
        const p = this.blobs.get(key) || this.client.blobUrl(urlPath).catch(() => '');
        this.blobs.set(key, p); p.then((u) => { if (!u) return; if (root === this.$.msgs) en.target.onload = () => this.follow(root); en.target.src = u; });
      }
    }, { root });
    root.querySelectorAll('img[data-blob]:not([src]), img[data-file-blob]:not([src])').forEach((i) => io.observe(i));
  }

  // ------------------------------------------------------------ scheduling
  paintScheduleModelOptions(selectedValue = null) {
    const sel = this.$?.schedForm?.querySelector('select[name="model"]');
    if (!sel) return;
    const prev = selectedValue ?? sel.value;
    const cat = this.s.catalog || {};
    const st = this.s.settings;
    const groups = [];
    const seen = new Set();
    for (const a of AG) {
      const models = [...new Set([...(cat?.[a]?.models || []), ...(st?.agents?.[a]?.model ? [st.agents[a].model] : [])])].filter(Boolean);
      if (!models.length) continue;
      for (const m of models) seen.add(`${a}:${m}`);
      groups.push(`<optgroup label="${esc(NAME[a])}">${models.map((m) => `<option value="${esc(`${a}:${m}`)}">${esc(m)}</option>`).join('')}</optgroup>`);
    }
    if (prev && !seen.has(prev)) {
      const [ag, ...rest] = prev.split(':');
      const lbl = rest.length ? `${NAME[ag] || ag} · ${rest.join(':')}` : prev;
      groups.unshift(`<option value="${esc(prev)}">${esc(lbl)}</option>`);
    }
    sel.innerHTML = groups.join('');
    if (prev && [...sel.options].some((o) => o.value === prev)) sel.value = prev;
  }
  openScheduleForm(entry = null) {
    const form = this.$?.schedForm;
    if (!form) return;
    this.schedEditing = entry ? entry.id : 'new';
    const titleEl = form.querySelector('[data-sched-title]');
    if (titleEl) titleEl.textContent = entry ? 'Edit schedule' : 'New schedule';
    const saveBtn = form.querySelector('[data-sched-save]');
    if (saveBtn) saveBtn.textContent = entry ? 'Update schedule' : 'Save schedule';
    const targetVal = entry ? `${entry.agent}:${entry.model}` : (this.s.settings?.agents?.local?.model ? `local:${this.s.settings.agents.local.model}` : null);
    this.paintScheduleModelOptions(targetVal);
    form.querySelector('textarea[name="prompt"]').value = entry ? entry.prompt : '';
    const defTime = () => {
      const d = new Date(Date.now() + 3600_000);
      return `${String(d.getHours()).padStart(2, '0')}:00`;
    };
    form.querySelector('input[name="time"]').value = entry ? entry.time : defTime();
    const repEl = form.querySelector('input[name="repeat"]');
    repEl.checked = Boolean(entry?.repeat);
    const days = new Set(entry?.days || []);
    for (const cb of form.querySelectorAll('input[name="days"]')) cb.checked = days.has(Number(cb.value));
    this.$.schedDaysWrap?.classList.toggle('hidden', !repEl.checked);
    form.classList.remove('hidden');
    if (this.$.schedNewBtn) this.$.schedNewBtn.textContent = 'Close';
    form.querySelector('textarea[name="prompt"]').focus();
  }
  closeScheduleForm() {
    this.schedEditing = null;
    this.$?.schedForm?.classList.add('hidden');
    if (this.$.schedNewBtn) this.$.schedNewBtn.textContent = '+ New';
  }
  applyScheduleDayPreset(preset) {
    const form = this.$?.schedForm; if (!form) return;
    const set = new Set(preset === 'all' ? [0, 1, 2, 3, 4, 5, 6] : preset === 'weekdays' ? [1, 2, 3, 4, 5] : preset === 'weekends' ? [0, 6] : []);
    for (const cb of form.querySelectorAll('input[name="days"]')) cb.checked = set.has(Number(cb.value));
  }
  async reloadSchedules() {
    try {
      const j = await this.client.hub('/schedules');
      this.s.schedules = j.schedules || [];
      this.paintSchedules();
    } catch { /* next time */ }
  }
  async saveSchedule(form) {
    if (this.schedSaving) return;
    const rawModel = form.querySelector('select[name="model"]')?.value || '';
    const prompt = (form.querySelector('textarea[name="prompt"]')?.value || '').trim();
    const timeVal = (form.querySelector('input[name="time"]')?.value || '').trim();
    const repeat = Boolean(form.querySelector('input[name="repeat"]')?.checked);
    const days = [...form.querySelectorAll('input[name="days"]:checked')].map((cb) => Number(cb.value));
    if (!rawModel) { toast('Choose a model.', 'bad'); return; }
    if (!prompt) { toast('Enter a prompt to schedule.', 'bad'); return; }
    if (!timeVal) { toast('Choose a time.', 'bad'); return; }
    if (repeat && !days.length) { toast('Pick at least one day of the week when repeating.', 'bad'); return; }
    const [agent, ...mParts] = rawModel.split(':');
    const body = {
      agent: mParts.length ? agent : undefined,
      model: mParts.length ? mParts.join(':') : rawModel,
      prompt,
      time: timeVal,
      repeat,
      days: repeat ? days : [],
    };
    const isEdit = this.schedEditing && this.schedEditing !== 'new';
    this.schedSaving = true;
    const saveBtn = form.querySelector('[data-sched-save]');
    if (saveBtn) saveBtn.disabled = true;
    try {
      if (isEdit) {
        await this.client.hub(`/schedules/${encodeURIComponent(this.schedEditing)}`, { method: 'PUT', body });
        toast('Schedule updated');
      } else {
        await this.client.hub('/schedules', { method: 'POST', body });
        toast('Schedule saved');
      }
      this.closeScheduleForm();
      await this.reloadSchedules();
    } catch (e) {
      toast(e.message, 'bad');
    } finally {
      this.schedSaving = false;
      if (saveBtn) saveBtn.disabled = false;
    }
  }
  async toggleSchedule(id) {
    const s = (this.s.schedules || []).find((x) => x.id === id); if (!s) return;
    try {
      await this.client.hub(`/schedules/${encodeURIComponent(id)}`, { method: 'PUT', body: { enabled: !s.enabled } });
      await this.reloadSchedules();
    } catch (e) { toast(e.message, 'bad'); }
  }
  async runScheduleNow(id) {
    try {
      await this.client.hub(`/schedules/${encodeURIComponent(id)}/run`, { method: 'POST', body: {} });
      toast('Scheduled prompt started');
      await this.reloadSchedules();
    } catch (e) { toast(e.message, 'bad'); }
  }
  async deleteSchedule(id) {
    const s = (this.s.schedules || []).find((x) => x.id === id); if (!s) return;
    const ok = await confirmBox(`Delete this scheduled prompt for ${NAME[s.agent] || s.agent} (${s.model}) at ${fmtClock(s.time)}?`, 'Delete schedule');
    if (!ok) return;
    try {
      await this.client.hub(`/schedules/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (this.schedEditing === id) this.closeScheduleForm();
      toast('Schedule deleted');
      await this.reloadSchedules();
    } catch (e) { toast(e.message, 'bad'); }
  }
  paintSchedules() {
    if (!this.$) return;
    const list = this.s.schedules || [];
    const activeCount = list.filter((s) => s.enabled).length;
    const countEl = this.el.querySelector('[data-count="sched"]');
    if (countEl) countEl.textContent = activeCount ? String(activeCount) : '';
    const box = this.$.schedList;
    if (!box) return;
    if (!list.length) {
      box.innerHTML = `<div class="hub-sched-empty">
        <p class="muted sm">No scheduled prompts yet.</p>
        <p class="muted sm">Run prompts automatically on any local or cloud model — once at a set time, or repeating on chosen days of the week.</p>
      </div>`;
      return;
    }
    box.innerHTML = list.map((s) => {
      const statusChip = s.running
        ? '<span class="chip warn">Running…</span>'
        : s.lastStatus === 'ok'
          ? `<span class="chip good" title="Last run succeeded${s.lastRun ? ` at ${new Date(s.lastRun).toLocaleString()}` : ''}">OK</span>`
          : s.lastStatus === 'error'
            ? `<span class="chip bad" title="${esc(s.lastError || 'Last run failed')}">Error</span>`
            : s.lastStatus === 'skipped'
              ? `<span class="chip" title="${esc(s.lastError || 'Missed while PC was offline')}">Skipped</span>`
              : '';
      const nextText = s.enabled && s.nextRun
        ? `Next: ${fmtNextRun(s.nextRun)}`
        : (!s.repeat && s.lastStatus === 'ok' ? 'Completed' : 'Paused');
      const lastText = s.lastRun ? ` · Last: ${time(s.lastRun)}` : '';
      const errLine = s.lastStatus === 'error' && s.lastError ? `<div class="hub-sched-err">${esc(s.lastError)}</div>` : '';
      return `<article class="hub-sched-item${s.enabled ? '' : ' off'}" data-id="${esc(s.id)}">
        <div class="hub-sched-top">
          <span class="hub-sched-model" style="--c:${COLOR[s.agent] || 'var(--accent)'}"><b class="dot"></b><span>${esc(NAME[s.agent] || s.agent)} · ${esc(s.model)}</span></span>
          ${statusChip}
        </div>
        <div class="hub-sched-when"><b>${esc(fmtClock(s.time))}</b> <span class="muted">· ${esc(fmtDays(s.repeat, s.days))}</span></div>
        <div class="hub-sched-prompt" title="${esc(s.prompt)}">${esc(s.prompt)}</div>
        <div class="hub-sched-meta muted sm">${esc(nextText)}${esc(lastText)}</div>
        ${errLine}
        <div class="hub-sched-acts">
          <button type="button" class="linkbtn" data-act="sched-toggle" data-id="${esc(s.id)}">${s.enabled ? 'Pause' : 'Enable'}</button>
          <button type="button" class="linkbtn" data-act="sched-run" data-id="${esc(s.id)}"${s.running ? ' disabled' : ''}>Run now</button>
          <button type="button" class="linkbtn" data-act="sched-edit" data-id="${esc(s.id)}">Edit</button>
          <button type="button" class="linkbtn neg" data-act="sched-del" data-id="${esc(s.id)}">Delete</button>
        </div>
      </article>`;
    }).join('');
  }
  // ------------------------------------------------------------ Magic 8 Ball
  // POST /api/hub/eightball { question, image?: { path, name } } -> { verdict: { likelihood, phrase, reason, model, engine,
  //   engineModel?, sources, research?, image?, forecast?, fallback, error? } }
  // A picture is uploaded first (POST /attachments) and described by Gemini. A cheap Claude/Gemini model researches,
  // Local's model frames the question as a numeric series, Google TimesFM forecasts it and the odds come from that.
  setBallImage(file) {
    const old = this.ball.img; if (old?.previewUrl) URL.revokeObjectURL(old.previewUrl);
    this.ball.img = null;
    if (file) {
      const name = file.name || 'picture';
      if (!(BALL_IMG_RX.test(file.type || '') || BALL_IMG_EXT.test(name))) toast(`${name}: the 8 Ball can only read PNG, JPG, WEBP or GIF pictures. You can still ask without one.`, 'bad');
      else if (!file.size) toast(`${name} is empty.`, 'bad');
      else if (file.size > BALL_IMG_MAX) toast(`${name} is too large for the 8 Ball (${size(file.size)}; 10 MB at most). You can still ask without it.`, 'bad');
      else this.ball.img = { file, name, size: file.size, previewUrl: URL.createObjectURL(file) };
    }
    this.paintBallImage();
  }
  paintBallImage() {
    const bar = this.$?.ballAtt; if (!bar) return;
    const p = this.ball.img; const busy = this.ball.busy;
    bar.innerHTML = p ? `<span class="hub-att-pill" title="${esc(p.name)} (${size(p.size)}) · Gemini will describe it"><img class="hub-att-pimg" src="${p.previewUrl}" alt=""><span class="hub-att-name">${esc(p.name)}</span><span class="hub-att-sz">${size(p.size)}</span><button type="button" class="hub-att-x" data-act="ball-img-remove" title="Remove" aria-label="Remove ${esc(p.name)}"${busy ? ' disabled' : ''}>✕</button></span>${busy && p.status ? `<span class="hub-att-st muted sm">${esc(p.status)}</span>` : ''}` : '';
    const btn = this.$.ballForm?.querySelector('[data-act="ball-attach"]'); if (btn) btn.disabled = busy;
  }
  async askBall(ta) {
    if (this.ball.busy) return;
    const question = ta.value.replace(/\s+/g, ' ').trim();
    if (!question) { ta.focus(); return; }
    this.ball.busy = true; this.ball.cur = null; this.paintBall();
    const t0 = Date.now();
    const pic = this.ball.img;
    let v; let image = null; let picError = null;
    // the picture first; if it can't be uploaded, the question is still answered from the text
    if (pic) {
      if (!pic.uploaded) {
        pic.status = 'Uploading picture…'; this.paintBallImage();
        try { pic.uploaded = (await this.client.uploadAttachment(pic.file)).attachment; } catch (e) { picError = `the picture could not be uploaded (${e.message})`; }
        pic.status = ''; this.paintBallImage();
      }
      if (pic.uploaded) image = { path: pic.uploaded.path, name: pic.uploaded.name || pic.name };
    }
    try {
      v = (await this.client.hub('/eightball', { method: 'POST', body: { question, ...(image ? { image } : {}) } })).verdict;
    } catch (e) {
      // 4xx: a real "not now" (empty, too long, model switching, still shaking) -> say so and keep the question
      if (e.status && e.status < 500) { this.ball.busy = false; this.paintBall(); toast(e.message, 'bad'); return; }
      const p = Math.round(Math.random() * 100); const opts = BALL_PHRASES[ballBand(p)];
      v = { question, likelihood: p, phrase: opts[Math.floor(Math.random() * opts.length)], reason: '', fallback: true, error: e.message };
    }
    if (pic && picError && !v.image) v = { ...v, image: { ok: false, name: pic.name, error: picError } };
    await new Promise((r) => setTimeout(r, Math.max(0, 900 - (Date.now() - t0)))); // let the shake play
    v = { ...v, question, at: Date.now() };
    ta.value = '';
    this.ball.busy = false; this.ball.cur = v;
    if (pic) this.setBallImage(null);
    if (v.image && !v.image.ok) toast(`Answered from your text only: ${v.image.error}.`, 'bad');
    this.ball.hist = [v, ...this.ball.hist].slice(0, BALL_MAX);
    put(BALL_KEY, JSON.stringify(this.ball.hist.map(({ raw, ...x }) => x)));
    this.paintBall();
  }
  paintBall() {
    if (!this.$?.ball) return;
    const { busy, cur, hist } = this.ball;
    const ball = this.$.ball;
    ball.dataset.ballState = busy ? 'shaking' : cur ? 'answer' : 'idle';
    ball.querySelector('[data-ball-phrase]').textContent = cur ? cur.phrase : '';
    const btn = this.$.ballForm.querySelector('button[type="submit"]');
    btn.disabled = busy; btn.textContent = busy ? 'Shaking…' : 'Shake';
    this.$.ballForm.querySelector('textarea').disabled = busy;
    this.$.ballHint.classList.toggle('hidden', !!cur || busy);
    if (busy && !cur) { this.$.ballHint.classList.remove('hidden'); this.$.ballHint.textContent = `The 8 Ball is thinking…${this.ball.img ? ' Gemini is looking at your picture,' : ''} a fast Claude or Gemini model is researching data, Local's model turns it into numbers, then TimesFM forecasts them (this can take a minute or two).`; }
    else this.$.ballHint.textContent = BALL_HINT;
    this.paintBallImage();
    const read = this.$.ballRead;
    read.classList.toggle('hidden', !cur);
    if (cur) {
      const p = Math.max(0, Math.min(100, Math.round(Number(cur.likelihood) || 0)));
      read.style.setProperty('--ball-c', ballColor(p));
      read.querySelector('[data-ball-pct]').textContent = `${p}%`;
      const g = read.querySelector('.hub-ball-gauge'); g.setAttribute('aria-valuenow', String(p));
      g.querySelector('i').style.width = `${p}%`;
      read.querySelector('.hub-ball-q').textContent = `“${cur.question}”${cur.image?.name ? ` · with picture ${cur.image.name}` : ''}`;
      read.querySelector('.hub-ball-why').textContent = cur.reason || '';
      const fc = read.querySelector('.hub-ball-fc');
      fc.textContent = cur.engine === 'timesfm' && cur.forecast?.summary ? `Forecast: ${cur.forecast.summary}` : '';
      fc.classList.toggle('hidden', !fc.textContent);
      // what the TimesFM input was built from: a dataset Hearth has, the research agent's findings (with links), the
      // picture's description, remembered figures, or the local model's own estimate
      const src = read.querySelector('.hub-ball-src');
      const srcs = Array.isArray(cur.sources) ? cur.sources.filter((x) => x && x.detail) : [];
      const links = (x) => (Array.isArray(x.urls) ? x.urls.filter((u) => /^https?:\/\//i.test(String(u))).slice(0, 3) : [])
        .map((u) => { let host = u; try { host = new URL(u).hostname.replace(/^www\./, ''); } catch { /* keep the url */ } return ` <a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(host)}</a>`; }).join('');
      src.innerHTML = srcs.length ? `<b>Sources:</b> ${srcs.map((x) => `<span class="hub-ball-src-i" data-type="${esc(x.type || '')}"><em>${esc(BALL_SRC[x.type] || 'Source:')}</em> ${esc(x.detail)}${links(x)}</span>`).join(' · ')}` : '';
      src.classList.toggle('hidden', !srcs.length);
      const note = read.querySelector('.hub-ball-note');
      const fb = cur.fallback ? `Random shake: ${cur.error || 'the local model gave no usable answer'}.${cur.raw ? ` It said: “${String(cur.raw).slice(0, 200)}”` : ''}` : '';
      // provenance: who looked at the picture, who researched, who framed, who forecast
      const helpers = [
        cur.image?.ok ? `picture described by ${cur.image.label || 'Gemini'}` : '',
        cur.research?.ok ? `researched by ${cur.research.label || 'a cloud model'}` : '',
      ].filter(Boolean).join(' · ');
      const by = cur.engine === 'timesfm'
        ? `Answered by Google TimesFM${cur.engineModel ? ` (${cur.engineModel})` : ''}${helpers ? ` · ${helpers}` : ''} · question framed by ${cur.model || 'Local\'s model'}`
        : cur.model ? `Not a TimesFM forecast: ${cur.model}'s own guess${cur.error ? ` (${cur.error})` : ''}${helpers ? ` · ${helpers}` : ''}` : '';
      const issues = [
        cur.image && !cur.image.ok ? `Picture not used: ${cur.image.error}.` : '',
        cur.research && !cur.research.ok ? (cur.research.skipped ? `No outside research: ${String(cur.research.error || '').replace(/^no research: /, '')}.` : `Research unavailable, so the local model used its own knowledge (${String(cur.research.error || '').replace(/^research failed: /, '')}).`) : '',
      ].filter(Boolean).join(' ');
      note.textContent = [fb || by, issues].filter(Boolean).join(fb ? ' ' : '. ');
      note.classList.toggle('hidden', !note.textContent);
      note.classList.toggle('neg', !!cur.fallback); note.classList.toggle('muted', !cur.fallback);
    }
    // answer and history are side-by-side scroll panes: start a newly shown answer at its top
    if (cur !== this.ball.shown) { this.ball.shown = cur; if (this.$.ballStage) this.$.ballStage.scrollTop = 0; }
    this.$.ballHist.innerHTML = `<div class="hub-ball-hist-h"><span class="muted sm">Previous questions</span>${hist.length ? '<button type="button" class="linkbtn" data-act="ball-clear">Clear</button>' : ''}</div>${hist.length
      ? hist.map((h, i) => `<button type="button" class="hub-ball-item${h === cur ? ' on' : ''}" data-act="ball-show" data-i="${i}" title="${esc(h.question)}" style="--ball-c:${ballColor(h.likelihood)}"><b>${Math.round(h.likelihood)}%</b><span class="q">${esc(h.question)}</span><span class="p">${esc(h.phrase)}</span></button>`).join('')
      : '<p class="hub-ball-hist-empty muted sm">Your past questions will show up here. Tap one to see its answer again.</p>'}`;
  }
}
