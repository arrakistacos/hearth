// Conversations between agents, shown as "subchats" of the chat they happened in.
// Nothing is stored separately: each reply in a chat already carries the turns it saw (message.dialogues, one
// entry per turn), so they are saved, shared and deleted with their parent chat. This file groups those turns
// by conversation and draws them, for Mission Control's live popup and the Chat tab's read-only transcript.
import { esc } from './util.js';

const short = (id) => String(id || 'agent').replace(/^(claude|gemini):/, '').toUpperCase();
export const talkTime = (t) => (t ? new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '');
export const talkDate = (t) => (t ? new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '');

// every agent conversation in a chat, oldest first:
// { id, parentChatId, from, to, fromName, toName, title, created, updated, messages: [{ who, name, text, at, error }] }
export function subchats(chat) {
  const found = new Map();
  for (const m of chat?.messages || []) {
    for (const d of m.dialogues || []) {
      const id = d.conversation; if (!id) continue;
      let s = found.get(id);
      if (!s) { s = { id, parentChatId: chat.id, from: d.from, to: d.to, fromName: '', toName: '', created: d.at || m.at, updated: 0, messages: [] }; found.set(id, s); }
      if (d.who === s.from) s.fromName ||= d.title; else if (d.who === s.to) s.toName ||= d.title;
      s.updated = Math.max(s.updated, d.at || m.at || 0);
      s.messages.push({ who: d.who, name: d.title || short(d.who), text: d.text || '', at: d.at || m.at, error: !!d.error });
    }
    // before the first answer, the hand-off step is what knows the other console's name
    for (const p of m.parts || []) { const s = p.conversation && found.get(p.conversation); if (s && p.target) s.toName ||= p.target; }
  }
  return [...found.values()].map((s) => {
    s.fromName ||= short(s.from); s.toName ||= short(s.to);
    s.title = `${s.fromName} ↔ ${s.toName}`;
    return s;
  });
}

// one turn; `from` is the agent that started the conversation (its turns sit on the left)
export function turnHTML(x, from, format) {
  return `<div class="talk-msg${x.who === from ? '' : ' reply'}${x.error ? ' error' : ''}${x.live ? ' live' : ''}">
    <div class="talk-who"><b>${esc(x.name)}</b><time>${x.live ? 'typing…' : esc(talkTime(x.at))}</time></div>
    <div class="talk-text${format ? ' ai-md' : ''}">${format ? format(x.text) : esc(x.text)}</div></div>`;
}

// A scrolling transcript that follows new text only while its reader is at the bottom.
// onPin(pinned, fresh) lets the owner show a "Jump to latest" button.
export function followScroll(box, onPin = () => {}) {
  box._pinned = true;
  const set = (on) => { box._pinned = on; if (on) box._fresh = false; onPin(on, !!box._fresh); };
  box.addEventListener('scroll', () => set(box.scrollHeight - box.scrollTop - box.clientHeight < 50), { passive: true });
  box.addEventListener('wheel', (e) => { if (e.deltaY < 0 && box.scrollHeight > box.clientHeight) set(false); }, { passive: true });
  box.addEventListener('touchstart', () => { box._touch = true; }, { passive: true });
  const lift = () => { box._touch = false; };
  box.addEventListener('touchend', lift, { passive: true }); box.addEventListener('touchcancel', lift, { passive: true });
  box._toBottom = () => { box.scrollTop = box.scrollHeight; set(true); };
  box._onNew = () => { if (!box._pinned) { box._fresh = true; onPin(false, true); } else if (!box._touch) box.scrollTop = box.scrollHeight; };
}

// redraw only the turns that changed, so the text being read stays put
export function paintTurns(box, htmls) {
  let changed = false;
  htmls.forEach((html, i) => {
    let el = box.children[i];
    if (el?._html === html) return;
    const t = document.createElement('template'); t.innerHTML = html.trim();
    const next = t.content.firstElementChild; next._html = html;
    if (el) el.replaceWith(next); else box.append(next);
    changed = true;
  });
  while (box.children.length > htmls.length) { box.lastElementChild.remove(); changed = true; }
  if (changed) box._onNew?.();
}
