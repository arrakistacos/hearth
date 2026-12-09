// Full screen for the AI tab, and keeping its composer above a phone's on-screen keyboard.
// Full screen is a class on <body> that hides Hearth's own bars and lets the AI tab fill the viewport. Where the
// browser has the Fullscreen API it is also used (on the whole document, so dialogs, menus and toasts, which are
// added to <body>, still show). Where it doesn't (iPhone Safari) or refuses, the class alone does the job.

const ICON = { // pixel corners, pointing out (enter) or in (exit)
  enter: 'M1 1h5v2H3v3H1zM10 1h5v5h-2V3h-3zM1 10h2v3h3v2H1zM13 10h2v5h-5v-2h3z',
  exit: 'M4 1h2v5H1V4h3zM10 1h2v3h3v2h-5zM1 10h5v5H4v-3H1zM10 10h5v2h-3v3h-2z',
};
let on = false, native = false;

export const fullscreenOn = () => on;
export function paintFullscreenButton(b = document.querySelector('.ai-fsbtn')) {
  if (!b) return;
  const label = on ? 'Exit full screen' : 'Full screen';
  b.setAttribute('aria-label', label); b.setAttribute('aria-pressed', String(on)); b.title = on ? `${label} (Esc)` : label;
  b.innerHTML = `<svg viewBox="0 0 16 16" shape-rendering="crispEdges" aria-hidden="true"><path fill="currentColor" d="${on ? ICON.exit : ICON.enter}"/></svg>`;
}
function set(v) {
  on = v; document.body.classList.toggle('ai-fs', v); paintFullscreenButton();
}
const current = () => document.fullscreenElement || document.webkitFullscreenElement || null;

export async function enterFullscreen() {
  if (on) return;
  set(true); native = false;
  const el = document.documentElement;
  const request = el.requestFullscreen || el.webkitRequestFullscreen;
  if (!request) return;
  try {
    await request.call(el, { navigationUI: 'hide' });
    native = true;
    if (!on) exitNative(); // left again while the browser was still switching
  } catch { /* refused: the page-level full screen stays */ }
}
function exitNative() {
  native = false;
  if (!current()) return;
  try { (document.exitFullscreen || document.webkitExitFullscreen).call(document)?.catch?.(() => {}); } catch { /* already out */ }
}
export function exitFullscreen() {
  if (!on) return;
  set(false);
  if (native) exitNative();
}
export const toggleFullscreen = () => (on ? exitFullscreen() : enterFullscreen());

// the browser left full screen on its own (Esc, back gesture)
for (const type of ['fullscreenchange', 'webkitfullscreenchange']) {
  document.addEventListener(type, () => { if (native && !current()) { native = false; set(false); } });
}
// Esc without the Fullscreen API. Anything open on top (a dialog, a menu, the conversation popup) takes Esc first.
window.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !on || native) return;
  if (document.querySelector('.modal-bg, .menu, .pop, .mc-talk:not(.hidden)')) return;
  exitFullscreen();
}, true);

// ------------------------------------------------------------ the on-screen keyboard
// While someone types in the AI tab and the keyboard takes a good part of the screen, the app is sized to what is
// still visible and <body> gets .ai-kb, which folds away the room and roster so the messages and composer fit.
// (iPhones don't shrink the page for the keyboard, so 100dvh alone leaves the composer behind it.)
const vv = window.visualViewport;
if (vv) {
  const tallest = new Map(); // by width: the visible height with no keyboard
  const fit = () => {
    const app = document.getElementById('app');
    if (vv.scale > 1.01) return; // pinch-zoomed: heights say nothing about a keyboard
    const w = Math.round(vv.width);
    tallest.set(w, Math.max(tallest.get(w) || 0, vv.height, window.innerHeight));
    const typing = !!document.activeElement?.matches?.('.ai textarea, .ai input:not([type=checkbox]):not([type=range])');
    const keyboard = typing && tallest.get(w) - vv.height > 150;
    document.body.classList.toggle('ai-kb', keyboard);
    if (app) app.style.height = keyboard ? `${Math.round(vv.height)}px` : '';
    if (keyboard) window.scrollTo(0, 0);
  };
  vv.addEventListener('resize', fit);
  document.addEventListener('focusin', () => setTimeout(fit, 50));
  document.addEventListener('focusout', () => setTimeout(fit, 50));
  fit();
}
