// The AI network as glowing spheres of spiralling particles (Three.js):
//   green Local (hub), yellow Claude, blue Gemini, plus Local's local capability spheres: cyan Speech and violet Video.
//   idle: slow spin, low glow · thinking: fast spiral, pulsing glow · working: brightest, with an orbit ring
//   waiting: slow amber breathing · stalled / recovering / error: orange-red flicker · offline: dim and grey
// Delegations and hand-offs send a stream of particles from one sphere to another.
import * as THREE from '../vendor/three-0.179.1/three.module.min.js';

export const COLORS = { local: '#3ddc84', claude: '#f5c542', gemini: '#4f9bff', speech: '#2de2e6', video: '#d66bff' };
const NAMES = { local: 'Local', claude: 'Claude', gemini: 'Gemini', speech: 'Speech', video: 'Video' };
const CAPABILITIES = new Set(['speech', 'video']);
const LOOK = {
  offline:    { spin: 0.04, glow: 0.18, pulse: 0.0, rate: 0.5, ring: 0, tint: [0.55, 0.55, 0.55], tintAmt: 0.75, flicker: 0 },
  idle:       { spin: 0.16, glow: 0.45, pulse: 0.12, rate: 1.0, ring: 0, tint: null, tintAmt: 0, flicker: 0 },
  thinking:   { spin: 0.95, glow: 0.85, pulse: 0.55, rate: 4.0, ring: 0, tint: null, tintAmt: 0, flicker: 0 },
  working:    { spin: 1.7,  glow: 1.05, pulse: 0.35, rate: 6.0, ring: 1, tint: null, tintAmt: 0, flicker: 0 },
  waiting:    { spin: 0.08, glow: 0.55, pulse: 0.5, rate: 0.9, ring: 0, tint: [1.0, 0.7, 0.2], tintAmt: 0.45, flicker: 0 },
  stalled:    { spin: 0.3,  glow: 0.6, pulse: 0.2, rate: 2.0, ring: 0, tint: [1.0, 0.45, 0.15], tintAmt: 0.55, flicker: 0.6 },
  recovering: { spin: 0.6,  glow: 0.7, pulse: 0.4, rate: 3.0, ring: 0, tint: [1.0, 0.55, 0.15], tintAmt: 0.45, flicker: 0.35 },
  error:      { spin: 0.1,  glow: 0.6, pulse: 0.3, rate: 2.5, ring: 0, tint: [1.0, 0.18, 0.15], tintAmt: 0.65, flicker: 0.7 },
};
const N_SHELL = 2600, N_STREAM = 900;

const VERT = `
attribute float seed; attribute float kind;
uniform float uTime, uSpin, uPulse, uRate, uScale, uPix;
varying float vA; varying float vK;
void main() {
  vec3 p = position;
  float ang;
  if (kind < 0.5) {
    // the shell: latitude bands turn at different speeds and twist into a spiral
    ang = uTime * uSpin * (0.55 + 0.9 * (1.0 - abs(p.y))) + p.y * 2.6;
    float r = 1.0 + 0.05 * sin(uTime * uRate + seed * 40.0) * uPulse + 0.018 * sin(seed * 91.0 + uTime * 0.7);
    p *= r;
  } else {
    // the inner streams: rings of "code" orbiting inside, tilted by seed
    ang = uTime * uSpin * 2.2 * (0.6 + seed) + seed * 6.283;
    float tilt = seed * 3.1;
    float yy = p.y * cos(tilt) - p.z * sin(tilt); float zz = p.y * sin(tilt) + p.z * cos(tilt);
    p = vec3(p.x, yy, zz) * (0.62 + 0.08 * sin(uTime * uRate * 0.5 + seed * 12.0));
  }
  float c = cos(ang), s = sin(ang);
  p = vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z);
  vec4 mv = modelViewMatrix * vec4(p * uScale, 1.0);
  gl_Position = projectionMatrix * mv;
  float tw = 0.6 + 0.4 * sin(uTime * (2.0 + uRate) + seed * 70.0);
  gl_PointSize = uPix * (kind < 0.5 ? (1.2 + 1.8 * fract(seed * 13.7)) : 1.6) * (0.8 + 0.4 * tw) / -mv.z;
  vA = tw * (kind < 0.5 ? 1.0 : 0.85); vK = kind;
}`;
const FRAG = `
uniform vec3 uColor; uniform float uGlow;
varying float vA; varying float vK;
void main() {
  vec2 d = gl_PointCoord - 0.5; float r = length(d);
  if (r > 0.5) discard;
  float a = smoothstep(0.5, 0.0, r);
  vec3 col = mix(uColor, vec3(1.0), vK * 0.35 + a * 0.25);
  gl_FragColor = vec4(col * uGlow, a * vA * clamp(uGlow, 0.0, 1.0));
}`;

function glowTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d'); const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.18, 'rgba(255,255,255,.55)'); gr.addColorStop(0.5, 'rgba(255,255,255,.12)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

function makeOrb(id, tex, size = 1) {
  const base = new THREE.Color(COLORS[id]);
  const nShell = Math.round(N_SHELL * (0.55 + 0.45 * size));
  const nStream = Math.round(N_STREAM * (0.55 + 0.45 * size));
  const pos = new Float32Array((nShell + nStream) * 3); const seed = new Float32Array(nShell + nStream); const kind = new Float32Array(nShell + nStream);
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < nShell; i++) { // a Fibonacci sphere: evenly spread points
    const y = 1 - (i / (nShell - 1)) * 2; const r = Math.sqrt(1 - y * y); const t = golden * i;
    pos.set([Math.cos(t) * r, y, Math.sin(t) * r], i * 3); seed[i] = Math.random(); kind[i] = 0;
  }
  for (let j = 0; j < nStream; j++) { // a few rings of streaming particles
    const i = nShell + j; const ring = j % 5; const t = (j / nStream) * Math.PI * 2 * 5 + Math.random() * 0.05;
    pos.set([Math.cos(t), (Math.random() - 0.5) * 0.04, Math.sin(t)], i * 3); seed[i] = ring / 5 + 0.03; kind[i] = 1;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('seed', new THREE.BufferAttribute(seed, 1)); geo.setAttribute('kind', new THREE.BufferAttribute(kind, 1));
  const uni = { uTime: { value: 0 }, uSpin: { value: 0.16 }, uPulse: { value: 0.1 }, uRate: { value: 1 }, uScale: { value: size }, uPix: { value: 9 }, uColor: { value: base.clone() }, uGlow: { value: 0.45 } };
  const mat = new THREE.ShaderMaterial({ uniforms: uni, vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  const pts = new THREE.Points(geo, mat);
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color: base.clone(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.5 }));
  halo.scale.setScalar(3.2 * size);
  const core = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color: new THREE.Color('#ffffff'), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.25 }));
  core.scale.setScalar(0.9 * size);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(1.32 * size, 0.012, 8, 160), new THREE.MeshBasicMaterial({ color: base.clone(), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
  ring.rotation.x = Math.PI / 2.4;
  const g = new THREE.Group(); g.add(halo, pts, core, ring);
  return { id, g, uni, halo, core, ring, base, state: 'idle', cur: { ...LOOK.idle }, target: LOOK.idle, size };
}

export function createOrbs(canvas, { onPick } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'low-power' });
  renderer.setClearColor(0x000000, 0);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 100); camera.position.set(0, 0, 9);
  const tex = glowTexture();
  const orbs = {
    local: makeOrb('local', tex, 1.0),
    claude: makeOrb('claude', tex, 1.0),
    gemini: makeOrb('gemini', tex, 1.0),
    speech: makeOrb('speech', tex, 0.78),
    video: makeOrb('video', tex, 0.78),
  };
  Object.values(orbs).forEach((o) => scene.add(o.g));
  // colored network links from Local to every connected sphere, plus live particle conduits for Local's capability spheres
  const links = ['claude', 'gemini', 'speech', 'video'].map((id) => {
    const isCap = CAPABILITIES.has(id);
    const segs = 24;
    const lpos = new Float32Array((segs + 1) * 3);
    const lcol = new Float32Array((segs + 1) * 3);
    for (let i = 0; i <= segs; i++) {
      const c = orbs.local.base.clone().lerp(orbs[id].base, i / segs);
      lcol.set([c.r, c.g, c.b], i * 3);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(lpos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(lcol, 3));
    const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: isCap ? 0.34 : 0.12, blending: THREE.AdditiveBlending, depthWrite: false }));
    scene.add(line);
    let flow = null;
    if (isCap) {
      const n = 22;
      const fpos = new Float32Array(n * 3);
      const fcol = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        const c = orbs.local.base.clone().lerp(orbs[id].base, i / (n - 1));
        fcol.set([c.r, c.g, c.b], i * 3);
      }
      const fgeo = new THREE.BufferGeometry();
      fgeo.setAttribute('position', new THREE.BufferAttribute(fpos, 3));
      fgeo.setAttribute('color', new THREE.BufferAttribute(fcol, 3));
      const fpts = new THREE.Points(fgeo, new THREE.PointsMaterial({ size: 0.11, map: tex, vertexColors: true, transparent: true, opacity: 0.72, depthWrite: false, blending: THREE.AdditiveBlending }));
      scene.add(fpts);
      flow = { pts: fpts, n, phases: Array.from({ length: n }, (_, i) => ({ phase: i / n, dir: i % 2 === 0 ? 1 : -1, jitter: (Math.random() - 0.5) * 0.08 })) };
    }
    return { id, isCap, segs, line, flow };
  });
  const beams = [];
  let w = 1, hgt = 1, raf = 0, running = false, t0 = performance.now(), last = t0;

  function linkPoint(a, b, s, isCap, out) {
    const midX = (a.x + b.x) * 0.5;
    const midY = (a.y + b.y) * 0.5 + (isCap ? 0.32 : -0.18);
    const midZ = (a.z + b.z) * 0.5 + (isCap ? 0.18 : 0);
    const u = 1 - s;
    out[0] = u * u * a.x + 2 * u * s * midX + s * s * b.x;
    out[1] = u * u * a.y + 2 * u * s * midY + s * s * b.y;
    out[2] = u * u * a.z + 2 * u * s * midZ + s * s * b.z;
  }

  function layout() {
    const aspect = w / hgt;
    if (aspect >= 1.15) {
      orbs.local.g.position.set(0, 0.05, 0);
      orbs.speech.g.position.set(-2.55, 1.5, 0);
      orbs.video.g.position.set(2.55, 1.5, 0);
      orbs.claude.g.position.set(-3.1, -1.55, 0);
      orbs.gemini.g.position.set(3.1, -1.55, 0);
    } else {
      orbs.local.g.position.set(0, 0.25, 0);
      orbs.speech.g.position.set(-1.65, 2.25, 0);
      orbs.video.g.position.set(1.65, 2.25, 0);
      orbs.claude.g.position.set(-1.65, -2.05, 0);
      orbs.gemini.g.position.set(1.65, -2.05, 0);
    }
    // frame every sphere (radius ~1.5 * size with its glow) plus the label under it
    const tan = Math.tan((camera.fov * Math.PI) / 360);
    let minY = Infinity, maxY = -Infinity, maxX = 0;
    for (const o of Object.values(orbs)) {
      const p = o.g.position; const r = 1.55 * o.size;
      minY = Math.min(minY, p.y - r - 0.85);
      maxY = Math.max(maxY, p.y + r);
      maxX = Math.max(maxX, Math.abs(p.x) + r + 0.15);
    }
    const cy = (minY + maxY) / 2;
    const dist = Math.max(4, (maxY - minY) / 2 / tan, maxX / (tan * aspect)) * 1.05;
    camera.position.set(0, cy, dist); camera.lookAt(0, cy, 0);
    const tmp = [0, 0, 0];
    for (const l of links) {
      const a = orbs.local.g.position, b = orbs[l.id].g.position;
      const arr = l.line.geometry.attributes.position.array;
      for (let i = 0; i <= l.segs; i++) {
        linkPoint(a, b, i / l.segs, l.isCap, tmp);
        arr[i * 3] = tmp[0]; arr[i * 3 + 1] = tmp[1]; arr[i * 3 + 2] = tmp[2];
      }
      l.line.geometry.attributes.position.needsUpdate = true;
    }
  }
  function resize() {
    const r = canvas.getBoundingClientRect(); w = Math.max(1, r.width); hgt = Math.max(1, r.height);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    renderer.setPixelRatio(dpr); renderer.setSize(w, hgt, false);
    camera.aspect = w / hgt; camera.updateProjectionMatrix();
    for (const o of Object.values(orbs)) o.uni.uPix.value = 9 * dpr * Math.min(1.4, Math.max(0.7, hgt / 520));
    layout();
  }
  const ro = new ResizeObserver(resize); ro.observe(canvas);

  function setState(id, state) { const o = orbs[id]; if (!o) return; o.state = LOOK[state] ? state : 'idle'; o.target = LOOK[o.state]; }
  // a stream of particles from one sphere to another
  function beam(from, to) {
    const A = orbs[from], B = orbs[to]; if (!A || !B || from === to) return;
    const n = 70; const pos = new Float32Array(n * 3); const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { const c = A.base.clone().lerp(B.base, i / n); col.set([c.r, c.g, c.b], i * 3); }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const pts = new THREE.Points(geo, new THREE.PointsMaterial({ size: 0.09, map: tex, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    scene.add(pts);
    beams.push({ pts, A, B, n, start: performance.now(), dur: 1400, offs: Array.from({ length: n }, () => [Math.random() * 0.18, (Math.random() - 0.5) * 0.25, (Math.random() - 0.5) * 0.25]) });
  }
  const lerp = (a, b, k) => a + (b - a) * k;
  function frame(now) {
    if (!running) return;
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.1, (now - last) / 1000); last = now; const t = (now - t0) / 1000;
    const k = 1 - Math.exp(-dt * 3);
    for (const o of Object.values(orbs)) {
      const c = o.cur, g = o.target;
      for (const key of ['spin', 'glow', 'pulse', 'rate', 'ring', 'tintAmt', 'flicker']) c[key] = lerp(c[key], g[key], k);
      const tint = g.tint || c.lastTint || [1, 1, 1]; if (g.tint) c.lastTint = g.tint;
      const col = o.base.clone().lerp(new THREE.Color(tint[0], tint[1], tint[2]), c.tintAmt);
      const flick = c.flicker > 0.02 ? 1 - c.flicker * 0.5 * (Math.random() < 0.12 ? 1 : Math.abs(Math.sin(t * 17))) : 1;
      const breathe = 1 + c.pulse * 0.35 * Math.sin(t * c.rate);
      o.uni.uTime.value = t; o.uni.uSpin.value = c.spin; o.uni.uPulse.value = c.pulse; o.uni.uRate.value = c.rate;
      o.uni.uGlow.value = c.glow * flick * (0.85 + 0.15 * breathe); o.uni.uColor.value.copy(col);
      o.halo.material.color.copy(col); o.halo.material.opacity = 0.18 + 0.42 * c.glow * breathe * flick; o.halo.scale.setScalar((2.6 + 1.0 * c.glow * breathe) * o.size);
      o.core.material.opacity = 0.08 + 0.35 * c.glow * breathe * flick;
      o.ring.material.color.copy(col); o.ring.material.opacity = 0.55 * c.ring; o.ring.rotation.z = t * 1.4; o.ring.rotation.y = Math.sin(t * 0.6) * 0.3;
      o.g.rotation.y = Math.sin(t * 0.15 + o.base.r) * 0.25; o.g.position.y += Math.sin(t * 0.8 + o.base.g * 6) * 0.0008;
    }
    const tmp = [0, 0, 0];
    const tmpCol = new THREE.Color();
    for (const l of links) {
      const target = orbs[l.id];
      const active = target.state !== 'idle' && target.state !== 'offline';
      const offline = target.state === 'offline' || orbs.local.state === 'offline';
      l.line.material.opacity = offline
        ? 0.05
        : l.isCap
          ? 0.28 + 0.22 * Math.max(orbs.local.cur.glow, target.cur.glow) * (active ? 1.25 : 0.7)
          : 0.09 + 0.14 * Math.max(orbs.local.cur.glow, target.cur.glow) * (active ? 1 : 0.5);
      if (l.flow) {
        const a = orbs.local.g.position, b = target.g.position;
        const speed = active ? 0.55 : 0.18;
        const arr = l.flow.pts.geometry.attributes.position.array;
        const colArr = l.flow.pts.geometry.attributes.color.array;
        for (let j = 0; j < l.flow.n; j++) {
          const ph = l.flow.phases[j];
          const raw = (ph.phase + t * speed * ph.dir) % 1;
          const s = raw < 0 ? raw + 1 : raw;
          linkPoint(a, b, s, true, tmp);
          const sway = Math.sin(s * Math.PI);
          arr[j * 3] = tmp[0];
          arr[j * 3 + 1] = tmp[1] + ph.jitter * sway;
          arr[j * 3 + 2] = tmp[2] + ph.jitter * 0.5 * sway;
          tmpCol.copy(orbs.local.base).lerp(target.base, s);
          colArr[j * 3] = tmpCol.r; colArr[j * 3 + 1] = tmpCol.g; colArr[j * 3 + 2] = tmpCol.b;
        }
        l.flow.pts.geometry.attributes.position.needsUpdate = true;
        l.flow.pts.geometry.attributes.color.needsUpdate = true;
        l.flow.pts.material.opacity = offline ? 0.06 : active ? 0.92 : 0.68;
      }
    }
    for (let i = beams.length - 1; i >= 0; i--) {
      const b = beams[i]; const p = (now - b.start) / b.dur;
      if (p > 1.6) { scene.remove(b.pts); b.pts.geometry.dispose(); b.pts.material.dispose(); beams.splice(i, 1); continue; }
      const a = b.A.g.position, c = b.B.g.position; const mid = a.clone().add(c).multiplyScalar(0.5); mid.y += 1.1; mid.z += 0.8;
      const arr = b.pts.geometry.attributes.position.array;
      for (let j = 0; j < b.n; j++) {
        const s = Math.min(1, Math.max(0, p * 1.6 - (j / b.n) * 0.6 - b.offs[j][0])); const u = 1 - s;
        arr[j * 3] = u * u * a.x + 2 * u * s * mid.x + s * s * c.x + b.offs[j][1] * Math.sin(s * Math.PI);
        arr[j * 3 + 1] = u * u * a.y + 2 * u * s * mid.y + s * s * c.y + b.offs[j][2] * Math.sin(s * Math.PI);
        arr[j * 3 + 2] = u * u * a.z + 2 * u * s * mid.z + s * s * c.z;
      }
      b.pts.geometry.attributes.position.needsUpdate = true; b.pts.material.opacity = p < 1 ? 1 : Math.max(0, 1 - (p - 1) / 0.6);
    }
    renderer.render(scene, camera);
    onFrame?.();
  }
  let onFrame = null;
  // the screen position of each sphere's centre and top (for the labels)
  function screen(id) {
    const o = orbs[id]; if (!o) return { x: 0, y: 0, top: 0, r: 0 };
    const v = o.g.position.clone().project(camera); const top = o.g.position.clone().add(new THREE.Vector3(0, 1.45 * o.size, 0)).project(camera);
    return { x: (v.x + 1) / 2 * w, y: (1 - v.y) / 2 * hgt, top: (1 - top.y) / 2 * hgt, r: Math.abs((1 - top.y) / 2 * hgt - (1 - v.y) / 2 * hgt) };
  }
  canvas.addEventListener('click', (e) => {
    const r = canvas.getBoundingClientRect(); const x = e.clientX - r.left, y = e.clientY - r.top;
    let best = null; for (const id of Object.keys(orbs)) { const s = screen(id); const d = Math.hypot(s.x - x, s.y - y); if (d < s.r * 1.1 && (!best || d < best.d)) best = { id, d }; }
    onPick?.(best?.id || null);
  });
  resize();
  return {
    setState, beam, screen, resize, names: NAMES,
    set onFrame(fn) { onFrame = fn; },
    start() { if (running) return; running = true; last = performance.now(); raf = requestAnimationFrame(frame); },
    stop() { running = false; cancelAnimationFrame(raf); },
    dispose() { this.stop(); ro.disconnect(); renderer.dispose(); },
  };
}
