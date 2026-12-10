// Local ownership slider: a pill in Mission Control's top bar (after the budget meters) that sets how much the
// local models own reasoning, investigation and context-gathering (0 = local is a verbatim messenger for the cloud
// consoles, 9 = full local, cloud never asked). Saved per person on the gateway (/api/ownership).
const DEFAULT_LEVEL = 5;
const FALLBACK_LEVELS = [
  { level: 0, name: 'FULL CLOUD / MESSENGER', note: 'Local model only relays messages between cloud consoles verbatim; zero local analysis.' },
  { level: 1, name: 'MESSENGER PLUS', note: 'Cloud does all reasoning; local model relays verbatim and only handles trivial checks.' },
  { level: 2, name: 'CLOUD-LED', note: 'Cloud consoles lead reasoning, research and coding; local handles routing and file fetches.' },
  { level: 3, name: 'CLOUD-FIRST', note: 'Escalate quickly to cloud consoles; local handles quick lookups and short direct replies.' },
  { level: 4, name: 'CLOUD-LEANING', note: 'Prefer cloud for multi-step thinking and tricky work; local does basic triage and context.' },
  { level: 5, name: 'BALANCED', note: 'Local handles routine work and context; cloud handles deep reasoning, web, images and heavy code.' },
  { level: 6, name: 'LOCAL-LEANING', note: 'Local leads reasoning and investigation; call cloud for specialist tasks or when stuck.' },
  { level: 7, name: 'LOCAL-LED', note: 'Local solves most problems end to end; use cloud only for hard reasoning or cloud-only tools.' },
  { level: 8, name: 'MOSTLY LOCAL', note: 'Solve nearly everything locally; only call cloud when explicitly asked or strictly required.' },
  { level: 9, name: 'FULL LOCAL', note: 'Local models solve everything; cloud consoles are disabled and never contacted.' },
];

const CSS = `
.own{position:relative;display:inline-flex;align-items:center;flex-shrink:0;}
.own-pill{display:inline-flex;align-items:center;gap:5px;min-height:26px;padding:3px 8px;background:#0b0f17;border:1px solid #232c40;border-radius:6px;color:#c9d5ec;font:600 11px/1.2 system-ui,sans-serif;letter-spacing:.02em;cursor:pointer;white-space:nowrap;}
.own-pill:hover,.own-pill:focus-visible{border-color:#4b5f86;outline:none;}
.own-pill[aria-expanded="true"]{border-color:#6884b8;background:#121927;}
.own-dot{width:6px;height:6px;border-radius:50%;background:#5b8def;flex-shrink:0;}
.own-dot[data-zone="cloud"]{background:#d49b4b;}
.own-dot[data-zone="local"]{background:#45b87f;}
.own-k{color:#7f90b0;font-weight:700;}
.own-v{color:#e2eaf8;max-width:160px;overflow:hidden;text-overflow:ellipsis;}
.own-pop{position:absolute;top:calc(100% + 6px);left:0;z-index:45;width:min(300px,86vw);box-sizing:border-box;background:#0b0f17;border:1px solid #3a4660;border-radius:8px;padding:10px 12px;color:#c9d5ec;font:12px/1.45 system-ui,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.5);}
.own-pop[hidden]{display:none;}
.own-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;}
.own-title{font-weight:700;font-size:12px;color:#e6eefc;}
.own-badge{font:700 11px/1 monospace;color:#9eb6e6;background:#151e30;border:1px solid #2b3854;border-radius:4px;padding:2px 6px;}
.own-range{width:100%;height:28px;margin:2px 0 0;accent-color:#5b8def;cursor:pointer;}
.own-ticks{display:flex;justify-content:space-between;font:10px/1 monospace;color:#7f90b0;margin:0 2px 8px;user-select:none;}
.own-name{font-weight:700;font-size:13px;color:#f0f5ff;margin-bottom:3px;}
.own-note{margin:0 0 8px;color:#c2cfe8;font-size:12px;line-height:1.4;}
.own-ends{margin:0 0 8px;padding-top:6px;border-top:1px solid #1e273a;color:#8899b8;font-size:11px;line-height:1.35;}
.own-err{margin:0 0 8px;color:#e6a255;font-size:11px;}
.own-err[hidden]{display:none;}
.own-acts{display:flex;justify-content:flex-end;gap:8px;}
.own-btn{min-height:34px;padding:6px 13px;border-radius:6px;font:600 12px/1 system-ui,sans-serif;cursor:pointer;border:1px solid #2d3952;background:#141b2a;color:#c9d5ec;}
.own-btn:hover:not(:disabled){border-color:#4b5f86;background:#1a2336;}
.own-btn-save{background:#274c8e;border-color:#3d6bc0;color:#f4f8ff;}
.own-btn-save:hover:not(:disabled){background:#305cad;}
.own-btn:disabled{opacity:.45;cursor:not-allowed;}
@media (max-width:520px){
  .own-pill{min-height:30px;padding:4px 7px;font-size:10.5px;}
  .own-v{max-width:110px;}
  .own-btn{min-height:38px;padding:8px 14px;}
}`;

const state = { level: DEFAULT_LEVEL, levels: FALLBACK_LEVELS, reachable: false, loaded: false };
let aiRef = null;
let mounted = false;
let openWidget = null;

function addCss() {
  if (document.getElementById('own-slider-css')) return;
  const s = document.createElement('style');
  s.id = 'own-slider-css';
  s.textContent = CSS;
  document.head.appendChild(s);
}

const infoFor = (lvl) => state.levels[lvl] || FALLBACK_LEVELS[lvl] || FALLBACK_LEVELS[DEFAULT_LEVEL];
const zoneFor = (lvl) => (lvl >= 7 ? 'local' : lvl <= 2 ? 'cloud' : 'mid');

function notify(msg, kind) {
  const fn = typeof toast === 'function' ? toast : (typeof window !== 'undefined' && typeof window.toast === 'function' ? window.toast : null);
  if (fn) fn(msg, kind);
}

function clampPopover(pop) {
  pop.style.left = '0px';
  const r = pop.getBoundingClientRect();
  const pad = 8;
  let dx = 0;
  if (r.right > window.innerWidth - pad) dx = (window.innerWidth - pad) - r.right;
  if (r.left + dx < pad) dx = pad - r.left;
  if (dx) pop.style.left = `${Math.round(dx)}px`;
}

function closeOpen(restoreFocus = false) {
  if (!openWidget) return;
  const w = openWidget;
  openWidget = null;
  if (w.isConnected) {
    w._pop.hidden = true;
    w._pill.setAttribute('aria-expanded', 'false');
    if (restoreFocus) w._pill.focus();
  }
}

function paintWidget(w, syncDraft = false) {
  const cur = infoFor(state.level);
  w._dot.dataset.zone = zoneFor(state.level);
  w._val.textContent = `${state.level} · ${cur.name}`;
  w._pill.title = `Local ownership: ${state.level}/9 (${cur.name}) — click to change`;
  if (syncDraft || w._pop.hidden) {
    w._draft = state.level;
    w._range.value = String(state.level);
  }
  w._renderPop();
}

function paintAll(syncDraft = false) {
  for (const w of document.querySelectorAll('.own')) {
    if (w._renderPop) paintWidget(w, syncDraft);
  }
}

async function refresh() {
  if (typeof aiRef?.api !== 'function') {
    state.reachable = false;
    state.loaded = true;
    paintAll(false);
    return;
  }
  try {
    const res = await aiRef.api('/api/ownership');
    if (Array.isArray(res?.levels) && res.levels.length === 10) state.levels = res.levels;
    if (Number.isInteger(res?.level) && res.level >= 0 && res.level < 10) state.level = res.level;
    state.reachable = true;
    state.loaded = true;
    paintAll(false);
  } catch {
    state.reachable = false;
    state.loaded = true;
    paintAll(false);
  }
}

function createWidget() {
  const el = document.createElement('div');
  el.className = 'own';
  el.innerHTML = `
    <button type="button" class="own-pill" aria-haspopup="dialog" aria-expanded="false">
      <span class="own-dot" data-zone="mid"></span>
      <span class="own-k">OWN</span>
      <span class="own-v">5 · BALANCED</span>
    </button>
    <div class="own-pop" role="dialog" aria-label="Local ownership" hidden>
      <div class="own-head">
        <span class="own-title">Local ownership</span>
        <span class="own-badge">5/9</span>
      </div>
      <input type="range" class="own-range" min="0" max="9" step="1" value="5" aria-label="Local ownership level">
      <div class="own-ticks" aria-hidden="true"><span>0</span><span>1</span><span>2</span><span>3</span><span>4</span><span>5</span><span>6</span><span>7</span><span>8</span><span>9</span></div>
      <div class="own-name">BALANCED</div>
      <p class="own-note"></p>
      <p class="own-ends">9 = local models do everything, cloud never asked · 0 = local model only relays cloud messages</p>
      <p class="own-err" hidden></p>
      <div class="own-acts">
        <button type="button" class="own-btn own-btn-cancel">Cancel</button>
        <button type="button" class="own-btn own-btn-save">Save</button>
      </div>
    </div>
  `;

  const pill = el.querySelector('.own-pill');
  const dot = el.querySelector('.own-dot');
  const val = el.querySelector('.own-v');
  const pop = el.querySelector('.own-pop');
  const badge = el.querySelector('.own-badge');
  const range = el.querySelector('.own-range');
  const nameEl = el.querySelector('.own-name');
  const noteEl = el.querySelector('.own-note');
  const errEl = el.querySelector('.own-err');
  const cancelBtn = el.querySelector('.own-btn-cancel');
  const saveBtn = el.querySelector('.own-btn-save');

  el._pill = pill;
  el._dot = dot;
  el._val = val;
  el._pop = pop;
  el._range = range;
  el._draft = state.level;
  let saving = false;
  let saveErr = '';

  el._renderPop = () => {
    const info = infoFor(el._draft);
    badge.textContent = `${el._draft}/9`;
    nameEl.textContent = info.name;
    noteEl.textContent = info.note;
    if (!state.reachable && state.loaded) {
      errEl.textContent = saveErr || 'gateway unreachable';
      errEl.hidden = false;
      saveBtn.disabled = true;
    } else if (saveErr) {
      errEl.textContent = saveErr;
      errEl.hidden = false;
      saveBtn.disabled = saving;
    } else {
      errEl.hidden = true;
      saveBtn.disabled = saving;
    }
    saveBtn.textContent = saving ? 'Saving…' : 'Save';
  };

  pill.addEventListener('click', () => {
    if (openWidget === el) {
      closeOpen(false);
      return;
    }
    closeOpen(false);
    saveErr = '';
    el._draft = state.level;
    range.value = String(state.level);
    el._renderPop();
    pop.hidden = false;
    pill.setAttribute('aria-expanded', 'true');
    openWidget = el;
    clampPopover(pop);
    range.focus();
    if (!state.reachable) refresh();
  });

  range.addEventListener('input', () => {
    el._draft = Math.max(0, Math.min(9, Number(range.value) || 0));
    el._renderPop();
  });

  cancelBtn.addEventListener('click', () => closeOpen(true));

  saveBtn.addEventListener('click', async () => {
    if (saving || !state.reachable || typeof aiRef?.api !== 'function') return;
    saving = true;
    saveErr = '';
    el._renderPop();
    try {
      const res = await aiRef.api('/api/ownership', { method: 'POST', body: { level: el._draft } });
      if (Array.isArray(res?.levels) && res.levels.length === 10) state.levels = res.levels;
      state.level = Number.isInteger(res?.level) ? res.level : el._draft;
      state.reachable = true;
      paintAll(true);
      closeOpen(true);
      notify(`Local ownership: ${state.level}/9 · ${infoFor(state.level).name}`, 'ok');
    } catch (e) {
      state.reachable = false;
      saveErr = e?.message || 'gateway unreachable';
      notify(saveErr, 'err');
      el._renderPop();
    } finally {
      saving = false;
      el._renderPop();
    }
  });

  paintWidget(el, true);
  return el;
}

export function mountOwnershipSlider(ai) {
  aiRef = ai;
  addCss();
  const ensure = () => {
    if (openWidget && !openWidget.isConnected) openWidget = null;
    for (const hud of document.querySelectorAll('.mc-hud')) {
      const um = hud.querySelector('.um');
      const existing = hud.querySelector('.own');
      if (existing) {
        if (um && um.nextElementSibling !== existing) um.after(existing);
        continue;
      }
      const w = createWidget();
      const anchor = um || hud.querySelector('.mc-vram');
      if (anchor) anchor.after(w);
      else hud.prepend(w);
    }
  };
  if (!mounted) {
    mounted = true;
    let queued = false;
    new MutationObserver(() => {
      if (!queued) {
        queued = true;
        requestAnimationFrame(() => { queued = false; ensure(); });
      }
    }).observe(document.body, { childList: true, subtree: true });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && openWidget) {
        e.preventDefault();
        closeOpen(true);
      }
    });
    document.addEventListener('pointerdown', (e) => {
      if (openWidget && !openWidget.contains(e.target)) closeOpen(false);
    });
    window.addEventListener('resize', () => {
      if (openWidget && openWidget.isConnected) clampPopover(openWidget._pop);
    });
    setInterval(() => { if (!document.hidden) refresh(); }, 10000);
  }
  ensure();
  refresh();
}