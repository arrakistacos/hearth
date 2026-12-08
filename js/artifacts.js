// Artifacts: what the AI makes and what you save (pictures, videos, voice clips, replies, code, pasted
// things and files from a device). They live on the home PC and are copied to Google Drive, so they open
// on every device. Each chat has its own, and chats (with their artifacts) can be grouped into projects.
// The rules are kept by the home PC: unkept artifacts are deleted 14 days after they're made, with a
// warning 7 days before; Delete marks one for the daily sweep (undo until then); Keep stops the clock.
import { esc } from './util.js';
import { modal, h, toast, showMenu } from './ui.js';

const DAY = 86_400_000;
const ICON = { image: '🖼️', video: '🎬', audio: '🔊', text: '📄', file: '📦' };
export const SOURCE = { chat: 'Chat', pictures: 'Pictures', video: 'Video', voice: 'Voice', upload: 'From a device', paste: 'Pasted', reply: 'Saved reply', code: 'Saved code' };
export const fmtBytes = (n) => (n == null ? '' : n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(n < 10485760 ? 1 : 0)} MB` : `${(n / 1073741824).toFixed(1)} GB`);
const ago = (t) => { const s = (Date.now() - t) / 1000; return s < 60 ? 'just now' : s < 3600 ? `${Math.floor(s / 60)} min ago` : s < 86400 ? `${Math.floor(s / 3600)} h ago` : `${Math.floor(s / 86400)} d ago`; };
const when = (t) => (t ? new Date(t).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' }) : '');
export const daysLeft = (a) => (a.expiresAt ? Math.max(0, Math.ceil((a.expiresAt - Date.now()) / DAY)) : null);
const EXT = { javascript: 'js', js: 'js', typescript: 'ts', ts: 'ts', python: 'py', py: 'py', powershell: 'ps1', ps1: 'ps1', bash: 'sh', sh: 'sh', shell: 'sh', json: 'json', html: 'html', css: 'css', sql: 'sql', yaml: 'yaml', yml: 'yaml', xml: 'xml', csv: 'csv', markdown: 'md', md: 'md' };
export const extFor = (lang) => EXT[String(lang || '').toLowerCase()] || 'txt';
export const slug = (s, n = 40) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, n);
const stamp = () => new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-');
function status(a) {
  if (a.deleteMarked) return ['bad', 'Deleting at the next sweep'];
  if (a.keep) return ['good', 'Kept'];
  const d = daysLeft(a);
  return [d <= 7 ? 'warn' : '', d <= 0 ? 'Deletes at the next sweep' : `Deletes in ${d} day${d === 1 ? '' : 's'}`];
}
const driveBadge = (a) => (a.drive === 'synced' ? '<span class="art-d ok" title="Copied to Google Drive">☁ Drive</span>'
  : a.drive === 'error' ? '<span class="art-d warn" title="Only on the home PC for now; it will be copied to Drive later">PC only</span>'
    : '<span class="art-d" title="Being copied to Google Drive">⇡ copying</span>');
// copy text: the clipboard API, else the older select-and-copy (some in-app browsers refuse the API)
export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return; } catch (e) {
    const ta = document.createElement('textarea'); ta.value = text; ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0;font-size:16px'; document.body.append(ta);
    ta.select(); ta.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy'); ta.remove();
    if (!ok) throw e;
  }
}
async function toPng(blob) {
  if (blob.type === 'image/png') return blob;
  const bmp = await createImageBitmap(blob);
  const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height; c.getContext('2d').drawImage(bmp, 0, 0);
  return new Promise((res) => c.toBlob(res, 'image/png'));
}

export class ArtifactStore {
  constructor(ai) {
    this.ai = ai; this.items = []; this.projects = []; this.info = null; this.expiring = [];
    this.fns = new Set(); this.blobs = new Map(); this.filter = { scope: 'mine', project: '*', status: 'all' };
  }
  on(fn) { this.fns.add(fn); }
  changed() { for (const f of this.fns) { try { f(); } catch (e) { console.warn(e); } } }
  async load() {
    this.loading ||= this.ai.api('/api/artifacts?scope=household').then((j) => {
      this.items = j.artifacts || []; this.projects = j.projects || []; this.info = j.info || null; this.expiring = j.expiring || []; this.loaded = Date.now(); this.changed(); return j;
    }).finally(() => { this.loading = null; });
    return this.loading;
  }
  get(id) { return this.items.find((a) => a.id === id); }
  full(a) { return this.ai.url + a.url; }
  forChat(id) { return this.items.filter((a) => a.chatId === id && a.mine); }
  project(id) { return this.projects.find((p) => p.id === id); }
  projectName(id) { return id ? this.project(id)?.name || 'Project' : 'Unsorted'; }
  upsert(...as) { for (const a of as) { if (!a) continue; const i = this.items.findIndex((x) => x.id === a.id); if (i >= 0) this.items[i] = a; else this.items.unshift(a); } this.changed(); }
  async change(ids, ch) {
    if (!ids.length) return;
    const j = await this.ai.api('/api/artifacts/bulk', { method: 'POST', body: { ids, ...ch } });
    this.upsert(...j.artifacts);
  }
  async upload(file, meta = {}) {
    const m = { name: file.name || `file-${stamp()}`, mime: file.type || '', source: 'upload', ...meta };
    const j = await this.ai.api('/api/artifacts', { method: 'POST', body: file, headers: { 'Content-Type': 'application/octet-stream', 'X-Hearth-Meta': encodeURIComponent(JSON.stringify(m)) } });
    this.upsert(j.artifact); return j.artifact;
  }
  async saveText(name, text, meta = {}) {
    const j = await this.ai.api('/api/artifacts', { method: 'POST', body: { name, mime: /\.md$/.test(name) ? 'text/markdown' : 'text/plain', text, ...meta } });
    this.upsert(j.artifact); return j.artifact;
  }
  async addProject() {
    const name = await askName('New project', '');
    if (!name) return null;
    const j = await this.ai.api('/api/projects', { method: 'POST', body: { name } });
    this.projects.push(j.project); this.changed(); return j.project;
  }
  // a menu of projects; cb(projectId) ('' = no project)
  pickProject(x, y, current, cb) {
    showMenu(x, y, [{ header: 'Move to project' },
      { label: `${current ? '' : '✓ '}No project`, action: () => cb('') },
      ...[...this.projects].sort((a, b) => a.name.localeCompare(b.name)).map((p) => ({ label: `${p.id === current ? '✓ ' : ''}${p.name}`, action: () => cb(p.id) })),
      { sep: true }, { label: 'New project…', action: async () => { const p = await this.addProject(); if (p) cb(p.id); } }]);
  }
  projectMenu(x, y, id) {
    const p = this.project(id); if (!p) return;
    showMenu(x, y, [{ header: p.name },
      { label: 'Rename…', action: async () => { const n = await askName('Rename project', p.name); if (!n) return; await this.ai.api(`/api/projects/${id}`, { method: 'POST', body: { name: n } }); p.name = n; this.changed(); } },
      { label: 'Remove project (keeps its artifacts)', danger: true, action: async () => { await this.ai.api(`/api/projects/${id}`, { method: 'DELETE' }); await this.load(); } }]);
  }

  // ---------------------------------------------------------------- files: fetched once, so Share and Copy
  // can run straight from the tap (phones only allow sharing right after a tap)
  blob(a) {
    let b = this.blobs.get(a.id);
    if (!b) {
      b = { p: fetch(this.full(a)).then((r) => { if (!r.ok) throw new Error(`the home PC answered ${r.status}`); return r.blob(); }) };
      b.p.then((x) => { b.v = x; }, () => this.blobs.delete(a.id));
      this.blobs.set(a.id, b);
      if (this.blobs.size > 12) this.blobs.delete(this.blobs.keys().next().value);
    }
    return b;
  }
  file(a) { const b = this.blob(a); return b.v ? new File([b.v], a.name, { type: a.mime }) : null; }
  async share(a) {
    const f = this.file(a);
    try {
      if (f && navigator.canShare?.({ files: [f] })) return await navigator.share({ files: [f], title: a.name });
      if (navigator.share && a.driveUrl) return await navigator.share({ title: a.name, url: a.driveUrl });
    } catch (e) { if (e.name === 'AbortError') return; }
    if (!f) { toast('Getting it ready… tap Share again'); return; }
    this.download(a); // computers without a share sheet: save it instead
  }
  async copy(a) {
    try {
      if (a.kind === 'image' && window.ClipboardItem) {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': this.blob(a).p.then(toPng) })]);
        return toast('Picture copied', 'ok');
      }
      if (a.kind === 'text') {
        const t = this.blob(a).p.then((b) => b.text());
        try {
          if (!window.ClipboardItem || !navigator.clipboard?.write) throw new Error('no ClipboardItem');
          await navigator.clipboard.write([new ClipboardItem({ 'text/plain': t.then((x) => new Blob([x], { type: 'text/plain' })) })]);
        } catch { await copyText(await t); }
        return toast('Copied', 'ok');
      }
      return this.copyLink(a);
    } catch (e) { toast(`Couldn't copy (${e.message}). Try Share or Download.`, 'err'); }
  }
  async copyLink(a) {
    const link = a.driveUrl || this.full(a);
    try { await copyText(link); toast(a.driveUrl ? 'Drive link copied' : 'Link copied (works for a day; the Drive link comes once it is copied there)', 'ok'); } catch (e) { toast(`Couldn't copy the link: ${e.message}`, 'err'); }
  }
  async download(a) {
    try {
      const b = await this.blob(a).p;
      const u = URL.createObjectURL(b); const x = document.createElement('a'); x.href = u; x.download = a.name; document.body.append(x); x.click(); x.remove();
      setTimeout(() => URL.revokeObjectURL(u), 60_000);
    } catch (e) { toast(`Couldn't download: ${e.message}`, 'err'); }
  }

  // ---------------------------------------------------------------- adding: paste and upload
  async pasteFromClipboard(meta) {
    if (!navigator.clipboard?.read) return toast('Paste with Ctrl+V here, or use Upload');
    try {
      let n = 0;
      for (const it of await navigator.clipboard.read()) {
        const img = it.types.find((t) => t.startsWith('image/'));
        if (img) { const b = await it.getType(img); await this.upload(new File([b], `pasted-${stamp()}.${img.split('/')[1].replace('jpeg', 'jpg')}`, { type: img }), { ...meta, source: 'paste' }); n++; continue; }
        if (it.types.includes('text/plain')) { const t = await (await it.getType('text/plain')).text(); if (t.trim()) { await this.saveText(`pasted-${stamp()}.txt`, t, { ...meta, source: 'paste' }); n++; } }
      }
      toast(n ? `Saved ${n} from the clipboard` : 'The clipboard is empty', n ? 'ok' : '');
    } catch (e) { toast(/denied|permission/i.test(e.message) ? 'The browser blocked reading the clipboard; paste with Ctrl+V or long-press ▸ Paste' : `Couldn't paste: ${e.message}`, 'err'); }
  }
  async onPaste(e, meta) {
    const files = [...(e.clipboardData?.files || [])]; const text = e.clipboardData?.getData('text/plain') || '';
    if (!files.length && !text.trim()) return;
    e.preventDefault();
    try {
      for (const f of files) await this.upload(new File([f], f.name && f.name !== 'image.png' ? f.name : `pasted-${stamp()}.${(f.type.split('/')[1] || 'bin').replace('jpeg', 'jpg')}`, { type: f.type }), { ...meta, source: 'paste' });
      if (!files.length) await this.saveText(`pasted-${stamp()}.txt`, text, { ...meta, source: 'paste' });
      toast('Saved from the clipboard', 'ok');
    } catch (err) { toast(err.message, 'err'); }
  }
  async uploadPicked(meta) {
    const i = h('<input type="file" multiple style="position:fixed;left:-999px">'); document.body.append(i);
    const files = await new Promise((res) => { i.onchange = () => res([...i.files]); i.click(); });
    i.remove(); if (!files.length) return;
    toast(`Uploading ${files.length} file${files.length > 1 ? 's' : ''}…`);
    let n = 0; for (const f of files) { try { await this.upload(f, meta); n++; } catch (e) { toast(`${f.name}: ${e.message}`, 'err'); } }
    if (n) toast(`Saved ${n}`, 'ok');
  }

  // ---------------------------------------------------------------- drawing
  card(a) {
    const [cls, label] = status(a); const u = esc(this.full(a));
    const pv = a.kind === 'image' ? `<img loading="lazy" src="${u}" alt="">` : a.kind === 'video' ? `<video preload="metadata" muted playsinline src="${u}#t=0.1"></video><span class="art-play">▶</span>`
      : a.kind === 'text' ? `<pre>${esc((a.preview || '').slice(0, 280))}</pre>` : `<span class="art-ic">${ICON[a.kind] || ICON.file}</span>`;
    const acts = !a.mine ? `<button class="btn sm" data-act="art-share" data-id="${a.id}">Share</button>`
      : a.deleteMarked ? `<button class="btn sm" data-act="art-undo" data-id="${a.id}">Undo delete</button>`
        : `<button class="btn sm" data-act="art-share" data-id="${a.id}">Share</button><button class="btn sm${a.keep ? ' on' : ''}" data-act="art-keep" data-id="${a.id}">${a.keep ? 'Kept ✓' : 'Keep'}</button><button class="icon-btn art-more" data-act="art-more" data-id="${a.id}" title="More" aria-label="More">⋯</button>`;
    return `<div class="art${a.deleteMarked ? ' gone' : ''}" data-aid="${a.id}">
      <button class="art-pv k-${a.kind}" data-act="art-open" data-id="${a.id}" aria-label="Open ${esc(a.name)}">${pv}</button>
      <div class="art-name" title="${esc(a.name)}">${esc(a.name)}</div>
      <div class="art-sub">${esc(SOURCE[a.source] || a.source)}${a.mine ? '' : ` · ${esc(a.ownerName)}`} · ${fmtBytes(a.size)} · ${ago(a.created)}</div>
      <div class="art-row"><span class="chip ${cls}">${label}</span>${driveBadge(a)}</div>
      <div class="art-acts">${acts}</div></div>`;
  }
  grid(list, { empty = 'Nothing here yet.', group = false } = {}) {
    if (!list.length) return `<p class="muted sm art-empty">${empty}</p>`;
    if (!group) return `<div class="art-grid">${list.map((a) => this.card(a)).join('')}</div>`;
    const by = new Map(); for (const a of list) { const k = a.projectId || ''; if (!by.has(k)) by.set(k, []); by.get(k).push(a); }
    const keys = [...by.keys()].sort((x, y) => (x === '') - (y === '') || this.projectName(x).localeCompare(this.projectName(y)));
    return keys.map((k) => `<section class="art-group"><div class="art-gh"><b>${esc(this.projectName(k))}</b><span class="muted sm">${by.get(k).length}</span>${k ? `<button class="icon-btn" data-act="art-project" data-id="${k}" title="Rename or remove this project" aria-label="Project options">⋯</button>` : ''}</div>
      <div class="art-grid">${by.get(k).map((a) => this.card(a)).join('')}</div></section>`).join('');
  }
  rules() {
    const i = this.info; if (!i) return '';
    const d = i.drive || {};
    const drive = d.state === 'ok' ? `Copied to Google Drive${d.folderUrl ? ` (<a href="${esc(d.folderUrl)}" target="_blank" rel="noopener">${esc(d.folder)}</a>)` : ''}, where you both can open them.`
      : d.state === 'signin' ? 'Not copying to Google Drive yet: Drive isn\'t signed in on the home PC. Everything is safe on the PC.'
        : d.state === 'off' ? 'Kept on the home PC (Google Drive copying is off).'
          : d.state === 'error' ? 'Google Drive can\'t be reached right now; everything is safe on the home PC and is copied once it can.' : 'Checking Google Drive…';
    return `<p class="art-rules muted sm">Artifacts you don't keep are deleted ${i.ttlDays} days after they're made, with a warning ${i.warnDays} days before. Delete takes effect at the daily sweep${i.sweep?.next ? ` (next: ${esc(when(i.sweep.next))})` : ''}, so you can undo until then. ${drive}${i.unsynced ? ` ${i.unsynced} waiting to be copied.` : ''}</p>`;
  }
  // the full-size view, with every action
  open(id) {
    const a = this.get(id); if (!a) return;
    this.blob(a); // start fetching now, so Share and Copy work on the next tap
    const u = esc(this.full(a));
    const big = a.kind === 'image' ? `<img src="${u}" alt="">` : a.kind === 'video' ? `<video src="${u}" controls playsinline autoplay></video>` : a.kind === 'audio' ? `<audio src="${u}" controls autoplay></audio>`
      : a.kind === 'text' ? '<pre class="art-text">Loading…</pre>' : `<div class="art-ic big">${ICON[a.kind] || ICON.file}</div>`;
    const [cls, label] = status(a);
    const body = h(`<div class="art-view"><div class="art-big k-${a.kind}">${big}</div>
      <div class="art-vmeta"><span class="chip ${cls}">${label}</span>${driveBadge(a)}<span class="muted sm">${esc(SOURCE[a.source] || a.source)}${a.chatTitle ? ` · ${esc(a.chatTitle)}` : ''} · ${esc(this.projectName(a.projectId))} · ${fmtBytes(a.size)} · ${ago(a.created)}${a.mine ? '' : ` · ${esc(a.ownerName)}'s`}</span></div>
      ${a.note && a.source !== 'paste' ? `<p class="muted sm art-note">${esc(a.note)}</p>` : ''}
      <div class="art-vacts">
        <button class="btn primary" data-va="share">Share…</button><button class="btn" data-va="copy">${a.kind === 'image' ? 'Copy picture' : a.kind === 'text' ? 'Copy text' : 'Copy link'}</button>
        <button class="btn" data-va="download">Download</button>${a.driveUrl ? '<button class="btn" data-va="drive">Open in Drive</button>' : ''}<button class="btn" data-va="link">Copy link</button>
        ${a.mine ? `<button class="btn" data-va="keep">${a.keep ? 'Stop keeping' : 'Keep'}</button><button class="btn" data-va="move">Move to project…</button>
        <button class="btn ${a.deleteMarked ? '' : 'danger'}" data-va="${a.deleteMarked ? 'undo' : 'delete'}">${a.deleteMarked ? 'Undo delete' : 'Delete'}</button>` : ''}</div></div>`);
    const m = modal(a.name, body, { wide: true });
    if (a.kind === 'text') this.blob(a).p.then((b) => b.text()).then((t) => { const pre = body.querySelector('.art-text'); if (pre) pre.textContent = t.length > 200_000 ? `${t.slice(0, 200_000)}\n…` : t; }, (e) => { const pre = body.querySelector('.art-text'); if (pre) pre.textContent = e.message; });
    body.addEventListener('click', (e) => {
      const b = e.target.closest('[data-va]'); if (!b) return;
      const v = b.dataset.va;
      if (v === 'share') return this.share(a);
      if (v === 'copy') return this.copy(a);
      if (v === 'download') return this.download(a);
      if (v === 'link') return this.copyLink(a);
      if (v === 'drive') return window.open(a.driveUrl, '_blank', 'noopener');
      if (v === 'move') { const r = b.getBoundingClientRect(); return this.pickProject(r.left, r.bottom + 4, a.projectId, (p) => this.change([a.id], { projectId: p }).then(() => { m.close(); toast(`Moved to ${this.projectName(p)}`, 'ok'); }, (er) => toast(er.message, 'err'))); }
      const ch = v === 'keep' ? { keep: !a.keep } : v === 'delete' ? { delete: true } : v === 'undo' ? { delete: false } : null;
      if (ch) this.change([a.id], ch).then(() => { m.close(); if (v === 'delete') toast('Marked for deletion at the next sweep (undo any time before)', 'ok'); }, (er) => toast(er.message, 'err'));
    });
  }
  // card buttons (data-act="art-…")
  act(act, id, el) {
    const a = this.get(id);
    const r = el.getBoundingClientRect();
    if (act === 'art-open') return this.open(id);
    if (act === 'art-project') return this.projectMenu(r.left - 160, r.bottom + 4, id);
    if (!a) return;
    if (act === 'art-share') { if (!this.file(a)) { this.blob(a).p.then(() => {}, () => {}); return this.open(id); } return this.share(a); }
    if (act === 'art-keep') return this.change([id], { keep: !a.keep }).catch((e) => toast(e.message, 'err'));
    if (act === 'art-undo') return this.change([id], { delete: false }).catch((e) => toast(e.message, 'err'));
    if (act === 'art-more') {
      this.blob(a);
      return showMenu(r.right - 220, r.bottom + 4, [
        { label: 'Open', action: () => this.open(id) },
        { label: a.kind === 'image' ? 'Copy picture' : a.kind === 'text' ? 'Copy text' : 'Copy link', action: () => this.copy(a) },
        { label: 'Download', action: () => this.download(a) },
        a.driveUrl ? { label: 'Open in Drive', action: () => window.open(a.driveUrl, '_blank', 'noopener') } : null,
        { label: 'Move to project…', action: () => this.pickProject(r.right - 220, r.bottom + 4, a.projectId, (p) => this.change([id], { projectId: p }).catch((e) => toast(e.message, 'err'))) },
        { sep: true }, { label: 'Delete', danger: true, action: () => this.change([id], { delete: true }).then(() => toast('Marked for deletion at the next sweep', 'ok'), (e) => toast(e.message, 'err')) },
      ]);
    }
  }

  // ---------------------------------------------------------------- the warning, a week before deletion
  async warnExpiring() {
    if (this.warnedThisVisit) return;
    try { await this.load(); } catch { return; }
    const xs = this.expiring || []; if (!xs.length) return;
    this.warnedThisVisit = true;
    const body = h(`<div class="art-warn"><p>These are deleted automatically soon. Tick any you want to keep.</p>
      ${xs.map((a) => `<label class="art-wi"><input type="checkbox" value="${a.id}"><span class="art-wn">${esc(a.name)}<small class="muted">${esc(a.chatTitle || SOURCE[a.source] || '')}</small></span><span class="chip warn">${daysLeft(a) <= 0 ? 'next sweep' : `${daysLeft(a)} d`}</span></label>`).join('')}</div>`);
    const ids = xs.map((a) => a.id);
    modal(`${xs.length} artifact${xs.length > 1 ? 's' : ''} will be deleted soon`, body, { actions: [
      { label: 'Let them go', action: () => { this.change(ids, { warned: true }).catch(() => {}); } },
      { label: 'Keep ticked', primary: true, action: () => {
        const keep = [...body.querySelectorAll('input:checked')].map((i) => i.value);
        this.change(keep, { keep: true, warned: true }).then(() => keep.length && toast(`Keeping ${keep.length}`, 'ok')).catch((e) => toast(e.message, 'err'));
        this.change(ids.filter((x) => !keep.includes(x)), { warned: true }).catch(() => {});
      } }] });
  }
}

function askName(title, value) {
  return new Promise((res) => {
    const body = h(`<div class="form"><label>Name<input name="n" maxlength="60" value="${esc(value)}"></label></div>`);
    const m = modal(title, body, { actions: [{ label: 'Cancel', action: () => res('') }, { label: 'Save', primary: true, action: () => res(body.querySelector('input').value.trim()) }] });
    const inp = body.querySelector('input'); inp.focus(); inp.select();
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { res(inp.value.trim()); m.close(); } });
  });
}
