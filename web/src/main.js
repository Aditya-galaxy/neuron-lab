// Neuron Lab — explore a real piece of mouse visual cortex (MICrONS) in 3D.
// Units: micrometres. Data y = cortical depth (pia -> white matter); the root group flips it so the surface is up.
import * as THREE from 'three';
import { computeBoundsTree, acceleratedRaycast } from 'three-mesh-bvh';
import { loadShape, doneWithShapes } from './cellshape.js';
import { fetchBytes } from './fetchbytes.js';
THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
THREE.Mesh.prototype.raycast = acceleratedRaycast; // fast picking on the 148 detailed neuron meshes
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { CSS2DRenderer, CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { startHands, stopHands } from './hands.js';
import { toggleVoice } from './voice.js';
import { createSynapseView } from './synapse.js';
import { createMoleculeView } from './molecules.js';
import { setupVR } from './vr.js';
import { createGeneView } from './genes.js';
import { createRecorder } from './recorder.js';
import { analyzeProbe, createProbeGraphics } from './probe.js';

const $ = (id) => document.getElementById(id);
const GCAMP = new THREE.Color(0.35, 1.0, 0.5);   // GCaMP emission ~510 nm
const LAYER_COLORS = { 'L2/3': new THREE.Color('#7fb3ff'), L4: new THREE.Color('#ffd36e'), L5: new THREE.Color('#ff7fa0') };

// ---------- renderer / scene ----------
const stage = $('stage');
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
stage.appendChild(renderer.domElement);
const labels = new CSS2DRenderer();
labels.setSize(innerWidth, innerHeight);
Object.assign(labels.domElement.style, { position: 'fixed', inset: '0', pointerEvents: 'none' });
stage.appendChild(labels.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(38, innerWidth / innerHeight, 1, 30000);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
const HOME = { pos: new THREE.Vector3(420, 260, 1850), target: new THREE.Vector3(0, 0, 0) };
function resetView() { camera.position.copy(HOME.pos); controls.target.copy(HOME.target); controls.update(); }
resetView();

scene.add(new THREE.HemisphereLight(0xffffff, 0x223322, 1.1));
const sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.position.set(600, 900, 1200); scene.add(sun);

const composer = new EffectComposer(renderer);
const renderPass = new RenderPass(scene, camera);
composer.addPass(renderPass);
const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.9, 0.55, 0.12);
composer.addPass(bloom);
composer.addPass(new OutputPass());

const root = new THREE.Group();
root.scale.set(1, -1, 1); // data y grows with depth; flip so the brain surface is at the top
scene.add(root);

// ---------- state ----------
const S = {
  mode: 'fluor', colorBy: 'activity', t: 0, playing: false, speed: 10,
  layersOn: { 'L2/3': true, L4: true, L5: true }, selected: -1,
  show: { somas: true, meshes: true, edges: true, em: true, activity: true },
};
let statsBase = '', statsExtra = '';
function updateStats(extra) { if (extra !== undefined) statsExtra = extra; $('stats').textContent = statsBase + (synIndex.length ? ` · ${synIndex.length} synapses to zoom into` : '') + statsExtra; }
let ready = false, N, NN, BINS, act, edges, nE, somas, edgeLines, emPlane, pulses;
// virtual probe state (declared early: the frame loop reads it)
const P = { placing: false, center: null, r: 60, res: null, set: new Set(), g: null };
const meshes = []; // { i, mesh, matFluor, matSolid }
const outDeg = [], inDeg = [];

// ---------- load ----------
async function bin(url, T) { return new T(await fetchBytes(url)); }
async function json(url) { return JSON.parse(new TextDecoder().decode(await fetchBytes(url))); }
async function load() {
  // the cells and their connections (0.3 MB) are enough to show and explore; everything else follows behind them
  const [meta, e] = await Promise.all([json('/data/neurons.json'), bin('/data/edges.bin', Uint32Array)]);
  N = meta.neurons; NN = N.length; BINS = meta.bins;
  edges = e; nE = edges.length / 3;
  for (let i = 0; i < NN; i++) { outDeg[i] = 0; inDeg[i] = 0; }
  for (let k = 0; k < nE; k++) { outDeg[edges[3 * k]]++; inDeg[edges[3 * k + 1]]++; }
  statsBase = `${NN.toLocaleString()} neurons · ${meta.meshes} full shapes · ${nE.toLocaleString()} connections`; updateStats();
  $('scrub').max = BINS - 0.01;

  buildSomas(); buildEdges(); buildPulses(); buildLayerGuides();
  applyMode(S.mode, true);
  ready = true;
  $('loading').style.opacity = 0; setTimeout(() => $('loading').remove(), 600);
  loadSynapseIndex().catch((err) => console.error(err));
  loadRest(N.filter((n) => n.mesh).map((n) => n.i));
}

// What is still on its way, or did not arrive, in a small line above the controls
const pend = { activity: 'activity', em: 'tissue image', shapes: 'cell shapes' }, failed = [];
function showPending() {
  const w = Object.values(pend), t = [w.length ? `Loading ${w.join(' · ')}` : '', failed.length ? `Could not load ${failed.join(', ')}. Reload to try again.` : ''].filter(Boolean).join(' · ');
  $('pending').textContent = t; $('pending').classList.toggle('hidden', !t);
}
async function loadRest(ids) {
  const part = async (key, job) => { const name = pend[key]; try { await job(); } catch (err) { failed.push(key === 'shapes' ? 'some cell shapes' : name); console.error(err); } delete pend[key]; showPending(); };
  showPending();
  await part('activity', async () => {
    const x = await bin('/data/activity.bin', Uint8Array); if (x.length !== NN * BINS) throw new Error('activity.bin is incomplete');
    act = x; if (P.center) updateProbe();
  });
  await part('em', async () => { await buildEM(); styleEM(); emPlane.visible = S.show.em; });
  await part('shapes', () => loadMeshes(ids));
}
const noActivity = () => (pend.activity ? 'Activity is still loading…' : 'Activity could not be loaded.');

function buildSomas() {
  const geo = new THREE.IcosahedronGeometry(5.5, 1);
  somas = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial({ color: 0xffffff }), NN);
  updateSomaMatrices();
  for (let i = 0; i < NN; i++) somas.setColorAt(i, new THREE.Color(0.1, 0.1, 0.1));
  root.add(somas);
}
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _p = new THREE.Vector3();
function visible(i) { return S.layersOn[N[i].layer] !== false; }
// with the dots switched off, the selected cell, its partners and the cells in the probe still show
function dotShown(i) { return visible(i) && (S.show.somas || i === S.selected || selPartners.has(i) || P.set.has(i)); }
function updateSomaMatrices() {
  // in the tissue views the marker ball would cover the selected cell's real body
  const bare = S.mode !== 'fluor' && meshes.some((m) => m.i === S.selected && S.show.meshes && visible(m.i)) ? S.selected : -1;
  for (let i = 0; i < NN; i++) {
    const n = N[i], k = !dotShown(i) || i === bare ? 0 : i === S.selected ? 2.2 : 1;
    _m.compose(_p.set(n.p[0], n.p[1], n.p[2]), _q, _s.set(k, k, k));
    somas.setMatrixAt(i, _m);
  }
  somas.instanceMatrix.needsUpdate = true;
  somas.visible = S.show.somas || S.selected >= 0 || P.set.size > 0;
  somas.computeBoundingSphere();
}

function buildEdges() {
  const pos = new Float32Array(nE * 6), col = new Float32Array(nE * 6);
  for (let k = 0; k < nE; k++) {
    const a = N[edges[3 * k]].p, b = N[edges[3 * k + 1]].p;
    pos.set(a, 6 * k); pos.set(b, 6 * k + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  edgeLines = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
  root.add(edgeLines);
}

// Illustrative signal pulses that travel along measured connections when the presynaptic cell is active.
function buildPulses() {
  const MAX = 2500;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX * 3), 3));
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(MAX * 3), 3));
  const sprite = (() => { const c = document.createElement('canvas'); c.width = c.height = 32; const x = c.getContext('2d');
    const gr = x.createRadialGradient(16, 16, 0, 16, 16, 16); gr.addColorStop(0, '#fff'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = gr; x.fillRect(0, 0, 32, 32); return new THREE.CanvasTexture(c); })();
  const pts = new THREE.Points(g, new THREE.PointsMaterial({ size: 9, map: sprite, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
  pts.frustumCulled = false;
  root.add(pts);
  pulses = { pts, MAX, edge: new Int32Array(MAX).fill(-1), age: new Float32Array(MAX), next: 0 };
}

function buildLayerGuides() {
  const ys = {}, cnt = {};
  let maxX = -Infinity, minX = Infinity, minZ = Infinity, minY = Infinity, maxY = -Infinity;
  for (const n of N) { ys[n.layer] = (ys[n.layer] || 0) + n.p[1]; cnt[n.layer] = (cnt[n.layer] || 0) + 1;
    minX = Math.min(minX, n.p[0]); maxX = Math.max(maxX, n.p[0]); minZ = Math.min(minZ, n.p[2]); minY = Math.min(minY, n.p[1]); maxY = Math.max(maxY, n.p[1]); }
  const add = (text, y, cls = 'layer-label') => { const d = document.createElement('div'); d.className = cls; d.textContent = text;
    const o = new CSS2DObject(d); o.position.set(maxX + 70, y, minZ); root.add(o); };
  for (const L of Object.keys(ys)) if (LAYER_COLORS[L]) add(`Layer ${L.slice(1)}`, ys[L] / cnt[L]); // some cells have no layer call
  add('↑ brain surface (pia)', minY - 70);
  add('↓ toward white matter', maxY + 70);
  // 100 µm scale bar
  const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(minX, maxY + 120, minZ), new THREE.Vector3(minX + 100, maxY + 120, minZ)]);
  root.add(new THREE.Line(g, new THREE.LineBasicMaterial({ color: 0x9aa39c })));
  const d = document.createElement('div'); d.className = 'layer-label'; d.textContent = '100 µm';
  const o = new CSS2DObject(d); o.position.set(minX + 50, maxY + 140, minZ); root.add(o);

  const lb = $('layers');
  for (const L of Object.keys(S.layersOn)) {
    const b = document.createElement('button'); b.textContent = L; b.style.borderColor = '#' + LAYER_COLORS[L].getHexString();
    b.onclick = () => { S.layersOn[L] = !S.layersOn[L]; b.classList.toggle('off', !S.layersOn[L]); refreshVisibility(); };
    lb.appendChild(b);
  }
  const cb = document.createElement('select'); cb.id = 'colorBy'; cb.setAttribute('aria-label', 'Colour neurons by');
  cb.innerHTML = '<option value="activity">Colour: activity</option><option value="orientation">Colour: preferred orientation</option><option value="layer">Colour: layer</option>';
  Object.assign(cb.style, { marginTop: '8px', width: '100%', font: 'inherit', fontSize: '12px', background: 'rgba(255,255,255,.06)', color: 'inherit', border: '1px solid rgba(255,255,255,.1)', borderRadius: '6px', padding: '4px' });
  cb.onchange = () => { S.colorBy = cb.value; };
  lb.after(cb);
}

async function buildEM() {
  const info = await json('/data/em_slice.json');
  const pic = URL.createObjectURL(new Blob([await fetchBytes('/data/em_slice.jpg')], { type: 'image/jpeg' }));
  const tex = await new THREE.TextureLoader().loadAsync(pic).finally(() => URL.revokeObjectURL(pic));
  tex.flipY = false; tex.colorSpace = THREE.NoColorSpace; tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const w = info.max[0] - info.min[0], h = info.max[1] - info.min[1];
  const mat = new THREE.ShaderMaterial({
    uniforms: { map: { value: tex }, opacity: { value: 1 }, tint: { value: new THREE.Color(1, 1, 1) }, lo: { value: 0.80 }, hi: { value: 0.965 }, gamma: { value: 1.1 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `uniform sampler2D map; uniform float opacity, lo, hi, gamma; uniform vec3 tint; varying vec2 vUv;
      void main(){ float v = texture2D(map, vUv).r; if (v < 0.012) discard;
        v = pow(clamp((v - lo) / (hi - lo), 0.0, 1.0), gamma);
        gl_FragColor = vec4(tint * v, opacity); }`,
    transparent: true, side: THREE.DoubleSide, depthWrite: false,
  });
  emPlane = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
  emPlane.position.set((info.min[0] + info.max[0]) / 2, (info.min[1] + info.max[1]) / 2, info.min[2]);
  root.add(emPlane);
}

// The neuron someone selects gets a finer shape (about 200 KB). The last few stay; older ones go back to the light shape.
const FINE_KEPT = 4, fine = []; let fineAsked = 0;
async function refine(i) {
  const m = meshes.find((x) => x.i === i); if (!m) return; // no 3D shape, or not here yet: loadMeshes calls again
  if (m.light) { fine.splice(fine.indexOf(m), 1); fine.push(m); return; }
  if (m.asked) return; m.asked = true; fineAsked++; pend.fine = 'finer shape'; showPending();
  try {
    const { pos, idx } = await loadShape(i, 'fine'), g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setIndex(new THREE.BufferAttribute(idx, 1)); g.computeVertexNormals(); g.computeBoundingSphere(); // no search tree: only a click ever looks through it
    m.light = m.mesh.geometry; m.mesh.geometry = g; fine.push(m);
    while (fine.length > FINE_KEPT) { const k = fine.findIndex((x) => x.i !== S.selected), [old] = fine.splice(k, 1); old.mesh.geometry.dispose(); old.mesh.geometry = old.light; old.light = null; }
  } catch (err) { console.warn(err); if (S.selected === i) toast('The finer shape did not load; this is the lighter one.', 3500); }
  m.asked = false; if (!--fineAsked) { delete pend.fine; if (!pend.shapes) doneWithShapes(); showPending(); }
}

async function loadMeshes(ids) {
  let done = 0;
  const one = async (i) => {
    const { pos, idx } = await loadShape(i);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.computeVertexNormals(); g.computeBoundingSphere(); g.computeBoundsTree();
    const shade = 0.82 + 0.18 * ((i * 2654435761) % 1000) / 1000;
    const matFluor = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false });
    const matSolid = new THREE.MeshStandardMaterial({ color: new THREE.Color(shade, shade * 0.99, shade * 0.95), roughness: 0.55, metalness: 0, transparent: true });
    const mesh = new THREE.Mesh(g, matFluor); mesh.userData.i = i;
    meshes.push({ i, mesh, matFluor, matSolid, shade });
    mesh.visible = S.show.meshes && visible(i);
    root.add(mesh); styleMesh(meshes[meshes.length - 1]); if (S.selected === i) { updateSomaMatrices(); refine(i); }
    pend.shapes = `cell shapes ${++done} of ${ids.length}`; showPending();
  };
  // eight at a time; whenever one is in (or has failed), the next to start is the one whose cell lies nearest the centre of the view
  let lost = 0; const left = new Set(ids), c = new THREE.Vector3(), centre = () => root.worldToLocal(c.copy(controls.target));
  const next = () => { const q = centre(); let best, bd = Infinity; for (const i of left) { const p = N[i].p, d = (p[0] - q.x) ** 2 + (p[1] - q.y) ** 2 + (p[2] - q.z) ** 2; if (d < bd) { bd = d; best = i; } } left.delete(best); return best; };
  const line = async () => { while (left.size) { const i = next(); try { await one(i); } catch (err) { lost++; console.error(err); } } };
  await Promise.all(Array.from({ length: 8 }, line));
  if (!fineAsked) doneWithShapes();
  refreshVisibility();
  if (lost) throw new Error(`${lost} of ${ids.length} shapes did not load`);
}

// ---------- modes ----------
// somas: 12,894 dots would cover the tissue in the last two views, so they start off there; each view keeps the visitor's own choice
// emTint below 1 shows the tissue image darker than it was taken, so the shapes in front of it stand out
const MODES = {
  fluor: { bg: 0x000000, emOpacity: 0.035, emTint: [0.5, 0.75, 0.55], bloom: 0.95, activity: true, somas: true, fog: null,
    note: 'Two-photon view: neurons carry GCaMP, a protein that glows green when calcium rushes in as a neuron fires.' },
  em: { bg: 0x0c0c0d, emOpacity: 1, emTint: [0.13, 0.13, 0.13], bloom: 0.15, activity: false, somas: false, fog: null,
    note: 'Electron microscope view: real grayscale tissue at nanometre detail. EM sees structure only, so activity is off. The tissue image is darkened so the cells stand out.' },
  tissue: { bg: 0x120807, emOpacity: 0.55, emTint: [0.34, 0.225, 0.2], bloom: 0.25, activity: false, somas: false, fog: 0x2a1512,
    note: 'Approximate fresh gray matter: pinkish-beige; unstained cells are nearly transparent, so shapes are shown faintly. The tissue image is darkened.' },
};
function styleEM() { const M = MODES[S.mode]; if (emPlane) { emPlane.material.uniforms.opacity.value = M.emOpacity; emPlane.material.uniforms.tint.value.setRGB(...M.emTint); } }
function applyMode(mode, silent) {
  S.mode = mode; const M = MODES[mode];
  document.querySelectorAll('.modes button').forEach((b) => b.classList.toggle('on', b.dataset.mode === mode));
  scene.background = new THREE.Color(M.bg);
  scene.fog = M.fog ? new THREE.FogExp2(M.fog, 0.00045) : null;
  bloom.strength = M.bloom;
  styleEM();
  S.show.activity = M.activity; $('showActivity').checked = M.activity;
  S.show.somas = M.somas; $('showSomas').checked = M.somas; refreshVisibility();
  meshes.forEach(styleMesh);
  if (!silent) toast(M.note);
}
function styleMesh(m) {
  const fl = S.mode === 'fluor';
  m.mesh.material = fl ? m.matFluor : m.matSolid;
  if (!fl) {
    const t = S.mode === 'tissue';
    m.matSolid.color.setRGB(t ? 0.93 : m.shade, t ? 0.78 : m.shade * 0.99, t ? 0.74 : m.shade * 0.95);
    m.base = m.matSolid.color.clone();
    m.matSolid.opacity = t ? 0.35 : 1; m.matSolid.depthWrite = !t;
  }
}

// ---------- per-frame colouring ----------
function a(i, t) { if (!act) return 0; const b0 = Math.floor(t) % BINS, b1 = (b0 + 1) % BINS, f = t - Math.floor(t);
  return (act[i * BINS + b0] * (1 - f) + act[i * BINS + b1] * f) / 255; }
const _c = new THREE.Color(), _hsl = new THREE.Color();
function baseColor(i, out) {
  const n = N[i];
  if (S.colorBy === 'orientation') return n.ori == null ? out.setRGB(0.35, 0.35, 0.35) : out.setHSL(n.ori / 180, 0.85, 0.55);
  if (S.colorBy === 'layer') return out.copy(LAYER_COLORS[n.layer] || _hsl.setRGB(0.6, 0.6, 0.6));
  return S.mode === 'fluor' ? out.copy(GCAMP) : out.setRGB(0.85, 0.85, 0.82);
}
function intensity(i) {
  if (!S.show.activity || !act) return S.mode === 'fluor' ? 0.08 : 0.28; // brighter, 12,894 glowing cells merge into one white block
  const x = a(i, S.t); return S.mode === 'fluor' ? 0.04 + 1.8 * x * x * x : 0.2 + 0.9 * x * x;
}
const selPartners = new Set();
function colourFrame(dt) {
  const hasSel = S.selected >= 0;
  for (let i = 0; i < NN; i++) {
    baseColor(i, _c).multiplyScalar(intensity(i));
    if (hasSel && i !== S.selected && !selPartners.has(i)) _c.multiplyScalar(0.18);
    else if (!hasSel && P.res && !P.set.has(i)) _c.multiplyScalar(0.15);
    if (i === S.selected) _c.setRGB(2.2, 2.2, 2.2);
    somas.setColorAt(i, _c);
  }
  somas.instanceColor.needsUpdate = true;

  for (const m of meshes) {
    if (S.mode === 'fluor') { baseColor(m.i, m.matFluor.color).multiplyScalar(0.55 * intensity(m.i)); if (hasSel && m.i !== S.selected && !selPartners.has(m.i)) m.matFluor.color.multiplyScalar(0.25); }
    if (m.base) m.matSolid.color.copy(m.base).multiplyScalar(!hasSel || m.i === S.selected ? 1 : selPartners.has(m.i) ? 0.5 : 0.18);
    if (S.mode !== 'fluor' && m.i === S.selected) { if (S.mode === 'em') { m.matSolid.color.setRGB(1, 0.42, 0.08); m.matSolid.emissive.setRGB(0.16, 0.06, 0.0); } else m.matSolid.emissive.setRGB(0.75, 0.32, 0.0); } // the selected cell, in orange; little glow where the cells are solid, so its shading shows
    else if (S.mode !== 'fluor') m.matSolid.emissive.copy(S.show.activity ? baseColor(m.i, _c).multiplyScalar(0.8 * a(m.i, S.t) ** 2) : _c.setRGB(0, 0, 0));
  }

  const col = edgeLines.geometry.attributes.color.array;
  const base = S.mode === 'fluor' ? 0.035 : S.mode === 'em' ? 0.08 : 0.06;
  for (let k = 0; k < nE; k++) {
    const pre = edges[3 * k], post = edges[3 * k + 1], syn = Math.min(edges[3 * k + 2], 6) / 6;
    let v = base * (0.5 + syn);
    if (S.show.activity) v += 0.35 * a(pre, S.t) ** 3 * (0.4 + syn);
    if (hasSel) v = (pre === S.selected || post === S.selected) ? 0.9 : v * 0.15;
    const r = hasSel && pre === S.selected ? 1.0 : hasSel && post === S.selected ? 0.45 : S.mode === 'fluor' ? 0.4 * v : v;
    const g = hasSel && post === S.selected ? 0.75 : v, b = hasSel && post === S.selected ? 1.0 : S.mode === 'fluor' ? 0.55 * v : v;
    col[6 * k] = col[6 * k + 3] = r; col[6 * k + 1] = col[6 * k + 4] = g; col[6 * k + 2] = col[6 * k + 5] = b;
  }
  edgeLines.geometry.attributes.color.needsUpdate = true;

  // pulses (illustrative): spawn on active presynaptic cells, travel to the postsynaptic cell in ~0.7 s
  const Q = pulses, pos = Q.pts.geometry.attributes.position.array, pc = Q.pts.geometry.attributes.color.array;
  if (S.playing && S.show.activity && S.show.edges) {
    for (let k = 0; k < nE; k++) {
      const pre = edges[3 * k];
      if (!visible(pre) || !visible(edges[3 * k + 1])) continue;
      if (Math.random() < dt * 3.0 * a(pre, S.t) ** 4) { const j = Q.next; Q.next = (Q.next + 1) % Q.MAX; Q.edge[j] = k; Q.age[j] = 0; }
    }
  }
  for (let j = 0; j < Q.MAX; j++) {
    const k = Q.edge[j];
    if (k < 0) { pc[3 * j] = pc[3 * j + 1] = pc[3 * j + 2] = 0; continue; }
    Q.age[j] += dt / 0.7;
    if (Q.age[j] >= 1) { Q.edge[j] = -1; continue; }
    const A = N[edges[3 * k]].p, B = N[edges[3 * k + 1]].p, u = Q.age[j];
    for (let d = 0; d < 3; d++) pos[3 * j + d] = A[d] + (B[d] - A[d]) * u;
    const fade = Math.sin(Math.PI * u);
    baseColor(edges[3 * k], _c).multiplyScalar(1.4 * fade);
    pc[3 * j] = _c.r; pc[3 * j + 1] = _c.g; pc[3 * j + 2] = _c.b;
  }
  Q.pts.geometry.attributes.position.needsUpdate = true; Q.pts.geometry.attributes.color.needsUpdate = true;
}

function refreshVisibility() {
  if (!edgeLines) return; // a view key pressed before the cells are in
  edgeLines.visible = S.show.edges; pulses.pts.visible = S.show.edges && S.show.activity;
  if (emPlane) emPlane.visible = S.show.em;
  for (const m of meshes) m.mesh.visible = S.show.meshes && visible(m.i);
  updateSomaMatrices();
  // hide edges touching hidden layers by collapsing them
  const pos = edgeLines.geometry.attributes.position.array;
  for (let k = 0; k < nE; k++) {
    const pre = edges[3 * k], post = edges[3 * k + 1], on = visible(pre) && visible(post);
    const A = N[pre].p, B = on ? N[post].p : N[pre].p;
    pos.set(A, 6 * k); pos.set(B, 6 * k + 3);
  }
  edgeLines.geometry.attributes.position.needsUpdate = true;
}

// ---------- selection & info ----------
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
let downAt = null;
renderer.domElement.addEventListener('pointerdown', (e) => { downAt = [e.clientX, e.clientY]; });
renderer.domElement.addEventListener('pointerup', (e) => {
  if (syn.st.active) return;
  if (!downAt || Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 5) return;
  ndc.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  const targets = [...(somas.visible ? [somas] : []), ...meshes.filter((m) => m.mesh.visible).map((m) => m.mesh)];
  const hit = ray.intersectObjects(targets, false).find((h) => h.object !== somas || dotShown(h.instanceId));
  if (P.placing) { // drop the probe where you clicked: on the cell you hit, or where the ray crosses the plane through the view centre
    if (hit) { placeProbe(root.worldToLocal(hit.point.clone()).toArray()); return; }
    // missed every cell: slide along the click ray and drop it where the most recorded cells fall inside the probe
    const o = root.worldToLocal(ray.ray.origin.clone()), q = root.worldToLocal(ray.ray.origin.clone().add(ray.ray.direction)), d = q.sub(o).normalize();
    let best = null, bestN = 0;
    for (let t = 0; t < 6000; t += 25) {
      const x = o.x + d.x * t, y = o.y + d.y * t, z = o.z + d.z * t; let n = 0;
      for (let i = 0; i < NN; i++) { const p = N[i].p; if ((p[0] - x) ** 2 + (p[1] - y) ** 2 + (p[2] - z) ** 2 <= P.r * P.r) n++; }
      if (n > bestN) { bestN = n; best = [x, y, z]; }
    }
    if (best) placeProbe(best); else toast('No recorded cells along that line. Click on the tissue.', 2500);
    return;
  }
  select(hit ? (hit.object === somas ? hit.instanceId : hit.object.userData.i) : -1);
});
function select(i) {
  S.selected = i; selPartners.clear();
  if (i >= 0) for (let k = 0; k < nE; k++) { if (edges[3 * k] === i) selPartners.add(edges[3 * k + 1]); if (edges[3 * k + 1] === i) selPartners.add(edges[3 * k]); }
  updateSomaMatrices(); refine(i);
  $('info').classList.toggle('hidden', i < 0);
  if (i < 0) { $('synList')?.remove(); return; }
  const n = N[i];
  $('infoTitle').textContent = `Neuron ${n.id}`;
  const rows = [
    ['Layer', n.layer], ['Area', n.area === 'V1' ? 'V1 (primary visual cortex)' : `${n.area} (higher visual area)`],
    ['Depth', `${Math.abs(Math.round(n.p[1]))} µm ${n.p[1] < 0 ? 'above' : 'below'} the volume's middle`],
    ['Full 3D shape', n.mesh ? `yes (${n.proof === 'whole_cell' ? 'whole cell proofread' : 'axon proofread'})` : 'no — soma only'],
    ['Sends to', `${outDeg[i]} recorded neuron${outDeg[i] === 1 ? '' : 's'}`], ['Receives from', `${inDeg[i]} recorded neuron${inDeg[i] === 1 ? '' : 's'}`],
    ['Orientation selectivity', n.osi == null ? '—' : n.osi.toFixed(2) + (n.osi > 0.5 ? ' (sharp)' : n.osi > 0.25 ? ' (moderate)' : ' (broad)')],
    ['Digital-twin fit', n.fit == null ? '—' : n.fit.toFixed(2)],
  ];
  $('infoBody').innerHTML = rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');
  $('oriText').textContent = n.ori == null ? 'No orientation preference measured.'
    : `Fires most for edges tilted ~${Math.round(n.ori)}° (measured with moving-texture stimuli). Its measured partners among recorded neurons are highlighted; blue = inputs.`;
  drawGrating(n.ori);
  showSynapseLinks(i);
}
function drawSpark() {
  if (S.selected < 0) return;
  const c = $('spark'), x = c.getContext('2d'), W = c.width, H = c.height, i = S.selected;
  x.clearRect(0, 0, W, H);
  if (!act) { x.fillStyle = 'rgba(255,255,255,.6)'; x.font = '11px system-ui'; x.fillText(noActivity(), 6, H / 2 + 4); return; }
  x.strokeStyle = '#5dff8a'; x.lineWidth = 1.5; x.beginPath();
  for (let b = 0; b < BINS; b++) { const px = (b / (BINS - 1)) * W, py = H - 6 - (act[i * BINS + b] / 255) * (H - 12); b ? x.lineTo(px, py) : x.moveTo(px, py); }
  x.stroke();
  x.fillStyle = 'rgba(255,255,255,.8)'; x.fillRect((S.t / (BINS - 1)) * W, 0, 1.5, H);
  x.fillStyle = 'rgba(255,255,255,.45)'; x.font = '10px system-ui'; x.fillText('measured response, averaged over movie repeats', 6, 11);
}
function drawGrating(ori) {
  const c = $('grating'), x = c.getContext('2d'), R = c.width / 2;
  x.clearRect(0, 0, c.width, c.height);
  x.save(); x.beginPath(); x.arc(R, R, R - 1, 0, Math.PI * 2); x.clip();
  x.fillStyle = '#111'; x.fillRect(0, 0, c.width, c.height);
  if (ori != null) {
    x.translate(R, R); x.rotate((-ori * Math.PI) / 180);
    for (let k = -6; k <= 6; k++) { x.fillStyle = k % 2 ? '#ddd' : '#333'; x.fillRect(k * 6 - 3, -R, 6, 2 * R); }
  }
  x.restore();
}
$('infoClose').onclick = () => select(-1);

// ---------- UI wiring ----------
function toast(msg, ms = 4200) { const t = $('toast'); t.textContent = msg; t.classList.remove('hidden'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.add('hidden'), ms); }
function setPlaying(p) { S.playing = p; $('play').textContent = p ? '❚❚' : '▶'; $('play').setAttribute('aria-label', p ? 'Pause' : 'Play'); }
document.querySelectorAll('.modes button').forEach((b) => (b.onclick = () => applyMode(b.dataset.mode)));
$('play').onclick = () => setPlaying(!S.playing);
$('scrub').oninput = (e) => { S.t = +e.target.value; };
$('speed').onchange = (e) => { S.speed = +e.target.value; };
$('resetBtn').onclick = () => { resetView(); select(-1); };
for (const [id, key] of [['showSomas', 'somas'], ['showMeshes', 'meshes'], ['showEdges', 'edges'], ['showEM', 'em'], ['showActivity', 'activity']])
  $(id).onchange = (e) => { S.show[key] = e.target.checked; if (key === 'somas') MODES[S.mode].somas = e.target.checked; refreshVisibility(); };
$('handsBtn').onclick = async () => {
  const on = !$('handsBtn').classList.contains('on');
  $('handsBtn').classList.toggle('on', on); $('hands').classList.toggle('hidden', !on);
  try { on ? await startHands({ getView: activeView, toast }) : stopHands(); }
  catch (err) { toast('Hand tracking failed: ' + err.message); $('handsBtn').classList.remove('on'); $('hands').classList.add('hidden'); }
};
const commands = {
  play: () => setPlaying(true), pause: () => setPlaying(false), stop: () => setPlaying(false),
  'two photon': () => applyMode('fluor'), fluorescence: () => applyMode('fluor'), electron: () => applyMode('em'), tissue: () => applyMode('tissue'),
  reset: () => { resetView(); select(-1); },
  orientation: () => { S.colorBy = 'orientation'; $('colorBy').value = 'orientation'; },
  activity: () => { S.colorBy = 'activity'; $('colorBy').value = 'activity'; },
  layer: (txt) => { const m = txt.match(/layer (two|2|three|3|four|4|five|5)/); if (!m) { S.colorBy = 'layer'; $('colorBy').value = 'layer'; return; }
    const L = { two: 'L2/3', 2: 'L2/3', three: 'L2/3', 3: 'L2/3', four: 'L4', 4: 'L4', five: 'L5', 5: 'L5' }[m[1]];
    for (const k of Object.keys(S.layersOn)) S.layersOn[k] = k === L; document.querySelectorAll('#layers button').forEach((b) => b.classList.toggle('off', b.textContent !== L)); refreshVisibility(); },
  'all layers': () => { for (const k of Object.keys(S.layersOn)) S.layersOn[k] = true; document.querySelectorAll('#layers button').forEach((b) => b.classList.remove('off')); refreshVisibility(); },
};
$('voiceBtn').onclick = () => toggleVoice($('voiceBtn'), commands, toast);
addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
  if (e.code === 'Space') { e.preventDefault(); setPlaying(!S.playing); }
  if (e.key === 'r') commands.reset();
  if (e.key === '1') applyMode('fluor'); if (e.key === '2') applyMode('em'); if (e.key === '3') applyMode('tissue');
  if (gene.st.active) { if (e.key === 'Escape') closeGenes(); if (e.code === 'Space') { e.preventDefault(); setPlaying(!S.playing); $('genePlay').click(); } return; }
  if (mol.st.active && e.key === 'g') { openGenes(); return; }
  if (mol.st.active) { if (e.key === 'Escape') closeMolecules(); if (e.code === 'Space') { e.preventDefault(); $('release').click(); } return; }
  if (syn.st.active) { if (e.key === 'Escape') closeSynapse(); if (e.key === '[') stepSection(-1); if (e.key === ']') stepSection(1); return; }
  if (e.key === 'p') $('probeBtn').click();
  if (e.key === 'Escape') { if (S.selected >= 0) select(-1); else if (P.placing || P.center) closeProbe(); }
});
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); syn.resize(); mol.resize(); gene.resize();
  renderer.setSize(innerWidth, innerHeight); composer.setSize(innerWidth, innerHeight); labels.setSize(innerWidth, innerHeight);
});

// ---------- loop ----------
const PERF = { colour: 0, render: 0, labels: 0, frames: 0 }; // per-frame cost probe (window.__lab.perf)
const clock = new THREE.Clock();
function frame() {
  const dt = Math.min(clock.getDelta(), 0.1);
  if (ready) {
    if (S.playing) { S.t = (S.t + dt * S.speed) % BINS; $('scrub').value = S.t; }
    $('t').textContent = `bin ${Math.floor(S.t) + 1} / ${BINS}`;
    const _t0 = performance.now(); colourFrame(dt); drawSpark(); if (P.res) drawProbeChart(); PERF.colour += performance.now() - _t0;
  }
  if (fly) stepFly(dt);
  const xr = renderer.xr.isPresenting;
  if (gene.st.active) {
    gene.tick(dt); if (!xr) gene.controls.update(); renderPass.scene = gene.scene; renderPass.camera = gene.camera; bloom.strength = 0.12;
    xr ? vr.render(gene.scene, dt) : composer.render(); updateGeneHud();
  } else if (mol.st.active) {
    mol.tick(dt); if (!xr) mol.controls.update(); renderPass.scene = mol.scene; renderPass.camera = mol.camera; bloom.strength = 0.12;
    xr ? vr.render(mol.scene, dt) : composer.render(); updateMolHud();
  } else if (syn.st.active) {
    syn.tick(clock.elapsedTime); if (!xr) syn.controls.update(); renderPass.scene = syn.scene; renderPass.camera = syn.camera; bloom.strength = 0.25;
    xr ? vr.render(syn.scene, dt) : composer.render();
  } else if (xr) {
    vr.render(scene, dt);
  } else {
    controls.update(); renderPass.scene = scene; renderPass.camera = camera;
    const _t1 = performance.now(); composer.render(); PERF.render += performance.now() - _t1; const _t2 = performance.now(); labels.render(scene, camera); PERF.labels += performance.now() - _t2; PERF.frames++;
  }
  if (rec.on) {
    if (gene.st.active && rec.auto) { const ph = gene.st.phase, P_ = gene.PHASES[ph];
      rec.caption = P_?.text || ''; rec.step = P_?.text ? `DNA → RNA → PROTEIN (MODEL) · STEP ${geneStep(ph)} / 7` : ''; rec.sub = P_?.real || ''; }
    if (mol.st.active && rec.auto) { const ph = mol.st.dock ? 6 : mol.st.phase, ms = mol.realMs();
      rec.caption = ph >= 0 ? mol.PHASES[ph].text : ''; rec.step = ph >= 0 ? `MOLECULAR LEVEL (MODEL) · STEP ${ph + 1} / 7` : ''; rec.sub = ms == null ? '' : `${ms.toFixed(2)} ms after the spike, in real time`; }
    rec.draw();
  }
}
const rec = createRecorder(renderer.domElement);
let lastPhase = -2;
function updateMolHud() {
  const ph = mol.st.phase, ms = mol.realMs(), cap = $('molCaption');
  if (ph !== lastPhase) {
    lastPhase = ph;
    if (ph >= 0 && mol.PHASES[ph].text) { $('capStep').textContent = `${ph + 1} / ${mol.PHASES.length - 1}`; $('capText').textContent = mol.PHASES[ph].text; cap.classList.remove('hidden'); cap.classList.remove('in'); void cap.offsetWidth; cap.classList.add('in'); }
    else if (!mol.st.dock) cap.classList.add('hidden');
    if (mol.st.dock) { $('capStep').textContent = '7 / 7'; $('capText').textContent = mol.PHASES[6].text; }
  }
  $('capClock').textContent = ms == null ? '' : `${ms.toFixed(2)} ms after the spike (real time)`;
  if (mol.st.fusion) $('molStatus').textContent = `${mol.boundCount()} of 16 receptors have glutamate bound`;
}
window.__lab = { get P() { return P; }, placeProbe: (c) => placeProbe(c), analyzeProbe, rec, get controls() { return controls; }, get camera() { return camera; }, S, select, applyMode, openSynapse, closeSynapse, get syn() { return syn; }, perf: PERF, get mol() { return mol; }, get gene() { return gene; }, get renderer() { return renderer; }, get synIndex() { return synIndex; }, get meshes() { return meshes.length; }, triangles: (i) => (meshes.find((m) => m.i === i)?.mesh.geometry.index.count ?? 0) / 3 };


// ---------- virtual probe ----------
function probeOn(on) {
  P.placing = on; $('probeBtn').classList.toggle('on', on); document.body.classList.toggle('probing', on);
  if (on) { $('probePanel').classList.remove('hidden'); document.body.classList.add('probe'); if (!P.center && ready) { if (P.r < 100) { P.r = 100; $('probeR').value = 100; $('probeRL').textContent = '100 µm'; } placeProbe(bestSpot()); toast('Placed where the measured wiring is densest. Click anywhere to move it.', 3500); } }
}
function closeProbe() { probeOn(false); P.center = null; P.res = null; P.set.clear(); if (ready) updateSomaMatrices(); P.g?.hide(); $('probePanel').classList.add('hidden'); document.body.classList.remove('probe'); }
const topY = () => { let m = Infinity; for (const n of N) m = Math.min(m, n.p[1]); return m - 40; };
// start the probe on the proofread cell whose surroundings hold the most measured connections (cached)
let _best = null;
function bestSpot() {
  if (_best) return _best;
  let top = -1; const r2 = 100 * 100, inside = new Uint8Array(NN);
  for (let c = 0; c < NN; c++) {
    if (!N[c].mesh) continue; const q = N[c].p;
    for (let i = 0; i < NN; i++) { const p = N[i].p; inside[i] = (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2 <= r2 ? 1 : 0; }
    let n = 0; for (let k = 0; k < nE; k++) n += inside[edges[3 * k]] & inside[edges[3 * k + 1]];
    if (n > top) { top = n; _best = q.slice(); }
  }
  return _best || [0, 0, 0];
}
function placeProbe(c) { P.center = c; updateProbe(); }
function updateProbe() {
  if (!P.center || !ready) return;
  P.g ||= createProbeGraphics(root);
  P.res = analyzeProbe({ N, act: act || new Uint8Array(NN * BINS), BINS, edges, nE }, P.center, P.r);
  P.set = new Set(P.res.inside.map((c) => c.i)); updateSomaMatrices();
  P.g.set(P.center, P.r, P.topY ??= topY());
  const R = P.res, f = (v, d = 2) => (isFinite(v) ? v.toFixed(d) : '–');
  $('probeWhere').textContent = `At x ${Math.round(P.center[0])}, z ${Math.round(P.center[2])} µm · ${Math.round(P.center[1] - P.topY - 40)} µm below the shallowest recorded cell`;
  const layers = Object.entries(R.byLayer).sort().map(([k, v]) => `${k} ${v}`).join(' · ') || '–';
  const rows = [
    ['Neurons inside', `${R.n} (${layers})`],
    ['Density', R.n ? `${Math.round(R.density).toLocaleString()} recorded cells / mm³` : '–'],
    ['Connections', R.n > 1 ? `${R.conns} measured between them (${R.synapses} synapses)` : '–'],
    ['Proofread', `${R.inside.filter(({ i }) => N[i].mesh).length} of them are proofread. Measured connections always start at a proofread cell, so few proofread cells means few connections`],
    ['Correlation', !act ? noActivity() : R.corrCells > 1 ? `${f(R.corr)} mean pairwise (${R.corrCells} cells)` : '–'],
    ['Orientation', R.ori ? `~${Math.round(R.ori.mean)}° shared preference, agreement ${f(R.ori.R)} (0 = none, 1 = all alike)` : '–'],
    ['Selectivity', R.n ? `mean OSI ${f(R.osi)}` : '–'],
  ];
  $('probeStats').innerHTML = rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');
  $('probeCells').innerHTML = R.inside.slice(0, 60).map(({ i, d }) => `<button data-i="${i}">Neuron ${N[i].id} · ${N[i].layer || '–'} · ${Math.round(d)} µm away${N[i].ori != null ? ` · prefers ${Math.round(N[i].ori)}°` : ''}</button>`).join('')
    + (R.n > 60 ? `<p class="note">and ${R.n - 60} more (all in the CSV)</p>` : '');
  $('probeChartNote').textContent = R.n ? `Thin lines: the ${Math.min(R.n, 12)} nearest cells. Thick: mean of all ${R.n}. White bar: playback position.` : 'No recorded neurons inside. Make the radius bigger or move the probe.';
}
function drawProbeChart() {
  const c = $('probeChart'), x = c.getContext('2d'), W = c.width, H = c.height, R = P.res;
  x.clearRect(0, 0, W, H); if (!R.n) return;
  if (!act) { x.fillStyle = 'rgba(255,255,255,.6)'; x.font = '22px system-ui'; x.fillText(noActivity(), 12, H / 2); return; }
  const line = (get, col, w) => { x.strokeStyle = col; x.lineWidth = w; x.beginPath(); for (let b = 0; b < BINS; b++) { const px = (b / (BINS - 1)) * W, py = H - 8 - get(b) * (H - 16); b ? x.lineTo(px, py) : x.moveTo(px, py); } x.stroke(); };
  R.inside.slice(0, 12).forEach(({ i }) => line((b) => act[i * BINS + b] / 255, 'rgba(255,176,77,.28)', 1.5));
  let mx = 0; for (const v of R.mean) mx = Math.max(mx, v);
  line((b) => R.mean[b] / (mx || 1), '#ffd28a', 3.2);
  x.fillStyle = 'rgba(255,255,255,.85)'; x.fillRect((S.t / (BINS - 1)) * W, 0, 2, H);
}
$('probeBtn').onclick = () => probeOn(!P.placing);
$('probeClose').onclick = closeProbe;
$('probeR').oninput = (e) => { P.r = +e.target.value; $('probeRL').textContent = `${P.r} µm`; updateProbe(); };
$('probeCells').onclick = (e) => { const b = e.target.closest('button'); if (b) select(+b.dataset.i); };
$('probeCsv').onclick = () => {
  if (!P.res?.n) return toast('No neurons inside the probe.');
  if (!act) return toast(noActivity());
  const head = ['neuron_id', 'layer', 'area', 'distance_um', 'x_um', 'y_depth_um', 'z_um', 'pref_orientation_deg', 'osi', 'digital_twin_fit', ...Array.from({ length: BINS }, (_, b) => `resp_bin${b + 1}`)];
  const q = (v) => (v == null ? '' : typeof v === 'number' ? +v.toPrecision(6) : String(v).replace(/,/g, ' '));
  const rows = [head, ...P.res.inside.map(({ i, d }) => { const n = N[i]; return [n.id, n.layer, n.area, d, ...n.p, n.ori, n.osi, n.fit, ...Array.from({ length: BINS }, (_, b) => act[i * BINS + b] / 255)]; })];
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([rows.map((r) => r.map(q).join(',')).join('\n') + '\n'], { type: 'text/csv' }));
  a.download = `probe_x${Math.round(P.center[0])}_y${Math.round(P.center[1])}_z${Math.round(P.center[2])}_r${P.r}.csv`; document.body.append(a); a.click(); setTimeout(() => a.remove(), 500);
};

// ---------- synapses: markers, per-cell synapse clouds, and the zoom-in view ----------
const syn = createSynapseView(renderer);
let synIndex = [], synMarkers = null, fly = null;

async function loadSynapseIndex() {
  const r = await fetch('/data/synapses/index.json');
  if (!r.ok) return; // synapse scenes not built yet
  try { synIndex = await r.json(); } catch { return; }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(synIndex.flatMap((s) => s.p)), 3));
  synMarkers = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xff5a7a, size: 14, sizeAttenuation: true, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false, map: pulses.pts.material.map }));
  root.add(synMarkers);
  updateStats();
}

function showSynapseLinks(i) {
  $('synList')?.remove();
  const mine = synIndex.filter((s) => s.pre === i || s.post === i);
  if (!mine.length) return;
  const box = document.createElement('div'); box.id = 'synList';
  box.innerHTML = '<h3>Zoom into a real synapse</h3>';
  for (const s of mine.slice(0, 6)) {
    const out = s.pre === i, other = N[out ? s.post : s.pre];
    const b = document.createElement('button');
    b.textContent = `${out ? '→ onto' : '← from'} neuron ${other.id} (${other.layer})${s.nsyn > 1 ? ` · 1 of ${s.nsyn} synapses` : ''}`;
    b.onclick = () => openSynapse(s.key);
    box.appendChild(b);
  }
  $('info').appendChild(box);
}

function openSynapse(key) {
  const s = synIndex.find((x) => x.key === key); if (!s) return;
  // fly the camera into the synapse's real position, then cross-fade into the nanometre-scale view
  const target = new THREE.Vector3(...s.p).applyMatrix4(root.matrixWorld);
  fly = { t: 0, fromPos: camera.position.clone(), fromTgt: controls.target.clone(), target, key, s };
  setPlaying(false);
  toast('Flying in… loading the 8 nm electron-microscope scan', 2500);
}
function stepFly(dt) {
  fly.t = Math.min(1, fly.t + dt / 1.6);
  const e = fly.t < 0.5 ? 4 * fly.t ** 3 : 1 - (-2 * fly.t + 2) ** 3 / 2;
  const end = fly.target.clone().add(new THREE.Vector3(6, 4, 14));
  camera.position.lerpVectors(fly.fromPos, end, e);
  controls.target.lerpVectors(fly.fromTgt, fly.target, e);
  if (fly.t > 0.75) $('fade').style.opacity = 1;
  if (fly.t >= 1) {
    const { key, s } = fly; fly = null;
    syn.open(key).then((info) => {
      document.body.classList.add('syn');
      $('synPanel').classList.remove('hidden');
      const pre = N[s.pre], post = N[s.post];
      $('synTitle').textContent = `Synapse: neuron ${pre.id} → neuron ${post.id}`;
      $('synSub').textContent = `${pre.layer} → ${post.layer} · cleft ${Math.round(s.size)} voxels (8×8×40 nm) · cube 4 × 4 × 3.2 µm${s.nsyn > 1 ? ` · this pair has ${s.nsyn} synapses` : ''}`;
      $('secSlider').max = info.em.n - 1; $('secSlider').value = syn.st.section; updateSecLabel();
      $('fade').style.opacity = 0;
    }).catch((err) => { $('fade').style.opacity = 0; toast('Could not load synapse: ' + err.message); });
  }
}
function closeSynapse() {
  syn.close(); document.body.classList.remove('syn'); $('synPanel').classList.add('hidden');
}
function updateSecLabel() { const z = syn.setSection(+$('secSlider').value); $('secLabel').textContent = `${z.i + 1} / ${z.n} (${z.zNm} nm from centre)`; }
function stepSection(d) { $('secSlider').value = +$('secSlider').value + d; updateSecLabel(); }
$('secSlider').oninput = updateSecLabel;
$('synBack').onclick = closeSynapse;
$('synCut').onchange = (e) => syn.setCut(e.target.checked);
$('synEM').onchange = (e) => syn.setEM(e.target.checked);
$('synNb').onchange = (e) => syn.setNeighbours(e.target.checked);


// the view hands control: whichever level is on screen, with sensible zoom limits for its scale
function activeView() {
  if (gene.st.active) return { camera: gene.camera, controls: gene.controls, min: 5, max: 2000 };        // nm
  if (mol.st.active) return { camera: mol.camera, controls: mol.controls, min: 20, max: 700 };           // nm
  if (syn.st.active) return { camera: syn.camera, controls: syn.controls, min: 0.8, max: 20 };           // µm
  return { camera, controls, min: 80, max: 8000 };                                                       // µm
}
// ---------- molecular level (model) ----------
const mol = createMoleculeView(renderer);
function cleftAreaUm2() { // measured: half the surface area of this synapse's segmented cleft (a thin sheet)
  const m = syn.st.cleft; if (!m) return null;
  const p = m.geometry.attributes.position.array, ix = m.geometry.index.array, a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  let area = 0;
  for (let k = 0; k < ix.length; k += 3) { a.fromArray(p, 3 * ix[k]); b.fromArray(p, 3 * ix[k + 1]); c.fromArray(p, 3 * ix[k + 2]); area += b.sub(a).cross(c.sub(a)).length() / 2; }
  return area / 2;
}
$('goDeeper').onclick = () => {
  const area = cleftAreaUm2();
  $('fade').style.opacity = 1;
  setTimeout(async () => {
    try {
      syn.st.active = false; syn.controls.enabled = false; renderer.localClippingEnabled = false;
      await mol.open();
      document.body.classList.add('mol'); $('molPanel').classList.remove('hidden');
      $('molSub').textContent = area ? `This cleft is roughly ${area.toFixed(2)} µm², estimated from its segmented surface (${Math.round(area * 1e6).toLocaleString()} nm²). Shown: a 240 × 240 nm patch at its centre (${(0.0576 / area * 100).toFixed(0)}% of it).` : 'A 240 × 240 nm patch of the cleft.';
      $('molStatus').textContent = 'Press Release, or Space, to fire a vesicle.';
      setTimeout(() => mol.release(), 1200);
    } catch (err) { toast('Molecular view failed: ' + err.message); syn.st.active = true; syn.controls.enabled = true; }
    $('fade').style.opacity = 0;
  }, 450);
};
function closeMolecules() {
  mol.close(); document.body.classList.remove('mol'); $('molPanel').classList.add('hidden');
  syn.st.active = true; syn.controls.enabled = true; renderer.localClippingEnabled = true;
}
$('molBack').onclick = closeMolecules;
$('release').onclick = () => { if (!mol.release()) toast('Wait for this release to finish', 1500); };
$('molCut').onchange = (e) => mol.setCut(e.target.checked);
$('molAuto').onchange = (e) => { mol.st.auto = e.target.checked; if (e.target.checked) mol.release(); };

// ---------- DNA -> RNA -> protein (model, real sequence) ----------
const gene = createGeneView(renderer);
function openGenes() {
  $('fade').style.opacity = 1;
  setTimeout(async () => {
    try {
      geneFromMol = mol.st.active; mol.st.auto = false; $('molAuto').checked = false; mol.close();
      await gene.open();
      document.body.classList.add('gene', 'mol'); $('geneBack').textContent = geneFromMol ? '← Back to the synapse molecules' : '← Back to the cortex'; $('genePanel').classList.remove('hidden'); lastGenePh = -2;
      $('geneSteps').innerHTML = gene.PHASES.slice(0, -1).filter((p, i) => i !== 6).map((p) => { const i = gene.PHASES.indexOf(p); return `<button data-ph="${i}" title="${p.text}">${['Gene', 'Transcribe', 'Edit', 'Splice', 'Export', 'Translate', '', 'Assemble'][i]}</button>`; }).join('');
    } catch (err) { toast('Gene view failed: ' + err.message); console.error(err); mol.open(); }
    $('fade').style.opacity = 0;
  }, 450);
}
function closeGenes() {
  gene.close(); document.body.classList.remove('gene'); $('genePanel').classList.add('hidden'); $('molCaption').classList.add('hidden'); lastPhase = -2;
  if (geneFromMol) mol.open(); else document.body.classList.remove('mol');
  if (location.hash === '#genes') history.replaceState(null, '', location.pathname + location.search);
}
let lastGenePh = -2, lastSeq = '', geneFromMol = false;
const geneStep = (ph) => (ph < 6 ? ph + 1 : ph === 6 ? 6 : 7); // step 6 has a sped-up second half
function updateGeneHud() {
  const ph = gene.st.phase, cap = $('molCaption'), P_ = gene.PHASES[ph];
  if (ph !== lastGenePh) {
    lastGenePh = ph;
    if (P_?.text) { $('capStep').textContent = `DNA → RNA → PROTEIN · ${geneStep(ph)} / 7`; $('capText').textContent = P_.text; $('capClock').textContent = P_.real; cap.classList.remove('hidden', 'in'); void cap.offsetWidth; cap.classList.add('in'); }
    const k = ph === 6 ? 5 : ph; document.querySelectorAll('#geneSteps button').forEach((b) => b.classList.toggle('on', +b.dataset.ph === k));
  }
  const h = gene.hud(); if (h !== lastSeq) { lastSeq = h; $('geneSeq').innerHTML = h; }
  $('genePlay').textContent = gene.st.playing ? '❚❚ Pause' : '▶ Play';
}
$('geneBtn').onclick = openGenes;
$('geneBack').onclick = closeGenes;
$('genePlay').onclick = () => { if (gene.st.t >= gene.END) gene.replay(); else gene.st.playing = !gene.st.playing; };
$('geneReplay').onclick = () => gene.replay();
$('geneAuto').onchange = (e) => (gene.st.auto = e.target.checked);
$('geneSteps').onclick = (e) => { const b = e.target.closest('button'); if (b) gene.seek(+b.dataset.ph); };

// ---------- VR (WebXR): whichever level is open, at a scale where it surrounds you ----------
const vr = setupVR(renderer, {
  current() {
    if (gene.st.active) return { scene: gene.scene, camera: gene.camera, target: gene.controls.target, unitsPerMetre: 40, onSelect: () => $('genePlay').click(), level: 'genes' };
    if (mol.st.active) return { scene: mol.scene, camera: mol.camera, target: mol.controls.target, unitsPerMetre: 40, onSelect: () => mol.release(), level: 'molecules' };
    if (syn.st.active) return { scene: syn.scene, camera: syn.camera, target: syn.controls.target, unitsPerMetre: 1.4, level: 'synapse' };
    return { scene, camera, target: controls.target, unitsPerMetre: 350, level: 'cortex' };
  },
  onScale(level, s) { mol.st.xrScale = level === 'molecules' ? s : 0; gene.st.xrScale = level === 'genes' ? s : 0; },
});

renderer.setAnimationLoop(frame);
if (location.hash === '#genes') openGenes(); // direct link to the DNA -> RNA -> protein level
load().catch((e) => { $('loadText').textContent = 'Failed to load data: ' + e.message; console.error(e); });
