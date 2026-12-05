// Virtual probe: drop a sphere into the recorded cortex and read out the neurons around it.
// Everything it reports comes from the data: positions, layers, measured connections, and the trial-averaged GCaMP
// responses (scaled 0–1 per cell in this build, so amplitudes are not compared across cells; Pearson correlation is
// unaffected by that scaling). It is not an electrical recording.
import * as THREE from 'three';

/** Pure analysis, testable without a scene. center in data µm [x, y, z] (y = depth). */
export function analyzeProbe({ N, act, BINS, edges, nE }, center, r, maxCorr = 400) {
  const inside = [];
  for (let i = 0; i < N.length; i++) {
    const p = N[i].p, d = Math.hypot(p[0] - center[0], p[1] - center[1], p[2] - center[2]);
    if (d <= r) inside.push({ i, d });
  }
  inside.sort((a, b) => a.d - b.d);
  const set = new Set(inside.map((c) => c.i));
  const byLayer = {};
  for (const { i } of inside) { const L = N[i].layer || 'unassigned'; byLayer[L] = (byLayer[L] || 0) + 1; }
  let conns = 0, synapses = 0;
  for (let k = 0; k < nE; k++) if (set.has(edges[3 * k]) && set.has(edges[3 * k + 1])) { conns++; synapses += edges[3 * k + 2]; }
  // responses as 0..1, mean trace, and mean pairwise Pearson correlation over the nearest cells
  const mean = new Float32Array(BINS);
  const z = []; // z-scored traces for correlation
  inside.forEach(({ i }, k) => {
    let m = 0; for (let b = 0; b < BINS; b++) { const v = act[i * BINS + b] / 255; mean[b] += v; m += v; }
    if (k >= maxCorr) return;
    m /= BINS; let s = 0; for (let b = 0; b < BINS; b++) s += (act[i * BINS + b] / 255 - m) ** 2;
    s = Math.sqrt(s); if (s < 1e-9) return;
    const t = new Float32Array(BINS); for (let b = 0; b < BINS; b++) t[b] = (act[i * BINS + b] / 255 - m) / s; z.push(t);
  });
  if (inside.length) for (let b = 0; b < BINS; b++) mean[b] /= inside.length;
  let corr = NaN, pairs = 0, sum = 0;
  for (let a = 0; a < z.length; a++) for (let c = a + 1; c < z.length; c++) { let dot = 0; const A = z[a], B = z[c]; for (let b = 0; b < BINS; b++) dot += A[b] * B[b]; sum += dot; pairs++; }
  if (pairs) corr = sum / pairs;
  // orientation: circular mean on doubled angles (orientation repeats every 180°), R = how much they agree (0..1)
  let sx = 0, sy = 0, no = 0, osi = 0, nosi = 0;
  for (const { i } of inside) { const n = N[i]; if (n.ori != null) { const t = (2 * n.ori * Math.PI) / 180; sx += Math.cos(t); sy += Math.sin(t); no++; } if (n.osi != null) { osi += n.osi; nosi++; } }
  const ori = no ? { mean: ((Math.atan2(sy, sx) * 180) / Math.PI / 2 + 180) % 180, R: Math.hypot(sx, sy) / no, n: no } : null;
  const volMm3 = (4 / 3) * Math.PI * r ** 3 * 1e-9;
  return { inside, n: inside.length, byLayer, conns, synapses, mean, corr, corrCells: z.length, ori, osi: nosi ? osi / nosi : NaN, density: inside.length / volMm3, volMm3 };
}

/** Scene objects for the probe, in the root group's data coordinates. */
export function createProbeGraphics(root) {
  const g = new THREE.Group(); g.visible = false; root.add(g);
  const sphere = new THREE.LineSegments(new THREE.WireframeGeometry(new THREE.SphereGeometry(1, 28, 16)),
    new THREE.LineBasicMaterial({ color: 0xffb04d, transparent: true, opacity: 0.55, depthWrite: false }));
  const shell = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 20), new THREE.MeshBasicMaterial({ color: 0xffb04d, transparent: true, opacity: 0.06, depthWrite: false }));
  const shankG = new THREE.BufferGeometry(); shankG.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
  const shank = new THREE.Line(shankG, new THREE.LineBasicMaterial({ color: 0xffd28a, transparent: true, opacity: 0.9 }));
  const tip = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8), new THREE.MeshBasicMaterial({ color: 0xffe2b0 }));
  g.add(sphere, shell, shank, tip);
  return {
    group: g,
    set(center, r, topY) {
      g.visible = true;
      for (const o of [sphere, shell]) { o.position.set(...center); o.scale.setScalar(r); }
      tip.position.set(...center); tip.scale.setScalar(Math.max(3, r * 0.04));
      shankG.attributes.position.array.set([center[0], center[1], center[2], center[0], topY, center[2]]); shankG.attributes.position.needsUpdate = true;
    },
    hide() { g.visible = false; },
  };
}
