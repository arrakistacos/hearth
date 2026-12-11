// The AI tab (v2): Local, Claude and Gemini working together on the home PC.
//   top:    VRAM and Claude / Gemini consumption, the Local vs. remote slider, model + effort per agent
//   main:   the three orbs (Three.js) and the live thinking panel
//   right:  Chat and Artifacts (can be hidden completely)
// Everything comes from the hub on the home PC (/api/hub/*); see C:\HearthAI\docs\AI-HUB-DESIGN.md there.
// The old Mission Control view is in archive/ai-v1/.
import { esc } from './util.js';
import { toast, modal, confirmBox } from './ui.js';
import { HubClient } from './hub-client.js';

const AG = ['local', 'claude', 'gemini'];
const NAME = { local: 'Local', claude: 'Claude', gemini: 'Gemini', user: 'You' };
const ROLE = { local: 'proxy & lead', claude: 'code & systems', gemini: 'code, systems & media' };
const COLOR = { local: '#3ddc84', claude: '#f5c542', gemini: '#4f9bff' };
const STATE_LABEL = { offline: 'offline', idle: 'idle', thinking: 'thinking', working: 'working', waiting: 'waiting', stalled: 'stalled', recovering: 'recovering', error: 'error' };
const MODE = { relay: 'Relay: Local only routes', coordinate: 'Coordinate', 'local-first': 'Local-first' };
const ICON = {
  chat: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M3 4.5h14v9H8l-4 3v-3H3z" stroke-linejoin="round"/></svg>',
  art: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="3" y="3" width="6" height="6" rx="1"/><rect x="11" y="3" width="6" height="6" rx="1"/><rect x="3" y="11" width="6" height="6" rx="1"/><rect x="11" y="11" width="6" height="6" rx="1"/></svg>',
  side: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="2.5" y="3.5" width="15" height="13" rx="2"/><path d="M12.5 3.5v13"/></svg>',
  stop: '<svg viewBox="0 0 20 20" width="14" height="14"><rect x="5" y="5" width="10" height="10" rx="1.5" fill="currentColor"/></svg>',
  send: '<svg viewBox="0 0 20 20" width="16" height="16" fill="currentColor"><path d="M3 10l14-6-5 14-2.5-5.5z"/></svg>',
  fresh: '<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M4 10a6 6 0 1 0 2-4.5M4 3v3.5h3.5" stroke-linecap="round"/></svg>',
  levers: '<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M4 5h12M4 10h12M4 15h12"/><circle cx="8" cy="5" r="1.6" fill="var(--bg2)"/><circle cx="13" cy="10" r="1.6" fill="var(--bg2)"/><circle cx="7" cy="15" r="1.6" fill="var(--bg2)"/></svg>',
  gear: '<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="10" cy="10" r="2.6"/><path d="M10 2.5v2M10 15.5v2M2.5 10h2M15.5 10h2M4.7 4.7l1.4 1.4M13.9 13.9l1.4 1.4M4.7 15.3l1.4-1.4M13.9 6.1l1.4-1.4"/></svg>',
};
const get = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const put = (k, v) => { try { localStorage.setItem(k, v); } catch { /* fine */ } };
const pct = (x) => (x == null ? '—' : `${Math.round(x * 100)}%`);
const until = (t) => { if (!t) return ''; const m = Math.max(0, Math.round((t - Date.now()) / 60000)); return m < 60 ? `${m} min` : m < 2880 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} days`; };
const time = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const size = (n) => (n == null ? '' : n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1048576).toFixed(1)} MB`);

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
    this.s = { agents: {}, settings: null, catalog: null, messages: [], tasks: new Map(), artifacts: [], metrics: null, mode: 'coordinate', seq: 0 };
    this.sideOpen = get('hearth:hubSide') !== 'closed';
    this.pane = get('hearth:hubPane') === 'art' ? 'art' : 'chat';
    this.thinkFilter = 'all'; this.artFilter = 'all';
    this.blobs = new Map(); // artifact id -> blob: URL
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
    this.orbs?.start();
    this.load();
  }
  hide() { this.visible = false; this.orbs?.stop(); this.stream?.stop(); this.stream = null; }

  setup(err = '') {
    this.built = false; this.stream?.stop(); this.stream = null;
    this.el.innerHTML = `<div class="hub-empty"><h2>Connect to the home PC</h2>
      <p class="muted">The AI tab talks to the Hearth AI gateway on the home PC, over Tailscale.</p>
      <form class="hub-setup"><input name="url" placeholder="https://home-pc.your-tailnet.ts.net" value="${esc(this.url)}" autocomplete="off" spellcheck="false"><button class="btn primary">Connect</button></form>
      ${err ? `<p class="neg sm">${esc(err)}</p>` : ''}</div>`;
    this.el.querySelector('form').onsubmit = (e) => { e.preventDefault(); this.client.url = e.target.url.value; if (this.url) { this.built = false; this.show(); } };
  }

  build() {
    this.built = true;
    this.el.innerHTML = `<div class="hub${this.sideOpen ? '' : ' side-closed'}">
      <header class="hub-top">
        <div class="hub-meters">
          <div class="hub-meter" data-m="vram"><span class="k">VRAM</span><span class="bar"><i></i></span><span class="v">—</span></div>
          <div class="hub-meter" data-m="claude"><span class="k"><b class="dot" style="--c:${COLOR.claude}"></b>Claude</span><span class="bar"><i></i></span><span class="v">—</span></div>
          <div class="hub-meter" data-m="gemini"><span class="k"><b class="dot" style="--c:${COLOR.gemini}"></b>Gemini</span><span class="bar"><i></i></span><span class="v">—</span></div>
        </div>
        <label class="hub-share" title="How much Local does itself versus routing work to Claude and Gemini">
          <span class="k">Remote</span><input type="range" min="0" max="100" step="5" data-share><span class="k">Local</span><output data-share-out></output>
        </label>
        <div class="hub-levers">${AG.map((a) => `<div class="hub-lever" data-agent="${a}" title="${NAME[a]}: ${ROLE[a]}"><b class="dot" style="--c:${COLOR[a]}"></b><select data-model="${a}" aria-label="${NAME[a]} model"></select><select data-effort="${a}" aria-label="${NAME[a]} effort"></select></div>`).join('')}</div>
        <div class="hub-acts">
          <span class="hub-conn" title="Connection to the home PC"></span>
          <button class="icon-btn hub-lv-btn" data-act="levers" title="Models and effort">${ICON.levers}</button>
          <button class="icon-btn" data-act="stop" title="Stop everything">${ICON.stop}</button>
          <button class="icon-btn" data-act="reset" title="New conversation">${ICON.fresh}</button>
          <button class="icon-btn" data-act="setup" title="Home PC address">${ICON.gear}</button>
          <button class="icon-btn" data-act="side" title="Show or hide the chat pane">${ICON.side}</button>
        </div>
      </header>
      <div class="hub-body">
        <main class="hub-main">
          <div class="hub-stage"><canvas></canvas><div class="hub-labels">${AG.map((a) => `<div class="hub-label" data-label="${a}" style="--c:${COLOR[a]}"><b>${NAME[a]}</b><span class="st">idle</span><span class="dt"></span></div>`).join('')}</div>
            <div class="hub-fallback hidden">${AG.map((a) => `<div class="hub-fb" data-fb="${a}" style="--c:${COLOR[a]}"><i></i><b>${NAME[a]}</b><span class="st"></span></div>`).join('')}</div></div>
          <section class="hub-think">
            <div class="hub-think-h"><b>Thinking</b>
              <span class="hub-chips">${['all', ...AG].map((a) => `<button data-tf="${a}"${a !== 'all' ? ` style="--c:${COLOR[a]}"` : ''}>${a === 'all' ? 'All' : NAME[a]}</button>`).join('')}</span>
              <span class="hub-sp"></span><button class="linkbtn" data-act="think-clear">Clear</button></div>
            <div class="hub-think-log" tabindex="0"><p class="muted sm hub-think-empty">When an agent works, its reasoning and steps stream here.</p></div>
          </section>
          <form class="hub-quick hub-comp"><textarea rows="1" placeholder="Message the team…"></textarea><button class="btn primary" title="Send">${ICON.send}</button></form>
        </main>
        <aside class="hub-side">
          <nav class="hub-tabs"><button data-pane="chat" title="Chat">${ICON.chat}<span>Chat</span></button><button data-pane="art" title="Artifacts">${ICON.art}<span>Artifacts</span><span class="hub-count"></span></button></nav>
          <div class="hub-pane hub-chat"><div class="hub-msgs"></div></div>
          <div class="hub-pane hub-art"><div class="hub-chips hub-art-f">${['all', 'image', 'file', 'code', 'link'].map((k) => `<button data-af="${k}">${{ all: 'All', image: 'Pictures', file: 'Files', code: 'Code', link: 'Links' }[k]}</button>`).join('')}</div><div class="hub-art-list"></div></div>
          <form class="hub-comp"><textarea rows="2" placeholder="Message the team…"></textarea><button class="btn primary" title="Send">${ICON.send}</button></form>
        </aside>
      </div></div>`;
    const q = (s) => this.el.querySelector(s);
    this.$ = { root: q('.hub'), msgs: q('.hub-msgs'), think: q('.hub-think-log'), art: q('.hub-art-list'), share: q('[data-share]'), shareOut: q('[data-share-out]'), conn: q('.hub-conn'), canvas: q('canvas'), labels: q('.hub-labels') };
    this.paintPane(); this.paintThinkFilter(); this.paintArtFilter();
    this.el.addEventListener('click', (e) => this.click(e));
    this.el.addEventListener('change', (e) => this.change(e));
    this.el.addEventListener('submit', (e) => { e.preventDefault(); this.send(e.target.querySelector('textarea')); });
    this.el.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && e.target.matches('.hub-comp textarea') && !e.isComposing) { e.preventDefault(); this.send(e.target); } });
    this.el.addEventListener('input', (e) => { if (e.target.matches('.hub-comp textarea')) { const t = e.target; t.style.height = 'auto'; t.style.height = `${Math.min(t.scrollHeight, 180)}px`; } if (e.target === this.$.share) this.paintShare(Number(e.target.value)); });
    for (const box of [this.$.msgs, this.$.think]) box.addEventListener('scroll', () => { box._pinned = box.scrollHeight - box.scrollTop - box.clientHeight < 60; });
    this.$.msgs._pinned = true; this.$.think._pinned = true;
    // the orbs load on their own: without WebGL (or if the file can't be fetched) the tab still works
    import('./hub-orbs.js').then((m) => {
      try {
        this.orbs = m.createOrbs(this.$.canvas, { onPick: (id) => { this.thinkFilter = id || 'all'; this.paintThinkFilter(); } });
        this.orbs.onFrame = () => this.placeLabels();
        for (const a of AG) this.orbs.setState(a, this.s.agents[a]?.state || 'idle');
        if (this.visible) this.orbs.start();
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
      const el = this.$.labels.querySelector(`[data-label="${a}"]`); const s = this.orbs.screen(a);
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
    this.s.tasks = new Map(st.tasks.map((t) => [t.id, t])); this.s.artifacts = st.artifacts; this.s.metrics = st.metrics; this.s.mode = st.mode; this.s.seq = st.seq;
    this.paintLevers(); this.paintShare(); this.paintMetrics(); this.paintAgents(); this.paintMessages(); this.paintArtifacts(); this.paintComposer();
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
      case 'settings': this.s.settings = ev.settings; this.s.mode = ev.mode; this.paintLevers(); this.paintShare(); break;
      case 'metrics': this.s.metrics = ev.metrics; this.paintMetrics(); break;
      case 'round': if (ev.round?.reset) { this.s.messages = []; this.paintMessages(); } break;
      default: break;
    }
  }
  async reloadArtifacts() { try { this.s.artifacts = (await this.client.hub('/artifacts')).artifacts; this.paintArtifacts(); } catch { /* next time */ } }

  // ------------------------------------------------------------ actions
  async send(ta) {
    const text = ta.value.trim(); if (!text) return;
    ta.value = ''; ta.style.height = '';
    try { await this.client.hub('/messages', { method: 'POST', body: { text } }); } catch (e) { ta.value = text; toast(e.message, 'bad'); }
  }
  async setSettings(body) {
    try { const j = await this.client.hub('/settings', { method: 'POST', body }); this.s.settings = j.settings; this.paintLevers(); this.paintShare(); } catch (e) { toast(e.message, 'bad'); this.paintLevers(); this.paintShare(); }
  }
  click(e) {
    const b = e.target.closest('button'); if (!b) return;
    const act = b.dataset.act;
    if (b.dataset.pane) { this.pane = b.dataset.pane; put('hearth:hubPane', this.pane); if (!this.sideOpen) this.toggleSide(true); this.paintPane(); return; }
    if (b.dataset.tf) { this.thinkFilter = b.dataset.tf; this.paintThinkFilter(); return; }
    if (b.dataset.af) { this.artFilter = b.dataset.af; this.paintArtFilter(); this.paintArtifacts(); return; }
    if (act === 'side') return this.toggleSide();
    if (act === 'levers') { this.$.root.classList.toggle('levers-open'); requestAnimationFrame(() => this.orbs?.resize()); return; }
    if (act === 'setup') return this.setup();
    if (act === 'stop') return this.client.hub('/stop', { method: 'POST', body: {} }).then(() => toast('Stopped')).catch((er) => toast(er.message, 'bad'));
    if (act === 'stop-task') return this.client.hub('/stop', { method: 'POST', body: { taskId: b.dataset.task } }).catch((er) => toast(er.message, 'bad'));
    if (act === 'reset') return confirmBox('Start a new conversation? The current one is kept on the home PC, and the shared files stay as they are.', 'New conversation').then((ok) => ok && this.client.hub('/reset', { method: 'POST', body: {} }).then(() => { this.s.messages = []; this.paintMessages(); this.clearThink(); }).catch((er) => toast(er.message, 'bad')));
    if (act === 'think-clear') return this.clearThink();
    if (act === 'art-open') return this.openArtifact(b.dataset.id, false);
    if (act === 'art-save') return this.openArtifact(b.dataset.id, true);
    if (act === 'art-copy') { const a = this.s.artifacts.find((x) => x.id === b.dataset.id); navigator.clipboard?.writeText(a?.text || a?.url || '').then(() => toast('Copied')); }
  }
  change(e) {
    const t = e.target;
    if (t === this.$.share) return this.setSettings({ localShare: Number(t.value) });
    if (t.dataset.model) return this.setSettings({ agents: { [t.dataset.model]: { model: t.value } } });
    if (t.dataset.effort) return this.setSettings({ agents: { [t.dataset.effort]: { effort: t.value } } });
  }
  toggleSide(open = !this.sideOpen) { this.sideOpen = open; put('hearth:hubSide', open ? 'open' : 'closed'); this.$.root.classList.toggle('side-closed', !open); if (open && this.pane === 'chat') this.$.root.classList.remove('unread'); requestAnimationFrame(() => this.orbs?.resize()); }
  async openArtifact(id, download) {
    const a = this.s.artifacts.find((x) => x.id === id); if (!a) return;
    if (a.url) { window.open(a.url, '_blank', 'noopener'); return; }
    if (a.text != null) { modal(a.name, `<pre class="hub-code"><code>${esc(a.text)}</code></pre>`, { wide: true, actions: [{ label: 'Copy', action: () => navigator.clipboard?.writeText(a.text) }, { label: 'Close', primary: true }] }); return; }
    try {
      const r = await this.client.api(`/api/hub/artifacts/${id}${download ? '?download=1' : ''}`, { raw: true });
      const url = URL.createObjectURL(await r.blob());
      if (download) { const l = document.createElement('a'); l.href = url; l.download = a.name.split('/').pop(); l.click(); setTimeout(() => URL.revokeObjectURL(url), 30_000); }
      else if (a.kind === 'image') modal(a.name, `<img class="hub-big" src="${url}" alt="">`, { wide: true, actions: [{ label: 'Download', action: () => this.openArtifact(id, true) }, { label: 'Close', primary: true }] });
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
    const age = (t) => { if (!t) return ''; const m = Math.max(0, Math.round((Date.now() - t) / 60000)); return m < 1 ? ' · updated just now' : m < 60 ? ` · updated ${m}m ago` : ` · updated ${Math.round(m / 60)}h ago`; };
    const winLine = (label, w) => (w ? `${label}: ${pct(1 - w.used)} left (${pct(w.used)} used${w.resetsAt ? `, resets in ${until(w.resetsAt)}` : ''})` : `${label}: —`);
    for (const p of ['claude', 'gemini']) {
      const u = m[p]; const hub = m.hub?.[p];
      const tok = hub ? ` · this hub: ${hub.tasks} task${hub.tasks === 1 ? '' : 's'}, ${Math.round((hub.in + hub.out) / 1000)}k tokens` : '';
      if (!u || u.level === 'unknown' || (!u.five && !u.week)) { set(p, 0, '—', `No ${NAME[p]} usage numbers yet${tok}`); continue; }
      const worstUsed = Math.max(u.five?.used ?? 0, u.week?.used ?? 0);
      const leftFrac = u.left != null ? u.left : (u.level === 'out' ? 0 : Math.max(0, 1 - worstUsed));
      const detail = `${NAME[p]}: ${pct(leftFrac)} left · ${winLine('5h', u.five)} · ${winLine('weekly', u.week)}${age(u.at)}${tok}`;
      set(p, leftFrac, `${pct(leftFrac)} left`, detail, u.level);
    }
  }
  paintShare(v = this.s.settings?.localShare ?? 50) {
    if (!this.$) return;
    if (document.activeElement !== this.$.share) this.$.share.value = v;
    const mode = v <= 20 ? 'relay' : v >= 80 ? 'local-first' : 'coordinate';
    this.$.shareOut.textContent = `${v}% · ${MODE[mode]}`;
    this.$.share.style.setProperty('--p', `${v}%`);
  }
  paintLevers() {
    const st = this.s.settings, cat = this.s.catalog; if (!st || !this.$) return;
    for (const a of AG) {
      const ms = this.el.querySelector(`[data-model="${a}"]`); const es = this.el.querySelector(`[data-effort="${a}"]`);
      const models = [...new Set([...(cat?.[a]?.models || []), st.agents[a].model])];
      const efforts = cat?.[a]?.efforts || [st.agents[a].effort];
      ms.innerHTML = models.map((m) => `<option${m === st.agents[a].model ? ' selected' : ''}>${esc(m)}</option>`).join('');
      es.innerHTML = efforts.map((x) => `<option value="${esc(x)}"${x === st.agents[a].effort ? ' selected' : ''}>${esc(x)}</option>`).join('');
    }
  }
  paintAgents() {
    if (!this.$) return;
    for (const a of AG) {
      const s = this.s.agents[a] || { state: 'idle' };
      this.orbs?.setState(a, s.state);
      for (const el of this.el.querySelectorAll(`[data-label="${a}"], [data-fb="${a}"]`)) {
        el.dataset.state = s.state;
        el.querySelector('.st').textContent = STATE_LABEL[s.state] || s.state;
        const dt = el.querySelector('.dt'); if (dt) dt.textContent = ['idle', 'offline'].includes(s.state) ? ROLE[a] : (s.detail || '').replace(/\[\[[^\]]*(\]\]|$)/g, '').trim().slice(0, 70);
      }
      this.el.querySelector(`.hub-lever[data-agent="${a}"]`)?.setAttribute('data-state', s.state);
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
    const cls = ['hub-msg', m.from === 'user' ? 'mine' : '', m.error ? 'err' : '', m.question && m.to === 'user' ? `q${!m.taskId || this.openQuestion(m.taskId) ? ' ask' : ''}` : '', m.kind === 'wrap' ? 'wrap' : ''].filter(Boolean).join(' ');
    return `<div class="${cls}" data-from="${m.from}"${m.taskId ? ` data-task="${esc(m.taskId)}"` : ''} style="--c:${COLOR[m.from] || 'var(--accent)'}">
      <div class="hub-msg-h"><b>${esc(route)}</b>${m.question && m.to === 'user' ? '<span class="chip hub-flag q-flag">needs your answer</span>' : ''}${meta}</div>
      <div class="hub-md">${md(strip(m.text))}</div>${files}${conf}${m.taskId && m.from !== 'user' ? `<div class="hub-inl" data-task="${esc(m.taskId)}"></div>` : ''}</div>`;
  }
  paintMessages() {
    if (!this.$) return;
    const ms = this.s.messages;
    this.$.msgs.innerHTML = ms.length ? ms.map((m) => this.messageHTML(m)).join('') : `<div class="hub-hello"><p><b>Local</b> is your proxy and makes sure every task gets finished, <b>Claude</b> does coding &amp; systems, and <b>Gemini</b> does coding, systems &amp; media.</p><p class="muted sm">Ask for anything; Local balances work between Claude and Gemini based on remaining usage.</p></div>`;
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
    for (const ta of this.el.querySelectorAll('.hub-comp textarea')) ta.placeholder = waiting ? `Answer ${NAME[waiting.agent]}'s question…` : busy.length ? 'Message the team (they\'re working; this waits its turn)…' : 'Message the team…';
  }

  // ------------------------------------------------------------ painting: artifacts
  paintArtFilter() { this.el.querySelectorAll('[data-af]').forEach((b) => b.classList.toggle('on', b.dataset.af === this.artFilter)); }
  paintArtifacts() {
    if (!this.$) return;
    const all = this.s.artifacts || [];
    this.el.querySelector('.hub-count').textContent = all.length ? String(all.length) : '';
    const list = all.filter((a) => this.artFilter === 'all' || a.kind === this.artFilter);
    if (!list.length) { this.$.art.innerHTML = '<p class="muted sm hub-note">Pictures, files, code and links the agents make show up here.</p>'; return; }
    const imgs = list.filter((a) => a.kind === 'image'); const rest = list.filter((a) => a.kind !== 'image');
    this.$.art.innerHTML = `${imgs.length ? `<div class="hub-grid">${imgs.map((a) => `<button class="hub-thumb" data-act="art-open" data-id="${a.id}" title="${esc(a.name)}" style="--c:${COLOR[a.by] || '#888'}"><img data-blob="${a.id}" alt="${esc(a.name)}"><span>${esc(a.name.split('/').pop())}</span></button>`).join('')}</div>` : ''}
      ${rest.map((a) => `<div class="hub-ai" style="--c:${COLOR[a.by] || '#888'}"><b class="dot"></b><div class="hub-ai-m"><div class="n">${esc(a.name)}</div><div class="muted sm">${{ file: 'File', code: 'Code', link: 'Link' }[a.kind] || a.kind} · ${NAME[a.by] || a.by} · ${time(a.at)}${a.size ? ` · ${size(a.size)}` : ''}</div></div>
        <span class="hub-ai-a">${a.kind === 'link' ? `<a class="linkbtn" href="${esc(a.url)}" target="_blank" rel="noopener noreferrer">Open</a>` : `<button class="linkbtn" data-act="art-open" data-id="${a.id}">Open</button>`}${a.kind === 'file' ? `<button class="linkbtn" data-act="art-save" data-id="${a.id}">Save</button>` : ''}${a.kind === 'code' || a.kind === 'link' ? `<button class="linkbtn" data-act="art-copy" data-id="${a.id}">Copy</button>` : ''}</span></div>`).join('')}`;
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
      b.innerHTML = imgs.slice(0, 8).map((a) => `<button class="hub-thumb" data-act="art-open" data-id="${a.id}" title="${esc(a.name)}"><img data-blob="${a.id}" alt="${esc(a.name)}"></button>`).join('');
    }
    this.thumbs(this.$.msgs);
  }
  // thumbnails: fetched with the sign-in header when they scroll into view, cached for the session
  thumbs(root) {
    const io = new IntersectionObserver((ents) => {
      for (const en of ents) {
        if (!en.isIntersecting) continue; io.unobserve(en.target);
        const id = en.target.dataset.blob;
        const p = this.blobs.get(id) || this.client.blobUrl(`/api/hub/artifacts/${id}`).catch(() => '');
        this.blobs.set(id, p); p.then((u) => { if (!u) return; if (root === this.$.msgs) en.target.onload = () => this.follow(root); en.target.src = u; });
      }
    }, { root });
    root.querySelectorAll('img[data-blob]:not([src])').forEach((i) => io.observe(i));
  }
}
