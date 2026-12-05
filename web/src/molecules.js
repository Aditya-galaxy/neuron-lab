// Molecular level (MODEL): a 240 × 240 nm patch at the centre of the synapse's cleft.
// Real: protein shapes (atomic X-ray structures from the PDB), cleft width (~20 nm), vesicle size (~40 nm).
// Illustrative: how many proteins, where they sit, the ions, and the timing (slowed ~5,000× overall, diffusion far more).
//
// One release, in order (see PHASES): Ca²⁺ enters -> SNAREs zip -> fusion pore -> full collapse (area-conserving:
// the vesicle membrane becomes part of the presynaptic membrane) -> glutamate crosses -> AMPA receptors bind and
// let Na⁺ in -> unbinding -> a fresh vesicle docks.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

const PATCH = 240, POST_Z = 0, PRE_Z = 24, LEAF = 2.0, VES_R = 20, GAP0 = 1.2;
const TYPE = { lipid: 0, ampa: 1, nmda: 2, snare: 3, glu: 4, vesicle: 5 };
const PALETTE = [
  [0.46, 0.42, 0.36],  // lipid headgroups
  [0.30, 0.82, 0.78],  // AMPA receptor
  [0.62, 0.50, 0.95],  // NMDA receptor
  [1.00, 0.74, 0.30],  // SNARE
  [1.00, 0.25, 0.55],  // glutamate
  [0.62, 0.56, 0.44],  // vesicle membrane
];
const CA_COL = [0.45, 1.0, 0.55], NA_COL = [0.55, 0.78, 1.0];

// show time (s) -> caption, and roughly how long after the spike that is in reality (ms)
export const PHASES = [
  { t: 0.0, ms: 0.0, text: 'A spike arrives. Calcium channels open and Ca²⁺ rushes in' },
  { t: 1.6, ms: 0.15, text: 'Calcium makes the SNARE proteins zip tight, pulling the vesicle onto the membrane' },
  { t: 2.6, ms: 0.2, text: 'A fusion pore opens' },
  { t: 3.4, ms: 0.25, text: 'The vesicle collapses into the membrane. Glutamate floods the 20 nm cleft' },
  { t: 4.8, ms: 0.45, text: 'Glutamate binds AMPA receptors, their channels open and Na⁺ flows in. The signal has crossed' },
  { t: 8.2, ms: 2.0, text: 'Glutamate unbinds and is cleared; the receptors close' },
  { t: 10.6, ms: 5.0, text: 'A fresh vesicle docks, ready for the next spike' },
  { t: 12.0, ms: 5.5, text: '' },
];
const END = 12.0;

const vert = `
  attribute vec3 color; attribute float rid; attribute float region; attribute float radius;
  uniform float scale; uniform float bound[24]; uniform float cut;
  varying vec3 vColor; varying float vGlow;
  void main() {
    // cutaway: membranes (lipids + vesicles, radius 0.3) on the near side of y = 0 are hidden; proteins stay whole
    if (cut > 0.5 && abs(radius - 0.3) < 0.01 && position.y < 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; return; }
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
const smooth = (a, b, t) => { const k = Math.min(1, Math.max(0, (t - a) / (b - a))); return k * k * (3 - 2 * k); };
const FAR = 1e5;

export function createMoleculeView(renderer) {
  const scene = new THREE.Scene(); scene.background = new THREE.Color(0x05070a);
  const camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 0.5, 3000);
  const controls = new OrbitControls(camera, renderer.domElement); controls.enableDamping = true; controls.enabled = false;
  const st = { active: false, built: false, receptors: [], glu: null, fusion: null, dock: null, auto: false, xrScale: 0,
    bound: new Float32Array(24), stats: {}, phase: -1 };
  let A, mat, pts, glu, ca, na, structures;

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

  function pool(n, col, radius) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3).fill(FAR), 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).map((_, i) => col[i % 3]), 3));
    g.setAttribute('rid', new THREE.BufferAttribute(new Float32Array(n).fill(-1), 1));
    g.setAttribute('region', new THREE.BufferAttribute(new Float32Array(n), 1));
    g.setAttribute('radius', new THREE.BufferAttribute(new Float32Array(n).fill(radius), 1));
    const p = new THREE.Points(g, mat); p.frustumCulled = false; scene.add(p);
    return { n, p, pos: g.attributes.position.array, live: new Uint8Array(n), aux: new Float32Array(n * 3), next: 0 };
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
      st.receptors.push({ id, rid, x, y, ampa: type === TYPE.ampa, site: new THREE.Vector3(x + b[0] * cs - b[1] * sn, y + b[0] * sn + b[1] * cs, POST_Z + b[2]) });
    };
    let rid = 0;
    const spots = [];
    while (spots.length < 16) {
      const r = 46 * Math.sqrt(R()), t = R() * Math.PI * 2, x = r * Math.cos(t), y = r * Math.sin(t);
      if (spots.every(([sx, sy]) => Math.hypot(sx - x, sy - y) > 15)) spots.push([x, y]);
    }
    spots.forEach(([x, y], k) => place(k < 12 ? '3KG2' : '4PE5', k < 12 ? TYPE.ampa : TYPE.nmda, x, y, R() * 6.28, rid++));
    st.stats = { ampa: 12, nmda: 4 };

    // lipid bilayers (headgroups only). Postsynaptic: gaps where receptors cross. Presynaptic: intact, and it moves
    // outward as the vesicle membrane merges into it (area is conserved).
    const leaflet = (z0, isPost) => {
      for (let x = -PATCH / 2; x <= PATCH / 2; x += 1.05) for (let y = -PATCH / 2; y <= PATCH / 2; y += 1.05) {
        const jx = x + (R() - 0.5) * 0.5, jy = y + (R() - 0.5) * 0.5;
        if (isPost && holes.some(([hx, hy, hr]) => (jx - hx) ** 2 + (jy - hy) ** 2 < hr * hr)) continue;
        push(jx, jy, z0, PALETTE[TYPE.lipid], -1, 0, 0.3);
      }
    };
    leaflet(POST_Z - LEAF, true); leaflet(POST_Z + LEAF, true);
    const preStart = P.length / 3;
    leaflet(PRE_Z - LEAF, false); leaflet(PRE_Z + LEAF, false);
    const preEnd = P.length / 3;

    // docked vesicle: two leaflets; per point keep its angle from the contact point (θ), azimuth (φ) and leaflet radius
    const vesStart = P.length / 3;
    const vc = new THREE.Vector3(0, 0, PRE_Z + LEAF + VES_R + GAP0);
    const sphere = (r, step) => { const n = Math.round((4 * Math.PI * r * r) / (step * step)); const out = [];
      for (let i = 0; i < n; i++) { const z = 1 - (2 * (i + 0.5)) / n, rr = Math.sqrt(1 - z * z), t = i * 2.399963; out.push([rr * Math.cos(t), rr * Math.sin(t), z]); } return out; };
    const vTh = [], vPh = [], vR = [];
    for (const [rv, plane] of [[VES_R, PRE_Z + LEAF], [VES_R - 2 * LEAF, PRE_Z - LEAF]]) {
      for (const [x, y, z] of sphere(rv, 1.1)) {
        push(vc.x + rv * x, vc.y + rv * y, vc.z + rv * z, PALETTE[TYPE.vesicle], -1, 0, 0.3);
        vTh.push(Math.acos(-z)); vPh.push(Math.atan2(y, x)); vR.push(rv, plane);
      }
    }
    const vesEnd = P.length / 3;
    const v2 = new THREE.Vector3(55, -38, PRE_Z + LEAF + VES_R + 14);
    for (const [x, y, z] of sphere(VES_R, 1.1)) push(v2.x + VES_R * x, v2.y + VES_R * y, v2.z + VES_R * z, PALETTE[TYPE.vesicle], -1, 0, 0.3);

    // SNARE complexes around the contact; they zip as the gap closes, then end up in the flattened membrane
    const snare = structures['1SFC'];
    const snStart = P.length / 3;
    for (let k = 0; k < 3; k++) {
      const ang = (k / 3) * Math.PI * 2 + 0.4, cx = 8.5 * Math.cos(ang), cy = 8.5 * Math.sin(ang), cz = PRE_Z + LEAF + 4.5;
      for (let a = 0; a < snare.atoms; a++) { // rod long axis (x) -> tilted toward z
        const ax = snare.xyz[3 * a], ay = snare.xyz[3 * a + 1], az = snare.xyz[3 * a + 2];
        const lz = ax * 0.55, lr = ax * 0.83 + az;
        push(cx + Math.cos(ang) * lr - Math.sin(ang) * ay, cy + Math.sin(ang) * lr + Math.cos(ang) * ay, cz + lz,
          PALETTE[TYPE.snare].map((c) => c * (0.85 + 0.15 * (snare.meta[3 * a + 1] % 4) / 3)), -1, 0, 0.17);
      }
    }
    const snEnd = P.length / 3;

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P), 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(C), 3));
    g.setAttribute('rid', new THREE.BufferAttribute(new Float32Array(RID), 1));
    g.setAttribute('region', new THREE.BufferAttribute(new Float32Array(REG), 1));
    g.setAttribute('radius', new THREE.BufferAttribute(new Float32Array(RAD), 1));
    mat = new THREE.ShaderMaterial({ vertexShader: vert, fragmentShader: frag, uniforms: { scale: { value: 1 }, bound: { value: st.bound }, cut: { value: 1 } } });
    pts = new THREE.Points(g, mat); pts.frustumCulled = false; scene.add(pts);
    const all = g.attributes.position.array;
    A = { vc, preStart, preEnd, vesStart, vesEnd, snStart, snEnd, snPer: snare.atoms, vTh: new Float32Array(vTh), vPh: new Float32Array(vPh), vR: new Float32Array(vR),
      home: all.slice(), dynLo: preStart * 3, dynHi: snEnd * 3 };
    st.stats.atoms = P.length / 3;

    // glutamate starts packed inside the vesicle (stored as offsets in the unit ball)
    glu = pool(2000, PALETTE[TYPE.glu], 0.45);
    for (let i = 0; i < glu.n; i++) { let x, y, z; do { x = R() * 2 - 1; y = R() * 2 - 1; z = R() * 2 - 1; } while (x * x + y * y + z * z > 1); glu.aux.set([x, y, z], 3 * i); }
    ca = pool(260, CA_COL, 0.55);  // drawn far larger than a real ion so they can be seen
    na = pool(1500, NA_COL, 0.4);
    st.glu = glu;
    resetAll(0);
    st.built = true;
  }

  // ---- membrane geometry for pore angle θp (0 = docked sphere, π = fully flat) and docking gap g ----
  function shapeMembrane(thp, gap, lift) {
    const pos = pts.geometry.attributes.position.array, H = A.home, cp = Math.cos(thp), sp = Math.sin(thp);
    // vesicle points: merged (θ < θp) lie flat in their target leaflet; the rest stay on the shrinking cap
    const zc = PRE_Z + LEAF + VES_R * cp + gap + lift;
    for (let i = A.vesStart, k = 0; i < A.vesEnd; i++, k++) {
      const th = A.vTh[k], ph = A.vPh[k], rv = A.vR[2 * k], plane = A.vR[2 * k + 1];
      if (th < thp) {
        const rho = rv * Math.sqrt(sp * sp + 2 * (Math.cos(th) - cp));
        pos[3 * i] = rho * Math.cos(ph); pos[3 * i + 1] = rho * Math.sin(ph); pos[3 * i + 2] = plane;
      } else {
        const s = Math.sin(th);
        pos[3 * i] = rv * s * Math.cos(ph); pos[3 * i + 1] = rv * s * Math.sin(ph); pos[3 * i + 2] = zc - rv * Math.cos(th);
      }
    }
    // presynaptic membrane makes room: rho'^2 = rho^2 + (merged area + neck area)/π
    const extraO = VES_R ** 2 * (sp * sp + 2 * (1 - cp)), rin = VES_R - 2 * LEAF, extraI = rin ** 2 * (sp * sp + 2 * (1 - cp));
    const half = (A.preStart + A.preEnd) / 2;
    for (let i = A.preStart; i < A.preEnd; i++) {
      const hx = H[3 * i], hy = H[3 * i + 1], r2 = hx * hx + hy * hy, extra = i < half ? extraI : extraO;
      const f = extra > 0 ? Math.sqrt(1 + extra / Math.max(r2, 1e-3)) : 1;
      pos[3 * i] = hx * f; pos[3 * i + 1] = hy * f;
    }
    // SNAREs: pulled down as they zip, then carried outward with the membrane
    const zip = (GAP0 - gap) * 1.6, push = Math.sqrt(8.5 * 8.5 + extraO) - 8.5; // each rod slides outward as a whole
    for (let i = A.snStart; i < A.snEnd; i++) {
      const k = Math.floor((i - A.snStart) / A.snPer), ang = (k / 3) * Math.PI * 2 + 0.4;
      pos[3 * i] = H[3 * i] + push * Math.cos(ang); pos[3 * i + 1] = H[3 * i + 1] + push * Math.sin(ang); pos[3 * i + 2] = H[3 * i + 2] - zip + lift;
    }
    pts.geometry.attributes.position.needsUpdate = true;
    return { zc, rim: (VES_R - 2 * LEAF) * sp, cp };
  }

  function resetAll(lift) {
    shapeMembrane(0, GAP0, lift); st.bound.fill(0);
    for (const P of [ca, na]) { P.pos.fill(FAR); P.live.fill(0); P.next = 0; P.p.geometry.attributes.position.needsUpdate = true; }
    glu.live.fill(0); placeLumen(A.vc.z + lift, 1);
  }
  // glutamate still inside the vesicle: jiggle inside the (shrinking) lumen
  function placeLumen(zc, shrink) {
    const rin = (VES_R - 2 * LEAF - 1.2) * shrink, p = glu.pos, a = glu.aux;
    for (let i = 0; i < glu.n; i++) {
      if (glu.live[i] !== 0) continue;
      p[3 * i] = a[3 * i] * rin; p[3 * i + 1] = a[3 * i + 1] * rin; p[3 * i + 2] = Math.max(PRE_Z + LEAF + 0.5, zc + a[3 * i + 2] * rin);
    }
    glu.p.geometry.attributes.position.needsUpdate = true;
  }

  function release() {
    if (!st.built || st.fusion || st.dock) return false;
    st.fusion = { t: 0 }; st.bound.fill(0);
    return true;
  }

  function tick(dt) {
    if (!st.active || !st.built) return;
    const fovScale = (renderer.xr.isPresenting ? 1 : renderer.domElement.height) / (2 * Math.tan((camera.fov * Math.PI) / 360));
    mat.uniforms.scale.value = st.xrScale ? 900 / st.xrScale : fovScale;
    if (st.dock) { // a fresh vesicle moves down onto the release site
      st.dock.t += dt; const k = smooth(0, 1.4, st.dock.t), lift = 34 * (1 - k);
      shapeMembrane(0, GAP0, lift); placeLumen(A.vc.z + lift, 1);
      if (st.dock.t > 1.4) { st.dock = null; if (st.auto) setTimeout(() => st.active && release(), 1500); }
      st.phase = -1; return;
    }
    if (!st.fusion) { st.phase = -1; return; }
    const F = st.fusion; F.t += dt; const t = F.t;
    st.phase = PHASES.findLastIndex((p) => t >= p.t);

    // membrane: zipping closes the gap, then the pore opens and the vesicle collapses flat
    const gap = GAP0 * (1 - smooth(1.6, 2.6, t));
    const thp = 0.55 * smooth(2.6, 3.4, t) + (Math.PI - 0.55) * smooth(3.4, 5.0, t);
    const M = shapeMembrane(thp, gap, 0);

    // Ca²⁺: through four channels ~25 nm from the release site, into the terminal, toward the vesicle
    if (t < 1.8) for (let q = 0, n = Math.ceil(dt * 170); q < n; q++) {
      const i = ca.next++ % ca.n, k = i % 4, ang = k * Math.PI / 2 + 0.8;
      ca.pos.set([25 * Math.cos(ang) + (Math.random() - 0.5) * 2, 25 * Math.sin(ang) + (Math.random() - 0.5) * 2, PRE_Z - LEAF - 4], 3 * i); ca.live[i] = 1;
    }
    for (let i = 0; i < ca.n; i++) {
      if (!ca.live[i]) continue;
      let x = ca.pos[3 * i], y = ca.pos[3 * i + 1], z = ca.pos[3 * i + 2];
      if (z < PRE_Z + LEAF + 1) z += dt * 14; // crossing the membrane through the channel
      else { const s = 5 * Math.sqrt(dt); x += s * (Math.random() * 2 - 1) - x * dt * 0.35; y += s * (Math.random() * 2 - 1) - y * dt * 0.35; z += s * (Math.random() * 2 - 1); z = Math.max(PRE_Z + LEAF + 1, z); }
      if (t > 5.5) { ca.live[i] = 0; x = FAR; }
      ca.pos[3 * i] = x; ca.pos[3 * i + 1] = y; ca.pos[3 * i + 2] = z;
    }
    ca.p.geometry.attributes.position.needsUpdate = true;

    // glutamate: leaves through the pore in proportion to how far the vesicle has opened
    const want = Math.floor(glu.n * Math.min(1, (1 - M.cp) / 2 * 1.15));
    const gp = glu.pos;
    for (let i = 0; i < glu.n && i < want; i++) if (glu.live[i] === 0) {
      glu.live[i] = 1; const a = Math.random() * 6.283, r = Math.random() * Math.max(1, M.rim);
      gp[3 * i] = r * Math.cos(a); gp[3 * i + 1] = r * Math.sin(a); gp[3 * i + 2] = PRE_Z - LEAF - 0.5;
    }
    placeLumen(M.zc, Math.max(0.15, Math.sqrt((1 + M.cp) / 2)));
    const step = 10 * Math.sqrt(dt); // random walk (diffusion shown vastly slower than reality)
    for (let i = 0; i < glu.n; i++) {
      if (glu.live[i] !== 1) continue;
      let x = gp[3 * i] + step * (Math.random() * 2 - 1), y = gp[3 * i + 1] + step * (Math.random() * 2 - 1), z = gp[3 * i + 2] + step * (Math.random() * 2 - 1) - dt * 3;
      z = Math.min(PRE_Z - LEAF - 0.4, Math.max(POST_Z + LEAF + 0.4, z));
      if (Math.abs(x) > PATCH / 2 || Math.abs(y) > PATCH / 2 || t > 9.5) { glu.live[i] = 3; x = FAR; } // cleared (transporters, escape)
      gp[3 * i] = x; gp[3 * i + 1] = y; gp[3 * i + 2] = z;
      if (t < 8.2) for (const r of st.receptors) {
        if (st.bound[r.rid] >= 1) continue;
        if ((x - r.site.x) ** 2 + (y - r.site.y) ** 2 + (z - r.site.z) ** 2 < 20) { st.bound[r.rid] = Math.min(1, st.bound[r.rid] + 0.25); glu.live[i] = 2; break; }
      }
    }
    glu.p.geometry.attributes.position.needsUpdate = true;
    if (t > 8.2) for (let r = 0; r < 24; r++) st.bound[r] = Math.max(0, st.bound[r] - dt * 0.5);

    // Na⁺: down the open channel of each bound AMPA receptor, into the receiving cell
    for (const r of st.receptors) {
      const b = st.bound[r.rid]; if (!r.ampa || b < 0.5) continue;
      for (let q = 0, n = Math.random() < dt * 70 * b ? 1 : 0; q < n; q++) {
        const i = na.next++ % na.n; na.live[i] = 1;
        na.pos.set([r.x + (Math.random() - 0.5) * 1.2, r.y + (Math.random() - 0.5) * 1.2, POST_Z + 9], 3 * i);
        na.aux[3 * i] = r.x; na.aux[3 * i + 1] = r.y;
      }
    }
    for (let i = 0; i < na.n; i++) {
      if (!na.live[i]) continue;
      let x = na.pos[3 * i], y = na.pos[3 * i + 1], z = na.pos[3 * i + 2];
      if (z > POST_Z - LEAF - 2) { z -= dt * 6; x += (na.aux[3 * i] - x) * dt * 3; y += (na.aux[3 * i + 1] - y) * dt * 3; }
      else { const s = 4 * Math.sqrt(dt); x += s * (Math.random() * 2 - 1); y += s * (Math.random() * 2 - 1); z += s * (Math.random() * 2 - 1) - dt * 1.5; }
      if (z < POST_Z - 30 || t > 10.4) { na.live[i] = 0; x = FAR; }
      na.pos[3 * i] = x; na.pos[3 * i + 1] = y; na.pos[3 * i + 2] = z;
    }
    na.p.geometry.attributes.position.needsUpdate = true;

    if (t > 10.6) { st.fusion = null; st.dock = { t: 0 }; resetAll(34); }
  }

  // how long after the spike this moment is in reality (ms), by linear interpolation of PHASES
  function realMs() {
    if (!st.fusion) return null;
    const t = st.fusion.t, i = Math.max(0, PHASES.findLastIndex((p) => t >= p.t)), a = PHASES[i], b = PHASES[Math.min(i + 1, PHASES.length - 1)];
    return b.t > a.t ? a.ms + (b.ms - a.ms) * Math.min(1, (t - a.t) / (b.t - a.t)) : a.ms;
  }

  async function open() {
    if (!st.built) await build();
    camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
    camera.position.set(-48, -158, 22); camera.up.set(0, 0, 1); controls.target.set(0, 0, 16); controls.update(); // facing the cutaway through the release site
    st.active = true; controls.enabled = true;
    return st.stats;
  }
  function setCut(on) { if (mat) mat.uniforms.cut.value = on ? 1 : 0; }
  function close() { st.active = false; controls.enabled = false; }
  function boundCount() { let n = 0; for (const r of st.receptors) if (st.bound[r.rid] > 0.2) n++; return n; }
  function ions() { let c = 0, n = 0; for (let i = 0; i < ca.n; i++) c += ca.live[i]; for (let i = 0; i < na.n; i++) n += na.live[i]; return { ca: c, na: n }; }
  return { scene, camera, controls, st, open, close, tick, release, boundCount, realMs, setCut, ions, PHASES, END,
    resize() { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); } };
}
