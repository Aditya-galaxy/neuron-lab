// Realistic made-up nuclei with an exactly known surface, to measure how precise the tools are (checks/precision.mjs).
// Each nucleus is a formula (a rotated ellipsoid with smooth bumps), so its surface, volume and centre are known far finer than a voxel.
// The picture is then made the way a confocal microscope makes one: uneven DNA stain, blur that is longer in z, light lost with depth, haze,
// and photon noise. The defaults follow measurements on public mouse embryo images (doi:10.18145/t2dq-1j51); see docs/precision.md.
export function random(seed) { let s = seed | 0; const u = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const g = () => Math.sqrt(-2 * Math.log(u() + 1e-12)) * Math.cos(2 * Math.PI * u());
  const poisson = (m) => { if (m > 40) return Math.max(0, Math.round(m + Math.sqrt(m) * g())); const L = Math.exp(-m); let k = 0, p = u(); while (p > L) { k++; p *= u(); } return k; };
  return { u, g, poisson, dir: () => { const a = [g(), g(), g()], n = Math.hypot(...a); return a.map((v) => v / n); } }; }
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** One nucleus: level(p) is < 1 inside, 1 on the surface; signed(p) is the distance to the surface in µm (inside negative), right to first order. p = [z, y, x] in µm. */
export function nucleus(R, c, r, bump = 0.06) {
  const a = R.dir(), t = R.dir(), b0 = t.map((v, k) => v - dot(t, a) * a[k]), bn = Math.hypot(...b0), b = b0.map((v) => v / bn), e = [a, b, [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]];
  const waves = Array.from({ length: 4 }, () => ({ d: R.dir(), k: 1.5 + 2 * R.u(), f: 6.28 * R.u(), h: bump * (0.5 + R.u()) / 2 })), out = (u) => { let s = 1; for (const w of waves) s += w.h * Math.sin(w.k * dot(u, w.d) + w.f); return s; }; // the bumps
  const level = (p) => { const q = [p[0] - c[0], p[1] - c[1], p[2] - c[2]], v = [dot(q, e[0]) / r[0], dot(q, e[1]) / r[1], dot(q, e[2]) / r[2]], n = Math.hypot(...v); return n < 1e-9 ? 0 : n / out([v[0] / n, v[1] / n, v[2] / n]); };
  const signed = (p) => { const h = 0.02, f = level(p); let g = 0; for (let k = 0; k < 3; k++) { const a = p.slice(), b = p.slice(); a[k] += h; b[k] -= h; g += ((level(a) - level(b)) / (2 * h)) ** 2; } return (f - 1) / Math.sqrt(g); };
  let done; const exact = () => { if (done) return done; let vol = 0; const N = 20000, m = [0, 0, 0]; // volume and centre as integrals over all directions, worked out when asked for
    for (let i = 0; i < N; i++) { const z = 1 - (2 * i + 1) / N, q = Math.sqrt(1 - z * z), w = i * 2.399963229728653, u = [q * Math.cos(w), q * Math.sin(w), z], o = out(u); vol += o ** 3; for (let k = 0; k < 3; k++) m[k] += 0.75 * o ** 4 * u[k]; }
    return (done = { volume: (4 / 3) * Math.PI * r[0] * r[1] * r[2] * (vol / N), centre: [0, 1, 2].map((k) => c[k] + (m[0] * e[0][k] * r[0] + m[1] * e[1][k] * r[1] + m[2] * e[2][k] * r[2]) / vol) }); };
  return { c, r, level, signed, exact, reach: Math.max(...r) * (1 + 3 * bump) };
}

/** Blur along one axis with a Gaussian of sigma voxels (sigma may depend on the slice, for light spread with depth). */
function blur(a, [Z, Y, X], axis, sigma) {
  const st = [Y * X, X, 1][axis], len = [Z, Y, X][axis], line = new Float32Array(len), cache = new Map();
  const kern = (s) => { const key = s.toFixed(2); let k = cache.get(key); if (!k) { const n = Math.max(1, Math.ceil(3 * s)); k = new Float32Array(2 * n + 1); let t = 0; for (let i = -n; i <= n; i++) t += k[i + n] = Math.exp(-0.5 * (i / s) ** 2); for (let i = 0; i < k.length; i++) k[i] /= t; cache.set(key, k); } return k; };
  for (let i = 0; i < a.length; i++) { const z = (i / (Y * X)) | 0, q = axis === 0 ? z : axis === 1 ? ((i / X) | 0) % Y : i % X; if (q) continue; const s = typeof sigma === 'function' ? sigma(z) : sigma; if (s < 0.05) continue; const k = kern(s), n = k.length >> 1;
    for (let p = 0; p < len; p++) line[p] = a[i + p * st]; for (let p = 0; p < len; p++) { let v = 0; for (let j = -n; j <= n; j++) v += k[j + n] * line[Math.min(len - 1, Math.max(0, p + j))]; a[i + p * st] = v; } }
}

/** photons = counts per voxel in the brightest nuclei at the top; fade = µm of depth that lose 63% of the light. pairs = nuclei pressed against each other. */
export function phantom({ seed = 1, shape = [64, 224, 224], voxel = [1, 0.207, 0.207], cells = 22, pairs = 3, size = [4.4, 5.6, 6.4], photons = 65, fade = 29, psf = [0.5, 0.11], haze = 0.04, bump = 0.1, texture = 1, rim = 0.55, noise = true } = {}) {
  const R = random(seed), [Z, Y, X] = shape, box = shape.map((n, k) => n * voxel[k]), list = [], place = (c, r) => list.push(nucleus(R, c, r, bump)), radii = () => size.map((v) => v * (0.88 + 0.24 * R.u()));
  const free = (n, but = -1) => list.every((o, k) => k === but || Math.hypot(...o.c.map((v, q) => v - n.c[q])) > 0.93 * (o.reach + n.reach)), fits = (n) => n.c.every((v, k) => v - n.reach > 0.5 && v + n.reach < box[k] - 0.5), spot = () => box.map((b) => b * R.u());
  const touching = []; for (let t = 0; t < 4000 && touching.length < pairs; t++) { // pressed together: slide the second along a direction until the surfaces just overlap
    const a = nucleus(R, spot(), radii(), bump); if (!fits(a) || !free(a)) continue; const d = R.dir(), st = R.u() * 1e9; let far = 2.2 * a.reach, near = 0.5 * a.reach, b;
    const gap = (s) => { b = nucleus(random(st), a.c.map((v, k) => v + s * d[k]), size.map((v) => v * 0.95), bump); let m = 9; for (let i = 0; i <= 60; i++) { const p = a.c.map((v, k) => v + (s * i / 60) * d[k]); m = Math.min(m, Math.max(a.signed(p), b.signed(p))); } return m; }; for (let i = 0; i < 24; i++) { const s = (far + near) / 2; if (gap(s) > -0.35) far = s; else near = s; } gap(far);
    if (fits(b) && free(b)) { list.push(a, b); touching.push([list.length - 1, list.length]); } }
  for (let t = 0; t < 20000 && list.length < cells; t++) { const n = nucleus(R, spot(), radii(), bump); if (fits(n) && free(n)) list.push(n); }
  const n = Z * Y * X, truth = new Int32Array(n), sig = new Float32Array(n);
  list.forEach((o, id) => {
    const lo = o.c.map((v, k) => Math.max(0, Math.floor((v - o.reach) / voxel[k]))), hi = o.c.map((v, k) => Math.min(shape[k] - 1, Math.ceil((v + o.reach) / voxel[k]))), at = (w, o1, h, sd) => ({ p: o.c.map((v, k) => v + (R.u() - 0.5) * w * size[k]), s: o1 + sd * R.u(), h }), holes = Array.from({ length: 2 }, () => at(0.8, 0.7, -0.75, 0.5)), spots = Array.from({ length: 16 }, () => at(1.35, 0.22, (1.2 + 3 * R.u()) * texture, 0.25));
    for (const q of holes) for (let k = 0; k < 2; k++) { const d = R.dir(); spots.push({ p: q.p.map((v, a) => v + 1.5 * q.s * d[a]), s: 0.3, h: 3 * texture }); } // bright spots sit around the dark nucleoli
    const grain = Array.from({ length: 18 }, () => { const d = R.dir(), k = 6.28 / (0.7 + 1.2 * R.u()); return [d[0] * k, d[1] * k, d[2] * k, 6.28 * R.u()]; }), blobs = [...spots, ...holes], mid = Math.cbrt(o.r[0] * o.r[1] * o.r[2]), gain = 0.6 + 0.8 * R.u();
    for (let z = lo[0]; z <= hi[0]; z++) for (let y = lo[1]; y <= hi[1]; y++) for (let x = lo[2]; x <= hi[2]; x++) {
      const p = [(z + 0.5) * voxel[0], (y + 0.5) * voxel[1], (x + 0.5) * voxel[2]], f = o.level(p), i = (z * Y + y) * X + x; if (f > 1.5) continue; let part = f < 1 ? 1 : 0;
      if (f > 0.75) { let k = 0; for (let a = 0; a < 5; a++) for (const b of [-0.25, 0.25]) for (const c of [-0.25, 0.25]) if (o.level([p[0] + ((a - 2) / 5) * voxel[0], p[1] + b * voxel[1], p[2] + c * voxel[2]]) < 1) k++; part = k / 20; } // how much of the voxel is inside
      if (f < 1) { const j = truth[i]; if (!j || list[j - 1].level(p) > f) truth[i] = id + 1; } if (!part) continue;
      let w = 0; for (const q of grain) w += Math.sin(q[0] * p[0] + q[1] * p[1] + q[2] * p[2] + q[3]);
      let v = 0.75 + 0.11 * texture * w / 1.5 + rim * texture * Math.exp(-0.5 * (((1 - f) * mid) / 0.28) ** 2); // fine grain, and DNA lining the rim
      for (const s of blobs) { const d = (p[0] - s.p[0]) ** 2 + (p[1] - s.p[1]) ** 2 + (p[2] - s.p[2]) ** 2; if (d < 9 * s.s * s.s) v += s.h * Math.exp((-0.5 * d) / s.s ** 2); }
      sig[i] = Math.max(sig[i], part * gain * Math.max(0.15, v)); } });
  const spread = (z) => (psf[1] / voxel[2]) * (1 + (z * voxel[0]) / 90); blur(sig, shape, 2, spread); blur(sig, shape, 1, spread); if (Z > 1) blur(sig, shape, 0, psf[0] / voxel[0]);
  const fog = sig.slice(); if (haze) { blur(fog, shape, 2, 3 / voxel[2]); blur(fog, shape, 1, 3 / voxel[1]); blur(fog, shape, 0, 4 / voxel[0]); }
  const raw = new Uint16Array(n); for (let i = 0; i < n; i++) { const m = photons * Math.exp(-(((i / (Y * X)) | 0) * voxel[0]) / fade) * (sig[i] + haze * 5 * fog[i]); raw[i] = noise ? Math.max(0, Math.round(R.poisson(m) + 0.5 * R.g())) : Math.round(m * 100); }
  return { shape, voxel, raw, truth, cells: list, touching, R };
}
