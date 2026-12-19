// Human zoom: a whole human brain (BigBrain) down to the cells and vessels of H01, one neuron, one synapse at 4 nm,
// and a glutamate receptor molecule from the PDB (shown beside the synapse; the in-place view is labelled Model).
// Two scenes in their own units (brain in mm, H01 block in µm), each with its own renderer, cross-faded at the
// specimen jump. Everything drawn is measured data built by scripts/build_zoom_m1.py; display choices are captioned.
// Milestone 8 adds a third scene (µm): a column of mouse cortex (MICrONS) beside one of human cortex (H01), at one scale.
import { loadLive, open as openLive0 } from './live.js';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { openMeshes } from '../viewer/precomputed.js';
import { loadCellMesh } from '../viewer/cellmesh.js';

const D = '/data/zoom/';
const $ = (id) => document.getElementById(id);
const FOV = 35, TAN = Math.tan((FOV * Math.PI) / 360);
const UNIT_NM = { brain: 1e6, block: 1e3, cmp: 1e3 }; // one scene unit in nm
const WHOLE_BRAIN_MM = 150; // reference width for the "× zoom" readout

let M, OV, N, Y, R, Yi, Ri, C8; // C8: mouse beside human (m8.json). N: the neuron and its synapses (m2.json); Y / Yi: the excitatory (m3) and inhibitory (m6) synapse at 4 nm; R / Ri: their receptors (m4, m6r)
const SYD = {}, RD = {}; // by key: exc / inh synapses, nmda / gaba receptors
const curSy = () => (explore.open ? 'live' : STEPS[step]?.sy || 'exc');
const S = {}; // per-scene: renderer, scene, camera, controls, el
let active = 'brain', step = -1, anim = null;

/* ---------- data ---------- */
async function bin(name) { return new Uint8Array(await (await fetch(D + name)).arrayBuffer()); }
function arr(buf, spec) {
  const [o, dt, sh] = spec, n = sh.reduce((a, b) => a * b, 1);
  const T = { uint16: Uint16Array, uint32: Uint32Array, uint8: Uint8Array, float32: Float32Array }[dt];
  return new T(buf.buffer, buf.byteOffset + o, n);
}
const deq = (q, lo, hi) => { const p = new Float32Array(q.length); for (let i = 0; i < q.length; i++) { const k = i % 3; p[i] = lo[k] + (q[i] / 65535) * (hi[k] - lo[k]); } return p; };
const tex = (url) => new Promise((res) => new THREE.TextureLoader().load(url, (t) => { t.colorSpace = THREE.NoColorSpace; t.anisotropy = 8; res(t); }));

/* ---------- scenes ---------- */
function makeScene(key, el, near, far) {
  const r = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  r.setPixelRatio(Math.min(devicePixelRatio, 2)); r.localClippingEnabled = true;
  el.appendChild(r.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FOV, 1, near, far); camera.position.set(0, 0, 1);
  const controls = new OrbitControls(camera, r.domElement);
  controls.enableDamping = true; controls.dampingFactor = 0.12; controls.zoomSpeed = 1.2; controls.screenSpacePanning = true;
  controls.addEventListener('start', () => { anim = null; });
  scene.add(new THREE.HemisphereLight(0xffffff, 0x404048, 1.6));
  const dl = new THREE.DirectionalLight(0xffffff, 1.6); camera.add(dl); dl.position.set(0.4, 0.6, 1); scene.add(camera);
  S[key] = { r, scene, camera, controls, el };
}

const brain = {}; // meshes and planes of the brain scene
function buildBrain(buf, t80, t20) {
  const B = M.brain, [lo, hi] = B.bbox_mm, sc = S.brain.scene;
  const clip = new THREE.Plane(new THREE.Vector3(0, -1, 0), M.section.overview.y_mm_centre); // keeps y <= section
  brain.clip = clip;
  const cols = { 0: [0.80, 0.77, 0.73], 1: [0.80, 0.62, 0.40], 2: [0.98, 0.62, 0.14] };
  brain.mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, metalness: 0, clippingPlanes: [], side: THREE.FrontSide });
  for (const side of ['left', 'right']) {
    const P = deq(arr(buf, B.arrays[side + '_pos']), lo, hi), T = arr(buf, B.arrays[side + '_tri']), R = arr(buf, B.arrays[side + '_region']);
    const C = new Float32Array(P.length);
    for (let i = 0; i < R.length; i++) C.set(cols[R[i]], i * 3);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('color', new THREE.BufferAttribute(C, 3));
    g.setIndex(new THREE.BufferAttribute(T instanceof Uint16Array ? new Uint16Array(T) : new Uint32Array(T), 1)); g.computeVertexNormals();
    const m = new THREE.Mesh(g, brain.mat); sc.add(m); brain[side] = m;
  }
  // The real section, placed where it was cut: x across, z up, at its y. White background (no tissue) made transparent;
  // tissue shown with a linear contrast stretch (display only, stated in the caption).
  const secMat = (t, lift) => new THREE.ShaderMaterial({
    uniforms: { map: { value: t }, op: { value: 1 } }, transparent: true, side: THREE.DoubleSide, depthWrite: false,
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
    fragmentShader: `uniform sampler2D map; uniform float op; varying vec2 vUv;
      void main(){ float v = texture2D(map, vUv).r; float a = 1. - smoothstep(.915, .945, v);
        float c = clamp((v - .35) / (.95 - .35), 0., 1.); gl_FragColor = vec4(vec3(c), a * op); }`,
    polygonOffset: true, polygonOffsetFactor: -lift, polygonOffsetUnits: -lift,
  });
  const plane = (s, t, lift, dy) => {
    const w = s.x_mm[1] - s.x_mm[0], h = s.z_mm[1] - s.z_mm[0];
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), secMat(t, lift));
    m.rotation.x = Math.PI / 2; // plane +y (image top, superior) -> world +z; plane +x -> world +x
    m.position.set((s.x_mm[0] + s.x_mm[1]) / 2, s.y_mm_centre + dy, (s.z_mm[0] + s.z_mm[1]) / 2);
    m.renderOrder = 2 + lift; sc.add(m); return m;
  };
  brain.sec80 = plane(M.section.overview, t80, 1, 0.01);
  brain.sec20 = plane(M.section.detail, t20, 2, 0.03);
  // DKT middle temporal gyrus where the full-resolution pial surface crosses this plane
  const y = M.section.overview.y_mm_centre + 0.05, pts = [];
  for (const side of ['left', 'right']) { const a = OV[side].mtg; for (let i = 0; i < a.length; i += 2) pts.push(a[i], y, a[i + 1]); }
  const lg = new LineSegmentsGeometry(); lg.setPositions(pts);
  brain.mtgMat = new LineMaterial({ color: 0xffa424, linewidth: 3, transparent: true, depthTest: false });
  brain.mtg = new LineSegments2(lg, brain.mtgMat); brain.mtg.renderOrder = 6; sc.add(brain.mtg);
  // hemisphere labels on the section (seen from the front, the left hemisphere is on the viewer's right)
  const zl = M.section.overview.z_mm[1] - 12;
  brain.sideLabels = [['Left hemisphere', -45], ['Right hemisphere', 45]].map(([t, x]) => {
    const el = document.createElement('div'); el.className = 'lab side'; el.textContent = t; el.style.opacity = 0; $('labels').appendChild(el);
    return { el, p: new THREE.Vector3(x, y, zl) };
  });
  // anterior-third MTG centroid on the left hemisphere (for the temporal-lobe view)
  const L = brain.left.geometry.attributes.position.array, R = arr(buf, B.arrays.left_region); const c = [0, 0, 0]; let n = 0;
  for (let i = 0; i < R.length; i++) if (R[i] === 2) { c[0] += L[i * 3]; c[1] += L[i * 3 + 1]; c[2] += L[i * 3 + 2]; n++; }
  brain.mtgC = new THREE.Vector3(c[0] / n, c[1] / n, c[2] / n);
  brain.centre = new THREE.Vector3((lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2);
  // MTG centroid in the section plane (left hemisphere), for the cortex views
  const a = OV.left.mtg; let sx = 0, sz = 0; for (let i = 0; i < a.length; i += 2) { sx += a[i]; sz += a[i + 1]; }
  brain.secC = new THREE.Vector3(sx / (a.length / 2), M.section.overview.y_mm_centre, sz / (a.length / 2));
}

const block = {};
const LAYER_COL = { 0: 0x6c6f75, 1: 0xe8d36a, 2: 0x9fd46a, 3: 0x4fc4a6, 4: 0x58a6ec, 5: 0x8f82f2, 6: 0xc77fdc, 7: 0xa4aab3 }; // no reds: vessels are red
function buildBlock(cbuf, vbuf) {
  const C = M.cells, sc = S.block.scene, g = new THREE.Group(); sc.add(g); block.group = g;
  const ext = C.volume_extent_um, ctr = [ext[0] / 2, ext[1] / 2, ext[2] / 2];
  // orient so the pial surface is at the top: L1 -> white matter direction points down the screen
  const l1 = C.layers.L1.centroid_um, wm = C.layers.WM.centroid_um;
  const ang = Math.atan2(l1[1] - wm[1], l1[0] - wm[0]);
  g.rotation.z = Math.PI / 2 - ang; block.ctr = ctr;
  const q = arr(cbuf, C.arrays.pos), dq = arr(cbuf, C.arrays.diam), ly = arr(cbuf, C.arrays.layer), n = ly.length;
  const P = new Float32Array(n * 3), Dm = new Float32Array(n), Col = new Float32Array(n * 3), col = new THREE.Color();
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 3; k++) P[i * 3 + k] = q[i * 3 + k] / 10 - ctr[k];
    Dm[i] = dq[i] / 10; col.setHex(LAYER_COL[ly[i]] ?? 0x8a8d93); Col.set([col.r, col.g, col.b], i * 3);
  }
  const pg = new THREE.BufferGeometry();
  pg.setAttribute('position', new THREE.BufferAttribute(P, 3)); pg.setAttribute('diam', new THREE.BufferAttribute(Dm, 1)); pg.setAttribute('color', new THREE.BufferAttribute(Col, 3));
  block.cellMat = new THREE.ShaderMaterial({
    uniforms: { k: { value: 1 }, op: { value: 1 } }, transparent: true, depthWrite: true,
    vertexShader: `attribute float diam; attribute vec3 color; uniform float k; varying vec3 vC;
      void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.); gl_Position = projectionMatrix * mv;
        gl_PointSize = max(1.6, diam * k / -mv.z); vC = color; }`,
    fragmentShader: `varying vec3 vC; uniform float op; void main(){ vec2 d = gl_PointCoord * 2. - 1.; float r = dot(d, d); if (r > 1.) discard;
        float s = .55 + .45 * sqrt(1. - r) - .15 * d.y; gl_FragColor = vec4(vC * s, op); }`,
  });
  block.cells = new THREE.Points(pg, block.cellMat); g.add(block.cells);
  if (vbuf) {
    const V = M.vessels, [lo, hi] = V.bbox_um, p = deq(arr(vbuf, V.arrays.pos), lo, hi);
    for (let i = 0; i < p.length; i++) p[i] -= ctr[i % 3];
    const vg = new THREE.BufferGeometry(); vg.setAttribute('position', new THREE.BufferAttribute(p, 3));
    vg.setIndex(new THREE.BufferAttribute(new Uint32Array(arr(vbuf, V.arrays.tri)), 1)); vg.computeVertexNormals();
    block.vessels = new THREE.Mesh(vg, new THREE.MeshStandardMaterial({ color: 0xd2453b, roughness: 0.55, side: THREE.DoubleSide, transparent: true }));
    g.add(block.vessels);
  }
  const box = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(...ext)), new THREE.LineBasicMaterial({ color: 0x5a5e66 }));
  g.add(box);
  // layer label anchors (centroids of the published layer segmentation)
  block.labels = Object.entries(C.layers).map(([name, L]) => {
    const el = document.createElement('div'); el.className = 'lab'; el.style.opacity = 0;
    el.innerHTML = `${name}<small>${L.cells.toLocaleString()} cells</small>`; $('labels').appendChild(el);
    return { el, p: new THREE.Vector3(L.centroid_um[0] - ctr[0], L.centroid_um[1] - ctr[1], ext[2] / 2) };
  });
}

/* ---------- camera views ---------- */
// view: target (scene units), dir (from target towards camera), up, field (scene units across the smaller screen side)
function distFor(field, cam) { return field / (2 * TAN * Math.min(1, cam.aspect)); }
function fieldOf(key) { const s = S[key]; return s.camera.position.distanceTo(s.controls.target) * 2 * TAN * Math.min(1, s.camera.aspect); }
const still = matchMedia('(prefers-reduced-motion: reduce)');
function goTo(key, v, ms = 1800) {
  if (still.matches) ms = 0; anim = null;
  const s = S[key], c = s.camera, t0 = s.controls.target.clone(), d0 = c.position.clone().sub(t0), f0 = fieldOf(key), u0 = c.up.clone();
  const t1 = v.target.clone(), dir1 = v.dir.clone().normalize(), u1 = (v.up || new THREE.Vector3(0, 0, 1)).clone();
  const q0 = new THREE.Quaternion(), q1 = new THREE.Quaternion().setFromUnitVectors(d0.clone().normalize(), dir1);
  const start = performance.now();
  if (ms === 0) { apply(1); return; }
  anim = () => { const k = Math.min(1, (performance.now() - start) / ms); apply(k); if (k >= 1) anim = null; };
  function apply(k) {
    const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
    const f = Math.exp(Math.log(f0) + (Math.log(v.field) - Math.log(f0)) * e);
    const tgt = t0.clone().lerp(t1, e), dir = d0.clone().normalize().applyQuaternion(q0.clone().slerp(q1, e));
    c.up.copy(u0.clone().lerp(u1, e).normalize());
    s.controls.target.copy(tgt); c.position.copy(tgt).addScaledVector(dir, distFor(f, c)); c.lookAt(tgt);
  }
}

/* ---------- scale bar ---------- */
function fmt(nm) {
  if (nm >= 1e7) return `${+(nm / 1e7).toPrecision(3)} cm`;
  if (nm >= 1e6) return `${+(nm / 1e6).toPrecision(3)} mm`;
  if (nm >= 1e3) return `${+(nm / 1e3).toPrecision(3)} µm`;
  return `${+nm.toPrecision(3)} nm`;
}
function updateScale() {
  const s = S[active], h = s.el.clientHeight, w = s.el.clientWidth;
  const dist = s.camera.position.distanceTo(s.controls.target);
  const nmPerPx = (2 * dist * TAN / h) * UNIT_NM[active];
  let L = nmPerPx * 140, p = Math.pow(10, Math.floor(Math.log10(L))); const m = L / p;
  L = (m >= 5 ? 5 : m >= 2 ? 2 : 1) * p;
  $('bar').firstElementChild.style.width = `${L / nmPerPx}px`;
  $('barLabel').textContent = fmt(L);
  const field = nmPerPx * w;
  $('fov').textContent = `field of view ${fmt(field)} · ×${Math.round((WHOLE_BRAIN_MM * 1e6) / field).toLocaleString()} vs whole brain`;
}

/* ---------- steps ---------- */
const BB_DATA = [
  ['Specimen', 'BigBrain: whole post-mortem brain of a 65-year-old man (Amunts et al. 2013)'],
  ['Method', 'Paraffin, 7,404 coronal sections of 20 µm, cell-body stain, scanned and rebuilt in 3D'],
];
const LIC_BB = ['Licence', 'CC BY-NC-SA 4.0 · <a href="https://bigbrain.loris.ca" target="_blank" rel="noopener">BigBrain</a> · Amunts et al., Science 2013'];
const LIC_H01 = ['Licence', 'CC BY 4.0 · <a href="https://h01-release.storage.googleapis.com/landing.html" target="_blank" rel="noopener">H01</a> · Shapson-Coe et al., Science 2024'];
const SRC_MICRONS = ['Mouse data', 'MICrONS Consortium, <i>Nature</i> 640:435 (2025), <a href="https://doi.org/10.1038/s41586-025-08790-w" target="_blank" rel="noopener">doi:10.1038/s41586-025-08790-w</a> · <a href="https://www.microns-explorer.org/cortical-mm3" target="_blank" rel="noopener">microns-explorer.org</a>'];
const H01_DATA = [
  ['Specimen', 'H01: surgical sample of anterior middle temporal gyrus, removed to reach an epileptic focus in the hippocampus'],
  ['Method', 'Serial-section electron microscopy (4 nm pixels, ~33 nm sections), cell bodies and vessels segmented by the authors'],
];

const Y_SEC = 33;
const Y_DIST = (y = Y) => { const s = N.soma.centroid_um, p = y.post_um; return Math.round(Math.hypot(p[0] - s[0], p[1] - s[1], p[2] - s[2])); };
let STEPS = [];
function defineSteps() {
  const B = M.brain, sec = M.section, C = M.cells;
  const fmtN = (x) => x.toLocaleString();
  STEPS = [
    { scene: 'brain', title: 'A whole human brain', clip: false, sec: 0,
      body: 'This is the outer (pial) surface of BigBrain, traced from a brain that was cut into thousands of thin sections, stained and imaged. The orange patch is the front third of the <b>middle temporal gyrus</b>, on both sides.',
      data: [...BB_DATA, ['Surface', `Pial surface, 2016 release; <b class="d">simplified for display</b> from ${fmtN(B.hemis.left.triangles_full)} to ${fmtN(B.hemis.left.triangles)} triangles per hemisphere`], ['Orange', 'DKT atlas region "middle temporal gyrus", front third along its length, mapped onto BigBrain by its authors'], LIC_BB],
      view: () => ({ target: brain.centre, dir: new THREE.Vector3(-1, 0.75, 0.5), field: 175 }) },
    { scene: 'brain', title: 'The temporal lobe', clip: false, sec: 0,
      body: 'The middle temporal gyrus runs along the side of the temporal lobe. The front of it is where the H01 sample (next) was taken from, in a different person. Which hemisphere H01 came from is not given in its paper, so both sides are marked.',
      data: [['Region', `Front third of the middle temporal gyrus: ${fmtN(B.hemis.left.anterior_vertices_full)} (left) and ${fmtN(B.hemis.right.anterior_vertices_full)} (right) surface points of 163,842`], ['Approximate', 'An atlas region on a different brain. It shows roughly where, not the exact spot'], LIC_BB],
      view: () => ({ target: brain.mtgC.clone().add(new THREE.Vector3(0, -8, 4)), dir: new THREE.Vector3(-1, 0.12, 0.12), field: 80 }) },
    { scene: 'brain', title: 'One real section', clip: true, sec: 1,
      body: `The brain is cut along one of its own sections, through the front part of the temporal lobe, and that section is shown where it was cut. Seen from the front, so the left hemisphere is on the right. Dark bands are the cortex (more cell bodies); paler regions are white matter.`,
      data: [['Image', `BigBrain volume at its published <b class="m">80 µm</b> level (${sec.overview.shape[1]}×${sec.overview.shape[0]} pixels), downsampled by the publisher`], ['Display', '<b class="d">Linear contrast stretch</b>; the white background (no tissue) is shown transparent'], ['Orange lines', 'Middle temporal gyrus where the full-resolution surface crosses this plane (atlas, approximate)'], LIC_BB],
      view: () => ({ target: new THREE.Vector3(S.brain.camera.aspect > 1.2 ? 16 : 0, sec.overview.y_mm_centre, 0), dir: new THREE.Vector3(0, 1, 0), up: new THREE.Vector3(0, 0, 1), field: 150 }) },
    { scene: 'brain', title: 'The middle temporal gyrus at 20 µm', clip: true, sec: 2,
      body: 'Closer in, the same section at full resolution. Each pixel is 20 µm, about the size of one cell body, so single cells are at the limit; but the cortex is visibly layered, darker and paler bands running parallel to the surface.',
      data: [['Image', `One 20 µm section (index ${sec.detail.y_index} of 7,404), <b class="m">full resolution</b>, ${sec.detail.shape[1]}×${sec.detail.shape[0]} pixels`], ['Display', '<b class="d">Linear contrast stretch</b>, JPEG quality 90 (mean error 1.2 grey levels of 255, checked against the published volume)'], LIC_BB],
      view: () => ({ target: brain.secC.clone(), dir: new THREE.Vector3(0, 1, 0), up: new THREE.Vector3(0, 0, 1), field: 9 }) },
    { scene: 'brain', title: 'A few millimetres of cortex', clip: true, sec: 2,
      body: 'This is about the size of the H01 sample, which spans the full depth of the cortex, from the surface down into the white matter. To see individual cells, synapses and vessels we need a different kind of data: an electron microscope, and a different person.',
      data: [['Image', 'Same 20 µm section'], LIC_BB],
      view: () => ({ target: brain.secC.clone(), dir: new THREE.Vector3(0, 1, 0), up: new THREE.Vector3(0, 0, 1), field: 5 }) },
    { card: { h: 'From one person to another', at: 'Before: BigBrain', bt: 'After: H01', next: 'Continue to H01',
        a: 'Whole post-mortem brain of a 65-year-old man with no known neurological disease. Fixed, embedded in paraffin, cut into 7,404 coronal sections of 20 µm, stained for cell bodies and imaged by light microscopy (Amunts et al. 2013).',
        b: 'About 1 mm³ of fresh tissue removed during epilepsy surgery from the anterior middle temporal gyrus, to reach the hippocampus. Imaged by serial-section electron microscopy at 4 nm pixels; about 57,000 cells reported by the authors (Shapson-Coe et al. 2024).',
        why: 'These are two different people, two different techniques, and two different kinds of preparation. The orange region on BigBrain is the matching atlas region, not the place this sample was cut from. Nothing is blended between the two: the next picture is H01 only.' },
      title: 'Specimen jump',
      body: 'From here on the data come from a different person and a different method. The block is shown at the same scale as the section you just saw.',
      data: [] },
    { scene: 'block', title: 'H01: a slab of human temporal cortex', cells: 1, vessels: 1,
      body: `Every dot is one cell body (${fmtN(C.count)} in all), drawn at its measured position. The slab is about 170 µm thick and spans all six layers of the cortex, with the brain's surface at the top and white matter at the bottom.`,
      data: [...H01_DATA, ['Cells', `${fmtN(C.count)} segmented cell bodies (neurons and glia together), from the 2 µm level of the cell-body segmentation`], ['Box', `Volume ${(C.volume_extent_um[0] / 1000).toFixed(2)} × ${(C.volume_extent_um[1] / 1000).toFixed(2)} × ${(C.volume_extent_um[2] / 1000).toFixed(2)} mm (bounding box of the published volume)`], LIC_H01],
      view: () => ({ target: new THREE.Vector3(0, 0, 0), dir: new THREE.Vector3(0, 0, 1), up: new THREE.Vector3(0, 1, 0), field: 5000 }) },
    { scene: 'block', title: 'Six layers', cells: 1, vessels: 0.25, labels: true,
      body: 'Colour shows each cell\'s cortical layer, read from the layer map published with H01. The authors drew the layers from how big and how densely packed the cell bodies are. Layer 1 near the surface has few cells; the white matter at the bottom holds mostly glia.',
      data: [['Layers', 'Layer of each cell from the published layer segmentation (2 µm level) at the cell\'s centroid; ' + `${fmtN(C.no_layer)} cells fall outside it (grey)`], ['Sizes', '<b class="d">Dot size</b> is the cell body\'s equivalent-sphere diameter, from 2 µm voxels, so coarse'], LIC_H01],
      view: () => ({ target: new THREE.Vector3(0, 0, 0), dir: new THREE.Vector3(0.35, -0.5, 1), up: new THREE.Vector3(0, 1, 0), field: 4200 }) },
    { scene: 'block', title: 'Cell bodies and blood vessels', cells: 0.35, vessels: 1,
      body: 'Zoomed into layers 2 and 3. The red tubes are the blood vessels traced through the volume, down to capillaries a few micrometres wide, threading between the cell bodies. Drag to turn the slab.',
      data: [['Display', '<b class="d">Cells drawn see-through</b> here so the vessels behind them show'], ['Vessels', M.vessels ? `${fmtN(M.vessels.segments)} vessel segments, dataset meshes (level ${M.vessels.lod}); ${M.vessels.simplified === 'none' ? 'not simplified' : '<b class="d">simplified for display</b> to ' + fmtN(M.vessels.triangles) + ' triangles'}` : 'not loaded'], ['Cells', 'Same cell bodies; dot size is coarse (2 µm voxels)'], LIC_H01],
      view: () => { const L = C.layers.L2.centroid_um, L3 = C.layers.L3.centroid_um, c = block.ctr; const p = new THREE.Vector3((L[0] + L3[0]) / 2 - c[0], (L[1] + L3[1]) / 2 - c[1], 0).applyEuler(block.group.rotation); return { target: p, dir: new THREE.Vector3(0.45, -0.35, 1), up: new THREE.Vector3(0, 1, 0), field: 300 }; } },
    { scene: 'block', title: 'One neuron', cells: 0.07, vessels: 0, neuron: 1,
      body: `One pyramidal neuron from layer 3, traced in full by the H01 team. The cell body sits in layer 3; the apical dendrite climbs toward the surface and the basal dendrites spread around the cell body. It is one of the 104 cells the authors corrected by hand.`,
      data: [['Cell', `H01 proofread cell ${N.cell} (tags: ${N.tags.join(', ')}); cell body ${N.soma.diameter_um} µm across`], ['Shape', 'The dataset\'s own surface mesh, streamed from the H01 bucket and decoded in your browser (coarse level first, then level 2: 571,892 triangles)'], ['Checked', 'Same vertices and triangles as CloudVolume at both levels'], ['Other cells', '<b class="d">Dimmed</b> so the neuron stands out'], LIC_H01],
      view: () => ({ target: nPos(N.soma.centroid_um).add(new THREE.Vector3(0, 90, 0)), dir: new THREE.Vector3(0.3, -0.25, 1), up: new THREE.Vector3(0, 1, 0), field: 820 }) },
    { scene: 'block', title: 'Its synapses', cells: 0.08, vessels: 0, neuron: 1, syn: 1,
      body: `Every dot is a synapse on this neuron: ${fmtN(N.inputs.n)} inputs it receives and ${fmtN(N.outputs.n)} outputs it makes along its axon. Orange inputs are excitatory, blue are inhibitory. Near the cell body almost all inputs are inhibitory (85 of 89 within 30 µm); out on the dendrites about a third are (36% beyond 60 µm).`,
      data: [['Synapses', `${fmtN(N.inputs.n)} inputs and ${fmtN(N.outputs.n)} outputs, from the authors' list for this proofread cell`], ['Type', `Excitatory ${fmtN(N.counts.post.excitatory)}, inhibitory ${fmtN(N.counts.post.inhibitory)} inputs; <b class="d">machine-classified</b> by the H01 team${N.counts.post.unmatched ? `; ${fmtN(N.counts.post.unmatched)} not matched (grey)` : ''}`], ['Outputs', `White. The classifier calls ${fmtN(N.counts.pre.inhibitory)} of the ${fmtN(N.outputs.n)} <b class="d">inhibitory</b>, but a pyramidal cell's outputs should all be excitatory: a sign of its error rate`], ['Checked', 'Every synapse matched bit-exactly to the dataset\'s annotations (relationship and spatial indexes) and lies within 1 µm of this neuron\'s surface (median 0.02 µm)'], ['Markers', '<b class="d">Dots mark positions</b>; they are drawn larger than a synapse so they can be seen'], LIC_H01],
      view: () => ({ target: nPos(N.soma.centroid_um).add(new THREE.Vector3(0, 40, 0)), dir: new THREE.Vector3(0.2, -0.15, 1), up: new THREE.Vector3(0, 1, 0), field: 420 }) },
    { scene: 'block', title: 'Along one dendrite', cells: 0, vessels: 0, neuron: 1, syn: 1,
      body: 'Closer, on the stretch of dendrite with the most inputs. Each dot sits where the electron microscope shows a synapse onto this cell. Next: one of these synapses, in the electron microscope itself.',
      data: [['Synapses', 'Same synapses, at their measured positions (8 × 8 × 33 nm voxels)'], ['Markers', '<b class="d">Dots mark positions</b>, about 1 µm across on screen at this scale; a synapse\'s contact is a few hundred nanometres'], LIC_H01],
      view: () => ({ target: N.dense.clone(), dir: new THREE.Vector3(0.35, -0.2, 1), up: new THREE.Vector3(0, 1, 0), field: 45 }) },
    { scene: 'block', title: 'One synapse, in place', cells: 0, vessels: 0, neuron: 1, syn: 0, meshOp: 0.5, em: 1, detail: 1,
      body: `One excitatory input on a dendritic spine, ${Y_DIST()} µm from the cell body. The grey square is a real electron micrograph, 2.56 µm across, placed at its measured position: one ${Y_SEC} nm section cutting through the spine. The green line is where this neuron crosses it. Use the slider to step through the 9 sections around it.`,
      data: () => [['Image', 'H01 electron microscopy at its <b class="m">full resolution, 4 nm pixels</b>, one 33 nm section per slider step'], ['Neuron', Y.detailTris ? `The dataset's finest surface mesh (level 0), <b class="d">only the part within ${DET} µm of the synapse</b> (${fmtN(Y.detailTris)} triangles), <b class="d">drawn see-through</b> so the section shows inside it` : 'The dataset\'s level-2 surface mesh while the finest level loads, <b class="d">drawn see-through</b> so the section shows inside it'], ['Choice', 'Picked by eye as the clearest of 12 randomly drawn excitatory inputs lying within one section'], LIC_H01],
      view: () => { const t = nPos(Y.mid); return { target: t.clone().add(new THREE.Vector3(0, 0, 0)), dir: new THREE.Vector3(0.55, -0.45, 1), up: new THREE.Vector3(0, 1, 0), field: 7 }; } },
    { scene: 'block', title: 'A synapse at 4 nanometres', cells: 0, vessels: 0, neuron: 0, syn: 0, em: 2,
      body: 'The green outline is this neuron: the head of one of its spines. The magenta outline is the axon that contacts it. The axon\'s ending is packed with small round vesicles, each about 40 nm across, that hold the neurotransmitter. Where the two cells touch, the spine\'s membrane is lined by a dark band, the postsynaptic density.',
      data: [['Image', `4 nm pixels, ${Y.em.size_px[0]}×${Y.em.size_px[1]} px, 9 sections 33 nm apart; JPEG quality ${Y.em.jpeg_quality} (mean error 2.2 grey levels of 255). <b class="m">No smoothing or contrast change</b>: the grain is the microscope's noise`], ['Outlines', `Green: the proofread neuron in H01's proofread segmentation. Magenta: segment ${Y.pre_segment} of the automatic segmentation (c3), the presynaptic cell named by the synapse annotation. Both are <b class="d">machine segmentation</b>, drawn as outlines at their 8 nm pixels`], ['Labels', 'Vesicles and the postsynaptic density are named by us from the image; they are not annotated in the dataset'], ['Checked', 'The image matches our own read of the raw files pixel for pixel; both outlines match our own decode of the segmentation pixel for pixel; the neuron\'s surface mesh crosses these sections a median 16 nm from the green outline; the annotation\'s pre and post points lie inside the magenta and green cells'], ['Type', `<b class="d">Machine-classified</b> ${Y.type_name} by the H01 team`], LIC_H01],
      view: () => ({ target: nPos(Y.ctr).add(new THREE.Vector3(0, 0, 0)), dir: new THREE.Vector3(0, 0, 1), up: new THREE.Vector3(0, 1, 0), field: 2.4 }) },
    { card: { h: 'From tissue to a purified molecule', at: 'Before: H01 tissue', bt: `After: PDB ${R.meta.id}`, next: 'Continue to the molecule', keep: true,
        a: 'The synapse above, imaged where it sits in this person\'s cortex. At 4 nm pixels the microscope shows membranes and vesicles, but not single protein molecules.',
        b: `A human NMDA-type glutamate receptor, one of the receptors found at excitatory synapses like this one. Its genes were expressed in insect cells, the protein purified, frozen and imaged by cryo-electron microscopy; the atomic model combines many copies (${R.meta.resolution_A} Å; ${R.meta.citation.authors[0].split(',')[0]} et al., ${R.meta.citation.journal} ${R.meta.citation.year}).`,
        why: 'This molecule was not imaged in this tissue, nor in this person. It is shown beside the synapse at the same scale. The one view that places it in the synapse is labelled Model.' },
      title: 'Specimen jump', body: 'From here on the data come from a purified protein, not from the tissue.', data: [] },
    { scene: 'block', title: 'A receptor at true size', cells: 0, vessels: 0, neuron: 0, syn: 0, em: 3, rec: 1,
      body: `The small shape beside the synapse is one glutamate receptor at its true size: ${R.size_nm.mesh[2].toFixed(0)} nm tall. Here the outlines of the spine and the axon, shown two steps back, are ${R.membrane.gap_to_axon_nm} nm apart. It floats above the section and is drawn here only for scale: it was not imaged in this tissue. Receptors like it sit in the spine's membrane, facing the axon.`,
      data: [['Molecule', `PDB <a href="https://www.rcsb.org/structure/${R.meta.id}" target="_blank" rel="noopener">${R.meta.id}</a>: ${R.meta.title.replace('hGluN1a-2B NMDAR', 'human GluN1/GluN2B NMDA receptor')}`], ['Placement', '<b class="d">Placed by us</b> beside the synapse, upright as it would stand in the membrane, 50 nm off the section; same scale as the image'], ['Image', 'The same 4 nm section, without the outlines; at this zoom each 4 nm pixel is several screen pixels wide'], ['Licence', 'PDB data: CC0 · H01: CC BY 4.0']],
      view: () => { const t = recPose(1).p.clone().lerp(recPose(3).p, 0.5); return { target: blockOf(t).add(new THREE.Vector3(0, 0, 0)), dir: new THREE.Vector3(0.35, -0.3, 1), up: new THREE.Vector3(0, 1, 0), field: 0.26 }; } },
    { scene: 'block', title: 'The receptor up close', cells: 0, vessels: 0, neuron: 0, syn: 0, em: 0, rec: 2,
      body: `Four protein chains: two GluN1 (blue) and two GluN2B (gold). The lower part spans the membrane and holds the ion channel, here in its open state. Glutamate binds the two GluN2B chains and glycine the two GluN1 chains (markers drawn through the surface); both must bind before the channel opens. The top layer reaches across the cleft toward the axon.`,
      data: () => [['Structure', `${R.meta.method.toLowerCase().replace('electron microscopy', 'Cryo-electron microscopy')}, ${R.meta.resolution_A} Å, released ${R.meta.released}; ${R.meta.citation.authors[0].split(',')[0]} et al., <a href="https://doi.org/${R.meta.citation.doi}" target="_blank" rel="noopener">${R.meta.citation.journal} ${R.meta.citation.year}</a>`], ['Source', `All four chains <b class="m">Homo sapiens</b> (GluN1 UniProt ${R.subunits.A.uniprot}, GluN2B ${R.subunits.B.uniprot}), made in ${R.subunits.A.host[0]} insect cells; the flexible tails inside the cell were removed before imaging`], ['Surface', `<b class="d">Solvent-excluded surface</b> computed by us from the ${fmtN(R.atoms_protein)} protein atoms (probe 1.4 Å), <b class="d">simplified for display</b> from ${fmtN(R.surface.triangles_full)} to ${fmtN(R.surface.triangles)} triangles; lipids, water and the bound oxysterol (24S-hydroxycholesterol) are left out`], ['Checked', 'Atoms identical to an independent mmCIF reader (gemmi); the surface lies a median 0.03 nm outside the atoms and encloses every atom centre; height 17.3 nm vs 17.0 nm between the outermost atom centres'], ['Labels', 'Glutamate and glycine positions are from the model; the membrane span is <b class="d">approximate</b> (centre of the four transmembrane helices)'], ['Licence', 'PDB data: CC0']],
      view: () => { const p = recPose(2), up = blockOf(p.n), side = new THREE.Vector3(0, 0, 1).cross(up); return { target: blockOf(p.p.clone().add(p.n.clone().multiplyScalar(0.0085))).addScaledVector(up, 0), dir: new THREE.Vector3(0, 0, 1).addScaledVector(side, 0.55).addScaledVector(up, 0.25), up, field: 0.026 }; } },
    { scene: 'block', title: 'Model: where it would sit', cells: 0, vessels: 0, neuron: 0, syn: 0, em: 1, rec: 3,
      body: `<b style="color:var(--warn)">Model, not a measurement.</b> The same receptor drawn in the spine's membrane at this synapse, facing the axon, to show the sizes together: the receptor is ${R.size_nm.mesh[2].toFixed(0)} nm tall, and the two cells' outlines are ${R.membrane.gap_to_axon_nm} nm apart here (machine segmentation, 8 nm pixels). The electron microscope cannot see single receptors, so where along the membrane it sits, and how many there are, is not known from these data.`,
      data: [['Membrane', 'Where the neuron\'s outline crosses the line from the annotation\'s post point to its pre point, in the centre section (8 nm pixels)'], ['Placement', '<b class="d">Chosen by us</b>: channel centre on that membrane point, pointing at the axon; its turn about that axis is arbitrary'], ['Molecule', `PDB ${R.meta.id}, purified human protein (not from this tissue)`], ['Licence', 'PDB data: CC0 · H01: CC BY 4.0']],
      view: () => { const p = recPose(3); return { target: blockOf(p.p.clone().add(p.n.clone().multiplyScalar(0.01))).add(new THREE.Vector3(0, 0, 0)), dir: new THREE.Vector3(0, -0.15, 1), up: new THREE.Vector3(0, 1, 0), field: 0.1 }; } },
    // ---- milestone 6: the inhibitory branch (same neuron; a synapse on its cell body, then a GABA-A receptor) ----
    { scene: 'block', sy: 'inh', title: 'An inhibitory synapse, on the cell body', cells: 0, vessels: 0, neuron: 1, syn: 0, meshOp: 0.5, em: 1, detail: 1,
      body: `Back in the tissue, the other kind of synapse. Near the cell body almost every input to this neuron is inhibitory; this one sits on the cell body itself, ${Y_DIST(Yi)} µm from its centre (the cell body is ${N.soma.diameter_um} µm across). Again a real electron micrograph, 2.56 µm across, at its measured position; the green line is where this neuron crosses it.`,
      data: () => [['Image', 'H01 electron microscopy at its <b class="m">full resolution, 4 nm pixels</b>, one 33 nm section per slider step'], ['Neuron', Yi.detailTris ? `The dataset's finest surface mesh (level 0), <b class="d">only the part within ${DET} µm of the synapse</b> (${fmtN(Yi.detailTris)} triangles), <b class="d">drawn see-through</b>` : 'The dataset\'s level-2 surface mesh while the finest level loads, <b class="d">drawn see-through</b>'], ['Choice', `Picked by eye as the clearest of the 17 inhibitory inputs within 14 µm of the cell body's centre that lie within one section (input ${Yi.input_index} of the authors' list)`], ['Type', `<b class="d">Machine-classified</b> ${Yi.type_name} by the H01 team`], LIC_H01],
      view: () => ({ target: nPos(Yi.mid), dir: new THREE.Vector3(0.55, -0.45, 1), up: new THREE.Vector3(0, 1, 0), field: 9 }) },
    { scene: 'block', sy: 'inh', title: 'An inhibitory synapse at 4 nanometres', cells: 0, vessels: 0, neuron: 0, syn: 0, em: 2,
      body: 'The green outline is this neuron\'s cell body. The magenta outline is the axon ending that contacts it, lying flat against the cell body and filled with vesicles. If the machine classification is right, those vesicles hold GABA, which quiets the neuron by opening chloride channels in its membrane.',
      data: [['Image', `4 nm pixels, ${Yi.em.size_px[0]}×${Yi.em.size_px[1]} px, 9 sections 33 nm apart; JPEG quality ${Yi.em.jpeg_quality} (mean error 2.3 grey levels of 255). <b class="m">No smoothing or contrast change</b>`], ['Outlines', `Green: the proofread neuron in H01's proofread segmentation. Magenta: segment ${Yi.pre_segment} of the automatic segmentation (c3), the presynaptic cell named by the synapse annotation. Both are <b class="d">machine segmentation</b>, drawn at their 8 nm pixels`], ['Labels', 'Vesicles are named by us from the image; they are not annotated in the dataset. GABA is what inhibitory synapses release in the cortex; it is not seen in the image'], ['Checked', 'Same checks as the first synapse: the image matches our own read of the raw files pixel for pixel; both outlines match our own decode of the segmentation pixel for pixel; the neuron\'s surface mesh crosses these sections a median 16 nm from the green outline; the annotation\'s pre and post points lie inside the magenta and green cells'], ['Type', `<b class="d">Machine-classified</b> ${Yi.type_name} by the H01 team`], LIC_H01],
      view: () => ({ target: nPos(Yi.ctr), dir: new THREE.Vector3(0, 0, 1), up: new THREE.Vector3(0, 1, 0), field: 2.4 }) },
    { card: { h: 'Again, from tissue to a purified molecule', at: 'Before: H01 tissue', bt: `After: PDB ${Ri.meta.id}`, next: 'Continue to the molecule', keep: true,
        a: 'The inhibitory synapse above, imaged where it sits in this person\'s cortex. At 4 nm pixels single protein molecules are not visible.',
        b: `A human GABA-A receptor of the α1β2γ2 kind, the most common at inhibitory synapses in the brain, with GABA bound. Its genes were expressed in cultured human cells, the protein purified, frozen and imaged by cryo-electron microscopy (${Ri.meta.resolution_A} Å; ${Ri.meta.citation.authors[0].split(',')[0]} et al., ${Ri.meta.citation.journal} ${Ri.meta.citation.year}).`,
        why: 'This molecule was not imaged in this tissue, nor in this person. It is shown beside the synapse at the same scale. The one view that places it in the membrane is labelled Model.' },
      title: 'Specimen jump', body: 'From here on the data come from a purified protein, not from the tissue.', data: [] },
    { scene: 'block', sy: 'inh', rc: 'gaba', title: 'A GABA-A receptor at true size', cells: 0, vessels: 0, neuron: 0, syn: 0, em: 3, rec: 1,
      body: `The small shape beside the synapse is one GABA-A receptor at its true size: ${Ri.size_nm.mesh[2].toFixed(0)} nm tall, against ${R.size_nm.mesh[2].toFixed(0)} nm for the glutamate receptor at the excitatory synapse. Here the outlines of the cell body and the axon ending are ${Ri.membrane.gap_to_axon_nm} nm apart. It floats above the section for scale only: it was not imaged in this tissue.`,
      data: [['Molecule', `PDB <a href="https://www.rcsb.org/structure/${Ri.meta.id}" target="_blank" rel="noopener">${Ri.meta.id}</a>: ${Ri.meta.title}`], ['Placement', '<b class="d">Placed by us</b> beside the synapse, upright as it would stand in the membrane, 50 nm off the section; same scale as the image'], ['Image', 'The same 4 nm section, without the outlines'], ['Licence', 'PDB data: CC0 · H01: CC BY 4.0']],
      view: () => { const t = recPose(1, 'gaba').p.clone().lerp(recPose(3, 'gaba').p, 0.2); return { target: blockOf(t), dir: new THREE.Vector3(0.35, -0.3, 1), up: new THREE.Vector3(0, 1, 0), field: 0.2 }; } },
    { scene: 'block', sy: 'inh', rc: 'gaba', title: 'The GABA-A receptor up close', cells: 0, vessels: 0, neuron: 0, syn: 0, em: 0, rec: 2,
      body: 'Five protein chains ring a central pore: two α1 (blue), two β2 (gold) and one γ2 (lilac). GABA binds at the two places where a β2 chain meets an α1 chain (markers drawn through the surface). When it binds, the pore opens and lets chloride ions into the cell.',
      data: () => [['Structure', `Cryo-electron microscopy, ${Ri.meta.resolution_A} Å, released ${Ri.meta.released}; ${Ri.meta.citation.authors[0].split(',')[0]} et al., <a href="https://doi.org/${Ri.meta.citation.doi}" target="_blank" rel="noopener">${Ri.meta.citation.journal} ${Ri.meta.citation.year}</a>`], ['Source', `All five chains <b class="m">Homo sapiens</b> (α1 UniProt ${Ri.subunits.B.uniprot}, β2 ${Ri.subunits.A.uniprot}, γ2 ${Ri.subunits.E.uniprot}), made in cultured human cells; the long loop inside the cell is not in the model`], ['Left out', `An antibody fragment from mouse (chains ${Ri.excluded_chains.join(', ')}), bound to help the imaging; sugars and water`], ['Surface', `<b class="d">Solvent-excluded surface</b> computed by us from the ${fmtN(Ri.atoms_protein)} protein atoms (probe 1.4 Å), <b class="d">simplified for display</b> from ${fmtN(Ri.surface.triangles_full)} to ${fmtN(Ri.surface.triangles)} triangles`], ['Checked', `Atoms identical to an independent mmCIF reader (gemmi); the surface lies a median 0.03 nm outside the atoms and encloses every atom centre; height ${Ri.size_nm.mesh[2].toFixed(1)} nm vs ${Ri.size_nm.atoms[2].toFixed(1)} nm between the outermost atom centres`], ['Labels', 'GABA positions are from the model; the membrane span is <b class="d">approximate</b> (centre of the transmembrane helices)'], ['Licence', 'PDB data: CC0']],
      view: () => { const p = recPose(2, 'gaba'), up = blockOf(p.n), side = new THREE.Vector3(0, 0, 1).cross(up), h = Ri.size_nm.mesh[2] / 2000; return { target: blockOf(p.p.clone().add(p.n.clone().multiplyScalar(h))), dir: new THREE.Vector3(0, 0, 1).addScaledVector(side, 0.55).addScaledVector(up, 0.25), up, field: 0.019 }; } },
    { scene: 'block', sy: 'inh', rc: 'gaba', title: 'Model: where it would sit', cells: 0, vessels: 0, neuron: 0, syn: 0, em: 1, rec: 3,
      body: `<b style="color:var(--warn)">Model, not a measurement.</b> The same receptor drawn in the cell body's membrane at this synapse, facing the axon ending: ${Ri.size_nm.mesh[2].toFixed(0)} nm tall, where the two cells' outlines are ${Ri.membrane.gap_to_axon_nm} nm apart (machine segmentation, 8 nm pixels). Where along the membrane it sits, and how many there are, is not known from these data.`,
      data: [['Membrane', 'Where the neuron\'s outline crosses the line from the annotation\'s post point to its pre point, in the centre section (8 nm pixels)'], ['Placement', '<b class="d">Chosen by us</b>: pore centre on that membrane point, pointing at the axon ending; its turn about that axis is arbitrary'], ['Molecule', `PDB ${Ri.meta.id}, purified human protein (not from this tissue)`], ['Licence', 'PDB data: CC0 · H01: CC BY 4.0']],
      view: () => { const p = recPose(3, 'gaba'); return { target: blockOf(p.p.clone().add(p.n.clone().multiplyScalar(0.007))), dir: new THREE.Vector3(0, -0.15, 1), up: new THREE.Vector3(0, 1, 0), field: 0.08 }; } },
    // ---- milestone 7: explore ----
    { scene: 'block', explore: true, title: 'Explore: open any synapse', cells: 0.08, vessels: 0, neuron: 1, syn: 1,
      body: `Your turn. Every dot is one of this neuron's ${fmtN(N.inputs.n + N.outputs.n)} synapses (orange excitatory and blue inhibitory inputs, white outputs). Click or tap one to open it at 4 nm (it takes 5–30 seconds): your browser reads the electron micrographs and both segmentations straight from the public H01 data, the same way the two synapses above were made. These are not picked by us, so some will be unclear: seen edge-on, cut at a slant, or with a missing or wrong automatic outline.`,
      data: [['Read', 'Live from the H01 bucket (4nm_raw, proofread_104, c3), a few megabytes per synapse, by the same reader as this site\'s Viewer'], ['Crop', '2.56 µm square at 4 nm pixels, 9 sections of 33 nm, centred between the annotation\'s two points, as for the two synapses above'], ['Outlines', 'Green: the proofread neuron. Magenta: the partner cell\'s segment in the automatic segmentation (c3), as named by the synapse annotation itself (read from its index in the bucket). <b class="d">Machine segmentation</b>: a c3 segment can be only a piece of the partner cell'], ['Checked', 'Opening the two shipped synapses here gives exactly the same pixels as the Python build (0 of 3,686,400 image pixels and 0 of 921,600 label pixels differ, for each) and the same partner cells. Each annotation\'s points are checked against the synapse list before it is drawn'], ['Type', '<b class="d">Machine-classified</b> by the H01 team'], LIC_H01],
      view: () => ({ target: nPos(N.soma.centroid_um).add(new THREE.Vector3(0, 40, 0)), dir: new THREE.Vector3(0.2, -0.15, 1), up: new THREE.Vector3(0, 1, 0), field: 420 }) },
    { card: { to: 'cmp', h: 'From human to mouse', at: 'Before: H01', bt: 'After: MICrONS',
        a: 'About 1 mm³ of human temporal cortex, removed in epilepsy surgery; electron microscopy at 4 nm pixels, sections about 33 nm thick (Shapson-Coe et al. 2024).',
        b: 'About 1 mm³ of visual cortex from one mouse, whose cells were first recorded alive; electron microscopy at 4 nm pixels, sections about 40 nm thick (MICrONS Consortium 2025).',
        why: 'A different species, animal, lab and preparation. Each column is measured in its own data set\'s terms, and the two define layers differently (stated in each step). Nothing is blended: the two sit side by side, at one scale.' },
      title: 'Specimen jump',
      body: 'From here on the picture shows two samples at once: mouse visual cortex (left) and the human temporal cortex you have been in (right).',
      data: [] },
    { scene: 'cmp', cmp: { tint: 0, cells: 1, neurons: 0 }, title: 'Mouse beside human',
      body: () => `Each column is a slab of real cell positions, 0.5 mm wide and ${C8.mouse.slab.thickness_um} µm thick, drawn at one scale: mouse visual cortex on the left, human temporal cortex on the right, lined up at the top of layer 2/3. From there down to the white matter the mouse cortex is ${C8.m26} µm thick and the human ${fmtN(C8.h26)} µm, ${(C8.h26 / C8.m26).toFixed(1)} times deeper. Layer 1 is cropped in both: neither sample holds all of it here.`,
      data: () => [['Mouse layers', `Boundaries where the most common excitatory cell type changes (23P, 4P, 5P, 6P), as classified by <b class="d">machine</b> (MICrONS cell-type model aibs_metamodel_celltypes_v661), measured along the normal to the layers (they tilt ${Math.abs(C8.mouse.tilt_deg).toFixed(1)}° in this box). Top of L2/3 and of the white matter: where neuron density crosses half its level inside the layer. <b class="m">Checked</b> against the recorded cells' own layer calls: within 5 µm`],
        ['Human layers', `The layer map drawn by the H01 authors. Thickness is the median along the normal to the layers over the whole sample (L2 ${C8.human.thickness_um.L2.median}, L3 ${C8.human.thickness_um.L3.median}, L4 ${C8.human.thickness_um.L4.median}, L5 ${C8.human.thickness_um.L5.median}, L6 ${C8.human.thickness_um.L6.median} µm); the lines are the boundaries in this column, the labels give the medians. <b class="m">Checked</b> with a second estimator (straight boundary fits): within 7%`],
        ['Columns', `Mouse: inside V1, centred on the neuron shown later. Human: chosen by rule, the 0.5 mm where every boundary lies inside the volume and the layers are flattest (each boundary moves ${Math.round(C8.human.column.boundary_spread_um / 6)} µm on average across it)`],
        ['Display', `One dot per cell at its measured position, <b class="d">all drawn the same size</b>; cells from ${C8.mouse.slab.above_L23_um} µm above L2/3 to ${C8.mouse.slab.below_WM_um} µm into the white matter`],
        ['Not corrected', 'Tissue shrinks or swells by different amounts in each preparation; lengths are as each data set gives them'],
        SRC_MICRONS, LIC_H01],
      view: () => cmpView(-967, 2750) },
    { scene: 'cmp', cmp: { tint: 1, cells: 1, neurons: 0 }, title: 'Neurons and glia',
      body: () => { const m = C8.mouse.layers['L2/3'], h = C8.human.layers['L2/3']; return `Now each dot is coloured by what kind of cell it is: warm for neurons, blue for glia (red: cells of the blood vessel wall, grey: not typed). In layer 2/3 the mouse packs ${fmtN(Math.round(m.neurons_per_mm3 / 1000) * 1000)} neurons into a cubic millimetre and the human ${fmtN(Math.round(h.neurons_per_mm3 / 1000) * 1000)}, about ${Math.round(m.neurons_per_mm3 / h.neurons_per_mm3)} times fewer. This human sample has ${(h.glia_per_neuron).toFixed(2)} glia for every neuron there; the mouse ${(m.glia_per_neuron).toFixed(2)}.`; },
      data: () => [['Mouse cells', `${fmtN(C8.mouse.layers['L2/3'].neurons)} neurons and ${fmtN(C8.mouse.layers['L2/3'].glia)} glia in L2/3 of a ${C8.mouse.box_um.x[1] - C8.mouse.box_um.x[0]} × ${C8.mouse.box_um.z[1] - C8.mouse.box_um.z[0]} µm box of V1: every nucleus over 25 µm³ (nucleus_detection_v0), typed by the <b class="d">machine</b> cell-type model (neurons; glia: astrocytes, oligodendrocytes and their precursors, microglia; pericytes shown as vessel cells). A second, independent classifier (nucleus_neuron_svm) gives neuron densities within 6%`],
        ['Human cells', `Every cell body of the H01 segmentation, typed by <b class="d">the H01 authors' own cell labels</b> (neuron, glia, blood-vessel cell), found by reading the automatic segmentation at each cell body's centre (${fmtN(C8.human.link.centre_hits + C8.human.link.neighbour_hits)} of ${fmtN(C8.human.link.cells)} linked; the rest grey). Layer of each cell from the authors' layer map, density over that layer's volume in the map`],
        ['Densities', `Neurons per mm³, L2/3, L4, L5, L6. Mouse ${['L2/3', 'L4', 'L5', 'L6'].map((k) => fmtN(Math.round(C8.mouse.layers[k].neurons_per_mm3 / 1000)) + 'k').join(', ')}; human ${['L2/3', 'L4', 'L5', 'L6'].map((k) => fmtN(Math.round(C8.human.layers[k].neurons_per_mm3 / 1000)) + 'k').join(', ')}`],
        ['Not corrected', 'Per cubic millimetre of tissue as each data set gives it, with no correction for shrinkage during preparation; the mouse values are higher than typical light-microscopy counts in mouse cortex'],
        ['Checked', `Human counts by the authors' own layer tags instead of the map: same layer for 94.7% of cells, L2–L6 totals within 5%`],
        SRC_MICRONS, LIC_H01],
      view: () => cmpView(-430, 1800) },
    { scene: 'cmp', cmp: { tint: 1, cells: 0.3, neurons: 1 }, title: 'One pyramidal neuron each',
      body: () => `A pyramidal neuron from each column's upper layers, at the same scale. The mouse cell's body sits ${C8.mouse.neuron.soma_depth_below_L23_top_um} µm below the top of layer 2/3; the human cell's sits ${C8.human.neuron.soma_depth_below_L23_top_um} µm down, in layer 3. Each reconstruction, axon included as far as it was traced in its volume, spans ${C8.mouse.neuron.depth_extent_um} µm (mouse) and ${C8.human.neuron.depth_extent_um} µm (human) from top to bottom.`,
      data: () => [['Mouse neuron', `Nucleus ${C8.mouse.neuron.nucleus_id}: proofread whole cell in V1, type 23P (<b class="d">machine</b>). Chosen by rule: of the proofread 23P cells in the box, the one whose cell body is nearest the middle of L2/3`],
        ['Human neuron', `Cell ${C8.human.neuron.cell}, the proofread layer 3 pyramidal neuron of the story. <b class="d">Moved sideways</b> along the layers by ${(C8.human.column.neuron_shift_um / 1000).toFixed(2)} mm into the column, kept at its own depth below the top of L2`],
        ['Shape', `Each data set's own surface mesh (level 2), <b class="d">simplified for display</b> from ${fmtN(C8.mouse.neuron.triangles_full)} (mouse) and ${fmtN(C8.human.neuron.triangles_full)} (human) to ${fmtN(C8.human.neuron.triangles)} triangles each`],
        ['Not compared', 'Total dendrite length or branching: both cells run into the edges of their volumes, so neither is complete'],
        SRC_MICRONS, LIC_H01],
      view: () => cmpView(-290, 1800) },
  ];
  // Headline, one line and a kicker per step (the full caption and data go in "How we know")
  const HEADS = [
    ['Whole brain', 'One human brain.', 'BigBrain: a real brain, cut into 7,404 sections and rebuilt in 3D. Orange marks the middle temporal gyrus.'],
    ['Temporal lobe', 'Where we are going.', 'The front of the middle temporal gyrus, marked on both sides: the H01 paper does not say which hemisphere.'],
    ['One section', 'One real slice.', 'A 20 µm section of this brain, shown where it was cut. Dark bands are cortex; pale regions are white matter.'],
    ['20 µm pixels', 'Layers, just visible.', 'Full resolution. Each pixel is about one cell body wide, and the cortex shows its bands.'],
    ['Cortex', 'The size of the next sample.', 'To see cells and synapses we need an electron microscope, and a different person.'],
    null,
    ['H01 · electron microscopy', 'Every cell body.', `${fmtN(C.count)} cells, each drawn at its measured position, through all six layers.`],
    ['Layers', 'Six layers.', 'Colour is each cell\'s layer, from the layer map the authors drew.'],
    ['Vessels', 'Capillaries between cells.', 'Blood vessels traced through the volume, threading between the cell bodies of layers 2 and 3.'],
    ['One neuron', 'One neuron, traced by hand.', 'A layer 3 pyramidal cell, one of the 104 the authors proofread.'],
    ['Synapses', `${fmtN(N.inputs.n + N.outputs.n)} synapses.`, 'Orange excitatory, blue inhibitory, as classified by machine. Near the cell body, almost every input is inhibitory.'],
    ['One dendrite', 'Along one dendrite.', 'Each dot marks where the microscope shows a synapse onto this cell.'],
    ['One synapse', 'Into the microscope.', 'A real 4 nm electron micrograph, placed where it was imaged, cutting through one spine.'],
    ['4 nm pixels', 'A synapse.', 'Green: this neuron\'s spine. Magenta: the axon that contacts it, full of vesicles. Both outlines are machine segmentation.'],
    null,
    ['Molecule', 'One receptor, true size.', `A human glutamate receptor, ${R.size_nm.mesh[2].toFixed(0)} nm tall, beside the synapse for scale. <b class="warn">It was not imaged in this tissue.</b>`],
    [`PDB ${R.meta.id} · ${R.meta.resolution_A} Å`, 'Four chains, one channel.', 'GluN1 in blue, GluN2B in gold. Glutamate and glycine must both bind before the channel opens.'],
    ['<span class="warn">Model</span>', 'Where it would sit.', '<b class="warn">A model, not a measurement:</b> the receptor drawn in this spine\'s membrane, facing the axon.'],
    ['Inhibitory synapse', 'The other kind.', 'Back in the tissue: an inhibitory input on the cell body itself, where almost every input is inhibitory.'],
    ['4 nm pixels', 'An inhibitory synapse.', 'Green: the cell body. Magenta: an axon ending lying flat against it, full of vesicles. Machine outlines; machine-classified type.'],
    null,
    ['Molecule', 'A second receptor, true size.', `A human GABA-A receptor, ${Ri.size_nm.mesh[2].toFixed(0)} nm tall, beside the synapse. <b class="warn">It was not imaged in this tissue.</b>`],
    [`PDB ${Ri.meta.id} · ${Ri.meta.resolution_A} Å`, 'Five chains, one pore.', 'α1 blue, β2 gold, γ2 lilac. GABA binds at two sites; the pore then lets chloride in.'],
    ['<span class="warn">Model</span>', 'Where it would sit.', '<b class="warn">A model, not a measurement:</b> the receptor drawn in the cell body\'s membrane, facing the axon ending.'],
    ['Your turn', 'Open any synapse.', 'Click or tap any dot to see that synapse at 4 nm, read live from the H01 data in your browser (5–30 s).'],
    null,
    ['Mouse beside human', 'Same scale, side by side.', 'Layers 2 to 6 of a mouse and of a human cortex, from top of layer 2/3 down to white matter. Real cell positions.'],
    ['Neurons and glia', 'Fewer neurons, more glia.', 'Warm dots are neurons, blue dots glia. The human column has far fewer neurons per cubic millimetre, and more glia for each one.'],
    ['Two neurons', 'One pyramidal cell each.', 'A mouse layer 2/3 cell and the human layer 3 cell from earlier, as reconstructed, at the same scale.'],
  ];
  STEPS.forEach((st, i) => { if (HEADS[i]) [st.kick, st.head, st.line] = HEADS[i]; });
}

/* ---------- the story: one beat per step, scrolled past the pinned stage ---------- */
function buildBeats() {
  const B = $('beats'), rail = $('rail');
  STEPS.forEach((st, i) => {
    const sec = document.createElement('section'); sec.className = 'beat' + (st.card ? ' card' : ''); sec.dataset.i = i; sec.id = `step-${i + 1}`;
    const n = `<span class="n">${String(i + 1).padStart(2, '0')}</span>`;
    sec.innerHTML = st.card
      ? `<div class="copy"><div class="kick jump">${n}Specimen jump</div><h2>${st.card.h}.</h2>
          <div class="pair"><div><h3>${st.card.at}</h3><p>${st.card.a}</p></div><div><h3>${st.card.bt}</h3><p>${st.card.b}</p></div></div>
          <p class="why">${st.card.why}</p></div>`
      : `<div class="copy"><div class="kick">${n}${st.kick}</div><h2>${st.head}</h2><p class="line">${st.line}</p><div class="slot"></div>${st.explore ? '<div class="ex"><p class="exInfo"></p><p class="exStatus"></p><div class="exBtns"><button class="ghost" data-a="rand">Open a random synapse</button><button class="ghost hidden" data-a="back">← Back to the neuron</button></div></div>' : ''}<button class="how">How we know →</button></div>`;
    sec.querySelector('[data-a="rand"]')?.addEventListener('click', () => { if (!explore.busy) openLive(Math.floor(Math.random() * (N.inputs.n + N.outputs.n))); });
    sec.querySelector('[data-a="back"]')?.addEventListener('click', () => closeLive());
    sec.querySelector('.how')?.addEventListener('click', () => openSheet(i));
    B.appendChild(sec);
    const d = document.createElement('button'); d.className = st.card ? 'jump' : ''; d.title = `${i + 1}. ${st.card ? 'Specimen jump' : st.title}`; d.setAttribute('aria-label', d.title);
    d.onclick = () => goStep(i); rail.appendChild(d);
  });
  const io = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) show(+e.target.dataset.i); }, { rootMargin: '-50% 0px -50% 0px' });
  B.querySelectorAll('.beat').forEach((b) => io.observe(b));
}
function goStep(i, smooth = true) { const el = $(`step-${Math.max(0, Math.min(STEPS.length - 1, i)) + 1}`); el?.scrollIntoView({ behavior: smooth && !still.matches ? 'smooth' : 'instant', block: 'center' }); }
function openSheet(i) {
  const st = STEPS[i]; $('sheetTitle').textContent = st.title; $('sheetBody').innerHTML = typeof st.body === 'function' ? st.body() : st.body;
  $('sheetData').innerHTML = (typeof st.data === 'function' ? st.data() : st.data).map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');
  $('sources').classList.add('hidden'); $('sheet').classList.remove('hidden'); $('sheet').scrollTop = 0;
}

function setVis(st) {
  const showSec = st.sec || 0;
  brain.mat.clippingPlanes = st.clip ? [brain.clip] : []; brain.mat.needsUpdate = true;
  // with the section shown, the surface behind it would show through the sulci (gaps with no tissue): hide it
  brain.left.visible = brain.right.visible = showSec === 0;
  fade(brain.sec80.material.uniforms.op, showSec >= 1 ? 1 : 0);
  fade(brain.sec20.material.uniforms.op, showSec >= 2 ? 1 : 0);
  brain.sec80.visible = brain.sec20.visible = true;
  brain.mtg.visible = showSec >= 1; brain.showSides = showSec === 1;
  if (block.cells) {
    fade(block.cellMat.uniforms.op, st.cells ?? 1); block.cellMat.depthWrite = (st.cells ?? 1) >= 1;
    if (block.vessels) { const o = st.vessels ?? 1; block.vessels.material.opacity = o; block.vessels.material.transparent = o < 1; block.vessels.material.needsUpdate = true; block.vessels.visible = o > 0; }
    block.showLabels = !!st.labels;
  }
  if (neuron.group) {
    neuron.group.visible = !!st.neuron; neuron.syn.visible = !!st.syn;
    const o = st.meshOp ?? 1; neuron.mat.opacity = o; neuron.mat.transparent = o < 1; neuron.mat.depthWrite = o >= 1; neuron.mat.needsUpdate = true;
  }
  const sk = st.sy || 'exc'; let det = false;
  for (const [k, sy] of Object.entries(syns)) {
    if (sy.detail) { sy.detail.visible = !!st.detail && k === sk; det ||= sy.detail.visible; }
    if (sy.plane) { const on = !!st.em && k === sk; sy.plane.visible = on; sy.mat.uniforms.outl.value = on && st.em !== 3 ? 1 : 0; sy.showLabels = on && st.em === 2; } // em 3: the section without outlines
  }
  if (neuron.mesh) neuron.mesh.visible = !det;
  $('zctl').classList.toggle('hidden', !st.em); document.body.classList.toggle('em', !!st.em || st.sec >= 2); // bright images: darker backing behind the words
  if (cmp.mat) { const c = st.cmp || {}; fade(cmp.mat.uniforms.op, c.cells ?? 1); fade(cmp.mat.uniforms.tint, c.tint ?? 0); cmp.mouse.mesh.visible = cmp.human.mesh.visible = !!c.neurons; cmp.showLabels = !!st.cmp; }
  for (const [k, r] of Object.entries(recs)) if (r.group) placeReceptor((st.rc || 'nmda') === k ? st.rec || 0 : 0, k);
}
function fade(u, to) { const from = u.value, t0 = performance.now(); const f = () => { const k = Math.min(1, (performance.now() - t0) / 700); u.value = from + (to - from) * k; if (k < 1) requestAnimationFrame(f); }; f(); }

function setActive(key) {
  active = key;
  for (const k of ['brain', 'block', 'cmp']) S[k].el.classList.toggle('on', key === k);
  $('specimen').textContent = key === 'brain' ? 'BigBrain · whole human brain · light microscopy, 20 µm sections' : key === 'cmp' ? 'MICrONS mouse · H01 human · electron microscopy' : 'H01 · human temporal cortex · electron microscopy';
}

async function show(i) {
  if (i < 0 || i >= STEPS.length) return;
  if (i === step) return;
  const prev = step; step = i; const st = STEPS[i];
  if (explore.open && !st.explore) { explore.open = false; exUI.reset(); }
  if (st.explore) { ensureExplore(); openLive0().catch(() => {}); exUI.reset(); } // open the three H01 layers early
  document.querySelectorAll('.beat').forEach((b) => b.classList.toggle('on', +b.dataset.i === i));
  $('rail').querySelectorAll('button').forEach((b, k) => b.classList.toggle('on', k === i));
  document.body.classList.toggle('carding', !!st.card);
  const slot = document.querySelector(`.beat[data-i="${i}"] .slot`); if (slot && st.em) slot.appendChild($('zctl'));
  if (!$('sheet').classList.contains('hidden')) openSheet(i);
  if (st.card?.keep) { // the previous view waits behind the card
    const p = STEPS[i - 1]; await ensureSynapse(p.sy); if (step !== i) return; setActive('block'); setVis(p); goTo('block', p.view(), 0); booted(); return;
  }
  if (st.card?.to === 'cmp') { // the two columns wait behind the card, in grey
    await ensureCmp(); if (step !== i) return; const nx = STEPS[i + 1];
    goTo('cmp', nx.view(), 0); setActive('cmp'); setVis(nx); booted(); return;
  }
  if (st.card) {
    await ensureBlock(); if (step !== i) return;
    // the block, at the same field as the last section view, waits behind the card
    const last = STEPS[i - 1].view(), f = last.field * 1000;
    goTo('block', { target: new THREE.Vector3(0, 0, 0), dir: new THREE.Vector3(0, 0, 1), up: new THREE.Vector3(0, 1, 0), field: f }, 0);
    setActive('block'); setVis({ cells: 1, vessels: 1 }); booted();
    return;
  }
  if (st.scene === 'cmp') { await ensureCmp(); if (step !== i) return; }
  if (st.scene === 'block') await ensureBlock();
  if (st.neuron) {
    if (!neuron.mesh) { $('loading').textContent = 'Loading the neuron from the H01 bucket…'; $('loading').classList.remove('hidden'); }
    await ensureNeuron(); $('loading').classList.add('hidden'); if (step !== i) return;
  }
  else if (st.scene === 'block') ensureNeuron().catch(() => {}); // prefetch the next level (mesh streams from the H01 bucket)
  if (st.em) {
    if (!syns[st.sy || 'exc'].plane) { $('loading').textContent = 'Loading the electron micrographs…'; $('loading').classList.remove('hidden'); }
    await ensureSynapse(st.sy); $('loading').classList.add('hidden'); if (step !== i) return;
    const sy = syns[st.sy || 'exc']; setSlice(sy.k ?? 0, st.sy || 'exc');
  } else if (st.neuron) ensureSynapse(st.sy).catch(() => {}); // prefetch
  if (st.rec) { await ensureReceptor(st.rc); if (step !== i) return; } else if (st.em) ensureReceptor(st.sy === 'inh' ? 'gaba' : 'nmda').catch(() => {});
  if (st.scene === 'block') { await ensureBlock(); if (step !== i) return; }
  setActive(st.scene); setVis(st);
  const first = document.body.classList.contains('booting');
  goTo(st.scene, st.view(), prev === -1 || first ? 0 : (STEPS[prev]?.scene !== st.scene && !STEPS[prev]?.card ? 0 : 1800));
  booted();
}
const booted = () => document.body.classList.remove('booting'); // the stage stays hidden until the first step is in place

/* ---------- level 2-3: one neuron and its synapses ---------- */
const neuron = {};
// a point in H01 µm (dataset axes) -> the block scene (centred and rotated with the block group)
function nPos(p) { const c = block.ctr; return new THREE.Vector3(p[0] - c[0], p[1] - c[1], p[2] - c[2]).applyEuler(block.group.rotation); }
let neuronReady = null;
function ensureNeuron() {
  if (!neuronReady) neuronReady = (async () => {
    await ensureBlock();
    const g = new THREE.Group(); block.group.add(g); neuron.group = g;
    const c = block.ctr;
    // synapse markers (µm, same frame as the cells)
    const pts = [], col = [], cc = new THREE.Color();
    const add = (S, out) => { for (let i = 0; i < S.type.length; i++) {
      pts.push(S.pos[3 * i] - c[0], S.pos[3 * i + 1] - c[1], S.pos[3 * i + 2] - c[2]);
      cc.setHex(out ? 0xf4f4f6 : S.type[i] === 2 ? 0xffa01c : S.type[i] === 1 ? 0x35a7ff : 0x777a80); col.push(cc.r, cc.g, cc.b); } };
    add(N.inputs, false); add(N.outputs, true);
    // the 25 µm stretch of dendrite (away from the cell body) with the most inputs, for the close-up
    const bins = new Map(), so = N.soma.centroid_um;
    for (let i = 0; i < N.inputs.type.length; i++) { const p = N.inputs.pos.slice(3 * i, 3 * i + 3);
      if (Math.hypot(p[0] - so[0], p[1] - so[1], p[2] - so[2]) < 60) continue;
      const k = p.map((v) => Math.floor(v / 25)).join(','); const b = bins.get(k) || [0, 0, 0, 0]; b[0]++; b[1] += p[0]; b[2] += p[1]; b[3] += p[2]; bins.set(k, b); }
    const best = [...bins.values()].sort((a, b) => b[0] - a[0])[0];
    N.dense = nPos([best[1] / best[0], best[2] / best[0], best[3] / best[0]]);
    const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3)); sg.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    neuron.synMat = new THREE.ShaderMaterial({ uniforms: { k: { value: 1 } }, depthTest: true,
      vertexShader: `attribute vec3 color; uniform float k; varying vec3 vC; void main(){ vec4 mv = modelViewMatrix * vec4(position,1.); gl_Position = projectionMatrix * mv; gl_PointSize = clamp(1.0 * k / -mv.z, 3.5, 22.); vC = color; }`,
      fragmentShader: `varying vec3 vC; void main(){ vec2 d = gl_PointCoord * 2. - 1.; float r = dot(d,d); if (r > 1.) discard; gl_FragColor = vec4(vC * (.7 + .3 * sqrt(1. - r)), 1.); }` });
    neuron.syn = new THREE.Points(sg, neuron.synMat); neuron.syn.renderOrder = 3; g.add(neuron.syn);
    // the neuron's own mesh, streamed from the H01 bucket: coarse level first, then level 2
    const mat = new THREE.MeshStandardMaterial({ color: 0xf2eee6, emissive: 0x4a4640, roughness: 0.6, metalness: 0 }); neuron.mat = mat;
    const place = (cm) => { const P = new Float32Array(cm.pos.length); for (let i = 0; i < P.length; i++) P[i] = cm.pos[i] / 1000 - c[i % 3];
      const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(P, 3)); geo.setIndex(new THREE.BufferAttribute(cm.tri, 1)); geo.computeVertexNormals();
      if (neuron.mesh) { neuron.mesh.geometry.dispose(); neuron.mesh.geometry = geo; } else { neuron.mesh = new THREE.Mesh(geo, mat); g.add(neuron.mesh); } return geo; };
    const Ms = await openMeshes(N.mesh.source, N.mesh.dir), man = await Ms.manifest(N.cell); neuron.Ms = Ms; neuron.man = man; neuron.place = place;
    place(await loadCellMesh(Ms, man, 3));
    loadCellMesh(Ms, man, 2).then(place).catch((e) => console.warn('finer mesh', e));
  })();
  return neuronReady;
}

/* ---------- level 4: one synapse at 4 nm ---------- */
// The EM slices are a textured square at their measured place in the block (H01 µm): x, y from the crop's pixel grid,
// z at the middle of the section. Outlines are drawn in the shader from the 8 nm label masks (bit 1 neuron, bit 2 axon).
const syns = { exc: {}, inh: {}, live: {} }, DET = 6; // DET: µm half-width of the fine-mesh patch
const SYN_LABELS = { exc: [['This neuron', 'spine head', 1], ['Axon ending', 'full of vesicles', 2]], inh: [['This neuron', 'cell body', 1], ['Axon ending', 'full of vesicles', 2]] };
function ensureSynapse(key = 'exc') {
  key ||= 'exc'; const syn = syns[key], Y = SYD[key];
  if (!syn.ready) syn.ready = (async () => {
    await ensureBlock();
    const E = Y.em, ks = E.slices, nS = ks.length, [mw, mh] = [Y.mask.size_px[0], Y.mask.size_px[1]];
    const ld = new THREE.TextureLoader();
    const [mbuf, ...ems] = await Promise.all([bin(`${Y.dir}/mask.bin`), ...ks.map((k) => new Promise((res, rej) => ld.load(`${D}${Y.dir}/em_${k}.jpg`, res, undefined, rej)))]);
    for (const t of ems) { t.flipY = false; t.colorSpace = THREE.NoColorSpace; t.anisotropy = 8; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.needsUpdate = true; }
    const masks = ks.map((_, i) => { const t = new THREE.DataTexture(mbuf.subarray(i * mw * mh, (i + 1) * mw * mh), mw, mh, THREE.RedFormat, THREE.UnsignedByteType);
      t.magFilter = t.minFilter = THREE.NearestFilter; t.unpackAlignment = 1; t.needsUpdate = true; return t; });
    buildSynView(syn, Y, ems, masks, SYN_LABELS[key]);
    // the neuron's finest mesh level (0), only the fragments within DET µm of the synapse, for the close view
    const lo = Y.mid.map((v) => (v - DET) * 1000), hi = Y.mid.map((v) => (v + DET) * 1000);
    ensureNeuron().then(() => loadCellMesh(neuron.Ms, neuron.man, 0, () => {}, [lo, hi])).then((cm) => { // not awaited: the section shows first
      const P = new Float32Array(cm.pos.length); for (let i = 0; i < P.length; i++) P[i] = cm.pos[i] / 1000 - c[i % 3];
      const dg = new THREE.BufferGeometry(); dg.setAttribute('position', new THREE.BufferAttribute(P, 3)); dg.setIndex(new THREE.BufferAttribute(cm.tri, 1)); dg.computeVertexNormals();
      syn.detail = new THREE.Mesh(dg, neuron.mat); neuron.group.add(syn.detail); Y.detailTris = cm.triangles;
      if (STEPS[step]) setVis(STEPS[step]); if (STEPS[step]?.detail && !$('sheet').classList.contains('hidden')) openSheet(step);
    }).catch((e) => console.warn('fine mesh', e));
    setSlice(0, key);
  })();
  return syn.ready;
}
// the textured section with outlines (shader on the 8 nm label masks: bit 1 the neuron, bit 2 the partner) and its labels
function buildSynView(syn, Y, ems, masks, labelSpec) {
    const E = Y.em, nS = E.slices.length, [mw, mh] = [Y.mask.size_px[0], Y.mask.size_px[1]];
    syn.ems = ems; syn.masks = masks;
    syn.mat = new THREE.ShaderMaterial({ side: THREE.DoubleSide,
      uniforms: { em: { value: ems[nS >> 1] }, mk: { value: masks[nS >> 1] }, px: { value: new THREE.Vector2(1 / mw, 1 / mh) }, outl: { value: 0 } },
      vertexShader: 'varying vec2 vU; void main(){ vU = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
      fragmentShader: `uniform sampler2D em, mk; uniform vec2 px; uniform float outl; varying vec2 vU;
        int lab(vec2 o){ return int(texture2D(mk, vU + o * px).r * 255. + .5); }
        void main(){ float g = texture2D(em, vU).r; vec3 c = vec3(g);
          if (outl > .5) { int m = lab(vec2(0.)); int a = lab(vec2(1.,0.)), b = lab(vec2(-1.,0.)), d = lab(vec2(0.,1.)), e = lab(vec2(0.,-1.));
            bool eN = (m & 1) == 1 && ((a & 1) == 0 || (b & 1) == 0 || (d & 1) == 0 || (e & 1) == 0);
            bool eA = (m & 2) == 2 && ((a & 2) == 0 || (b & 2) == 0 || (d & 2) == 0 || (e & 2) == 0);
            if (eA) c = vec3(1., .36, .86); if (eN) c = vec3(.42, .92, .45); }
          gl_FragColor = vec4(c, 1.); }` });
    const o = E.origin_um, sz = E.size_um, c = block.ctr;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, sz[0], 0, 0, 0, sz[1], 0, sz[0], sz[1], 0], 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 1, 1], 2)); geo.setIndex([0, 1, 2, 2, 1, 3]);
    syn.plane = new THREE.Mesh(geo, syn.mat); syn.plane.renderOrder = 2; syn.plane.visible = false;
    syn.plane.position.set(o[0] - c[0], o[1] - c[1], 0); block.group.add(syn.plane);
    // label anchors: the centroid of each cell's pixels in the shown section
    syn.labels = labelSpec.map(([a, b, bit]) => {
      const el = document.createElement('div'); el.className = 'lab em'; el.style.opacity = 0; el.innerHTML = `${a}<small>${b}</small>`; $('labels').appendChild(el);
      return { el, bit, p: new THREE.Vector3() }; });
}
function setSlice(k, key = curSy()) {
  const syn = syns[key], Y = SYD[key]; if (!syn.mat) return;
  const E = Y.em, i = E.slices.indexOf(k), [mw, mh] = [Y.mask.size_px[0], Y.mask.size_px[1]], c = block.ctr;
  if (i < 0) return; syn.k = k;
  const sl = $('zSlider'); sl.min = E.slices[0]; sl.max = E.slices.at(-1);
  syn.mat.uniforms.em.value = syn.ems[i]; syn.mat.uniforms.mk.value = syn.masks[i];
  syn.plane.position.z = (E.z0 + k + 0.5) * 0.033 - c[2];
  const m = syn.masks[i].image.data;
  for (const L of syn.labels) { let n = 0, sx = 0, sy = 0;
    for (let y = 0; y < mh; y++) for (let x = 0; x < mw; x++) if (m[y * mw + x] & L.bit) { n++; sx += x; sy += y; }
    L.p.set(E.origin_um[0] + (sx / Math.max(n, 1) + 0.5) * 0.008 - c[0], E.origin_um[1] + (sy / Math.max(n, 1) + 0.5) * 0.008 - c[1], syn.plane.position.z); }
  $('zSlider').value = k; $('zVal').textContent = `${k > 0 ? '+' : ''}${k} (${k * Y_SEC > 0 ? '+' : ''}${k * Y_SEC} nm)`;
}

/* ---------- level 5: one receptor molecule (PDB) ---------- */
// The mesh is in nm with the membrane-spanning centre at the origin and +z pointing out of the cell. It lives in the
// block group (H01 µm axes) scaled by 1/1000. Poses (H01 µm): 1 beside the synapse, off the section; 2 the same, for
// the close-up; 3 the labelled Model, on the membrane at the synapse.
const recs = { nmda: {}, gaba: {} };
const blockOf = (p) => p.clone().applyEuler(block.group.rotation); // H01 µm (already centred) -> block scene
function recPose(k, key = 'nmda') {
  const Y = SYD[RD[key].sy], c = block.ctr, mp = Y.memP, n = Y.memN, t = new THREE.Vector3(-n.y, n.x, 0);
  const at = new THREE.Vector3(mp[0] - c[0], mp[1] - c[1], mp[2] - c[2]);
  if (k === 3) return { p: at, n };
  return { p: at.clone().addScaledVector(t, 0.11).addScaledVector(n, 0.05).add(new THREE.Vector3(0, 0, 0.05)), n }; // 110 nm along, 50 nm out, 50 nm above
}
function placeReceptor(k, key = 'nmda') {
  const rec = recs[key]; rec.group.visible = k > 0; rec.lig.visible = k === 2; rec.showLabels = k === 2; rec.badge = k === 3; rec.tag = k === 1;
  if (!k) return;
  const P = recPose(k, key), q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), P.n);
  rec.group.position.copy(P.p); rec.group.quaternion.copy(q);
  const side = new THREE.Vector3(0, 0, 1).cross(P.n).normalize(); // in the section plane, along the membrane
  rec.memLab.p.copy(side.applyQuaternion(q.clone().invert()).multiplyScalar(-(RD[key].size_nm.mesh[0] / 2 + 2.5))); // beside the channel
}
// colours by subunit (pairs of identical chains: the second one darker); ligand marker colours
const REC_STYLE = {
  nmda: { col: (s) => (s.includes('NMDA 1') ? 0x8fbfe8 : 0xf0c070), dark: 'CD', lig: [['glutamate', 0xff5a4f], ['glycine', 0x6cf08a]] },
  gaba: { col: (s) => (s.includes('alpha-1') ? 0x8fbfe8 : s.includes('beta-2') ? 0xf0c070 : 0xc9a0f0), dark: 'CD', lig: [['GABA', 0xff5a4f]] },
};
function ensureReceptor(key = 'nmda') {
  key ||= 'nmda'; const rec = recs[key], R = RD[key], ST = REC_STYLE[key];
  if (!rec.ready) rec.ready = (async () => {
    await ensureBlock();
    const buf = await bin(R.file), pos = arr(buf, R.arrays.pos), tri = arr(buf, R.arrays.tri), ch = arr(buf, R.arrays.chain);
    const col = new Float32Array(pos.length), cc = new THREE.Color();
    for (let i = 0; i < ch.length; i++) { const name = R.chains[ch[i]];
      cc.setHex(ST.col(R.subunits[name].name)); if (ST.dark.includes(name)) cc.multiplyScalar(0.82); col.set([cc.r, cc.g, cc.b], i * 3); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setIndex(new THREE.BufferAttribute(new Uint32Array(tri), 1)); g.computeVertexNormals();
    rec.group = new THREE.Group(); rec.group.scale.setScalar(0.001); block.group.add(rec.group);
    rec.mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0, emissive: 0x202226 })); rec.group.add(rec.mesh);
    // ligand markers, drawn through the surface (they sit inside the binding domains)
    const lp = [], lc = [], labs = [];
    for (const [name, hex] of ST.lig) for (const L of R.ligands[name]) { lp.push(...L.pos_nm); cc.setHex(hex); lc.push(cc.r, cc.g, cc.b); labs.push([name, L.pos_nm]); }
    const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.Float32BufferAttribute(lp, 3)); lg.setAttribute('color', new THREE.Float32BufferAttribute(lc, 3));
    rec.lig = new THREE.Points(lg, new THREE.PointsMaterial({ size: 11, sizeAttenuation: false, vertexColors: true, depthTest: false, transparent: true }));
    rec.lig.renderOrder = 6; rec.group.add(rec.lig);
    const mk = (html, p) => { const el = document.createElement('div'); el.className = 'lab'; el.style.opacity = 0; el.innerHTML = html; $('labels').appendChild(el); return { el, p: new THREE.Vector3(...p) }; };
    const mkE = (...a) => { const L = mk(...a); L.el.classList.add('em'); return L; };
    rec.labels = labs.map(([n, p]) => Object.assign(mk(`<span style="font-size:11px">${n}</span>`, p), { dot: true }));
    rec.labels.push(mk('Membrane part<small>channel, approximate span</small>', [0, 0, 0])); rec.memLab = rec.labels.at(-1);
    rec.tagEl = mkE(`One receptor<small>${R.size_nm.mesh[2].toFixed(0)} nm tall, true size</small>`, [0, 0, R.size_nm.mesh[2] + 9]);
    rec.badgeEl = mkE('<span style="color:var(--warn);letter-spacing:.08em">MODEL</span><small>not measured</small>', [0, 0, R.size_nm.mesh[2] + 4]);
    placeReceptor((STEPS[step]?.rc || 'nmda') === key ? STEPS[step]?.rec || 0 : 0, key);
  })();
  return rec.ready;
}

let blockReady = null;
function ensureBlock() {
  if (!blockReady) blockReady = (async () => {
    $('loading').textContent = 'Loading H01 cells and vessels…'; $('loading').classList.remove('hidden');
    const [c, v] = await Promise.all([bin(M.cells.file), M.vessels ? bin(M.vessels.file) : null]);
    buildBlock(c, v); $('loading').classList.add('hidden');
  })();
  return blockReady;
}

/* ---------- milestone 7: explore any synapse at 4 nm, read live from H01 ---------- */
const explore = { open: false, sel: -1, busy: false, down: null };
let EX = null, EXA = null; // EXA: BigUint64Array [n], each synapse's c3 annotation id. EX: Float32Array [n, 6]: this neuron's point, the partner's point (8, 8, 33 nm units); inputs, then outputs
async function ensureExplore() { if (!EX) [EX, EXA] = await Promise.all([fetch(D + 'explore.bin').then((r) => r.arrayBuffer()).then((b) => new Float32Array(b)), fetch(D + 'explore_ann.bin').then((r) => r.arrayBuffer()).then((b) => new BigUint64Array(b))]); }
function synInfo(i) {
  const nin = N.inputs.n, input = i < nin, j = input ? i : i - nin, t = (input ? N.inputs.type : N.outputs.type)[j];
  const p = (input ? N.inputs.pos : N.outputs.pos).slice(3 * j, 3 * j + 3), so = N.soma.centroid_um;
  return { input, j, n: input ? nin : N.outputs.n, type: { 0: 'not matched', 1: 'inhibitory', 2: 'excitatory' }[t], dist: Math.round(Math.hypot(p[0] - so[0], p[1] - so[1], p[2] - so[2])) };
}
const beatEx = () => document.querySelector('.beat.on .ex');
const exUI = {
  status(t) { const b = beatEx(); if (b) b.querySelector('.exStatus').textContent = t; },
  reset() { const b = document.querySelector('.ex'); if (!b) return; b.querySelector('.exInfo').innerHTML = ''; b.querySelector('.exStatus').textContent = '';
    b.querySelector('[data-a="back"]').classList.add('hidden'); b.querySelector('[data-a="rand"]').textContent = 'Open a random synapse'; },
  opened(info, L, secs) {
    const b = beatEx(); if (!b) return;
    const notes = [];
    if (L.partner_segment === String(N.cell)) notes.push('The annotation names this neuron itself as the partner: either a synapse onto itself or a segmentation error.');
    if (!L.partner_segment) notes.push('The annotation names no partner cell, so there is no magenta outline.');
    else if (!L.partner_in_crop) notes.push('The partner cell the annotation names does not appear in these sections, so there is no magenta outline.');
    if (L.self_nm === null) notes.push('This neuron does not appear in the annotation\'s section of the crop.');
    else if (L.self_nm > 48) notes.push(`This neuron's annotation point lies ${L.self_nm} nm from its green outline.`);
    if (!info.input && info.type === 'inhibitory') notes.push('The classifier calls this output inhibitory, but a pyramidal cell\'s outputs should be excitatory: likely a classifier error.');
    b.querySelector('.exInfo').innerHTML = `<b>${info.input ? 'Input' : 'Output'} ${(info.j + 1).toLocaleString()} of ${info.n.toLocaleString()}</b> · ${info.type} (machine-classified) · ${info.dist} µm from the cell body${notes.length ? '<br><span class="warn">' + notes.join(' ') + '</span>' : ''}`;
    b.querySelector('.exStatus').textContent = `Read live from H01 in ${secs.toFixed(1)} s. Green: this neuron. Magenta: the ${info.input ? 'axon that contacts it' : 'cell it contacts'}, segment ${L.partner_segment ?? '–'} of the automatic segmentation.`;
    b.querySelector('[data-a="back"]').classList.remove('hidden'); b.querySelector('[data-a="rand"]').textContent = 'Another random one';
  },
};
const exState = () => ({ scene: 'block', em: 2, sy: 'live', cells: 0, vessels: 0, neuron: 0, syn: 0 });
function pickAt(x, y) { // the synapse dot nearest the pointer, within 18 px
  const s = S.block, a = neuron.syn.geometry.attributes.position, m = neuron.syn.matrixWorld; let best = -1, bd = 18 * 18;
  for (let i = 0; i < a.count; i++) {
    tmp.fromBufferAttribute(a, i).applyMatrix4(m).project(s.camera); if (tmp.z > 1 || tmp.z < -1) continue;
    const d = ((tmp.x * 0.5 + 0.5) * s.el.clientWidth - x) ** 2 + ((-tmp.y * 0.5 + 0.5) * s.el.clientHeight - y) ** 2; if (d < bd) { bd = d; best = i; }
  }
  return best;
}
async function openLive(i) {
  if (explore.busy || !neuron.syn) return; explore.busy = true; explore.sel = i; const me = step, t0 = performance.now();
  try {
    await ensureExplore();
    const self = Array.from(EX.subarray(i * 6, i * 6 + 3)), partner = Array.from(EX.subarray(i * 6 + 3, i * 6 + 6)), info = synInfo(i);
    exUI.status(`Reading ${info.input ? 'input' : 'output'} ${info.j + 1} from the H01 bucket: 4 nm images and two segmentations…`);
    const L = await loadLive(N.cell, self, partner, EXA[i], info.input, (f) => exUI.status(`Reading from the H01 bucket… ${Math.round(f * 3)} of 3 layers`));
    if (step !== me || !STEPS[step]?.explore) return;
    const sy = syns.live;
    if (sy.plane) { block.group.remove(sy.plane); sy.plane.geometry.dispose(); sy.mat.dispose(); sy.ems.forEach((t) => t.dispose()); sy.masks.forEach((t) => t.dispose()); sy.labels.forEach((l) => l.el.remove()); }
    const S4 = L.size_px[0], HM = S4 / 2, NS = L.slices.length;
    const ems = L.ems.map((a) => { const t = new THREE.DataTexture(a, S4, S4, THREE.RedFormat, THREE.UnsignedByteType); t.unpackAlignment = 1; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true; return t; });
    const masks = L.slices.map((_, k) => { const t = new THREE.DataTexture(L.mask.subarray(k * HM * HM, (k + 1) * HM * HM), HM, HM, THREE.RedFormat, THREE.UnsignedByteType); t.magFilter = t.minFilter = THREE.NearestFilter; t.unpackAlignment = 1; t.needsUpdate = true; return t; });
    SYD.live = { em: { slices: L.slices, z0: L.z0, origin_um: L.origin_um, size_um: L.size_um, size_px: L.size_px }, mask: { size_px: [HM, HM, NS] }, mid: L.mid_um, ctr: L.ctr_um };
    buildSynView(sy, SYD.live, ems, masks, info.input ? [['This neuron', 'receives here', 1], ['Partner', 'axon, automatic segment', 2]] : [['This neuron', 'its axon', 1], ['Partner', 'receiving cell, automatic', 2]]);
    explore.open = true;
    const slot = document.querySelector('.beat.on .slot'); if (slot) slot.appendChild($('zctl'));
    setVis(exState()); setSlice(0, 'live');
    exUI.opened(info, L, (performance.now() - t0) / 1000);
    goTo('block', { target: nPos(L.ctr_um), dir: new THREE.Vector3(0, 0, 1), up: new THREE.Vector3(0, 1, 0), field: 2.4 });
  } catch (e) { exUI.status('Could not read this synapse: ' + e.message); console.error(e); }
  finally { explore.busy = false; }
}
function closeLive() { if (!explore.open) return; explore.open = false; const st = STEPS[step]; setVis(st); goTo('block', st.view()); exUI.reset(); }

/* ---------- milestone 8: mouse beside human ---------- */
// Two columns in µm, each in its own frame (m8.json): x across the layers (0 at the column's centre), y = -depth below
// the top of layer 2/3, z across the slab. Mouse on the left, human on the right, at one scale.
const cmp = {}; let cmpReady = null;
const XM = -450, XH = 450, HW = 250; // column centres and half-width, µm
// wide screens: the words sit on the left, so the pair moves right a little; tall screens: centred, both columns and labels across the width
const cmpView = (y, field) => {
  const a = S.cmp.camera.aspect, dir = new THREE.Vector3(0, 0, 1), up = new THREE.Vector3(0, 1, 0);
  if (a <= 1) return { target: new THREE.Vector3(170, -900, 0), dir, up, field: 2700 };
  // landscape: the mouse column's left edge (x -700) at 45% of the width, the human labels (to x ~870) inside it
  const off = S.cmp.el.clientWidth > 700 ? 0.16 : 0, W = Math.max(field * a, 1570 / 0.52); // scene µm across the screen
  return { target: new THREE.Vector3(-700 - (0.45 - 0.5 - off) * W, y, 0), dir, up, field: W / a };
};
const KIND_COL = { 0: 0x6c6f75, 1: 0xf0d6a0, 2: 0x4f9ae8, 3: 0xd2453b }; // unknown, neuron, glia, vessel cell
function ensureCmp() {
  if (!cmpReady) cmpReady = (async () => {
    const J = C8 = await (await fetch(D + 'm8.json')).json(), buf = await bin(J.file), sc = S.cmp.scene;
    const b = J.mouse.bounds_um, t = J.human.thickness_um;
    C8.m26 = Math.round(b.L6_WM - b.L1_L23); C8.h26 = t['L2-L6'].median;
    cmp.mat = new THREE.ShaderMaterial({
      uniforms: { k: { value: 1 }, op: { value: 1 }, tint: { value: 0 } }, transparent: true, depthWrite: false,
      vertexShader: `attribute vec3 color; uniform float k; varying vec3 vC; void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.); gl_Position = projectionMatrix * mv; gl_PointSize = max(1.8, 9. * k / -mv.z); vC = color; }`,
      fragmentShader: `varying vec3 vC; uniform float op, tint; void main(){ vec2 d = gl_PointCoord * 2. - 1.; float r = dot(d, d); if (r > 1.) discard;
        float s = .6 + .4 * sqrt(1. - r); gl_FragColor = vec4(mix(vec3(.74, .76, .8), vC, tint) * s, op); }` });
    const meshMat = new THREE.MeshStandardMaterial({ color: 0xf2eee6, emissive: 0x4a4640, roughness: 0.6, metalness: 0 });
    for (const [sp, X] of [['mouse', XM], ['human', XH]]) {
      const p = arr(buf, J.arrays[sp + '_pos']), kd = arr(buf, J.arrays[sp + '_kind']), n = kd.length, P = new Float32Array(n * 3), Cl = new Float32Array(n * 3), c = new THREE.Color();
      for (let i = 0; i < n; i++) { P[3 * i] = X + p[3 * i]; P[3 * i + 1] = -p[3 * i + 1]; P[3 * i + 2] = p[3 * i + 2]; c.setHex(KIND_COL[kd[i]]); Cl.set([c.r, c.g, c.b], 3 * i); }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('color', new THREE.BufferAttribute(Cl, 3));
      const pts = new THREE.Points(g, cmp.mat); pts.renderOrder = 2; sc.add(pts);
      const v = arr(buf, J.arrays[sp + '_v']), V = new Float32Array(v.length);
      for (let i = 0; i < v.length; i += 3) { V[i] = X + v[i]; V[i + 1] = -v[i + 1]; V[i + 2] = v[i + 2]; }
      const mg = new THREE.BufferGeometry(); mg.setAttribute('position', new THREE.BufferAttribute(V, 3)); mg.setIndex(new THREE.BufferAttribute(new Uint32Array(arr(buf, J.arrays[sp + '_f'])), 1));
      mg.computeVertexNormals(); const mesh = new THREE.Mesh(mg, meshMat); mesh.visible = false; sc.add(mesh);
      cmp[sp] = { pts, mesh };
    }
    // layer boundaries: mouse straight (depth along the normal), human as traced in its column
    const lm = new THREE.LineBasicMaterial({ color: 0x9aa0a8, transparent: true, opacity: 0.75 }), lmD = new THREE.LineDashedMaterial({ color: 0x9aa0a8, transparent: true, opacity: 0.5, dashSize: 12, gapSize: 9 });
    const line = (pts, mat) => { const g = new THREE.BufferGeometry().setFromPoints(pts.map(([x, y]) => new THREE.Vector3(x, y, 0))); const l = new THREE.Line(g, mat); if (mat === lmD) l.computeLineDistances(); sc.add(l); };
    for (const k of ['L1_L23', 'L23_L4', 'L4_L5', 'L5_L6', 'L6_WM']) { const y = -(b[k] - b.L1_L23); line([[XM - HW, y], [XM + HW, y]], lm); }
    for (const [k, pts] of Object.entries(J.human.curves)) if (k !== 'top of tissue' && pts.length) line(pts.map(([u, d]) => [XH + u, -d]), k === 'L2|L3' ? lmD : lm);
    // labels: to the right of each column (the mouse's in the gap between them); thickness as measured (human: whole-sample medians)
    cmp.labels = [];
    const lab = (html, x, y, cls = '') => { const el = document.createElement('div'); el.className = 'lab ' + cls; el.style.opacity = 0; el.innerHTML = html; $('labels').appendChild(el); cmp.labels.push({ el, p: new THREE.Vector3(x, y, 0) }); };
    const mz = (a, c) => -((a + c) / 2 - b.L1_L23);
    lab('L1<small>cropped</small>', XM + HW, -(-55), 'cr mo'); lab(`L2/3<small>${Math.round(b.L23_L4 - b.L1_L23)} µm</small>`, XM + HW, mz(b.L1_L23, b.L23_L4), 'cr mo');
    lab(`L4<small>${Math.round(b.L4_L5 - b.L23_L4)} µm</small>`, XM + HW, mz(b.L23_L4, b.L4_L5), 'cr mo'); lab(`L5<small>${Math.round(b.L5_L6 - b.L4_L5)} µm</small>`, XM + HW, mz(b.L4_L5, b.L5_L6), 'cr mo');
    lab(`L6<small>${Math.round(b.L6_WM - b.L5_L6)} µm</small>`, XM + HW, mz(b.L5_L6, b.L6_WM), 'cr mo'); lab('WM<small class="wide">white matter</small>', XM + HW, -(b.L6_WM - b.L1_L23) - 70, 'cr mo');
    const hd = J.human.column.depths_um, hz = (a, c) => -((hd[a] ?? 0) + hd[c]) / 2;
    lab('L1<small>cropped</small>', XH + HW, 55, 'cr'); lab(`L2<small>${t.L2.median} µm</small>`, XH + HW, hz('L1|L2', 'L2|L3'), 'cr'); lab(`L3<small>${t.L3.median} µm</small>`, XH + HW, hz('L2|L3', 'L3|L4'), 'cr');
    lab(`L4<small>${t.L4.median} µm</small>`, XH + HW, hz('L3|L4', 'L4|L5'), 'cr'); lab(`L5<small>${t.L5.median} µm</small>`, XH + HW, hz('L4|L5', 'L5|L6'), 'cr');
    lab(`L6<small>${t.L6.median} µm</small>`, XH + HW, hz('L5|L6', 'L6|WM'), 'cr'); lab('WM<small>white matter</small>', XH + HW, -hd['L6|WM'] - 70, 'cr');
    lab(`<span class="ttl">Mouse</span><small>visual cortex<i> · </i><span>MICrONS</span></small>`, XM, 170, 'colT'); lab(`<span class="ttl">Human</span><small>temporal cortex<i> · </i><span>H01</span></small>`, XH, 170, 'colT');
  })();
  return cmpReady;
}

/* ---------- loop ---------- */
function resize() {
  for (const s of Object.values(S)) {
    const w = s.el.clientWidth, h = s.el.clientHeight; s.r.setSize(w, h); s.camera.aspect = w / h;
    // wide screens: the words sit on the left, so the picture's centre moves right (a shifted view, not a moved camera)
    if (w > 700 && w / h > 1 && !document.body.classList.contains('noui')) s.camera.setViewOffset(w, h, -0.16 * w, 0, w, h); else s.camera.clearViewOffset();
    s.camera.updateProjectionMatrix();
  }
  if (brain.mtgMat) brain.mtgMat.resolution.set(S.brain.el.clientWidth, S.brain.el.clientHeight);
}
const tmp = new THREE.Vector3();
let boxes = [], boxT = 0;
function uiBoxes() { // what labels must not cover, measured a few times a second
  const now = performance.now(); if (now - boxT < 250) return boxes; boxT = now; const o = $('labels').getBoundingClientRect(), narrow = innerWidth <= 700;
  const copy = narrow && document.querySelector('.beat.on:not(.card) .copy'); // phone: long words (an opened synapse) push the scale bar up, so it never sits under them
  if (copy) document.documentElement.style.setProperty('--cut', `${Math.min(innerHeight * 0.6, innerHeight - 42 - copy.offsetHeight)}px`);
  boxes = [$('top'), $('scale'), $('rail'), narrow ? null : document.querySelector('.beat.on .copy')].filter(Boolean).map((e) => e.getBoundingClientRect())
    .filter((b) => b.width && b.height).map((b) => [b.left - o.left, b.top - o.top, b.width, b.height]); return boxes;
}
function labelSets() { // every label with its frame of reference, most important first
  const bg = block.group?.matrixWorld, out = [];
  if (brain.sideLabels) out.push([brain.sideLabels, null, active === 'brain' && brain.showSides]);
  for (const rec of Object.values(recs)) if (rec.labels) { const m = rec.group.matrixWorld;
    out.push([[rec.badgeEl], m, active === 'block' && rec.badge], [[rec.tagEl], m, active === 'block' && rec.tag], [rec.labels, m, active === 'block' && rec.showLabels]); }
  for (const syn of Object.values(syns)) if (syn.labels) out.push([syn.labels, bg, active === 'block' && syn.showLabels]);
  if (block.labels) out.push([block.labels, bg, active === 'block' && block.showLabels]);
  if (cmp.labels) out.push([cmp.labels, null, active === 'cmp' && cmp.showLabels]);
  return out;
}
function placeLabels() { // a label that would cover another, or a panel, tries another side of its point, and stays away if none is free
  const s = S[active], w = s.el.clientWidth, h = s.el.clientHeight, busy = !!anim || document.body.classList.contains('carding'), taken = busy ? [] : [...uiBoxes()], list = [];
  for (const [Ls, m, show] of labelSets()) for (const L of Ls) {
    let on = !busy && !!show;
    if (on) { tmp.copy(L.p); if (m) tmp.applyMatrix4(m); tmp.project(s.camera); on = tmp.z < 1 && Math.abs(tmp.x) < 1 && Math.abs(tmp.y) < 1; }
    if (!on) { L.el.style.opacity = 0; L.spot = null; continue; }
    L.sx = (tmp.x * 0.5 + 0.5) * w; L.sy = (-tmp.y * 0.5 + 0.5) * h; list.push(L);
    if (L.dot) taken.push([L.sx - 6, L.sy - 6, 12, 12]); // the markers themselves stay visible
  }
  for (const L of list) {
    if (L.bwAt !== innerWidth) { L.bw = L.el.offsetWidth; L.bh = L.el.offsetHeight; L.bwAt = innerWidth; }
    const narrow = innerWidth <= 700, side = L.el.classList.contains('mo') && narrow ? -(L.bw / 2 + 3 + (500 / (2 * s.camera.position.distanceTo(s.controls.target) * TAN)) * h) : L.el.classList.contains('cr') ? L.bw / 2 + (narrow ? 5 : 10) : 0, up = narrow && L.el.classList.contains('colT') ? -17 : 0, dy = L.bh / 2 + 8, dx = L.bw / 2 + 9; // .cr: to the right of its point; on a phone the mouse's (.mo) go left of its 500 µm column, where there is room
    const spots = L.dot ? [[0, -dy], [0, dy], [dx, 0], [-dx, 0], [dx, -dy], [-dx, -dy], [dx, dy], [-dx, dy]] : side ? [[side, 0], [side, 4], [side, -4]] : [[0, up], [0, dy], [0, -dy], [dx, 0], [-dx, 0]];
    const free = ([ax, ay]) => { const x = L.sx + ax - L.bw / 2, y = L.sy + ay - L.bh / 2;
      return x > 1 && x + L.bw < w - 1 && y > 2 && y + L.bh < h - 2 && !taken.some((t) => x < t[0] + t[2] && t[0] < x + L.bw && y < t[1] + t[3] && t[1] < y + L.bh); };
    const k = L.spot != null && free(spots[L.spot]) ? L.spot : spots.findIndex(free); // keep the side it has, so labels do not hop about
    L.spot = k < 0 ? null : k;
    if (k >= 0) { const [ax, ay] = spots[k]; taken.push([L.sx + ax - L.bw / 2, L.sy + ay - L.bh / 2, L.bw, L.bh]); L.el.style.left = `${L.sx + ax}px`; L.el.style.top = `${L.sy + ay}px`; }
    L.el.style.opacity = k < 0 ? 0 : 1;
  }
}
function frame() {
  requestAnimationFrame(frame);
  if (anim) anim(); else S[active].controls.update();
  const s = S[active];
  if (active === 'block' && block.cellMat) {
    block.cellMat.uniforms.k.value = (s.el.clientHeight * s.r.getPixelRatio()) / (2 * TAN);
    if (neuron.synMat) neuron.synMat.uniforms.k.value = block.cellMat.uniforms.k.value;
  }
  if (cmp.mat) cmp.mat.uniforms.k.value = (S.cmp.el.clientHeight * S.cmp.r.getPixelRatio()) / (2 * TAN);
  const ring = $('pick');
  if (STEPS[step]?.explore && !explore.open && explore.sel >= 0 && neuron.syn && !anim) {
    tmp.fromBufferAttribute(neuron.syn.geometry.attributes.position, explore.sel).applyMatrix4(neuron.syn.matrixWorld).project(s.camera);
    ring.style.left = `${(tmp.x * 0.5 + 0.5) * s.el.clientWidth}px`; ring.style.top = `${(-tmp.y * 0.5 + 0.5) * s.el.clientHeight}px`; ring.style.opacity = explore.busy ? 1 : 0.6;
  } else ring.style.opacity = 0;
  if (active === 'block') { // keep depth precision from the 1.5 mm slab down to a 2 µm field
    const d = s.camera.position.distanceTo(s.controls.target), n = Math.min(1, d / 100);
    if (Math.abs(s.camera.near - n) > n * 0.05) { s.camera.near = n; s.camera.far = Math.max(1e4, d * 2e3); s.camera.updateProjectionMatrix(); }
  }
  s.r.render(s.scene, s.camera);
  placeLabels(); updateScale();
}

async function main() {
  makeScene('brain', $('stageBrain'), 0.05, 5000);
  makeScene('block', $('stageBlock'), 1, 1e6);
  makeScene('cmp', $('stageCmp'), 10, 1e5);
  resize(); new ResizeObserver(resize).observe($('stageBrain')); // also fires when a scrollbar appears, which a window resize does not
  S.brain.controls.minDistance = distFor(1.5, S.brain.camera); S.brain.controls.maxDistance = 900;
  S.block.controls.minDistance = 0.005; S.block.controls.maxDistance = 40000;
  S.cmp.controls.minDistance = 50; S.cmp.controls.maxDistance = 20000;
  M = await (await fetch(D + 'm1.json')).json();
  [N, Y, R, Yi, Ri] = await Promise.all(['m2.json', 'm3.json', 'm4.json', 'm6.json', 'm6r.json'].map((f) => fetch(D + f).then((r) => r.json())));
  Object.assign(SYD, { exc: Y, inh: Yi }); Object.assign(RD, { nmda: R, gaba: Ri });
  for (const [y, r, dir] of [[Y, R, 'm3'], [Yi, Ri, 'm6']]) {
    y.dir = dir; r.sy = y === Y ? 'exc' : 'inh';
    y.memP = [...r.membrane.point_um, r.membrane.z_um]; y.memN = new THREE.Vector3(r.membrane.normal[0], r.membrane.normal[1], 0).normalize();
    y.mid = y.pre_um.map((v, k) => (v + y.post_um[k]) / 2);
    y.ctr = [y.em.origin_um[0] + y.em.size_um[0] / 2, y.em.origin_um[1] + y.em.size_um[1] / 2, (y.em.z0 + 0.5) * 0.033];
  }
  const [buf, ov, t80, t20] = await Promise.all([bin(M.brain.file), fetch(D + M.overlay.file).then((r) => r.json()), tex(D + 'section80.jpg'), tex(D + 'section20.jpg')]);
  OV = ov; buildBrain(buf, t80, t20); resize(); defineSteps();
  $('loading').classList.add('hidden');
  // scrolling drives the story, so the wheel does not zoom; on touch screens the stage does not take the finger either
  for (const s of Object.values(S)) { s.controls.enableZoom = false; if (matchMedia('(pointer: coarse)').matches) { s.controls.enabled = false; s.r.domElement.style.touchAction = 'pan-y'; } }
  $('zSlider').oninput = () => setSlice(+$('zSlider').value);
  const cv = S.block.r.domElement; // explore: a click (not a drag) on a synapse dot opens it
  cv.addEventListener('pointerdown', (e) => { explore.down = [e.clientX, e.clientY]; });
  cv.addEventListener('pointerup', (e) => {
    const d = explore.down; explore.down = null;
    if (!d || Math.hypot(e.clientX - d[0], e.clientY - d[1]) > 6 || !STEPS[step]?.explore || explore.open) return;
    const r = cv.getBoundingClientRect(), i = pickAt(e.clientX - r.left, e.clientY - r.top); if (i >= 0) openLive(i);
  });
  $('sheetClose').onclick = () => $('sheet').classList.add('hidden');
  $('srcBtn').onclick = () => { $('sheet').classList.add('hidden'); $('sources').classList.toggle('hidden'); };
  $('srcClose').onclick = () => $('sources').classList.add('hidden');
  addEventListener('keydown', (e) => { if (e.target.tagName === 'INPUT') return;
    if (e.key === 'Escape') { $('sheet').classList.add('hidden'); $('sources').classList.add('hidden'); }
    if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') { e.preventDefault(); goStep(step + 1); }
    if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); goStep(step - 1); }
    const ys = SYD[curSy()];
    if (syns[curSy()].plane && (STEPS[step]?.em || explore.open) && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { e.preventDefault(); const v = +$('zSlider').value + (e.key === 'ArrowUp' ? 1 : -1); setSlice(Math.max(ys.em.slices[0], Math.min(ys.em.slices.at(-1), v))); } });
  const q = new URLSearchParams(location.search), noui = q.has('noui');
  if (noui) { document.body.classList.add('noui'); resize(); } // for figures
  const want = Math.max(0, Math.min(STEPS.length - 1, +(q.get('step') || (location.hash.match(/step-(\d+)/) || [])[1] || 1) - 1));
  frame(); // render while the first step's data loads
  if (noui) { await show(want); return; }
  history.scrollRestoration = 'manual';
  buildBeats();
  if (want > 0) goStep(want, false); else show(0);
  if (want < 5) ensureBlock(); // prefetch the next level in the background
}
main().catch((e) => { $('loading').textContent = 'Could not load the data: ' + e.message; console.error(e); });
