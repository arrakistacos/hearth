// Notes sidebar (pinned comments, review requests, replies) and the change history.
import { esc, uid, relTime } from './util.js';
import { md } from './dashboard.js';
import { DEL } from './store.js';
import { confirmBox } from './ui.js';

export class Notes {
  constructor(app, el) {
    this.app = app; this.el = el; this.store = app.store; this.filter = 'open'; this.nodeFilter = null; this.replyOpen = new Set();
    el.addEventListener('click', (e) => this.click(e));
    el.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { const f = e.target.closest('form'); f?.requestSubmit(); } });
    el.addEventListener('submit', (e) => { e.preventDefault(); this.submit(e.target); });
  }
  me() { return this.app.user.name; }
  others() { return this.app.users.filter((u) => u.name !== this.me()); }
  list() { return [...this.store.comments.values()].sort((a, b) => (b.pinned - a.pinned) || (b.ts - a.ts)); }
  needsMe() { return this.list().filter((c) => !c.resolved && c.forUser === this.me()); }
  openCount(nodeId) { return this.list().filter((c) => !c.resolved && c.nodeId === nodeId).length; }
  badge() { const seen = +localStorage.getItem(`hearth:seen:${this.me()}`) || 0; return this.list().filter((c) => !c.resolved && c.by !== this.me() && (c.forUser === this.me() || c.ts > seen || Object.values(c.replies || {}).some((r) => r.ts > seen && r.by !== this.me()))).length; }
  markSeen() { localStorage.setItem(`hearth:seen:${this.me()}`, Date.now()); }
  setNode(id, compose) { this.nodeFilter = id; this.filter = 'all'; this.render(); if (compose) setTimeout(() => this.el.querySelector('textarea')?.focus(), 30); }

  render() {
    const sel = [...this.app.selection][0]; const selNode = sel ? this.store.node(sel) : null;
    const attachTo = this.nodeFilter ? this.store.node(this.nodeFilter) : selNode;
    let cs = this.list();
    if (this.nodeFilter) cs = cs.filter((c) => c.nodeId === this.nodeFilter);
    if (this.filter === 'open') cs = cs.filter((c) => !c.resolved);
    if (this.filter === 'me') cs = cs.filter((c) => !c.resolved && c.forUser === this.me());
    if (this.filter === 'pinned') cs = cs.filter((c) => c.pinned && !c.resolved);
    if (this.filter === 'resolved') cs = cs.filter((c) => c.resolved);
    const other = this.others()[0]?.name;
    const nMe = this.needsMe().length;
    this.el.innerHTML = `
      <form class="compose"><textarea name="text" rows="3" placeholder="Write a note${other ? ` for ${esc(other)}` : ''}… (Ctrl+Enter to post)"></textarea>
        <div class="c-opts"><label title="Attach the note to a node"><select name="attach"><option value="">📌 Board</option>${attachTo ? `<option value="${attachTo.id}" selected>📎 ${esc(attachTo.title)}</option>` : ''}${this.app.view === 'dash' ? '<option value="__dash">📊 Dashboard</option>' : ''}</select></label>
        ${other ? `<label class="chk"><input type="checkbox" name="review" checked> Ask ${esc(other)} to review</label>` : ''}<label class="chk"><input type="checkbox" name="pin"> Pin</label><button class="btn primary sm">Post</button></div></form>
      <div class="n-filters">${[['open', 'Open'], ['me', `For me${nMe ? ` (${nMe})` : ''}`], ['pinned', 'Pinned'], ['all', 'All'], ['resolved', 'Resolved']].map(([k, l]) => `<button class="${this.filter === k ? 'on' : ''}" data-f="${k}">${l}</button>`).join('')}</div>
      ${this.nodeFilter ? `<div class="n-node">Notes on <b>${esc(this.store.node(this.nodeFilter)?.title || 'deleted node')}</b> <button class="linkbtn" data-clear>show all</button></div>` : ''}
      <div class="n-list">${cs.length ? cs.map((c) => this.cardHTML(c)).join('') : '<div class="muted sm pad">Nothing here.</div>'}</div>`;
    this.markSeen();
  }
  cardHTML(c) {
    const u = this.app.userByName(c.by); const node = c.nodeId && c.nodeId !== '__dash' ? this.store.node(c.nodeId) : null;
    const replies = Object.entries(c.replies || {}).map(([id, r]) => ({ id, ...r })).sort((a, b) => a.ts - b.ts);
    return `<div class="ncard${c.resolved ? ' resolved' : ''}${c.pinned ? ' pinned' : ''}${c.forUser === this.me() && !c.resolved ? ' forme' : ''}" data-c="${c.id}">
      <div class="nc-h"><i class="av" style="--pc:${u?.color || '#888'}">${esc((c.by || '?')[0])}</i><b>${esc(c.by)}</b><small>${relTime(c.ts)}</small>${c.pinned ? '<span class="pin" title="Pinned">📌</span>' : ''}</div>
      ${node ? `<button class="nc-node" data-goto="${node.id}">📎 ${esc(node.title)}</button>` : c.nodeId === '__dash' ? '<span class="nc-node">📊 Dashboard</span>' : ''}
      ${c.forUser ? `<div class="nc-for ${c.resolved ? '' : 'open'}">${c.resolved ? `✓ Reviewed${c.resolvedBy ? ` by ${esc(c.resolvedBy)}` : ''}` : `Waiting on ${esc(c.forUser)}`}</div>` : ''}
      <div class="nc-t">${md(c.text)}</div>
      ${replies.map((r) => `<div class="nc-r"><b>${esc(r.by)}</b> <small>${relTime(r.ts)}</small><div>${md(r.text)}</div></div>`).join('')}
      ${this.replyOpen.has(c.id) ? `<form class="nc-rf" data-reply="${c.id}"><textarea name="text" rows="2" placeholder="Reply…"></textarea><button class="btn sm primary">Reply</button></form>` : ''}
      <div class="nc-a"><button data-a="reply">Reply</button><button data-a="resolve">${c.resolved ? 'Reopen' : c.forUser === this.me() ? 'Mark reviewed' : 'Resolve'}</button><button data-a="pin">${c.pinned ? 'Unpin' : 'Pin'}</button>${c.by === this.me() ? '<button data-a="del">Delete</button>' : ''}</div></div>`;
  }
  submit(form) {
    const text = form.text.value.trim(); if (!text) return;
    if (form.dataset.reply) { const id = form.dataset.reply; this.store.patchComment(id, { [`replies.${uid(6)}`]: { by: this.me(), ts: Date.now(), text } }); this.replyOpen.delete(id); this.render(); return; }
    const other = this.others()[0]?.name;
    const c = { id: `${Date.now().toString(36)}${uid(4)}`, ts: Date.now(), by: this.me(), text, nodeId: form.attach?.value || null, forUser: form.review?.checked && other ? other : null, pinned: !!form.pin?.checked, resolved: false, replies: {} };
    this.store.putComment(c); this.app.store._logActivity(`posted a note${c.forUser ? ` for ${c.forUser}` : ''}`, c.nodeId && c.nodeId !== '__dash' ? c.nodeId : null);
    this.render();
  }
  async click(e) {
    const t = e.target.closest('button'); if (!t) return;
    if (t.dataset.f) { this.filter = t.dataset.f; this.render(); return; }
    if (t.dataset.clear !== undefined) { this.nodeFilter = null; this.render(); return; }
    if (t.dataset.goto) { this.app.focusNode(t.dataset.goto); return; }
    const card = t.closest('[data-c]'); if (!card || !t.dataset.a) return; const id = card.dataset.c; const c = this.store.comments.get(id);
    if (t.dataset.a === 'reply') { this.replyOpen.has(id) ? this.replyOpen.delete(id) : this.replyOpen.add(id); this.render(); setTimeout(() => this.el.querySelector(`[data-reply="${id}"] textarea`)?.focus(), 20); }
    if (t.dataset.a === 'resolve') this.store.patchComment(id, c.resolved ? { resolved: false, resolvedBy: DEL } : { resolved: true, resolvedBy: this.me(), resolvedAt: Date.now() });
    if (t.dataset.a === 'pin') this.store.patchComment(id, { pinned: !c.pinned });
    if (t.dataset.a === 'del' && await confirmBox('Delete this note?', 'Delete', true)) this.store.delComment(id);
  }
}

export class Activity {
  constructor(app, el) { this.app = app; this.el = el; this.nodeFilter = null; el.addEventListener('click', (e) => { const b = e.target.closest('[data-goto],[data-clear]'); if (!b) return; if (b.dataset.goto) this.app.focusNode(b.dataset.goto); else { this.nodeFilter = null; this.render(); } }); }
  render() {
    let acts = [...this.app.store.activity.values()].sort((a, b) => b.ts - a.ts);
    if (this.nodeFilter) acts = acts.filter((a) => a.nodeId === this.nodeFilter);
    let last = '';
    this.el.innerHTML = `${this.nodeFilter ? `<div class="n-node">History of <b>${esc(this.app.store.node(this.nodeFilter)?.title || '')}</b> <button class="linkbtn" data-clear>show all</button></div>` : ''}<div class="act-list">${acts.slice(0, 250).map((a) => {
      const day = new Date(a.ts).toDateString(); const hd = day !== last ? `<div class="act-day">${day === new Date().toDateString() ? 'Today' : day}</div>` : ''; last = day;
      const u = this.app.userByName(a.by);
      return `${hd}<div class="act"><i class="av sm" style="--pc:${u?.color || '#888'}">${esc((a.by || '?')[0])}</i><div><b>${esc(a.by)}</b> ${esc(a.label)}${a.nodeId && this.app.store.node(a.nodeId) && !String(a.label).includes(a.nodeTitle || '\u0000') ? ` <button class="linkbtn" data-goto="${a.nodeId}">${esc(a.nodeTitle)}</button>` : a.nodeId && this.app.store.node(a.nodeId) ? ` <button class="linkbtn" data-goto="${a.nodeId}">↗</button>` : ''}<small>${new Date(a.ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</small></div></div>`;
    }).join('') || '<div class="muted sm pad">No changes yet.</div>'}</div>`;
  }
}
