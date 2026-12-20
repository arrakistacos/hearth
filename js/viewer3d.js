// Interactive offline-first 3D (.glb) model viewer built on the vendored Three.js module.
// Parses glTF 2.0 binary (.glb) directly (vertex-coloured meshes from Apple FLiTo as well as
// general PBR/textured glTF meshes) with mouse & touch orbit/pan/zoom and proper WebGL cleanup.
import * as THREE from '../vendor/three-0.179.1/three.module.min.js';

const GLB_MAGIC = 0x46546c67; // "glTF"
const CHUNK_JSON = 0x4e4f534a; // "JSON"
const CHUNK_BIN = 0x004e4942; // "BIN\0"

const COMP_INFO = {
  5120: { Ctor: Int8Array, bytes: 1, read: (dv, o) => dv.getInt8(o) },
  5121: { Ctor: Uint8Array, bytes: 1, read: (dv, o) => dv.getUint8(o) },
  5122: { Ctor: Int16Array, bytes: 2, read: (dv, o) => dv.getInt16(o, true) },
  5123: { Ctor: Uint16Array, bytes: 2, read: (dv, o) => dv.getUint16(o, true) },
  5125: { Ctor: Uint32Array, bytes: 4, read: (dv, o) => dv.getUint32(o, true) },
  5126: { Ctor: Float32Array, bytes: 4, read: (dv, o) => dv.getFloat32(o, true) },
};
const TYPE_SIZE = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };

export function is3dModel(name = '', mime = '') {
  const m = String(mime || '').split(';')[0].trim().toLowerCase();
  if (m === 'model/gltf-binary') return true;
  return /\.glb$/i.test(String(name || ''));
}

function readAccessor(gltf, bin, idx) {
  const acc = gltf.accessors?.[idx];
  if (!acc) return null;
  const info = COMP_INFO[acc.componentType];
  const itemSize = TYPE_SIZE[acc.type];
  if (!info || !itemSize) return null;
  const count = acc.count || 0;
  const totalElems = count * itemSize;
  const normalized = !!acc.normalized;

  if (acc.bufferView == null) {
    return { array: new info.Ctor(totalElems), itemSize, normalized };
  }
  const bv = gltf.bufferViews?.[acc.bufferView];
  if (!bv || !bin) return null;

  const baseOff = (bv.byteOffset || 0) + (acc.byteOffset || 0);
  const elemBytes = itemSize * info.bytes;
  const stride = bv.byteStride || elemBytes;

  let array;
  if (stride === elemBytes) {
    const absOff = bin.byteOffset + baseOff;
    const byteLen = totalElems * info.bytes;
    if (absOff % info.bytes === 0) {
      array = new info.Ctor(bin.buffer, absOff, totalElems);
    } else {
      const copy = bin.slice(baseOff, baseOff + byteLen);
      array = new info.Ctor(copy.buffer, copy.byteOffset, totalElems);
    }
  } else {
    array = new info.Ctor(totalElems);
    const dv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
    for (let i = 0; i < count; i++) {
      const row = baseOff + i * stride;
      for (let c = 0; c < itemSize; c++) {
        array[i * itemSize + c] = info.read(dv, row + c * info.bytes);
      }
    }
  }
  return { array, itemSize, normalized };
}

// Normal-only Laplacian smoothing (positions and silhouette untouched). Image→3D reconstructions
// come out of marching-cubes/FlexiCubes with millimetre "orange peel" noise; under real lighting
// every bump catches a highlight and the model reads as lumpy clay. Averaging each vertex normal
// with its one-ring a couple of times removes that without blurring the shape.
export function smoothNormals(geo, iterations = 2) {
  const index = geo.index?.array;
  const nAttr = geo.getAttribute('normal');
  if (!index || !nAttr || nAttr.itemSize !== 3 || iterations <= 0) return;
  const count = nAttr.count;
  let cur = Float32Array.from(nAttr.array);
  const acc = new Float32Array(count * 3);
  for (let it = 0; it < iterations; it++) {
    acc.set(cur);
    for (let f = 0; f + 2 < index.length; f += 3) {
      const a = index[f] * 3, b = index[f + 1] * 3, c = index[f + 2] * 3;
      const sx = cur[a] + cur[b] + cur[c];
      const sy = cur[a + 1] + cur[b + 1] + cur[c + 1];
      const sz = cur[a + 2] + cur[b + 2] + cur[c + 2];
      acc[a] += sx; acc[a + 1] += sy; acc[a + 2] += sz;
      acc[b] += sx; acc[b + 1] += sy; acc[b + 2] += sz;
      acc[c] += sx; acc[c + 1] += sy; acc[c + 2] += sz;
    }
    for (let i = 0; i < count * 3; i += 3) {
      const l = Math.hypot(acc[i], acc[i + 1], acc[i + 2]);
      if (l > 1e-12) { cur[i] = acc[i] / l; cur[i + 1] = acc[i + 1] / l; cur[i + 2] = acc[i + 2] / l; }
    }
  }
  geo.setAttribute('normal', new THREE.BufferAttribute(cur, 3));
}

// A small procedural photo-studio environment (soft-box ceiling, two side strips, warm/cool
// bounce walls) pre-filtered with PMREM so MeshStandardMaterial gets image-based diffuse and
// specular light. Without an environment map a PBR material only sees the few punctual lights,
// so it looks flat and dull no matter how correct the material is. Built from core Three.js only
// (the add-on RoomEnvironment is not vendored here).
function buildStudioEnvironment(renderer) {
  const env = new THREE.Scene();
  const geos = [];
  const mats = [];
  const box = (w, h, d, color, intensity, x, y, z, side = THREE.FrontSide) => {
    const g = new THREE.BoxGeometry(w, h, d);
    const m = new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(intensity), side });
    geos.push(g); mats.push(m);
    const o = new THREE.Mesh(g, m);
    o.position.set(x, y, z);
    env.add(o);
    return o;
  };
  box(20, 14, 20, 0x5a5e66, 1, 0, 5, 0, THREE.BackSide);      // room shell: neutral mid grey
  box(20, 0.2, 20, 0x2a2b2e, 1, 0, -1.9, 0);                  // darker floor
  box(7, 0.1, 5, 0xffffff, 9, 0, 11.8, 0);                    // big overhead soft box
  box(0.1, 6, 3.5, 0xfff3e6, 5, -9.8, 4, 2);                 // warm key strip (left)
  box(0.1, 5, 2.5, 0xe6f0ff, 3, 9.8, 3.5, -2);               // cool fill strip (right)
  box(4, 3, 0.1, 0xffffff, 2.2, 0, 4, -9.8);                  // back rim panel
  const pmrem = new THREE.PMREMGenerator(renderer);
  const rt = pmrem.fromScene(env, 0.035);
  pmrem.dispose();
  for (const g of geos) g.dispose();
  for (const m of mats) m.dispose();
  return rt;
}

async function decodeTexture(gltf, bin, texIdx, colorSpace = THREE.SRGBColorSpace) {
  const texDef = gltf.textures?.[texIdx];
  // WebP/AVIF textures may live only in an extension (BLIP-3D/TRELLIS.2 exports EXT_texture_webp, no fallback).
  const ext = texDef?.extensions || {};
  const source = texDef?.source ?? ext.EXT_texture_webp?.source ?? ext.EXT_texture_avif?.source;
  if (!texDef || source == null) return null;
  const imgDef = gltf.images?.[source];
  if (!imgDef || imgDef.bufferView == null || !bin) return null;
  const bv = gltf.bufferViews?.[imgDef.bufferView];
  if (!bv) return null;
  const off = bv.byteOffset || 0;
  const bytes = bin.subarray(off, off + (bv.byteLength || 0));
  const blob = new Blob([bytes], { type: imgDef.mimeType || 'image/png' });
  try {
    const bmp = await createImageBitmap(blob);
    const tex = new THREE.Texture(bmp);
    tex.flipY = false;
    tex.colorSpace = colorSpace;
    tex.anisotropy = 4;
    tex.needsUpdate = true;
    return tex;
  } catch {
    return null;
  }
}

export async function parseGlb(buffer) {
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength < 20) {
    throw new Error('File is not a valid GLB 3D model');
  }
  const dv = new DataView(buffer);
  const magic = dv.getUint32(0, true);
  const version = dv.getUint32(4, true);
  if (magic !== GLB_MAGIC || version !== 2) {
    throw new Error('Unsupported 3D file format (expected glTF 2.0 .glb)');
  }

  let gltf = null;
  let bin = null;
  let pos = 12;
  const end = Math.min(buffer.byteLength, dv.getUint32(8, true));
  while (pos + 8 <= end) {
    const chunkLen = dv.getUint32(pos, true);
    const chunkType = dv.getUint32(pos + 4, true);
    const dataStart = pos + 8;
    const dataEnd = Math.min(end, dataStart + chunkLen);
    if (chunkType === CHUNK_JSON) {
      const txt = new TextDecoder('utf-8').decode(new Uint8Array(buffer, dataStart, dataEnd - dataStart));
      gltf = JSON.parse(txt);
    } else if (chunkType === CHUNK_BIN) {
      bin = new Uint8Array(buffer, dataStart, dataEnd - dataStart);
    }
    pos = dataStart + chunkLen;
  }
  if (!gltf) throw new Error('GLB file is missing its JSON header');

  // Decode embedded textures (colour maps sRGB, data maps linear)
  const texCache = new Map();
  const getTex = async (idx, linear = false) => {
    if (idx == null) return null;
    const key = `${idx}:${linear ? 'lin' : 'srgb'}`;
    if (!texCache.has(key)) {
      texCache.set(key, await decodeTexture(gltf, bin, idx, linear ? THREE.NoColorSpace : THREE.SRGBColorSpace));
    }
    return texCache.get(key);
  };

  // Pre-build materials (standard lit + unlit pair for toggling)
  const materials = [];
  for (const m of gltf.materials || []) {
    const pbr = m.pbrMetallicRoughness || {};
    const f = Array.isArray(pbr.baseColorFactor) ? pbr.baseColorFactor : [1, 1, 1, 1];
    const map = pbr.baseColorTexture ? await getTex(pbr.baseColorTexture.index) : null;
    // glTF packs roughness in G and metalness in B of one texture, which is what three.js reads.
    const mr = pbr.metallicRoughnessTexture ? await getTex(pbr.metallicRoughnessTexture.index, true) : null;
    const normalMap = m.normalTexture ? await getTex(m.normalTexture.index, true) : null;
    const emissiveMap = m.emissiveTexture ? await getTex(m.emissiveTexture.index) : null;
    const opts = {
      color: new THREE.Color().setRGB(f[0] ?? 1, f[1] ?? 1, f[2] ?? 1, THREE.LinearSRGBColorSpace),
      metalness: pbr.metallicFactor ?? 0.0,
      roughness: pbr.roughnessFactor ?? 0.85,
      side: m.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
      transparent: m.alphaMode === 'BLEND' || (f[3] ?? 1) < 0.999,
      opacity: f[3] ?? 1,
      alphaTest: m.alphaMode === 'MASK' ? (m.alphaCutoff ?? 0.5) : 0,
      ...(map ? { map } : {}),
      ...(mr ? { roughnessMap: mr, metalnessMap: mr } : {}),
      ...(normalMap ? { normalMap } : {}),
    };
    if (normalMap && m.normalTexture.scale != null) {
      opts.normalScale = new THREE.Vector2(m.normalTexture.scale, m.normalTexture.scale);
    }
    if (Array.isArray(m.emissiveFactor)) {
      opts.emissive = new THREE.Color().setRGB(m.emissiveFactor[0] || 0, m.emissiveFactor[1] || 0, m.emissiveFactor[2] || 0, THREE.LinearSRGBColorSpace);
    }
    if (emissiveMap) {
      opts.emissiveMap = emissiveMap;
      if (!opts.emissive) opts.emissive = new THREE.Color(1, 1, 1);
    }
    materials.push(opts);
  }

  let totalVertices = 0;
  let totalTriangles = 0;
  let meshCount = 0;
  let photoScanCount = 0;
  const createdGeos = [];
  const createdMats = [];

  const buildMesh = (meshIdx) => {
    const def = gltf.meshes?.[meshIdx];
    if (!def) return null;
    const holder = new THREE.Group();
    if (def.name) holder.name = def.name;
    for (const prim of def.primitives || []) {
      const mode = prim.mode ?? 4; // 4 = TRIANGLES
      if (mode !== 4 && mode !== 0) continue;
      const posAcc = readAccessor(gltf, bin, prim.attributes?.POSITION);
      if (!posAcc) continue;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(posAcc.array, posAcc.itemSize, posAcc.normalized));
      totalVertices += posAcc.array.length / posAcc.itemSize;

      let hasNormal = false;
      if (prim.attributes?.NORMAL != null) {
        const nAcc = readAccessor(gltf, bin, prim.attributes.NORMAL);
        if (nAcc) {
          geo.setAttribute('normal', new THREE.BufferAttribute(nAcc.array, nAcc.itemSize, nAcc.normalized));
          hasNormal = true;
        }
      }
      let hasColor = false;
      if (prim.attributes?.COLOR_0 != null) {
        const cAcc = readAccessor(gltf, bin, prim.attributes.COLOR_0);
        if (cAcc) {
          geo.setAttribute('color', new THREE.BufferAttribute(cAcc.array, cAcc.itemSize, cAcc.normalized));
          hasColor = true;
        }
      }
      if (prim.attributes?.TEXCOORD_0 != null) {
        const uvAcc = readAccessor(gltf, bin, prim.attributes.TEXCOORD_0);
        if (uvAcc) geo.setAttribute('uv', new THREE.BufferAttribute(uvAcc.array, uvAcc.itemSize, uvAcc.normalized));
      }
      if (prim.indices != null) {
        const iAcc = readAccessor(gltf, bin, prim.indices);
        if (iAcc) {
          geo.setIndex(new THREE.BufferAttribute(iAcc.array, 1));
          if (mode === 4) totalTriangles += Math.floor(iAcc.array.length / 3);
        }
      } else if (mode === 4) {
        totalTriangles += Math.floor((posAcc.array.length / posAcc.itemSize) / 3);
      }
      if (mode === 4 && !hasNormal) geo.computeVertexNormals();
      createdGeos.push(geo);

      const baseOpts = prim.material != null && materials[prim.material]
        ? { ...materials[prim.material] }
        : { color: new THREE.Color(0xd8e0ea), metalness: 0.0, roughness: 0.85, side: THREE.DoubleSide };
      if (hasColor) baseOpts.vertexColors = true;
      // Photo-scan meshes (FLiTo & co.): colour lives only in COLOR_0, there is no texture and no
      // metallic/roughness map, so the file's single roughness is a placeholder. Smooth the
      // reconstruction's noisy normals and use a slightly glossier dielectric so the image-based
      // lighting gives real Fresnel highlights instead of flat clay.
      const photoScan = mode === 4 && hasColor && !baseOpts.map;
      if (photoScan) {
        smoothNormals(geo, 2);
        baseOpts.roughness = Math.min(baseOpts.roughness ?? 0.8, 0.62);
        baseOpts.metalness = 0;
      }

      if (mode === 0) {
        const pMat = new THREE.PointsMaterial({ size: 0.015, vertexColors: hasColor, color: hasColor ? 0xffffff : baseOpts.color });
        createdMats.push(pMat);
        holder.add(new THREE.Points(geo, pMat));
      } else {
        const litMat = new THREE.MeshStandardMaterial(baseOpts);
        const unlitMat = new THREE.MeshBasicMaterial({
          color: baseOpts.color,
          vertexColors: !!baseOpts.vertexColors,
          side: baseOpts.side,
          transparent: !!baseOpts.transparent,
          opacity: baseOpts.opacity ?? 1,
          ...(baseOpts.map ? { map: baseOpts.map } : {}),
        });
        createdMats.push(litMat, unlitMat);
        const mesh = new THREE.Mesh(geo, litMat);
        mesh.userData = { litMat, unlitMat, photoScan };
        if (photoScan) photoScanCount++;
        holder.add(mesh);
      }
      meshCount++;
    }
    return holder;
  };

  const buildNode = (nodeIdx) => {
    const def = gltf.nodes?.[nodeIdx];
    if (!def) return null;
    const obj = new THREE.Group();
    if (def.name) obj.name = def.name;
    if (Array.isArray(def.matrix) && def.matrix.length === 16) {
      const m = new THREE.Matrix4().fromArray(def.matrix);
      m.decompose(obj.position, obj.quaternion, obj.scale);
    } else {
      if (Array.isArray(def.translation)) obj.position.fromArray(def.translation);
      if (Array.isArray(def.rotation)) obj.quaternion.fromArray(def.rotation);
      if (Array.isArray(def.scale)) obj.scale.fromArray(def.scale);
    }
    if (def.mesh != null) {
      const m = buildMesh(def.mesh);
      if (m) obj.add(m);
    }
    for (const ci of def.children || []) {
      const ch = buildNode(ci);
      if (ch) obj.add(ch);
    }
    return obj;
  };

  const root = new THREE.Group();
  const sceneIdx = gltf.scene ?? 0;
  const rootNodes = gltf.scenes?.[sceneIdx]?.nodes || (gltf.nodes?.length ? [0] : []);
  for (const ni of rootNodes) {
    const ch = buildNode(ni);
    if (ch) root.add(ch);
  }
  if (!meshCount) throw new Error('GLB file contained no renderable geometry');

  return {
    group: root,
    stats: { vertices: Math.round(totalVertices), triangles: Math.round(totalTriangles), meshes: meshCount, photoScan: photoScanCount > 0 },
    dispose() {
      for (const g of createdGeos) g.dispose();
      for (const m of createdMats) m.dispose();
      for (const t of texCache.values()) t?.dispose?.();
    },
  };
}

// Open the interactive 3D viewer in its own full-page tab (viewer3d.html?src=...).
// `src` is an API path like /api/hub/artifacts/<id> (fetched with the sign-in header inside the tab)
// or a plain http(s) URL. `name` is shown in the tab title.
export function openViewerTab(src, name = '3D model') {
  const q = new URLSearchParams();
  if (/^https?:\/\//i.test(src)) q.set('url', src); else q.set('src', src);
  if (name) q.set('name', String(name));
  const here = new URL('viewer3d.html', document.baseURI);
  const w = window.open(`${here.pathname}?${q.toString()}`, '_blank', 'noopener');
  if (!w) {
    try { window.location.href = `${here.pathname}?${q.toString()}`; } catch { /* ignore */ }
  }
  return w;
}

function fmtCount(n) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

// Mount an interactive 3D viewer into `container`.
// `source`: blob/http URL string, ArrayBuffer, or () => Promise<ArrayBuffer>.
export function mountModelViewer(container, source, { compact = false } = {}) {
  container.classList.add('v3d-wrap');
  if (compact) container.classList.add('v3d-compact');
  container.innerHTML = `
    <div class="v3d-stage" aria-label="Interactive 3D model viewer"></div>
    <div class="v3d-msg"><span class="pp-spin"></span>Loading 3D model…</div>
    <div class="v3d-stats hidden"></div>
    <div class="v3d-bar hidden" role="toolbar" aria-label="3D viewer controls">
      <button type="button" data-v3d="spin" class="on" title="Auto-rotate">↻ Spin</button>
      <button type="button" data-v3d="unlit" title="Toggle unlit vertex colours">☀ Unlit</button>
      <button type="button" data-v3d="wire" title="Toggle wireframe">▦ Wire</button>
      <button type="button" data-v3d="reset" title="Reset camera (double-click)">⟲ Reset</button>
    </div>
    <div class="v3d-hint hidden">Drag to orbit · Scroll / pinch to zoom · Right-drag to pan</div>`;

  const stage = container.querySelector('.v3d-stage');
  const msgEl = container.querySelector('.v3d-msg');
  const statsEl = container.querySelector('.v3d-stats');
  const barEl = container.querySelector('.v3d-bar');
  const hintEl = container.querySelector('.v3d-hint');

  let disposed = false;
  let raf = 0;
  let ro = null;
  let renderer = null;
  let parsed = null;
  let gridGeo = null;
  let gridMat = null;
  let shadowGeo = null;
  let shadowMat = null;
  let envRT = null;
  const cleanups = [];

  const showError = (err) => {
    if (disposed) return;
    msgEl.classList.remove('hidden');
    msgEl.classList.add('bad');
    msgEl.textContent = `Could not display 3D model: ${err?.message || String(err)}`;
  };

  (async () => {
    try {
      let buf;
      if (typeof source === 'function') buf = await source();
      else if (source instanceof ArrayBuffer) buf = source;
      else {
        const res = await fetch(source);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        buf = await res.arrayBuffer();
      }
      if (disposed) return;

      parsed = await parseGlb(buf);
      if (disposed) { parsed.dispose(); return; }

      try {
        renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
      } catch (e) {
        throw new Error(`WebGL unavailable (${e.message || 'no GPU context'})`);
      }
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      // Khronos PBR Neutral keeps base colours true (ACES darkens and desaturates mid-tones,
      // which made the already dark photo-scan colours look muddy).
      renderer.toneMapping = THREE.NeutralToneMapping ?? THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.08;
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      stage.append(renderer.domElement);

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(40, 1, 0.01, 200);

      // Image-based lighting does most of the work; one soft key light adds shape and the
      // ground shadow. (Photo-scan colours already contain the photo's shading, so the direct
      // light is kept gentle to avoid doubling it.)
      envRT = buildStudioEnvironment(renderer);
      scene.environment = envRT.texture;
      scene.add(new THREE.HemisphereLight(0xeef4ff, 0x30323a, 0.35));
      const key = new THREE.DirectionalLight(0xfff6ea, 1.35);
      key.position.set(2.2, 4.5, 2.8);
      key.castShadow = true;
      key.shadow.mapSize.set(2048, 2048);
      key.shadow.bias = -0.0004;
      key.shadow.normalBias = 0.02;
      key.shadow.radius = 6;
      Object.assign(key.shadow.camera, { left: -1.6, right: 1.6, top: 1.6, bottom: -1.6, near: 0.5, far: 12 });
      scene.add(key);

      // Center & normalize model so radius ≈ 1
      const modelRoot = new THREE.Group();
      modelRoot.add(parsed.group);
      modelRoot.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(parsed.group);
      const center = box.getCenter(new THREE.Vector3());
      const size = box.getSize(new THREE.Vector3());
      const maxDim = Math.max(size.x, size.y, size.z) || 1;
      const scale = 1.8 / maxDim;
      parsed.group.position.sub(center).multiplyScalar(scale);
      parsed.group.scale.multiplyScalar(scale);
      scene.add(modelRoot);

      // Subtle studio turntable ring beneath the model
      const normBox = new THREE.Box3().setFromObject(modelRoot);
      const floorY = normBox.min.y - 0.02;
      const ring = new THREE.PolarGridHelper(1.25, 12, 4, 48, 0x3a4556, 0x242c38);
      ring.position.y = floorY;
      ring.material.transparent = true;
      ring.material.opacity = 0.45;
      gridGeo = ring.geometry;
      gridMat = ring.material;
      scene.add(ring);

      // Transparent shadow catcher: a soft contact shadow grounds the model (the biggest single
      // realism cue for a floating scan).
      shadowGeo = new THREE.CircleGeometry(2.4, 64);
      shadowMat = new THREE.ShadowMaterial({ opacity: 0.5 });
      const catcher = new THREE.Mesh(shadowGeo, shadowMat);
      catcher.rotation.x = -Math.PI / 2;
      catcher.position.y = floorY + 0.002;
      catcher.receiveShadow = true;
      scene.add(catcher);
      parsed.group.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = !o.userData?.photoScan; } });

      // Spherical orbit state
      const DEFAULT_VIEW = { theta: 0.55, phi: 1.22, dist: 3.1, tx: 0, ty: 0, tz: 0 };
      const cur = { ...DEFAULT_VIEW };
      const dst = { ...DEFAULT_VIEW };
      let autoSpin = true;
      let unlit = false;
      let wireframe = false;
      let dragging = false;

      const applyCamera = () => {
        const sp = Math.sin(cur.phi);
        camera.position.set(
          cur.tx + cur.dist * sp * Math.sin(cur.theta),
          cur.ty + cur.dist * Math.cos(cur.phi),
          cur.tz + cur.dist * sp * Math.cos(cur.theta),
        );
        camera.lookAt(cur.tx, cur.ty, cur.tz);
      };
      applyCamera();

      // Pointer & touch orbit / pan / pinch-zoom
      const ptrs = new Map();
      let mode = null; // 'orbit' | 'pan' | 'pinch'
      let lastX = 0, lastY = 0, lastPinch = 0;
      const dom = renderer.domElement;

      const onDown = (e) => {
        e.preventDefault();
        dom.setPointerCapture?.(e.pointerId);
        ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
        dragging = true;
        if (ptrs.size === 2) {
          const [a, b] = [...ptrs.values()];
          lastPinch = Math.hypot(a.x - b.x, a.y - b.y) || 1;
          mode = 'pinch';
        } else {
          lastX = e.clientX; lastY = e.clientY;
          mode = (e.button === 2 || e.shiftKey) ? 'pan' : 'orbit';
        }
      };
      const onMove = (e) => {
        if (!ptrs.has(e.pointerId)) return;
        ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (mode === 'pinch' && ptrs.size === 2) {
          const [a, b] = [...ptrs.values()];
          const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
          dst.dist = Math.min(10, Math.max(0.65, dst.dist * (lastPinch / d)));
          lastPinch = d;
          return;
        }
        const dx = e.clientX - lastX;
        const dy = e.clientY - lastY;
        lastX = e.clientX; lastY = e.clientY;
        if (mode === 'orbit') {
          dst.theta -= dx * 0.009;
          dst.phi = Math.min(Math.PI - 0.08, Math.max(0.08, dst.phi - dy * 0.009));
        } else if (mode === 'pan') {
          const right = new THREE.Vector3().setFromMatrixColumn(camera.matrix, 0);
          const up = new THREE.Vector3().setFromMatrixColumn(camera.matrix, 1);
          const k = dst.dist * 0.0018;
          dst.tx -= right.x * dx * k - up.x * dy * k;
          dst.ty -= right.y * dx * k - up.y * dy * k;
          dst.tz -= right.z * dx * k - up.z * dy * k;
        }
      };
      const onUp = (e) => {
        ptrs.delete(e.pointerId);
        if (ptrs.size === 0) { dragging = false; mode = null; }
        else if (ptrs.size === 1) {
          const [p] = [...ptrs.values()];
          lastX = p.x; lastY = p.y; mode = 'orbit';
        }
      };
      const onWheel = (e) => {
        e.preventDefault();
        const factor = Math.exp((e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY) * 0.0014);
        dst.dist = Math.min(10, Math.max(0.65, dst.dist * factor));
      };
      const onDbl = () => { Object.assign(dst, DEFAULT_VIEW); };
      const onCtx = (e) => e.preventDefault();

      dom.addEventListener('pointerdown', onDown);
      dom.addEventListener('pointermove', onMove);
      dom.addEventListener('pointerup', onUp);
      dom.addEventListener('pointercancel', onUp);
      dom.addEventListener('wheel', onWheel, { passive: false });
      dom.addEventListener('dblclick', onDbl);
      dom.addEventListener('contextmenu', onCtx);
      cleanups.push(() => {
        dom.removeEventListener('pointerdown', onDown);
        dom.removeEventListener('pointermove', onMove);
        dom.removeEventListener('pointerup', onUp);
        dom.removeEventListener('pointercancel', onUp);
        dom.removeEventListener('wheel', onWheel);
        dom.removeEventListener('dblclick', onDbl);
        dom.removeEventListener('contextmenu', onCtx);
      });

      // Toolbar actions
      const updateMaterials = () => {
        parsed.group.traverse((obj) => {
          if (!obj.isMesh || !obj.userData?.litMat) return;
          obj.material = unlit ? obj.userData.unlitMat : obj.userData.litMat;
          obj.material.wireframe = wireframe;
        });
      };
      const onBarClick = (e) => {
        const b = e.target.closest('[data-v3d]');
        if (!b) return;
        const act = b.dataset.v3d;
        if (act === 'spin') { autoSpin = !autoSpin; b.classList.toggle('on', autoSpin); }
        else if (act === 'unlit') { unlit = !unlit; b.classList.toggle('on', unlit); updateMaterials(); }
        else if (act === 'wire') { wireframe = !wireframe; b.classList.toggle('on', wireframe); updateMaterials(); }
        else if (act === 'reset') { Object.assign(dst, DEFAULT_VIEW); }
      };
      barEl.addEventListener('click', onBarClick);
      cleanups.push(() => barEl.removeEventListener('click', onBarClick));

      // Resize handling
      const resize = () => {
        if (disposed || !renderer) return;
        const w = Math.max(120, stage.clientWidth || 320);
        const h = Math.max(120, stage.clientHeight || (compact ? 220 : 420));
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h, false);
      };
      resize();
      if (typeof ResizeObserver === 'function') {
        ro = new ResizeObserver(resize);
        ro.observe(stage);
      }

      // Reveal UI
      msgEl.classList.add('hidden');
      barEl.classList.remove('hidden');
      if (!compact) hintEl.classList.remove('hidden');
      const { triangles, vertices } = parsed.stats;
      statsEl.textContent = `${fmtCount(triangles)} tris · ${fmtCount(vertices)} verts`;
      statsEl.classList.remove('hidden');

      // Animation loop
      let prevT = performance.now();
      const tick = (now) => {
        if (disposed) return;
        raf = requestAnimationFrame(tick);
        const dt = Math.min(0.1, (now - prevT) / 1000);
        prevT = now;
        if (autoSpin && !dragging) dst.theta += dt * 0.45;
        const damp = 1 - Math.exp(-12 * dt);
        cur.theta += (dst.theta - cur.theta) * damp;
        cur.phi += (dst.phi - cur.phi) * damp;
        cur.dist += (dst.dist - cur.dist) * damp;
        cur.tx += (dst.tx - cur.tx) * damp;
        cur.ty += (dst.ty - cur.ty) * damp;
        cur.tz += (dst.tz - cur.tz) * damp;
        applyCamera();
        renderer.render(scene, camera);
      };
      raf = requestAnimationFrame(tick);
    } catch (err) {
      showError(err);
    }
  })();

  return {
    dispose() {
      if (disposed) return;
      disposed = true;
      cancelAnimationFrame(raf);
      ro?.disconnect?.();
      for (const fn of cleanups) { try { fn(); } catch { /* ignore */ } }
      parsed?.dispose?.();
      gridGeo?.dispose?.();
      gridMat?.dispose?.();
      shadowGeo?.dispose?.();
      shadowMat?.dispose?.();
      envRT?.dispose?.();
      renderer?.dispose?.();
      renderer?.domElement?.remove?.();
      renderer = null;
    },
  };
}
