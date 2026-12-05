// Molecular level (MODEL): a 240 × 240 nm patch at the centre of the synapse's cleft.
// Real: protein shapes (atomic X-ray structures from the PDB), cleft width (~20 nm), vesicle size (~40 nm).
// Illustrative: how many proteins, where they sit, and the release/diffusion timing (slowed ~1,000,000×).
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

const PATCH = 240, POST_Z = 0, PRE_Z = 24, LEAF = 2.0, VES_R = 20;
const TYPE = { lipid: 0, ampa: 1, nmda: 2, snare: 3, glu: 4, vesicle: 5 };
const PALETTE = [
  [0.46, 0.42, 0.36],  // lipid headgroups
  [0.30, 0.82, 0.78],  // AMPA receptor
  [0.62, 0.50, 0.95],  // NMDA receptor
  [1.00, 0.74, 0.30],  // SNARE
  [1.00, 0.25, 0.55],  // glutamate
  [0.62, 0.56, 0.44],  // vesicle membrane
];

const vert = `
  attribute vec3 color; attribute float rid; attribute float region; attribute float radius;
  uniform float scale; uniform float bound[24];
  varying vec3 vColor; varying float vGlow;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = max(1.5, radius * scale / -mv.z);
    float b = rid >= 0.0 ? bound[int(rid)] : 0.0;
    vGlow = region > 1.5 ? b : 0.0;           // glutamate-binding domain lights up when bound
    vColor = region > 0.5 && region < 1.5 ? color * 0.6 : color;  // transmembrane part slightly darker
  }`;
const frag = `
  varying vec3 vColor; varying float vGlow;
  void main() {
    vec2 p = gl_PointCoord * 2.0 - 1.0; float r2 = dot(p, p); if (r2 > 1.0) discard;
    vec3 n = vec3(p.x, -p.y, sqrt(1.0 - r2));
    float l = 0.35 + 0.65 * max(dot(n, normalize(vec3(0.4, 0.6, 0.7))), 0.0);
    vec3 c = vColor * l + pow(max(n.z, 0.0), 24.0) * 0.25;
    c = mix(c, vec3(1.0, 0.95, 0.45) * 1.6, vGlow * 0.85);
    gl_FragColor = vec4(c, 1.0);
  }`;

function rand(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

export function createMoleculeView(renderer) {
  const scene = new THREE.Scene(); scene.background = new THREE.Color(0x05070a);
  const camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 0.5, 3000);
  const controls = new OrbitControls(camera, renderer.domElement); controls.enableDamping = true; controls.enabled = false;
  const st = { active: false, built: false, receptors: [], glu: null, fusion: null, bound: new Float32Array(24), stats: {} };
  let atoms, mat, pts, gluPts, structures;

  async function loadStructures() {
    const idx = await (await fetch('/data/molecules/index.json')).json();
    const out = {};
    for (const id of ['3KG2', '4PE5', '1SFC']) {
      const buf = await (await fetch(`/data/molecules/${id}.bin`)).arrayBuffer();
      const n = idx[id].atoms;
      out[id] = { ...idx[id], xyz: new Float32Array(buf, 0, n * 3), meta: new Uint8Array(buf, n * 12, n * 3) };
    }
    return out;
  }

  async function build() {
    structures = await loadStructures();
    const R = rand(7);
    const P = [], C = [], RID = [], REG = [], RAD = [];
    const push = (x, y, z, col, rid = -1, reg = 0, rad = 0.17) => { P.push(x, y, z); C.push(...col); RID.push(rid); REG.push(reg); RAD.push(rad); };

    // receptors: a nanocluster at the centre of the postsynaptic membrane (layout illustrative)
    const holes = [];
    const place = (id, type, x, y, rot, rid) => {
      const s = structures[id], cs = Math.cos(rot), sn = Math.sin(rot);
      for (let a = 0; a < s.atoms; a++) {
        const ax = s.xyz[3 * a], ay = s.xyz[3 * a + 1], az = s.xyz[3 * a + 2];
        const chain = s.meta[3 * a + 1], reg = s.meta[3 * a + 2], shade = 0.85 + 0.15 * ((chain % 4) / 3);
        const base = PALETTE[type];
        push(x + ax * cs - ay * sn, y + ax * sn + ay * cs, POST_Z + az, [base[0] * shade, base[1] * shade, base[2] * shade], rid, reg, 0.17);
      }
      holes.push([x, y, 5.5]);
      const b = s.bind;
      st.receptors.push({ id, rid, site: new THREE.Vector3(x + b[0] * cs - b[1] * sn, y + b[0] * sn + b[1] * cs, POST_Z + b[2]) });
    };
    let rid = 0;
    const spots = [];
    while (spots.length < 16) {
      const r = 46 * Math.sqrt(R()), t = R() * Math.PI * 2, x = r * Math.cos(t), y = r * Math.sin(t);
      if (spots.every(([sx, sy]) => Math.hypot(sx - x, sy - y) > 15)) spots.push([x, y]);
    }
    spots.forEach(([x, y], k) => place(k < 12 ? '3KG2' : '4PE5', k < 12 ? TYPE.ampa : TYPE.nmda, x, y, R() * 6.28, rid++));
    st.stats = { ampa: 12, nmda: 4 };

    // lipid bilayers (headgroups only), with gaps where receptors cross the membrane
    const leaflet = (z0, isPost) => {
      for (let x = -PATCH / 2; x <= PATCH / 2; x += 1.05) for (let y = -PATCH / 2; y <= PATCH / 2; y += 1.05) {
        const jx = x + (R() - 0.5) * 0.5, jy = y + (R() - 0.5) * 0.5;
        if (isPost && holes.some(([hx, hy, hr]) => (jx - hx) ** 2 + (jy - hy) ** 2 < hr * hr)) continue;
        if (!isPost && Math.hypot(jx, jy) < 7) continue; // fusion site under the docked vesicle
        push(jx, jy, z0, PALETTE[TYPE.lipid], -1, 0, 0.3);
      }
    };
    leaflet(POST_Z - LEAF, true); leaflet(POST_Z + LEAF, true); leaflet(PRE_Z - LEAF, false); leaflet(PRE_Z + LEAF, false);
    const staticCount = P.length / 3;

    // docked vesicle (fuses on "Release") + a second one waiting behind it; SNARE complexes pin the docked one
    const vesStart = P.length / 3;
    const vc = new THREE.Vector3(0, 0, PRE_Z + LEAF + VES_R + 1.2);
    const sphere = (c, r, step) => { const n = Math.round((4 * Math.PI * r * r) / (step * step)); const pts = [];
      for (let i = 0; i < n; i++) { const z = 1 - (2 * (i + 0.5)) / n, rr = Math.sqrt(1 - z * z), t = i * 2.399963;
        pts.push([c.x + r * rr * Math.cos(t), c.y + r * rr * Math.sin(t), c.z + r * z]); } return pts; };
    for (const [x, y, z] of sphere(vc, VES_R, 1.1)) push(x, y, z, PALETTE[TYPE.vesicle], -1, 0, 0.3);
    for (const [x, y, z] of sphere(vc, VES_R - 2 * LEAF, 1.1)) push(x, y, z, PALETTE[TYPE.vesicle], -1, 0, 0.3);
    const vesEnd = P.length / 3;
    const v2 = new THREE.Vector3(55, -38, PRE_Z + LEAF + VES_R + 14);
    for (const [x, y, z] of sphere(v2, VES_R, 1.1)) push(x, y, z, PALETTE[TYPE.vesicle], -1, 0, 0.3);
    const snare = structures['1SFC'];
    for (let k = 0; k < 3; k++) { // rods stand between vesicle and membrane around the contact
      const ang = (k / 3) * Math.PI * 2, cx = 8.5 * Math.cos(ang), cy = 8.5 * Math.sin(ang), cz = PRE_Z + LEAF + 4.5;
      for (let a = 0; a < snare.atoms; a++) { // rod long axis (x) -> tilted toward z
        const ax = snare.xyz[3 * a], ay = snare.xyz[3 * a + 1], az = snare.xyz[3 * a + 2];
        const lz = ax * 0.55, lr = ax * 0.83 + az;
        push(cx + Math.cos(ang) * lr - Math.sin(ang) * ay, cy + Math.sin(ang) * lr + Math.cos(ang) * ay, cz + lz,
          PALETTE[TYPE.snare].map((c) => c * (0.85 + 0.15 * (snare.meta[3 * a + 1] % 4) / 3)), -1, 0, 0.17);
      }
    }

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P), 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(C), 3));
    g.setAttribute('rid', new THREE.BufferAttribute(new Float32Array(RID), 1));
    g.setAttribute('region', new THREE.BufferAttribute(new Float32Array(REG), 1));
    g.setAttribute('radius', new THREE.BufferAttribute(new Float32Array(RAD), 1));
    mat = new THREE.ShaderMaterial({ vertexShader: vert, fragmentShader: frag, uniforms: { scale: { value: 1 }, bound: { value: st.bound } } });
    pts = new THREE.Points(g, mat); pts.frustumCulled = false; scene.add(pts);
    atoms = { staticCount, vesStart, vesEnd, vc, home: g.attributes.position.array.slice(vesStart * 3, vesEnd * 3) };
    st.stats.atoms = P.length / 3;

    // glutamate pool
    const GN = 2000;
    const gg = new THREE.BufferGeometry();
    gg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(GN * 3).fill(1e5), 3));
    gg.setAttribute('color', new THREE.BufferAttribute(new Float32Array(GN * 3).map((_, i) => PALETTE[TYPE.glu][i % 3]), 3));
    gg.setAttribute('rid', new THREE.BufferAttribute(new Float32Array(GN).fill(-1), 1));
    gg.setAttribute('region', new THREE.BufferAttribute(new Float32Array(GN), 1));
    gg.setAttribute('radius', new THREE.BufferAttribute(new Float32Array(GN).fill(0.45), 1));
    gluPts = new THREE.Points(gg, mat); gluPts.frustumCulled = false; scene.add(gluPts);
    st.glu = { n: GN, live: new Uint8Array(GN) };
    st.built = true;
  }

  function release() {
    if (!st.built || st.fusion) return false;
    st.fusion = { t: 0, emitted: 0 }; st.bound.fill(0); st.glu.live.fill(0);
    const pos = gluPts.geometry.attributes.position.array; pos.fill(1e5);
    return true;
  }

  function tick(dt) {
    if (!st.active || !st.built) return;
    mat.uniforms.scale.value = renderer.domElement.height / (2 * Math.tan((camera.fov * Math.PI) / 360));
    if (!st.fusion) return;
    const F = st.fusion; F.t += dt;
    // 1) vesicle membrane flattens into the presynaptic membrane over ~1.5 s
    const pos = pts.geometry.attributes.position.array, k = Math.min(1, F.t / 1.5), e = k * k * (3 - 2 * k);
    for (let i = atoms.vesStart; i < atoms.vesEnd; i++) {
      const j = 3 * (i - atoms.vesStart), hx = atoms.home[j], hy = atoms.home[j + 1], hz = atoms.home[j + 2];
      const dx = hx - atoms.vc.x, dy = hy - atoms.vc.y, dz = hz - atoms.vc.z;
      const ang = Math.acos(Math.max(-1, Math.min(1, -dz / Math.hypot(dx, dy, dz)))), az = Math.atan2(dy, dx);
      const flatR = 7 + ang * VES_R * 1.1, flatZ = PRE_Z + (hz < atoms.vc.z ? -LEAF : LEAF) * (Math.hypot(dx, dy, dz) > VES_R - LEAF ? 1 : -1);
      pos[3 * i] = hx + (flatR * Math.cos(az) - hx) * e; pos[3 * i + 1] = hy + (flatR * Math.sin(az) - hy) * e; pos[3 * i + 2] = hz + (flatZ - hz) * e;
    }
    pts.geometry.attributes.position.needsUpdate = true;
    // 2) glutamate pours out of the fusion pore and diffuses across the cleft
    const G = st.glu, gp = gluPts.geometry.attributes.position.array;
    if (F.t > 0.35 && F.emitted < G.n) {
      const n = Math.min(G.n - F.emitted, Math.ceil(dt * 2600));
      for (let q = 0; q < n; q++) { const i = F.emitted++; G.live[i] = 1; const a = Math.random() * 6.283, r = Math.random() * 4;
        gp[3 * i] = r * Math.cos(a); gp[3 * i + 1] = r * Math.sin(a); gp[3 * i + 2] = PRE_Z - LEAF - 0.5; }
    }
    const step = 7.5 * Math.sqrt(dt); // random walk (shown ~1,000,000× slower than reality)
    for (let i = 0; i < F.emitted; i++) {
      if (G.live[i] !== 1) continue;
      let x = gp[3 * i] + step * (Math.random() * 2 - 1), y = gp[3 * i + 1] + step * (Math.random() * 2 - 1), z = gp[3 * i + 2] + step * (Math.random() * 2 - 1) - dt * 1.2;
      z = Math.min(PRE_Z - LEAF - 0.4, Math.max(POST_Z + LEAF + 0.4, z));
      if (Math.abs(x) > PATCH / 2 || Math.abs(y) > PATCH / 2) { G.live[i] = 0; x = 1e5; }
      gp[3 * i] = x; gp[3 * i + 1] = y; gp[3 * i + 2] = z;
      for (const r of st.receptors) {
        if (st.bound[r.rid] >= 1) continue;
        if ((x - r.site.x) ** 2 + (y - r.site.y) ** 2 + (z - r.site.z) ** 2 < 16) { st.bound[r.rid] = Math.min(1, st.bound[r.rid] + 0.25); G.live[i] = 2; break; }
      }
    }
    gluPts.geometry.attributes.position.needsUpdate = true;
    if (F.t > 4.5) for (let r = 0; r < 24; r++) st.bound[r] = Math.max(0, st.bound[r] - dt * 0.35); // glutamate unbinds, receptors close
    if (F.t > 9) { st.fusion = null; resetVesicle(); for (let i = 0; i < G.n; i++) gp[3 * i] = 1e5; G.live.fill(0); gluPts.geometry.attributes.position.needsUpdate = true; }
  }
  function resetVesicle() {
    const pos = pts.geometry.attributes.position.array; pos.set(atoms.home, atoms.vesStart * 3); pts.geometry.attributes.position.needsUpdate = true; st.bound.fill(0);
  }

  async function open() {
    if (!st.built) await build();
    camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
    camera.position.set(30, -185, 13); camera.up.set(0, 0, 1); controls.target.set(0, 0, 12); controls.update(); // inside the cleft, looking along it
    st.active = true; controls.enabled = true;
    return st.stats;
  }
  function close() { st.active = false; controls.enabled = false; }
  function boundCount() { let n = 0; for (const r of st.receptors) if (st.bound[r.rid] > 0.2) n++; return n; }
  return { scene, camera, controls, st, open, close, tick, release, boundCount, resize() { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); } };
}
