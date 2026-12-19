// Tiny UI kit: context menus, popovers, modals, toasts.
import { esc } from './util.js';

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export function h(html) { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; }

let menuEl = null;
export function closeMenu() { menuEl?.remove(); menuEl = null; document.removeEventListener('pointerdown', outside, true); }
function outside(e) { if (menuEl && !menuEl.contains(e.target)) closeMenu(); }
// items: [{label, hint, action, danger, disabled}] | {sep:true} | {header} | {el} (any element, e.g. a live panel)
export function showMenu(x, y, items) {
  closeMenu();
  menuEl = h('<div class="menu"></div>');
  for (const it of items) {
    if (!it) continue;
    if (it.sep) { menuEl.append(h('<div class="menu-sep"></div>')); continue; }
    if (it.header) { menuEl.append(h(`<div class="menu-h">${esc(it.header)}</div>`)); continue; }
    if (it.el) { menuEl.append(it.el); continue; }
    const b = h(`<button class="menu-i${it.danger ? ' danger' : ''}" ${it.disabled ? 'disabled' : ''}><span>${esc(it.label)}</span>${it.hint ? `<kbd>${esc(it.hint)}</kbd>` : ''}</button>`);
    b.onclick = () => { closeMenu(); it.action?.(); };
    menuEl.append(b);
  }
  document.body.append(menuEl);
  const r = menuEl.getBoundingClientRect();
  menuEl.style.left = `${Math.max(6, Math.min(x, innerWidth - r.width - 6))}px`; menuEl.style.top = `${Math.max(6, Math.min(y, innerHeight - r.height - 6))}px`;
  setTimeout(() => document.addEventListener('pointerdown', outside, true));
  return menuEl;
}

let popEl = null;
export function closePop() { popEl?.remove(); popEl = null; document.removeEventListener('pointerdown', popOutside, true); }
function popOutside(e) { if (popEl && !popEl.contains(e.target)) closePop(); }
export function showPop(x, y, el, { onClose } = {}) {
  closePop(); popEl = h('<div class="pop"></div>'); popEl.append(el); document.body.append(popEl);
  const r = popEl.getBoundingClientRect();
  popEl.style.left = `${Math.max(6, Math.min(x, innerWidth - r.width - 6))}px`; popEl.style.top = `${Math.max(6, Math.min(y, innerHeight - r.height - 6))}px`;
  setTimeout(() => document.addEventListener('pointerdown', popOutside, true));
  popEl._onClose = onClose; return popEl;
}

export function modal(title, body, { wide = false, actions = [], onClose = null } = {}) {
  const m = h(`<div class="modal-bg"><div class="modal${wide ? ' wide' : ''}"><div class="modal-h"><b>${esc(title)}</b><button class="icon-btn x" title="Close">✕</button></div><div class="modal-b"></div><div class="modal-f"></div></div></div>`);
  const b = m.querySelector('.modal-b'); typeof body === 'string' ? (b.innerHTML = body) : b.append(body);
  let closed = false;
  const close = () => { if (closed) return; closed = true; m.remove(); document.removeEventListener('keydown', onKey); try { onClose?.(); } catch { /* ignore */ } };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  m.querySelector('.x').onclick = close;
  m.addEventListener('pointerdown', (e) => { if (e.target === m) close(); });
  const f = m.querySelector('.modal-f');
  for (const a of actions) { const btn = h(`<button class="btn ${a.primary ? 'primary' : ''} ${a.danger ? 'danger' : ''}">${esc(a.label)}</button>`); btn.onclick = () => { if (a.action?.(close) !== false) close(); }; f.append(btn); }
  if (!actions.length) f.remove();
  document.body.append(m); return { el: m, body: b, close };
}

export function toast(msg, kind = '') {
  let wrap = $('.toasts'); if (!wrap) { wrap = h('<div class="toasts"></div>'); document.body.append(wrap); }
  const t = h(`<div class="toast ${kind}">${esc(msg)}</div>`); wrap.append(t);
  setTimeout(() => t.classList.add('out'), 3200); setTimeout(() => t.remove(), 3700);
}

export function confirmBox(msg, label = 'OK', danger = false) {
  return new Promise((res) => { modal('Please confirm', `<p>${esc(msg)}</p>`, { actions: [{ label: 'Cancel', action: () => res(false) }, { label, primary: !danger, danger, action: () => res(true) }] }); });
}
