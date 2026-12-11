// Mission Control: the AI system drawn as a top-down pixel-art control room.
// Local models sit at consoles in "Caladan" (the home PC) and its media wing; Claude and Gemini each
// have one director desk, with a status light under it for every specialist they offer. Live state comes from the gateway's /api/telemetry plus the chat this page
// is streaming. Custom rooms, consoles and routing rules are shared by the household (kept on the home PC,
// with a copy on each device); panel layout and the selected agent are this device's own;
// scheduled tasks live on the home PC so they run with every browser closed.
import { esc, uid } from './util.js';
import { modal, h, toast, confirmBox } from './ui.js';
import { ATLAS, ART_VERSION } from './mission-art.js';
import { subchats, turnHTML, followScroll, paintTurns, talkDate } from './dialogues.js';
// Business pipeline revamp Phase 6: remove createRegistry (old Think Farm modal), add mountBusiness (new Business Building UI).
// The old Think Farm idea registry is gone; the new pipeline API (Phase 5) is wired into gateway.mjs.
import { bizBounds, bizHit, bizObstacles, bizRoom, drawBusiness, drawWalkway, mountBusiness, showStation } from './mission-business.js';

const KEY = 'hearth:mission';
const SHARED = ['rooms', 'consoles', 'assign', 'escalate', 'claudeDefault', 'profiles']; // the household's; the rest of the state is this device's
const get = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const put = (k, v) => { try { localStorage.setItem(k, v); return true; } catch { return false; } };
const GB = (mb) => (mb / 1000).toFixed(mb >= 10000 ? 0 : 1);
const ago = (t) => { const s = Math.round((Date.now() - t) / 1000); return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`; };
const until = (t) => { const s = Math.round((t - Date.now()) / 1000); if (s <= 0) return 'now'; return s < 60 ? `in ${s}s` : s < 3600 ? `in ${Math.round(s / 60)} min` : s < 86400 ? `in ${(s / 3600).toFixed(1)} h` : `in ${Math.round(s / 86400)} d`; };
const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.max(0, s) % 60).padStart(2, '0')}`;

// ------------------------------------------------------------------ the built-in crew
// alias: which llama-swap model(s) back the console (matched by alias, so file names can change)
// Caladan holds five desks (FLIGHT, SYSOPS, BLACKOPS and the two cloud directors); the media wing holds three.
// director: the partner whose specialists show as pips under that desk
// biz: a desk in the Business Building (a chat console on the lead local model); reports: the console it answers to
const CREW = [
  { id: 'flight', title: 'FLIGHT', name: 'Flight Director', role: 'Lead director: chat, vision, plans and hand-offs', alias: ['local-best'], chat: true, speed: '~40 tok/s', color: '#f2c14e', hair: '#3b2a1a', room: 'caladan', x: 208, y: 262, elevated: true },
  { id: 'cloud-flight', title: 'CLAUDE FLIGHT', name: 'Claude Director', role: 'Leads the Claude specialists (the lights under this desk).', director: 'claude', color: '#e8edf2', hair: '#222', room: 'caladan', x: 332, y: 178 },
  { id: 'gemini-flight', title: 'GEMINI FLIGHT', name: 'Gemini Director', role: 'Leads the Gemini specialists (the lights under this desk).', director: 'gemini', color: '#4da3ff', hair: '#0b2a4a', room: 'caladan', x: 332, y: 376 },
  { id: 'sysops', title: 'SYSOPS', name: 'Systems Ops', role: 'Terminal and files in the workspace (used by FLIGHT and BLACKOPS)', terminal: true, color: '#43d17a', hair: '#1a1a1a', room: 'caladan', x: 94, y: 178 },
  { id: 'blackops', title: 'BLACKOPS', name: 'Blackops', role: 'Uncensored chat (Qwen3.8 27B abliterated)', alias: ['local-uncensored'], chat: true, speed: '~12 tok/s', color: '#ff6b6b', hair: '#d8d8d8', room: 'caladan', x: 94, y: 376 },
  { id: 'imaging', title: 'IMAGING', name: 'Imaging', role: 'Pictures: Qwen-Image (best, edits) and Z-Image Turbo (fast)', alias: ['local-image', 'local-image-fast'], tab: 'image', speed: '~4 min best · ~1 min fast', color: '#b98cff', hair: '#6b3b1f', room: 'media', x: 498, y: 108 },
  { id: 'video', title: 'VIDEO', name: 'Motion', role: 'Video with sound: LTX-2.5', alias: ['local-video'], tab: 'video', speed: '2 s clip: ~2 min · HD ~3 min', color: '#ff9f43', hair: '#c9a26b', room: 'media', x: 498, y: 232 },
  { id: 'comms', title: 'COMMS', name: 'Comms', role: 'Speech: Chatterbox (23 languages) and Qwen3-TTS (voice cloning). No speech-to-text model is installed yet.', alias: ['local-tts', 'local-tts-clone'], tab: 'speech', speed: 'not timed yet', color: '#4fc3f7', hair: '#2a1a10', room: 'media', x: 498, y: 356 },
  { id: 'biz-manager', title: 'BIZ MANAGER', name: 'Business Manager', role: 'Coordinates the business and its departments; reports to FLIGHT.', biz: true, reports: 'flight', alias: ['local-best'], chat: true, color: '#c9a24a', hair: '#2a1a10', op: 6, room: 'business', x: 768, y: 108 },
  { id: 'biz-research', title: 'BIZ RESEARCH', name: 'Think Farm Research', role: 'Money-making business ideas from proven models.', biz: true, reports: 'biz-manager', alias: ['local-best'], chat: true, color: '#b98cff', hair: '#6b3b1f', op: 3, room: 'business', x: 696, y: 212 },
  { id: 'biz-finance', title: 'BIZ FINANCE', name: 'Business Finance', role: 'Business models, funding and unit economics.', biz: true, reports: 'biz-manager', alias: ['local-best'], chat: true, color: '#43d17a', hair: '#1a1a1a', op: 2, room: 'business', x: 840, y: 212 },
  { id: 'biz-logistics', title: 'BIZ LOGISTICS', name: 'Business Logistics', role: 'Wholesale, resale and sourcing.', biz: true, reports: 'biz-manager', alias: ['local-best'], chat: true, color: '#ff9f43', hair: '#c9a26b', op: 4, room: 'business', x: 696, y: 316 },
  { id: 'biz-ops', title: 'BIZ OPS', name: 'Business Operations', role: 'Execution, scheduling and running the pipelines.', biz: true, reports: 'biz-manager', alias: ['local-best'], chat: true, color: '#4fc3f7', hair: '#222', op: 5, room: 'business', x: 840, y: 316 },
];
// The cloud specialists: one console per Claude/Gemini station the gateway reports (its tasks, plus every
// MCP server, plugin and skill it finds), so a newly added connector shows up as a new light under its director.
const PARTNER = {
  claude: { pre: 'cx', label: 'Claude', color: '#e8edf2', alt: '#f0a868', hair: '#222', op: 6 },
  gemini: { pre: 'gm', label: 'Gemini', color: '#4da3ff', alt: '#7ad7c8', hair: '#0b2a4a', op: 7 },
};
// the specialists shown before the first telemetry arrives
const BASE_STATIONS = {
  claude: [['coding', 'CODING', 'Coding'], ['research', 'RESEARCH', 'Deep research'], ['prototype', 'PROTOTYPE', 'Prototyping'], ['oneshot', 'ONE-SHOT', 'Complex one-shot']],
  gemini: [['research', 'RESEARCH', 'Research'], ['images', 'IMAGES', 'Images'], ['neon', 'NEON', 'Coding']],
};
// Who each console is: how it behaves, what it is good at, and its main job. The person can edit these per
// console ("Edit profile" in its inspector); they are added to the system prompt when Mission Control briefs it.
const DEFAULT_PROFILES = {
  flight: { personality: 'Direct, calm, decisive lead. Plans, delegates and verifies; never guesses.', skills: 'Planning and coordination\nDelegating to the cloud consoles\nTerminal operations on the home PC\nVisual QA (can see pictures)', assignment: 'Flight Director: run Mission Control, coordinate the crew, deploy and verify.' },
  'cloud-flight': { personality: 'Thorough, careful senior engineer. Reasons things through and says when unsure.', skills: 'Coding and code review\nHard reasoning and analysis\nDeep web research', assignment: 'Claude Director: lead the Claude specialists on coding, research and the hardest problems.' },
  'gemini-flight': { personality: 'Quick, curious and well-sourced. Checks current facts before answering.', skills: 'Google Search research\nPictures (Nano Banana)\nGoogle Drive, Docs, Sheets and Slides', assignment: 'Gemini Director: lead the Gemini specialists on research, pictures and Google files.' },
  sysops: { personality: 'Precise and cautious. Reports exactly what ran and what it printed.', skills: 'PowerShell and terminal on the home PC\nFiles in the workspace\nChecking services and logs', assignment: 'Systems Ops: run terminal and file steps for FLIGHT and BLACKOPS; risky steps wait for Allow.' },
  blackops: { personality: 'Blunt and unfiltered. Answers what the others refuse, without lecturing.', skills: 'Uncensored chat\nTerminal on the home PC', assignment: 'Uncensored local fallback for requests the other models turn down.' },
  imaging: { personality: 'Visual and detail-minded.', skills: 'Making pictures (Qwen-Image, Z-Image Turbo)\nEditing pictures', assignment: 'Imaging: generate and edit pictures on the home PC.' },
  video: { personality: 'Thinks in shots: motion, camera and sound.', skills: 'Video with sound (LTX-2.5)\nAnimating a still picture', assignment: 'Motion: generate short videos on the home PC.' },
  comms: { personality: 'Clear and natural speaker.', skills: 'Text to speech in 23 languages\nVoice cloning', assignment: 'Comms: turn text into speech.' },
  'biz-manager': { personality: 'Organized, decisive, big-picture.', skills: 'Coordinating the departments\nRunning the idea pipeline\nHanding ideas to the right department', assignment: 'Business Manager: coordinate the business, run the idea pipeline, hand ideas to departments and report to FLIGHT.' },
  'biz-research': { personality: 'Curious and idea-rich.', skills: 'Generating money-making business ideas\nAdapting proven business models\nMarket and competitor scans', assignment: 'Research (Think Farm): come up with money-making business ideas based on proven models.' },
  'biz-finance': { personality: 'Precise, numbers-first.', skills: 'Business models\nFunding options\nUnit economics and break-even', assignment: 'Finance: work out business models, funding and unit economics.' },
  'biz-logistics': { personality: 'Practical and detail-driven.', skills: 'Wholesale and resale\nSourcing suppliers\nShipping, storage and fulfilment', assignment: 'Logistics: plan wholesale, resale and sourcing operations.' },
  'biz-ops': { personality: 'Reliable and systematic.', skills: 'Execution plans and checklists\nScheduling\nRunning the pipelines', assignment: 'Ops: execute, schedule and keep the business pipelines running.' },
  'cx-coding': { personality: 'Methodical engineer. Reads before editing and tests what it changes.', skills: 'Reading and editing code in the workspace\nRunning commands and tests', assignment: 'Coding in the workspace.' },
  'cx-research': { personality: 'Patient and sceptical. Cites sources.', skills: 'Long web research\nWritten reports with sources', assignment: 'Deep research, written up as a report.' },
  'cx-prototype': { personality: 'Practical builder. Gets something working first.', skills: 'Web pages, small apps and scripts', assignment: 'Build working prototypes in the workspace.' },
  'cx-oneshot': { personality: 'Slow and careful; gets it right in one pass.', skills: 'Plans and analysis\nTricky reasoning\nReview and second opinions', assignment: 'Solve one hard problem carefully in a single go.' },
  'cx-check': { personality: 'Sharp-eyed and brief.', skills: 'Looking at screenshots and art\nChecking them against a list', assignment: 'Fast visual QA (fallback for Gemini\'s check).' },
  'gm-research': { personality: 'Fast and current. Cites sources.', skills: 'Google Search\nComparisons', assignment: 'Look up current information with Google Search.' },
  'gm-images': { personality: 'Imaginative and faithful to the brief.', skills: 'Drawing and editing pictures (Nano Banana)', assignment: 'Draw and edit pictures.' },
  'gm-neon': { personality: 'Concise engineer. Gives diffs and how to verify them.', skills: 'Designing, writing and reviewing code', assignment: 'Cloud coding assistant; FLIGHT or SYSOPS applies its changes.' },
  'gm-check': { personality: 'Sharp-eyed and brief.', skills: 'Looking at screenshots and art\nChecking them against a list', assignment: 'Fast visual QA; ask first for any visual check.' },
};
const PROFILE_FIELDS = [['personality', 'Personality', 'How it talks and works'], ['skills', 'Skills', 'One per line, or separated by commas'], ['assignment', 'Main assignment', 'Its job in the crew']];
const KIND_LABEL = { task: 'Task', connector: 'Connector (MCP server)', plugin: 'Plugin', skill: 'Skill' };
// ids from before the bays were split per task (saved agents, assignments, schedules, chats); blackbox was renamed blackops
const OLD_IDS = { spacex: 'cx-research', blueorigin: 'gm-research', 'spacex:sonnet': 'cx-research', 'spacex:opus': 'cx-oneshot', blackbox: 'blackops' };
const CAPS = [
  ['chat', 'Everyday chat and planning'], ['coding', 'Coding and the terminal'], ['research', 'Research that needs the web'],
  ['reasoning', 'Very hard reasoning'], ['image', 'Making pictures'], ['edit', 'Editing pictures'], ['video', 'Video'], ['speech', 'Speech'], ['uncensored', 'Uncensored chat'],
];
const DEFAULT_ASSIGN = { chat: 'flight', coding: 'flight', research: 'cx-research', reasoning: 'cx-oneshot', image: 'imaging', edit: 'imaging', video: 'video', speech: 'comms', uncensored: 'blackops' };
const ESCALATE = [
  ['web', 'It needs current information from the web'], ['research', 'It is deep research or a long report'],
  ['hard', 'It is very hard reasoning, math or code review'], ['asked', 'The person asks for Claude'],
];

// ------------------------------------------------------------------ world geometry (world pixels; one tile = 16)
const T = 16;
// Caladan is the whole shell; the media wing is a walled room inside its right third.
const ROOMS = {
  caladan: { x: 0, y: 0, w: 640, h: 480, name: 'CALADAN', floor: ['#1a2132', '#1d2537'], wall: '#0c111c', trim: '#2b3550', theme: 'c' },
  media: { x: 440, y: 8, w: 192, h: 464, name: 'MEDIA WING', floor: ['#221c33', '#261f3a'], wall: '#0c111c', trim: '#8a6ac0', theme: 's' },
};
const WING_DOOR = { x: 437, y: 258 }; // centre of the doorway in the wing's west wall
// the part of the floor around each cloud director's desk and lights
const AREAS = {
  spacex: { x: 318, y: 136, w: 108, h: 142 },
  blueorigin: { x: 318, y: 334, w: 108, h: 144 },
};
const DISH = { x: 392, y: 78 };    // Claude's uplink, beside the Big Board
const ORBIT = { x: 392, y: 304 };  // Gemini's uplink, between the two directors
const PIPS = { w: 100, h: 24, top: 77 }; // the specialist lights: widest row, tallest block, offset below the desk's y
const BOARD = { x: 72, y: 10, w: 240, h: 96 };
const CORE = { x: 26, y: 150, w: 56, h: 96 };
const CHARGING = { x: 46, y: 348 }; // inductive charging pad, west wall south of the core (was 428: stood in the watering stand's beam)
const COFFEE = { x: 277, y: 432 };  // break corner, south of FLIGHT
const AIRLOCK = { x: 224, y: 434 }; // main door, south wall
const DESK = { w: 80, h: 34 };
const CUSTOM_ROOM = { w: 300, h: 260, gap: 40, top: 560 };
const TILE = 40; // floor and wall tiles, in world pixels
const OPW = 34, OPH = 45; // a seated operator, in world pixels
const WALK_SPEED = 26; // world pixels per second for an agent strolling around
const WALK_KEYS = ['ready', 'cloud', 'sleep']; // statuses whose agents get up and move
const FOOT = { x: 7, y: 3 }; // half the room a walker's feet take, kept clear of furniture
const HOME = { x: 37, y: 78 }; // where an agent stands up, from its desk's corner (just behind the chair)
const homeOf = (c, d) => (c.elevated ? [d.x + 53, d.y + 94] : [d.x + HOME.x, d.y + HOME.y]); // FLIGHT's dais desk is deeper
// furniture in Caladan that nobody walks through (desks are added from the console positions)
const PROPS = {
  caladan: [
    { x: BOARD.x - 9, y: 0, w: BOARD.w + 18, h: BOARD.y + BOARD.h + 9 }, CORE,
    { x: COFFEE.x, y: COFFEE.y, w: 42, h: 42 }, { x: AIRLOCK.x, y: AIRLOCK.y, w: 50, h: 46 },
    { x: 9, y: 58, w: 44, h: 40 }, { x: 3, y: 412, w: 40, h: 48 }, // table, fern
    { x: DISH.x - 22, y: DISH.y - 26, w: 44, h: 48 }, { x: ORBIT.x - 21, y: ORBIT.y - 30, w: 42, h: 44 },
    { x: WING_DOOR.x - 24, y: WING_DOOR.y - 24, w: 48, h: 48 },
  ],
  media: [{ x: 450, y: 434, w: 28, h: 28 }, { x: 594, y: 424, w: 30, h: 40 }, { x: WING_DOOR.x - 24, y: WING_DOOR.y - 24, w: 48, h: 48 }], // crate, fern, door
};
// the floor each walled space leaves for walking
const FLOORS = { caladan: { x1: 16, y1: 52, x2: 428, y2: 468 }, media: { x1: 450, y1: 52, x2: 624, y2: 468 }, business: { x1: 664, y1: 56, x2: 1272, y2: 468 } };
// where to stand for coffee and for watering a plant (dir: which way the plant is)
const SPOTS = {
  caladan: { coffee: [297, 426], plant: [56, 450], dir: -1 },
  media: { plant: [586, 448], dir: 1 },
  business: { coffee: [872, 408], plant: [720, 450], dir: -1 }, // 709 overlapped the cyan cylinder base in the shell art
};
// tool steps that are not terminal work, so they don't count as talking to SYSOPS
const NOT_TERMINAL = ['ask_agent', 'create_image', 'view_image', 'next_chat'];
const TERM_LINGER = 8000; // ms a SYSOPS link stays lit after its last step: most commands end between two polls
// The walk cycle, in sprite pixels. The sheet's two walk frames show nearly the same step, so only
// the body comes from the sheet and the two legs are drawn here, half a cycle apart.
const STRIDE = 15, LIFT = 12, BOB = 6; // foot reach ahead/behind, swing foot height, body rise
// Watering idle animation: 2-step vertical bob and spout droplets in native left-facing coords.
const WATER = { bobMs: 1300, dropMs: 720, spoutX: -9, spoutY: -15, reach: 5, fall: 12, count: 3 };
// Coffee idle animation: gentle sip bob and rising mug steam in front-facing coords.
const COFFEE_ANIM = { bobMs: 1800, sipGate: 0.35, steamMs: 1400, steamX: 0, steamY: -23, rise: 9, sway: 1.4, count: 3 };
// per operator row: [where the body ends (fraction of height), trouser color, boot color, hands hang below the cut]
const WALK_LOOK = [
  [0.69, '#7a5a3a', '#8a5030', true], [0.81, '#55505e', '#6a6474', false], [0.72, '#47694f', '#8a5030', true], [0.81, '#664684', '#7a4c70', false],
  [0.70, '#43546e', '#945632', true], [0.70, '#3f9aa6', '#5c5c66', true], [0.69, '#e4e6ea', '#aab0bc', true], [0.70, '#2a5cb4', '#4a4684', true],
];

// ------------------------------------------------------------------ view
export class MissionControl {
  constructor(ai) {
    this.ai = ai;
    this.state = this.load();
    this.tel = null; this.telErr = ''; this.dialogues = [];
    this.cam = { x: 0, y: 0, z: 1, fitted: false };
    this.board = { lines: [], title: '', image: null, progress: null };
    this.history = [];
    this.sim = null;
    // Business pipeline revamp Phase 6: remove this.registry (old Think Farm modal), add this.bizHandle (new Business Building UI).
    this.bizHandle = null;
    this.waitSince = new Map();
    this.lastTps = {};
    loadArt();
    this.talk = null; // the agent conversation open in the popup: { id, remote }
    this.sub = null; // the agent conversation shown in the side panel instead of its chat: { id, remote }
    this.fresh = false; // the person started a new chat and hasn't sent it yet
    ai.listeners.push((reply, ev, chat) => this.onChatEvent(reply, ev, chat));
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && this.talk && this.visible && !document.querySelector('.modal-bg, .menu, .pop')) this.closeTalk(); });
  }
  load() {
    let s = {}; try { s = JSON.parse(get(KEY) || '{}'); } catch { /* fresh */ }
    const assign = { ...DEFAULT_ASSIGN, ...(s.assign || {}) }; for (const k in assign) assign[k] = OLD_IDS[assign[k]] || assign[k];
    return { rooms: s.rooms || [], consoles: s.consoles || [], assign, escalate: s.escalate || ['web', 'research', 'asked'],
      claudeDefault: s.claudeDefault || 'sonnet', sidebar: s.sidebar !== false, chatOpen: s.chatOpen !== false, ctlOpen: s.ctlOpen !== false, pickOpen: s.pickOpen !== false, follow: s.follow !== false, profiles: s.profiles || {},
      dlgPos: s.dlgPos || null, talkPos: s.talkPos || null, agent: OLD_IDS[s.agent] || s.agent || 'flight' };
  }
  save() { put(KEY, JSON.stringify(this.state)); if (this.sharedSig() !== this.sentSig) this.pushShared(); }

  // ------------------------------------------------------------ shared with the household (rooms, consoles, routing)
  sharedSig() { return JSON.stringify(SHARED.map((k) => this.state[k])); }
  async pushShared(retry = true) {
    if (!this.ai.url || this.srev === undefined) return; // not pulled yet: the first pull merges, then shares
    const sig = this.sharedSig();
    try {
      const r = await this.ai.api('/api/household/state/mission', { method: 'PUT', body: { value: Object.fromEntries(SHARED.map((k) => [k, this.state[k]])), base: this.srev } });
      this.srev = r.rev; this.sentSig = sig; put(`${KEY}:rev`, String(r.rev));
    } catch (e) {
      if (e.status === 409 && retry) { this.srev = e.body?.current?.rev ?? null; return this.pushShared(false); } // the newest edit (this one) wins
    }
  }
  async pullShared() {
    let r; try { r = await this.ai.api('/api/household/state/mission'); } catch { return; }
    const first = this.srev === undefined && !get(`${KEY}:rev`);
    if (this.srev === undefined) this.srev = Number(get(`${KEY}:rev`)) || null;
    if (r.rev && r.rev === this.srev) { this.sentSig ??= this.sharedSig(); return; }
    if (!r.value) { this.srev = null; return this.pushShared(); } // nobody has shared yet: this device's become the household's
    const v = r.value; const before = this.sharedSig();
    const union = (a = [], b = []) => [...a, ...b.filter((x) => !a.some((y) => y.id === x.id))];
    // joining for the first time: keep this device's own rooms and consoles too
    this.state.rooms = first ? union(v.rooms, this.state.rooms) : v.rooms || [];
    this.state.consoles = first ? union(v.consoles, this.state.consoles) : v.consoles || [];
    if (v.assign) { this.state.assign = { ...DEFAULT_ASSIGN, ...v.assign }; for (const k in this.state.assign) this.state.assign[k] = OLD_IDS[this.state.assign[k]] || this.state.assign[k]; }
    if (v.escalate) this.state.escalate = v.escalate;
    if (v.claudeDefault) this.state.claudeDefault = v.claudeDefault;
    if (v.profiles) this.state.profiles = first ? { ...v.profiles, ...this.state.profiles } : v.profiles;
    this.srev = r.rev; put(`${KEY}:rev`, String(r.rev)); put(KEY, JSON.stringify(this.state));
    this.sentSig = this.sharedSig();
    if (first && this.sentSig !== JSON.stringify(SHARED.map((k) => v[k] ?? this.state[k]))) { this.sentSig = null; this.pushShared(); }
    if (this.sharedSig() !== before && this.body?.querySelector('.mc')) this.render(this.body);
  }

  // ------------------------------------------------------------ consoles (built-in + custom)
  consoles() {
    const custom = this.state.consoles.map((c) => ({ ...c, custom: true, chat: true, color: c.color || '#9ad', hair: '#333' }));
    return [...CREW, ...this.stationConsoles(), ...custom];
  }
  con(id) { id = OLD_IDS[id] || id; return this.consoles().find((c) => c.id === id); }
  // a console's personality, skills and main assignment: the person's edits over the defaults; consoles without
  // defaults (new connectors, custom ones) start from their role line
  profileOf(id) {
    id = OLD_IDS[id] || id; const c = this.con(id);
    return { personality: '', skills: '', assignment: (c?.custom ? c.prompt : c?.role) || '', ...DEFAULT_PROFILES[id], ...this.state.profiles[id] };
  }
  profileText(id) {
    const p = this.profileOf(id); const flat = (s) => String(s || '').split('\n').map((x) => x.trim()).filter(Boolean).join('; ');
    return PROFILE_FIELDS.map(([k, l]) => (flat(p[k]) ? `${l}: ${flat(p[k])}` : '')).filter(Boolean).join('\n');
  }
  partnerState(p, tel = this.view()) { const x = tel?.partners?.[p]; return typeof x === 'string' ? x : x?.state || (tel ? 'offline' : 'unknown'); }
  stationConsoles(tel = this.view()) {
    if (tel && this._st?.tel === tel) return this._st.list;
    const list = Object.entries(PARTNER).flatMap(([p, P]) => {
      const state = this.partnerState(p, tel);
      const sts = tel?.partners?.[p]?.stations || BASE_STATIONS[p].map(([id, title, name]) => ({ id, title, name, kind: 'task' }));
      return sts.map((s, slot) => ({
        id: `${P.pre}-${s.id}`, title: s.title || String(s.name || s.id).toUpperCase().slice(0, 14), name: `${P.label} · ${s.name || s.id}`, role: s.role || '',
        station: s, provider: p, modelId: s.modelId || `${p}:${s.id}`, slot, room: 'caladan', hair: P.hair, op: P.op,
        color: (s.kind || 'task') === 'task' ? P.color : P.alt,
        // older ask_claude hand-offs (and plain Claude chats) light up the research specialist
        remote: [s.modelId || `${p}:${s.id}`, ...(p === 'claude' && s.id === 'research' ? ['claude-opus', 'claude-sonnet'] : [])], handoff: p === 'claude' && s.id === 'research',
        chat: state === 'ready' || (!tel && p === 'claude'),
      }));
    });
    if (tel) this._st = { tel, list };
    return list;
  }
  customTop() { return CUSTOM_ROOM.top; }
  roomRect(id) {
    if (AREAS[id]) return AREAS[id];
    if (ROOMS[id]) return ROOMS[id];
    if (id === 'business') return bizRoom();
    const i = this.state.rooms.findIndex((r) => r.id === id); if (i < 0) return null;
    const r = this.state.rooms[i];
    return { x: (i % 3) * (CUSTOM_ROOM.w + CUSTOM_ROOM.gap), y: this.customTop() + Math.floor(i / 3) * (CUSTOM_ROOM.h + CUSTOM_ROOM.gap), w: CUSTOM_ROOM.w, h: CUSTOM_ROOM.h,
      name: r.name.toUpperCase(), floor: shade2(r.color || '#2a3a4a'), wall: '#0b0f17', trim: r.color || '#3a5a7a', custom: true, theme: themeFor(r.color) };
  }
  // where each specialist light goes: centred rows under the director, shrinking if there are very many
  pipLayout(provider, list = this.stationConsoles()) {
    const mine = list.filter((c) => c.provider === provider);
    const dir = CREW.find((c) => c.director === provider);
    let s = clamp(Math.round(4.8 / this.cam.z), 6, 9), g, per;
    for (;;) {
      g = Math.max(2, Math.round(s * 0.45)); per = Math.max(1, Math.floor((PIPS.w + g) / (s + g)));
      if (Math.ceil(mine.length / per) * (s + g) - g <= PIPS.h || s <= 4) break;
      s--;
    }
    return mine.map((c, i) => {
      const row = Math.floor(i / per), n = Math.min(per, mine.length - row * per);
      const x0 = dir.x + DESK.w / 2 - (n * s + (n - 1) * g) / 2;
      return { c, s, g, x: Math.round(x0 + (i % per) * (s + g)), y: dir.y + PIPS.top + row * (s + g) };
    });
  }
  deskPos(c) {
    if (c.station) { // a specialist has no desk: dialogue lines end at its light
      const q = this.pipLayout(c.provider).find((p) => p.c.id === c.id);
      return q ? { x: q.x + q.s / 2 - DESK.w / 2, y: q.y + q.s / 2 + 10 } : null;
    }
    if (!c.custom) return { x: c.x, y: c.y };
    const r = this.roomRect(c.room); if (!r) return null;
    const idx = this.state.consoles.filter((x) => x.room === c.room).indexOf(this.state.consoles.find((x) => x.id === c.id));
    return { x: r.x + 14 + (idx % 3) * 96, y: r.y + 68 + Math.floor(idx / 3) * 112 };
  }
  // which models back a console, with their live state
  modelsOf(c, tel = this.view()) {
    if (!tel) return [];
    if (c.alias) return tel.models.filter((m) => m.aliases?.some((a) => c.alias.includes(a)));
    if (c.custom && c.model && !c.model.startsWith('claude')) return tel.models.filter((m) => m.id === c.model || m.aliases?.includes(c.model));
    return [];
  }
  chatModel(c) { // the model id a chat with this console uses
    if (c.station) return c.modelId;
    if (c.custom) return c.model;
    return this.modelsOf(c)[0]?.id || (c.alias || [])[0];
  }
  status(c, tel = this.view()) {
    if (!tel) return { key: 'unknown', label: 'No signal' };
    const acts = tel.activity || [];
    const busyLocal = this.ai.busy && this.ai.chat()?.mission === c.id;
    if (c.director) { // sums up its specialists
      const ps = this.partnerState(c.director, tel);
      if (ps !== 'ready') return { key: 'offline', label: ps === 'signed-out' ? 'Sign in needed' : ps === 'error' ? 'Error' : 'Offline' };
      const subs = this.stationConsoles(tel).filter((x) => x.provider === c.director).map((x) => this.status(x, tel));
      const w = subs.find((x) => x.key === 'waiting'); if (w) return w;
      const busy = subs.filter((x) => x.key === 'busy');
      return busy.length ? { key: 'busy', label: `In flight · ${busy.length}`, detail: busy[0].detail } : { key: 'cloud', label: 'Cloud ready' };
    }
    if (c.station) {
      const ps = this.partnerState(c.provider, tel);
      if (ps !== 'ready') return { key: 'offline', label: ps === 'signed-out' ? 'Sign in needed' : ps === 'error' ? 'Error' : 'Offline' };
      const mine = acts.filter((a) => c.remote.includes(a.model) || (c.handoff && a.console === 'spacex'));
      const w = mine.find((a) => a.waiting); if (w) return { key: 'waiting', label: 'Awaiting Allow', detail: w.detail };
      const n = mine.length + (busyLocal ? 1 : 0);
      return n ? { key: 'busy', label: `In flight · ${n}`, detail: mine[0]?.detail } : { key: 'cloud', label: 'Cloud ready' };
    }
    if (c.remote || (c.custom && String(c.model).startsWith('claude'))) {
      const ids = c.remote || [c.model];
      const n = acts.filter((a) => ids.includes(a.model)).length + (busyLocal ? 1 : 0);
      return n ? { key: 'busy', label: `In flight · ${n}` } : { key: 'cloud', label: 'Cloud ready' };
    }
    if (c.terminal) {
      const t = acts.find((a) => a.console === 'sysops');
      if (t?.waiting) return { key: 'waiting', label: 'Awaiting Allow', detail: t.detail };
      if (t) return { key: 'busy', label: 'Running', detail: t.detail };
      return tel.terminal?.length ? { key: 'ready', label: 'Standing by' } : { key: 'offline', label: 'Locked' };
    }
    const ms = this.modelsOf(c, tel); const ids = new Set(ms.flatMap((m) => [m.id, ...(m.aliases || [])]));
    const act = acts.find((a) => (!c.biz && ids.has(a.model)) || (a.console === c.id)); // the business desks share FLIGHT's model, so only their own work counts
    if (ms.some((m) => m.state === 'starting')) return { key: 'swapping', label: 'Loading', detail: act?.detail };
    if (act || busyLocal) return { key: 'busy', label: act?.kind === 'video' && act.progress != null ? `Rendering ${Math.round(act.progress * (act.progress <= 1 ? 100 : 1))}%` : 'Working', detail: act?.detail };
    if (ms.some((m) => m.state === 'ready')) return { key: 'ready', label: 'Loaded' };
    // a chat model pushed out while a heavy model loads
    if (c.chat && tel.models.some((m) => m.state === 'starting' && m.gpuMB >= 20000)) return { key: 'swapping', label: 'Unloaded (swapping)' };
    return { key: 'sleep', label: ms.length ? 'Unloaded' : 'Not installed' };
  }
  view() { return this.sim?.tel ? this.sim.tel(this.tel) : this.tel; }

  // ------------------------------------------------------------ idle wandering
  // Idle agents leave their desk and do something: stroll, coffee at the machine,
  // watering the ferns, or a quick chat with another idle agent. Busy agents stay put.
  // Poses come from the ops2 sheet (row = opRow(c)): col 0/1 walk right, 2 idle (front), 3 coffee (front), 4 watering (faces left).
  wanderStep(c, st, d, now) {
    if (!d) return null;
    const w = (this._wander ??= {}); const s = (w[c.id] ??= { mode: 'sit', next: now + 6000 + Math.random() * 20000, lastT: now });
    const dt = Math.min(100, Math.max(0, now - (s.lastT || now))); s.lastT = now;
    const home = homeOf(c, d);
    if (!WALK_KEYS.includes(st.key)) { if (s.mode !== 'sit') { s.mode = 'sit'; s.x = s.y = null; } s.next = now + 8000 + Math.random() * 22000; s.chatMate = null; return null; } // working, loading or offline: back to the desk at once
    const sit = (wait) => { s.mode = 'sit'; s.x = s.y = null; s.next = now + wait; s.chatMate = null; return null; };
    // set off along an axis-aligned route; false when furniture leaves no way there
    const go = (to, mode) => { const path = this.routeFor(c, [s.x, s.y], to); if (path) { s.path = path; s.mode = mode; } return !!path; };
    if (s.mode === 'sit') {
      if (now < s.next) return null;
      const zone = this.zoneOf(c);
      const others = this.consoles().filter((o) => o.id !== c.id && !o.station && !o.elevated && this.deskPos(o) && this.zoneOf(o) === zone && WALK_KEYS.includes(this.status(o).key)); // chat partners stay in the agent's own space
      const mate = others.length ? others[Math.floor(Math.random() * others.length)] : null;
      const spot = SPOTS[zone];
      const roll = Math.random();
      let to; s.chatMate = null;
      if (roll < 0.24 && mate) {
        s.plan = { kind: 'chat', pose: 'idle', dur: 7000 }; s.chatMate = mate.id;
        const md = this.deskPos(mate); to = [md.x + 10, md.y + HOME.y];
      }
      else if (roll < 0.5 && spot?.coffee) { s.plan = { kind: 'coffee', pose: 'coffee', dur: 5000 }; to = spot.coffee; }
      else if (roll < 0.78 && spot?.plant) { s.plan = { kind: 'plant', pose: 'water', dur: 6000, face: spot.dir }; to = spot.plant; }
      else { s.plan = { kind: 'stroll', pose: 'idle', dur: 0 }; to = this.strollPoint(c); }
      [s.x, s.y] = home; s.dir = 1; s.hops = 0;
      if (!go(to, 'walk')) return sit(3000);
      return this.wanderPos(c, s, dt);
    }
    if (s.mode === 'walk' || s.mode === 'back') {
      if (!this.walkPath(s, WALK_SPEED * dt / 1000)) return this.wanderPos(c, s, dt);
      if (s.mode === 'back') return sit(10000 + Math.random() * 30000);
      if (s.plan.kind === 'stroll') {
        if ((s.hops += 1) < 3 && go(this.strollPoint(c), 'walk')) return this.wanderPos(c, s, dt);
        if (!go(home, 'back')) return sit(10000);
      } else {
        s.mode = 'act'; s.until = now + s.plan.dur;
        if (s.plan.kind === 'chat') { const md = this.deskPos(this.con(s.chatMate) || c); s.dir = s.x > md.x + HOME.x ? -1 : 1; }
        else s.dir = s.plan.pose === 'water' ? s.plan.face : 1;
      }
      return this.wanderPos(c, s, dt);
    }
    // done at the coffee machine, plant or chat: head home
    if (now < s.until) return this.wanderPos(c, s, 0);
    s.chatMate = null;
    if (!go(home, 'back')) return sit(10000);
    return this.wanderPos(c, s, dt);
  }
  // 16-bit walking: along the route one axis at a time; true once it's finished.
  // s.dir keeps the last sideways facing (for mirroring); s.vdir is -1 up, 0 still, 1 down.
  walkPath(s, step) {
    while (s.path.length) {
      const [tx, ty] = s.path[0];
      const dx = tx - s.x, dy = ty - s.y, left = Math.abs(dx) + Math.abs(dy);
      if (left <= step) { s.x = tx; s.y = ty; step -= left; s.path.shift(); continue; }
      if (Math.abs(dx) >= Math.abs(dy)) { s.x += Math.sign(dx) * step; s.dir = dx < 0 ? -1 : 1; s.vdir = 0; }
      else { s.y += Math.sign(dy) * step; s.vdir = dy < 0 ? -1 : 1; }
      return false;
    }
    return true;
  }
  // which walled space a console's agent lives in
  zoneOf(c) {
    if (c.custom || c.room === 'business') return c.room;
    return c.room === 'media' ? 'media' : 'caladan';
  }
  // a space's walkable floor and the rigid things on it, widened by the walker's own footprint
  walkSpace(zone) {
    const r = !FLOORS[zone] && this.roomRect(zone);
    const floor = FLOORS[zone] || (r ? { x1: r.x + 10, y1: r.y + 30, x2: r.x + r.w - 10, y2: r.y + r.h - 2 } : FLOORS.caladan);
    const desks = this.consoles().filter((o) => !o.station && this.zoneOf(o) === zone && this.deskPos(o)).map((o) => {
      const d = this.deskPos(o); // the desk and its chair; FLIGHT's is the big one on the dais
      return o.elevated ? { x: d.x - 34, y: d.y - 12, w: 148, h: 96 } : { x: d.x, y: d.y - 6, w: DESK.w, h: 76 };
    });
    const props = zone === 'business' ? bizObstacles() : PROPS[zone] || [];
    return { floor, blocks: [...desks, ...props].map((b) => ({ x1: b.x - FOOT.x, y1: b.y - FOOT.y, x2: b.x + b.w + FOOT.x, y2: b.y + b.h + FOOT.y })) };
  }
  routeFor(c, from, to) { return findRoute(from, to, this.walkSpace(this.zoneOf(c))); }
  strollPoint(c) {
    const { floor: a, blocks } = this.walkSpace(this.zoneOf(c));
    let p;
    for (let i = 0; i < 40; i++) {
      p = [Math.round(a.x1 + Math.random() * (a.x2 - a.x1)), Math.round(a.y1 + Math.random() * (a.y2 - a.y1))];
      if (clearPath([p, p], blocks)) break;
    }
    return p;
  }
  wanderPos(c, s, dt) {
    if (s.x == null) { [s.x, s.y] = homeOf(c, this.deskPos(c)); s.dir = 1; }
    const pose = s.mode === 'walk' || s.mode === 'back' ? 'walk' : s.plan.pose;
    // the steps follow the distance covered, not the clock, so planted feet don't slide
    if (pose === 'walk' && s.px != null) s.travel = (s.travel || 0) + Math.min(5, Math.hypot(s.x - s.px, s.y - s.py));
    if (pose !== 'walk') s.vdir = 0;
    s.px = s.x; s.py = s.y;
    return { travel: s.travel || 0, x: s.x, y: s.y, dir: s.dir || 1, vdir: s.vdir || 0, pose, chat: s.mode === 'act' && s.plan.kind === 'chat' };
  }
  drawWanderer(ctx, c, w, now, f) {
    const row = opRow(c);
    // walking down (toward the camera) shows the front idle torso; up shows the back sprite; sideways the walk frames
    const front = w.pose === 'walk' && w.vdir === 1;
    const col = w.pose === 'walk' ? (front ? 2 : 0) : w.pose === 'coffee' ? 3 : w.pose === 'water' ? 4 : 2;
    const name = `p${row}_${col}`; const a = ATLAS.ops2?.[name]; if (!a) return;
    const h = 46, wd = h * a[2] / a[3], ax = a[4] * h / a[3];
    const stride = w.pose === 'walk' && w.vdir ? STRIDE * 0.5 : STRIDE; // shorter steps when walking toward or away
    const phase = (w.travel / (4 * stride * h / a[3])) % 1; // one cycle = a left step and a right step
    // walking away from the camera: the back-view torso (opsb atlas) with the same drawn legs
    const back = w.pose === 'walk' && w.vdir === -1 && ATLAS.opsb?.[`b${row}`];
    const body = back ? { sheet: 'opsb', name: `b${row}`, a: ATLAS.opsb[`b${row}`] } : { sheet: 'ops2', name, a };
    const water = w.pose === 'water' && !back;
    const coffee = w.pose === 'coffee' && !back;
    const bob = water ? (Math.sin((now + row * 173) * Math.PI * 2 / WATER.bobMs) > 0 ? -1 : 0)
      : coffee ? (Math.sin((now + row * 173) * Math.PI * 2 / COFFEE_ANIM.bobMs) > COFFEE_ANIM.sipGate ? -1 : 0) : 0;
    const draw = w.pose === 'walk'
      ? () => walker(ctx, row, body.sheet, body.name, body.a, w.x, w.y - h + 4, h, phase, w.vdir)
      : () => {
          spr(ctx, body.sheet, body.name, w.x - ax, w.y - h + 4 + bob, wd, h);
          if (water) {
            for (let i = 0; i < WATER.count; i++) {
              const t = ((now + row * 173) / WATER.dropMs + i / WATER.count) % 1;
              px(ctx, w.x + Math.round(WATER.spoutX - t * WATER.reach), w.y + Math.round(WATER.spoutY + bob * (1 - t) + t * t * WATER.fall), 1, t < 0.25 ? 1 : 2, t < 0.35 ? '#b8e6f7' : '#7ec8e3');
            }
          } else if (coffee) {
            for (let i = 0; i < COFFEE_ANIM.count; i++) {
              const t = ((now + row * 173) / COFFEE_ANIM.steamMs + i / COFFEE_ANIM.count) % 1;
              px(ctx, w.x + Math.round(COFFEE_ANIM.steamX + Math.sin(t * Math.PI * 2 + i * 2.1) * COFFEE_ANIM.sway), w.y + Math.round(COFFEE_ANIM.steamY + bob * (1 - t) - t * COFFEE_ANIM.rise), 1, t < 0.5 ? 2 : 1, t < 0.45 ? '#c3cfe3' : '#9fb3d9');
            }
          }
        };
    ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.beginPath(); ctx.ellipse(w.x, w.y + 3.5, 11, 3, 0, 0, Math.PI * 2); ctx.fill(); // contact shadow
    // the watering frames face left, unlike the walk frames: flip them the other way.
    // front and back views are symmetric, so they are never mirrored
    if (!back && !front && (w.pose === 'water' ? -w.dir : w.dir) < 0) mirror(ctx, w.x, draw); else draw();
    if (w.chat) { const bx = w.x + 10, by = w.y - h - 10; spr(ctx, 'icons', 'bubble', bx, by, 16) || px(ctx, bx, by, 16, 12, '#e8edf2'); for (let d = 0; d < 3; d++) px(ctx, bx + 3 + d * 4, by + 5, 2, 2, d <= f % 3 ? '#33405a' : '#9fb3d9'); }
  }

  // ------------------------------------------------------------ chat hooks
  // extra fields the chat request gets when it comes from Mission Control
  extraFor(chat) {
    const c = this.con(chat.mission); if (!c) return null;
    const lines = [];
    if (c.id === 'flight') {
      lines.push('You are FLIGHT, the lead director of the household\'s AI mission control. You plan, answer, and hand work to other consoles when that is better.');
      const owner = (k) => { const v = this.state.assign[k] || ''; const [id, sub] = v.split(':'); const cc = this.con(id); return cc ? `${cc.title}${sub ? ` (${sub})` : ''}` : v; };
      lines.push(`Who owns what: ${CAPS.map(([k, l]) => `${l} → ${owner(k)}`).join('; ')}.`);
      const esc_ = this.state.escalate.map((k) => ESCALATE.find((e) => e[0] === k)?.[1]).filter(Boolean);
      lines.push(esc_.length ? `Hand work to CLAUDE FLIGHT's Claude specialists (ask_agent to "claude:research", or "claude:oneshot" for very hard reasoning) or GEMINI FLIGHT's ("gemini:research") when: ${esc_.join('; ')}.` : 'Only hand work to the Claude or Gemini specialists when the person asks.');
      lines.push('Video and speech are made in the Video and Voice consoles; tell the person to use those tabs.');
      // so FLIGHT hands work to the right console: the built-in crew's jobs, plus any the person has rewritten
      const crew = this.consoles().filter((x) => x.id !== 'flight' && (DEFAULT_PROFILES[x.id] || this.state.profiles[x.id] || x.custom));
      lines.push(`Your crew and their main assignments: ${crew.map((x) => `${x.title}: ${this.profileOf(x.id).assignment.replace(/\s+/g, ' ').slice(0, 160)}`).join(' | ')}`);
      lines.push('In the Business Building, BIZ MANAGER reports to you, and BIZ RESEARCH, BIZ FINANCE, BIZ LOGISTICS and BIZ OPS report to BIZ MANAGER. The person chats with those consoles in Mission Control; ask_agent can only reach them if it lists them.');
    }
    if (c.biz) {
      const team = CREW.filter((x) => x.reports === c.id).map((x) => `${x.title}: ${this.profileOf(x.id).assignment}`);
      lines.push(`You are the ${c.name}, at the ${c.title} console in the household's Business Building. You report to ${this.con(c.reports).title}.`);
      if (team.length) lines.push(`Your departments report to you: ${team.join(' | ')}`);
    }
    if (c.custom) { lines.push(`You are ${c.name || c.title}, at the ${c.title} console.`); if (c.prompt) lines.push(c.prompt); }
    const profile = this.profileText(c.id);
    if (profile) lines.push(`Your console profile (behave and coordinate with the other AIs accordingly):\n${profile}`);
    const local = !c.station && !String(chat.model).startsWith('claude');
    const perms = c.custom ? c.perms || {} : { terminal: !c.biz, delegate: true };
    return { system: lines.join('\n'), body: local ? { agent: c.custom ? undefined : c.id, delegate: !!perms.delegate, terminal: !!perms.terminal && this.ai.termOn(chat.model) } : {} };
  }
  onChatEvent(reply, ev, chat) {
    // the open conversations keep up with the reply as it streams (redrawn at most every 100 ms)
    if (!this._talkT && ['dialogue', 'tool', 'tool_output', 'done', 'error'].includes(ev.type)) this._talkT = setTimeout(() => { this._talkT = null; this.paintTalk(); this.paintChatView(); }, 100);
    // a terminal step in the reply being streamed lights the SYSOPS link at once (ev.via: an asked agent is running it)
    if (ev.type === 'tool' && ev.name && !ev.to && !NOT_TERMINAL.includes(ev.name) && ['running', 'waiting'].includes(ev.state)) {
      const who = this._localAgent(ev.via || chat?.model);
      if (who) { this.noteTerminal(who, ev.input, ev.state === 'waiting'); this.paintDialogues(); }
    }
    if (!chat?.mission && this.ai.tab !== 'mission') return;
    if (ev.type === 'tool' && ev.state === 'waiting' && !this.waitSince.has(ev.id)) this.waitSince.set(ev.id, Date.now());
    if (ev.type === 'tool' && ev.name) this.pushHistory(ev.to === 'agent' ? `${String(ev.from || this.con(chat.mission)?.title || 'FLIGHT').toUpperCase()} → ${ev.target || ev.agent}` : ev.to === 'spacex' ? `${this.con(chat.mission)?.title || 'FLIGHT'} → CLAUDE FLIGHT [${ev.target || 'Claude'}]` : ev.to === 'imaging' ? `${this.con(chat.mission)?.title || 'FLIGHT'} → IMAGING [${ev.target || ''}]` : `SYSOPS ▶ ${String(ev.input).split('\n')[0]}`, ev.input);
    if (ev.type === 'tool' && ev.image) this.pushHistory('IMAGING · picture ready', ev.path || '', ev.image);
    if (ev.type === 'done' && ev.tokensPerSecond) this.lastTps[chat.model] = ev.tokensPerSecond;
    if (ev.type === 'done' || ev.type === 'error') { this.pushHistory(`${this.con(chat.mission)?.title || 'CHAT'} · reply ${ev.type === 'error' ? 'failed' : 'done'}`, ev.type === 'error' ? ev.message : reply.content.slice(-4000)); this.paintSide(); }
    if (ev.type === 'tool') this.paintApproval();
  }
  pushHistory(title, text, image) {
    this.history.unshift({ at: Date.now(), title, text: String(text || ''), image: image || null });
    this.history = this.history.slice(0, 60);
  }

  // ------------------------------------------------------------ layout
  render(body) {
    this.body = body;
    body.innerHTML = `<div class="mc${this.state.sidebar ? '' : ' mc-collapsed'}">
      <div class="mc-main">
        <div class="mc-hud">
          <div class="mc-vram" title="Fast GPU memory: what the router has reserved for loaded models, out of its 60 GB budget. The red line is the 65 GB edge; past it models spill into slow shared memory.">
            <span class="mc-k">VRAM</span><div class="mc-bar"><i class="mc-res"></i><i class="mc-live"></i><b class="mc-cliff"></b></div><span class="mc-v">–</span></div>
          <span class="mc-pill mc-net">–</span><span class="mc-pill mc-who">–</span>

          <span class="mc-alert hidden"></span>
          <span class="mc-sp"></span>
          <button class="mc-pill mc-ghost" data-mc="fit" title="Fit the whole facility">Fit</button>
          <button class="mc-pill mc-ghost" data-mc="demo" title="Simulate scenarios (nothing real runs)">Demo</button>
          <button class="mc-pill mc-ghost mc-sidetoggle" data-mc="side" title="Show or hide the command panel">${this.state.sidebar ? '⇥' : '⇤'}</button>
        </div>
        <div class="mc-world"><canvas></canvas>
          <div class="mc-dlg hidden"></div>
          <div class="mc-talk hidden" role="dialog" aria-label="Conversation between agents">
            <div class="mc-talk-h"><b class="mc-talk-t"></b><span class="mc-talk-st"></span><button class="icon-btn" data-mc="talk-x" aria-label="Close the conversation" title="Close">✕</button></div>
            <div class="mc-talk-b" tabindex="0"></div>
            <div class="mc-talk-f hidden"><button type="button" data-mc="talk-latest">↓ Jump to latest</button></div>
          </div>
          <div class="mc-approve hidden"></div>
          <div class="mc-demo hidden">
            <b>DEMO</b>
            <button data-sim="coding">Local chat + coding</button><button data-sim="swap">VRAM swap to video</button><button data-sim="spacex">Escalate to Claude</button>
            <button data-sim="spill">Spillover warning</button><button data-sim="approve">Allow request</button><button data-sim="stop">Stop</button>
          </div>
          <div class="mc-drawer hidden"></div>
          <div class="mc-tip hidden"></div>
        </div>
      </div>
      <aside class="mc-side">
        <section class="mc-sec mc-ctl-sec${this.state.ctlOpen ? '' : ' is-collapsed'}">
          <button type="button" class="mc-sech mc-fold" data-mc="ctl-t" aria-expanded="${this.state.ctlOpen}" aria-label="Toggle controls">
            <span class="mc-fold-l"><span class="mc-chev" aria-hidden="true">${this.state.ctlOpen ? '▾' : '▸'}</span><span>Controls</span></span>
            <span class="mc-fold-sum">Log · Sched · Assign · World</span>
          </button>
          <div class="mc-ctl${this.state.ctlOpen ? '' : ' hidden'}">
            <button class="btn sm mc-chatbtn${this.state.chatOpen ? ' on' : ''}" data-mc="chat-t" aria-pressed="${this.state.chatOpen}">Chat</button>
            <button class="btn sm" data-mc="log">Terminal log</button><button class="btn sm" data-mc="sched">Scheduler</button>
            <button class="btn sm" data-mc="assign">Assignments</button><button class="btn sm mc-accent" data-mc="build">Expand world</button>
          </div>
        </section>
        <section class="mc-sec mc-chat-sec${this.state.chatOpen ? '' : ' is-collapsed'}"><div class="mc-sech mc-chath">
          <button type="button" class="mc-fold-btn mc-chat-fold" data-mc="chat-t" aria-expanded="${this.state.chatOpen}" aria-label="Toggle chat"><span class="mc-chev" aria-hidden="true">${this.state.chatOpen ? '▾' : '▸'}</span><span>Talk to</span></button>
          <select data-mc-agent aria-label="Talk to"></select><button class="icon-btn" data-mc="newchat" title="New chat">＋</button>
          <button type="button" class="mc-pick-btn${this.state.pickOpen ? ' on' : ''}" data-mc="pick-t" aria-expanded="${this.state.pickOpen}" aria-label="Toggle chat picker and options" title="Show or hide chat picker and options"><span class="mc-chev" aria-hidden="true">${this.state.pickOpen ? '▾' : '▸'}</span><span>Opts</span></button></div>
          <div class="mc-pick${this.state.pickOpen ? '' : ' hidden'}">
            <select data-mc-chat aria-label="Chat to show"></select><button class="icon-btn" data-act="chat-more" data-mc-more title="Project, artifacts, share, delete" aria-label="Chat options">⋯</button>
            <select data-mc-sub class="hidden" aria-label="Conversations between agents in this chat"></select>
            <label class="mc-chk mc-follow" title="Jump to whatever conversation is happening, between any agents, and keep up with it"><input type="checkbox" data-mc-follow${this.state.follow ? ' checked' : ''}> Follow along</label>
            <select data-model class="hidden" aria-label="Model for this chat"></select>
            <button class="btn sm ai-auto hidden" data-act="autonomy" title="How much SYSOPS asks you before it acts on the home PC"></button>
          </div>
          <div class="mc-chatbody">
            <div class="ai-msgs mc-msgs"></div>
            <div class="mc-subview hidden" tabindex="0"></div>
            <button type="button" class="talk-jump mc-subjump hidden" data-mc="sub-latest">↓ Jump to latest</button>
            <div class="mc-comp"><div class="ai-att"></div><div class="ai-comp-row"><label class="icon-btn ai-attach" data-act="attach" title="Add a picture (FLIGHT can see)" aria-label="Add a picture">＋<input type="file" accept="image/*" tabindex="-1" aria-hidden="true"></label>
              <textarea rows="1" placeholder="Brief the Flight Director…"></textarea>
              <button class="btn primary" data-mc="send">Send</button><button class="btn hidden" data-act="stop">Stop</button></div></div>
          </div></section>
      </aside>
      <button class="mc-expand${this.state.sidebar ? ' hidden' : ''}" data-mc="side" title="Show the command panel">⇤</button>
    </div>`;
    const root = body.querySelector('.mc');
    root.addEventListener('click', (e) => this.click(e));
    root.addEventListener('keydown', (e) => { if (e.target.matches('.mc-comp textarea') && e.key === 'Enter' && !e.shiftKey && !e.isComposing && !matchMedia('(pointer: coarse)').matches) { e.preventDefault(); this.send(); } });
    root.addEventListener('input', (e) => { if (e.target.matches('.mc-comp textarea')) this.ai.grow(e.target); });
    root.addEventListener('change', (e) => {
      const t = e.target;
      if (t.matches('[data-mc-agent]')) { this.state.agent = t.value; this.save(); this.manualPick(); this.openChat(); }
      if (t.matches('[data-mc-chat]') && t.value) { this.manualPick(); this.showChat(t.value); }
      if (t.matches('[data-mc-sub]')) { this.manualPick(); this.showSub(t.value || null); }
      if (t.matches('[data-mc-follow]')) { this.state.follow = t.checked; this.save(); if (t.checked) { this.paintChatView(); this.latest(); } }
    });
    const jump = root.querySelector('.mc-subjump');
    followScroll(root.querySelector('.mc-subview'), (pinned) => jump.classList.toggle('hidden', pinned || !this.sub));
    const foot = root.querySelector('.mc-talk-f');
    followScroll(root.querySelector('.mc-talk-b'), (pinned) => foot.classList.toggle('hidden', pinned));
    root.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.mc-dlg-bubble')) { e.preventDefault(); e.target.click(); } });
    // the dialogue bubbles and the open conversation can be dragged out of the way; the spot is remembered on this device
    this._makeDraggable(root.querySelector('.mc-dlg'), (e) => e.pointerType !== 'touch' || !!e.target.closest('.mc-dlg-head'), 'dlgPos');
    this._makeDraggable(root.querySelector('.mc-talk'), (e) => !!e.target.closest('.mc-talk-h') && !e.target.closest('button'), 'talkPos');
    this.canvas = root.querySelector('canvas');
    this.setupCanvas();
    if (this.talk) this.openTalk(this.talk.id);
    this.fillAgents(); this.restoreChat(); this.paintSide(); this.paintHud(); this.paintApproval();
    this.start();
  }
  start() {
    this.visible = true;
    clearInterval(this._poll); this._poll = setInterval(() => this.poll(), 3000); this.poll();
    clearInterval(this._tick); this._tick = setInterval(() => { this.paintApproval(); this.paintChatView(); }, 1000);
    cancelAnimationFrame(this._raf); const loop = () => { if (!this.visible) return; this.draw(); this._raf = requestAnimationFrame(loop); }; loop();
  }
  stop() { this.visible = false; clearInterval(this._poll); clearInterval(this._tick); cancelAnimationFrame(this._raf); }
  async poll() {
    if (!this.visible) return;
    try { this.tel = await this.ai.api('/api/telemetry'); this.telErr = ''; } catch (e) { this.telErr = e.message; }
    try { const d = await this.ai.api('/api/dialogues'); this.dialogues = d.dialogues || []; } catch (e) { this.dialogues = []; }
    if (!this.telErr) this.noteActivity(this.view()); // never from stale telemetry, or a link would stay lit while offline
    this.paintHud(); this.paintSide(); this.paintDialogues(); this.fetchTalk(); this.fetchSub();
    // Business pipeline revamp Phase 6: remove this.registry.refresh() (old Think Farm modal). The new Business Building UI (mountBusiness) self-polls via setInterval.
  }

  // ------------------------------------------------------------ HUD
  paintHud() {
    const b = this.body; if (!b?.isConnected) return;
    const tel = this.view();
    const v = b.querySelector('.mc-v'), res = b.querySelector('.mc-res'), live = b.querySelector('.mc-live'), cliff = b.querySelector('.mc-cliff');
    if (tel) {
      const max = (tel.carveoutMB || 65358) * 1.05, budget = tel.pools?.gpu || 60000;
      res.style.width = `${Math.min(100, (tel.reservedMB / max) * 100)}%`;
      res.classList.toggle('over', tel.reservedMB > budget);
      const ded = tel.gpu?.dedicatedMB;
      live.style.left = `${Math.min(100, ((ded || 0) / max) * 100)}%`; live.classList.toggle('hidden', ded == null);
      cliff.style.left = `${((tel.carveoutMB || 65358) / max) * 100}%`;
      v.textContent = `${GB(tel.reservedMB)} / ${GB(budget)} GB`;
      v.title = ded != null ? `Reserved by the router: ${GB(tel.reservedMB)} GB. Sitting in fast memory right now: ${GB(ded)} GB (Windows pages idle models out; they come back on first use). Held by model processes in all: ${GB(tel.gpu.committedMB || 0)} GB.` : '';
    }
    const net = b.querySelector('.mc-net');
    const ok = this.ai.conn === 'ok' && !this.telErr;
    net.className = `mc-pill mc-net ${ok ? (tel?.serverUp ? 'ok' : 'warn') : 'bad'}`;
    net.textContent = ok ? (tel?.serverUp ? '● Tailscale · gateway' : '● Gateway · models off') : '● No link';
    net.title = ok ? 'Reaching the home PC privately over Tailscale; the gateway checked your Google sign-in.' : (this.telErr || this.ai.conn || '');
    const who = b.querySelector('.mc-who'); const me = this.ai.me;
    who.textContent = me?.name ? `◉ ${me.name.split(' ')[0]}` : '◉ signed in'; who.title = 'Signed in with Google; the gateway lets in the household\'s two accounts.';
    const al = b.querySelector('.mc-alert'); const sp = this.spill(tel);
    al.classList.toggle('hidden', !sp);
    if (sp) al.innerHTML = `⚠ ${esc(sp)} <button class="linkbtn" data-mc="unload-pick">Unload model</button> <button class="linkbtn" data-mc="flush">Flush VRAM</button>`;
    b.querySelector('[data-mc=demo]').classList.toggle('on', !!this.sim);
  }
  spill(tel) {
    if (!tel) return '';
    const s = (tel.guard || []).filter((g) => g.kind === 'spill').pop();
    if (s) return `Slow memory: ${s.text.split(':')[0]} spilled out of fast VRAM`;
    if (tel.gpu?.dedicatedMB > (tel.carveoutMB || 65358) - 400) return `Fast VRAM is full (${GB(tel.gpu.dedicatedMB)} GB); models may run ~2.5× slower`;
    return '';
  }

  // ------------------------------------------------------------ sidebar
  fillAgents() {
    const sel = this.body.querySelector('[data-mc-agent]'); if (!sel) return;
    const opts = this.consoles().filter((c) => c.chat && !c.partner).map((c) => `<option value="${esc(c.id)}">${esc(c.title)} · ${esc(c.name)}</option>`);
    sel.innerHTML = opts.join('');
    sel.value = this.con(this.state.agent)?.chat ? this.state.agent : 'flight';
    if (sel.value !== this.state.agent) this.state.agent = sel.value; // keep state and the dropdown in step so the chat that opens matches the chosen console
  }
  paintAgentNote() {
    const ta = this.body?.querySelector('.mc-comp textarea'); const c = this.con(this.state.agent); if (!ta || !c) return;
    const chat = this.ai.chat();
    ta.placeholder = chat && !chat.mission ? 'Reply in this chat…' : c.id === 'flight' ? 'Brief the Flight Director…' : `Message ${c.title}…`;
  }
  openChat(fresh) { // show the chosen console's most recent Mission chat, or an empty one (fresh: always start a new chat)
    const latest = fresh ? null : this.ai.chats.find((x) => x.mission === this.state.agent); // chats are newest-first
    if (latest) return this.showChat(latest.id);
    this.ai.chatId = null; this.sub = null; this.fresh = true;
    this.paintMain();
  }
  // after a (re)draw: keep what was open; otherwise the conversation happening now, else the most recent one
  restoreChat() {
    if (this.fresh && !this.ai.chat()) { this.paintMain(); return; }
    const busy = this.ai.busy && this.ai.chats.find((c) => c.id === this.ai.busy.chatId);
    const c = this.ai.chat() || busy || this.newestChat();
    const sub = this.sub;
    if (c) { this.showChat(c.id); this.sub = sub; } else this.paintMain();
    this.paintChatView();
  }
  newestChat() { return this.ai.chats.reduce((a, b) => (!a || (b.updated || 0) > (a.updated || 0) ? b : a), null); }
  chatGone() { this.sub = null; const c = this.newestChat(); if (c) this.showChat(c.id); else this.paintMain(); }
  // open any chat in the panel; it is also the chat the composer sends to
  showChat(id) {
    const ai = this.ai;
    if (ai.busy && !ai.busy.mine && ai.busy.chatId !== id) ai.detach();
    ai.chatId = id; this.sub = null; this.fresh = false;
    const c = ai.chat();
    if (c?.mission && this.con(c.mission)?.chat && this.state.agent !== c.mission) { this.state.agent = c.mission; this.save(); }
    this.paintMain(); ai.resumeLive();
  }
  paintMain() {
    if (!this.body?.querySelector('.mc-msgs')) return;
    const ai = this.ai; const now = ai.chat();
    const s = this.body.querySelector('[data-mc-agent]'); if (s) s.value = this.con(this.state.agent)?.chat ? this.state.agent : 'flight';
    ai.paintMsgs(false, true); ai.paintAttach(); this.paintBusy(); this.paintAgentNote();
    // a chat with a plain model (not a console) keeps its model picker
    const plain = !!now && !now.mission;
    this.body.querySelector('.mc-pick [data-model]').classList.toggle('hidden', !plain);
    if (plain) ai.fillModelSelect();
    ai.paintAutonomy();
    if (!now) this.body.querySelector('.mc-msgs').innerHTML = '<div class="ai-hello"><div class="big">🛰</div><p>Mission Control is live. Brief FLIGHT here, or click any console in the room.</p></div>';
    this.paintPicker(); this.paintSubView();
  }
  // show one agent conversation in the panel (null: back to the chat itself)
  showSub(id, auto) { // auto: Follow along opened it, so Follow along closes it when it ends
    this.sub = id ? { id, remote: null, auto: !!auto } : null;
    this.paintPicker(); this.paintSubView(); this.paintAgentNote();
    if (this.sub) this.fetchSub(); else this.latest();
  }
  latest() {
    if (this.sub) this.body?.querySelector('.mc-subview')?._toBottom?.();
    else this.ai.toBottom(this.body?.querySelector('.mc-msgs'));
  }
  // picking something yourself while another conversation is running would be undone at once, so it ends Follow along
  manualPick() {
    if (!this.state.follow || !this.liveTarget()) return;
    this.state.follow = false; this.save();
    const box = this.body?.querySelector('[data-mc-follow]'); if (box) box.checked = false;
  }
  // what is happening right now: an agent-to-agent conversation first, else a chat that is being answered
  liveTarget() {
    const ai = this.ai;
    const busy = ai.busy && ai.chats.find((c) => c.id === ai.busy.chatId);
    const active = (this.dialogues || []).filter((d) => d.active).map((d) => d.id);
    const step = busy && [...(ai.busy.reply.parts || [])].reverse().find((p) => p.t === 'tool' && p.conversation && p.state === 'running');
    if (step) active.unshift(step.conversation);
    const sub = active.includes(this.sub?.id) ? this.sub.id : active[0]; // stay on the one being shown while it runs
    const owner = sub && ai.chats.find((c) => subchats(c).some((s) => s.id === sub));
    const chat = owner || busy || ai.chats.find((c) => c.messages.at(-1)?.live && Date.now() - c.updated < 3_600_000);
    return sub || chat ? { chat, sub } : null;
  }
  followLive() {
    // never move the chat out from under a message being typed
    if (this.body.querySelector('.mc-comp textarea')?.value.trim() || this.ai.attach.length) return;
    const t = this.liveTarget();
    if (!t) { if (this.sub?.auto) this.showSub(null); return; } // it finished: back to the chat, where the answer is
    if (t.chat && t.chat.id !== this.ai.chatId) this.showChat(t.chat.id);
    if ((t.sub || null) !== (this.sub?.id || null)) this.showSub(t.sub || null, true);
  }
  paintChatView() {
    if (!this.visible || !this.state.chatOpen || !this.body?.querySelector('.mc-pick')) return;
    // nothing open yet (chats just arrived from the home PC): show the latest
    if (!this.ai.chat() && !this.fresh && this.ai.chats.length) this.showChat(this.newestChat().id);
    if (this.state.follow) this.followLive();
    this.paintPicker(); this.paintSubView();
  }
  // the two dropdowns: every chat, and the agent conversations inside the open one
  paintPicker() {
    const chatSel = this.body?.querySelector('[data-mc-chat]'); if (!chatSel) return;
    const cur = this.ai.chat();
    const fill = (sel, opts, want) => {
      const html = opts.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('');
      // not rebuilt while someone has it open, unless the thing to show isn't listed yet
      if (html !== sel._html && (document.activeElement !== sel || ![...sel.options].some((o) => o.value === want))) { sel.innerHTML = html; sel._html = html; }
      if (sel.value !== want) sel.value = want;
    };
    const chats = [...this.ai.chats].sort((a, b) => (b.updated || 0) - (a.updated || 0));
    fill(chatSel, [...(cur ? [] : [['', chats.length ? 'New chat (not sent yet)' : 'No chats yet']]),
      ...chats.map((c) => [c.id, `${c.messages.at(-1)?.live || this.ai.busy?.chatId === c.id ? '● ' : ''}${c.local ? '🔒 ' : ''}${c.title || 'New chat'} · ${talkDate(c.updated)}`])], cur?.id || '');
    const more = this.body.querySelector('[data-mc-more]'); more.dataset.id = cur?.id || ''; more.disabled = !cur;
    const subs = subchats(cur); const listed = new Set(subs.map((s) => s.id));
    const live = new Set((this.dialogues || []).filter((d) => d.active).map((d) => d.id));
    const opts = subs.map((s) => [s.id, `${live.has(s.id) ? '● ' : '↳ '}${s.title} · ${s.messages.length} msg`]);
    // conversations running now that no saved chat has yet (just started, or a scheduled run)
    for (const d of this.dialogues || []) if (d.active && !listed.has(d.id)) { listed.add(d.id); opts.push([d.id, `● Live: ${d.fromTitle || d.from} ↔ ${d.toTitle || d.to}`]); }
    if (this.sub && !listed.has(this.sub.id)) opts.push([this.sub.id, 'Agent conversation']);
    const subSel = this.body.querySelector('[data-mc-sub]');
    subSel.classList.toggle('hidden', !opts.length);
    fill(subSel, [['', `Main chat${subs.length ? ` (${subs.length} agent conversation${subs.length === 1 ? '' : 's'} below)` : ''}`], ...opts], this.sub?.id || '');
  }
  paintSubView() {
    const view = this.body?.querySelector('.mc-subview'); if (!view) return;
    const msgs = this.body.querySelector('.mc-msgs');
    view.classList.toggle('hidden', !this.sub); msgs.classList.toggle('hidden', !!this.sub);
    if (!this.sub) { this.body.querySelector('.mc-subjump').classList.add('hidden'); view.dataset.id = ''; return; }
    const opened = view.dataset.id !== this.sub.id;
    if (opened) { view.innerHTML = ''; view.dataset.id = this.sub.id; }
    paintTurns(view, this.talkData(this.sub, this.ai.md).htmls);
    if (opened) view._toBottom();
  }
  async fetchSub() {
    const s = this.sub; if (!s) return;
    try { s.remote = (await this.ai.api(`/api/dialogues?id=${encodeURIComponent(s.id)}`)).dialogue; } catch { /* the saved copy shows */ }
    if (this.sub === s) this.paintSubView();
  }
  paintBusy() {
    const busy = !!this.ai.busy;
    this.body?.querySelector('[data-mc=send]')?.classList.toggle('hidden', busy && this.ai.busy.chatId === this.ai.chatId);
    this.body?.querySelector('.mc-comp [data-act=stop]')?.classList.toggle('hidden', !(busy && this.ai.busy.chatId === this.ai.chatId));
  }
  async send() {
    const ai = this.ai;
    if (ai.busy) return toast('Wait for the current answer, or press Stop');
    const ta = this.body.querySelector('.mc-comp textarea'); const text = ta.value.trim(); if (!text && !ai.attach.length) return;
    const c = this.con(this.state.agent) || this.con('flight');
    const model = this.chatModel(c); if (!model && !(ai.chat() && !ai.chat().mission)) return toast(`${c.title} has no model to answer with`, 'err');
    // the chat on screen is the one that gets the message; a plain-model chat carries on with its own model
    let chat = ai.chat(); const plain = !!chat && !chat.mission;
    if (!plain && chat?.mission !== c.id) { chat = { id: uid(), title: '', model, mission: c.id, messages: [], updated: Date.now(), share: true, by: ai.me?.name || '' }; ai.chats.unshift(chat); ai.chatId = chat.id; }
    chat.model = plain ? this.body.querySelector('.mc-pick [data-model]').value || chat.model : model;
    chat.messages.push({ role: 'user', content: text, ...(ai.attach.length ? { images: ai.attach } : {}), at: Date.now(), ...(ai.me?.name ? { by: ai.me.name } : {}) });
    if (!chat.title) chat.title = `${c.title}: ${(text || 'Picture').replace(/\s+/g, ' ').slice(0, 50)}`;
    ta.value = ''; ai.grow(ta); ai.attach = []; ai.paintAttach();
    this.sub = null; this.fresh = false; this.paintSubView();
    this.pushHistory(`YOU → ${plain ? chat.title : c.title}`, text);
    const p = ai.run(chat); this.paintBusy(); this.paintPicker(); await p; this.paintBusy(); this.paintSide();
  }
  // what changes with the crew's state: FLIGHT's roster (if its inspector is open) and the Send/Stop buttons
  paintSide() {
    this.inspectRefresh();
    this.paintBusy();
  }
  // FLIGHT's assignment roster: everyone it can talk to, what their position is, and what they're doing
  rosterHTML(tel) {
    return `<div class="mc-assignees"><div class="mc-sub">Assignment roster</div><div class="mc-roster">${this.consoles().filter((c) => c.id !== 'flight').map((c) => {
      const st = this.status(c, tel); const ms = this.modelsOf(c, tel);
      const sched = (tel?.schedules || []).filter((s) => s.console === c.id && s.active);
      const tps = ms.map((m) => this.lastTps[m.id]).find(Boolean);
      const ticker = st.detail || (tps ? `${tps} tok/s last reply` : c.speed || '');
      const under = c.reports && c.reports !== 'flight'; // a department sits indented under its manager
      return `<button class="mc-ri" data-mc="roster-pick" data-id="${esc(c.id)}"${under ? ' style="margin-left:16px"' : ''}><i class="mc-dot ${st.key}"></i><b>${under ? '↳ ' : ''}${esc(c.title)}</b><span class="mc-rs">${esc(st.label)}</span>${sched.length ? `<span class="mc-clock" title="${sched.length} scheduled task(s)">⏱</span>` : ''}<span class="mc-rpos">${esc(this.profileOf(c.id).assignment || c.role || 'No assignment yet')}</span>${ticker ? `<span class="mc-rt">${esc(ticker)}</span>` : ''}</button>`;
    }).join('')}</div></div>`;
  }
  showProfile(id) {
    const c = this.con(id); if (!c) return;
    const p = this.profileOf(c.id);
    const body = h(`<div class="form mc-profile">${PROFILE_FIELDS.map(([k, l, hint]) => `<label>${l}<textarea data-p="${k}" rows="${k === 'skills' ? 4 : 3}" placeholder="${esc(hint)}">${esc(p[k])}</textarea></label>`).join('')}
      <p class="muted sm">${esc(c.title)} is told this whenever you brief it from Mission Control (and in tasks you schedule from now on). FLIGHT also sees the crew's main assignments. Saved on this device.</p></div>`);
    const done = (msg) => { this.save(); this.inspectRefresh(true); toast(msg, 'ok'); };
    modal(`${c.title} · profile`, body, { wide: true, actions: [
      { label: 'Reset to default', action: () => { delete this.state.profiles[c.id]; done('Back to the default profile'); } },
      { label: 'Cancel' },
      { label: 'Save', primary: true, action: () => { this.state.profiles[c.id] = Object.fromEntries([...body.querySelectorAll('[data-p]')].map((x) => [x.dataset.p, x.value.trim()])); done('Profile saved'); } },
    ] });
  }

  // ------------------------------------------------------------ who is talking to whom
  // Two sources. Agent-to-agent conversations come from the gateway (/api/dialogues). SYSOPS is not an
  // agent that can be asked (the gateway treats "sysops" as FLIGHT itself): a local model reaches it by
  // running terminal steps, which never create a conversation. So those become links of their own here.
  links() {
    const talks = (this.dialogues || []).filter((d) => d.active);
    for (const [who, t] of this._term || []) {
      if (Date.now() - t.at > TERM_LINGER) { this._term.delete(who); continue; }
      const title = this.con(who)?.title || who.toUpperCase();
      talks.push({ id: `term-${who}`, from: who, to: 'sysops', fromTitle: title, toTitle: 'SYSOPS', active: true, terminal: true,
        log: [{ who, title, text: `${t.waiting ? 'Waiting for Allow: ' : ''}${t.text}`, at: t.at }] });
    }
    return talks.slice(0, 6);
  }
  noteTerminal(who, text, waiting) {
    (this._term ??= new Map()).set(who, { at: Date.now(), text: String(text || 'running a terminal step').slice(0, 600), waiting: !!waiting });
  }
  noteActivity(tel) {
    for (const a of tel?.activity || []) {
      if (a.console !== 'sysops') continue;
      // an asked agent's job names it in `to`; a person's own chat is known by its model
      this.noteTerminal(this._localAgent(a.kind === 'ask' ? a.to : a.model) || 'flight', a.detail, a.waiting);
    }
  }
  // the home-PC console behind an agent id or model id; null for cloud agents
  _localAgent(id) {
    if (!id) return null;
    const c = CREW.find((x) => x.alias && x.chat && (x.id === (OLD_IDS[id] || id) || x.alias.includes(id) || this.modelsOf(x).some((m) => m.id === id)));
    return c?.id || null;
  }

  // ------------------------------------------------------------ dialogue bubbles
  paintDialogues() {
    const el = this.body?.querySelector('.mc-dlg'); if (!el) return;
    const ds = this.links();
    if (!ds.length) { el.classList.add('hidden'); el.innerHTML = ''; this._dlgHTML = ''; return; }
    el.classList.remove('hidden');
    const html = ds.map((d, i) => {
      const last = d.log?.[d.log.length - 1] || {}; // a conversation with nothing logged yet still shows
      const from = this._resolveAgent(d.from); const to = this._resolveAgent(d.to);
      const fromName = from?.title || d.fromTitle || String(d.from || '').toUpperCase().slice(0, 12);
      const toName = to?.title || d.toTitle || String(d.to || '').toUpperCase().slice(0, 12);
      const isQuestion = /(\?|ask|question|need|can you|could you|please|help|review)/i.test(last.text || '');
      const emoji = isQuestion ? '❓' : '💬';
      const text = String(last.text || '…').slice(0, 120);
      return `<div class="mc-dlg-bubble" data-mc="dlg" data-id="${esc(d.id)}" data-idx="${i}" role="button" tabindex="0" aria-label="Read the conversation between ${esc(fromName)} and ${esc(toName)}">
        <div class="mc-dlg-head"><span class="mc-dlg-from">${esc(fromName)}</span><span class="mc-dlg-arrow">→</span><span class="mc-dlg-to">${esc(toName)}</span><span class="mc-dlg-emoji">${emoji}</span></div>
        <div class="mc-dlg-text">${esc(text)}</div>
        <div class="mc-dlg-meta">${d.terminal ? 'terminal' : `${d.turns || 0} turn${(d.turns || 0) === 1 ? '' : 's'}`}</div>
      </div>`;
    }).join('');
    // only redrawn when it changed, so a tap isn't lost to a repaint
    if (html !== this._dlgHTML || !el.firstChild) { el.innerHTML = html; this._dlgHTML = html; }
    this._applyPos(el, 'dlgPos'); // after the bubbles exist, so the saved spot sizes against the real strip
  }

  // Dragging for the dialogue strip and the conversation popup: a press that moves more than a few pixels
  // drags the panel; a plain press stays a click/tap. The spot is kept as a fraction of the free space,
  // so it survives resizes, and re-clamped into view on the next render.
  _makeDraggable(el, isHandle, key) {
    if (!el) return;
    el.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (!isHandle(e)) return;
      const world = el.parentElement; if (!world) return;
      if (e.pointerType === 'mouse') e.preventDefault();
      const r0 = el.getBoundingClientRect(), w0 = world.getBoundingClientRect();
      const sx = e.clientX, sy = e.clientY, ox = r0.left - w0.left, oy = r0.top - w0.top;
      const pid = e.pointerId; let moved = false;
      const move = (ev) => {
        if (ev.pointerId !== pid) return;
        const dx = ev.clientX - sx, dy = ev.clientY - sy;
        if (!moved) {
          if (Math.hypot(dx, dy) < 6) return;
          moved = true; try { el.setPointerCapture(pid); } catch { /* old browser */ } el.classList.add('dragging');
          // a strip wider than the room has no free space to move in: cap it at 70% of the world;
          // then lock the size in px, since the drag releases the edge anchors that sized it
          if (el.classList.contains('mc-dlg')) el.style.maxWidth = `${Math.round(world.clientWidth * 0.7)}px`;
          if (!el.style.width && el.offsetWidth > 0 && el.offsetHeight > 0) { el.style.width = `${el.offsetWidth}px`; el.style.height = `${el.offsetHeight}px`; }
        }
        el.style.left = `${Math.round(clamp(ox + dx, 0, Math.max(0, world.clientWidth - el.offsetWidth)))}px`;
        el.style.top = `${Math.round(clamp(oy + dy, 0, Math.max(0, world.clientHeight - el.offsetHeight)))}px`;
        el.style.right = 'auto'; el.style.bottom = 'auto';
      };
      const up = (ev) => {
        if (ev.pointerId !== pid) return;
        window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
        el.classList.remove('dragging');
        if (!moved) return;
        this._dlgDragEnd = Date.now(); // the click that follows the drag must not count as "open the conversation"
        const fx = (parseFloat(el.style.left) || 0) / Math.max(1, world.clientWidth - el.offsetWidth);
        const fy = (parseFloat(el.style.top) || 0) / Math.max(1, world.clientHeight - el.offsetHeight);
        this.state[key] = { fx: clamp(fx, 0, 1), fy: clamp(fy, 0, 1) }; this.save();
      };
      window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
    });
  }
  _applyPos(el, key) {
    const p = this.state[key]; if (!el?.parentElement || !p || el.classList.contains('hidden')) return;
    const fx = Number(p.fx), fy = Number(p.fy); if (!Number.isFinite(fx) || !Number.isFinite(fy)) return;
    const world = el.parentElement;
    if (el.classList.contains('mc-dlg') && el.offsetWidth > world.clientWidth * 0.7) el.style.maxWidth = `${Math.round(world.clientWidth * 0.7)}px`;
    if (!el.style.width) { el.style.width = `${el.offsetWidth}px`; el.style.height = `${el.offsetHeight}px`; } // the saved spot releases the edge anchors that sized it
    el.style.left = `${Math.round(clamp(fx, 0, 1) * Math.max(0, world.clientWidth - el.offsetWidth))}px`;
    el.style.top = `${Math.round(clamp(fy, 0, 1) * Math.max(0, world.clientHeight - el.offsetHeight))}px`;
    el.style.right = 'auto'; el.style.bottom = 'auto';
  }

  // ------------------------------------------------------------ the conversation popup
  openTalk(id) {
    const el = this.body?.querySelector('.mc-talk'); if (!el) return;
    if (this.talk?.id !== id) this.talk = { id, remote: null };
    el.classList.remove('hidden');
    this._applyPos(el, 'talkPos');
    const box = el.querySelector('.mc-talk-b'); box.innerHTML = '';
    this.paintTalk(); box._toBottom();
    this.fetchTalk();
  }
  closeTalk() { this.talk = null; this.body?.querySelector('.mc-talk')?.classList.add('hidden'); }
  async fetchTalk() {
    const t = this.talk; if (!t) return;
    if (t.id.startsWith('term-')) return this.paintTalk(); // made on this page: the gateway has no copy
    try { t.remote = (await this.ai.api(`/api/dialogues?id=${encodeURIComponent(t.id)}`)).dialogue; } catch { /* the gateway forgot it (restart), or offline: the saved copy shows */ }
    if (this.talk === t) this.paintTalk();
  }
  // Turns come from the saved chat or from the home PC, whichever has more; the answer being written right now
  // comes from the reply this page is streaming. t: { id, remote }. Used by the popup and the side panel.
  talkData(t, format) {
    let saved = null;
    for (const c of this.ai.chats) { saved = subchats(c).find((s) => s.id === t.id); if (saved) break; }
    const r = t.remote; const live = this.links().find((d) => d.id === t.id);
    if (live?.terminal) t.link = live; // kept, so the popup still reads after the link goes dark
    const listed = live || t.link || (this.dialogues || []).find((d) => d.id === t.id);
    const from = r?.from || saved?.from || listed?.from, to = r?.to || saved?.to || listed?.to;
    const fromName = r?.fromTitle || saved?.fromName || listed?.fromTitle || String(from || '').toUpperCase();
    const toName = r?.toTitle || saved?.toName || listed?.toTitle || String(to || '').toUpperCase();
    const remote = (r?.log || listed?.log || []).map((x) => ({ who: x.who, name: x.title, text: x.text, at: x.at, error: x.error }));
    const turns = listed?.terminal ? listed.log.map((x) => ({ who: x.who, name: x.title, text: x.text, at: x.at }))
      : saved && saved.messages.length >= remote.length ? [...saved.messages] : remote;
    const step = this.ai.busy?.reply?.parts?.find((p) => p.t === 'tool' && p.conversation === t.id && p.state === 'running');
    const active = !!(step || r?.active || live?.terminal);
    if (step?.output && turns.at(-1)?.who !== to) turns.push({ who: to, name: toName, text: step.output.slice(-8000), live: true });
    const htmls = turns.map((x) => turnHTML(x, from, format));
    if (active && !turns.at(-1)?.live && turns.at(-1)?.who !== to) htmls.push(`<div class="talk-wait">${esc(toName)} is working…</div>`);
    return { title: from ? `${fromName} ↔ ${toName}` : 'Conversation', active, turns, htmls: htmls.length ? htmls : ['<div class="talk-wait">Loading…</div>'] };
  }
  paintTalk() {
    const t = this.talk; const el = this.body?.querySelector('.mc-talk'); if (!t || !el) return;
    const d = this.talkData(t);
    el.querySelector('.mc-talk-t').textContent = d.title;
    const st = el.querySelector('.mc-talk-st');
    st.textContent = d.active ? '● live' : d.turns.length ? 'finished' : ''; st.classList.toggle('live', d.active);
    paintTurns(el.querySelector('.mc-talk-b'), d.htmls);
  }
  _resolveAgent(id) {
    const mapped = OLD_IDS[id] || id;
    return this.con(mapped) || this.consoles().find((c) => c.id === mapped || c.modelId === id) || this.con(this._localAgent(id));
  }
  // where a conversation line ends for an agent: above its desk, or on its light for a specialist.
  // With no desk to point at, the middle of its room; a specialist we don't list ends at its director.
  _anchor(id) {
    const c = this._resolveAgent(id) || CREW.find((x) => x.director && String(id).startsWith(`${x.director}:`));
    if (!c) return null;
    const d = this.deskPos(c);
    if (d) return { x: d.x + DESK.w / 2, y: d.y - 10 };
    const r = this.roomRect(c.room) || ROOMS.caladan;
    return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
  }
  _dlgAnchors(d) {
    return { from: this._anchor(d.from), to: this._anchor(d.to), color: this._resolveAgent(d.from)?.color || '#e8edf2' };
  }

  // ------------------------------------------------------------ approval banner
  pending() {
    const r = this.ai.busy?.reply; const p = r?.parts?.find((x) => x.t === 'tool' && x.state === 'waiting');
    if (p) return { ...p, since: this.waitSince.get(p.id) || Date.now(), real: true };
    if (this.sim?.approval) return this.sim.approval;
    return null;
  }
  paintApproval() {
    const el = this.body?.querySelector('.mc-approve'); if (!el) return;
    const p = this.pending();
    if (!p) { el.classList.add('hidden'); el.dataset.id = ''; return; }
    const left = Math.round((p.since + 600_000 - Date.now()) / 1000);
    if (el.dataset.id !== p.id) {
      el.dataset.id = p.id;
      el.innerHTML = `<div class="mc-ah">⚠ SYSOPS REQUESTS AUTHORIZATION <span class="mc-cd"></span></div>
        <div class="mc-why">${esc((p.reasons || []).join(' · '))}</div><pre>${esc(p.input || '')}</pre>${p.cwd ? `<div class="mc-path">in ${esc(p.cwd)}</div>` : ''}
        <div class="mc-ab"><button class="btn primary" data-mc="allow" data-id="${esc(p.id)}">ALLOW</button><button class="btn" data-mc="deny" data-id="${esc(p.id)}">DENY</button>${p.real ? '' : '<span class="muted sm">Demo: nothing runs</span>'}</div>`;
    }
    el.querySelector('.mc-cd').textContent = `auto-skip in ${mmss(left)}`;
    el.classList.remove('hidden');
  }

  // ------------------------------------------------------------ clicks
  click(e) {
    const sim = e.target.closest('[data-sim]'); if (sim) return this.simulate(sim.dataset.sim);
    const t = e.target.closest('[data-mc]'); if (!t) return;
    const a = t.dataset.mc, id = t.dataset.id;
    const acts = {
      side: () => { this.state.sidebar = !this.state.sidebar; this.save(); this.body.querySelector('.mc').classList.toggle('mc-collapsed', !this.state.sidebar); this.body.querySelector('.mc-expand').classList.toggle('hidden', this.state.sidebar); this.body.querySelector('.mc-sidetoggle').textContent = this.state.sidebar ? '⇥' : '⇤'; setTimeout(() => this.resize(), 260); },
      fit: () => this.fit(),
      demo: () => { const d = this.body.querySelector('.mc-demo'); d.classList.toggle('hidden'); if (d.classList.contains('hidden')) this.simulate('stop'); },
      'ctl-t': () => {
        this.state.ctlOpen = !this.state.ctlOpen; this.save();
        const open = this.state.ctlOpen;
        this.body.querySelector('.mc-ctl-sec')?.classList.toggle('is-collapsed', !open);
        this.body.querySelector('.mc-ctl')?.classList.toggle('hidden', !open);
        t.setAttribute('aria-expanded', String(open));
        const c = t.querySelector('.mc-chev'); if (c) c.textContent = open ? '▾' : '▸';
        requestAnimationFrame(() => this.resize()); setTimeout(() => this.resize(), 260);
      },
      'pick-t': () => {
        this.state.pickOpen = !this.state.pickOpen; this.save();
        const open = this.state.pickOpen;
        this.body.querySelector('.mc-pick')?.classList.toggle('hidden', !open);
        t.classList.toggle('on', open); t.setAttribute('aria-expanded', String(open));
        const c = t.querySelector('.mc-chev'); if (c) c.textContent = open ? '▾' : '▸';
      },
      'chat-t': () => {
        this.state.chatOpen = !this.state.chatOpen; this.save();
        const open = this.state.chatOpen;
        this.body.querySelector('.mc-chat-sec')?.classList.toggle('is-collapsed', !open);
        const btn = this.body.querySelector('.mc-chatbtn');
        if (btn) { btn.classList.toggle('on', open); btn.setAttribute('aria-pressed', String(open)); }
        const fold = this.body.querySelector('.mc-chat-fold');
        if (fold) { fold.setAttribute('aria-expanded', String(open)); const c = fold.querySelector('.mc-chev'); if (c) c.textContent = open ? '▾' : '▸'; }
        if (open) { this.paintMain(); this.paintChatView(); }
        requestAnimationFrame(() => this.resize()); setTimeout(() => this.resize(), 260);
      },
      'sub-latest': () => this.latest(),
      'roster-pick': () => { // picks who "Talk to" briefs (if it can chat) and shows that console
        if (this.con(id)?.chat) { this.state.agent = id; this.save(); this.fillAgents(); this.manualPick(); this.openChat(); }
        this.inspect(id);
      },
      profile: () => this.showProfile(id),
      newchat: () => { if (!this.state.chatOpen) this.click({ target: this.body.querySelector('[data-mc=chat-t]') }); this.manualPick(); this.openChat(true); this.body.querySelector('.mc-comp textarea').focus(); },
      send: () => this.send(),
      inspect: () => this.inspect(id),
      allow: () => this.answer(id, true), deny: () => this.answer(id, false),
      log: () => this.showLog(), sched: () => this.showScheduler(), assign: () => this.showAssign(), build: () => this.showBuilder(),
      'unload-pick': () => this.unloadPick(), flush: () => this.flush(),
      'drawer-x': () => this.closeDrawer(),
      load: () => this.modelAction(id, 'load'), unload: () => this.modelAction(id, 'unload'),
      talk: () => { this.state.agent = id; this.save(); if (!this.state.sidebar) this.click({ target: this.body.querySelector('[data-mc=side]') }); if (!this.state.chatOpen) this.click({ target: this.body.querySelector('[data-mc=chat-t]') }); this.fillAgents(); this.manualPick(); this.openChat(); this.closeDrawer(); this.body.querySelector('.mc-comp textarea')?.focus(); },
      tab: () => this.ai.setTab(id),
      'sched-for': () => { this.closeDrawer(); this.showScheduler({ console: id }); },
      'edit-con': () => { this.closeDrawer(); this.showBuilder(id); },
      board: () => this.showBoard(),
      dlg: () => { if (Date.now() - (this._dlgDragEnd || 0) < 300) return; this.openTalk(id); },
      'talk-x': () => this.closeTalk(),
      'talk-latest': () => this.body.querySelector('.mc-talk-b')._toBottom(),
    };
    acts[a]?.();
  }
  async answer(id, allow) {
    if (this.sim?.approval?.id === id) { this.sim.approval = null; toast(`Demo: ${allow ? 'allowed' : 'denied'}; nothing ran`); this.paintApproval(); return; }
    await this.ai.answerTool(id, allow); this.paintApproval();
  }
  async modelAction(id, what) {
    try { await this.ai.api(`/api/models/${encodeURIComponent(id)}/${what}`, { method: 'POST' }); toast(what === 'load' ? 'Loading…' : 'Unloaded', 'ok'); } catch (e) { toast(e.message, 'err'); }
    this.poll(); setTimeout(() => this.inspectRefresh(), 600);
  }
  unloadPick() {
    const tel = this.view(); const loaded = (tel?.models || []).filter((m) => m.state === 'ready' || m.state === 'starting');
    if (!loaded.length) return toast('Nothing is loaded');
    const body = h(`<div class="mc-list">${loaded.map((m) => `<button class="btn block" data-id="${esc(m.id)}">${esc(m.name)} · ${GB(m.gpuMB)} GB</button>`).join('')}<p class="muted sm">The next request to it loads it fresh into fast memory.</p></div>`);
    const md = modal('Unload a model', body);
    body.addEventListener('click', (e) => { const b = e.target.closest('[data-id]'); if (b) { md.close(); this.modelAction(b.dataset.id, 'unload'); } });
  }
  async flush() {
    if (!(await confirmBox('Unload every model on the home PC? Anything running stops, and each model reloads on its next request (chat takes about 20–60 s).', 'Flush VRAM', true))) return;
    try { const r = await this.ai.api('/api/models/unload-all', { method: 'POST' }); toast(`Unloaded ${r.unloaded.length} model(s)`, 'ok'); } catch (e) { toast(e.message, 'err'); }
    this.poll();
  }

  // ------------------------------------------------------------ inspector drawer
  inspect(id) { this.drawerId = id; this.inspectRefresh(true); }
  closeDrawer() { this.drawerId = null; const d = this.body.querySelector('.mc-drawer'); d.classList.add('hidden'); d.classList.remove('mc-flight'); }
  inspectRefresh(force) {
    const d = this.body?.querySelector('.mc-drawer'); if (!d || !this.drawerId) return;
    if (!force && d.classList.contains('hidden')) return;
    const c = this.con(this.drawerId); if (!c) return this.closeDrawer();
    const tel = this.view(); const st = this.status(c, tel); const ms = this.modelsOf(c, tel);
    const owns = CAPS.filter(([k]) => (this.state.assign[k] || '').split(':')[0] === c.id).map(([, l]) => l);
    const sched = (tel?.schedules || []).filter((s) => s.console === c.id);
    const remote = (c.remote || []).map((id) => tel?.remote?.find((r) => r.id === id)).filter(Boolean);
    const profile = this.profileOf(c.id);
    const html = `<div class="mc-dh"><i class="mc-dot ${st.key}"></i><b>${esc(c.title)}</b><span class="muted">${esc(c.name)}</span><button class="icon-btn" data-mc="drawer-x" title="Close">✕</button></div>
      <p class="sm">${esc(c.custom ? c.prompt?.slice(0, 200) || 'Custom console' : c.role)}</p>
      ${(c.station || c.director) && st.key === 'offline' ? `<p class="sm mc-warn">${(c.provider || c.director) === 'gemini' ? (st.label === 'Sign in needed' ? 'Gemini is not signed in on the home PC. Sign in once by running agy there (Antigravity CLI) and choosing Google sign-in.' : 'Antigravity CLI is not answering on the home PC.') : 'Claude Code is not installed where the gateway expects it.'}</p>` : ''}
      <div class="mc-kv"><span>Status</span><b>${esc(st.label)}</b>${st.detail ? `<span>Now</span><b class="mc-wrap">${esc(st.detail)}</b>` : ''}
        ${c.speed ? `<span>Speed</span><b>${esc(c.speed)}</b>` : ''}
        ${ms.length ? `<span>VRAM</span><b>${ms.map((m) => `${GB(m.gpuMB)} GB`).join(' + ')}</b>` : ''}
        ${c.station ? `<span>Kind</span><b>${esc(KIND_LABEL[c.station.kind] || 'Task')}</b>${c.station.model ? `<span>Model</span><b>${c.provider === 'gemini' ? 'Gemini' : 'Claude'} ${esc(c.station.model[0].toUpperCase() + c.station.model.slice(1))}</b>` : ''}<span>Tools</span><b>${esc(c.station.work ? (this.view()?.claudeWork ? 'files and commands in the workspace; risky steps wait for Allow' : 'none for this account (no terminal access)') : c.station.images ? 'draws pictures into its own folder' : c.station.id === 'neon' ? 'none: FLIGHT/SYSOPS proxy and apply its changes' : c.provider === 'claude' ? 'web search and web pages' : 'Google Search')}</b>` : ''}
        ${c.custom ? `<span>Backed by</span><b>${esc(c.model)}</b><span>Tools</span><b>${[c.perms?.terminal && 'terminal', c.perms?.delegate && 'hand-offs'].filter(Boolean).join(', ') || 'none'}</b>` : ''}
        ${c.reports ? `<span>Reports to</span><b>${esc(this.con(c.reports)?.title || c.reports)}</b>` : ''}
        ${owns.length ? `<span>Owns</span><b>${esc(owns.join(', '))}</b>` : ''}
        ${PROFILE_FIELDS.map(([k, l]) => (profile[k] ? `<span>${k === 'assignment' ? 'Assignment' : l}</span><b class="mc-wrap mc-pre">${esc(profile[k])}</b>` : '')).join('')}</div>
      ${c.id === 'flight' ? this.rosterHTML(tel) : ''}
      ${ms.length ? `<div class="mc-models">${ms.map((m) => `<div class="mc-mrow"><i class="mc-dot ${m.state === 'ready' ? 'ready' : m.state === 'starting' ? 'swapping' : 'sleep'}"></i><span>${esc(m.name)}</span><small>${esc(m.state)}</small>${m.state === 'ready' || m.state === 'starting' ? `<button class="btn sm" data-mc="unload" data-id="${esc(m.id)}">Unload</button>` : `<button class="btn sm" data-mc="load" data-id="${esc(m.id)}">Load</button>`}</div>`).join('')}</div>` : ''}
      ${remote.length ? `<div class="mc-models">${remote.map((r) => `<div class="mc-mrow"><i class="mc-dot ${r.inFlight ? 'busy' : st.key === 'offline' ? 'offline' : 'cloud'}"></i><span>${esc(r.name)}</span><small>${r.inFlight ? `${r.inFlight} in flight` : st.key === 'offline' ? 'offline' : 'ready'}</small></div>`).join('')}</div>` : ''}
      ${sched.length ? `<div class="mc-sub">Scheduled</div>${sched.map((s) => `<div class="sm">⏱ ${esc(s.name)} · ${s.running ? 'running now' : s.nextRun && s.active ? until(s.nextRun) : 'paused'}</div>`).join('')}` : ''}
      ${c.director ? `<div class="mc-sub">Specialists</div><div class="mc-models">${this.stationConsoles(tel).filter((x) => x.provider === c.director).map((x) => { const s = this.status(x, tel); return `<button class="mc-ri" data-mc="inspect" data-id="${esc(x.id)}"><i class="mc-dot ${s.key}"></i><b>${esc(x.title)}</b><span class="mc-rs">${esc(s.label)}</span></button>`; }).join('')}</div>` : ''}
      ${c.biz && CREW.some((x) => x.reports === c.id) ? `<div class="mc-sub">Departments</div><div class="mc-models">${CREW.filter((x) => x.reports === c.id).map((x) => { const s = this.status(x, tel); return `<button class="mc-ri" data-mc="inspect" data-id="${esc(x.id)}"><i class="mc-dot ${s.key}"></i><b>${esc(x.title)}</b><span class="mc-rs">${esc(s.label)}</span></button>`; }).join('')}</div>` : ''}
      <div class="mc-dact">
        <button class="btn sm" data-mc="profile" data-id="${esc(c.id)}">Edit profile</button>
        ${c.chat && !c.partner ? `<button class="btn primary sm" data-mc="talk" data-id="${esc(c.id)}">Chat with ${esc(c.title)}</button>` : ''}
        ${c.tab ? `<button class="btn sm" data-mc="tab" data-id="${c.tab}">Open ${c.tab === 'image' ? 'Pictures' : c.tab === 'video' ? 'Video' : 'Voice'}</button>` : ''}
        ${c.terminal ? '<button class="btn sm" data-mc="log">Terminal log</button>' : ''}
        ${c.chat && !c.partner ? `<button class="btn sm" data-mc="sched-for" data-id="${esc(c.id)}">Schedule a task</button>` : ''}
        ${c.custom ? `<button class="btn sm" data-mc="edit-con" data-id="${esc(c.id)}">Edit</button>` : ''}
      </div>`;
    // redrawn only when it changed, so the 3 s poll doesn't swallow a tap or jump the roster
    if (force || d._html !== html) { const at = d.dataset.id === c.id ? d.scrollTop : 0; d.innerHTML = html; d._html = html; d.dataset.id = c.id; d.scrollTop = at; }
    d.classList.toggle('mc-flight', c.id === 'flight');
    d.classList.remove('hidden');
  }

  // ------------------------------------------------------------ Big Board
  boardContent() {
    const now = Date.now();
    if (this.sim?.board) return this.sim.board(now);
    const r = this.ai.busy?.reply; const chat = this.ai.busy && this.ai.chats.find((c) => c.id === this.ai.busy.chatId);
    const who = this.con(chat?.mission)?.title || (chat ? (this.ai.model(chat.model)?.name || chat.model) : '');
    if (r) {
      const tool = [...(r.parts || [])].reverse().find((p) => p.t === 'tool');
      if (tool && tool.state === 'waiting') return { title: `${who} ▸ AWAITING ALLOW`, lines: wrap(tool.input, 6), tone: 'warn' };
      if (tool && tool.state === 'running') {
        if (tool.to === 'agent') return { title: `${who} → ${tool.target || tool.agent}`, lines: tail(tool.output || tool.input, 6), tone: 'up' };
        if (tool.to === 'spacex') return { title: `${who} → CLAUDE FLIGHT [${tool.target || 'Claude'}]`, lines: tail(tool.output || tool.input, 6), tone: 'up' };
        if (tool.to === 'imaging') return { title: `${who} → IMAGING [${tool.target || ''}]`, lines: [...wrap(tool.input, 3), '', 'DRAWING…'], tone: 'img' };
        return { title: `SYSOPS ▶ ${String(tool.input).split('\n')[0].slice(0, 60)}`, lines: tail(tool.output || '', 6), tone: 'term', mono: true };
      }
      if (tool?.image) return { title: 'IMAGING · PICTURE READY', lines: [], image: tool.image };
      const text = r.content || r.reasoning || r.status || 'thinking…';
      return { title: `${who} ▸ ${r.content ? 'TRANSMITTING' : 'THINKING'}`, lines: tail(text, 6) };
    }
    const acts = this.view()?.activity || [];
    const vid = acts.find((a) => a.kind === 'video'); const img = acts.find((a) => a.kind === 'image'); const any = acts[0];
    if (vid) { const p = vid.progress != null ? (vid.progress <= 1 ? vid.progress * 100 : vid.progress) : null; return { title: `VIDEO · LTX-2.5 · ${vid.who}`, lines: wrap(vid.detail || '', 3), progress: p }; }
    if (img) return { title: `IMAGING · ${img.who}`, lines: [...wrap(img.detail || '', 3), '', 'DRAWING…'], tone: 'img' };
    if (any) return { title: `${(any.model || '').toUpperCase()} · ${any.who}`, lines: wrap(any.detail || `${any.kind} in progress`, 4) };
    const last = this.history.find((x) => x.image && now - x.at < 120_000);
    if (last) return { title: 'IMAGING · LATEST PICTURE', lines: [], image: last.image };
    const tel = this.view();
    return { title: 'CALADAN MISSION CONTROL', lines: ['ALL STATIONS NOMINAL', '', tel ? `VRAM RESERVED  ${GB(tel.reservedMB)} / ${GB(tel.pools?.gpu || 60000)} GB` : 'ACQUIRING SIGNAL…', new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })], tone: 'idle' };
  }
  showBoard() {
    const body = h(`<div class="mc-theater"><div class="mc-live-b"></div><div class="mc-sub">History</div><div class="mc-hist"></div></div>`);
    const paint = () => {
      const b = this.boardContent();
      body.querySelector('.mc-live-b').innerHTML = `<b>${esc(b.title)}</b>${b.image ? `<img src="${esc(b.image)}" alt="">` : `<pre>${esc(b.lines.join('\n'))}</pre>`}${b.progress != null ? `<div class="mc-prog"><i style="width:${b.progress}%"></i></div>` : ''}`;
    };
    paint();
    body.querySelector('.mc-hist').innerHTML = this.history.map((x, i) => `<details${i ? '' : ' open'}><summary><b>${esc(x.title)}</b> <span class="muted sm">${ago(x.at)}</span></summary>
      ${x.image ? `<img src="${esc(x.image)}" alt=""><a class="btn sm" download="mission-${x.at}.png" href="${esc(x.image)}">Download</a>` : ''}${x.text ? `<pre>${esc(x.text)}</pre><button class="btn sm" data-copy="${i}">Copy</button>` : ''}</details>`).join('') || '<p class="muted sm">Nothing yet this visit.</p>';
    body.addEventListener('click', (e) => { const c = e.target.closest('[data-copy]'); if (c) navigator.clipboard.writeText(this.history[+c.dataset.copy].text).then(() => toast('Copied', 'ok')); });
    const t = setInterval(() => { if (!body.isConnected) return clearInterval(t); paint(); }, 1000);
    modal('The Big Board', body, { wide: true });
  }

  // ------------------------------------------------------------ terminal log
  async showLog() {
    const body = h(`<div class="mc-log"><div class="ai-row"><input placeholder="Filter (e.g. declined, approved, Remove-Item)" class="mc-filter"><button class="btn sm" data-r>Refresh</button></div><div class="mc-logl">Loading…</div>
      <p class="muted sm">The terminal log on the home PC: every step the models ran or tried. Prompts are never logged.</p></div>`);
    let lines = [];
    const paint = () => {
      const f = body.querySelector('.mc-filter').value.toLowerCase();
      body.querySelector('.mc-logl').innerHTML = lines.filter((l) => !f || l.toLowerCase().includes(f)).reverse().map((l) => {
        const how = /\s(auto|approved|declined|handoff)\s/.exec(l)?.[1] || '';
        return `<div class="mc-ll ${how}">${esc(l)}</div>`;
      }).join('') || '<p class="muted sm">No entries.</p>';
    };
    const load = async () => { try { lines = (await this.ai.api('/api/terminal-log?lines=800')).lines; } catch (e) { lines = []; body.querySelector('.mc-logl').textContent = e.message; return; } paint(); };
    body.querySelector('.mc-filter').addEventListener('input', paint);
    body.querySelector('[data-r]').onclick = load;
    modal('Terminal log', body, { wide: true });
    load();
  }

  // ------------------------------------------------------------ scheduler
  async showScheduler(preset) {
    const body = h(`<div class="mc-sched"><div class="mc-sl">Loading…</div><div class="mc-sf"></div>
      <p class="muted sm">Tasks run on the home PC, even with every browser closed. A scheduled run can't ask you for Allow, so risky terminal steps are declined automatically.</p></div>`);
    let list = [];
    const agents = this.consoles().filter((c) => c.chat && !c.partner);
    const agentOpts = (sel) => [...agents.map((c) => [`${c.id}|${this.chatModel(c)}`, `${c.title} · ${c.name}`])]
      .map(([v, l]) => `<option value="${esc(v)}"${v === sel ? ' selected' : ''}>${esc(l)}</option>`).join('');
    const paintList = () => {
      body.querySelector('.mc-sl').innerHTML = list.length ? list.map((s) => `<div class="mc-srow">
        <div class="mc-sh"><label class="mc-sw" title="Active"><input type="checkbox" data-act-id="${s.id}"${s.active ? ' checked' : ''}></label><b>${esc(s.name)}</b>
          <span class="chip">${esc(this.con(s.console)?.title || s.agent)}</span><span class="muted sm">${s.kind === 'cron' ? `cron ${esc(s.cron)}` : `every ${s.everyMinutes} min`}</span>
          <span class="mc-sp"></span><span class="sm">${s.running ? '▶ running' : s.active && s.nextRun ? `next ${until(s.nextRun)}` : 'paused'}</span></div>
        <div class="muted sm">${s.lastRun ? `last run ${ago(s.lastRun)} · ${s.lastStatus === 'ok' ? '✓ ok' : s.lastStatus === 'error' ? '✕ error' : '…'}` : 'not run yet'}${s.terminal ? ' · terminal' : ''}</div>
        ${s.lastOutput ? `<details><summary class="sm">Last result</summary><pre>${esc(s.lastOutput)}</pre></details>` : ''}
        <div class="ai-row"><button class="btn sm" data-run="${s.id}">Run now</button><button class="btn sm" data-edit="${s.id}">Edit</button><button class="btn sm danger" data-del="${s.id}">Delete</button></div></div>`).join('') : '<p class="muted sm">No scheduled tasks yet.</p>';
    };
    const form = (s = {}) => {
      const sel = s.id ? `${s.console}|${s.agent}` : preset?.console ? agentOpts('').match(new RegExp(`value="(${preset.console}\\|[^"]+)"`))?.[1] : `flight|${this.chatModel(this.con('flight'))}`;
      body.querySelector('.mc-sf').innerHTML = `<div class="form mc-sform"><div class="mc-sub">${s.id ? 'Edit task' : 'New task'}</div>
        <label>Name<input name="name" value="${esc(s.name || '')}" placeholder="Morning briefing"></label>
        <label>Agent<select name="agent">${agentOpts(sel)}</select></label>
        <label>What to do<textarea name="prompt" rows="3" placeholder="Summarize the top news in 5 bullets and save it to briefings\\today.md">${esc(s.prompt || '')}</textarea></label>
        <div class="ai-row"><label>Repeat<select name="kind"><option value="interval"${s.kind !== 'cron' ? ' selected' : ''}>Every N minutes</option><option value="cron"${s.kind === 'cron' ? ' selected' : ''}>Cron expression</option></select></label>
          <label class="mc-every">Minutes<input name="everyMinutes" type="number" min="5" value="${s.everyMinutes || 1440}"></label>
          <label class="mc-cron">Cron<input name="cron" value="${esc(s.cron || '0 7 * * *')}" placeholder="min hour day month weekday"></label></div>
        <div class="ai-row"><label class="mc-chk"><input type="checkbox" name="terminal"${s.terminal ? ' checked' : ''}> Terminal</label><label class="mc-chk"><input type="checkbox" name="active"${s.active !== false ? ' checked' : ''}> Active</label>
          <span class="mc-sp"></span>${s.id ? '<button class="btn sm" data-cancel>Cancel</button>' : ''}<button class="btn primary sm" data-save="${esc(s.id || '')}">${s.id ? 'Save' : 'Add task'}</button></div>
        <p class="muted sm">Cron uses the home PC's clock: "0 7 * * 1-5" is 7:00 on weekdays; "*/30 * * * *" is every half hour.</p></div>`;
      const kind = body.querySelector('[name=kind]'); const sync = () => { body.querySelector('.mc-every').classList.toggle('hidden', kind.value === 'cron'); body.querySelector('.mc-cron').classList.toggle('hidden', kind.value !== 'cron'); };
      kind.onchange = sync; sync();
    };
    const load = async () => { try { list = (await this.ai.api('/api/schedules')).schedules; } catch (e) { body.querySelector('.mc-sl').textContent = e.message; return; } paintList(); };
    body.addEventListener('click', async (e) => {
      const t = e.target.closest('button'); if (!t) return;
      if (t.dataset.run) { try { await this.ai.api(`/api/schedules/${t.dataset.run}/run`, { method: 'POST' }); toast('Started', 'ok'); } catch (er) { toast(er.message, 'err'); } setTimeout(load, 800); }
      if (t.dataset.edit) form(list.find((s) => s.id === t.dataset.edit));
      if (t.hasAttribute('data-cancel')) form();
      if (t.dataset.del) { if (await confirmBox('Delete this scheduled task?', 'Delete', true)) { await this.ai.api(`/api/schedules/${t.dataset.del}`, { method: 'DELETE' }).catch((er) => toast(er.message, 'err')); load(); } }
      if (t.dataset.save !== undefined) {
        const f = (n) => body.querySelector(`[name=${n}]`);
        const [cons, agent] = f('agent').value.split('|');
        const c = this.con(cons); const extra = c ? this.extraFor({ mission: c.id, model: agent }) : null;
        try {
          await this.ai.api('/api/schedules', { method: 'POST', body: { id: t.dataset.save || undefined, name: f('name').value.trim() || 'Task', console: cons, agent, prompt: f('prompt').value, system: extra?.system || '',
            terminal: f('terminal').checked, delegate: !!extra?.body?.delegate, kind: f('kind').value, everyMinutes: +f('everyMinutes').value, cron: f('cron').value, active: f('active').checked } });
          toast('Saved', 'ok'); form(); load();
        } catch (er) { toast(er.message, 'err'); }
      }
    });
    body.addEventListener('change', async (e) => {
      const id = e.target.dataset.actId; if (!id) return;
      const s = list.find((x) => x.id === id); try { await this.ai.api('/api/schedules', { method: 'POST', body: { ...s, active: e.target.checked } }); } catch (er) { toast(er.message, 'err'); } load();
    });
    form(); modal('Scheduler', body, { wide: true }); load();
  }

  // ------------------------------------------------------------ assignments
  showAssign() {
    const owners = [['flight', 'FLIGHT · Qwen4'], ['blackops', 'BLACKOPS · abliterated'], ['imaging', 'IMAGING'], ['video', 'VIDEO'], ['comms', 'COMMS'],
      ...this.stationConsoles().map((c) => [c.id, `${c.title} · ${c.name}${c.chat ? '' : ' (offline)'}`, !c.chat]), ...this.state.consoles.map((c) => [c.id, `${c.title} · custom`])];
    const body = h(`<div class="mc-assign"><table class="mc-matrix"><thead><tr><th>Capability</th><th>Owner</th></tr></thead><tbody>
      ${CAPS.map(([k, l]) => `<tr><td>${esc(l)}</td><td><select data-cap="${k}">${owners.map(([v, n, off]) => `<option value="${esc(v)}"${this.state.assign[k] === v ? ' selected' : ''}${off && this.state.assign[k] !== v ? ' disabled' : ''}>${esc(n)}</option>`).join('')}</select></td></tr>`).join('')}
      </tbody></table>
      <div class="mc-sub">FLIGHT escalates to Claude when…</div>
      ${ESCALATE.map(([k, l]) => `<label class="mc-chk"><input type="checkbox" data-esc="${k}"${this.state.escalate.includes(k) ? ' checked' : ''}> ${esc(l)}</label>`).join('')}
      <label>Default Claude model<select data-cd><option value="sonnet"${this.state.claudeDefault === 'sonnet' ? ' selected' : ''}>Sonnet (faster)</option><option value="opus"${this.state.claudeDefault === 'opus' ? ' selected' : ''}>Opus (strongest)</option></select></label>
      <p class="muted sm">FLIGHT reads this matrix with every message you send it from Mission Control, and hands off with its tools: Claude for web and hard reasoning, Imaging for pictures. Video and speech stay in their own tabs.</p></div>`);
    modal('Assignments & routing', body, { wide: true, actions: [{ label: 'Reset' , action: () => { this.state.assign = { ...DEFAULT_ASSIGN }; this.state.escalate = ['web', 'research', 'asked']; this.state.claudeDefault = 'sonnet'; this.save(); this.fillAgents(); toast('Back to defaults', 'ok'); } }, { label: 'Save', primary: true, action: () => {
      body.querySelectorAll('[data-cap]').forEach((s) => { this.state.assign[s.dataset.cap] = s.value; });
      this.state.escalate = [...body.querySelectorAll('[data-esc]:checked')].map((x) => x.dataset.esc);
      this.state.claudeDefault = body.querySelector('[data-cd]').value; this.save(); this.fillAgents(); this.paintSide(); toast('Saved', 'ok');
    } }] });
  }

  // ------------------------------------------------------------ world builder
  async showBuilder(editId) {
    const local = (this.ai.models || []).filter((m) => m.provider === 'local' && m.kind === 'chat');
    const backing = [...local.map((m) => [m.id, `${m.name} (home PC)`]), ['claude-sonnet', 'Claude Sonnet 5.5 (cloud)'], ['claude-opus', 'Claude Opus 5.5 (cloud)']];
    const term = this.ai.me?.terminal || [];
    const ed = editId ? this.state.consoles.find((c) => c.id === editId) : null;
    const body = h(`<div class="mc-build">
      <div class="mc-sub">Rooms</div><div class="mc-rooms"></div>
      <div class="ai-row"><input data-rn placeholder="New room name, e.g. Research Lab"><input type="color" data-rc value="#3a7bd5" title="Room colour"><button class="btn sm" data-addroom>Add room</button></div>
      <div class="mc-sub">${ed ? `Edit console ${esc(ed.title)}` : 'Add a console'}</div>
      <div class="form">
        <div class="ai-row"><label>Room<select data-f="room"></select></label><label>Console title<input data-f="title" maxlength="14" placeholder="RESEARCH" value="${esc(ed?.title || '')}"></label><label>Agent name<input data-f="name" placeholder="Archivist" value="${esc(ed?.name || '')}"></label></div>
        <div class="ai-row"><label>Backing model<select data-f="model">${backing.map(([v, l]) => `<option value="${esc(v)}"${ed?.model === v ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></label><label>Colour<input type="color" data-f="color" value="${esc(ed?.color || '#7cc4ff')}"></label></div>
        <label>Skills / system prompt<textarea data-f="prompt" rows="4" placeholder="You are a careful researcher. Always cite sources…">${esc(ed?.prompt || '')}</textarea></label>
        <div class="ai-row"><label class="mc-chk"><input type="checkbox" data-f="terminal"${ed?.perms?.terminal ? ' checked' : ''}> Terminal (home-PC models only)</label><label class="mc-chk"><input type="checkbox" data-f="delegate"${ed?.perms?.delegate ? ' checked' : ''}> Hand-offs to Claude and Imaging</label></div>
        <div class="ai-row">${ed ? '<button class="btn sm danger" data-delcon>Delete console</button>' : ''}<span class="mc-sp"></span><button class="btn primary sm" data-savecon>${ed ? 'Save console' : 'Add console'}</button></div>
        <p class="muted sm">Terminal and hand-offs work only with the home-PC models your account may use (${esc(term.filter((x) => !x.startsWith('local-')).join(', ') || 'none')}).</p>
      </div>
      <div class="mc-sub">Backup</div><div class="ai-row"><button class="btn sm" data-export>Export JSON</button><button class="btn sm" data-import>Import JSON…</button></div>
      <p class="muted sm">Rooms, consoles and routing are shared: every device in the household sees the same. Export keeps a copy as a file.</p></div>`);
    const paintRooms = () => {
      body.querySelector('.mc-rooms').innerHTML = this.state.rooms.map((r) => `<div class="mc-room"><i style="background:${esc(r.color)}"></i><b>${esc(r.name)}</b><span class="muted sm">${this.state.consoles.filter((c) => c.room === r.id).length} console(s)</span><span class="mc-sp"></span><button class="btn sm danger" data-delroom="${r.id}">Remove</button></div>`).join('') || '<p class="muted sm">Only the built-in rooms so far. Add one to give new consoles a home.</p>';
      body.querySelector('[data-f=room]').innerHTML = this.state.rooms.map((r) => `<option value="${r.id}"${ed?.room === r.id ? ' selected' : ''}>${esc(r.name)}</option>`).join('') || '<option value="">Add a room first</option>';
    };
    paintRooms();
    const md = modal(ed ? 'Edit console' : 'Expand the world', body, { wide: true });
    body.addEventListener('click', async (e) => {
      const t = e.target.closest('button'); if (!t) return;
      if (t.hasAttribute('data-addroom')) {
        const name = body.querySelector('[data-rn]').value.trim(); if (!name) return toast('Name the room first');
        this.state.rooms.push({ id: `room-${uid()}`, name: name.slice(0, 32), color: body.querySelector('[data-rc]').value }); this.save(); body.querySelector('[data-rn]').value = ''; paintRooms(); this.fitSoon();
      }
      if (t.dataset.delroom) {
        const n = this.state.consoles.filter((c) => c.room === t.dataset.delroom).length;
        if (!(await confirmBox(`Remove this room${n ? ` and its ${n} console(s)` : ''}?`, 'Remove', true))) return;
        this.state.rooms = this.state.rooms.filter((r) => r.id !== t.dataset.delroom); this.state.consoles = this.state.consoles.filter((c) => c.room !== t.dataset.delroom); this.save(); paintRooms(); this.fillAgents(); this.paintSide();
      }
      if (t.hasAttribute('data-savecon')) {
        const f = (n) => body.querySelector(`[data-f=${n}]`);
        const room = f('room').value; if (!room) return toast('Add a room first', 'warn');
        const title = f('title').value.trim().toUpperCase(); if (!title) return toast('Give the console a title');
        if (!ed && this.state.consoles.filter((c) => c.room === room).length >= 6) return toast('That room is full (6 consoles); add another room', 'warn');
        const c = ed || { id: `con-${uid()}` };
        Object.assign(c, { room, title: title.slice(0, 14), name: f('name').value.trim() || title, model: f('model').value, color: f('color').value, prompt: f('prompt').value.trim(), perms: { terminal: f('terminal').checked, delegate: f('delegate').checked } });
        if (!ed) this.state.consoles.push(c);
        this.save(); this.fillAgents(); this.paintSide(); toast(ed ? 'Saved' : `${c.title} is on the floor`, 'ok'); md.close(); this.fitSoon();
      }
      if (t.hasAttribute('data-delcon')) { if (await confirmBox(`Delete ${ed.title}?`, 'Delete', true)) { this.state.consoles = this.state.consoles.filter((c) => c.id !== ed.id); this.save(); this.fillAgents(); this.paintSide(); md.close(); } }
      if (t.hasAttribute('data-export')) {
        const blob = new Blob([JSON.stringify({ hearthMission: 1, rooms: this.state.rooms, consoles: this.state.consoles, assign: this.state.assign, escalate: this.state.escalate, claudeDefault: this.state.claudeDefault }, null, 2)], { type: 'application/json' });
        const a = h(`<a download="hearth-mission.json" href="${URL.createObjectURL(blob)}"></a>`); document.body.append(a); a.click(); a.remove();
      }
      if (t.hasAttribute('data-import')) {
        const i = h('<input type="file" accept="application/json,.json" style="position:fixed;left:-999px">'); document.body.append(i);
        i.onchange = async () => {
          const file = i.files[0]; i.remove(); if (!file) return;
          try {
            const j = JSON.parse(await file.text()); if (!j.hearthMission) throw new Error('not a Mission Control export');
            Object.assign(this.state, { rooms: j.rooms || [], consoles: j.consoles || [], assign: { ...DEFAULT_ASSIGN, ...(j.assign || {}) }, escalate: j.escalate || this.state.escalate, claudeDefault: j.claudeDefault || 'sonnet' });
            this.save(); paintRooms(); this.fillAgents(); this.paintSide(); this.fitSoon(); toast('Imported', 'ok');
          } catch (er) { toast(`Couldn't import: ${er.message}`, 'err'); }
        };
        i.click();
      }
    });
  }

  // ------------------------------------------------------------ demo scenarios (visual only; nothing real runs)
  simulate(kind) {
    if (kind === 'stop') { this.sim = null; this.paintHud(); this.paintSide(); this.paintApproval(); return; }
    const t0 = Date.now(); const base = () => this.tel || fakeTel();
    const clone = (o) => JSON.parse(JSON.stringify(o));
    const setModel = (tel, alias, state) => { for (const m of tel.models) if (m.aliases?.includes(alias)) m.state = state; };
    const reserved = (tel) => { tel.reservedMB = tel.models.filter((m) => m.state === 'ready' || m.state === 'starting').reduce((s, m) => s + m.gpuMB, 0); return tel; };
    const script = {
      coding: {
        tel: () => { const t = clone(base()); setModel(t, 'local-best', 'ready'); t.activity = [{ id: 'd1', kind: 'chat', model: 'qwen4-35b-a3b', who: 'Demo', detail: 'thinking' }, { id: 'd2', kind: 'chat', model: 'qwen4-35b-a3b', console: 'sysops', who: 'Demo', detail: 'node --test' }]; return reserved(t); },
        board: (now) => { const out = ['PS workspace\\wordcount> node --test', '✔ counts words in a simple sentence (0.8ms)', '✔ counts lines (0.2ms)', '✔ handles empty files (0.1ms)', '✔ ignores repeated spaces (0.1ms)', 'ℹ tests 6  ℹ pass 6  ℹ fail 0']; return { title: 'SYSOPS ▶ node --test', lines: out.slice(0, 1 + Math.floor((now - t0) / 900) % (out.length + 3)), tone: 'term', mono: true }; },
      },
      swap: {
        tel: () => { const t = clone(base()); const s = (Date.now() - t0) / 1000; if (s >= 3) for (const m of t.models) m.state = 'stopped'; else setModel(t, 'local-best', 'ready'); setModel(t, 'local-video', s < 3 ? 'stopped' : s < 9 ? 'starting' : 'ready'); t.activity = s > 9 ? [{ id: 'd3', kind: 'video', model: 'local-video', who: 'Demo', detail: 'a red lighthouse at dusk, waves', progress: Math.min(0.99, (s - 9) / 20) }] : []; return reserved(t); },
        board: (now) => { const s = (now - t0) / 1000; return s < 3 ? { title: 'VIDEO · REQUEST RECEIVED', lines: ['LTX-2.5 needs 49 GB', 'evicting FLIGHT (Qwen4, 39 GB)…'] } : s < 9 ? { title: 'VIDEO · LOADING LTX-2.5', lines: ['FLIGHT unloaded (swapping)', 'reading 22B weights from disk…'], progress: ((s - 3) / 6) * 100 } : { title: 'VIDEO · LTX-2.5 · RENDERING', lines: ['a red lighthouse at dusk, waves'], progress: Math.min(99, ((s - 9) / 20) * 100) }; },
      },
      spacex: {
        tel: () => { const t = clone(base()); t.activity = [{ id: 'd4', kind: 'chat', model: 'qwen4-35b-a3b', who: 'Demo', detail: 'handed to Claude Opus 5.5' }, { id: 'd5', kind: 'handoff', model: 'claude-opus', who: 'Demo', detail: 'research' }]; for (const r of t.remote || []) if (r.id === 'claude-opus') r.inFlight = 1; return t; },
        board: (now) => { const txt = 'Searching the web… reading 4 sources… The three most-cited home battery systems this year are compared below by usable capacity, warranty and price per kWh.'; return { title: 'FLIGHT → CLAUDE FLIGHT [Claude Opus 5.5]', lines: wrap(txt.slice(0, Math.floor((now - t0) / 40)), 6), tone: 'up' }; },
      },
      spill: { tel: () => { const t = clone(base()); t.gpu = { ...(t.gpu || {}), dedicatedMB: 65800, sharedMB: 9100, committedMB: 74000 }; t.guard = [{ at: Date.now(), kind: 'spill', text: 'qwen4-35b-a3b: generating with only 71% of its 38.5 GB in dedicated GPU memory; will reload it when idle' }]; t.reservedMB = 74000; return t; } },
      approve: { tel: () => base(), approval: { id: 'demo-approval', since: Date.now(), input: 'Remove-Item -Recurse .\\old-build', cwd: 'workspace\\wordcount', reasons: ['deletes files'], real: false } },
    }[kind];
    this.sim = { kind, tel: script.tel, board: script.board, approval: script.approval || null };
    clearTimeout(this._simEnd); this._simEnd = setTimeout(() => { if (this.sim?.kind === kind) this.simulate('stop'); }, 45_000);
    this.paintHud(); this.paintSide(); this.paintApproval();
  }

  // ------------------------------------------------------------ canvas: camera
  setupCanvas() {
    const cv = this.canvas; const ptrs = new Map(); let drag = null, pinch = null, moved = false;
    this.resize(); new ResizeObserver(() => this.resize()).observe(cv.parentElement);
    const world = (cx, cy) => ({ x: (cx - this.cam.x) / this.cam.z, y: (cy - this.cam.y) / this.cam.z });
    cv.addEventListener('pointerdown', (e) => {
      cv.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, { x: e.offsetX, y: e.offsetY }); moved = false;
      if (ptrs.size === 1) drag = { x: e.offsetX, y: e.offsetY, cx: this.cam.x, cy: this.cam.y };
      if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), z: this.cam.z, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, cx: this.cam.x, cy: this.cam.y }; drag = null; }
    });
    cv.addEventListener('pointermove', (e) => {
      if (!ptrs.has(e.pointerId)) { this.hover(world(e.offsetX, e.offsetY), e); return; }
      ptrs.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
      if (pinch && ptrs.size === 2) { const [a, b] = [...ptrs.values()]; const z = clamp(pinch.z * Math.hypot(a.x - b.x, a.y - b.y) / pinch.d, 0.4, 5); this.zoomAt(pinch.mx, pinch.my, z, pinch); moved = true; }
      else if (drag) { const dx = e.offsetX - drag.x, dy = e.offsetY - drag.y; if (Math.abs(dx) + Math.abs(dy) > 4) moved = true; this.cam.x = drag.cx + dx; this.cam.y = drag.cy + dy; }
    });
    const up = (e) => {
      ptrs.delete(e.pointerId);
      if (!ptrs.size) { if (!moved && drag) this.tap(world(e.offsetX, e.offsetY)); drag = null; pinch = null; }
    };
    cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
    cv.addEventListener('pointerleave', () => { this.body.querySelector('.mc-tip').classList.add('hidden'); cv.style.cursor = ''; });
    cv.addEventListener('wheel', (e) => { e.preventDefault(); this.zoomAt(e.offsetX, e.offsetY, clamp(this.cam.z * Math.exp(-e.deltaY * 0.0015), 0.4, 5)); }, { passive: false });
  }
  // zoom keeping the world point under (sx, sy) still; a pinch zooms around its starting midpoint
  zoomAt(sx, sy, z, pinch) {
    const o = pinch ? { x: pinch.cx, y: pinch.cy, z: pinch.z } : this.cam;
    const wx = (sx - o.x) / o.z, wy = (sy - o.y) / o.z;
    this.cam.z = z; this.cam.x = sx - wx * z; this.cam.y = sy - wy * z;
  }
  bounds() {
    const biz = bizBounds(); // Caladan and the Business Building side by side; custom rooms extend the world below
    let x2 = biz.x + biz.w, y2 = Math.max(ROOMS.caladan.h + 8, biz.y + biz.h);
    this.state.rooms.forEach((r) => { const rr = this.roomRect(r.id); x2 = Math.max(x2, rr.x + rr.w + 8); y2 = Math.max(y2, rr.y + rr.h + 8); });
    return { x: -8, y: -8, w: x2 + 8, h: y2 + 8 };
  }
  fit() {
    const cv = this.canvas; if (!cv) return; const W = cv.clientWidth, H = cv.clientHeight; if (!W || !H) return;
    const b = this.bounds(); const z = clamp(Math.min(W / b.w, H / b.h), 0.3, 4);
    this.cam = { z, x: (W - b.w * z) / 2 - b.x * z, y: (H - b.h * z) / 2 - b.y * z, fitted: true };
  }
  fitSoon() { setTimeout(() => this.fit(), 50); }
  resize() {
    const cv = this.canvas; if (!cv?.isConnected) return; const r = cv.parentElement.getBoundingClientRect(); const dpr = window.devicePixelRatio || 1;
    cv.width = Math.max(1, Math.round(r.width * dpr)); cv.height = Math.max(1, Math.round(r.height * dpr)); cv.style.width = `${r.width}px`; cv.style.height = `${r.height}px`;
    if (!this.cam.fitted || this._lastW !== Math.round(r.width)) this.fit(); this._lastW = Math.round(r.width);
    // keep a dragged dialogue strip / conversation popup inside the (possibly smaller) world
    this._applyPos(this.body?.querySelector('.mc-dlg'), 'dlgPos');
    this._applyPos(this.body?.querySelector('.mc-talk'), 'talkPos');
  }
  // what is under a world point
  hit(p) {
    for (const provider of Object.keys(PARTNER)) for (const q of this.pipLayout(provider)) {
      if (inR(p, { x: q.x - q.g / 2, y: q.y - q.g / 2, w: q.s + q.g, h: q.s + q.g })) return { kind: 'console', id: q.c.id };
    }
    for (const c of this.consoles()) {
      if (c.station) continue;
      const d = this.deskPos(c); if (!d) continue;
      const r = c.elevated ? { x: d.x - 34, y: d.y - 32, w: 148, h: 156 } : { x: d.x - 6, y: d.y - 26, w: DESK.w + 12, h: 102 };
      if (inR(p, r)) return { kind: 'console', id: c.id };
    }
    if (inR(p, BOARD)) return { kind: 'board' };
    if (inR(p, CORE)) return { kind: 'core' };
    return bizHit(p.x, p.y); // Phase 6: bizHit now takes (x,y) only, no registry
  }
  tap(p) {
    const t = this.hit(p); if (!t) return;
    if (t.kind === 'console') this.inspect(t.id);
    else if (t.kind === 'board') this.showBoard();
    else if (t.kind === 'core') this.coreInfo();
    else if (t.kind === 'biz-station') showStation(t.id, null); // Phase 6: showStation now takes (id, gateway) but gateway is optional
  }
  hover(p, e) {
    const t = this.hit(p); const tip = this.body.querySelector('.mc-tip');
    this.canvas.style.cursor = t ? 'pointer' : 'grab';
    if (!t) { tip.classList.add('hidden'); return; }
    const tel = this.view();
    const text = t.tip ? t.tip : t.kind === 'console' ?(() => { const c = this.con(t.id); const s = this.status(c, tel); return `${c.title} · ${s.label}${s.detail ? `\n${s.detail}` : ''}`; })()
      : t.kind === 'board' ? 'The Big Board: click to expand' : tel ? `VRAM core: ${GB(tel.reservedMB)} of ${GB(tel.pools?.gpu || 60000)} GB reserved${tel.gpu ? `, ${GB(tel.gpu.dedicatedMB)} GB in fast memory now` : ''}` : 'VRAM core';
    tip.textContent = text; tip.style.left = `${e.offsetX + 14}px`; tip.style.top = `${e.offsetY + 10}px`; tip.classList.remove('hidden');
  }
  coreInfo() {
    const tel = this.view(); if (!tel) return;
    const loaded = tel.models.filter((m) => m.state === 'ready' || m.state === 'starting');
    const body = h(`<div><div class="mc-kv"><span>Router budget</span><b>${GB(tel.pools?.gpu || 60000)} GB</b><span>Reserved now</span><b>${GB(tel.reservedMB)} GB</b>
      <span>Fast-memory edge</span><b>${GB(tel.carveoutMB)} GB</b>${tel.gpu ? `<span>In fast memory now</span><b>${GB(tel.gpu.dedicatedMB)} GB</b><span>Held by models (all pools)</span><b>${GB(tel.gpu.committedMB || 0)} GB</b><span>In shared (slow) memory</span><b>${GB(tel.gpu.sharedMB)} GB</b>` : ''}</div>
      <div class="mc-sub">Loaded</div>${loaded.map((m) => `<div class="sm">${esc(m.name)} · ${GB(m.gpuMB)} GB · ${esc(m.state)}</div>`).join('') || '<p class="muted sm">Nothing loaded.</p>'}
      <p class="muted sm">Windows pages idle models out of fast memory and brings them back on first use, so "in fast memory now" drops when nothing is running. The tray app's guard reloads any model it catches running from slow memory.</p></div>`);
    modal('VRAM power core', body, { actions: [{ label: 'Unload a model', action: () => { this.unloadPick(); } }, { label: 'Flush VRAM', danger: true, action: () => { this.flush(); } }] });
  }

  // ------------------------------------------------------------ canvas: drawing
  draw() {
    const cv = this.canvas; if (!cv?.isConnected) return this.stop();
    const ctx = cv.getContext('2d'); const dpr = window.devicePixelRatio || 1; const now = performance.now(); const f = Math.floor(now / 250);
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = '#05070c'; ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.setTransform(this.cam.z * dpr, 0, 0, this.cam.z * dpr, this.cam.x * dpr, this.cam.y * dpr);
    ctx.imageSmoothingEnabled = false;
    starfield(ctx, this.bounds(), now);
    const tel = this.view();
    const ui = { fs: clamp(7.4 / this.cam.z, 8, 13.5), ss: clamp(6.4 / this.cam.z, 6.5, 11.5) }; // labels keep a readable size on screen
    const kit = { px, spr, label, roomArt, room };
    const stations = this.stationConsoles();
    const bayBusy = (p) => stations.some((c) => c.provider === p && ['busy', 'waiting'].includes(this.status(c, tel).key));
    const spaceBusy = bayBusy('claude'), geminiOn = this.partnerState('gemini', tel) === 'ready';
    // uplinks: short feeds from outside the shell, north for Claude and south for Gemini
    conduit(ctx, [[DISH.x, -16], [DISH.x, 0]], spaceBusy, '#e8edf2', now, this.partnerState('claude', tel) !== 'ready');
    conduit(ctx, [[ORBIT.x, 496], [ORBIT.x, 480]], geminiOn && bayBusy('gemini'), '#4da3ff', now, !geminiOn);
    const cy = this.customTop() - 30;
    this.state.rooms.forEach((r) => { const rr = this.roomRect(r.id); const busy = this.consoles().some((c) => c.room === r.id && this.status(c, tel).key === 'busy'); conduit(ctx, [[320, 480], [320, cy], [rr.x + rr.w / 2, cy], [rr.x + rr.w / 2, rr.y]], busy, r.color || '#7cc4ff', now); });
    // rooms: the shell (Caladan), the media wing inside it, and any custom rooms
    const art = artReady();
    for (const id of ['caladan', 'media', ...this.state.rooms.map((r) => r.id)]) (art ? roomArt : room)(ctx, this.roomRect(id));
    // Phase 6: drawBusiness no longer takes reg or version
      drawBusiness(ctx, kit, { now, ss: ui.ss, art });
    drawWalkway(ctx, kit, ui.ss, now); // joins the two buildings
    // the wing's walls get a trim edge, and a doorway through the west one
    const wing = ROOMS.media; ctx.strokeStyle = wing.trim; ctx.lineWidth = 1.5; ctx.strokeRect(wing.x - 4, wing.y - 4, wing.w + 8, wing.h + 8);
    px(ctx, WING_DOOR.x - 8, WING_DOOR.y - 24, 16, 48, '#2a3045'); // the opening, with a post at each end
    for (const jy of [-27, 23]) { px(ctx, WING_DOOR.x - 8, WING_DOOR.y + jy, 16, 4, wing.trim); }
    // the door itself: upright, camera-facing (like the airlock), sized to cover the opening in the west wall
    spr(ctx, 'props', 'door_new', WING_DOOR.x - 24, WING_DOOR.y - 24, 48) || spr(ctx, 'props', 'door', WING_DOOR.x - 19, WING_DOOR.y - 24, 37) || px(ctx, WING_DOOR.x - 8, WING_DOOR.y - 20, 16, 40, '#59627a');
    // facilities along the south side: charging pad, airlock, coffee machine
    spr(ctx, 'facilities', 'charge_pad', CHARGING.x, CHARGING.y, 42) || px(ctx, CHARGING.x, CHARGING.y, 42, 26, '#1a2a3a');
    spr(ctx, 'facilities', 'airlock', AIRLOCK.x, AIRLOCK.y, 50) || px(ctx, AIRLOCK.x, AIRLOCK.y, 50, 42, '#2b3550');
    spr(ctx, 'facilities', 'coffee', COFFEE.x, COFFEE.y, 42) || px(ctx, COFFEE.x, COFFEE.y, 42, 26, '#3a2a1a');
    // caladan furniture
    const lead = CREW.find((c) => c.elevated); platform(ctx, lead.x - 34, lead.y - 8, 148, 126); // FLIGHT's raised dais
    if (art) { decor(ctx); spr(ctx, 'props', 'crate', 450, 434, 28); spr(ctx, 'props', 'fern', 594, 424, 30); }
    bigBoard(ctx, BOARD, this.boardContent(), now, art, ui.ss);
    powerCore(ctx, CORE, tel, this.spill(tel), now, art, ui.ss);
    dish(ctx, DISH.x, DISH.y, now, spaceBusy, art); orbit(ctx, ORBIT.x, ORBIT.y, now, geminiOn, art);
    // consoles
    for (const c of this.consoles()) {
      if (c.station) continue;
      const d = this.deskPos(c); if (!d) continue;
      const st = this.status(c, tel);
      const sched = (tel?.schedules || []).some((s) => s.console === c.id && s.active && (s.running || (s.nextRun && s.nextRun - Date.now() < 10 * 60_000)));
      const away = art ? this.wanderStep(c, st, d, now) : null; // idle agents get up and wander
      if (away) (this._drawAway ??= []).push([c, away]); // wanderers draw after the desks, below
      (art ? consoleArt : consoleSprite)(ctx, d.x, d.y, c, st, f, now, sched, 1, ui, !!away);
    }
    if (this._drawAway) { for (const [c, away] of this._drawAway) this.drawWanderer(ctx, c, away, now, f); this._drawAway = null; }
    // the specialists: one status light each, under their director
    for (const provider of Object.keys(PARTNER)) for (const q of this.pipLayout(provider, stations)) pip(ctx, q, this.status(q.c, tel).key, now);
    // dialogue connection lines between talking agents
    this.drawDialogueLines(ctx, now);
    // room titles last, so they sit above everything
    const title = (x, y, text, color) => (art ? label(ctx, x, y, text, color, ui.ss) : label(ctx, x, y, text, '#9fb3d9', ui.ss, true));
    title(8, 8, ROOMS.caladan.name, ROOMS.caladan.trim);
    ctx.font = `bold ${ui.ss}px ui-monospace, "Cascadia Mono", Consolas, monospace`;
    title(wing.x + (wing.w - ctx.measureText(wing.name).width) / 2, wing.y + 8, wing.name, wing.trim);
    for (const r of this.state.rooms.map((x) => this.roomRect(x.id))) title(r.x + 12, r.y + 6, r.name, r.trim);
  }
  // every pair gets the same treatment, in the asker's color: a glow at both ends, a dashed arc and a packet
  drawDialogueLines(ctx, now) {
    for (const { from: a, to: b, color } of this.links().map((d) => this._dlgAnchors(d))) {
      if (!a || !b) continue; // an agent we can't place: its bubble still shows
      const mx = (a.x + b.x) / 2, my = Math.min(a.y, b.y) - 30;
      const arc = () => { ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.quadraticCurveTo(mx, my, b.x, b.y); ctx.stroke(); };
      ctx.save();
      for (const p of [a, b]) {
        const g = ctx.createRadialGradient(p.x, p.y, 1, p.x, p.y, 18); g.addColorStop(0, color); g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = 0.4 + 0.2 * Math.sin(now / 180);
        ctx.fillStyle = g; ctx.fillRect(p.x - 18, p.y - 18, 36, 36);
      }
      ctx.restore();
      ctx.lineWidth = 5; ctx.strokeStyle = `${color}33`; arc(); // soft glow under the line
      ctx.lineWidth = 1.5; ctx.strokeStyle = `${color}cc`;
      ctx.setLineDash([4, 4]); ctx.lineDashOffset = -now / 60; arc();
      ctx.setLineDash([]);
      // traveling packet
      const t = (now % 2000) / 2000, t2 = 1 - t;
      const bx = t2 * t2 * a.x + 2 * t2 * t * mx + t * t * b.x;
      const by = t2 * t2 * a.y + 2 * t2 * t * my + t * t * b.y;
      px(ctx, bx - 2, by - 2, 4, 4, color);
      px(ctx, bx - 1, by - 1, 2, 2, '#fff');
    }
  }
}

// ------------------------------------------------------------------ routes around furniture
// every leg is horizontal or vertical, so a leg is blocked when its line crosses a rect's inside
function clearPath(pts, blocks) {
  return pts.slice(1).every(([x, y], i) => {
    const [px0, py0] = pts[i];
    return !blocks.some((b) => Math.max(x, px0) > b.x1 && Math.min(x, px0) < b.x2 && Math.max(y, py0) > b.y1 && Math.min(y, py0) < b.y2);
  });
}
// Not a full pathfinder: one corner (longer axis first), else two corners along a lane that runs past a
// piece of furniture, else two such hops through a lane crossing. Returns the points to walk to, or null.
function findRoute(from, to, { floor, blocks }) {
  const lanes = (lo, hi, a, b) => [...new Set([lo, hi, ...blocks.flatMap((k) => [k[a], k[b]])])].filter((v) => v >= lo && v <= hi);
  const xs = lanes(floor.x1, floor.x2, 'x1', 'x2'), ys = lanes(floor.y1, floor.y2, 'y1', 'y2');
  const length = (pts) => pts.slice(1).reduce((n, [x, y], i) => n + Math.abs(x - pts[i][0]) + Math.abs(y - pts[i][1]), 0);
  const hop = (a, b) => {
    const wide = Math.abs(b[0] - a[0]) >= Math.abs(b[1] - a[1]);
    const corners = wide ? [[b[0], a[1]], [a[0], b[1]]] : [[a[0], b[1]], [b[0], a[1]]];
    for (const k of corners) if (clearPath([a, k, b], blocks)) return [a, k, b];
    let best = null, short = Infinity;
    for (const p of [...ys.map((y) => [a, [a[0], y], [b[0], y], b]), ...xs.map((x) => [a, [x, a[1]], [x, b[1]], b])]) {
      const n = length(p);
      if (n < short && clearPath(p, blocks)) { best = p; short = n; }
    }
    return best;
  };
  const direct = hop(from, to);
  if (direct) return direct.slice(1);
  const via = xs.flatMap((x) => ys.map((y) => [x, y])).sort((p, q) => length([from, p, to]) - length([from, q, to]));
  for (const p of via) {
    const first = hop(from, p); const second = first && hop(p, to);
    if (second) return [...first.slice(1), ...second.slice(1)];
  }
  return null;
}

// ------------------------------------------------------------------ pixel drawing helpers
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const inR = (p, r) => p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;
function shade2(hex) { const n = parseInt(hex.slice(1), 16); const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255; const m = (k) => `rgb(${Math.round(r * k)},${Math.round(g * k)},${Math.round(b * k)})`; return [m(0.32), m(0.38)]; }
// the first or last n lines of a text for the Big Board; the board wraps them to its own width when it draws
function wrap(text, n) { return String(text || '').replace(/\r/g, '').split('\n').slice(0, n).map((s) => s.slice(0, 600)); }
function tail(text, n) { const all = String(text || '').replace(/\r/g, '').split('\n'); while (all.length && !all[all.length - 1].trim()) all.pop(); const out = all.slice(-n).map((s) => s.slice(-600)); out.end = true; return out; } // end: keep the newest
// break one line to a pixel width, between words where possible, inside them (URLs, hashes) where not
function wrapPx(ctx, text, maxW) {
  const out = []; let line = '';
  for (const word of String(text).replace(/\t/g, '  ').split(/(\s+)/)) {
    if (!word) continue;
    if (ctx.measureText(line + word).width <= maxW) { line += word; continue; }
    const space = !word.trim();
    if (line.trim()) out.push(line.trimEnd());
    line = space ? '' : word;
    while (ctx.measureText(line).width > maxW) {
      const chars = Array.from(line); let lo = 1, hi = chars.length - 1;
      while (lo < hi) { const mid = Math.ceil((lo + hi) / 2); if (ctx.measureText(chars.slice(0, mid).join('')).width <= maxW) lo = mid; else hi = mid - 1; }
      out.push(chars.slice(0, lo).join('')); line = chars.slice(lo).join('');
    }
  }
  out.push(line.trimEnd());
  return out;
}
function ellipsize(ctx, text, maxW, always = false) {
  const chars = Array.from(String(text));
  if (!always && ctx.measureText(text).width <= maxW) return String(text);
  while (chars.length && ctx.measureText(`${chars.join('')}…`).width > maxW) chars.pop();
  return `${chars.join('')}…`;
}
// at most `max` lines that fit the board, marked with … where text was left out
function fitLines(ctx, lines, maxW, max) {
  const key = `${ctx.font}|${maxW}|${max}|${lines.end ? 1 : 0}|${lines.join('\n')}`;
  if (fitLines.key === key) return fitLines.out; // the board is redrawn every frame
  const all = lines.flatMap((l) => wrapPx(ctx, l, maxW));
  let out = all;
  if (all.length > max) {
    out = lines.end ? all.slice(-max) : all.slice(0, max);
    if (!lines.end) out[max - 1] = ellipsize(ctx, out[max - 1], maxW, true);
  }
  fitLines.key = key; fitLines.out = out;
  return out;
}
function px(ctx, x, y, w, h, c) { ctx.fillStyle = c; ctx.fillRect(Math.round(x), Math.round(y), w, h); }
function starfield(ctx, b, now) {
  for (let i = 0; i < 120; i++) { const x = (i * 97) % b.w + b.x, y = (i * 61) % b.h + b.y; const tw = (Math.sin(now / 700 + i) + 1) / 2; px(ctx, x, y, 1, 1, `rgba(180,200,255,${0.15 + tw * 0.35})`); }
}
function room(ctx, r) {
  for (let y = r.y; y < r.y + r.h; y += T) for (let x = r.x; x < r.x + r.w; x += T) px(ctx, x, y, Math.min(T, r.x + r.w - x), Math.min(T, r.y + r.h - y), ((x - r.x) / T + (y - r.y) / T) % 2 ? r.floor[0] : r.floor[1]);
  px(ctx, r.x - 6, r.y - 6, r.w + 12, 6, r.wall); px(ctx, r.x - 6, r.y + r.h, r.w + 12, 6, r.wall); px(ctx, r.x - 6, r.y, 6, r.h, r.wall); px(ctx, r.x + r.w, r.y, 6, r.h, r.wall);
  px(ctx, r.x, r.y, r.w, 2, r.trim); px(ctx, r.x - 6, r.y - 6, r.w + 12, 1, 'rgba(255,255,255,.08)');
}
function platform(ctx, x, y, w, h) { px(ctx, x, y, w, h, '#28324c'); px(ctx, x, y, w, 2, '#3b4870'); px(ctx, x, y + h - 3, w, 3, '#141a29'); for (let i = 0; i < w; i += 8) px(ctx, x + i, y + h - 6, 4, 1, '#f2c14e55'); }
function label(ctx, x, y, text, color, size = 6, plain = false, sub = '') {
  ctx.font = `bold ${size}px ui-monospace, "Cascadia Mono", Consolas, monospace`; ctx.textBaseline = 'top';
  const w = Math.ceil(ctx.measureText(text).width);
  if (!plain) { px(ctx, x - 3, y - 2, w + 6, size + 4, 'rgba(6,9,16,.88)'); px(ctx, x - 3, y - 2, 2, size + 4, color); }
  ctx.fillStyle = plain ? color : '#eef3ff'; ctx.fillText(text, x, y);
  if (sub) { ctx.font = `${size - 1}px ui-monospace, Consolas, monospace`; ctx.fillStyle = '#9fb0cc'; ctx.fillText(sub, x, y + size + 3); }
  return w;
}
function conduit(ctx, pts, active, color, now, off = false) {
  ctx.lineWidth = 4; ctx.strokeStyle = off ? '#1a1f2a' : '#202a3d'; ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.stroke();
  ctx.lineWidth = 1.5; ctx.strokeStyle = off ? '#2a2f3a' : active ? color : `${color}55`; ctx.setLineDash(active ? [4, 4] : [2, 6]); ctx.lineDashOffset = -now / (active ? 40 : 120); ctx.stroke(); ctx.setLineDash([]);
  if (active) { // packets
    const segs = []; let total = 0; for (let i = 1; i < pts.length; i++) { const l = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); segs.push(l); total += l; }
    for (let k = 0; k < 3; k++) { let d = ((now / 12 + k * total / 3) % total); for (let i = 0; i < segs.length; i++) { if (d <= segs[i]) { const t = d / segs[i]; const x = pts[i][0] + (pts[i + 1][0] - pts[i][0]) * t, y = pts[i][1] + (pts[i + 1][1] - pts[i][1]) * t; px(ctx, x - 2, y - 2, 4, 4, color); px(ctx, x - 1, y - 1, 2, 2, '#fff'); break; } d -= segs[i]; } }
  }
}
function bigBoard(ctx, b, c, now, art, ss = 6) {
  if (art) { // brass frame with rivets, matching the sprite furniture
    px(ctx, b.x - 9, b.y - 9, b.w + 18, b.h + 18, '#1b1410'); px(ctx, b.x - 8, b.y - 8, b.w + 16, b.h + 16, '#8a6634');
    px(ctx, b.x - 8, b.y - 8, b.w + 16, 2, '#d9b36a'); px(ctx, b.x - 8, b.y - 8, 2, b.h + 16, '#c39a52'); px(ctx, b.x - 8, b.y + b.h + 6, b.w + 16, 2, '#4a3418'); px(ctx, b.x + b.w + 6, b.y - 8, 2, b.h + 16, '#5a4020');
    px(ctx, b.x - 2, b.y - 2, b.w + 4, b.h + 4, '#2a2f3d');
    for (const [rx, ry] of [[b.x - 6, b.y - 6], [b.x + b.w + 3, b.y - 6], [b.x - 6, b.y + b.h + 3], [b.x + b.w + 3, b.y + b.h + 3], [b.x + b.w / 2 - 1, b.y - 6], [b.x + b.w / 2 - 1, b.y + b.h + 3]]) { px(ctx, rx, ry, 3, 3, '#f0d79a'); px(ctx, rx + 1, ry + 1, 2, 2, '#6b4c22'); }
  } else { px(ctx, b.x - 6, b.y - 6, b.w + 12, b.h + 12, '#3a4257'); px(ctx, b.x - 6, b.y - 6, b.w + 12, 2, '#59627a'); px(ctx, b.x - 6, b.y + b.h + 4, b.w + 12, 2, '#1d2230'); }
  px(ctx, b.x, b.y, b.w, b.h, '#04101a');
  ctx.save(); ctx.beginPath(); ctx.rect(b.x, b.y, b.w, b.h); ctx.clip(); // nothing is ever drawn past the screen
  const tone = { warn: '#ffb648', up: '#e8edf2', img: '#ff9ccc', term: '#7cffb2', idle: '#7cc4ff' }[c.tone] || '#7cffb2';
  if (c.image) {
    let im = bigBoard.cache; // one decoded picture, reused across frames
    if (!im || im.src !== c.image) { im = new Image(); im.src = c.image; bigBoard.cache = im; }
    if (im.complete && im.naturalWidth) { const s = Math.min((b.w - 8) / im.naturalWidth, (b.h - 18) / im.naturalHeight); const w = im.naturalWidth * s, h = im.naturalHeight * s; ctx.imageSmoothingEnabled = true; ctx.drawImage(im, b.x + (b.w - w) / 2, b.y + 14 + (b.h - 18 - h) / 2, w, h); ctx.imageSmoothingEnabled = false; }
  }
  ctx.font = 'bold 9px ui-monospace, Consolas, monospace'; ctx.textBaseline = 'top'; ctx.fillStyle = tone;
  ctx.fillText(ellipsize(ctx, String(c.title || '').replace(/\s+/g, ' ').slice(0, 200), b.w - 18), b.x + 5, b.y + 4); // room for the cursor
  px(ctx, b.x + 4, b.y + 15, b.w - 8, 1, `${tone}44`);
  ctx.font = '8px ui-monospace, Consolas, monospace'; ctx.fillStyle = c.tone === 'idle' ? '#9fd3ff' : '#cfe9dc';
  fitLines(ctx, c.lines || [], b.w - 10, c.progress != null ? 6 : 7).forEach((l, i) => ctx.fillText(l, b.x + 5, b.y + 20 + i * 10));
  if (c.progress != null) { px(ctx, b.x + 5, b.y + b.h - 10, b.w - 10, 5, '#10283a'); px(ctx, b.x + 5, b.y + b.h - 10, Math.round((b.w - 10) * clamp(c.progress, 0, 100) / 100), 5, tone); }
  if (Math.floor(now / 500) % 2) px(ctx, b.x + b.w - 9, b.y + 5, 3, 5, tone); // cursor blink
  for (let y = b.y; y < b.y + b.h; y += 3) px(ctx, b.x, y, b.w, 1, 'rgba(0,0,0,.18)'); // scanlines
  ctx.restore();
  const name = 'THE BIG BOARD'; ctx.font = `bold ${ss}px ui-monospace, "Cascadia Mono", Consolas, monospace`;
  const nx = b.x + (b.w - ctx.measureText(name).width) / 2;
  if (art) label(ctx, nx, b.y + b.h + 12, name, '#d9b36a', ss);
  else label(ctx, nx, b.y + b.h + 10, name, '#7cc4ff', ss, true);
}
function powerCore(ctx, r, tel, spill, now, art, ss = 6) {
  // The crystal only: the numbers live in the VRAM bar in the top HUD (.mc-vram), so a second
  // gauge under the crystal was redundant and ate the left column (Paul, 2026-12-09).
  const budget = tel?.pools?.gpu || 60000; const res = tel?.reservedMB || 0;
  if (art) {
    const hot = spill || res > budget; const pulse = Math.sin(now / (hot ? 140 : 600));
    spr(ctx, 'props', hot ? 'core_hot' : 'core', r.x, r.y, r.w);
    ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = 0.18 + 0.12 * pulse;
    const g = ctx.createRadialGradient(r.x + r.w / 2, r.y + 46, 2, r.x + r.w / 2, r.y + 46, 34); g.addColorStop(0, hot ? '#ff5040' : '#5fd0ff'); g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g; ctx.fillRect(r.x - 10, r.y + 6, r.w + 20, 80); ctx.restore();
  } else {
    // fallback while the atlas loads: a small reactor box with status lights, no gauge
    px(ctx, r.x, r.y, r.w, 46, '#151b28'); px(ctx, r.x, r.y, r.w, 2, '#3a4766'); px(ctx, r.x + 2, r.y + 42, r.w - 4, 3, '#0b0f17');
    for (let i = 0; i < 4; i++) { px(ctx, r.x + 6, r.y + 10 + i * 9, 10, 5, '#232c40'); px(ctx, r.x + 8, r.y + 11 + i * 9, 2, 2, (Math.floor(now / 300) + i) % 4 ? '#43d17a' : '#1d3b2a'); }
    px(ctx, r.x + 24, r.y + 10, r.w - 30, 26, '#0a0e16');
    const pct = clamp(res / (((tel?.carveoutMB) || 65358) * 1.05), 0, 1); const fh = Math.round(22 * pct);
    px(ctx, r.x + 26, r.y + 34 - fh, r.w - 34, fh, spill ? (Math.floor(now / 300) % 2 ? '#ff4d4d' : '#ffb648') : res > budget ? '#ffb648' : '#43d17a');
  }
  if (spill) { ctx.fillStyle = `rgba(255,77,77,${0.15 + 0.15 * Math.sin(now / 150)})`; ctx.fillRect(r.x - 4, r.y - 4, r.w + 8, r.h + 8); }
  label(ctx, r.x, r.y - ss - 4, 'VRAM CORE', spill ? '#ff4d4d' : '#43d17a', ss);
}
function dish(ctx, x, y, now, active, art) {
  if (art) {
    spr(ctx, 'props', 'dish', x - 22, y - 26, 44);
    if (active) for (let i = 0; i < 3; i++) { const r = ((now / 40 + i * 12) % 36); ctx.strokeStyle = `rgba(232,237,242,${1 - r / 36})`; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(x - 4, y - 14, r, Math.PI * 1.1, Math.PI * 1.9); ctx.stroke(); }
    return;
  }
  px(ctx, x - 2, y + 8, 4, 14, '#59606b'); px(ctx, x - 8, y + 20, 16, 4, '#3a3f47');
  const a = Math.sin(now / 1200) * 2; px(ctx, x - 10 + a, y, 20, 4, '#d9dee6'); px(ctx, x - 8 + a, y + 4, 16, 3, '#b9c0cb'); px(ctx, x - 1 + a, y - 6, 2, 6, '#d9dee6');
  if (active) for (let i = 0; i < 3; i++) { const r = ((now / 40 + i * 12) % 36); ctx.strokeStyle = `rgba(232,237,242,${1 - r / 36})`; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(x + a, y - 6, r, Math.PI * 1.15, Math.PI * 1.85); ctx.stroke(); }
}
function orbit(ctx, x, y, now, on, art) {
  if (art) {
    ctx.save(); if (!on) ctx.globalAlpha = 0.45;
    spr(ctx, 'props', 'globe', x - 21, y - 30 + (on ? Math.sin(now / 600) * 1.5 : 0), 42);
    ctx.restore();
    if (on) { const t = now / 700; px(ctx, x + Math.cos(t) * 19 - 1, y - 16 + Math.sin(t) * 6, 2, 2, '#e6f2ff'); }
    return;
  }
  ctx.strokeStyle = on ? '#4da3ff88' : '#2a3a55'; ctx.lineWidth = 1; ctx.beginPath(); ctx.ellipse(x, y, 22, 9, -0.3, 0, Math.PI * 2); ctx.stroke();
  px(ctx, x - 5, y - 5, 10, 10, on ? '#2f6fb8' : '#1e2c44'); px(ctx, x - 3, y - 3, 6, 6, on ? '#8cc8ff' : '#33415a');
  const t = now / (on ? 900 : 4000); px(ctx, x + Math.cos(t) * 22 - 2, y + Math.sin(t) * 9 - 2 - Math.cos(t) * 6, 4, 4, on ? '#e6f2ff' : '#4a5670');
}
// a desk with an operator, seen from above and behind (everyone faces the Big Board)
function consoleSprite(ctx, x, y, c, st, f, now, sched, seats, ui) {
  const dim = st.key === 'sleep' || st.key === 'offline' || st.key === 'unknown';
  const glow = { busy: c.color, ready: '#43d17a', waiting: '#ffb648', swapping: '#ffb648', cloud: '#7cc4ff', sleep: '#26303f', offline: '#26303f', unknown: '#26303f' }[st.key] || '#43d17a';
  // desk
  px(ctx, x, y, DESK.w, DESK.h, '#3c4558'); px(ctx, x, y, DESK.w, 3, '#566079'); px(ctx, x, y + DESK.h - 4, DESK.w, 4, '#232937');
  for (let i = 0; i < 2; i++) { // monitors
    const mx = x + 10 + i * 34; px(ctx, mx, y + 4, 26, 15, '#0d121b'); px(ctx, mx + 2, y + 6, 22, 11, dim ? '#111824' : `${glow}33`);
    if (!dim) for (let l = 0; l < 3; l++) { const w = st.key === 'busy' ? 6 + ((f + l * 3 + i) % 5) * 3 : 10 + l * 3; px(ctx, mx + 4, y + 8 + l * 3, Math.min(18, w), 1, glow); }
    px(ctx, mx + 11, y + 19, 4, 3, '#2a3142');
  }
  px(ctx, x + 22, y + 24, 36, 5, '#1b2130'); // keyboard
  if (!dim && st.key === 'busy') for (let k = 0; k < 6; k++) if ((f + k) % 3 === 0) px(ctx, x + 24 + k * 6, y + 25, 3, 2, `${c.color}aa`);
  // operator(s)
  for (let s = 0; s < seats; s++) {
    const ox = x + (seats === 2 ? 18 + s * 36 : 34), oy = y + DESK.h + 2;
    const bob = st.key === 'busy' ? (f + s) % 2 : 0;
    px(ctx, ox - 7, oy + 10, 18, 10, '#2b2638'); // chair
    px(ctx, ox - 5, oy + 4 - bob, 14, 9, dim ? '#3a3f4c' : c.color); // shoulders
    px(ctx, ox - 2, oy - 3 - bob, 8, 8, dim ? '#3b3b44' : c.hair); px(ctx, ox - 1, oy - 4 - bob, 6, 2, dim ? '#3b3b44' : c.hair); // head (back of)
    if (st.key === 'busy') { px(ctx, ox - 7, oy - 1 + ((f + s) % 2), 3, 4, '#e0b48a'); px(ctx, ox + 11, oy - 1 + ((f + s + 1) % 2), 3, 4, '#e0b48a'); } // hands typing
  }
  // bubbles and badges
  const bx = x + DESK.w - 8, by = y + DESK.h + 2;
  if (st.key === 'busy' && (c.director || c.remote || c.chat)) { px(ctx, bx - 2, by - 10, 16, 9, '#eef3ff'); px(ctx, bx, by - 2, 3, 3, '#eef3ff'); for (let d = 0; d < 3; d++) px(ctx, bx + 1 + d * 4, by - 6, 2, 2, d <= f % 3 ? '#334' : '#99a'); }
  if (st.key === 'waiting') { px(ctx, bx - 1, by - 12, 12, 11, '#ffb648'); ctx.font = 'bold 8px ui-monospace, monospace'; ctx.fillStyle = '#1a1000'; ctx.textBaseline = 'top'; ctx.fillText('!', bx + 3, by - 11); }
  if (st.key === 'sleep' || st.key === 'swapping') { const z = (now / 60) % 18; ctx.font = 'bold 7px ui-monospace, monospace'; ctx.fillStyle = `rgba(200,210,240,${1 - z / 18})`; ctx.fillText(st.key === 'swapping' ? '⇅' : 'z', x + 56 + z / 3, y + DESK.h - 2 - z); }
  if (sched) { px(ctx, x - 4, y - 4, 9, 9, '#ffd36b'); px(ctx, x - 1, y - 2, 1, 4, '#3a2a00'); px(ctx, x - 1, y + 1, 3, 1, '#3a2a00'); }
  if (dim) { ctx.fillStyle = 'rgba(5,8,14,.45)'; ctx.fillRect(x - 2, y - 2, DESK.w + 4, DESK.h + 26); }
  nameplate(ctx, x, y, c, st, ui, { led: (lx, ly, s) => px(ctx, lx, ly, Math.round(s), Math.round(s), glow), crown: null });
}
// title (with its status light) centred over a desk, and a status word above it when there is something to say.
// Sizes come from the zoom (ui), shrinking only when a long title would not fit its slot.
function nameplate(ctx, x, y, c, st, ui, icons) {
  const mono = 'ui-monospace, "Cascadia Mono", Consolas, monospace';
  const cx = x + DESK.w / 2, slot = c.custom ? 92 : 128;
  const led = ui.fs * 0.75, crown = c.id === 'flight' && icons.crown ? ui.fs + 3 : 0;
  let size = ui.fs; ctx.font = `bold ${size}px ${mono}`;
  const wide = ctx.measureText(c.title).width, room = slot - crown - led - 10;
  if (wide > room) size *= room / wide;
  ctx.font = `bold ${size}px ${mono}`;
  const w = Math.ceil(ctx.measureText(c.title).width);
  const left = cx - (crown + w + 6 + 4 + led) / 2;
  const ty = y - (c.elevated ? 14 : 8) - size - 2;
  if (crown) icons.crown(left, ty - 1, ui.fs);
  label(ctx, left + crown + 3, ty, c.title, c.color, size);
  icons.led(left + crown + w + 10, ty + (size - led) / 2, led);
  if (st.key === 'ready' || st.key === 'cloud') return;
  const text = (st.key === 'swapping' ? (st.label === 'Loading' ? 'Loading' : 'Swapping') : st.label).toUpperCase();
  let ss = ui.ss; ctx.font = `${ss}px ${mono}`; ctx.textBaseline = 'top';
  let tw = ctx.measureText(text).width;
  if (tw > slot - 6) { ss *= (slot - 6) / tw; ctx.font = `${ss}px ${mono}`; tw = slot - 6; }
  const sy = ty - ss - 5;
  px(ctx, cx - tw / 2 - 3, sy - 2, Math.ceil(tw) + 6, Math.ceil(ss) + 3, 'rgba(6,9,16,.82)');
  ctx.fillStyle = st.key === 'waiting' || st.key === 'swapping' ? '#ffb648' : '#aab6cf'; ctx.fillText(text, cx - tw / 2, sy);
}
// a specialist's status light, with a dark ring; busy and waiting ones blink
const PIP_COLOR = { ready: '#43d17a', cloud: '#7cc4ff', busy: '#f2c14e', waiting: '#ff8c1a', swapping: '#ff9f43', sleep: '#56627c', offline: '#8a4a4a', unknown: '#56627c' };
function pip(ctx, q, key, now) {
  const color = PIP_COLOR[key] || PIP_COLOR.unknown;
  const lit = key === 'busy' || key === 'waiting' ? Math.floor(now / (key === 'waiting' ? 300 : 500)) % 2 : 1;
  px(ctx, q.x - 1, q.y - 1, q.s + 2, q.s + 2, '#05070c');
  px(ctx, q.x, q.y, q.s, q.s, color);
  if (!lit) px(ctx, q.x, q.y, q.s, q.s, 'rgba(5,7,12,.5)');
  px(ctx, q.x + 1, q.y + 1, 2, 2, 'rgba(255,255,255,.65)');
}
// ------------------------------------------------------------------ sprite art (assets/mission/*.png, sliced into ATLAS)
// The code-drawn shapes above stay as the fallback while the atlases load or if they fail.
const SHEETS = { ops: 'operators', ops2: 'operators2', opsb: 'operators_back', props: 'props', tiles: 'tiles', icons: 'icons', facilities: 'facilities' };
const ART = {};
function loadArt() {
  if (ART.ops) return;
  for (const [k, f] of Object.entries(SHEETS)) { const im = new Image(); im.src = `assets/mission/${f}.png?v=${ART_VERSION}`; ART[k] = im; }
}
function artReady() { return Object.keys(SHEETS).every((k) => ART[k]?.complete && ART[k].naturalWidth > 0); }
// draw a named sprite into a world rect; height follows the sprite's shape when left out.
// part = [x0, y0, x1, y1] as fractions picks a piece of the sprite.
function spr(ctx, sheet, name, x, y, w, h, part) {
  const r = ATLAS[sheet]?.[name]; const im = ART[sheet]; if (!r || !im?.naturalWidth) return false;
  let [sx, sy, sw, sh] = r;
  if (part) { sx += sw * part[0]; sy += sh * part[1]; sw *= part[2] - part[0]; sh *= part[3] - part[1]; }
  if (h == null) h = w * sh / sw;
  const m = ctx.getTransform(); ctx.imageSmoothingEnabled = Math.hypot(m.a, m.b) * w < sw; ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(im, sx, sy, sw, sh, x, y, w, h); ctx.imageSmoothingEnabled = false; return true;
}
function mirror(ctx, cx, fn) { ctx.save(); ctx.translate(cx * 2, 0); ctx.scale(-1, 1); fn(); ctx.restore(); }
// a walking operator facing right: far leg, near leg, then the body on top, rising as the legs pass each other
function walker(ctx, row, sheet, name, a, cx, top, h, phase, vdir) {
  const [cut, trouser, boot, hands] = WALK_LOOK[row] || WALK_LOOK[0];
  const vert = vdir !== 0; // walking toward (1) or away (-1) from the camera: short side-to-side steps
  const k = h / a[3]; // world pixels per sprite pixel
  const up = BOB * Math.abs(Math.sin(phase * Math.PI * 2)); // low when both feet are down, high mid-step
  const hip = a[3] * Math.min(cut - 0.03, 0.70), ankle = a[3] - 7;
  const bone = (ankle - hip + BOB + 0.5) / 2; // thigh and shin length
  ctx.save(); ctx.translate(cx, top); ctx.scale(k, k);
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  const reach = vert ? STRIDE * 0.5 : STRIDE; // narrower steps when walking toward or away
  for (const far of [true, false]) {
    const q = (phase + (far ? 0.5 : 0)) % 1, t = (q - 0.5) * 2;
    const planted = q < 0.5; // first half: on the floor, moving back under the body; second half: swinging forward
    const fx = planted ? reach * (1 - 4 * q) : -reach * Math.cos(Math.PI * t);
    const fy = ankle - (planted ? 0 : LIFT * (vert ? 0.55 : 1) * Math.sin(Math.PI * t));
    const hx = far ? 3 : -2, hy = hip - up, tx = hx + fx;
    const dx = tx - hx, dy = fy - hy, len = Math.hypot(dx, dy), d = Math.min(len, bone * 2);
    const bend = Math.sqrt(Math.max(0, bone * bone - d * d / 4));
    // side views bend the knees forward; front/back views keep the legs near-straight, knees bowing slightly outward
    const kx = hx + dx / 2 + (vert ? (far ? 1 : -1) * bend * 0.22 : dy / len * bend);
    const ky = hy + dy / 2 - (vert ? 0 : dx / len * bend);
    const leg = () => { ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(kx, ky); ctx.lineTo(tx, fy); ctx.stroke(); };
    const shoe = () => { ctx.beginPath(); if (vert) { ctx.moveTo(tx - 4, fy + 1); ctx.lineTo(tx + 4, fy + 2); } else { ctx.moveTo(tx - 2, fy + 1); ctx.lineTo(tx + 8, fy + 2); } ctx.stroke(); };
    ctx.strokeStyle = '#17101c'; ctx.lineWidth = 14; leg(); ctx.lineWidth = 13; shoe();
    ctx.strokeStyle = trouser; ctx.lineWidth = 10; leg();
    ctx.strokeStyle = boot; ctx.lineWidth = 9; shoe();
    if (far) { ctx.strokeStyle = 'rgba(8,6,16,.42)'; ctx.lineWidth = 10; leg(); ctx.lineWidth = 9; shoe(); } // the far leg is in shade
  }
  ctx.restore();
  const left = cx - a[4] * k, wd = a[2] * k, y = top - up * k;
  // walking away: the back-view sprite, cropped to the torso like the side views; no hands slices, its arms hang at its sides
  if (vdir === -1) { spr(ctx, 'opsb', name, left, y, wd, h * cut, [0, 0, 1, cut]); return; }
  spr(ctx, sheet, name, left, y, wd, h * cut, [0, 0, 1, cut]);
  // the hands slices belong to the side-view walk frames only
  if (hands && !vert) for (const [x0, x1] of [[0, 0.19], [0.81, 1]]) spr(ctx, sheet, name, left + wd * x0, y + h * cut, wd * (x1 - x0), h * 0.08, [x0, cut, x1, cut + 0.08]);
}
const INSET = [0.012, 0.012, 0.988, 0.988]; // keeps tile edges off the atlas padding, so no seams
function roomArt(ctx, r) {
  const t = r.theme || 's';
  px(ctx, r.x - 5, r.y - 5, r.w + 10, r.h + 10, r.wall);
  ctx.save(); ctx.beginPath(); ctx.rect(r.x, r.y, r.w, r.h); ctx.clip();
  const F = TILE * 1.6; // floor plates are drawn larger than the wall tiles, so the pattern stays calm
  for (let j = 0; j * F < r.h; j++) for (let i = 0; i * F < r.w; i++) spr(ctx, 'tiles', `${t}_${t === 'c' && (i * 7 + j * 13) % 11 === 5 ? 'worn' : 'floor'}`, r.x + i * F, r.y + j * F, F + 0.6, F + 0.6, INSET);
  // side walls: the vertical wall strip from the corner tile, repeated down both sides
  const strip = [0.7, 0.62, 0.995, 0.97], sw = TILE * 0.3, sh = TILE * 0.35;
  for (let y = r.y + TILE; y < r.y + r.h; y += sh) {
    spr(ctx, 'tiles', `${t}_corner`, r.x + r.w - sw, y, sw, sh + 0.5, strip);
    mirror(ctx, r.x + sw / 2, () => spr(ctx, 'tiles', `${t}_corner`, r.x, y, sw, sh + 0.5, strip));
  }
  for (let x = r.x + TILE; x < r.x + r.w - TILE; x += TILE) spr(ctx, 'tiles', `${t}_wall`, x, r.y, TILE + 0.6, TILE, INSET);
  spr(ctx, 'tiles', `${t}_corner`, r.x + r.w - TILE, r.y, TILE, TILE, INSET);
  mirror(ctx, r.x + TILE / 2, () => spr(ctx, 'tiles', `${t}_corner`, r.x, r.y, TILE, TILE, INSET));
  ctx.restore();
  px(ctx, r.x - 5, r.y - 5, r.w + 10, 1, 'rgba(255,255,255,.08)');
}
function decor(ctx) {
  spr(ctx, 'props', 'table', 9, 58, 44);
  spr(ctx, 'props', 'fern', 3, 412, 40);
}
const OP_ROW = { flight: 0, blackops: 1, sysops: 2, imaging: 3, video: 4, comms: 5, 'cloud-flight': 6, 'gemini-flight': 7 };
const OP_TONE = ['#d4a53a', '#a0222a', '#5a9a4a', '#8a5ac8', '#ff8f3a', '#2ab8c8', '#d8dce0', '#2a5ac8'];
function rgb(hex) { const n = parseInt(String(hex || '#999999').replace('#', '').slice(0, 6).padEnd(6, '9'), 16) || 0; return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
// custom consoles get the operator whose uniform is nearest their color
function opRow(c) {
  if (OP_ROW[c.id] != null) return OP_ROW[c.id];
  if (c.op != null) return c.op;
  const [r, g, b] = rgb(c.color); let best = 0, bd = Infinity;
  OP_TONE.forEach((t, i) => { const [r2, g2, b2] = rgb(t); const d = (r - r2) ** 2 + (g - g2) ** 2 + (b - b2) ** 2; if (d < bd) { bd = d; best = i; } });
  return best;
}
function themeFor(color) { const [r, g, b] = rgb(color || '#2a3a4a'); return b > r + 20 && b > g ? 'b' : Math.max(r, g, b) - Math.min(r, g, b) < 40 ? 's' : 'c'; }
// a sprite desk with its operator(s); frames: 0 idle, 1 typing, 2 thinking, 3 asleep
// hideOp: the operator is out of the room wandering (drawn separately by drawWanderer)
function consoleArt(ctx, x, y, c, st, f, now, sched, seats, ui, hideOp) {
  const off = st.key === 'offline' || st.key === 'unknown';
  const dim = off || st.key === 'sleep';
  const led = { waiting: 'led_yellow', swapping: 'led_yellow', sleep: 'led_gray', offline: 'led_gray', unknown: 'led_gray' }[st.key] || 'led_green';
  const row = opRow(c);
  ctx.save(); if (off) ctx.globalAlpha = 0.5;
  let seat;
  if (c.elevated) { spr(ctx, 'props', 'fd_desk', x - 35, y - 12, 150); seat = [[x + 53, y + 74]]; }
  else { spr(ctx, 'props', dim ? 'desk_off' : 'desk_on', x, y - 6, DESK.w); seat = seats === 2 ? [[x + 20, y + 71], [x + 56, y + 71]] : [[x + 37, y + 71]]; } // chair base at the desk's front edge, operator at the keyboard
  if (st.key === 'busy' || st.key === 'waiting') { // screens glow while it works
    const gx = c.elevated ? x + 55 : x + DESK.w / 2, gy = c.elevated ? y + 8 : y + 10;
    ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = 0.22 + 0.1 * Math.sin(now / 180);
    const g = ctx.createRadialGradient(gx, gy, 2, gx, gy, 42); g.addColorStop(0, st.key === 'waiting' ? '#ffb648' : c.color); g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g; ctx.fillRect(gx - 42, gy - 42, 84, 84); ctx.restore();
  }
  if (!hideOp) seat.forEach(([ox, oy], s) => {
    let frame = 0, dy = 0;
    if (st.key === 'busy') { frame = 1; dy = (f + s) % 2 ? -1 : 0; }
    else if (st.key === 'waiting' || st.key === 'swapping') frame = 2;
    else if (dim) frame = 3;
    else if ((now / 1000 + row * 1.7 + s * 3.1) % 7 < 1.1) frame = 1; // an idle glance at the screens
    // place the pose by its chair base (the atlas anchor), not the frame's middle: the turned poses lean right
    const name = `op${row}_${frame}`; const a = ATLAS.ops[name]; const ax = a && a[4] != null ? a[4] * OPW / a[2] : OPW / 2;
    spr(ctx, 'ops', name, ox - ax, oy - OPH + dy, OPW, OPH);
  });
  ctx.restore();
  const [hx, hy] = seat[seat.length - 1]; const top = hy - OPH;
  if (st.key === 'busy' && (c.director || c.remote || c.chat)) { const bx = hx + 9, by = top - 4; spr(ctx, 'icons', 'bubble', bx, by, 16); for (let d = 0; d < 3; d++) px(ctx, bx + 3 + d * 4, by + 5, 2, 2, d <= f % 3 ? '#334' : '#99a'); }
  if (st.key === 'waiting') spr(ctx, 'icons', 'shield', hx + 6, top - 16 + Math.sin(now / 200) * 2, 14);
  if (st.key === 'swapping') spr(ctx, 'icons', 'hourglass', hx + 10, top - 8 + Math.sin(now / 300), 9);
  if (sched) spr(ctx, 'icons', 'calendar', x - 9, y - 2, 12);
  nameplate(ctx, x, y, c, st, ui, { led: (lx, ly, s) => spr(ctx, 'icons', led, lx, ly, s, s), crown: (lx, ly, s) => spr(ctx, 'icons', 'crown', lx, ly, s) });
}
function fakeTel() {
  const m = (id, name, alias, gpu, state = 'stopped', kind = 'chat') => ({ id, name, aliases: [alias], gpuMB: gpu, ramMB: 0, state, kind });
  return { serverUp: true, pools: { gpu: 60000, ram: 35000 }, carveoutMB: 65358, reservedMB: 56500, gpu: { dedicatedMB: 1200, sharedMB: 2800, committedMB: 56000 }, activity: [], guard: [], partners: { claude: { state: 'ready' }, gemini: { state: 'signed-out' } },
    remote: [{ id: 'claude-opus', name: 'Claude Opus 5.5', inFlight: 0 }, { id: 'claude-sonnet', name: 'Claude Sonnet 5.5', inFlight: 0 }], terminal: [], schedules: [],
    models: [m('qwen4-35b-a3b', 'Qwen4 35B-A3B', 'local-best', 39000, 'ready'), m('qwen3.8-27b-abliterated', 'Qwen3.8 27B abliterated', 'local-uncensored', 17500, 'ready'), m('qwen-image-2.1', 'Qwen-Image 2.1', 'local-image', 25000, 'stopped', 'image'), m('z-image-turbo', 'Z-Image Turbo', 'local-image-fast', 13000, 'stopped', 'image'), m('ltx-2.5', 'LTX-2.5', 'local-video', 49000, 'stopped', 'video'), m('chatterbox', 'Chatterbox', 'local-tts', 2500, 'stopped', 'speech'), m('qwen3-tts', 'Qwen3-TTS', 'local-tts-clone', 3000, 'stopped', 'speech')] };
}
