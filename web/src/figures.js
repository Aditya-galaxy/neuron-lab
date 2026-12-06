// Renders the homepage figures from the real MICrONS data (no painted or generated content).
// ?fig=hero   148 proofread neuron reconstructions, coloured by their cortical layer call
// ?fig=cell   one proofread layer-5 neuron (cell id from the data) with its soma marked
// ?fig=synapse one synapse: presynaptic and postsynaptic segments, the segmented cleft and one EM section
// Labels are SVG on top, anchored to 3D points projected to the screen.
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

const q = new URLSearchParams(location.search), FIG = q.get('fig') || 'hero';
const W = innerWidth, H = innerHeight;
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(devicePixelRatio); renderer.setSize(W, H);
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.0;
document.body.prepend(renderer.domElement);
const scene = new THREE.Scene(); scene.background = new THREE.Color(0x050607);
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 30000); // orthographic: scale bars hold at every depth
const key = new THREE.DirectionalLight(0xffffff, 2.2), rim = new THREE.DirectionalLight(0x9fc4ff, 1.4), fillL = new THREE.HemisphereLight(0xdde6ff, 0x101214, 0.35);
scene.add(key, rim, fillL);
const root = new THREE.Group(); scene.add(root);
const svg = document.getElementById('ov'); svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
const NS = 'http://www.w3.org/2000/svg';
const el = (t, a, txt) => { const e = document.createElementNS(NS, t); for (const k in a) e.setAttribute(k, a[k]); if (txt != null) e.textContent = txt; svg.append(e); return e; };
const toScreen = (v) => { const p = v.clone().applyMatrix4(root.matrixWorld).project(camera); return [(p.x + 1) / 2 * W, (1 - p.y) / 2 * H]; };
const mat = (hex, rough = 0.42) => new THREE.MeshPhysicalMaterial({ color: new THREE.Color(hex), roughness: rough, metalness: 0, clearcoat: 0.35, clearcoatRoughness: 0.5, sheen: 0.4, sheenColor: new THREE.Color(0xffffff), sheenRoughness: 0.6, envMapIntensity: 0.6 });

async function meshBin(i, dir = 'meshes') {
  const buf = await (await fetch(`/data/${dir}/${i}.bin`)).arrayBuffer();
  const [nv, nf] = new Uint32Array(buf, 0, 2), g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(buf, 8, nv * 3), 3));
  g.setIndex(new THREE.BufferAttribute(new Uint32Array(buf, 8 + nv * 12, nf * 3), 1));
  g.computeVertexNormals(); return g;
}
// screen-space label with a leader line from anchor (3D) to a text position offset in pixels
function label(anchor3, dx, dy, text, sub, align = dx < 0 ? 'end' : 'start') {
  const [ax, ay] = toScreen(anchor3), tx = ax + dx, ty = ay + dy;
  el('circle', { cx: ax, cy: ay, r: 2.6 });
  el('polyline', { points: `${ax},${ay} ${tx},${ty} ${tx + (align === 'end' ? -10 : 10)},${ty}` });
  const x = tx + (align === 'end' ? -16 : 16);
  el('text', { x, y: ty + 5, 'text-anchor': align }, text);
  if (sub) el('text', { x, y: ty + 23, 'text-anchor': align, class: 'sub' }, sub);
}
function scaleBar(p0, p1, text) { // p0, p1 in root coordinates
  const [x0, y0] = toScreen(p0), [x1, y1] = toScreen(p1);
  el('line', { x1: x0, y1: y0, x2: x1, y2: y1, class: 'bar' });
  el('text', { x: (x0 + x1) / 2, y: y0 + 22, 'text-anchor': 'middle', class: 'dim' }, text);
}
function frame(box, dir, fill = 0.86) { // look along dir; the box's projection fills `fill` of the frame
  const c = box.getCenter(new THREE.Vector3()), r = box.getSize(new THREE.Vector3()).length() / 2, d = r * 4;
  camera.position.copy(c).addScaledVector(dir.clone().normalize(), d); camera.lookAt(c); camera.updateMatrixWorld(true);
  const inv = camera.matrixWorldInverse, b = new THREE.Box3();
  for (let k = 0; k < 8; k++) b.expandByPoint(new THREE.Vector3(k & 1 ? box.max.x : box.min.x, k & 2 ? box.max.y : box.min.y, k & 4 ? box.max.z : box.min.z).applyMatrix4(inv));
  const cx = (b.min.x + b.max.x) / 2, cy = (b.min.y + b.max.y) / 2;
  let hw = (b.max.x - b.min.x) / 2 / fill, hh = (b.max.y - b.min.y) / 2 / fill;
  if (hw / hh > W / H) hh = hw * H / W; else hw = hh * W / H;
  Object.assign(camera, { left: cx - hw, right: cx + hw, top: cy + hh, bottom: cy - hh, near: 0.01 * d, far: d * 3 });
  camera.updateProjectionMatrix(); camera.updateMatrixWorld(true);
  key.position.copy(camera.position).add(new THREE.Vector3(d * 0.6, d * 0.9, 0)); rim.position.copy(c).add(new THREE.Vector3(-d, -d * 0.2, -d));
  return c;
}

async function hero() {
  const meta = await (await fetch('/data/neurons.json')).json(), N = meta.neurons;
  const COL = { 'L2/3': '#5b8ff9', L4: '#f2c14e', L5: '#e8607a' }, other = '#b9bec6';
  root.scale.set(1, -1, 1); // data y grows with depth: brain surface at the top
  const withMesh = N.filter((n) => n.mesh);
  const gs = await Promise.all(withMesh.map((n) => meshBin(n.i, q.get('dir') || 'meshes')));
  const mats = {}; const M = (h) => (mats[h] ||= mat(h));
  withMesh.forEach((n, k) => root.add(new THREE.Mesh(gs[k], M(COL[n.layer] || other))));
  // every recorded soma as a faint point: real positions of all 12,894 neurons
  const pts = new Float32Array(N.length * 3); N.forEach((n, k) => pts.set(n.p, k * 3));
  const pg = new THREE.BufferGeometry(); pg.setAttribute('position', new THREE.BufferAttribute(pts, 3));
  root.add(new THREE.Points(pg, new THREE.PointsMaterial({ color: 0x8c96a3, size: 2.0, sizeAttenuation: false, transparent: true, opacity: 0.22, depthWrite: false })));
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  frame(box, new THREE.Vector3(0, 0, 1), 0.92); // straight down z: horizontal scale bars are exact
  root.updateMatrixWorld(true);
  // layer labels at each layer's mean soma depth, right edge
  const ys = {}, cnt = {}; let maxX = -Infinity, minY = Infinity, maxY = -Infinity, minX = Infinity, maxZ = -Infinity;
  for (const n of N) { ys[n.layer] = (ys[n.layer] || 0) + n.p[1]; cnt[n.layer] = (cnt[n.layer] || 0) + 1; maxX = Math.max(maxX, n.p[0]); minX = Math.min(minX, n.p[0]); minY = Math.min(minY, n.p[1]); maxY = Math.max(maxY, n.p[1]); maxZ = Math.max(maxZ, n.p[2]); }
  for (const L of ['L2/3', 'L4', 'L5']) {
    const [x, y] = toScreen(new THREE.Vector3(maxX + 40, ys[L] / cnt[L], maxZ));
    el('rect', { x: x, y: y - 6, width: 12, height: 12, rx: 2, fill: COL[L] });
    el('text', { x: x + 20, y: y + 5 }, `Layer ${L.slice(1)}`);
  }
  const [px, py] = toScreen(new THREE.Vector3(maxX + 40, minY - 40, maxZ)); el('text', { x: px, y: py, class: 'dim' }, '↑ pia (brain surface)');
  scaleBar(new THREE.Vector3(minX, maxY + 60, maxZ), new THREE.Vector3(minX + 100, maxY + 60, maxZ), '100 µm');
}

async function cell() {
  const meta = await (await fetch('/data/neurons.json')).json(), n = meta.neurons[+(q.get('i') || 13)];
  root.scale.set(1, -1, 1);
  const g = await meshBin(n.i, q.get('cdir') || 'hires'), m = new THREE.Mesh(g, mat('#e8607a', 0.4)); root.add(m);
  root.updateMatrixWorld(true);
  const s = new THREE.Vector3(...n.p), R = +(q.get('r') || 135); // frame the soma and the dendrites around it
  const sw = s.clone().applyMatrix4(root.matrixWorld), box = new THREE.Box3(sw.clone().add(new THREE.Vector3(-R, -R * 1.2, -R)), sw.clone().add(new THREE.Vector3(R, R * 0.8, R)));
  frame(box, new THREE.Vector3(0, 0, 1), 0.95); root.updateMatrixWorld(true);
  label(s, 150, 40, 'Soma', `MICrONS cell ${n.id} · layer ${n.layer.slice(1)} · area ${n.area}`);
  const bb = new THREE.Box3().setFromBufferAttribute(g.attributes.position);
  scaleBar(new THREE.Vector3(s.x - R * 0.9, s.y + R * 1.05, s.z), new THREE.Vector3(s.x - R * 0.9 + 50, s.y + R * 1.05, s.z), '50 µm');
}

async function synapse() {
  const keyName = q.get('k') || 'p104_92';
  const info = await (await fetch(`/data/synapses/${keyName}.json`)).json();
  const NN = (await (await fetch('/data/neurons.json')).json()).neurons;
  const buf = await (await fetch(`/data/synapses/${keyName}.bin`)).arrayBuffer();
  root.scale.set(1, -1, 1);
  const dv = new DataView(buf); let off = 0; const count = dv.getUint32(off, true); off += 4;
  const groups = { 0: [], 1: [], 3: [] }; let cleft = null;
  const clip = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
  for (let k = 0; k < count; k++) {
    const role = dv.getUint32(off, true), hi = dv.getUint32(off + 8, true), nv = dv.getUint32(off + 12, true), nf = dv.getUint32(off + 16, true); off += 20;
    const pos = new Float32Array(buf.slice(off, off + nv * 12)); off += nv * 12;
    const idx = new Uint32Array(buf.slice(off, off + nf * 12)); off += nf * 12;
    if (role === 2) continue; // neighbouring cells left out for clarity
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setIndex(new THREE.BufferAttribute(idx, 1)); g.computeVertexNormals();
    const isThis = role === 3 && (hi & (1 << 8)) !== 0; if (role === 3 && !isThis) continue;
    const m = new THREE.Mesh(g, role === 0 ? mat('#f2a541') : role === 1 ? mat('#4fb3e8') : new THREE.MeshPhysicalMaterial({ color: 0xff3b7a, emissive: 0xff3b7a, emissiveIntensity: 0.6, roughness: 0.3 }));
    m.material.side = THREE.DoubleSide; if (!isThis) m.material.clippingPlanes = [clip];
    root.add(m); groups[role].push(m); if (isThis) cleft = m;
  }
  renderer.localClippingEnabled = true;
  const tex = await new THREE.TextureLoader().loadAsync(`/data/synapses/${keyName}_em.jpg`);
  tex.flipY = false; tex.colorSpace = THREE.NoColorSpace; tex.minFilter = THREE.LinearFilter; tex.generateMipmaps = false;
  const E = info.em, w = (E.w * E.nm_per_px) / 1000, h = (E.h * E.nm_per_px) / 1000, sec = Math.floor(E.n / 2);
  const em = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.ShaderMaterial({
    uniforms: { map: { value: tex }, idx: { value: sec }, n: { value: E.n } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: 'uniform sampler2D map; uniform float idx, n; varying vec2 vUv; void main(){ float v = texture2D(map, vec2(vUv.x, (idx + clamp(vUv.y, 0.002, 0.998)) / n)).r; gl_FragColor = vec4(vec3(v*0.95), 1.0); }',
    side: THREE.DoubleSide }));
  const z = E.origin_um[2] + (sec + 0.5) * (E.dz_nm / 1000);
  em.position.set(E.origin_um[0] + w / 2, E.origin_um[1] + h / 2, z); root.add(em);
  clip.constant = -z + 0.001;
  root.updateMatrixWorld(true);
  const ctr = (arr) => { const b = new THREE.Box3(); arr.forEach((m) => b.expandByObject(m)); return b; };
  const cw = cleft ? ctr([cleft]).getCenter(new THREE.Vector3()) : em.getWorldPosition(new THREE.Vector3());
  const box = new THREE.Box3().setFromObject(root);
  frame(box, new THREE.Vector3(0, +(q.get('ty') ?? -0.7), 1), +(q.get('fill') ?? 1.55)); root.updateMatrixWorld(true); // tilt about x only: bars along x stay exact
  // anchor each label on a vertex near the visible part (above the section)
  const near = (arr, target) => { let best = null, bd = Infinity; const v = new THREE.Vector3();
    for (const m of arr) { const p = m.geometry.attributes.position; for (let k = 0; k < p.count; k += 7) { v.fromBufferAttribute(p, k); if (v.z < z + 0.05) continue; const d = v.distanceToSquared(target); if (d < bd) { bd = d; best = v.clone(); } } } return best; };
  const cb = cleft ? cleft.geometry.boundingBox ?? (cleft.geometry.computeBoundingBox(), cleft.geometry.boundingBox) : null; const cbc = cb ? cb.getCenter(new THREE.Vector3()) : new THREE.Vector3();
  const pre = near(groups[0], cbc.clone().add(new THREE.Vector3(-0.6, -0.6, 0.6))), post = near(groups[1], cbc.clone().add(new THREE.Vector3(0.6, 0.6, 0.6)));
  if (pre) label(pre, -120, -70, 'Presynaptic terminal', `axon of MICrONS cell ${NN[info.pre].id}`);
  if (post) label(post, 120, -60, 'Postsynaptic cell', `MICrONS cell ${NN[info.post].id}`);
  if (cleft) label(cbc, 140, 90, 'Synaptic cleft', 'segmented in the EM volume');
  label(new THREE.Vector3(E.origin_um[0] + w * 0.3, E.origin_um[1] + h * 0.88, z), -30, 38, 'Electron-microscope section', `${E.nm_per_px} nm per pixel, ${E.dz_nm} nm thick`);
  scaleBar(new THREE.Vector3(E.origin_um[0] + w - 0.8, E.origin_um[1] + h - 0.35, z), new THREE.Vector3(E.origin_um[0] + w - 0.3, E.origin_um[1] + h - 0.35, z), '500 nm');
}

await { hero, cell, synapse }[FIG]();
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const ao = new GTAOPass(scene, camera, W, H); ao.updateGtaoMaterial({ radius: FIG === 'synapse' ? 0.25 : 12, distanceExponent: 1, thickness: 1, scale: 1.2, samples: 16 }); ao.blendIntensity = 0.9;
composer.addPass(ao); composer.addPass(new OutputPass());
for (let k = 0; k < 3; k++) { composer.render(); await new Promise((r) => requestAnimationFrame(r)); }
window.__done = true;
