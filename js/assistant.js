// AI view: chat with Claude and the models on the home PC; make pictures, short videos and speech.
// Everything goes through the Hearth AI gateway on that PC (reached privately over Tailscale), which
// checks the same Google sign-in Hearth uses. Chats are kept in this browser only, never in Firestore;
// what they make (and anything saved from them) is kept as artifacts on the home PC and in Google Drive.
import { esc, uid } from './util.js';
import { modal, h, toast, confirmBox, showMenu } from './ui.js';
import { MissionControl } from './mission.js';
import { mountUsageMeters } from './usage-meter.js';
import { mountOwnershipSlider } from './ownership-slider.js';
import { ArtifactStore, extFor, slug, copyText } from './artifacts.js';
import { subchats, turnHTML, followScroll, paintTurns, talkDate } from './dialogues.js';
// full screen is optional: loaded on its own, so if its file can't be fetched (a flaky connection, a blocker
// extension) only the full-screen button is missing, not the whole app (2026-12-09)
const SCREEN = import('./ai-screen.js').catch((e) => { console.warn('full screen unavailable:', e.message); return null; });
const toggleFullscreen = () => SCREEN.then((m) => m?.toggleFullscreen());
const exitFullscreen = () => SCREEN.then((m) => m?.exitFullscreen());
const paintFullscreenButton = (b) => SCREEN.then((m) => { if (m) m.paintFullscreenButton(b); else b?.remove(); });

const K = { url: 'hearth:aiUrl', chats: 'hearth:aiChats', model: 'hearth:aiModel', tab: 'hearth:aiTab', key: 'hearth:aiKey', clock: 'hearth:aiClock', dev: 'hearth:aiDevice', asked: 'hearth:aiShareAsked' };
const TABS = [['mission', 'Mission'], ['files', 'Artifacts'], ['image', 'Pictures'], ['video', 'Video'], ['speech', 'Voice'], ['models', 'Models']];
const SOURCE_OF = { image: 'pictures', video: 'video', speech: 'voice' };
const MAX_CHATS = 60;
const get = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const put = (k, v) => { try { localStorage.setItem(k, v); return true; } catch { return false; } };
// chats as saved in this browser: without the screenshots a running agent's steps carry as data URLs (about 1 MB each;
// localStorage holds about 5 MB). They stay on screen while the page is open, and the files stay in the workspace.
const forDisk = (chats) => JSON.stringify(chats, (k, v) => (k === 'image' && typeof v === 'string' && v.startsWith('data:') ? undefined : v));
// this device, so a reply it started can be told apart from one followed from another device
const DEVICE = get(K.dev) || (() => { const d = Math.random().toString(36).slice(2, 10); put(K.dev, d); return d; })();
// what a chat looks like on the home PC: no per-device or in-flight bits
const wireChat = (c) => JSON.parse(JSON.stringify(c, (k, v) => (['answering', 'dirty', 'rev', 'local', 'share', 'progress', 'stale'].includes(k) ? undefined : k === 'status' ? '' : v)));
// a cheap fingerprint of what a chat says, to see whether it changed since it was last shared
const sigOf = (c) => JSON.stringify([c.title, c.model, c.projectId || '', c.mission || '', c.messages.map((m) => [m.role, m.at, (m.content || '').length, (m.reasoning || '').length, (m.parts || []).length, m.live ? 1 : 0, m.runId || '', m.error || '', m.stopped ? 1 : 0, (m.images || []).length, (m.dialogues || []).length])]);
// Two copies of one chat changed on different devices: keep every message from both. Where both have the same
// message, keep the finished, fuller one. Title, model and project come from the copy changed last.
function mergeChat(server, local) {
  const key = (m, i) => `${m.role}:${m.at ?? `i${i}`}`;
  const size = (m) => (m.content || '').length + (m.reasoning || '').length + (m.parts || []).length * 50 + (m.dialogues || []).length * 50;
  const pick = (a, b) => (!!a.live !== !!b.live ? (a.live ? b : a) : size(b) > size(a) ? b : a);
  const mine = new Map(local.messages.map((m, i) => [key(m, i), m]));
  const seen = new Set();
  const messages = server.messages.map((m, i) => { const k = key(m, i); seen.add(k); return mine.has(k) ? pick(m, mine.get(k)) : m; });
  const extra = local.messages.filter((m, i) => !seen.has(key(m, i)));
  const newer = (local.updated || 0) > (server.updated || 0) ? local : server;
  return { ...server, title: newer.title, model: newer.model, projectId: newer.projectId, messages: [...messages, ...extra], updated: Math.max(server.updated || 0, local.updated || 0), rev: server.rev };
}
const fmtSecs = (s) => (s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`);
const fileToDataURL = (f) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(f); });
const b64ToBlob = (b64, type) => { const bin = atob(b64); const a = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i); return new Blob([a], { type }); };
const AUTO_ICON = ['🔒', '🛡️', '⚡', '🚀', '🔓']; // SYSOPS autonomy levels 0-4 (4: Unrestricted, never asks)
// the "↓ Latest" button at the foot of a message box, shown while its reader has scrolled up
const LATEST = '<div class="ai-latest-wrap"><button type="button" class="ai-latest" aria-label="Jump to the latest message">↓ Latest</button></div>';
// Make element a look like b, changing only what differs, so the nodes the reader is looking at stay put.
// A <details> keeps the open state its reader chose; otherwise it follows the markup (data-o marks "open").
function morph(a, b) {
  if (a.nodeType !== b.nodeType || a.nodeName !== b.nodeName) { a.replaceWith(b); return; }
  if (a.nodeType !== 1) { if (a.nodeValue !== b.nodeValue) a.nodeValue = b.nodeValue; return; }
  if (a.isEqualNode(b)) return;
  const det = a.nodeName === 'DETAILS';
  if (det && !a._user && a.hasAttribute('data-o') !== b.hasAttribute('data-o')) a.open = b.hasAttribute('data-o');
  for (const { name, value } of [...b.attributes]) if (!(det && name === 'open') && a.getAttribute(name) !== value) a.setAttribute(name, value);
  for (const { name } of [...a.attributes]) if (!(det && name === 'open') && !b.hasAttribute(name)) a.removeAttribute(name);
  const ak = [...a.childNodes]; const bk = [...b.childNodes];
  bk.forEach((n, i) => (i < ak.length ? morph(ak[i], n) : a.append(n)));
  for (let i = bk.length; i < ak.length; i++) ak[i].remove();
}
// a reply whose connection dropped: shown while the app reconnects to it
const LOST = 'Connection to the home PC lost; reconnecting…';
// wait before reconnecting, but try at once when the phone comes back (screen on, back online)
function waitToRetry(ms, signal) {
  return new Promise((done) => {
    const finish = () => { clearTimeout(t); document.removeEventListener('visibilitychange', vis); window.removeEventListener('online', finish); signal?.removeEventListener('abort', finish); done(); };
    const vis = () => { if (document.visibilityState === 'visible') finish(); };
    const t = setTimeout(finish, ms);
    document.addEventListener('visibilitychange', vis); window.addEventListener('online', finish); signal?.addEventListener('abort', finish);
  });
}
function pickFile(accept) { return new Promise((res) => { const i = h(`<input type="file" accept="${accept}" style="position:fixed;left:-999px">`); document.body.append(i); i.onchange = () => { res(i.files[0] || null); i.remove(); }; i.click(); }); }

// ------------------------------------------------------------------ markdown (escaped first, so model output can't inject HTML)
function inline(s) {
  const codes = [];
  let t = esc(s).replace(/`([^`\n]+)`/g, (_, c) => { codes.push(c); return `\u0000${codes.length - 1}\u0000`; });
  t = t.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, l, u) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${l}</a>`)
    .replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, (_, p, u) => `${p}<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`)
    .replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>').replace(/(^|[^*\w])\*([^*\n]+)\*(?!\w)/g, '$1<i>$2</i>')
    .replace(/~~([^~\n]+)~~/g, '<s>$1</s>');
  return t.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[i]}</code>`);
}
function blocks(text) {
  const lines = text.split('\n'); const out = []; let i = 0;
  const cells = (l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
  while (i < lines.length) {
    const l = lines[i];
    if (!l.trim()) { i++; continue; }
    let m;
    if ((m = /^(#{1,6})\s+(.*)$/.exec(l))) { const n = Math.min(6, m[1].length + 2); out.push(`<h${n}>${inline(m[2])}</h${n}>`); i++; continue; }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) { out.push('<hr>'); i++; continue; }
    if (/^\s*\|/.test(l) && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
      const head = cells(l); i += 2; const rows = [];
      while (i < lines.length && /^\s*\|/.test(lines[i])) rows.push(cells(lines[i++]));
      out.push(`<div class="md-tbl"><table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
      continue;
    }
    if (/^\s*>/.test(l)) { const q = []; while (i < lines.length && /^\s*>/.test(lines[i])) q.push(lines[i++].replace(/^\s*>\s?/, '')); out.push(`<blockquote>${blocks(q.join('\n'))}</blockquote>`); continue; }
    if (/^\s*([-*+]|\d+[.)])\s+/.test(l)) {
      const ordered = /^\s*\d/.test(l); const items = [];
      while (i < lines.length && (/^\s*([-*+]|\d+[.)])\s+/.test(lines[i]) || (/^\s{2,}\S/.test(lines[i]) && items.length))) {
        const li = lines[i++];
        if (/^\s*([-*+]|\d+[.)])\s+/.test(li) && !/^\s{4,}/.test(li)) items.push(li.replace(/^\s*([-*+]|\d+[.)])\s+/, ''));
        else items[items.length - 1] += `\n${li.trim()}`;
      }
      const tag = ordered ? 'ol' : 'ul';
      out.push(`<${tag}>${items.map((x) => `<li>${inline(x).replace(/\n/g, '<br>')}</li>`).join('')}</${tag}>`);
      continue;
    }
    const p = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|\s*>|\s*([-*+]|\d+[.)])\s+|\s*\|)/.test(lines[i])) p.push(lines[i++]);
    if (!p.length) p.push(lines[i++]);
    out.push(`<p>${p.map(inline).join('<br>')}</p>`);
  }
  return out.join('');
}
export function md(src) {
  return String(src || '').split('```').map((part, i) => {
    if (i % 2 === 0) return blocks(part);
    const nl = part.indexOf('\n'); const lang = nl > 0 ? part.slice(0, nl).trim() : ''; const code = nl >= 0 ? part.slice(nl + 1) : part;
    return `<pre class="md-code"${lang ? ` data-lang="${esc(lang)}"` : ''}><span class="md-cb"><button class="linkbtn" data-act="code-copy">Copy</button><button class="linkbtn" data-act="code-save" title="Keep this code as an artifact">Save</button></span><code>${esc(code.replace(/\n$/, ''))}</code></pre>`;
  }).join('');
}

// ------------------------------------------------------------------ view
export class AssistantView {
  constructor(app, el) {
    this.app = app; this.el = el;
    // chat lives in Mission Control's side panel now, so a saved 'chat' tab (or anything unknown) opens Mission
    this.tab = TABS.some(([k]) => k === get(K.tab)) ? get(K.tab) : 'mission';
    this.md = md; // for Mission Control, which can't import this file (it is imported by it)
    this.models = []; this.serverUp = null; this.skills = null;
    this.chats = (() => { try { return JSON.parse(get(K.chats) || '[]'); } catch { return []; } })();
    // rename migration: saved chats may still say blackbox (now blackops)
    for (const c of this.chats) { if (c.mission === 'blackbox') c.mission = 'blackops'; if (c.model === 'blackbox') c.model = 'blackops'; }
    // the household's shared chats: what this device last pulled (clock) and last pushed (fingerprints)
    this.clock = Number(get(K.clock)) || 0;
    this.sent = new Map(this.chats.filter((c) => c.rev != null && !c.dirty).map((c) => [c.id, sigOf(c)]));
    this.pushQ = new Set();
    setInterval(() => { if (this.visible && document.visibilityState === 'visible') this.sync(); }, 5000);
    document.addEventListener('visibilitychange', () => { if (this.visible && document.visibilityState === 'visible') this.sync(); });
    this.chatId = null; this.busy = null; this.attach = [];
    this.listeners = []; // (reply, event, chat) for every streamed chat event; Mission Control listens
    this.mission = new MissionControl(this);
    mountUsageMeters(this); // Claude / Gemini budget tanks in Mission Control's top bar
    mountOwnershipSlider(this); // the local ownership slider pill, next to the tanks
    this.gallery = []; this.jobs = new Map();
    this.imgSrc = null; this.vidSrc = null; this.voiceClip = null;
    this.chatPane = 'conv';
    this.subOpen = new Map(); // chat id -> whether its agent conversations are listed under it
    this.art = new ArtifactStore(this);
    this.art.on(() => this.paintArtifacts());
    el.addEventListener('click', (e) => this.click(e));
    // pasting (Ctrl+V) while an artifacts list is open saves what was copied
    document.addEventListener('paste', (e) => {
      if (!this.visible || e.target.closest?.('input, textarea, [contenteditable]')) return;
      const meta = this.pasteTarget(); if (meta) this.art.onPaste(e, meta);
    });
    el.addEventListener('keydown', (e) => this.key(e));
    el.addEventListener('input', (e) => { if (e.target.matches('.ai-comp textarea')) this.grow(e.target); });
    el.addEventListener('change', (e) => {
      if (e.target.matches('[data-model]')) { put(K.model, e.target.value); this.paintModelNote(); }
      if (e.target.matches('[data-files-project]')) { this.art.filter.project = e.target.value; this.paintFiles(); }
      if (e.target.matches('.ai-attach input')) this.handleAttachFile(e.target).catch(() => {});
    });
    // remember which command cards are open, so redraws while a reply streams don't fold them
    this.openTools = new Set();
    // (a click on the summary, not the toggle event: redraws open and close these too, and that isn't the person)
    el.addEventListener('click', (e) => {
      const d = e.target.closest?.('summary')?.parentElement; if (d?.tagName !== 'DETAILS') return;
      d._user = true; // a section the person opened or closed stays that way while the reply streams
      const id = d.dataset.tool; if (id) d.open ? this.openTools.delete(id) : this.openTools.add(id); // d.open is still the old state here
    }, true);
    // Following the reply: a message box is "pinned" while its reader is at the bottom. Pinned, it follows the
    // stream; scrolled up, nothing moves under the reader's finger and a "↓ Latest" button appears.
    // (scroll doesn't bubble, so these are caught in the capture phase; Mission Control's box is inside el too)
    el.addEventListener('scroll', (e) => {
      const box = e.target; if (!box.classList?.contains('ai-msgs')) return;
      this.setPin(box, box.scrollHeight - box.scrollTop - box.clientHeight < 80);
    }, true);
    el.addEventListener('wheel', (e) => { const box = e.target.closest?.('.ai-msgs'); if (box && e.deltaY < 0 && box.scrollHeight > box.clientHeight) this.setPin(box, false); }, { capture: true, passive: true });
    el.addEventListener('touchstart', (e) => { const box = e.target.closest?.('.ai-msgs'); if (box) box._touch = true; }, { capture: true, passive: true });
    const lift = (e) => { const box = e.target.closest?.('.ai-msgs'); if (box) box._touch = false; };
    el.addEventListener('touchend', lift, { capture: true, passive: true }); el.addEventListener('touchcancel', lift, { capture: true, passive: true });
    el.addEventListener('click', (e) => { const b = e.target.closest?.('.ai-latest'); if (!b) return; e.stopPropagation(); this.toBottom(b.closest('.ai-msgs')); }, true);
    setInterval(() => { if (this.visible && this.tab === 'models') this.loadModels().then(() => this.paintModels()); }, 5000);
  }

  // ------------------------------------------------------------ gateway
  get url() { return (get(K.url) || this.app.getShared?.().aiGateway || '').trim().replace(/\/+$/, ''); }
  // A fresh Google token when there is internet; otherwise this device's key from the home PC (valid 30
  // days, renewed whenever a Google token works), so AI keeps working on the home Wi-Fi without internet.
  async auth() {
    if (!this.app.fb) throw new Error('AI needs a Google sign-in (local mode has none).');
    let token = null;
    try { token = await Promise.race([this.app.fb.idToken(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 6000))]); } catch { /* offline */ }
    let key = null; try { key = JSON.parse(get(K.key) || 'null'); } catch { /* none */ }
    if (token) {
      if ((!key || key.exp - Date.now() < 20 * 86_400_000) && !this._keying && this.url) {
        this._keying = fetch(`${this.url}/api/session`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } })
          .then((r) => (r.ok ? r.json() : null)).then((j) => { if (j?.key) put(K.key, JSON.stringify(j)); }).catch(() => {}).finally(() => { this._keying = null; });
      }
      return token;
    }
    if (key?.key && key.exp > Date.now()) return key.key;
    throw new Error('AI needs a Google sign-in, and this device has no saved key yet. Connect to the internet once.');
  }
  async api(path, { method = 'GET', body, signal, raw = false, headers: extra = {} } = {}) {
    if (!this.url) throw new Error('Set the AI server address first (⚙).');
    const token = await this.auth();
    const headers = { Authorization: `Bearer ${token}`, ...extra };
    if (body !== undefined && !(body instanceof FormData) && !(body instanceof Blob)) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(body); }
    let r;
    try { r = await fetch(this.url + path, { method, headers, body, signal }); } catch (e) {
      if (e.name === 'AbortError') throw e;
      throw new Error(`Can't reach the AI server. Check that the home PC is on and Tailscale is connected on this device.`);
    }
    if (raw && r.ok) return r;
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error || `AI server answered ${r.status}`), { status: r.status, body: j });
    return j;
  }
  async loadModels() {
    try { const j = await this.api('/api/models'); this.models = j.models || []; this.serverUp = j.serverUp; this.conn = 'ok'; } catch (e) { this.conn = e.message; }
    if (this.conn === 'ok' && !this.me) { try { this.me = await this.api('/api/me'); } catch { /* older gateway */ } this.paintModelNote(); }
    this.paintConn();
  }
  chatModels() { return this.models.filter((m) => m.kind === 'chat'); }
  model(id) { return this.models.find((m) => m.id === id); }
  // models that may use the home PC's terminal for this person (set on the gateway)
  canTerm(id) { return !!this.me?.terminal?.includes(id); }
  // Terminal tools are on by default for every built-in agent (the gateway still gates risky steps behind Allow);
  // only custom consoles have a per-console permission (set in the console editor).
  termOn(id) { return this.canTerm(id); }

  // ------------------------------------------------------------ shell
  show() {
    this.visible = true;
    if (!this.el.querySelector('.ai-wrap')) {
      this.el.innerHTML = `<div class="ai-wrap"><div class="ai-h"><h1>AI</h1>
        <nav class="ai-tabs">${TABS.map(([k, l]) => `<button data-ai-tab="${k}">${l}</button>`).join('')}</nav>
        <span class="ai-conn" title=""></span><button class="icon-btn" data-act="setup" title="AI server settings">⚙</button><button type="button" class="icon-btn ai-fsbtn" data-act="fullscreen"></button></div>
        <div class="ai-body"></div></div>`;
      paintFullscreenButton(this.el.querySelector('.ai-fsbtn'));
      this.renderTab();
    }
    if (!this.url) { this.renderTab(); return; }
    if (this.tab === 'mission' && this.el.querySelector('.mc')) this.mission.start();
    this.loadModels().then(() => {
      if (this.tab === 'mission') { this.fillModelSelect(); } if (this.tab === 'models') this.paintModels();
      if (this.conn === 'ok') { this.art.warnExpiring(); this.sync(); this.loadAutonomy(); }
    });
  }
  hide() { this.visible = false; this.mission.stop(); exitFullscreen(); }
  setTab(t) { if (t === 'chat') t = 'mission'; if (this.tab === 'mission' && t !== 'mission') this.mission.stop(); this.tab = t; put(K.tab, t); this.renderTab(); if (t === 'models') this.loadModels().then(() => this.paintModels()); }
  paintConn() {
    const c = this.el.querySelector('.ai-conn'); if (!c) return;
    const ok = this.conn === 'ok';
    c.className = `ai-conn ${ok ? (this.serverUp ? 'ok' : 'warn') : 'bad'}`;
    c.textContent = ok ? (this.serverUp ? 'Connected' : 'Connected · local models off') : 'Not connected';
    c.title = ok ? (this.serverUp ? '' : 'The home PC is reachable but its model server is off. Claude still works.') : this.conn || '';
  }
  renderTab() {
    this.el.querySelectorAll('[data-ai-tab]').forEach((b) => b.classList.toggle('on', b.dataset.aiTab === this.tab));
    const body = this.el.querySelector('.ai-body');
    if (!this.app.fb) { body.innerHTML = `<div class="ai-empty"><div class="big">✦</div><p>AI needs Hearth's Google sign-in, so it isn't available in local mode.</p></div>`; return; }
    if (!this.url) {
      body.innerHTML = `<div class="ai-empty"><div class="big">✦</div><h2>Connect to the AI server</h2>
        <p>AI runs on the home PC. This device reaches it privately through Tailscale, so install Tailscale here and sign in to the same tailnet first.</p>
        <button class="btn primary" data-act="setup">Set the server address…</button></div>`;
      return;
    }
    this.el.querySelector('.ai-wrap')?.classList.toggle('ai-full', this.tab === 'mission');
    if (this.tab === 'mission') this.mission.render(body);
    else if (this.tab === 'files') this.renderFiles();
    else if (this.tab === 'image') this.renderImage();
    else if (this.tab === 'video') this.renderVideo();
    else if (this.tab === 'speech') this.renderSpeech();
    else this.renderModels();
  }
  setup() {
    const body = h(`<div class="form ai-setup"><label>AI server address<input name="url" placeholder="https://your-pc.your-tailnet.ts.net" value="${esc(this.url)}"></label>
      <p class="muted sm">The address <code>tailscale serve</code> gives the home PC. Saved for both of you in this session's settings, and on this device.</p>
      <div class="ai-test muted sm"></div></div>`);
    const test = async () => {
      const out = body.querySelector('.ai-test'); const u = body.querySelector('[name=url]').value.trim().replace(/\/+$/, '');
      out.textContent = 'Checking…';
      try { const r = await fetch(`${u}/api/health`); const j = await r.json(); out.textContent = j.ok ? `✓ Reached the AI server${j.modelServer ? '' : ' (its model server is off right now)'}.` : 'That address answered, but not like the AI server.'; } catch { out.textContent = '✕ Could not reach it from this device. Is Tailscale on here?'; }
    };
    modal('AI server', body, { actions: [{ label: 'Test', action: () => { test(); return false; } }, { label: 'Cancel' }, { label: 'Save', primary: true, action: () => {
      const u = body.querySelector('[name=url]').value.trim().replace(/\/+$/, '');
      if (u && !/^https?:\/\//.test(u)) { toast('The address starts with https://', 'err'); return false; }
      put(K.url, u); this.app.setShared?.({ aiGateway: u }, true);
      this.el.innerHTML = ''; this.show();
    } }] });
  }

  click(e) {
    const t = e.target.closest('[data-ai-tab],[data-act]'); if (!t || !this.el.contains(t)) return;
    if (t.dataset.aiTab) return this.setTab(t.dataset.aiTab);
    const a = t.dataset.act, id = t.dataset.id;
    if (a.startsWith('art-')) { e.stopPropagation(); return this.art.act(a, id, t); }
    const acts = {
      'chat-more': () => { e.stopPropagation(); this.chatMenu(id, t); },
      'chat-pane': () => { this.chatPane = id; this.paintPane(); },
      'files-scope': () => { this.art.filter.scope = id; this.paintArtifacts(); },
      'files-status': () => { this.art.filter.status = id; this.paintArtifacts(); },
      'files-paste': () => this.art.pasteFromClipboard(this.pasteTarget() || {}),
      'files-upload': () => this.art.uploadPicked(this.pasteTarget() || {}),
      'files-project': () => this.art.addProject(),
      'files-reload': () => { this.art.load().catch((er) => toast(er.message, 'err')); this.api('/api/artifacts/sync', { method: 'POST' }).catch(() => {}); },
      'save-reply': () => this.saveReply(+t.dataset.i),
      'code-copy': () => { const c = t.closest('pre')?.querySelector('code')?.textContent || ''; copyText(c).then(() => toast('Copied', 'ok'), (er) => toast(er.message, 'err')); },
      'code-save': () => this.saveCode(t.closest('pre')),
      setup: () => this.setup(),
      fullscreen: () => toggleFullscreen(),
      subs: () => { e.stopPropagation(); this.subOpen.set(id, t.getAttribute('aria-expanded') !== 'true'); this.paintList(); },
      'open-sub': () => this.openSubchat(id, t.dataset.sub),
      new: () => { this.chatId = null; this.renderChat(); this.el.querySelector('.ai-comp textarea')?.focus(); },
      open: () => { if (this.busy && !this.busy.mine && this.busy.chatId !== id) this.detach(); this.chatId = id; this.renderChat(); this.resumeLive(); },
      'del-chat': async () => { e.stopPropagation(); this.deleteChat(id); },
      send: () => this.send(),
      stop: () => this.stopRun(),
      nudge: () => this.nudgeRun(t),
      autonomy: () => this.autonomyBox(),
      attach: () => { // the ＋ is a real (transparent) file input now: taps open the picker natively, which phone browsers
      // block for programmatic clicks. Here we only guard: a model that can't see pictures cancels the picker.
      const sel = this.el.querySelector('[data-model]:not(.hidden)'); const m = this.model(sel?.value);
      if (m && !m.vision) { e.preventDefault(); toast(`${m.name} can't see pictures; pick a model that can (Qwen4 on the home PC)`, 'warn'); }
    },
      'drop-att': () => { this.attach.splice(+t.dataset.i, 1); this.paintAttach(); },
      copy: () => { const m = this.chat()?.messages[+t.dataset.i]; if (m) copyText(m.content).then(() => toast('Copied', 'ok'), (er) => toast(er.message, 'err')); },
      retry: () => this.retry(),
      'gen-image': () => this.genImage(),
      'pick-img': async () => { const f = await pickFile('image/*'); if (f) { this.imgSrc = f; this.renderImage(true); } },
      'clear-img': () => { this.imgSrc = null; this.renderImage(true); },
      'gen-video': () => this.genVideo(),
      'pick-vid': async () => { const f = await pickFile('image/*'); if (f) { this.vidSrc = f; this.renderVideo(true); } },
      'clear-vid': () => { this.vidSrc = null; this.renderVideo(true); },
      'gen-speech': () => this.genSpeech(),
      'pick-voice': async () => { const f = await pickFile('audio/*'); if (f) { this.voiceClip = f; this.renderSpeech(true); } },
      'clear-voice': () => { this.voiceClip = null; this.renderSpeech(true); },
      'drop-media': () => { const g = this.gallery.find((x) => x.id === id); if (g) URL.revokeObjectURL(g.url); this.gallery = this.gallery.filter((x) => x.id !== id); this.paintGallery(); },
      load: () => this.modelAction(id, 'load'),
      unload: () => this.modelAction(id, 'unload'),
      skills: () => this.loadSkills(),
      allow: () => this.answerTool(id, true),
      deny: () => this.answerTool(id, false),
    };
    acts[a]?.();
  }
  key(e) {
    if (e.target.matches('.ai-comp textarea') && e.key === 'Enter' && !e.shiftKey && !e.isComposing && !matchMedia('(pointer: coarse)').matches) { e.preventDefault(); this.send(); }
  }
  grow(ta) { ta.style.height = 'auto'; ta.style.height = `${Math.min(ta.scrollHeight, 220)}px`; }

  // ------------------------------------------------------------ chat
  chat() { return this.chats.find((c) => c.id === this.chatId) || null; }
  // keep this device's copy, and share every chat that changed here (a reply streaming here is shared when
  // it starts and when it ends, not word by word)
  save() {
    this.keepLocal();
    for (const c of this.chats) if (this.shared(c) && this.busy?.chatId !== c.id && this.sent.get(c.id) !== sigOf(c)) this.share(c);
  }
  keepLocal() {
    this.chats.sort((a, b) => b.updated - a.updated); this.chats = this.chats.slice(0, MAX_CHATS);
    if (put(K.chats, forDisk(this.chats))) return;
    // over the browser's storage quota: keep the text, drop attached pictures from older chats (the home PC keeps them)
    for (const c of this.chats.slice(1)) for (const m of c.messages) delete m.images;
    if (put(K.chats, forDisk(this.chats))) return;
    // warn once per page load, not on every save while a long reply streams
    if (!this._fullWarned) { this._fullWarned = true; toast("This device's storage is full; delete some old chats", 'err'); }
  }

  // ------------------------------------------------------------ the household's shared chats
  // Chats live on the home PC, the same for every device and both accounts. This device keeps a copy (offline,
  // fast start), pulls what changed every few seconds while the AI tab is open, and pushes what changes here.
  // Chats from before sharing existed stay on their device until that device's person chooses to share them.
  shared(c) { return !!c && !c.local && (c.rev != null || !!c.share); }
  share(c) {
    if (!this.shared(c)) return;
    this.pushQ.add(c.id); clearTimeout(this._pushT);
    this._pushT = setTimeout(() => this.flush(), 300);
  }
  async flush() {
    if (this._flushing) return;
    this._flushing = true;
    try {
      while (this.pushQ.size) {
        const [id] = this.pushQ; this.pushQ.delete(id);
        const c = this.chats.find((x) => x.id === id); if (c && this.shared(c)) await this.pushChat(c);
      }
    } finally { this._flushing = false; }
  }
  async pushChat(c, retry = true) {
    const sig = sigOf(c);
    try {
      const r = await this.api(`/api/household/chats/${c.id}`, { method: 'PUT', body: { chat: wireChat(c), base: c.rev ?? null } });
      c.rev = r.rev; delete c.dirty; delete c.share; this.sent.set(c.id, sig); this.keepLocal();
    } catch (e) {
      if (e.status === 409 && e.body?.current && retry) { // changed on another device meanwhile: merge, then share that
        const m = mergeChat(e.body.current, c); Object.assign(c, m);
        if (sigOf(c) === sigOf(e.body.current)) { delete c.dirty; delete c.share; this.sent.set(c.id, sigOf(c)); this.keepLocal(); return; } // nothing new here
        if (this.chatId === c.id && this.busy?.chatId !== c.id) this.paintMsgs();
        return this.pushChat(c, false);
      }
      if (e.status === 410) { this.dropChat(c.id); return; } // deleted on another device
      c.dirty = true; this.keepLocal(); // offline or refused: tried again at the next sync
      if (e.status === 413) toast(e.message, 'err');
    }
  }
  dropChat(id) {
    if (this.busy?.chatId === id) return;
    this.chats = this.chats.filter((c) => c.id !== id); this.sent.delete(id);
    if (this.chatId === id) { this.chatId = null; if (this.tab === 'mission') this.mission.chatGone(); }
    this.keepLocal(); this.paintList();
  }
  async deleteChat(id) {
    const c = this.chats.find((x) => x.id === id); if (!c) return;
    const everywhere = this.shared(c);
    if (!(await confirmBox(everywhere ? 'Delete this chat for everyone, on every device? Its artifacts stay in Artifacts until they expire.' : 'Delete this chat from this device? Its artifacts stay in Artifacts until they expire.', 'Delete', true))) return;
    if (this.busy?.chatId === id) this.busy.mine ? this.stopRun() : this.detach();
    this.chats = this.chats.filter((x) => x.id !== id); this.sent.delete(id); this.pushQ.delete(id);
    const wasOpen = this.chatId === id; if (wasOpen) this.chatId = null;
    this.keepLocal(); if (wasOpen && this.tab === 'mission') this.mission.chatGone(); else this.mission.paintChatView();
    if (everywhere) this.api(`/api/household/chats/${id}`, { method: 'DELETE' }).catch((e) => toast(`Deleted here, but not yet on the home PC: ${e.message}`, 'err'));
  }
  // pull what changed on the home PC since the last pull
  async sync() {
    if (this._syncing || !this.url || !this.app.fb) return;
    this._syncing = true;
    try {
      let r = await this.api(`/api/household/chats?since=${this.clock}`);
      if (r.clock < this.clock) { this.clock = 0; r = await this.api('/api/household/chats?since=0'); } // the home PC's store was reset
      let list = false, open = false;
      for (const sc of r.chats) {
        const i = this.chats.findIndex((c) => c.id === sc.id); const lc = this.chats[i];
        if (lc && this.busy?.chatId === lc.id) continue; // a reply is streaming into it here: ours is newer; merged when it ends
        if (lc && lc.rev === sc.rev) continue;
        let next = sc;
        if (lc && (lc.dirty || (!this.shared(lc) && !lc.local))) { next = mergeChat(sc, lc); next.dirty = true; } // changed here too
        else if (lc?.local) continue; // kept on this device only; a shared chat can't have its id
        if (lc && sigOf(lc) === sigOf(next) && !next.dirty) { lc.rev = sc.rev; this.sent.set(lc.id, sigOf(lc)); continue; }
        if (i >= 0) this.chats[i] = next; else this.chats.push(next);
        if (!next.dirty) this.sent.set(next.id, sigOf(next)); else this.share(next);
        list = true; if (next.id === this.chatId) open = true;
      }
      for (const id of r.deleted) if (this.chats.some((c) => c.id === id && !c.local)) { this.dropChat(id); list = true; }
      this.clock = r.clock; put(K.clock, String(r.clock));
      if (list) { this.keepLocal(); this.paintList(); }
      // repaint only: which chat is open is the person's choice (or Follow along's), not the sync's
      if (open && this.tab === 'mission') { this.paintMsgs(); this.paintBusy(); }
      for (const c of this.chats) if (c.dirty && this.shared(c)) this.share(c); // what failed to send earlier
      this.resumeLive();
      this.askShare();
      this.mission.pullShared();
    } catch { /* offline: this device's copy still works; next try in a few seconds */ } finally { this._syncing = false; }
  }
  // once per device: chats made before sharing existed stay here until this device's person decides
  askShare() {
    const old = this.chats.filter((c) => c.rev == null && !c.local && !c.share);
    if (!old.length || get(K.asked) || this._asking) return;
    this._asking = true;
    const body = h(`<div><p>Chats are now shared: everyone in the household sees the same chats on every device.</p>
      <p>This device has <b>${old.length}</b> chat${old.length === 1 ? '' : 's'} from before. Share ${old.length === 1 ? 'it' : 'them'} too, or keep ${old.length === 1 ? 'it' : 'them'} on this device only? You can change this per chat later (⋯ on a chat).</p></div>`);
    const done = (shareThem) => { put(K.asked, '1'); this._asking = false; for (const c of old) { if (shareThem) c.share = true; else c.local = true; } this.save(); this.paintList(); };
    modal('Share this device\'s chats?', body, { actions: [{ label: 'Keep on this device', action: () => done(false) }, { label: 'Share them', primary: true, action: () => done(true) }] });
  }
  // stop following a reply that is running for another device (it keeps running there and on the home PC)
  detach() {
    const b = this.busy; if (!b || b.mine) return;
    b.detached = true; b.ctl.abort();
  }

  renderChat() {
    const body = this.el.querySelector('.ai-body'); if (this.tab !== 'chat' || !body) return;
    const keepDraft = body.querySelector('.ai-comp textarea')?.value || '';
    body.innerHTML = `<div class="ai-chat">
      <aside class="ai-list"><button class="btn primary block" data-act="new">＋ New chat</button><div class="ai-chats"></div>
        <p class="muted sm">Chats are shared: everyone in the household sees them on every device. What they make is kept as artifacts on the home PC and in Google Drive.</p></aside>
      <section class="ai-conv">
        <div class="ai-bar"><button class="btn sm ai-back" data-act="new">‹ Chats</button>
          <div class="seg ai-cseg"><button data-act="chat-pane" data-id="conv">Chat</button><button data-act="chat-pane" data-id="files">Artifacts<span class="ai-acount"></span></button></div>
          <select data-model aria-label="Model"></select><button class="btn sm ai-auto hidden" data-act="autonomy" title="How much SYSOPS asks you before it acts on the home PC"></button><span class="ai-mnote muted sm"></span></div>
        <div class="ai-msgs"></div>
        <div class="ai-cfiles"></div>
        <div class="ai-comp"><div class="ai-att"></div>
          <div class="ai-comp-row"><label class="icon-btn ai-attach" data-act="attach" title="Add a picture (models that can see)" aria-label="Add a picture">＋<input type="file" accept="image/*" tabindex="-1" aria-hidden="true"></label>
          <textarea rows="1" placeholder="Ask anything…"></textarea>
          <button class="btn primary" data-act="send">Send</button><button class="btn hidden" data-act="stop">Stop</button></div></div>
      </section></div>`;
    const ta = body.querySelector('textarea'); ta.value = keepDraft; this.grow(ta);
    this.fillModelSelect(); this.paintList(); this.paintMsgs(); this.paintAttach(); this.paintBusy(); this.paintPane();
    if (!this.art.loaded) this.art.load().catch(() => {});
  }
  // the open chat shows either its conversation or its artifacts
  paintPane() {
    const conv = this.el.querySelector('.ai-conv'); if (!conv) return;
    const files = this.chatPane === 'files' && !!this.chat();
    conv.classList.toggle('show-files', files);
    conv.querySelectorAll('[data-act=chat-pane]').forEach((b) => b.classList.toggle('on', b.dataset.id === (files ? 'files' : 'conv')));
    const c = this.chat(); const n = c ? this.art.forChat(c.id).length : 0;
    const cnt = conv.querySelector('.ai-acount'); if (cnt) cnt.textContent = n ? ` ${n}` : '';
    conv.querySelector('.ai-cseg')?.classList.toggle('hidden', !c);
    if (files) {
      conv.querySelector('.ai-cfiles').innerHTML = `<div class="art-tools"><button class="btn sm" data-act="files-paste">Paste</button><button class="btn sm" data-act="files-upload">Upload…</button>
        <span class="muted sm">Project: <button class="linkbtn" data-act="chat-more" data-id="${c.id}">${esc(this.art.projectName(c.projectId))}</button></span></div>
        ${this.art.grid(this.art.forChat(c.id), { empty: 'Nothing saved from this chat yet. Pictures it makes land here; you can also save replies and code, paste, or upload files.' })}${this.art.rules()}`;
    }
  }
  // where Paste / Upload / Ctrl+V put things: the open chat, or the Artifacts tab's project filter
  pasteTarget() {
    if (this.tab === 'chat' && this.chatPane === 'files' && this.chat()) { const c = this.chat(); return { chatId: c.id, chatTitle: c.title, projectId: c.projectId || '' }; }
    if (this.tab === 'files') { const p = this.art.filter.project; return { projectId: p !== '*' ? p : '' }; }
    return null;
  }
  chatMenu(id, el) {
    const c = this.chats.find((x) => x.id === id); if (!c) return;
    const r = el.getBoundingClientRect();
    const move = (p) => {
      c.projectId = p; this.save(); this.paintList(); this.paintPane();
      const ids = this.art.forChat(c.id).map((a) => a.id);
      this.art.change(ids, { projectId: p }).catch((e) => toast(e.message, 'err'));
      toast(`Moved to ${this.art.projectName(p)}`, 'ok');
    };
    showMenu(r.right - 220, r.bottom + 4, [
      { header: c.title || 'New chat' },
      { label: 'Move to project…', action: () => this.art.pickProject(r.right - 220, r.bottom + 4, c.projectId || '', move) },
      { label: 'Artifacts', action: () => this.chatFiles(id) },
      { sep: true },
      ...(c.local ? [{ label: 'Share with the household', action: () => { delete c.local; c.share = true; this.save(); this.paintList(); toast('Shared: it shows on every device now', 'ok'); } }] : []),
      { label: 'Delete chat', danger: true, action: () => this.deleteChat(id) },
    ]);
  }
  // one chat's artifacts in a dialog (the side panel is too narrow for a second pane)
  chatFiles(id) {
    const body = h('<div class="mc-chatfiles"></div>');
    const find = () => this.chats.find((x) => x.id === id);
    const paint = () => {
      const c = find(); if (!c) return;
      const html = `<div class="art-tools"><button class="btn sm" data-act="files-paste">Paste</button><button class="btn sm" data-act="files-upload">Upload…</button>
        <span class="muted sm">Project: ${esc(this.art.projectName(c.projectId))}</span></div>
        ${this.art.grid(this.art.forChat(c.id), { empty: 'Nothing saved from this chat yet. Pictures it makes land here; you can also save replies and code, paste, or upload files.' })}${this.art.rules()}`;
      if (body._html !== html) { body.innerHTML = html; body._html = html; }
    };
    if (!find()) return;
    body.addEventListener('click', (e) => { // the dialog is outside the AI tab's click handler
      const t = e.target.closest('[data-act]'); const c = find(); if (!t || !c) return;
      const a = t.dataset.act, meta = { chatId: c.id, chatTitle: c.title, projectId: c.projectId || '' };
      if (a.startsWith('art-')) this.art.act(a, t.dataset.id, t);
      else if (a === 'files-paste') this.art.pasteFromClipboard(meta);
      else if (a === 'files-upload') this.art.uploadPicked(meta);
    });
    paint(); modal(`Artifacts · ${find().title || 'New chat'}`, body, { wide: true });
    if (!this.art.loaded) this.art.load().catch(() => {});
    const t = setInterval(() => { if (!body.isConnected) return clearInterval(t); paint(); }, 1000);
  }
  // keep every artifacts list on screen current
  paintArtifacts() {
    if (!this.visible) return;
    if (this.tab === 'mission' && this.chat()) this.paintMsgs(true);
    if (this.tab === 'files') this.paintFiles();
    if (['image', 'video', 'speech'].includes(this.tab)) this.paintGallery();
  }
  saveReply(i) {
    const c = this.chat(); const m = c?.messages[i]; if (!m?.content) return;
    this.art.saveText(`${slug(c.title) || 'reply'}-reply.md`, m.content, { chatId: c.id, chatTitle: c.title, projectId: c.projectId || '', source: 'reply', note: this.model(m.model)?.name || m.model })
      .then(() => toast('Saved to this chat\'s artifacts', 'ok'), (e) => toast(e.message, 'err'));
  }
  saveCode(pre) {
    const code = pre?.querySelector('code')?.textContent || ''; if (!code) return;
    const c = pre.closest('.ai-msgs') ? this.chat() : null; // code from a sub-conversation or elsewhere isn't filed under a chat
    const name = `${slug(c?.title, 30) || 'snippet'}-${Date.now().toString(36).slice(-4)}.${extFor(pre.dataset.lang)}`;
    this.art.saveText(name, code, { chatId: c?.id || '', chatTitle: c?.title || '', projectId: c?.projectId || '', source: 'code' })
      .then(() => toast('Code saved as an artifact', 'ok'), (e) => toast(e.message, 'err'));
  }

  // ------------------------------------------------------------ artifacts tab
  renderFiles() {
    const body = this.el.querySelector('.ai-body');
    body.innerHTML = `<div class="ai-files"><div class="art-bar">
        <div class="seg"><button data-act="files-scope" data-id="household">Everyone's</button><button data-act="files-scope" data-id="mine">Mine</button></div>
        <select data-files-project aria-label="Project"></select>
        <div class="seg art-st"><button data-act="files-status" data-id="all">All</button><button data-act="files-status" data-id="soon">Expiring</button><button data-act="files-status" data-id="kept">Kept</button><button data-act="files-status" data-id="marked">Deleting</button></div>
        <span class="art-sp"></span>
        <button class="btn sm" data-act="files-paste">Paste</button><button class="btn sm" data-act="files-upload">Upload…</button><button class="btn sm" data-act="files-project">New project…</button><button class="icon-btn" data-act="files-reload" title="Refresh" aria-label="Refresh">↻</button>
      </div><div class="art-list"><p class="muted sm">Loading…</p></div></div>`;
    this.paintFiles();
    this.art.load().catch((e) => { const l = this.el.querySelector('.art-list'); if (l) l.innerHTML = `<div class="err">${esc(e.message)}</div>`; });
  }
  paintFiles() {
    const box = this.el.querySelector('.art-list'); if (!box) return;
    const f = this.art.filter;
    this.el.querySelectorAll('[data-act=files-scope]').forEach((b) => b.classList.toggle('on', b.dataset.id === f.scope));
    this.el.querySelectorAll('[data-act=files-status]').forEach((b) => b.classList.toggle('on', b.dataset.id === f.status));
    const sel = this.el.querySelector('[data-files-project]');
    if (sel) {
      sel.innerHTML = `<option value="*">All projects</option><option value="">Unsorted</option>${[...this.art.projects].sort((a, b) => a.name.localeCompare(b.name)).map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}`;
      sel.value = [...sel.options].some((o) => o.value === f.project) ? f.project : '*';
    }
    if (!this.art.loaded) return;
    let xs = this.art.items.filter((a) => f.scope === 'household' || a.mine);
    if (f.project !== '*') xs = xs.filter((a) => (a.projectId || '') === f.project);
    if (f.status === 'soon') xs = xs.filter((a) => !a.keep && !a.deleteMarked && a.expiresAt && a.expiresAt - Date.now() <= 7 * 86_400_000);
    else if (f.status === 'kept') xs = xs.filter((a) => a.keep);
    else if (f.status === 'marked') xs = xs.filter((a) => a.deleteMarked);
    box.innerHTML = this.art.rules() + this.art.grid(xs, { group: f.project === '*', empty: f.status === 'all' ? 'No artifacts yet. Pictures, videos and voice clips you make, replies and code you save, and anything you paste or upload land here.' : 'Nothing matches.' });
  }
  fillModelSelect() {
    const sel = this.el.querySelector('[data-model]'); if (!sel) return;
    const chat = this.chat(); const want = chat?.model || get(K.model) || 'claude-opus';
    const ms = this.chatModels();
    const tag = (m) => (m.aliases?.includes('local-best') ? ' · best' : m.aliases?.includes('local-uncensored') ? ' · uncensored' : '');
    const cloud = ms.filter((m) => m.provider !== 'local' && !m.station), local = ms.filter((m) => m.provider === 'local');
    const opt = (m) => `<option value="${esc(m.id)}"${m.state === 'offline' ? ' disabled' : ''}>${esc(m.name)}${m.state === 'offline' ? ' (offline)' : ''}</option>`;
    const group = (label, list) => (list.length ? `<optgroup label="${label}">${list.map(opt).join('')}</optgroup>` : '');
    if (!ms.length) sel.innerHTML = `<option value="${esc(want)}">${esc(want)}</option>`;
    else sel.innerHTML = `${group('Cloud', cloud)}${group('Claude consoles', ms.filter((m) => m.station && m.provider === 'claude'))}${group('Gemini consoles', ms.filter((m) => m.station && m.provider === 'gemini'))}
      <optgroup label="On the home PC (private)">${local.map((m) => `<option value="${esc(m.id)}">${esc(m.name)}${tag(m)}</option>`).join('')}</optgroup>`;
    sel.value = ms.some((m) => m.id === want) ? want : (ms[0]?.id || want);
    this.paintModelNote();
  }
  paintModelNote() {
    const n = this.el.querySelector('.ai-mnote'); const sel = this.el.querySelector('[data-model]'); if (!n || !sel) return;
    const m = this.model(sel.value); if (!m) { n.textContent = ''; return; }
    const state = m.provider !== 'local' ? '' : m.state === 'ready' ? ' Loaded.' : m.state === 'starting' ? ' Loading…' : ' Not loaded: the first answer waits about a minute while it loads.';
    n.textContent = `${m.description || ''}${state}`;
    this.paintAutonomy(!this.canTerm(m.id));
  }
  paintList() {
    const box = this.el.querySelector('.ai-chats'); if (!box) return;
    const row = (c) => {
      const subs = subchats(c); const open = subs.length > 0 && (this.subOpen.get(c.id) ?? c.id === this.chatId);
      return `<div class="ai-ci${c.id === this.chatId ? ' on' : ''}" data-act="open" data-id="${c.id}" role="button" tabindex="0">
      <span>${c.messages.at(-1)?.live ? '<i class="ai-livedot" title="Answering now"></i>' : ''}${c.local ? '<span title="On this device only">🔒 </span>' : ''}${esc(c.title || 'New chat')}${c.by && c.by !== this.me?.name ? ` <span class="muted sm">· ${esc(c.by.split(' ')[0])}</span>` : ''}</span>${subs.length ? `<button class="ai-subtog" data-act="subs" data-id="${c.id}" aria-expanded="${open}" aria-label="${subs.length} agent conversation${subs.length === 1 ? '' : 's'}" title="Conversations between agents in this chat">💬${subs.length} ${open ? '▾' : '▸'}</button>` : ''}<button class="icon-btn" data-act="chat-more" data-id="${c.id}" title="Project, artifacts, delete" aria-label="Chat options">⋯</button></div>`
      + (open ? `<div class="ai-subs">${subs.map((s) => `<button class="ai-subci" data-act="open-sub" data-id="${c.id}" data-sub="${esc(s.id)}"><b>${esc(s.title)}</b><small>${esc(talkDate(s.created))} · ${s.messages.length} message${s.messages.length === 1 ? '' : 's'}</small></button>`).join('')}</div>` : '');
    };
    if (!this.chats.length) { box.innerHTML = '<p class="muted sm">No chats yet.</p>'; return; }
    // chats in a project are grouped under it; the rest follow
    const known = new Set(this.art.projects.map((p) => p.id));
    const groups = new Map();
    for (const c of this.chats) { const k = c.projectId && (known.has(c.projectId) || !this.art.loaded) ? c.projectId : ''; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(c); }
    const keys = [...groups.keys()].filter(Boolean).sort((a, b) => this.art.projectName(a).localeCompare(this.art.projectName(b)));
    box.innerHTML = keys.map((k) => `<div class="ai-pg"><div class="ai-pgh">▸ ${esc(this.art.projectName(k))}</div>${groups.get(k).map(row).join('')}</div>`).join('')
      + (groups.has('') ? `${keys.length ? '<div class="ai-pgh">No project</div>' : ''}${groups.get('').map(row).join('')}` : '');
  }
  // a conversation between agents, read-only; it keeps up while the reply it belongs to is still running
  openSubchat(chatId, subId) {
    const find = () => { const c = this.chats.find((x) => x.id === chatId); return { c, s: subchats(c).find((x) => x.id === subId) }; };
    const { c, s } = find(); if (!s) return;
    const body = h(`<div class="talk-view"><p class="muted sm">In “${esc(c.title || 'New chat')}” · started ${esc(talkDate(s.created))} · read-only</p>
      <div class="talk-scroll" tabindex="0"></div><button type="button" class="talk-jump hidden">↓ Jump to latest</button></div>`);
    const box = body.querySelector('.talk-scroll'), jump = body.querySelector('.talk-jump');
    followScroll(box, (pinned) => jump.classList.toggle('hidden', pinned));
    jump.onclick = () => box._toBottom();
    const paint = () => { const x = find().s; if (x) paintTurns(box, x.messages.map((m) => turnHTML(m, x.from, md))); };
    modal(s.title, body, { wide: true });
    body.addEventListener('click', (e) => { // code blocks' own Copy button (the dialog is outside the AI tab's click handler)
      if (e.target.closest('[data-act=code-copy]')) copyText(e.target.closest('pre')?.querySelector('code')?.textContent || '').then(() => toast('Copied', 'ok'), (er) => toast(er.message, 'err'));
    });
    paint(); box._toBottom();
    const t = setInterval(() => { if (!body.isConnected) return clearInterval(t); paint(); }, 1000);
  }
  msgHTML(m, i) {
    if (m.role === 'user') return `<div class="ai-msg user" data-i="${i}">${m.by && this.me?.name && m.by !== this.me.name ? `<div class="ai-by">${esc(m.by.split(' ')[0])}</div>` : ''}${(m.images || []).map((u) => `<img class="ai-thumb" src="${esc(u)}" alt="">`).join('')}<div class="ai-bubble">${esc(m.content).replace(/\n/g, '<br>')}</div></div>`;
    const mod = this.model(m.model); const name = mod?.name || m.model || '';
    const think = m.reasoning ? `<details class="ai-think"${m.content ? '' : ' open data-o'}><summary>Thinking</summary><div>${esc(m.reasoning).replace(/\n/g, '<br>')}</div></details>` : '';
    const st = m.stats ? [m.stats.tokensPerSecond && `${m.stats.tokensPerSecond} tok/s`, m.stats.seconds && fmtSecs(m.stats.seconds)].filter(Boolean).join(' · ') : '';
    const live = this.busy && this.busy.reply === m;
    return `<div class="ai-msg bot" data-i="${i}"><div class="ai-who">${esc(name)}${st ? ` <span class="muted">· ${esc(st)}</span>` : ''}</div>${think}
      ${m.parts?.length ? m.parts.map((p) => (p.t === 'tool' ? this.toolHTML(p, live) : `<div class="ai-md">${md(p.text)}</div>`)).join('') + (live && (m.status || m.parts[m.parts.length - 1].t === 'text' && !m.parts[m.parts.length - 1].text) ? `<span class="ai-status">${esc(m.status || 'Working')}<i class="ai-dots"></i></span>` : '')
        : `<div class="ai-md">${md(m.content)}${live && !m.content ? `<span class="ai-status">${esc(m.status || 'Working')}<i class="ai-dots"></i></span>` : ''}${live && m.content && m.status ? `<span class="ai-status">${esc(m.status)}<i class="ai-dots"></i></span>` : ''}</div>`}
      ${live ? this.pulseHTML(m) : ''}${m.error ? `<div class="err">${esc(m.error)}</div>` : ''}${m.stopped ? '<div class="muted sm">Stopped.</div>' : ''}
      ${live ? '' : `<div class="ai-acts"><button class="linkbtn" data-act="copy" data-i="${i}">Copy</button>${m.content && !m.error ? `<button class="linkbtn" data-act="save-reply" data-i="${i}" title="Keep this answer as an artifact of the chat">Save</button>` : ''}${i === this.chat().messages.length - 1 ? '<button class="linkbtn" data-act="retry">Retry</button>' : ''}</div>`}</div>`;
  }
  toolHTML(p, live) {
    // saved chats can hold a step still marked running from a reply that has ended: shown as stopped, and not held open
    const state = p.state === 'running' && !live ? 'stopped' : p.state;
    const ic = { waiting: '✋', running: '▶', done: '✓', failed: '✕', denied: '⊘', stopped: '■' }[state] || '•';
    const st = state === 'waiting' ? (live ? 'needs your OK' : 'was waiting') : state === 'running' ? 'running…' : state === 'stopped' ? 'stopped'
      : p.state === 'done' ? `done${p.seconds != null ? ` · ${fmtSecs(p.seconds)}` : ''}` : p.state === 'failed' ? `failed${p.exitCode != null ? ` · exit ${p.exitCode}` : ''}` : `not run${p.note && p.note !== 'declined' ? ` · ${p.note}` : ''}`;
    const stx = p.trusted && p.state !== 'waiting' ? ` · ⚡ no ask (${p.trusted})` : '';
    const via = p.to === 'agent' ? `→ ${p.target || p.agent}: ` : p.to === 'spacex' ? `→ ${p.target || 'Claude'}: ` : p.to === 'imaging' ? '→ Imaging: ' : '';
    const first = via + String(p.input || '').split('\n')[0];
    const ask = p.state === 'waiting' && live ? `<div class="ai-tool-ask"><div><b>Needs your OK:</b> ${esc((p.reasons || []).join('; '))}</div>
      <pre>${esc(p.input || '')}</pre>${p.detail ? `<pre class="ai-tool-detail">${esc(p.detail)}</pre>` : ''}${p.cwd ? `<div class="muted sm">in ${esc(p.cwd)}</div>` : ''}
      <div class="ai-row">${p.answering ? '<span class="muted sm">Sending…</span>' : `<button class="btn primary sm" data-act="allow" data-id="${esc(p.id)}">Allow</button><button class="btn sm" data-act="deny" data-id="${esc(p.id)}">Don't allow</button>`}</div></div>` : '';
    const open = state === 'running' || this.openTools.has(p.id);
    const body = [p.input && String(p.input).includes('\n') ? p.input : '', p.state !== 'waiting' && p.detail ? p.detail : '', p.output || ''].filter(Boolean).join('\n\n');
    // a picture the chat made: kept as an artifact, so it still shows after the page reloads
    const art = p.artifactId ? this.art.get(p.artifactId) : null;
    const img = p.image || (art?.kind === 'image' ? this.art.full(art) : '');
    const pic = img ? (art ? `<button class="ai-tool-imgb" data-act="art-open" data-id="${art.id}" aria-label="Open the picture"><img class="ai-tool-img" src="${esc(img)}" alt=""></button>` : `<img class="ai-tool-img" src="${esc(img)}" alt="">`) : '';
    return `<div class="ai-tool ${esc(state || '')}"><div class="ai-tool-h"><span class="ai-tool-ic">${ic}</span><code>${esc(first.length > 160 ? `${first.slice(0, 160)}…` : first)}</code><span class="muted sm"${p.trusted ? ` title="Ran without asking because SYSOPS autonomy is ${esc(p.trusted)}. It would have asked: ${esc((p.risks || []).join('; '))}"` : ''}>${esc(st + stx)}</span></div>${ask}${pic}${p.path && !img ? `<div class="muted sm ai-tool-path">${p.artifactId ? 'Saved as an artifact (it has since been deleted)' : `Saved to ${esc(p.path)}`}</div>` : ''}
      ${body && p.state !== 'waiting' ? `<details data-tool="${esc(p.id)}"${open ? ' open data-o' : ''}><summary>Output</summary><pre>${esc(body.length > 20000 ? `…${body.slice(-20000)}` : body)}</pre></details>` : ''}</div>`;
  }
  async answerTool(id, allow) {
    const p = this.busy?.reply.parts?.find((x) => x.id === id); if (!p || p.answering) return;
    p.answering = true; this.paintLast();
    try { await this.api('/api/approve', { method: 'POST', body: { id, allow } }); } catch (e) { toast(e.message, 'err'); p.answering = false; this.paintLast(); }
  }
  // stick: go to the bottom even if the reader had scrolled up (a new message of theirs)
  paintMsgs(keepScroll, stick) {
    const box = this.el.querySelector('.ai-msgs'); if (!box) return;
    if (keepScroll && (this.busy || !box.querySelector('.ai-tool'))) return; // only redrawn for pictures kept as artifacts
    const c = this.chat(); const top = box.scrollTop;
    const stay = keepScroll || (!stick && box.dataset.chat === (c?.id || '') && box.classList.contains('unpinned')); // same chat, reader scrolled up
    box.innerHTML = c ? c.messages.map((m, i) => this.msgHTML(m, i)).join('') + LATEST : `<div class="ai-hello"><div class="big">✦</div><p>Ask Claude or the private models on the home PC. Pick one above; you can switch any time.</p></div>`;
    box.dataset.chat = c?.id || '';
    if (stay) box.scrollTop = top; else this.toBottom(box);
  }
  setPin(box, on) { if (!box) return; box.classList.toggle('unpinned', !on); if (on) box.classList.remove('fresh'); }
  toBottom(box) { if (!box) return; box.scrollTop = box.scrollHeight; this.setPin(box, true); }
  // Redraw the streaming reply at most ~15 times a second. A timer, not requestAnimationFrame:
  // rAF stops in background tabs and hidden panes, which left the reply stuck on "Working".
  // The message is updated in place (only what changed), so text being read or a section being tapped survives.
  paintLast() {
    if (this._paint) return;
    this._paint = setTimeout(() => {
      this._paint = null;
      const c = this.chat(); const box = this.el.querySelector('.ai-msgs'); if (!c || !box || this.busy?.chatId !== c.id) return;
      const i = c.messages.length - 1; const el = box.querySelector(`.ai-msg[data-i="${i}"]`); if (!el) return this.paintMsgs();
      const tmp = document.createElement('div'); tmp.innerHTML = this.msgHTML(c.messages[i], i);
      morph(el, tmp.firstElementChild);
      if (box.classList.contains('unpinned')) box.classList.add('fresh');
      else if (!box._touch) box.scrollTop = box.scrollHeight;
    }, 66);
  }
  paintAttach() {
    const box = this.el.querySelector('.ai-att'); if (!box) return;
    box.innerHTML = this.attach.map((u, i) => `<span class="ai-attc"><img src="${esc(u)}" alt=""><button class="icon-btn" data-act="drop-att" data-i="${i}" title="Remove">✕</button></span>`).join('');
  }
  paintBusy() {
    const busy = !!this.busy && this.busy.chatId === this.chatId;
    this.el.querySelector('[data-act=send]')?.classList.toggle('hidden', busy);
    this.el.querySelector('[data-act=stop]')?.classList.toggle('hidden', !busy);
  }
  async handleAttachFile(input) {
    const f = input.files && input.files[0];
    input.value = ''; // reset: picking the same file again must still fire change
    if (!f) return;
    const sel = this.el.querySelector('[data-model]:not(.hidden)'); const m = this.model(sel?.value); // hidden: a console chat, whose model isn't picked here
    if (m && !m.vision) { toast(`${m.name} can't see pictures; pick a model that can (Qwen4 on the home PC)`, 'warn'); return; }
    this.attach.push(await shrinkImage(f, 1536)); this.paintAttach();
  }
  async send() {
    if (this.busy && !this.busy.mine) this.detach(); // watching a reply from another device: let it run there
    if (this.busy) return toast('Wait for the current answer, or press Stop');
    const ta = this.el.querySelector('.ai-comp textarea'); const sel = this.el.querySelector('[data-model]');
    const text = ta.value.trim(); if (!text && !this.attach.length) return;
    let chat = this.chat();
    if (!chat) { chat = { id: uid(), title: '', model: sel.value, messages: [], updated: Date.now(), share: true, by: this.me?.name || '' }; this.chats.unshift(chat); this.chatId = chat.id; }
    chat.model = sel.value; put(K.model, sel.value);
    chat.messages.push({ role: 'user', content: text, ...(this.attach.length ? { images: this.attach } : {}), at: Date.now(), ...(this.me?.name ? { by: this.me.name } : {}) });
    if (!chat.title) chat.title = (text || 'Picture').replace(/\s+/g, ' ').slice(0, 60);
    ta.value = ''; this.grow(ta); this.attach = []; this.paintAttach();
    await this.run(chat);
  }
  retry() {
    if (this.busy && !this.busy.mine) this.detach();
    const chat = this.chat(); if (!chat || this.busy) return;
    while (chat.messages.length && chat.messages[chat.messages.length - 1].role === 'assistant') chat.messages.pop();
    if (!chat.messages.length) return;
    chat.model = this.el.querySelector('[data-model]:not(.hidden)')?.value || chat.model;
    this.run(chat);
  }
  async run(chat) {
    const extra = chat.mission ? this.mission.extraFor(chat) : null;
    const terminal = extra?.body && 'terminal' in extra.body ? extra.body.terminal : this.termOn(chat.model);
    const reply = { role: 'assistant', content: '', reasoning: '', model: chat.model, at: Date.now(), dev: DEVICE, status: '', ...(terminal || this.model(chat.model)?.station || /^(claude|gemini):/.test(chat.model) ? { parts: [] } : {}) };
    chat.messages.push(reply); chat.updated = Date.now();
    const ctl = new AbortController(); this.busy = { ctl, reply, chatId: chat.id, mine: true };
    this.save(); this.paintList(); this.paintMsgs(false, true); this.paintBusy();
    const wire = chat.messages.slice(0, -1).filter((m) => m.role === 'user' || (m.content && !m.error)).map((m) => ({
      role: m.role,
      content: m.images?.length ? [...m.images.map((u) => ({ type: 'image_url', image_url: { url: u } })), { type: 'text', text: m.content }] : m.parts?.length ? this.withSteps(m) : m.content,
    }));
    const start = () => this.api('/api/chat', { method: 'POST', body: { model: chat.model, messages: extra?.system ? [{ role: 'system', content: extra.system }, ...wire] : wire, terminal, ...Object.fromEntries(Object.entries(extra?.body || {}).filter(([k]) => k !== 'terminal')),
      chat: { id: chat.id, title: chat.title, projectId: chat.projectId || '' } }, signal: ctl.signal, raw: true });
    await this.follow(chat, reply, ctl, start);
  }
  // The reply runs on the home PC whether or not this phone is listening. Read its events; if the connection
  // drops (screen locked, app switched, signal lost), reconnect and pick up after the last event we saw.
  async follow(chat, reply, ctl, start) {
    let seq = 0, ended = false, fails = 0;
    const read = async (r) => {
      const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
      let buf = '';
      for (;;) {
        const { value, done } = await reader.read(); if (done) break;
        buf += value; let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const evt = buf.slice(0, i); buf = buf.slice(i + 2);
          for (const line of evt.split('\n')) {
            if (!line.startsWith('data: ')) continue;
            let ev; try { ev = JSON.parse(line.slice(6)); } catch { continue; }
            if (ev.seq) { if (ev.seq <= seq) continue; seq = ev.seq; }
            fails = 0;
            if (ev.type === 'run') { const fresh = reply.runId !== ev.id; reply.runId = ev.id; reply.live = true; this.keepLocal(); if (fresh && this.busy?.mine && this.busy.reply === reply) this.pushChat(chat); }
            else if (ev.type === 'run-end') ended = true;
            else { if (reply.status === LOST) reply.status = ''; try { this.onEvent(reply, ev); } catch { } }
          }
        }
      }
    };
    for (let first = !!start; ;) {
      try {
        await read(first ? await start() : await this.api(`/api/chat/runs/${reply.runId}?after=${seq}`, { signal: ctl.signal, raw: true }));
        if (ended || !reply.runId) break; // finished (or an old gateway without runs)
      } catch (e) {
        if (e.name === 'AbortError') { if (!this.busy?.detached) reply.stopped = true; break; }
        if (!reply.runId || e.status === 404 || e.status === 401 || e.status === 403) { reply.error = reply.runId && e.status === 404 ? "This reply was cut short: the home PC's AI service restarted. Press Retry to ask again." : e.message; break; }
      }
      // fails goes back to 0 whenever an event arrives, so this is 30 tries in a row with nothing
      if (++fails > 30) { reply.error = 'Lost the connection to the home PC. The answer may still finish there: open this chat again in a few minutes.'; break; }
      first = false;
      reply.status = LOST; this.paintLast();
      await waitToRetry(Math.min(1000 * 2 ** Math.min(fails, 4), 15_000), ctl.signal);
    }
    if (this.busy?.detached && this.busy.reply === reply) { // stopped watching; it carries on elsewhere
      this.busy = null; reply.status = ''; if (this.chatId === chat.id) { this.paintMsgs(); this.paintBusy(); } this.paintList(); return;
    }
    if (ended || reply.error || reply.stopped) delete reply.live;
    for (const d of reply.dialogues || []) delete d.stale;
    delete reply.progress;
    for (const p of reply.parts || []) if (p.t === 'tool') { if (p.output?.length > 4000) p.output = `…${p.output.slice(-4000)}`; delete p.answering; delete p.image; } // pictures stay in the workspace, not in this browser's storage
    // the reply is over (Stop ends the stream before the home PC can say so): no step of it is still going
    if (!reply.live) for (const p of reply.parts || []) if (p.t === 'tool' && (p.state === 'running' || p.state === 'waiting')) p.state = 'stopped';
    if (reply.status === LOST || ended || reply.error || reply.stopped) reply.status = '';
    this.busy = null; chat.updated = Date.now();
    this.save(); if (this.chatId === chat.id) { this.paintMsgs(); this.paintBusy(); }
  }
// ------------------------------------------------------------ SYSOPS autonomy (how much the terminal asks first)
  async loadAutonomy() {
    try { this.autonomy = await this.api('/api/autonomy'); } catch { this.autonomy = null; }
    this.paintAutonomy();
  }
  paintAutonomy(hide) {
    const b = this.el.querySelector('.ai-auto'); if (!b) return;
    const a = this.autonomy; const lv = a?.levels?.[a.level];
    b.classList.toggle('hidden', !lv || !a.allowed || !!hide);
    if (lv) { b.textContent = `${AUTO_ICON[a.level]} ${lv.name}`; b.classList.toggle('warn', a.level >= 2); b.classList.toggle('danger', a.level >= 4); }
  }
  autonomyBox() {
    const a = this.autonomy; if (!a) return this.loadAutonomy();
    const n = a.levels.length - 1;
    const body = h(`<div class="ai-autobox"><p class="muted sm">How much SYSOPS (the home PC's terminal, used by the local agents and Claude's workspace consoles) asks you before it acts. It applies to everything run for you, and every step is still logged.</p>
      <input type="range" min="0" max="${n}" step="1" value="${a.level}" aria-label="SYSOPS autonomy">
      <div class="ai-autoticks">${a.levels.map((l) => `<span>${AUTO_ICON[l.level]}</span>`).join('')}</div>
      <b class="ai-autoname"></b><p class="ai-autonote sm"></p></div>`);
    const r = body.querySelector('input');
    const show = () => { const l = a.levels[+r.value]; body.querySelector('.ai-autoname').textContent = `${AUTO_ICON[l.level]} ${l.name}`; body.querySelector('.ai-autonote').textContent = l.note; };
    r.oninput = show; show();
    modal('SYSOPS autonomy', body, { actions: [{ label: 'Cancel' }, { label: 'Save', primary: true, action: (close) => {
      this.api('/api/autonomy', { method: 'POST', body: { level: +r.value } })
        .then((x) => { this.autonomy = { ...a, ...x }; this.paintAutonomy(); toast(`SYSOPS autonomy: ${x.levels[x.level].name}`); close(); })
        .catch((e) => toast(e.message, 'err'));
      return false;
    } }] });
  }
  // the local agent seems stuck: the home PC cuts its current step and asks it where it is
  nudgeRun(btn) {
    const id = this.busy?.reply?.runId; if (!id) return;
    if (btn) { btn.disabled = true; btn.textContent = 'Nudged'; }
    this.api(`/api/chat/runs/${id}/nudge`, { method: 'POST', body: {} })
      .then((r) => toast(r.ok ? 'Nudged: it will say where it is and carry on' : 'That reply has already finished', r.ok ? 'ok' : undefined))
      .catch((e) => toast(e.message, 'err'));
  }
  // what the home PC says the local model is doing right now (progress events, every 3 s): phase, tokens,
  // speed, how long, and whether it looks stuck. Shown under a live reply, with Nudge.
  pulseHTML(m) {
    const p = m.progress; if (!p || Date.now() - p.at > 20_000) return '';
    const what = { reading: 'reading the conversation', thinking: 'thinking', writing: 'writing' }[p.phase] || p.phase;
    const bits = [what, p.tokens ? `${p.tokens.toLocaleString()} tokens` : '', p.tps != null ? `${p.tps} tok/s` : '', p.secs != null ? fmtSecs(p.secs) : ''].filter(Boolean).join(' · ');
    const flag = p.health === 'quiet' ? `no new token for ${fmtSecs(p.idle)}` : p.health === 'long' ? 'long think: cut off and told to act at 6,000 tokens'
      : p.health === 'circling' ? 'reading in circles: told to write notes and act' : p.health === 'stalled' ? 'stuck: recovering' : '';
    const cls = p.health === 'quiet' || p.health === 'stalled' ? 'bad' : p.health === 'long' || p.health === 'circling' ? 'warn' : 'ok';
    return `<div class="ai-pulse ${cls}"><i></i><span>${esc(bits)}${flag ? ` <b>· ${esc(flag)}</b>` : ''}</span><button class="linkbtn" data-act="nudge" title="Seems stuck? The home PC cuts its current step and asks it to say where it is and carry on">Nudge</button></div>`;
  }
  stopRun() {
    const b = this.busy; if (!b) return;
    const id = b.reply.runId;
    b.ctl.abort();
    if (id) this.api(`/api/chat/runs/${id}/stop`, { method: 'POST', body: {} }).catch(() => { });
  }
  // a reply that was still running when this page was closed or reloaded: fetch it again from the start
  resumeLive() {
    if (this.busy) return;
    const live = (c) => c.messages.at(-1)?.live && c.messages.at(-1)?.runId;
    const chat = this.chats.find((c) => c.id === this.chatId && live(c)) || this.chats.find((c) => live(c) && c.messages.at(-1).dev === DEVICE);
    if (!chat) return;
    const reply = chat.messages.at(-1);
    // the replay sends every agent turn again: the saved ones are kept (with their times) and matched up, not doubled
    for (const d of reply.dialogues || []) d.stale = true;
    Object.assign(reply, { content: '', reasoning: '', status: LOST, ...(reply.parts ? { parts: [] } : {}) }); delete reply.error;
    const ctl = new AbortController(); this.busy = { ctl, reply, chatId: chat.id };
    if (this.chatId === chat.id) { this.paintMsgs(); this.paintBusy(); }
    this.follow(chat, reply, ctl, null);
  }
  // earlier replies go back to the model with a short record of the commands they ran
  withSteps(m) {
    return m.parts.map((p) => (p.t === 'tool' ? `\n[${p.name || 'tool'}: ${String(p.input || '').slice(0, 300)} → ${p.state}${p.exitCode != null ? ` (exit ${p.exitCode})` : ''}]\n` : p.text)).join('').trim();
  }
  onEvent(reply, ev) {
    if (ev.type === 'text') {
      reply.content += ev.text;
      if (reply.parts) { const l = reply.parts[reply.parts.length - 1]; if (l?.t === 'text') l.text += ev.text; else reply.parts.push({ t: 'text', text: ev.text }); }
    } else if (ev.type === 'tool' || ev.type === 'tool_output') {
      const parts = (reply.parts ||= []);
      let p = parts.find((x) => x.t === 'tool' && x.id === ev.id);
      if (!p) { p = { t: 'tool', id: ev.id, output: '' }; parts.push(p); }
      if (ev.type === 'tool_output') p.output = (p.output + ev.text).slice(-40000);
      else { const { type, ...rest } = ev; Object.assign(p, rest); if (ev.state !== 'waiting') p.answering = false; }
    }
    else if (ev.type === 'artifact') {
      this.art.upsert(ev.artifact);
      const p = reply.parts?.find((x) => x.t === 'tool' && x.id === ev.toolId); if (p) p.artifactId = ev.artifact.id;
    }
    else if (ev.type === 'dialogue') this.addTurn(reply, ev);
    else if (ev.type === 'reasoning') reply.reasoning += ev.text;
    else if (ev.type === 'status') reply.status = ev.text;
    else if (ev.type === 'progress') reply.progress = { ...ev, at: Date.now() }; // this device's clock: how fresh it is
    else if (ev.type === 'error') reply.error = ev.message;
    else if (ev.type === 'done') reply.stats = { tokensPerSecond: ev.tokensPerSecond, seconds: ev.seconds };
    for (const fn of this.listeners) { try { fn(reply, ev, this.chats.find((c) => c.id === this.busy?.chatId)); } catch (e) { console.warn(e); } }
    this.paintLast();
  }

  // one turn between two agents: saved with its parent chat as soon as it arrives, so a reload keeps it
  addTurn(reply, ev) {
    const turn = { conversation: ev.conversation, from: ev.from, to: ev.to, who: ev.who, title: ev.title, text: String(ev.text || '').slice(0, 8000), error: !!ev.error, at: Date.now() };
    const turns = (reply.dialogues ||= []);
    const saved = turns.find((d) => d.stale && d.conversation === turn.conversation && d.who === turn.who && d.text === turn.text);
    if (saved) { delete saved.stale; return; }
    turns.push(turn);
    const chat = this.chats.find((c) => c.messages.includes(reply)); if (!chat) return;
    this.keepLocal();
    if (this.busy?.mine && this.busy.reply === reply) this.share(chat);
    this.paintList();
  }

  // ------------------------------------------------------------ media (pictures, video, voice)
  mediaShell(kind, form) {
    const body = this.el.querySelector('.ai-body');
    body.innerHTML = `<div class="ai-media"><div class="ai-form" data-kind="${kind}">${form}</div>
      <div class="ai-gal-h"><b>Your recent ${kind === 'image' ? 'pictures' : kind === 'video' ? 'videos' : 'voice clips'}</b><span class="muted sm">Saved as artifacts on the home PC and in Google Drive. Tap Keep on the ones you want; the rest are deleted after 14 days.</span></div><div class="ai-gallery"></div></div>`;
    this.paintGallery();
    if (!this.art.loaded) this.art.load().catch(() => {});
  }
  keepForm(fn) { // re-render a form without losing what was typed
    const vals = {}; this.el.querySelectorAll('.ai-form [data-f]').forEach((x) => { vals[x.dataset.f] = x.value; });
    fn(); this.el.querySelectorAll('.ai-form [data-f]').forEach((x) => { if (vals[x.dataset.f] != null) x.value = vals[x.dataset.f]; });
  }
  renderImage(keep) {
    const draw = () => this.mediaShell('image', `
      <textarea data-f="prompt" rows="3" placeholder="Describe the picture: subject, setting, style, light…"></textarea>
      <div class="ai-row">
        <label>Model<select data-f="model"${this.imgSrc ? ' disabled' : ''}><option value="local-image">Best quality (Qwen-Image)</option><option value="local-image-fast">Fast (Z-Image Turbo)</option></select></label>
        <label>Shape<select data-f="size"${this.imgSrc ? ' disabled' : ''}><option value="1024x1024">Square</option><option value="1344x768">Wide</option><option value="768x1344">Tall</option><option value="1216x832">Landscape</option><option value="832x1216">Portrait</option></select></label>
      </div>
      <div class="ai-row">${this.imgSrc ? `<span class="chip">Editing ${esc(this.imgSrc.name)}</span><button class="linkbtn" data-act="clear-img">remove</button>` : '<button class="btn" data-act="pick-img">Edit a picture instead…</button>'}</div>
      <p class="muted sm">${this.imgSrc ? 'Describe the change, e.g. "make it night time" or "add a red scarf". Edits use the best-quality model.' : 'Best quality takes a minute or two; Fast takes about 20 seconds. Add a minute if the model has to load first.'}</p>
      <div class="ai-row"><button class="btn primary" data-act="gen-image">${this.imgSrc ? 'Edit picture' : 'Create picture'}</button><span class="ai-timer muted sm"></span></div>`);
    keep ? this.keepForm(draw) : draw();
  }
  renderVideo(keep) {
    const draw = () => this.mediaShell('video', `
      <textarea data-f="prompt" rows="3" placeholder="Describe the shot: what happens, camera movement, sound…"></textarea>
      <div class="ai-row">
        <label>Size<select data-f="size"><optgroup label="Standard (faster)"><option value="768x512">Landscape 768×512</option><option value="512x768">Portrait 512×768</option><option value="640x640">Square 640×640</option></optgroup><optgroup label="HD (about 1.5× slower)"><option value="1280x704">Landscape HD 1280×704</option><option value="704x1280">Portrait HD 704×1280</option><option value="960x960">Square HD 960×960</option></optgroup></select></label>
        <label>Length<select data-f="frames"><option value="49">2 seconds</option><option value="97">4 seconds</option><option value="121">5 seconds</option></select></label>
      </div>
      <div class="ai-row">${this.vidSrc ? `<span class="chip">Starts from ${esc(this.vidSrc.name)}</span><button class="linkbtn" data-act="clear-vid">remove</button>` : '<button class="btn" data-act="pick-vid">Start from a picture…</button>'}</div>
      <p class="muted sm">Video with sound, made on the home PC (LTX-2.5). A 2-second standard clip takes about 2 minutes and HD about 3, plus a minute or two if the model has to load. It pauses the other local models while it runs.</p>
      <div class="ai-row"><button class="btn primary" data-act="gen-video">Create video</button><span class="ai-timer muted sm"></span></div>`);
    keep ? this.keepForm(draw) : draw();
  }
  renderSpeech(keep) {
    const draw = () => this.mediaShell('speech', `
      <textarea data-f="text" rows="4" placeholder="Type what to say…"></textarea>
      <div class="ai-row">${this.voiceClip ? `<span class="chip">Copying the voice in ${esc(this.voiceClip.name)}</span><button class="linkbtn" data-act="clear-voice">remove</button>` : '<button class="btn" data-act="pick-voice">Copy a voice from a recording…</button>'}</div>
      ${this.voiceClip ? '<label class="ai-full">What the recording says (helps it copy the voice)<input data-f="clipText" placeholder="Optional transcript of the clip"></label>' : ''}
      <p class="muted sm">${this.voiceClip ? 'Use a clean 5–30 second recording of one person. Only copy voices you have permission to use.' : 'A natural English voice (Chatterbox). Add a recording to copy someone’s voice instead.'}</p>
      <div class="ai-row"><button class="btn primary" data-act="gen-speech">Speak</button><span class="ai-timer muted sm"></span></div>`);
    keep ? this.keepForm(draw) : draw();
  }
  paintGallery() {
    const box = this.el.querySelector('.ai-gallery'); if (!box) return;
    const kind = this.el.querySelector('.ai-form')?.dataset.kind;
    const items = this.gallery.filter((g) => g.kind === kind); // only results the PC couldn't keep as artifacts
    const pending = [...this.jobs.values()].filter((j) => j.kind === kind);
    const kept = this.art.items.filter((a) => a.source === SOURCE_OF[kind]).slice(0, 30);
    const html = [...pending.map((j) => `<div class="ai-card pending"><div class="ai-ph"><span class="ai-status">${esc(j.status)}<i class="ai-dots"></i></span><span class="muted sm" data-elapsed="${j.t0}"></span></div><p>${esc(j.prompt)}</p></div>`),
      ...items.map((g) => `<div class="ai-card">${g.kind === 'image' ? `<a href="${g.url}" target="_blank" rel="noopener"><img src="${g.url}" alt="${esc(g.prompt)}"></a>` : g.kind === 'video' ? `<video src="${g.url}" controls playsinline loop></video>` : `<audio src="${g.url}" controls></audio>`}
        <p>${esc(g.prompt)}</p><div class="ai-acts"><a class="linkbtn" href="${g.url}" download="${esc(g.name)}">Save</a><button class="linkbtn" data-act="drop-media" data-id="${g.id}">Remove</button><span class="muted sm">Not kept on the PC · ${esc(g.note || '')}</span></div></div>`)].join('');
    box.innerHTML = (html ? `<div class="ai-gallery-p">${html}</div>` : '') + (kept.length ? this.art.grid(kept) : html ? '' : '<p class="muted sm">Nothing yet.</p>');
  }
  tick() {
    if (this._tick) return;
    this._tick = setInterval(() => {
      if (!this.jobs.size) { clearInterval(this._tick); this._tick = null; }
      this.el.querySelectorAll('[data-elapsed]').forEach((x) => { x.textContent = fmtSecs(Math.round((Date.now() - +x.dataset.elapsed) / 1000)); });
    }, 1000);
  }
  async job(kind, prompt, status, work) {
    const id = uid(); const j = { id, kind, prompt, status, t0: Date.now() }; this.jobs.set(id, j); this.paintGallery(); this.tick();
    const setStatus = (s) => { j.status = s; this.paintGallery(); };
    try {
      const out = await work(setStatus);
      const secs = Math.round((Date.now() - j.t0) / 1000);
      if (out.artifacts?.length) { this.art.upsert(...out.artifacts); toast(`Done in ${fmtSecs(secs)}; saved as an artifact`, 'ok'); }
      else this.gallery.unshift({ id, kind, prompt, ...out, note: fmtSecs(secs) });
    } catch (e) { toast(e.message, 'err'); }
    this.jobs.delete(id); this.paintGallery();
  }
  formVals() { const v = {}; this.el.querySelectorAll('.ai-form [data-f]').forEach((x) => { v[x.dataset.f] = x.value.trim(); }); return v; }
  stamp() { const d = new Date(); return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}${String(d.getSeconds()).padStart(2, '0')}`; }
  genImage() {
    const v = this.formVals(); if (!v.prompt) return toast('Describe the picture first');
    const src = this.imgSrc;
    this.job('image', v.prompt, src ? 'Editing' : 'Painting', async () => {
      let j;
      if (src) {
        const fd = new FormData(); fd.append('model', 'local-image'); fd.append('prompt', v.prompt); fd.append('output_format', 'png'); fd.append('image[]', src, src.name);
        j = await this.api('/api/images/edit', { method: 'POST', body: fd });
      } else j = await this.api('/api/images', { method: 'POST', body: { model: v.model, prompt: v.prompt, size: v.size } });
      if (!j.images?.[0]) throw new Error('The model returned no picture');
      if (j.artifacts?.length) return { artifacts: j.artifacts };
      return { url: URL.createObjectURL(b64ToBlob(j.images[0], 'image/png')), name: `hearth-${this.stamp()}.png` };
    });
  }
  genVideo() {
    const v = this.formVals(); if (!v.prompt) return toast('Describe the video first');
    const [w, hh] = (v.size || '768x512').split('x').map(Number); const src = this.vidSrc;
    this.job('video', v.prompt, 'Starting', async (setStatus) => {
      const body = { prompt: v.prompt, width: w, height: hh, video_frames: +v.frames || 49, fps: 24, output_format: 'mp4' };
      if (src) body.init_image = await shrinkImage(src, Math.max(w, hh));
      const job = await this.api('/api/video', { method: 'POST', body });
      if (!job.id) throw new Error(job.error?.message || job.error || 'The video server did not start a job');
      for (;;) {
        await new Promise((r) => setTimeout(r, 4000));
        let st; try { st = await this.api(`/api/video/${encodeURIComponent(job.id)}`); } catch (e) { setStatus('Waiting for the server'); continue; }
        const p = st.progress; const step = p && (p.step ?? p.current_step), steps = p && (p.steps ?? p.total_steps);
        const label = { queued: 'Queued', pending: 'Queued', loading: 'Loading the model', generating: 'Filming', running: 'Filming' }[st.status] || st.status;
        setStatus(`${label}${step && steps ? ` ${step}/${steps}` : ''}`);
        if (st.status === 'completed') {
          if (st.artifact) return { artifacts: [st.artifact] };
          const fmt = st.result?.output_format || 'mp4';
          return { url: URL.createObjectURL(b64ToBlob(st.result.b64_json, fmt === 'webm' ? 'video/webm' : fmt === 'avi' ? 'video/x-msvideo' : 'video/mp4')), name: `hearth-${this.stamp()}.${fmt}` };
        }
        if (['failed', 'cancelled', 'canceled', 'error'].includes(st.status)) throw new Error(`Video ${st.status}: ${st.error?.message || st.error || ''}`);
      }
    });
  }
  genSpeech() {
    const v = this.formVals(); if (!v.text) return toast('Type something to say first');
    const clip = this.voiceClip;
    this.job('speech', v.text, 'Speaking', async () => {
      const body = { input: v.text, model: clip ? 'local-tts-clone' : 'local-tts' };
      if (clip) { body.speaker_ref_b64 = (await fileToDataURL(clip)).split(',')[1]; if (v.clipText) body.speaker_ref_text = v.clipText; }
      const r = await this.api('/api/speech', { method: 'POST', body, raw: true });
      let a = null; try { a = JSON.parse(decodeURIComponent(r.headers.get('X-Hearth-Artifact') || '')); } catch { /* not kept */ }
      if (a?.id) return { artifacts: [a] };
      return { url: URL.createObjectURL(await r.blob()), name: `hearth-${this.stamp()}.wav` };
    });
  }

  // ------------------------------------------------------------ models + skills
  renderModels() {
    this.el.querySelector('.ai-body').innerHTML = `<div class="ai-models"><div class="ai-mlist"></div>
      <div class="ai-skills"><div class="ai-gal-h"><b>Claude skills on the home PC</b><button class="linkbtn" data-act="skills">refresh</button></div><div class="ai-sk"><p class="muted sm">Loading…</p></div></div></div>`;
    this.paintModels(); this.loadSkills();
  }
  paintModels() {
    const box = this.el.querySelector('.ai-mlist'); if (!box) return;
    if (this.conn && this.conn !== 'ok') { box.innerHTML = `<div class="err">${esc(this.conn)}</div>`; return; }
    const KIND = { chat: 'Chat', image: 'Pictures', video: 'Video', speech: 'Voice' };
    const STATE = { ready: ['Loaded', 'good'], starting: ['Loading', 'warn'], stopping: ['Unloading', 'warn'], stopped: ['Off', ''] };
    const local = this.models.filter((m) => m.provider === 'local'), cloud = this.models.filter((m) => m.provider !== 'local');
    const row = (m) => { const [lbl, cls] = STATE[m.state] || [m.state, '']; const pend = this.pending?.has(m.id);
      return `<div class="ai-mrow"><div class="ai-mmain"><b>${esc(m.name)}</b> <span class="chip">${KIND[m.kind] || m.kind}</span>${m.aliases?.length ? ` <span class="muted sm">${esc(m.aliases.join(', '))}</span>` : ''}<div class="muted sm">${esc(m.description || '')}</div></div>
        <span class="chip ${cls}">${pend ? 'Working…' : lbl}</span>
        ${m.provider !== 'local' ? '' : m.state === 'ready' ? `<button class="btn sm" data-act="unload" data-id="${esc(m.id)}"${pend ? ' disabled' : ''}>Unload</button>` : `<button class="btn sm" data-act="load" data-id="${esc(m.id)}"${pend || m.state !== 'stopped' ? ' disabled' : ''}>Load</button>`}</div>`; };
    box.innerHTML = `<div class="ai-gal-h"><b>On the home PC</b><span class="muted sm">${this.serverUp ? 'Models load when asked and unload to make room; loading one may unload another.' : 'The model server is off. Start it from the Hearth AI app on the PC.'}</span></div>
      ${local.map(row).join('') || '<p class="muted sm">No local models listed.</p>'}
      <div class="ai-gal-h"><b>Cloud</b><span class="muted sm">Runs on the household's Claude subscription, signed in on the PC.</span></div>${cloud.map(row).join('')}`;
  }
  async modelAction(id, what) {
    (this.pending ||= new Set()).add(id); this.paintModels();
    try { await this.api(`/api/models/${encodeURIComponent(id)}/${what}`, { method: 'POST' }); toast(what === 'load' ? 'Loading; this can take a minute' : 'Unloaded', 'ok'); } catch (e) { toast(e.message, 'err'); }
    this.pending.delete(id); await this.loadModels(); this.paintModels();
  }
  async loadSkills() {
    const box = this.el.querySelector('.ai-sk'); if (!box) return;
    try {
      const { skills } = await this.api('/api/skills');
      const groups = new Map(); for (const s of skills) { if (!groups.has(s.source)) groups.set(s.source, []); groups.get(s.source).push(s); }
      box.innerHTML = [...groups].map(([src, ss]) => `<div class="ai-skg"><div class="muted sm">${esc(src === 'personal' ? 'Your own skills' : `Plugin: ${src}`)}</div>${ss.map((s) => `<div class="ai-skill"><b>${esc(s.name)}</b><span>${esc(s.description)}</span></div>`).join('')}</div>`).join('')
        || '<p class="muted sm">No skills installed in Claude Code on the PC yet.</p>';
    } catch (e) { box.innerHTML = `<div class="err">${esc(e.message)}</div>`; }
  }
}

// Downscale a picture before sending it (phones take 12 MP photos); returns a data URL
async function shrinkImage(file, max) {
  const url = await fileToDataURL(file);
  const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
  const s = Math.min(1, max / Math.max(img.width, img.height)); if (s === 1 && file.size < 2e6) return url;
  const c = document.createElement('canvas'); c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.9);
}
