// Receipts view: scan / store receipts, add their totals to an expense log, search them,
// and get a heads-up before the return window closes on anything flagged "might return".
import { esc, uid, num, norm, todayISO, monthLabel, clone } from './util.js';
import { DEL } from './store.js';
import { modal, h, toast } from './ui.js';
import * as R from './receipts.js';

const LAST_LEDGER = 'hearth:receiptLedger';
const money2 = R.fmtMoney;

export class ReceiptsView {
  constructor(app, el) {
    this.app = app; this.el = el; this.store = app.store; this.q = ''; this.filter = 'all';
    el.addEventListener('click', (e) => this.click(e));
    el.addEventListener('input', (e) => { if (e.target.dataset.q !== undefined) { this.q = e.target.value; this.renderBody(); } });
  }
  all() { return [...this.store.receipts.values()]; }
  today() { return todayISO(); }
  get canTakePhoto() { return matchMedia('(pointer: coarse)').matches; }

  // ------------------------------------------------------------- expense logs
  ledgers() {
    return [...this.store.nodes.values()].filter((n) => n.type === 'ledger')
      .map((n) => ({ id: n.id, owner: n.data?.owner || '', label: n.data?.owner && !norm(n.title).includes(norm(n.data.owner)) ? `${n.data.owner} — ${n.title}` : n.title, node: n }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }
  defaultLedger() {
    const ls = this.ledgers(); let last = null; try { last = localStorage.getItem(LAST_LEDGER); } catch { }
    if (ls.some((l) => l.id === last)) return last;
    return (ls.find((l) => norm(l.owner) === norm(this.app.user?.name)) || ls[0])?.id || '';
  }
  ledgerTitle(id) { const n = id && this.store.node(id); return n ? n.title : ''; }
  linesFor(ledgerId) { const n = this.store.node(ledgerId); return n ? this.app.inspector.linesFor(n) : []; }
  categoryFor(ledgerId, line) { const n = this.store.node(ledgerId); return n && line ? this.app.inspector.categoryForLine(n, line) || '' : ''; }

  // Ops that keep the receipt's row in its expense log in step with the receipt
  ledgerOps(prev, next) {
    const ops = []; const rowId = next.rowId || prev?.rowId || `rc${next.id}`; next.rowId = rowId;
    if (prev?.ledgerId && prev.ledgerId !== next.ledgerId && this.store.node(prev.ledgerId)?.data?.rows?.[prev.rowId || rowId]) ops.push({ t: 'patch', col: 'nodes', id: prev.ledgerId, fields: { [`data.rows.${prev.rowId || rowId}`]: DEL } });
    const L = next.ledgerId && this.store.node(next.ledgerId); if (!L) return ops;
    const row = { date: next.date || '', line: next.line || '', desc: next.store || '', amount: R.expenseAmount(next), receipt: next.id };
    const cat = this.categoryFor(L.id, next.line);
    const ex = L.data?.rows?.[rowId];
    if (!ex) ops.push({ t: 'patch', col: 'nodes', id: L.id, fields: { [`data.rows.${rowId}`]: { ...row, category: cat, notes: '🧾 receipt', o: -Date.now() } } });
    else {
      const f = {}; for (const [k, v] of Object.entries(row)) if (ex[k] !== v) f[`data.rows.${rowId}.${k}`] = v;
      if (ex.line !== row.line && cat) f[`data.rows.${rowId}.category`] = cat;
      if (Object.keys(f).length) ops.push({ t: 'patch', col: 'nodes', id: L.id, fields: f });
    }
    return ops;
  }

  // ------------------------------------------------------------- housekeeping
  alertCount() { return R.returnQueue(this.all(), this.today()).filter((q) => q.left >= 0 && q.left <= R.RETURN_WARN_DAYS).length; }
  // Receipts older than a year are deleted (their expense-log rows stay)
  purgeOld() {
    const old = this.all().filter((r) => R.isExpired(r, this.today())); if (!old.length) return 0;
    this.store.batch(old.map((r) => ({ t: 'del', col: 'receipts', id: r.id })), `removed ${old.length} receipt${old.length > 1 ? 's' : ''} older than a year`, null, { undoable: false });
    this.store.delScans(old.flatMap((r) => Array.from({ length: r.pages || 0 }, (_, i) => `${r.id}_${i}`))).catch(() => { });
    return old.length;
  }

  // ------------------------------------------------------------- list
  render() {
    if (!this.el.querySelector('.rc-h')) {
      this.el.innerHTML = `<div class="rc-wrap"><div class="rc-h"><div><h1>Receipts</h1><div class="rc-sub"></div></div>
        <div class="rc-tools"><input type="search" data-q placeholder="Search store, item, amount…" aria-label="Search receipts"><button class="btn primary" data-act="add">＋ Add receipt</button></div></div>
        <div class="rc-filters"></div><div class="rc-body"></div></div>`;
    }
    this.renderBody();
  }
  renderBody() {
    const body = this.el.querySelector('.rc-body'); if (!body) return;
    const all = this.all(); const today = this.today();
    const queue = R.returnQueue(all, today).filter((q) => q.left >= 0);
    this.el.querySelector('.rc-sub').textContent = `${all.length} receipt${all.length === 1 ? '' : 's'} · each kept for a year, then deleted automatically`;
    const nRet = new Set(queue.map((q) => q.r.id)).size;
    this.el.querySelector('.rc-filters').innerHTML = [['all', 'All'], ['ret', `Might return${nRet ? ` (${nRet})` : ''}`], ['month', 'This month']].map(([k, l]) => `<button class="${this.filter === k ? 'on' : ''}" data-f="${k}">${l}</button>`).join('');
    let res = R.searchReceipts(all, this.q);
    if (this.filter === 'ret') { const ids = new Set(queue.map((q) => q.r.id)); res = res.filter((x) => ids.has(x.r.id)); }
    if (this.filter === 'month') res = res.filter((x) => String(R.receiptDate(x.r)).slice(0, 7) === today.slice(0, 7));
    let html = '';
    if (queue.length && !this.q) html += this.queueHTML(queue);
    if (!all.length) html += `<div class="rc-empty"><div class="big">🧾</div><p><b>No receipts yet.</b></p><p class="muted">Snap a photo of a receipt: the app reads the store, date, total and items, adds the total to the expense log you pick, and keeps the scan for a year. Tick “might return” on anything you’re unsure about and you’ll get a heads-up ${R.RETURN_WARN_DAYS} days before the return window closes.</p><button class="btn primary" data-act="add">＋ Add your first receipt</button></div>`;
    else if (!res.length) html += `<div class="rc-empty"><p class="muted">${this.q ? `No receipts mention “${esc(this.q)}”.` : 'Nothing here.'}</p></div>`;
    else {
      let last = '';
      for (const x of res) {
        const m = String(R.receiptDate(x.r) || '').slice(0, 7);
        if (m !== last) { html += `<div class="rc-month">${m ? monthLabel(m, true) : 'No date'}</div>`; last = m; }
        html += this.cardHTML(x);
      }
    }
    body.innerHTML = html;
  }
  queueHTML(queue) {
    return `<section class="rc-queue"><header><b>Return reminders</b><small class="muted">Items you might return, soonest first</small></header>${queue.map(({ r, item, by, left }) => {
      const st = left <= 1 ? 'bad' : left <= R.RETURN_WARN_DAYS ? 'warn' : '';
      return `<div class="rq" data-open="${esc(r.id)}"><div class="rq-m"><b>${esc(item.name || 'Item')}</b><small>${esc(r.store || 'Receipt')} · ${money2(item.price)} · return by ${R.niceDate(by)}</small></div>
        <span class="chip ${st}">${left === 0 ? 'Last day' : `${left} day${left === 1 ? '' : 's'} left`}</span>
        <span class="rq-a"><button class="btn sm" data-qa="returned" data-r="${esc(r.id)}" data-i="${esc(item.id)}" title="I returned it — takes it off the expense">Returned</button><button class="btn sm" data-qa="keep" data-r="${esc(r.id)}" data-i="${esc(item.id)}" title="I'm keeping it — stop reminding me">Keep</button></span></div>`;
    }).join('')}</section>`;
  }
  mark(s) {
    const terms = norm(this.q).split(/\s+/).filter(Boolean); let out = esc(s);
    for (const t of terms) out = out.replace(new RegExp(esc(t).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), (m) => `<mark>${m}</mark>`);
    return out;
  }
  cardHTML({ r, hits, ocrHits }) {
    const items = R.itemsOf(r); const today = this.today();
    const shown = hits.length ? hits : items.slice(0, 4);
    const pend = R.pendingReturns(r); const by = R.returnBy(r); const left = by ? R.daysBetween(today, by) : null;
    const ret = R.returnedAmount(r);
    const badges = [
      pend.length ? (left != null && left >= 0 ? `<span class="chip ${left <= 1 ? 'bad' : left <= R.RETURN_WARN_DAYS ? 'warn' : ''}">↩ ${pend.length} to decide · ${left === 0 ? 'last day' : `${left}d left`}</span>` : '<span class="chip">↩ return window closed</span>') : '',
      ret ? `<span class="chip good">${money2(ret)} returned</span>` : '',
      r.ledgerId ? '' : '<span class="chip">Not in an expense log</span>',
    ].join('');
    return `<button class="rcard" data-open="${esc(r.id)}"><div class="rthumb">${r.thumb ? `<img src="${esc(r.thumb)}" alt="" loading="lazy">` : '<span>🧾</span>'}</div>
      <div class="rmain"><div class="rtop"><b>${this.mark(r.store || 'Receipt')}</b><span class="ramt">${money2(r.total)}</span></div>
      <div class="rmeta">${R.niceDate(r.date)}${r.owner ? ` · ${esc(r.owner)}` : ''}${r.line ? ` · ${esc(r.line)}` : ''}${r.pages ? ` · ${r.pages} page${r.pages > 1 ? 's' : ''}` : ''}</div>
      ${shown.length ? `<div class="ritems">${shown.map((i) => `<span class="${i.returned ? 'gone' : ''}">${i.ret && !i.returned ? '↩ ' : ''}${this.mark(i.name || '')}</span>`).join('')}${!hits.length && items.length > 4 ? `<span class="more">+${items.length - 4} more</span>` : ''}</div>` : ''}
      ${ocrHits?.length ? `<div class="rocr">${ocrHits.map((l) => `<span>“${this.mark(l)}”</span>`).join('')}</div>` : ''}
      ${badges ? `<div class="rbadges">${badges}</div>` : ''}</div></button>`;
  }
  click(e) {
    const t = e.target.closest('button,[data-open]'); if (!t || !this.el.contains(t)) return;
    if (t.dataset.act === 'add') return this.edit(null);
    if (t.dataset.f) { this.filter = t.dataset.f; this.renderBody(); return; }
    if (t.dataset.qa) { e.stopPropagation(); this.setItem(t.dataset.r, t.dataset.i, t.dataset.qa === 'returned' ? { returned: true, returnedAt: Date.now() } : { ret: false }); return; }
    if (t.dataset.open) this.edit(t.dataset.open);
  }
  open(id) { if (this.store.receipt(id)) this.edit(id); }

  // flag / unflag / mark returned one item, keeping the expense log in step
  setItem(rid, iid, fields) {
    const r = this.store.receipt(rid); const it = r?.items?.[iid]; if (!it) return;
    const next = clone(r); Object.assign(next.items[iid], fields);
    const f = {}; for (const [k, v] of Object.entries(fields)) f[`items.${iid}.${k}`] = v;
    const ops = [{ t: 'patch', col: 'receipts', id: rid, fields: { ...f, by: this.app.user.name, at: Date.now() } }, ...this.ledgerOps(r, next)];
    const label = fields.returned ? `returned ${it.name} to ${r.store} (−${money2(it.price)})` : fields.ret === false ? `kept ${it.name} from ${r.store}` : `updated ${it.name} on the ${r.store} receipt`;
    this.store.batch(ops, label, r.ledgerId || null, { undoable: false });
    toast(fields.returned ? `Marked returned — ${r.ledgerId ? `${money2(it.price)} taken off ${this.ledgerTitle(r.ledgerId)}` : 'done'}` : 'Got it — no more reminders for that item', 'ok');
  }

  // ------------------------------------------------------------- add / edit
  edit(id) {
    const cur = id ? this.store.receipt(id) : null; if (id && !cur) return;
    const isNew = !cur; const today = this.today();
    const f = cur ? { ...clone(cur), items: R.itemsOf(cur) } : { id: uid(12), date: today, store: '', total: '', ledgerId: this.defaultLedger(), line: '', returnDays: R.DEFAULT_RETURN_DAYS, items: [], notes: '', ocr: '' };
    const pages = []; const touched = new Set(); let busy = false;
    const ledgers = this.ledgers();
    const body = h(`<div class="rf">
      <div class="rf-side">${isNew ? `<div class="rf-pages"></div><div class="rf-pick">
          ${this.canTakePhoto ? '<label class="btn primary">📷 Take photo<input type="file" accept="image/*" capture="environment" data-file hidden></label>' : ''}
          <label class="btn${this.canTakePhoto ? '' : ' primary'}">${this.canTakePhoto ? 'From photos' : '📷 Add receipt photo'}<input type="file" accept="image/*" multiple data-file hidden></label></div>
          <p class="muted sm">Long receipt? Add each part as its own photo. The text is read on this device — the photo isn’t sent anywhere else.</p>
          <div class="rf-ocr hidden"><div class="pbar"><i></i></div><span></span></div>`
        : `<div class="rf-scans">${cur.pages ? '<p class="muted sm">Loading scan…</p>' : '<p class="muted sm">No scan was saved with this receipt.</p>'}</div>`}</div>
      <div class="rf-main">
        <div class="rf-row3"><label>Date<input type="date" data-k="date"></label><label>Store<input data-k="store" placeholder="e.g. Target"></label><label>Total<input type="number" step="0.01" data-k="total" placeholder="0.00"></label></div>
        <div class="rf-row2"><label>Whose budget (expense log)<select data-k="ledgerId">${ledgers.map((l) => `<option value="${esc(l.id)}">${esc(l.label)}</option>`).join('')}<option value="">Don’t add to an expense log</option></select></label>
          <label>Budget line item<input data-k="line" list="rf-lines" placeholder="e.g. Groceries"><small class="rf-cat muted"></small></label></div>
        <datalist id="rf-lines"></datalist>
        <div class="rf-dup hidden"></div>
        <div class="rf-ret"><label class="rf-inline">Return window <input type="number" min="0" step="1" data-k="returnDays"> days</label><span class="rf-by muted sm"></span></div>
        <div class="rf-items"></div>
        <label class="rf-notes">Notes<textarea data-k="notes" rows="2" placeholder="Order #, gift for…, warranty…"></textarea></label>
        ${isNew ? '' : `<p class="muted sm">Added by ${esc(cur.createdBy || '—')}${cur.by && cur.by !== cur.createdBy ? ` · last edited by ${esc(cur.by)}` : ''} · kept until ${R.niceDate(R.keptUntil(cur), { month: 'short', day: 'numeric', year: 'numeric' })}</p>`}
      </div></div>`);
    const $ = (s) => body.querySelector(s); const field = (k) => body.querySelector(`[data-k="${k}"]`);
    if (!ledgers.length) field('ledgerId').closest('label').insertAdjacentHTML('beforeend', '<small class="muted">No Expense Log nodes yet — add one in the graph to send receipts to a budget.</small>');

    // --- fill + sync fields
    const setVals = () => { for (const k of ['date', 'store', 'total', 'ledgerId', 'line', 'returnDays', 'notes']) { const el = field(k); if (el && document.activeElement !== el) el.value = f[k] ?? ''; } derived(); };
    const derived = () => {
      $('#rf-lines').innerHTML = this.linesFor(f.ledgerId).map((l) => `<option value="${esc(l)}">`).join('');
      const cat = this.categoryFor(f.ledgerId, f.line); $('.rf-cat').textContent = f.ledgerId && f.line ? (cat ? `Category: ${cat}` : 'Not a budget line on this sheet yet') : '';
      field('line').disabled = !f.ledgerId;
      const by = R.returnBy({ ...f, date: f.date || today }); $('.rf-by').textContent = num(f.returnDays) > 0 && by ? `→ return by ${R.niceDate(by, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}` : 'No returns';
      // already in the log? (e.g. the same purchase came in through the Google Sheet feed)
      const dup = this.findDuplicate(f); const d = $('.rf-dup');
      d.classList.toggle('hidden', !dup); if (dup) d.innerHTML = `⚠ <b>${esc(dup.where)}</b> already has ${money2(dup.row.amount)} on ${R.niceDate(dup.row.date)}${dup.row.desc ? ` (${esc(dup.row.desc)})` : ''}. If that’s this purchase, choose “Don’t add to an expense log” so it isn’t counted twice.`;
    };
    body.addEventListener('input', (e) => {
      const k = e.target.dataset.k; if (!k) return; touched.add(k);
      f[k] = e.target.type === 'number' ? (e.target.value === '' ? '' : num(e.target.value)) : e.target.value;
      if (k === 'store' && !touched.has('returnDays') && isNew) { f.returnDays = R.returnDaysFor(this.all(), f.store); field('returnDays').value = f.returnDays; }
      derived();
    });
    body.addEventListener('change', (e) => { if (e.target.dataset.k === 'ledgerId') { f.ledgerId = e.target.value; derived(); } });

    // --- items table
    const drawItems = () => {
      const box = $('.rf-items'); const sum = f.items.reduce((s, i) => s + num(i.price), 0);
      box.innerHTML = `<div class="rf-ih"><b>Items</b><small class="muted">${f.items.length ? `${f.items.length} · ${money2(sum)}${num(f.total) && Math.abs(sum - num(f.total)) > 0.01 ? ` (total ${money2(f.total)} incl. tax etc.)` : ''}` : 'Optional — makes the receipt searchable by item'}</small></div>
        ${f.items.length ? `<div class="rf-it rf-ith"><span>Item</span><span>Price</span><span title="Flag it and you'll get a reminder ${R.RETURN_WARN_DAYS} days before the return window closes">Might return</span>${isNew ? '' : '<span>Returned</span>'}<span></span></div>` : ''}
        ${f.items.map((i, n) => `<div class="rf-it${i.returned ? ' gone' : ''}" data-n="${n}"><input data-ik="name" value="${esc(i.name || '')}" placeholder="Item"><input type="number" step="0.01" data-ik="price" value="${i.price ?? ''}" placeholder="0.00">
          <label class="ck"><input type="checkbox" data-ik="ret" ${i.ret ? 'checked' : ''}><span>↩</span></label>${isNew ? '' : `<label class="ck"><input type="checkbox" data-ik="returned" ${i.returned ? 'checked' : ''}><span>✓</span></label>`}<button class="rdel" data-idel="${n}" title="Remove item">×</button></div>`).join('')}
        <button class="btn sm ghost" data-iadd>＋ Add item</button>`;
    };
    $('.rf-items').addEventListener('input', (e) => {
      const row = e.target.closest('[data-n]'); const k = e.target.dataset.ik; if (!row || !k) return; touched.add('items');
      const it = f.items[+row.dataset.n]; it[k] = e.target.type === 'checkbox' ? e.target.checked : e.target.type === 'number' ? (e.target.value === '' ? '' : num(e.target.value)) : e.target.value;
      if (k === 'returned') { it.returnedAt = it.returned ? Date.now() : null; row.classList.toggle('gone', it.returned); }
      if (k === 'price') { const s = $('.rf-ih small'); const sum = f.items.reduce((a, x) => a + num(x.price), 0); s.textContent = `${f.items.length} · ${money2(sum)}`; }
    });
    $('.rf-items').addEventListener('click', (e) => {
      if (e.target.dataset.iadd !== undefined) { touched.add('items'); f.items.push({ id: uid(6), name: '', price: '', ret: false }); drawItems(); body.querySelector(`[data-n="${f.items.length - 1}"] input`)?.focus(); }
      if (e.target.dataset.idel !== undefined) { touched.add('items'); f.items.splice(+e.target.dataset.idel, 1); drawItems(); }
    });

    // --- photos + OCR (new receipts)
    const drawPages = () => {
      const box = $('.rf-pages'); if (!box) return;
      box.innerHTML = pages.map((p, i) => `<div class="rf-page"><img src="${p.thumb}" alt="Page ${i + 1}"><button class="rdel" data-pdel="${i}" title="Remove photo">×</button></div>`).join('') || '<div class="rf-ph">🧾<small>No photo yet</small></div>';
    };
    const ocrBox = $('.rf-ocr');
    const runOCR = async () => {
      if (!pages.length || busy) return; busy = true; ocrBox.classList.remove('hidden');
      const bar = ocrBox.querySelector('i'), lab = ocrBox.querySelector('span');
      try {
        const text = await R.readReceipt(pages.map((p) => p.img), (p, l) => { bar.style.width = `${Math.round(p * 100)}%`; lab.textContent = l; });
        f.ocr = text; const p = R.parseReceiptText(text, { today });
        if (!touched.has('date') && p.date) f.date = p.date;
        if (!touched.has('store') && p.store) { f.store = p.store; if (!touched.has('returnDays')) f.returnDays = R.returnDaysFor(this.all(), p.store); }
        if (!touched.has('total') && p.total != null) f.total = p.total;
        if (!touched.has('items') && p.items.length) f.items = p.items.map((i) => ({ id: uid(6), name: i.name, price: i.price, ret: false }));
        setVals(); drawItems();
        lab.textContent = p.items.length || p.total != null ? `Read ${p.items.length} item${p.items.length === 1 ? '' : 's'}${p.total != null ? ` and a ${money2(p.total)} total` : ''} — check them below` : 'Couldn’t make out much — fill in the details below (a flatter, brighter photo helps)';
      } catch (err) { console.error(err); lab.textContent = `Couldn’t read the receipt: ${err.message}. You can still type the details.`; }
      finally { busy = false; }
    };
    body.addEventListener('change', async (e) => {
      if (e.target.dataset.file === undefined) return;
      for (const file of [...e.target.files]) { try { const img = await R.loadImage(file); pages.push({ img, thumb: R.thumbOf(img) }); } catch (err) { toast(err.message, 'err'); } }
      e.target.value = ''; drawPages(); runOCR();
    });
    body.addEventListener('click', (e) => { if (e.target.dataset.pdel !== undefined) { pages.splice(+e.target.dataset.pdel, 1); drawPages(); } });

    // --- existing scans
    if (!isNew && cur.pages) this.loadScans(cur, $('.rf-scans'));

    setVals(); drawItems(); drawPages();

    const actions = [];
    if (!isNew) actions.push({ label: 'Delete', danger: true, action: () => { this.confirmDelete(cur); } });
    actions.push({ label: 'Cancel' }, { label: isNew ? 'Save receipt' : 'Save', primary: true, action: (close) => { if (busy) { toast('Still reading the receipt — one moment'); return false; } this.save(cur, f, pages, isNew).then((ok) => ok && close()); return false; } });
    const m = modal(isNew ? 'Add receipt' : (cur.store || 'Receipt'), body, { wide: true, actions });
    m.el.querySelector('.modal').classList.add('rf-modal');
  }
  findDuplicate(f) {
    const amt = num(f.total); if (!amt || !f.date) return null;
    const same = (row) => row && row.receipt !== f.id && row.date === f.date && Math.abs(num(row.amount) - amt) < 0.01;
    const L = f.ledgerId && this.store.node(f.ledgerId);
    if (L) { const row = Object.values(L.data?.rows || {}).find(same); if (row) return { row, where: L.title }; }
    for (const n of this.store.nodes.values()) if (n.type === 'sheetfeed') { const row = (n.data?.cache?.rows || []).find(same); if (row) return { row, where: n.title }; }
    return null;
  }
  async loadScans(r, box) {
    try {
      const docs = await Promise.all(Array.from({ length: r.pages }, (_, i) => this.store.getScan(`${r.id}_${i}`)));
      box.innerHTML = docs.map((d, i) => (d?.data ? `<img class="rf-scan" src="${esc(d.data)}" alt="Receipt page ${i + 1}" title="Click to zoom">` : `<p class="muted sm">Page ${i + 1} isn’t available${navigator.onLine ? '' : ' offline'}.</p>`)).join('')
        + (docs.some((d) => d?.data) ? '<p class="muted sm">Click the scan to zoom.</p>' : '');
      box.onclick = (e) => { const img = e.target.closest('.rf-scan'); if (img) img.classList.toggle('zoom'); };
    } catch (e) { box.innerHTML = `<p class="muted sm">Couldn’t load the scan: ${esc(e.message)}</p>`; }
  }
  async save(cur, f, pages, isNew) {
    const total = f.total === '' ? f.items.reduce((s, i) => s + num(i.price), 0) : num(f.total);
    if (!f.date) { toast('Add the receipt date', 'err'); return false; }
    if (!total && !pages.length && isNew) { toast('Add a photo or a total', 'err'); return false; }
    const L = f.ledgerId && this.store.node(f.ledgerId);
    const items = {}; f.items.filter((i) => i.name || i.price).forEach((i, n) => { const { id, ...rest } = i; items[id || uid(6)] = { ...rest, name: String(rest.name || '').trim(), price: rest.price === '' ? '' : num(rest.price), ret: !!rest.ret, returned: !!rest.returned, o: n + 1 }; });
    const now = Date.now(), me = this.app.user.name;
    const next = { ...(cur || {}), id: f.id, date: f.date, store: String(f.store || '').trim(), total, ledgerId: L ? L.id : '', owner: L ? (L.data?.owner || L.title) : '', line: L ? String(f.line || '').trim() : '', returnDays: num(f.returnDays), items, notes: f.notes || '', ocr: f.ocr || cur?.ocr || '', by: me, at: now };
    if (isNew) {
      Object.assign(next, { createdBy: me, createdAt: now, pages: pages.length, thumb: pages[0]?.thumb || '' });
      try {
        // compress and store each page (Firestore docs max out at 1 MiB, so pages are separate docs)
        for (let i = 0; i < pages.length; i++) { const c = R.compressPage(pages[i].img); await this.store.putScan(`${next.id}_${i}`, { receiptId: next.id, page: i, data: c.data, w: c.w, h: c.h }); }
      } catch (e) { toast(`Couldn’t save the scan: ${e.message}`, 'err'); return false; }
    }
    const ops = [{ t: 'set', col: 'receipts', id: next.id, doc: next }, ...this.ledgerOps(cur, next)];
    this.store.batch(ops, `${isNew ? 'added' : 'edited'} receipt ${next.store || ''} ${money2(total)}${L ? ` → ${L.title}` : ''}`.replace(/\s+/g, ' '), L ? L.id : null, { undoable: false });
    if (L) try { localStorage.setItem(LAST_LEDGER, L.id); } catch { }
    toast(isNew ? `Saved${L ? ` — ${money2(R.expenseAmount(next))} added to ${L.title}` : ''}` : 'Receipt updated', 'ok');
    return true;
  }
  confirmDelete(r) {
    const L = r.ledgerId && this.store.node(r.ledgerId); const row = L?.data?.rows?.[r.rowId];
    const body = h(`<div><p>Delete the <b>${esc(r.store || 'receipt')}</b> receipt from ${R.niceDate(r.date)} and its scan?</p>${row ? `<label class="chk"><input type="checkbox" checked> Also remove its ${money2(row.amount)} expense from ${esc(L.title)}</label>` : ''}</div>`);
    modal('Delete receipt', body, { actions: [{ label: 'Cancel' }, { label: 'Delete', danger: true, primary: true, action: () => {
      const ops = [{ t: 'del', col: 'receipts', id: r.id }];
      if (row && body.querySelector('input')?.checked) ops.push({ t: 'patch', col: 'nodes', id: L.id, fields: { [`data.rows.${r.rowId}`]: DEL } });
      this.store.batch(ops, `deleted receipt ${r.store || ''} ${money2(r.total)}`.replace(/\s+/g, ' '), L ? L.id : null, { undoable: false });
      this.store.delScans(Array.from({ length: r.pages || 0 }, (_, i) => `${r.id}_${i}`)).catch(() => { });
      document.querySelectorAll('.rf-modal').forEach((x) => x.closest('.modal-bg')?.remove());
      toast('Receipt deleted');
    } }] });
  }
}
