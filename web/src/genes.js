// DNA -> RNA -> protein (a MODEL) for one real gene: mouse Gria2, which encodes GluA2, a subunit of the AMPA receptor
// shown at the synapse. Real: every letter (NCBI RefSeq NM_013540.4 and chromosome 3), the exon layout, the Q/R editing
// site (codon 607, CAG), the 883-amino-acid protein and its 21-amino-acid signal peptide, the receptor's atomic structure
// (PDB 3KG2). Illustrative: the shapes of the polymerase, ribosome, pore and enzymes, intron lengths, and the timing
// (labelled per step). Units are nanometres.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

const BASE = { A: [0.36, 0.83, 0.42], T: [1.0, 0.38, 0.38], U: [1.0, 0.56, 0.22], G: [1.0, 0.8, 0.3], C: [0.32, 0.62, 1.0], I: [1.0, 0.55, 0.9] };
const AA_NAME = { A: 'alanine', R: 'arginine', N: 'asparagine', D: 'aspartate', C: 'cysteine', Q: 'glutamine', E: 'glutamate', G: 'glycine', H: 'histidine', I: 'isoleucine', L: 'leucine', K: 'lysine', M: 'methionine', F: 'phenylalanine', P: 'proline', S: 'serine', T: 'threonine', W: 'tryptophan', Y: 'tyrosine', V: 'valine' };
const aaCol = (a) => ('AVILMFWC'.includes(a) ? [0.95, 0.85, 0.45] : 'KRH'.includes(a) ? [0.4, 0.6, 1.0] : 'DE'.includes(a) ? [1.0, 0.42, 0.42] : [0.7, 0.9, 0.75]);
const SIGNAL_COL = [1.0, 0.55, 0.2];

// sets (world offsets, nm). Transcription happens in the nucleus; the envelope's pore sits right of the pre-mRNA; the
// ribosome on the ER is just outside; the assembled receptor is shown beside it.
const A0 = new THREE.Vector3(0, -1500, 0), B0 = new THREE.Vector3(0, 700, 0), XP = 420, D0 = new THREE.Vector3(1100, 700, -60), E0 = new THREE.Vector3(1100, 1000, -60);

export const PHASES = [
  { t: 0, text: 'Inside the nucleus, chromosome 3 carries Gria2: 122,778 DNA letters that encode GluA2, one subunit of the AMPA receptor', real: '' },
  { t: 5, text: 'RNA polymerase II opens the double helix and reads one strand, building an RNA copy letter by letter (U in place of T)', real: 'Real time: about an hour for the whole gene (polymerase copies ~2–4 thousand letters a minute)' },
  { t: 17, text: 'RNA editing: the enzyme ADAR2 turns one A in codon 607 into inosine, read as G. CAG (glutamine, Q) becomes CGG (arginine, R)', real: 'Happens in the nucleus before this intron is spliced out: the intron folds back onto the exon to make the site ADAR2 recognises' },
  { t: 25, text: 'Splicing cuts out the introns, about 92% of the gene, and joins the exons into one message', real: 'Real time: minutes, mostly while transcription is still running' },
  { t: 34, text: 'The finished mRNA leaves the nucleus through a nuclear pore', real: 'Real time: minutes' },
  { t: 41, text: 'A ribosome reads the mRNA three letters at a time; each codon adds one amino acid. The first 21 are a signal that threads the chain into the ER membrane', real: 'This step plays at real speed: about 5 amino acids per second' },
  { t: 55, text: 'Speeding up: the chain grows to all 883 amino acids', real: 'Sped up ~50×: the whole chain takes about 3 minutes' },
  { t: 58, text: 'Four subunits fold and assemble into one AMPA receptor, the channel you watched open at the synapse. The edited arginine in its pore lets Na⁺ through but keeps Ca²⁺ out', real: 'Real time: hours to fold and assemble, then the receptor is carried to a synapse' },
  { t: 70, text: '', real: '' },
];
export const END = 70;

const vert = `
  attribute vec3 color; attribute float radius; uniform float scale; varying vec3 vColor;
  void main() {
    if (radius <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; return; }
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = max(1.5, 2.0 * radius * scale / -mv.z);
    vColor = color;
  }`;
const frag = `
  varying vec3 vColor;
  void main() {
    vec2 p = gl_PointCoord * 2.0 - 1.0; float r2 = dot(p, p); if (r2 > 1.0) discard;
    vec3 n = vec3(p.x, -p.y, sqrt(1.0 - r2));
    float l = 0.35 + 0.65 * max(dot(n, normalize(vec3(0.4, 0.6, 0.7))), 0.0);
    gl_FragColor = vec4(vColor * l + pow(max(n.z, 0.0), 24.0) * 0.25, 1.0);
  }`;

function rand(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
const smooth = (a, b, t) => { const k = Math.min(1, Math.max(0, (t - a) / (b - a))); return k * k * (3 - 2 * k); };
const lerp = (a, b, k) => a + (b - a) * k;
const B3 = (c, k = 1) => [c[0] * k, c[1] * k, c[2] * k];

export function createGeneView(renderer) {
  const scene = new THREE.Scene(); scene.background = new THREE.Color(0x05070a);
  const camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 0.3, 6000); camera.up.set(0, 0, 1);
  const controls = new OrbitControls(camera, renderer.domElement); controls.enableDamping = true; controls.enabled = false;
  const st = { active: false, built: false, t: 0, playing: false, auto: false, xrScale: 0, phase: -1, data: null };
  const mat = new THREE.ShaderMaterial({ vertexShader: vert, fragmentShader: frag, uniforms: { scale: { value: 1 } } });
  let G; // everything built

  function cloud(n, offset) {
    const g = new THREE.BufferGeometry(), pos = new Float32Array(n * 3), col = new Float32Array(n * 3), rad = new Float32Array(n);
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setAttribute('radius', new THREE.BufferAttribute(rad, 1));
    const p = new THREE.Points(g, mat); p.frustumCulled = false; p.position.copy(offset); scene.add(p);
    return { n, pos, col, rad, p,
      set(i, x, y, z) { pos[3 * i] = x; pos[3 * i + 1] = y; pos[3 * i + 2] = z; },
      up(pc = true, c = false, r = false) { if (pc) g.attributes.position.needsUpdate = true; if (c) g.attributes.color.needsUpdate = true; if (r) g.attributes.radius.needsUpdate = true; } };
  }
  function fromList(list, offset) { // [[x, y, z, [r, g, b], radius], ...]
    const c = cloud(list.length, offset);
    list.forEach(([x, y, z, col, r], i) => { c.set(i, x, y, z); c.col.set(col, 3 * i); c.rad[i] = r; });
    c.up(true, true, true); return c;
  }
  // a lumpy closed surface (proteins and complexes drawn as shapes, not atoms)
  function blob(list, R, c, radii, col, rad, step, keep = () => true) {
    const area = 4 * Math.PI * ((radii[0] * radii[1] + radii[0] * radii[2] + radii[1] * radii[2]) / 3), n = Math.ceil(area / (step * step));
    for (let k = 0; k < n; k++) {
      const z = 2 * R() - 1, t = R() * 6.2832, s = Math.sqrt(1 - z * z), d = [s * Math.cos(t), s * Math.sin(t), z];
      const bump = 1 + 0.1 * Math.sin(3.1 * d[0] + 1.7) * Math.sin(2.3 * d[1] + 0.4) * Math.sin(2.9 * d[2] + 2.2) + 0.05 * Math.sin(7 * d[0] + 5 * d[2]);
      const p = [c[0] + d[0] * radii[0] * bump, c[1] + d[1] * radii[1] * bump, c[2] + d[2] * radii[2] * bump];
      if (keep(p)) list.push([...p, B3(col, 0.88 + 0.12 * R()), rad]);
    }
    return list;
  }
  function sheet(list, R, x0, x1, y0, y1, z, step, col, rad, keep = () => true, plane = 'xy') {
    for (let a = x0; a <= x1; a += step) for (let b = y0; b <= y1; b += step) {
      const u = a + (R() - 0.5) * step * 0.4, v = b + (R() - 0.5) * step * 0.4;
      const p = plane === 'xy' ? [u, v, z] : [z, u, v]; // 'yz': a sheet at x = z
      if (keep(p)) list.push([...p, col, rad]);
    }
    return list;
  }

  // ---------- pre-mRNA path (a flat serpentine in set B) ----------
  const LROW = 300, RT = 28, SEG = LROW + Math.PI * RT, SP = 2.6;
  function pathPt(s) {
    const k = Math.floor(s / SEG), u = s - k * SEG, dir = k % 2 === 0 ? 1 : -1, y0 = k * 2 * RT - 90;
    if (u < LROW) return [dir * (u - LROW / 2), y0, 0];
    const f = (u - LROW) / RT; return [dir * (LROW / 2 + RT * Math.sin(f)), y0 + RT - RT * Math.cos(f), 0];
  }

  async function build() {
    const d = await (await fetch('/data/gene/gria2.json')).json(); st.data = d;
    // the ribosome reads the EDITED message: arginine at the Q/R site (NCBI's protein is the unedited, genome-encoded one)
    d.edited = d.protein_seq.slice(0, d.qr_site) + 'R' + d.protein_seq.slice(d.qr_site + 1);
    const R = rand(11);
    G = { d };

    // ---- A: DNA from the transcription start (real genomic letters), RNA polymerase II, the growing RNA ----
    const NBP = 700, dna = cloud(NBP * 4, A0);
    G.dna = { c: dna, n: NBP, seq: d.genomic_from_tss.slice(0, NBP) };
    const comp = { A: 'T', T: 'A', G: 'C', C: 'G' };
    for (let i = 0; i < NBP; i++) {
      const b = G.dna.seq[i];
      dna.col.set([0.45, 0.48, 0.58], 12 * i); dna.col.set([0.45, 0.48, 0.58], 12 * i + 3);
      dna.col.set(BASE[b], 12 * i + 6); dna.col.set(BASE[comp[b]], 12 * i + 9);
      dna.rad[4 * i] = dna.rad[4 * i + 1] = 0.3; dna.rad[4 * i + 2] = dna.rad[4 * i + 3] = 0.36;
    }
    dna.up(false, true, true);
    const pol = []; // clamp: a thick ring around the DNA with an open cleft facing the viewer
    for (let u = 0; u < 6.2832; u += 0.13) {
      if (Math.abs(u - Math.PI) < 0.95) continue; // the cleft faces the viewer (-y)
      for (let v = 0; v < 6.2832; v += 0.2) {
        const rr = 5.4 + 2.7 * Math.cos(v) * (1 + 0.08 * Math.sin(5 * u)), ax = 5 * Math.sin(v);
        pol.push([ax, rr * Math.cos(u), rr * Math.sin(u), B3([0.66, 0.58, 0.82], 0.85 + 0.15 * R()), 0.62]);
      }
    }
    G.pol = fromList(pol, A0); G.pol0 = Float32Array.from(G.pol.pos);
    G.rna = cloud(320, A0);

    // ---- B: pre-mRNA with introns (exon lengths real, one bead per 12 letters; intron lengths not to scale) ----
    const beads = []; let s = 0, sx = 0;
    const ex = d.cds_exons, qrNt = 3 * d.qr_site + 1; // the edited A is the middle letter of CAG
    ex.forEach(([a, b], e) => {
      const nb = Math.ceil((b - a) / 12);
      for (let j = 0; j < nb; j++) { const nt = a + j * 12; beads.push({ exon: e, s0: s, s1: sx, qr: qrNt >= nt && qrNt < Math.min(b, nt + 12) }); s += SP; sx += SP; }
      if (e < ex.length - 1) for (let j = 0; j < 18; j++) { beads.push({ intron: e, j, s0: s }); s += SP; }
    });
    G.beads = beads; G.sPost = sx; G.qrBead = beads.findIndex((b) => b.qr);
    G.introns = ex.slice(0, -1).map((_, e) => { const bs = beads.filter((b) => b.intron === e); return { mid: (bs[0].s0 + bs[bs.length - 1].s0) / 2 }; });
    G.exonEnd = ex.map((_, e) => { const bs = beads.filter((b) => b.exon === e); return bs[bs.length - 1].s0; });
    G.pre = cloud(beads.length, B0);
    beads.forEach((b, i) => { G.pre.col.set(b.intron != null ? [0.4, 0.4, 0.44] : b.qr ? BASE.A : b.exon % 2 ? [0.3, 0.72, 0.86] : [0.2, 0.55, 0.72], 3 * i); G.pre.rad[i] = b.qr ? 1.5 : 1.1; });
    G.pre.up(false, true, true);
    G.adar = fromList(blob([], R, [0, 0, 0], [4.2, 3.6, 3], [0.82, 0.45, 0.95], 0.55, 0.75), B0);
    // nuclear envelope: two membranes with a pore, and the pore complex's eight-fold ring
    const env = [];
    for (const x of [XP - 17, XP - 13, XP + 13, XP + 17]) sheet(env, R, -160, 160, -160, 160, x, 3.4, [0.46, 0.42, 0.36], 1.0, (p) => Math.hypot(p[1], p[2]) > 42 && Math.hypot(p[1], p[2]) < 160, 'yz');
    for (const x of [XP - 15, XP + 15]) for (let k = 0; k < 8; k++) { const a = (k * Math.PI) / 4; blob(env, R, [x, 47 * Math.cos(a), 47 * Math.sin(a)], [9, 9, 9], [0.62, 0.5, 0.95], 1.1, 1.6); }
    for (let k = 0; k < 8; k++) { const a = (k * Math.PI) / 4 + 0.39; blob(env, R, [XP, 41 * Math.cos(a), 41 * Math.sin(a)], [14, 4, 4], [0.52, 0.42, 0.85], 1.0, 1.6); }
    G.env = fromList(env, B0);

    // ---- D: ribosome on the ER membrane (cut open at the front), mRNA, tRNAs, the growing chain ----
    const er = [];
    for (const z of [-2, 2]) sheet(er, R, -100, 100, 0, 100, z, 1.8, [0.46, 0.42, 0.36], 0.8, (p) => Math.hypot(p[0], p[1]) > 5);
    for (let u = 0; u < 6.2832; u += 0.2) for (let v = 0; v < 6.2832; v += 0.5) er.push([(4.4 + 1.6 * Math.cos(v)) * Math.cos(u), (4.4 + 1.6 * Math.cos(v)) * Math.sin(u), 1.6 * Math.sin(v), [1.0, 0.6, 0.35], 0.7]);
    blob(er, R, [0, 0, 13], [13, 12, 8.5], [0.42, 0.5, 0.78], 0.85, 0.95, (p) => p[1] > -2.5 && Math.hypot(p[0], p[1]) > 2.2);
    blob(er, R, [0, 0, 27.5], [11, 9, 5.5], [0.92, 0.78, 0.52], 0.85, 0.95, (p) => p[1] > -2.5);
    G.ribo = fromList(er, D0);
    G.mrna = cloud(d.cds.length, D0);
    for (let i = 0; i < d.cds.length; i++) { G.mrna.col.set(BASE[d.cds[i] === 'T' ? 'U' : d.cds[i]], 3 * i); G.mrna.rad[i] = 0.34; }
    G.mrna.col.set(BASE.I, 3 * (3 * d.qr_site + 1)); G.mrna.up(false, true, true);
    G.trna = [0, 1, 2, 3].map(() => {
      const l = []; for (let z = 0; z <= 7; z += 0.8) l.push([0, 0, z, [0.55, 0.85, 0.95], 0.75]);
      for (let x = 0.8; x <= 5; x += 0.8) l.push([x, 0, 7, [0.55, 0.85, 0.95], 0.75]);
      l.push([0, 0, -0.9, [1, 1, 1], 0.9]); // the amino acid it carries
      const c = fromList(l, D0); c.p.visible = false; c.base = Float32Array.from(c.pos); return c;
    });
    G.chain = cloud(d.protein_seq.length, D0);
    for (let k = 0; k < d.edited.length; k++) { G.chain.col.set(k < d.signal_peptide ? SIGNAL_COL : aaCol(d.edited[k]), 3 * k); }
    G.chain.up(false, true, false);
    // the path the chain is pushed along: up the exit tunnel, through the translocon, into a compact globule in the ER
    const W = [], dir = new THREE.Vector3(0, 0, -1), p = new THREE.Vector3(0, 0, -2), cen = new THREE.Vector3(0, 0, -18);
    for (let k = 0; k < 900; k++) {
      W.push(p.toArray());
      dir.multiplyScalar(0.75).add(new THREE.Vector3(R() - 0.5, R() - 0.5, R() - 0.5).multiplyScalar(0.9)).normalize();
      const q = p.clone().addScaledVector(dir, 0.9);
      if (q.distanceTo(cen) > 13 || q.z > -3) { dir.subVectors(cen, p).normalize(); q.copy(p).addScaledVector(dir, 0.9); }
      p.copy(q);
    }
    G.W = W;

    // ---- E: the assembled receptor (real atomic structure, PDB 3KG2: four GluA2 subunits) in a membrane ----
    const idx = await (await fetch('/data/molecules/index.json')).json(), s3 = idx['3KG2'];
    const buf = await (await fetch('/data/molecules/3KG2.bin')).arrayBuffer();
    const xyz = new Float32Array(buf, 0, s3.atoms * 3), meta = new Uint8Array(buf, s3.atoms * 12, s3.atoms * 3);
    G.rec = cloud(s3.atoms, E0); G.recXYZ = xyz; G.recChain = new Uint8Array(s3.atoms);
    for (let a = 0; a < s3.atoms; a++) { const ch = meta[3 * a + 1] % 4; G.recChain[a] = ch; G.rec.col.set(B3([0.3, 0.82, 0.78], 0.72 + 0.1 * ch), 3 * a); G.rec.rad[a] = 0.16; }
    G.rec.up(false, true, true);
    G.patch = fromList([...sheet([], R, -45, 45, -45, 45, -2, 1.05, [0.46, 0.42, 0.36], 0.3, (q) => Math.hypot(q[0], q[1]) > 5.5 && Math.hypot(q[0], q[1]) < 45),
      ...sheet([], R, -45, 45, -45, 45, 2, 1.05, [0.46, 0.42, 0.36], 0.3, (q) => Math.hypot(q[0], q[1]) > 5.5 && Math.hypot(q[0], q[1]) < 45)], E0);
    st.built = true;
  }

  // ---------- camera ----------
  const tw = { on: false };
  function shot(pos, tgt, dur = 1.8) {
    tw.on = true; tw.t = 0; tw.dur = dur; tw.p0 = camera.position.clone(); tw.t0 = controls.target.clone(); tw.p1 = pos; tw.t1 = tgt;
  }
  const V = (o, x, y, z) => new THREE.Vector3(o.x + x, o.y + y, o.z + z);
  const preWorld = (i) => { const p = G.pre.pos; return V(B0, p[3 * i], p[3 * i + 1], p[3 * i + 2]); };
  const SHOTS = [
    () => shot(V(A0, -40, -110, 40), V(A0, -20, 0, 0), 0.01),
    () => { const px = polX(st.t); shot(V(A0, px + 6, -44, 18), V(A0, px - 12, 0, 6)); },
    () => { const q = preWorld(G.qrBead); shot(q.clone().add(new THREE.Vector3(-6, -38, 34)), q, 2.4); },
    () => shot(V(B0, 0, -235, 255), V(B0, 0, -12, 0), 2.0),
    () => shot(V(B0, XP - 190, -250, 150), V(B0, XP - 20, 0, 0), 2.0),
    () => shot(V(D0, -36, -84, 12), V(D0, 0, 0, 4), 2.4),
    () => {},
    () => shot(V(E0, -24, -44, 18), V(E0, 0, 0, 5), 2.4),
    () => {},
  ];

  // ---------- per frame ----------
  function tick(dt) {
    if (!st.active || !st.built) return;
    const fovScale = (renderer.xr.isPresenting ? 1 : renderer.domElement.height) / (2 * Math.tan((camera.fov * Math.PI) / 360));
    mat.uniforms.scale.value = st.xrScale ? 900 / st.xrScale : fovScale;
    if (st.playing) st.t = Math.min(END, st.t + dt);
    const t = st.t, ph = PHASES.findLastIndex((p) => t >= p.t);
    if (ph !== st.phase) { st.phase = ph; if (st.playing) SHOTS[ph]?.(); }
    if (st.playing && t >= END) { st.playing = false; if (st.auto) setTimeout(() => st.active && replay(), 2500); }
    if (tw.on) {
      tw.t += dt; const k = smooth(0, 1, tw.t / tw.dur);
      camera.position.lerpVectors(tw.p0, tw.p1, k); controls.target.lerpVectors(tw.t0, tw.t1, k);
      if (tw.t >= tw.dur) tw.on = false;
    }
    stepTranscription(t); stepPre(t); stepTranslation(t); stepAssembly(t);
  }

  // A: polymerase moves along the DNA and the RNA trails out of it
  let pxPrev = null;
  const polX = (t) => lerp(-60, 40, Math.min(1, Math.max(0, (t - 6.6) / 9.9)));
  function stepTranscription(t) {
    const px = polX(t);
    if (pxPrev != null && !tw.on && t > 6.6 && t < 17 && st.phase === 1) { const dx = px - pxPrev; camera.position.x += dx; controls.target.x += dx; }
    pxPrev = px;
    const { c, n, seq } = G.dna, open = t > 6.4 ? 1 : 0;
    for (let i = 0; i < n; i++) {
      const x = -119 + 0.34 * i, th = (i * 2 * Math.PI) / 10.5, w = open * Math.exp(-(((x - px) / 3.2) ** 2));
      const y1 = Math.cos(th), z1 = Math.sin(th) - 2.2 * w, y2 = Math.cos(th + 2.4), z2 = Math.sin(th + 2.4) + 1.1 * w;
      c.set(4 * i, x, y1, z1); c.set(4 * i + 1, x, y2, z2);
      c.set(4 * i + 2, x, lerp(y1, y2, 0.3), lerp(z1, z2, 0.3) - 0.4 * w); c.set(4 * i + 3, x, lerp(y1, y2, 0.7), lerp(z1, z2, 0.7));
    }
    c.up();
    G.pol.p.position.set(A0.x + px, A0.y, A0.z);
    const made = t > 6.6 ? Math.min(G.rna.n, Math.floor((px + 60) / 0.34)) : 0; st.made = made;
    for (let k = 0; k < G.rna.n; k++) {
      if (k >= made) { G.rna.rad[k] = 0; continue; }
      const a = made - 1 - k, xk = -60 + 0.34 * k;
      G.rna.set(k, xk - 3 - 4 * (1 - Math.exp(-a / 30)), 3 * Math.sin(k * 0.23) * (1 - Math.exp(-a / 15)), 6.5 + 10 * (1 - Math.exp(-a / 28)));
      G.rna.col.set(BASE[seq[k] === 'T' ? 'U' : seq[k]], 3 * k); G.rna.rad[k] = 0.36;
    }
    G.rna.up(true, true, true);
  }

  // B: editing (17–25), splicing (25–34), export through the pore (34–41)
  function stepPre(t) {
    const { beads } = G, c = G.pre, hp = smooth(17, 19, t) * (1 - smooth(25, 26, t)), loop = smooth(25.5, 28, t), gone = smooth(28, 29.5, t),
      join = smooth(29.5, 32.5, t), morph = smooth(34, 36, t), slide = 620 * smooth(36, 41, t);
    const show = t > 16.5;
    beads.forEach((b, i) => {
      let p;
      if (b.intron != null) {
        p = pathPt(b.s0);
        if (b.intron === 10 && hp > 0) { const q = pathPt(G.exonEnd[10] - b.j * SP); p = [lerp(p[0], q[0], hp), lerp(p[1], q[1] + 3.4, hp), lerp(p[2], q[2], hp)]; }
        if (loop > 0) { const m = pathPt(G.introns[b.intron].mid), rl = (18 * SP) / (2 * Math.PI), a = (b.j / 17) * 2 * Math.PI;
          const q = [m[0] + rl * Math.sin(a) * 0.9, m[1], m[2] + rl * (1 - Math.cos(a)) + 6 * loop]; p = [lerp(p[0], q[0], loop), lerp(p[1], q[1], loop), lerp(p[2], q[2], loop)]; }
        c.rad[i] = show ? 1.1 * (1 - gone) : 0;
      } else {
        p = pathPt(lerp(b.s0, b.s1, join));
        if (morph > 0) { const q = [XP - 40 - (G.sPost - b.s1) * 1.0, 0, 0]; p = [lerp(p[0], q[0], morph) + slide, lerp(p[1], q[1], morph), lerp(p[2], q[2], morph)]; }
        c.rad[i] = !show ? 0 : b.qr ? 1.5 + 0.8 * Math.max(0, 1 - Math.abs(t - 21.4) * 1.5) : 1.1;
        if (t > 41.5) c.rad[i] = 0;
      }
      c.set(i, p[0], p[1], p[2]);
    });
    c.col.set(t >= 21 ? BASE.I : BASE.A, 3 * G.qrBead);
    c.up(true, true, true);
    const q = pathPt(beads[G.qrBead].s0), inA = smooth(18.5, 20.5, t), outA = smooth(22, 24, t);
    G.adar.p.visible = t > 18 && t < 24;
    G.adar.p.position.set(B0.x + q[0] + 6 - 14 * outA + 18 * (1 - inA), B0.y + q[1] - 8 * (1 - inA) - 10 * outA, B0.z + 3.8 + 20 * (1 - inA) + 16 * outA);
  }

  // D: translation. cf = codons read so far (continuous)
  function codonsAt(t) {
    const L = st.data.protein_seq.length;
    if (t < 42.5) return 0;
    if (t < 55) return (t - 42.5) * 5;
    return Math.min(L, 62.5 + (t - 55) * ((L - 62.5) / 3));
  }
  function stepTranslation(t) {
    const d = st.data, L = d.protein_seq.length, cf = codonsAt(t), real = t < 55;
    const whole = Math.floor(cf), frac = cf - whole, cs = real ? whole + smooth(0.7, 1, frac) : cf; // ribosome steps one codon at a time
    st.codon = Math.min(L - 1, whole);
    for (let i = 0; i < d.cds.length; i++) {
      const x = 0.6 * (i - 3 * cs) - 0.9; let y = 0, z = 21.6;
      if (x > 12) { y = -0.06 * (x - 12) ** 1.3; z += Math.sin((x - 12) / 8) * 2; } else if (x < -12) { y = -0.05 * (-12 - x) ** 1.3; z += Math.sin((x + 12) / 9) * 2; }
      G.mrna.set(i, x, y, z); G.mrna.rad[i] = Math.abs(x) < 120 && t > 40 ? 0.34 : 0;
    }
    G.mrna.up(true, false, true);
    const M = t > 42.5 ? Math.min(L, whole + 1) : 0; st.chainLen = M;
    for (let k = 0; k < L; k++) {
      if (k >= M) { G.chain.rad[k] = 0; continue; }
      const dd = M - 1 - k, p = dd < 19 ? [0, 0, 15 - 0.9 * dd] : G.W[Math.min(G.W.length - 1, dd - 19)];
      G.chain.set(k, p[0], p[1], p[2]); G.chain.rad[k] = 0.55;
    }
    G.chain.up(true, false, true);
    G.trna.forEach((c) => (c.p.visible = false));
    if (real && t > 42.5) for (let j = Math.max(0, whole - 1); j <= whole + 1; j++) {
      const a = cf - (j - 1); if (a < 0 || a > 2.6 || j >= L) continue;
      const c = G.trna[j % 4], xc = 0.6 * (3 * j - 3 * cs);
      let p = [xc, -4.5, 15];
      if (a < 0.6) { const k = smooth(0, 0.6, a); p = [lerp(xc + 10, xc, k), lerp(-40, -4.5, k), lerp(36, 15, k)]; }
      else if (a > 2) { const k = smooth(2, 2.6, a); p = [lerp(xc, xc - 14, k), lerp(-4.5, -40, k), lerp(15, 32, k)]; }
      c.p.visible = true; c.p.position.set(D0.x + p[0], D0.y + p[1], D0.z + p[2]);
      c.col.set(a > 1 ? [0.5, 0.5, 0.5] : j < d.signal_peptide ? SIGNAL_COL : aaCol(d.edited[j]), 3 * (c.n - 1)); c.rad[c.n - 1] = a > 1 ? 0 : 0.9; c.up(false, true, true);
    }
  }

  // E: four subunits come together
  function stepAssembly(t) {
    G.rec.p.visible = G.patch.p.visible = t > 57;
    const k = smooth(59.5, 65, t), { pos } = G.rec, xyz = G.recXYZ, ch = G.recChain;
    for (let a = 0; a < ch.length; a++) {
      const ang = (ch[a] * Math.PI) / 2 + Math.PI / 4, off = 22 * (1 - k), rot = 0.9 * (1 - k), cs = Math.cos(rot), sn = Math.sin(rot);
      const x = xyz[3 * a], y = xyz[3 * a + 1];
      pos[3 * a] = x * cs - y * sn + off * Math.cos(ang); pos[3 * a + 1] = x * sn + y * cs + off * Math.sin(ang); pos[3 * a + 2] = xyz[3 * a + 2] + 8 * (1 - k);
    }
    G.rec.up();
  }

  // ---------- HUD text (letters are the real sequence) ----------
  const span = (s, cls) => `<span class="${cls}">${s}</span>`;
  const letters = (s) => [...s].map((b) => span(b, 'b' + b)).join('');
  function hud() {
    if (!st.built) return '';
    const d = st.data, t = st.t, ph = st.phase;
    if (ph <= 0) return `DNA, chromosome 3, from the start of the gene<br>5′ ${letters(d.genomic_from_tss.slice(0, 42))} …`;
    if (ph === 1) {
      const m = st.made || 0, s = d.genomic_from_tss.slice(Math.max(0, m - 36), m).replace(/T/g, 'U');
      return `RNA, ${m} letters so far (exon 1, the 5′ untranslated part)<br>5′ …${letters(s)}<span class="cur">▌</span>`;
    }
    if (ph === 2) {
      const q = 3 * d.qr_site, cds = d.cds.replace(/T/g, 'U'), ed = t >= 21;
      return `Exon 11, codons 604–609<br>${letters(cds.slice(q - 9, q))} <b class="hit">${ed ? letters('CIG') : letters('CAG')}</b> ${letters(cds.slice(q + 3, q + 9))}<br>codon 607: ${ed ? '<b>R</b> arginine (I is read as G)' : '<b>Q</b> glutamine'}`;
    }
    if (ph === 3) return `${d.cds_exons.length} coding exons joined: ${d.cds.length.toLocaleString()} coding letters = ${d.cds.length / 3} codons (${d.protein_seq.length} amino acids, then a stop)<br>The full mRNA is ${d.mrna_length.toLocaleString()} letters, with untranslated ends`;
    if (ph === 4) return `mRNA out to the cytoplasm: 5′ cap … AUG start, ${d.protein_seq.length - 1} more codons, ${d.cds.slice(-3).replace(/T/g, 'U')} stop … 3′ tail`;
    if (ph <= 6) {
      const c = st.codon || 0, cod = c === d.qr_site ? 'CIG' : d.cds.slice(3 * c, 3 * c + 3).replace(/T/g, 'U'), aa = d.edited[c] || '', n = st.chainLen || 0;
      const chain = d.edited.slice(Math.max(0, n - 34), n), sig = Math.max(0, d.signal_peptide - Math.max(0, n - 34));
      return `codon ${c + 1}: ${letters(cod)} → <b>${aa}</b> ${AA_NAME[aa] || ''}<br>chain ${n} / ${d.protein_seq.length}: …<span class="sig">${chain.slice(0, sig)}</span>${chain.slice(sig)}`;
    }
    return `4 subunits × ${d.protein_seq.length - d.signal_peptide} amino acids (the 21-amino-acid signal is cut off)<br>Arginine 607 (Q/R site) lines the channel pore`;
  }

  // ---------- control ----------
  function replay() { st.t = 0; st.phase = -1; st.playing = true; tw.on = false; pxPrev = null; }
  async function open() {
    if (!st.built) await build();
    camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
    st.active = true; controls.enabled = true; replay();
  }
  function close() { st.active = false; st.playing = false; controls.enabled = false; }
  function seek(ph) { st.t = PHASES[ph].t; st.phase = -1; st.playing = true; pxPrev = null; }
  return { scene, camera, controls, st, open, close, tick, hud, replay, seek, PHASES, END,
    resize() { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); } };
}
