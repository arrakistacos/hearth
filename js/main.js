// App shell: login, layout, view switching, keyboard shortcuts, workspace actions.
import { CONFIG } from '../config.js';
import { store, LocalBackend, DEL } from './store.js';
import { evaluate } from './engine.js';
import { Timeline } from './timeline.js';
import { registry, sessionManager, localKey } from './sessions.js';
const DEFAULT_SPACE = CONFIG.spaceId || 'household';
import { NODE_TYPES } from './model.js';
import { GraphEditor, makeNode } from './graph.js';
import { Inspector } from './inspector.js';
import { Dashboard } from './dashboard.js';
import { Notes, Activity } from './notes.js';
import { ReceiptsView } from './receiptsView.js';
import { AssistantView } from './assistant.js';
import { fmtBytes } from './artifacts.js';
import { returnAlerts } from './receipts.js';
import { initTips } from './charts.js';
import { buildDemo } from './demo.js';
import { buildFromWorkbook, fetchFeed, rowsFromFile } from './importer.js';
import { $, $$, h, showMenu, closeMenu, closePop, modal, toast, confirmBox } from './ui.js';
import { uid, esc, todayISO, thisMonth, addMonths, monthLabel, download, setPaychecksPerYear, clone, num, rowsOf, toMap, debounce, throttle } from './util.js';

const app = {
  store, settings: {}, selection: new Set(), selectedEdge: null, result: null, month: thisMonth(), view: 'graph', dashId: null,
  users: CONFIG.users.map((u, i) => ({ ...u, name: u.name || `Person ${i + 1}` })), user: null,
};
window.hearth = app; // handy for poking around in the console
// SHA-256 of a lower-cased email: config.js stores only these, never the address itself
export async function emailHash(email) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(email).trim().toLowerCase()));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
app.hash = emailHash; // in the console: await hearth.hash('you@gmail.com')
// display names come from each person's Google profile and are shared through the private settings doc
function syncUsers() {
  const people = store.node('_settings')?.data?.people || {};
  for (const u of app.users) { const p = u.emailSha256 && people[u.emailSha256]; if (p?.name) u.name = p.name; }
}

// ------------------------------------------------------------------ settings
const SKEY = 'hearth:settings';
app.settings = { theme: 'dark', linkStyle: 'curve', linkMode: 'all', wheel: 'zoom', side: true, sideTab: 'insp', ...JSON.parse(localStorage.getItem(SKEY) || '{}') };
app.saveSettings = () => localStorage.setItem(SKEY, JSON.stringify(app.settings));
const shared = () => store.node('_settings')?.data || {};
function applyTheme() { document.documentElement.dataset.theme = app.settings.theme; }
applyTheme();

// ------------------------------------------------------------------ new versions
// An open app (a phone keeps it in memory for days) never reloads by itself. When it comes back to the front,
// and every 15 minutes, compare this page's script stamps with the server's; if they differ, offer a reload.
function watchForUpdate() {
  // every ?v=<hash> the page names (the import map, script and style tags), in order
  const stamps = (text) => (text.match(/\?v=[0-9a-f]+/g) || []).sort().join(',');
  const mine = stamps([...document.querySelectorAll('script[type="importmap"], script[src], link[rel="stylesheet"]')].map((e) => `${e.textContent} ${e.getAttribute('src') || ''} ${e.getAttribute('href') || ''}`).join(' '));
  if (!mine || ['localhost', '127.0.0.1'].includes(location.hostname)) return;
  let shown = false, last = 0;
  const check = async () => {
    if (shown || !navigator.onLine || Date.now() - last < 60_000) return;
    last = Date.now();
    try {
      const theirs = stamps(await (await fetch(`${location.pathname}?fresh=${Date.now()}`, { cache: 'no-store' })).text());
      if (!theirs || theirs === mine) return;
      shown = true;
      const bar = h('<div class="update-bar" role="status"><span>A new version of Hearth is ready.</span><button class="btn sm primary">Reload</button></div>');
      bar.querySelector('button').onclick = () => location.reload();
      document.body.append(bar);
    } catch { /* offline or slow: try again later */ }
  };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
  setInterval(check, 15 * 60_000);
  setTimeout(check, 15_000);
}

// ------------------------------------------------------------------ login
async function boot() {
  initTips();
  // keep a copy of the app on this device, so Hearth still opens when the internet is down
  if ('serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register(new URL('../sw.js', import.meta.url)).catch((e) => console.warn('offline copy', e));
  watchForUpdate();
  document.title = CONFIG.appName;
  $$('.brand-name').forEach((x) => { x.textContent = CONFIG.appName; });
  if (CONFIG.firebase) {
    const fb = await import('./firebase.js');
    try { await fb.initFirebase(CONFIG.firebase); } catch (e) { loginError(`Couldn't load Firebase: ${e.message}`); return; }
    app.fb = fb;
    fb.onAuth(async (u) => {
      if (!u) { showLogin(); return; }
      const email = (u.email || '').toLowerCase();
      const hash = await emailHash(email);
      const cu = app.users.find((x) => x.emailSha256 === hash || (x.email && x.email.toLowerCase() === email));
      if (!cu) { loginError(`This account isn't on the household list. To add it, put this in config.js users: { emailSha256: '${hash}' } — and add the email to the rules in the Firebase console.`); await fb.signOut(); return; }
      if (!u.emailVerified) { try { await app.fb.sendVerification(u); } catch { } loginError(`Check ${email} for a verification link, then sign in again.`); await fb.signOut(); return; }
      const name = String(u.displayName || email).split(/[\s@]/)[0] || cu.name;
      cu.name = name;
      const user = { uid: u.uid, name, color: cu.color, email, hash };
      await pickSession(user, (id) => { const b = new fb.FirebaseBackend(id, user); b.onStatus(renderSync); return b; });
    });
  } else showLogin();
}
function loginError(msg) { const e = $('#login .err'); e.textContent = msg; e.classList.remove('hidden'); showLogin(true); }
function showLogin(keepErr) {
  const L = $('#login'); L.classList.remove('hidden'); $('#app').classList.add('hidden');
  if (!keepErr) $('#login .err').classList.add('hidden');
  const body = $('#login .lbody');
  if (CONFIG.firebase) {
    body.innerHTML = `<button class="btn primary block" id="g">Sign in with Google</button><div class="or">or</div>
      <form id="ef"><input name="email" type="email" placeholder="Email" autocomplete="username" required><input name="pw" type="password" placeholder="Password" autocomplete="current-password" required><button class="btn block">Sign in</button><button type="button" class="linkbtn" id="reset">Forgot password?</button></form>`;
    $('#g').onclick = () => app.fb.signInGoogle({ sheets: CONFIG.googleSheetsScope }).catch((e) => loginError(e.message));
    $('#ef').onsubmit = (e) => { e.preventDefault(); app.fb.signInEmail(e.target.email.value, e.target.pw.value).catch((er) => loginError(er.message.replace('Firebase: ', ''))); };
    $('#reset').onclick = () => { const em = $('#ef').email.value; if (!em) return loginError('Type your email first'); app.fb.sendReset(em).then(() => toast('Reset email sent')).catch((e) => loginError(e.message)); };
  } else {
    body.innerHTML = `<p class="muted sm">Local mode — data stays in this browser. Open a second tab as the other person to see live sync. Add a Firebase config in <code>config.js</code> to share across devices.</p>
      ${app.users.map((u, i) => `<button class="btn block who" data-i="${i}"><i class="av" style="--pc:${u.color}">${esc(u.name[0])}</i>Continue as ${esc(u.name)}</button>`).join('')}`;
    $$('.who', body).forEach((b) => { b.onclick = () => { const u = app.users[+b.dataset.i]; sessionStorage.setItem('hearth:localUser', b.dataset.i); pickSession({ uid: `local-${u.name}`, name: u.name, color: u.color, email: u.email }, (id) => new LocalBackend(localKey(id, DEFAULT_SPACE))); }; });
    const last = sessionStorage.getItem('hearth:localUser'); if (last != null && app.users[+last]) $$('.who', body)[+last].click();
  }
}

// ------------------------------------------------------------------ sessions
// After signing in: open the session asked for by a switch, or the last one if this device skips the list; otherwise show the list.
async function pickSession(user, makeBackend) {
  $('#login').classList.add('hidden');
  app.reg = registry({ fb: app.fb, defaultId: DEFAULT_SPACE });
  const forced = sessionStorage.getItem('hearth:openSession'); sessionStorage.removeItem('hearth:openSession');
  const last = localStorage.getItem('hearth:session');
  let list = null; try { list = await app.reg.list(); } catch (e) { console.warn('sessions', e); }
  const open = (id, l) => { $('#sessions').classList.add('hidden'); app.space = id; app.sessionName = l?.[id]?.name || 'Our household'; localStorage.setItem('hearth:session', id); start(user, makeBackend(id)); };
  if (!list) { toast("Couldn't load the session list — opening your main session"); return open(DEFAULT_SPACE, null); }
  if (forced && list[forced]) return open(forced, list);
  if (localStorage.getItem('hearth:skipSessions') && last && list[last]) return open(last, list);
  sessionManager({ el: $('#sessions'), reg: app.reg, user, onOpen: (id, l) => open(id, l) });
}
function openSessions() {
  sessionManager({ el: $('#sessions'), reg: app.reg, user: app.user, current: app.space, inApp: true,
    onOpen: (id) => { if (id === app.space) { $('#sessions').classList.add('hidden'); return; } sessionStorage.setItem('hearth:openSession', id); location.reload(); } });
}
// keep the list's node count and "last opened" fresh
const noteSession = throttle(() => { if (!app.reg || !app.space) return; const n = [...store.nodes.values()].filter((x) => NODE_TYPES[x.type]).length; if (n !== app._sessN) { app._sessN = n; app.reg.patch(app.space, { nodes: n }).catch(() => { }); } }, 30e3);

// ------------------------------------------------------------------ start
async function start(user, backend) {
  app.user = user; app.backend = backend; app.space ||= DEFAULT_SPACE; app.defaultSpace = DEFAULT_SPACE;
  $('#login').classList.add('hidden'); $('#app').classList.remove('hidden');
  buildShell();
  store.on(onStore);
  await store.start(backend, user);
  if (user.hash) { const p = shared().people?.[user.hash]; if (!p || p.name !== user.name || p.color !== user.color) setShared({ [`people.${user.hash}`]: { name: user.name, color: user.color } }, true); }
  syncUsers();
  migrate();
  receiptChores();
  setInterval(receiptChores, 3 * 36e5); // the day can change while the app stays open
  renderSync();
  const empty = ![...store.nodes.values()].some((n) => NODE_TYPES[n.type]);
  app._sessN = [...store.nodes.values()].filter((x) => NODE_TYPES[x.type]).length;
  app.reg?.patch(app.space, { opened: Date.now(), openedBy: user.name, nodes: app._sessN }).catch(() => { });
  store.on(() => noteSession());
  if (empty) onboarding();
  else { app.graph.render(); requestAnimationFrame(() => { if (!localStorage.getItem(app.graph.viewKey)) app.graph.fit(); }); autoFeeds(); }
  setView(app.settings.view || (innerWidth < 760 ? 'dash' : 'graph'));
  // the home PC: the avatar's dot, and the warning about artifacts that will be deleted within a week
  if (app.fb && app.ai.url) {
    pcCheck(); setInterval(pcCheck, 60_000);
    setTimeout(() => app.ai.art.warnExpiring(), 3000);
  }
}

function buildShell() {
  app.graph = new GraphEditor(app, $('#graph'));
  app.timeline = new Timeline(app, $('#tl'));
  app.inspector = new Inspector(app, $('#p-insp'));
  app.dashboard = new Dashboard(app, $('#dash'));
  app.receipts = new ReceiptsView(app, $('#rcpt'));
  app.ai = new AssistantView(app, $('#ai'));
  app.notes = new Notes(app, $('#p-notes'));
  app.activity = new Activity(app, $('#p-hist'));
  $('#me').innerHTML = `<i class="av" style="--pc:${app.user.color}">${esc(app.user.name[0])}</i>`;
  $('#me').title = `${app.user.name}${app.user.email ? ` · ${app.user.email}` : ''}`;
  $$('[data-view]').forEach((b) => { b.onclick = () => setView(b.dataset.view); });
  $$('[data-tab]').forEach((b) => { b.onclick = () => setTab(b.dataset.tab); });
  $('#mPrev').onclick = () => setMonth(addMonths(app.month, -1)); $('#mNext').onclick = () => setMonth(addMonths(app.month, 1));
  $('#month').onchange = (e) => e.target.value && setMonth(e.target.value);
  $('#mNow').onclick = () => setMonth(thisMonth());
  $('#undo').onclick = () => store.undo(); $('#redo').onclick = () => store.redo();
  $('#theme').onclick = () => { app.settings.theme = app.settings.theme === 'dark' ? 'light' : 'dark'; app.saveSettings(); applyTheme(); refresh(); };
  $('#menuBtn').onclick = (e) => workspaceMenu(e);
  $('#sessBtn').textContent = app.sessionName || 'Our household'; $('#sessBtn').title = 'Sessions: switch, copy, rename or delete'; $('#sessBtn').onclick = () => openSessions();
  $('#me').onclick = (e) => userMenu(e);
  $('#sideToggle').onclick = () => toggleSide();
  // drag the panel's left edge to resize; width is remembered per device
  const side = $('#side'); const applyW = () => { side.style.width = app.settings.sideW ? `${app.settings.sideW}px` : ''; };
  applyW();
  $('#sideGrip').addEventListener('pointerdown', (e) => {
    e.preventDefault(); document.body.classList.add('resizing');
    const mv = (ev) => { app.settings.sideW = Math.round(Math.max(300, Math.min(innerWidth - 240, innerWidth - ev.clientX))); applyW(); };
    const up = () => { document.body.classList.remove('resizing'); window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); app.saveSettings(); if (app.view === 'dash' && app.result) app.dashboard.render(); app.graph.drawMini(); };
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
  });
  $('#sideGrip').addEventListener('dblclick', () => { app.settings.sideW = null; applyW(); app.saveSettings(); if (app.view === 'dash' && app.result) app.dashboard.render(); });
  if (innerWidth < 760) app.settings.side = false;
  $('#side').classList.toggle('hidden', !app.settings.side);
  setTab(app.settings.sideTab || 'insp');
  window.addEventListener('keydown', onKey);
  setMonth(app.month, true);
}

// one-time data upgrades for nodes saved by older versions
function migrate() {
  // Property HOA used to be per month (`hoa`); it is now per year (`hoaYear`)
  const ops = [];
  for (const n of store.nodes.values()) if (n.type === 'property' && n.data && n.data.hoaYear === undefined && n.data.hoa !== undefined) ops.push({ t: 'patch', col: 'nodes', id: n.id, fields: { 'data.hoaYear': Math.round(num(n.data.hoa) * 12 * 100) / 100, 'data.hoa': DEL } });
  if (ops.length) store.batch(ops, null, null, { undoable: false, quiet: true });
}

// receipts: delete ones older than a year, and nudge about returns that are due soon (once a day per device)
function receiptChores() {
  const n = app.receipts.purgeOld(); if (n) toast(`Removed ${n} receipt${n > 1 ? 's' : ''} older than a year`);
  const due = app.receipts.alertCount(); const key = `hearth:returnNudge:${todayISO()}`;
  let seen = true; try { seen = !!localStorage.getItem(key); } catch { }
  if (due && !seen) { try { localStorage.setItem(key, '1'); } catch { } toast(`↩ ${due} item${due > 1 ? 's' : ''} to return soon — see Receipts`, 'warn'); }
  recompute();
}

// ------------------------------------------------------------------ evaluation + render loop
const recompute = debounce(() => refresh(), 30);
function onStore(info) {
  if (info.presence) { renderPeople(); app.graph?.render(); return; }
  if (info.cols?.has?.('nodes') || info.cols?.has?.('edges')) { const sp = shared(); if (sp.paychecksPerYear) setPaychecksPerYear(num(sp.paychecksPerYear)); syncUsers(); }
  recompute();
}
function refresh() {
  const sp = shared();
  const nodes = new Map([...store.nodes].filter(([, n]) => NODE_TYPES[n.type]));
  app.result = evaluate(nodes, store.edges, { month: app.month, start: sp.trackStart || addMonths(app.month, -11), extraFlags: returnAlerts([...store.receipts.values()], todayISO()) });
  // drop selections of deleted nodes
  for (const id of app.selection) if (!store.node(id)) app.selection.delete(id);
  app.timeline.compute();
  if (app.view === 'graph') { app.graph.render(); app.timeline.render(); } else if (app.view === 'rcpt') app.receipts.render(); else if (app.view === 'dash') app.dashboard.render();
  if (app.settings.side) renderSide();
  renderBadges(); renderPeople();
}
function renderSide() {
  const t = app.settings.sideTab;
  if (t === 'insp') app.inspector.render(); if (t === 'notes') app.notes.render(); if (t === 'hist') app.activity.render();
}
function renderBadges() {
  const n = app.notes.badge(); const b = $('#notesBadge'); b.textContent = n || ''; b.classList.toggle('hidden', !n);
  const D = app.result && (app.result.dashboards.get(app.dashboard.dash?.id) || app.result.fallback);
  const red = D ? D.flags.filter((f) => f.sev === 'red').length : 0; const fb = $('#flagBadge'); fb.textContent = red || ''; fb.classList.toggle('hidden', !red);
  const due = app.receipts.alertCount(); const rb = $('#rcptBadge'); rb.textContent = due || ''; rb.classList.toggle('hidden', !due);
}
function renderPeople() {
  const ps = [...store.presence.values()].filter((p) => p.name && p.name !== app.user?.name);
  const uniq = [...new Map(ps.map((p) => [p.name, p])).values()];
  $('#people').innerHTML = uniq.map((p) => `<i class="av" style="--pc:${p.color}" title="${esc(p.name)} is online${p.view ? ` · ${p.view === 'dash' ? 'dashboard' : 'graph'}` : ''}">${esc(p.name[0])}</i>`).join('');
}
function renderSync() {
  const s = app.backend?.kind === 'firebase' ? app.backend.status() : 'local';
  const label = { local: 'Local only', synced: 'Synced', saving: 'Saving…', offline: 'Offline — will sync', error: 'Sync error' }[s];
  $('#sync').className = `sync ${s}`; $('#sync').textContent = label; $('#sync').title = s === 'local' ? 'Data is stored in this browser. Add Firebase in config.js to share between devices.' : s === 'error' ? String(app.backend.err?.message || '') : '';
}

// ------------------------------------------------------------------ app API used by modules
app.select = (ids, primary, silent) => {
  app.selection = new Set(ids); app.selectedEdge = null;
  if (ids.length) app.inspector.id = primary || ids[ids.length - 1];
  app.graph.render();
  if (app.view === 'graph' && app.result) app.timeline?.update();
  if (!silent) { store.setPresence({ selected: ids, view: app.view }); if (app.settings.side && app.settings.sideTab === 'insp') app.inspector.render(); else if (app.settings.sideTab === 'notes') app.notes.render(); }
};
app.selectEdge = (id) => { app.selection = new Set(); app.selectedEdge = id; app.graph.render(); };
app.commentCount = (id) => app.notes?.openCount(id) || 0;
app.userByName = (n) => app.users.find((u) => u.name === n);
app.openInspector = (id) => { if (id) { app.select([id]); } if (!app.settings.side) toggleSide(); setTab('insp'); };
app.openNotes = (id, compose) => { if (!app.settings.side) toggleSide(); setTab('notes'); app.notes.setNode(id, compose); };
app.openActivity = (id) => { if (!app.settings.side) toggleSide(); app.activity.nodeFilter = id; setTab('hist'); };
app.focusNode = (id) => { if (!store.node(id)) return; setView('graph'); const n = store.node(id); if (n.frame && store.node(n.frame)?.data?.collapsed) store.patchNode(n.frame, { 'data.collapsed': false }, 'expanded frame', { quiet: true }); app.select([id]); requestAnimationFrame(() => app.graph.centerOn(id)); if (app.settings.side) setTab('insp'); };
app.closeFloating = () => { closeMenu(); closePop(); };
app.addNodeQuiet = (type, extra = {}) => { const n = makeNode(type, 0, 0, extra); store.addNode(n); return n; };
app.showShortcuts = showShortcuts;
app.openReceipt = (id) => { setView('rcpt'); app.receipts.open(id); };
app.action = async (name, id) => {
  if (name === 'openDashboard') { app.dashId = id; setView('dash'); }
  if (name === 'syncFeed') await syncFeed(id, true);
  if (name === 'connectGoogle' && app.fb) { try { await app.fb.reconnectGoogle(); toast('Google Sheets connected', 'ok'); await syncFeed(id, true); refresh(); } catch (e) { toast(e.message, 'err'); } }
};
app.key = (k) => doKey(k);
app.getShared = () => shared();
app.setShared = (fields, quiet) => setShared(fields, quiet);

function setView(v) {
  app.view = v; app.settings.view = v; app.saveSettings();
  $$('[data-view]').forEach((b) => b.classList.toggle('on', b.dataset.view === v));
  $('#app').classList.toggle('v-rcpt', v === 'rcpt' || v === 'ai'); // the inspector has nothing to show for receipts or AI
  $('#app').classList.toggle('v-ai', v === 'ai');
  $('#gcol').classList.toggle('hidden', v !== 'graph'); $('#dash').classList.toggle('hidden', v !== 'dash'); $('#rcpt').classList.toggle('hidden', v !== 'rcpt'); $('#ai').classList.toggle('hidden', v !== 'ai');
  if (v === 'ai') app.ai.show(); else app.ai.hide();
  store.setPresence({ selected: [...app.selection], view: v });
  if (app.result) refresh();
}
function setTab(t) {
  app.settings.sideTab = t; app.saveSettings();
  $$('[data-tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === t));
  $$('.ppanel').forEach((p) => p.classList.toggle('hidden', p.id !== `p-${t}`));
  if (app.result) renderSide(); renderBadges();
}
function toggleSide() { app.settings.side = !app.settings.side; app.saveSettings(); $('#side').classList.toggle('hidden', !app.settings.side); if (app.settings.side) renderSide(); }
function setMonth(m, quiet) { app.month = m; $('#month').value = m; $('#mNow').classList.toggle('hidden', m === thisMonth()); if (!quiet) refresh(); }

// ------------------------------------------------------------------ keyboard
function onKey(e) {
  const t = e.target; if (t && (t.isContentEditable || /INPUT|TEXTAREA|SELECT/.test(t.tagName))) return;
  if ($('.modal-bg')) return;
  const k = `${e.ctrlKey || e.metaKey ? 'ctrl+' : ''}${e.altKey ? 'alt+' : ''}${e.shiftKey ? 'shift+' : ''}${e.key.toLowerCase()}`;
  if (doKey(k, e)) e.preventDefault();
}
function doKey(k) {
  const sel = [...app.selection].map((id) => store.node(id)).filter(Boolean);
  const map = {
    'ctrl+z': () => store.undo(), 'ctrl+shift+z': () => store.redo(), 'ctrl+y': () => store.redo(),
    '1': () => setView('graph'), 'shift+?': () => showShortcuts(), '?': () => showShortcuts(), '2': () => setView('dash'), '3': () => setView('rcpt'), '4': () => setView('ai'), n: () => toggleSide(), escape: () => { app.closeFloating(); app.select([]); },
  };
  if (app.view === 'rcpt') Object.assign(map, { '/': () => document.querySelector('#rcpt [data-q]')?.focus(), a: () => app.receipts.edit(null) });
  if (app.view === 'graph') Object.assign(map, {
    'shift+a': () => { const m = app.graph.lastMouse || { x: innerWidth / 2, y: innerHeight / 2 }; app.graph.addMenu(m.x, m.y); },
    x: () => del(), delete: () => del(), backspace: () => del(),
    h: () => sel.length && store.batch(sel.filter((n) => n.type !== 'frame').map((n) => ({ t: 'patch', col: 'nodes', id: n.id, fields: { collapsed: !sel[0].collapsed } })).concat(sel.filter((n) => n.type === 'frame').map((n) => ({ t: 'patch', col: 'nodes', id: n.id, fields: { 'data.collapsed': !n.data?.collapsed } }))), 'toggled collapse', null, { quiet: true }),
    'ctrl+h': () => sel.length && store.batch(sel.map((n) => ({ t: 'patch', col: 'nodes', id: n.id, fields: { hideUnused: !sel[0].hideUnused } })), 'toggled unused sockets', null, { quiet: true }),
    m: () => sel.length && store.batch(sel.map((n) => ({ t: 'patch', col: 'nodes', id: n.id, fields: { muted: !sel[0].muted } })), `${sel[0].muted ? 'unmuted' : 'muted'} ${sel.length === 1 ? sel[0].title : `${sel.length} nodes`}`, sel[0].id),
    'ctrl+d': () => duplicate(sel), 'ctrl+c': () => copy(sel), 'ctrl+v': () => paste(), 'ctrl+j': () => frameSel(sel), 'alt+p': () => sel.length && store.batch(sel.map((n) => ({ t: 'patch', col: 'nodes', id: n.id, fields: { frame: null } })), 'removed from frame'),
    home: () => app.graph.fit(), f: () => app.graph.fit(sel.length ? new Set(sel.map((n) => n.id)) : null), 'ctrl+a': () => app.select([...store.nodes.values()].filter((n) => NODE_TYPES[n.type]).map((n) => n.id)),
    k: () => app.graph.tool('knife'),
    e: () => app.graph.toggleExplode(),
    t: () => app.timeline.toggle(),
  });
  const f = map[k]; if (!f) return false; f(); return true;
}
function del() {
  if (app.selectedEdge) { store.removeEdges([app.selectedEdge]); app.selectedEdge = null; return; }
  const ids = [...app.selection]; if (!ids.length) return;
  store.removeNodes(ids); app.select([]); toast(`Deleted ${ids.length} node${ids.length > 1 ? 's' : ''} — Ctrl+Z to undo`);
}
function cloneNodes(nodes, dx = 40, dy = 40) {
  const idMap = new Map(nodes.map((n) => [n.id, uid()]));
  const ns = nodes.map((n) => ({ ...clone(n), id: idMap.get(n.id), x: n.x + dx, y: n.y + dy, title: nodes.length === 1 ? `${n.title} copy` : n.title, frame: idMap.get(n.frame) || (nodes.length === 1 ? n.frame : null), meta: undefined }));
  const es = [...store.edges.values()].filter((e) => idMap.has(e.from.n) && idMap.has(e.to.n)).map((e) => ({ ...clone(e), id: uid(), from: { ...e.from, n: idMap.get(e.from.n) }, to: { ...e.to, n: idMap.get(e.to.n) } }));
  return { ns, es };
}
function duplicate(sel) {
  if (!sel.length) return; const { ns, es } = cloneNodes(sel.filter((n) => n.id !== '_settings'));
  store.batch([...ns.map((n) => ({ t: 'set', col: 'nodes', id: n.id, doc: n })), ...es.map((e) => ({ t: 'set', col: 'edges', id: e.id, doc: e }))], `duplicated ${sel.length === 1 ? sel[0].title : `${sel.length} nodes`}`);
  app.select(ns.map((n) => n.id));
}
function copy(sel) { if (!sel.length) return; const ids = new Set(sel.map((n) => n.id)); localStorage.setItem('hearth:clip', JSON.stringify({ nodes: sel, edges: [...store.edges.values()].filter((e) => ids.has(e.from.n) && ids.has(e.to.n)) })); toast(`Copied ${sel.length} node${sel.length > 1 ? 's' : ''}`); }
function paste() {
  const c = JSON.parse(localStorage.getItem('hearth:clip') || 'null'); if (!c?.nodes?.length) return;
  const m = app.graph.lastMouse ? app.graph.toLayout(app.graph.toWorld(app.graph.lastMouse.x, app.graph.lastMouse.y)) : { x: 0, y: 0 };
  const x0 = Math.min(...c.nodes.map((n) => n.x)), y0 = Math.min(...c.nodes.map((n) => n.y));
  const idMap = new Map(c.nodes.map((n) => [n.id, uid()]));
  const ns = c.nodes.map((n) => ({ ...n, id: idMap.get(n.id), x: Math.round(m.x + n.x - x0), y: Math.round(m.y + n.y - y0), frame: idMap.get(n.frame) || null, meta: undefined }));
  const es = c.edges.map((e) => ({ ...e, id: uid(), from: { ...e.from, n: idMap.get(e.from.n) }, to: { ...e.to, n: idMap.get(e.to.n) } }));
  store.batch([...ns.map((n) => ({ t: 'set', col: 'nodes', id: n.id, doc: n })), ...es.map((e) => ({ t: 'set', col: 'edges', id: e.id, doc: e }))], `pasted ${ns.length} node${ns.length > 1 ? 's' : ''}`);
  app.select(ns.map((n) => n.id));
}
function frameSel(sel) {
  const ns = sel.filter((n) => n.type !== 'frame'); if (!ns.length) return;
  const rs = ns.map((n) => app.graph.rect(n, true)); const pad = 30;
  const x0 = Math.min(...rs.map((r) => r.x)) - pad, y0 = Math.min(...rs.map((r) => r.y)) - pad - 24, x1 = Math.max(...rs.map((r) => r.x + r.w)) + pad, y1 = Math.max(...rs.map((r) => r.y + r.h)) + pad;
  const f = makeNode('frame', x0, y0, { w: Math.round(x1 - x0), h: Math.round(y1 - y0), title: 'Group' });
  store.batch([{ t: 'set', col: 'nodes', id: f.id, doc: f }, ...ns.map((n) => ({ t: 'patch', col: 'nodes', id: n.id, fields: { frame: f.id } }))], `framed ${ns.length} nodes`, f.id);
  app.select([f.id]);
}

// ------------------------------------------------------------------ feeds
async function syncFeed(id, loud) {
  const n = store.node(id); if (!n) return;
  const token = app.fb?.googleToken?.();
  try {
    const rows = await fetchFeed(n, { token });
    store.patchNode(id, { 'data.cache': { rows, fetchedAt: Date.now(), by: app.user.name, error: null } }, `fetched ${rows.length} rows into ${n.title}`);
    if (loud) toast(`Fetched ${rows.length} rows`, 'ok');
  } catch (e) {
    if (e.authFailed) app.fb?.clearGoogleToken?.(); // forget the bad pass so Connect shows again
    store.patchNode(id, { 'data.cache.error': e.message, 'data.cache.fetchedAt': n.data.cache?.fetchedAt || null }, null, { undoable: false });
    if (loud) toast(e.message, 'err');
  }
}
function autoFeeds() {
  for (const n of store.nodes.values()) if (n.type === 'sheetfeed' && n.data?.auto && (n.data.url || n.data.sheetId) && Date.now() - (n.data.cache?.fetchedAt || 0) > 6 * 36e5) syncFeed(n.id, false);
}

// ------------------------------------------------------------------ workspace menu
function workspaceMenu(e) {
  const r = e.currentTarget.getBoundingClientRect(); const sel = [...app.selection].map((id) => store.node(id)).filter(Boolean);
  const log = sel.find((n) => n.type === 'ledger');
  showMenu(r.left, r.bottom + 4, [
    { label: 'Sessions — switch, copy, rename, delete…', action: openSessions }, { sep: true },
    { header: 'Bring data in' },
    { label: 'Import Excel workbook (Overall Outlook)…', action: importWorkbook },
    { label: log ? `Import CSV / XLSX rows into “${log.title}”…` : 'Import CSV / XLSX rows (select an Expense Log first)', disabled: !log, action: () => importRows(log) },
    { label: 'Fetch all Google Sheet feeds now', action: () => [...store.nodes.values()].filter((n) => n.type === 'sheetfeed').forEach((n) => syncFeed(n.id, true)) },
    { sep: true }, { header: 'Workspace' },
    { label: 'Settings…', action: settingsModal },
    { label: 'Export backup (.json)', action: () => download(`hearth-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(store.snapshot(), null, 1)) },
    { label: 'Restore backup…', action: restoreBackup },
    { label: 'Load demo household', action: loadDemo },
    { label: 'Clear everything…', danger: true, action: async () => { if (await confirmBox('Delete every node, link and note in this workspace? Export a backup first if unsure.', 'Clear everything', true)) { store.replaceAll({ nodes: [], edges: [] }, 'cleared workspace'); for (const id of store.comments.keys()) store.delComment(id); } } },
    { sep: true },
    { label: 'Keyboard shortcuts', hint: '?', action: showShortcuts },
    { label: 'Setup guide (logins & sync)', action: setupGuide },
  ]);
}
// ------------------------------------------------------------------ the home PC, from the avatar
// Memory, graphics memory and disk of the AI PC, plus where artifacts are kept. A dot on the avatar turns
// amber or red when one of them runs high, so it shows without opening anything.
const GB = (b) => (b / 1073741824).toFixed(b >= 107374182400 ? 0 : 1);
function pcBar(label, used, total, text) {
  const p = total ? Math.min(100, (used / total) * 100) : 0; const cls = p >= 90 ? 'bad' : p >= 75 ? 'warn' : '';
  return `<div class="pc-r"><div class="pc-l"><span>${label}</span><span class="muted">${text}</span></div><div class="pc-bar ${cls}" role="meter" aria-label="${label}" aria-valuenow="${Math.round(p)}" aria-valuemin="0" aria-valuemax="100"><i style="width:${p.toFixed(1)}%"></i></div></div>`;
}
function pcHTML(s) {
  const a = s.artifacts || {}; const d = a.drive || {}; const q = d.quota || null;
  const qUsed = q && +(q.usage ?? q.used ?? q.Usage ?? q.storageQuota?.usage), qLim = q && +(q.limit ?? q.Limit ?? q.storageQuota?.limit);
  const drive = { ok: 'copying to Google Drive', signin: 'Drive not signed in on the PC', error: 'Drive unreachable; kept on the PC', off: 'kept on the PC only' }[d.state] || 'checking Drive';
  return [
    s.ram && pcBar('Memory (RAM)', s.ram.usedBytes, s.ram.totalBytes, `${GB(s.ram.usedBytes)} of ${GB(s.ram.totalBytes)} GB`),
    s.vram ? pcBar('Graphics memory (VRAM)', s.vram.usedMB, s.vram.totalMB, `${(s.vram.usedMB / 1024).toFixed(1)} of ${(s.vram.totalMB / 1024).toFixed(0)} GB`) : '<div class="pc-r muted sm">Graphics memory: reading…</div>',
    s.disk && pcBar(`Storage (${esc(s.disk.path.replace(/\\$/, ''))})`, s.disk.totalBytes - s.disk.freeBytes, s.disk.totalBytes, `${GB(s.disk.freeBytes)} GB free of ${GB(s.disk.totalBytes)} GB`),
    qLim > 0 ? pcBar('Google Drive', qUsed, qLim, `${GB(qLim - qUsed)} GB free of ${GB(qLim)} GB`) : '',
    `<div class="pc-a muted sm">Artifacts: ${a.count ?? 0} yours (${a.kept ?? 0} kept) · ${fmtBytes(a.localBytes || 0)} on the PC · ${drive}${a.unsynced ? ` · ${a.unsynced} waiting` : ''}</div>`,
  ].filter(Boolean).join('');
}
function paintPcDot(s) {
  const r = [s.ram && s.ram.usedBytes / s.ram.totalBytes, s.vram && s.vram.usedMB / s.vram.totalMB, s.disk && 1 - s.disk.freeBytes / s.disk.totalBytes].filter((x) => x != null);
  const worst = Math.max(0, ...r);
  $('#me').dataset.pc = worst >= 0.9 ? 'bad' : worst >= 0.75 ? 'warn' : 'ok';
  $('#me').title = `${app.user.name}${app.user.email ? ` · ${app.user.email}` : ''} · home PC: memory ${Math.round((r[0] || 0) * 100)}%, graphics ${Math.round((r[1] || 0) * 100)}%, storage ${Math.round((r[2] || 0) * 100)}%`;
}
async function pcCheck() {
  if (!app.ai?.url || !app.fb || document.hidden) return null;
  try { const s = await app.ai.api('/api/system'); paintPcDot(s); return s; } catch { delete $('#me').dataset.pc; return null; }
}
function pcPanel() {
  const el = h('<div class="pc"><div class="pc-h"><b>Home PC</b><button class="linkbtn" data-pc-open>AI ›</button></div><div class="pc-b"><p class="muted sm">Checking…</p></div></div>');
  el.querySelector('[data-pc-open]').onclick = () => { closeMenu(); setView('ai'); };
  if (!app.ai?.url) { el.querySelector('.pc-b').innerHTML = '<p class="muted sm">Connect the AI server (AI ▸ ⚙) to see the home PC here.</p>'; return el; }
  let seen = false;
  const fill = async () => {
    if (seen && !el.isConnected) return clearInterval(t);
    try { const s = await app.ai.api('/api/system'); seen = true; paintPcDot(s); el.querySelector('.pc-b').innerHTML = pcHTML(s); } catch (er) { seen = true; el.querySelector('.pc-b').innerHTML = `<p class="muted sm">${esc(er.message)}</p>`; }
  };
  const t = setInterval(fill, 4000); fill();
  return el;
}

function userMenu(e) {
  const r = e.currentTarget.getBoundingClientRect();
  showMenu(r.right - 280, r.bottom + 4, [
    { header: `${app.user.name}${app.user.email ? ` · ${app.user.email}` : ''}` },
    ...(app.fb ? [{ el: pcPanel() }, { sep: true }] : []),
    ...(app.fb ? [{ label: app.fb.googleToken() ? 'Google Sheets connected ✓' : 'Connect Google Sheets (read-only)', action: () => app.fb.reconnectGoogle().then(() => { toast('Google Sheets connected', 'ok'); autoFeeds(); }).catch((er) => toast(er.message, 'err')) }] : []),
    { label: app.settings.theme === 'dark' ? 'Light theme' : 'Dark theme', action: () => $('#theme').click() },
    { label: 'Sign out', action: () => { if (app.fb) app.fb.signOut().then(() => location.reload()); else { sessionStorage.removeItem('hearth:localUser'); location.reload(); } } },
  ]);
}
function pickFile(accept) { return new Promise((res) => { const i = h(`<input type="file" accept="${accept}" style="position:fixed;left:-999px">`); document.body.append(i); i.onchange = () => { res(i.files[0]); i.remove(); }; i.click(); }); }
let xlsxP = null;
function loadXLSX() { if (window.XLSX) return Promise.resolve(window.XLSX); xlsxP ||= new Promise((res, rej) => { const s = document.createElement('script'); s.src = new URL('../vendor/xlsx.full.min.js', import.meta.url).href; s.onload = () => res(window.XLSX); s.onerror = rej; document.head.append(s); }); return xlsxP; }
async function importWorkbook() {
  const f = await pickFile('.xlsx,.xlsm,.xls'); if (!f) return;
  try {
    const XLSX = await loadXLSX(); const wb = XLSX.read(await f.arrayBuffer(), { cellDates: true });
    const g = buildFromWorkbook(XLSX, wb, { month: app.month });
    const s = g.stats; const hasData = [...store.nodes.values()].some((n) => NODE_TYPES[n.type]);
    const apply = (mode) => {
      if (mode === 'replace') store.replaceAll({ nodes: g.nodes, edges: g.edges }, `imported ${f.name}`);
      else { const maxY = Math.max(0, ...[...store.nodes.values()].map((n) => n.y + 400)); g.nodes.forEach((n) => { n.y += maxY + 200; }); store.batch([...g.nodes.map((n) => ({ t: 'set', col: 'nodes', id: n.id, doc: n })), ...g.edges.map((e) => ({ t: 'set', col: 'edges', id: e.id, doc: e }))], `imported ${f.name}`); }
      setShared({ trackStart: g.settings.trackStart });
      setTimeout(() => app.graph.fit(), 120); toast(`Imported ${g.nodes.length} nodes`, 'ok');
    };
    modal('Import workbook', `<p>Found <b>${s.people}</b> budget sheets, <b>${s.transactions}</b> transactions, <b>${s.goals}</b> goals, <b>${s.trips}</b> trips and <b>${s.properties}</b> properties in <b>${esc(f.name)}</b>.</p><p class="muted sm">The file is read in your browser; the result is saved to this workspace${app.backend.kind === 'firebase' ? ' (your private Firebase project)' : ' (this browser)'}. Nothing goes into the GitHub repo.</p>`, { actions: [{ label: 'Cancel' }, ...(hasData ? [{ label: 'Add next to current graph', action: () => apply('add') }] : []), { label: hasData ? 'Replace workspace' : 'Import', primary: true, danger: hasData, action: () => apply('replace') }] });
  } catch (e) { console.error(e); toast(`Import failed: ${e.message}`, 'err'); }
}
async function importRows(log) {
  const f = await pickFile('.csv,.xlsx,.xls'); if (!f) return;
  try {
    const XLSX = await loadXLSX(); const rows = rowsFromFile(XLSX, await f.arrayBuffer(), { date: 'Date', line: 'Line item', desc: 'Description / store', amount: 'Amount', category: 'Category (auto)', notes: 'Notes' }, log.data.owner);
    const have = new Set(rowsOf(log.data.rows).map((r) => `${r.date}|${(+r.amount).toFixed(2)}|${r.desc}`));
    const fresh = rows.filter((r) => !have.has(`${r.date}|${r.amount.toFixed(2)}|${r.desc}`));
    if (!fresh.length) return toast('No new rows (all already in the log)');
    const f2 = {}; fresh.forEach((r, i) => { const { owner, ...rest } = r; void owner; f2[`data.rows.${uid(8)}`] = { ...rest, o: -Date.now() - i }; });
    store.patchNode(log.id, f2, `imported ${fresh.length} rows into ${log.title}`); toast(`Added ${fresh.length} rows (${rows.length - fresh.length} duplicates skipped)`, 'ok');
  } catch (e) { toast(e.message, 'err'); }
}
async function restoreBackup() {
  const f = await pickFile('.json'); if (!f) return;
  try { const s = JSON.parse(await f.text()); if (!s.nodes) throw new Error('Not a Hearth backup'); if (await confirmBox(`Replace this workspace with the backup (${s.nodes.length} nodes)?`, 'Restore', true)) { store.replaceAll(s, `restored backup ${f.name}`); migrate(); setTimeout(() => app.graph.fit(), 120); } } catch (e) { toast(e.message, 'err'); }
}
async function loadDemo() {
  const hasData = [...store.nodes.values()].some((n) => NODE_TYPES[n.type]);
  if (hasData && !(await confirmBox('Replace this workspace with the demo household?', 'Load demo', true))) return;
  const d = buildDemo(app.month); store.replaceAll(d, 'loaded demo household'); setShared(d.settings); setTimeout(() => app.graph.fit(), 120);
}
function setShared(fields, quiet) {
  const s = store.node('_settings');
  if (!s) { const data = {}; for (const [k, v] of Object.entries(fields)) { const ks = k.split('.'); let o = data; ks.slice(0, -1).forEach((x) => { o = o[x] ||= {}; }); o[ks[ks.length - 1]] = v; } store.setNode({ id: '_settings', type: 'settings', title: 'Settings', x: 0, y: 0, data }, { undoable: false }); }
  else store.patchNode('_settings', Object.fromEntries(Object.entries(fields).map(([k, v]) => [`data.${k}`, v])), quiet ? null : 'changed settings', { undoable: !quiet });
}
function settingsModal() {
  const sp = shared();
  const body = h(`<div class="form"><label>Tracking starts (first month counted in “to date” totals)<input type="month" name="trackStart" value="${esc(sp.trackStart || '')}"></label>
    <label>Paychecks per year (for “per paycheck” amounts)<input type="number" name="ppy" value="${esc(sp.paychecksPerYear || 26)}"></label>
    <p class="muted sm">These are shared by both of you. Theme, link style and wheel behaviour are per device.</p></div>`);
  modal('Settings', body, { actions: [{ label: 'Cancel' }, { label: 'Save', primary: true, action: () => { setShared({ trackStart: body.querySelector('[name=trackStart]').value, paychecksPerYear: num(body.querySelector('[name=ppy]').value) || 26 }); setPaychecksPerYear(num(body.querySelector('[name=ppy]').value) || 26); } }] });
}
function onboarding() {
  app.graph.render();
  modal(`“${app.sessionName || 'New session'}” is empty`, `<p>Your household finances as a node graph: budget sheets, expense logs, goals, trips, properties and businesses wired together, with a dashboard that flags anything over budget or off track.</p><p>How do you want to start this session? (To start from an existing one instead, use <b>Sessions → Copy</b>.)</p>`, {
    actions: [{ label: 'Blank graph' }, { label: 'Load demo household', action: () => loadDemo() }, { label: 'Import my Excel workbook…', primary: true, action: () => importWorkbook() }],
  });
}
function showShortcuts() {
  const rows = [['Shift A / double-click', 'Add node (search)'], ['Drag socket → socket', 'Link (drag off an input to detach)'], ['Drop a link on empty space', 'Add a node already linked'], ['Ctrl + right-drag  /  K', 'Knife: cut links'], ['Double-click a link', 'Insert reroute dot'], ['Double-click $ label', 'Edit money flow'], ['Middle-drag / Space-drag / Alt-drag', 'Pan'], ['Wheel / pinch', 'Zoom (toggle 🖱 to pan with wheel)'], ['H', 'Collapse node or frame'], ['Ctrl H', 'Hide unused sockets'], ['M', 'Mute (leave out of totals)'], ['Ctrl J / Alt P', 'Frame selection / remove from frame'], ['Ctrl D, Ctrl C, Ctrl V', 'Duplicate, copy, paste'], ['X / Delete', 'Delete'], ['Home / F', 'Frame all / selected'], ['E', 'Explode / compact view (▾ for Spread or Flow)'], ['T', 'Timeline drawer — money over time'], ['Ctrl Z / Ctrl Shift Z', 'Undo / redo (your own changes)'], ['1 / 2 / 3 / 4', 'Graph / Dashboard / Receipts / AI'], ['N', 'Toggle side panel']];
  modal('Shortcuts', `<div class="keys">${rows.map(([k, v]) => `<div><kbd>${esc(k)}</kbd><span>${esc(v)}</span></div>`).join('')}</div>`, { wide: true });
}
function setupGuide() {
  modal('Setup: logins & live sync', `<ol class="guide">
    <li>Create a free project at <a href="https://console.firebase.google.com" target="_blank" rel="noopener">console.firebase.google.com</a> and add a <b>Web app</b>. Copy its config.</li>
    <li><b>Authentication → Sign-in method</b>: enable <b>Google</b> (and Email/Password if you like). Under <b>Settings → Authorized domains</b> add your GitHub Pages domain.</li>
    <li><b>Firestore Database</b> → create (production mode). Paste <code>firestore.rules</code> from the repo into the Rules tab and put your two real emails in it there.</li>
    <li>For the Sheets feed: in Google Cloud console for the same project, enable the <b>Google Sheets API</b>; on the OAuth consent screen add both of you as test users.</li>
    <li>Put the config and each person's email fingerprint (<code>await hearth.hash('you@gmail.com')</code> in the browser console) in <code>config.js</code>, push, reload. Each of you signs in with your own account; every change is stamped with who made it.</li>
    <li>Open <b>Workspace → Import Excel workbook</b> once to load your data.</li></ol>
    <p class="muted sm">Right now: <b>${app.backend.kind === 'firebase' ? 'Firebase mode' : 'Local mode'}</b>. The README in the repo has the same steps with screenshots-free detail.</p>`, { wide: true });
}

boot();
void toMap; void monthLabel;
