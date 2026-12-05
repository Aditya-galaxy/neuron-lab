// Measurements on the loaded volume. Positions are kept in physical units (µm, or the file's units when it gives none)
// as [z, y, x], so a measurement survives switching resolution levels; numbers are computed on the level on screen.
import * as THREE from 'three';

export const toUm = (geo, p) => p.map((v, i) => geo.origin[i] + v * geo.voxel[i]);
export const toVox = (geo, P) => P.map((v, i) => (v - geo.origin[i]) / geo.voxel[i]);
const dist = (A, B) => Math.hypot(A[0] - B[0], A[1] - B[1], A[2] - B[2]);

/** trilinear sample of a [Z][Y][X] array at fractional voxel position (clamped to the volume) */
export function sample(raw, shape, z, y, x) {
  const [Z, Y, X] = shape, cl = (v, n) => Math.min(n - 1, Math.max(0, v));
  z = cl(z, Z); y = cl(y, Y); x = cl(x, X);
  const z0 = Math.floor(z), y0 = Math.floor(y), x0 = Math.floor(x), z1 = Math.min(z0 + 1, Z - 1), y1 = Math.min(y0 + 1, Y - 1), x1 = Math.min(x0 + 1, X - 1);
  const fz = z - z0, fy = y - y0, fx = x - x0, I = (a, b, c) => raw[(a * Y + b) * X + c];
  const c00 = I(z0, y0, x0) * (1 - fx) + I(z0, y0, x1) * fx, c01 = I(z0, y1, x0) * (1 - fx) + I(z0, y1, x1) * fx;
  const c10 = I(z1, y0, x0) * (1 - fx) + I(z1, y0, x1) * fx, c11 = I(z1, y1, x0) * (1 - fx) + I(z1, y1, x1) * fx;
  return (c00 * (1 - fy) + c01 * fy) * (1 - fz) + (c10 * (1 - fy) + c11 * fy) * fz;
}

export function pointValues(chans, geo, P) { const v = toVox(geo, P); return chans.map((c) => sample(c.raw, geo.shape, v[0], v[1], v[2])); }

/** intensity along the segment A→B (µm), sampled about every half of the smallest voxel side */
export function lineProfile(chans, geo, A, B) {
  const length = dist(A, B), n = Math.min(4000, Math.max(2, Math.ceil(length / (0.5 * Math.min(...geo.voxel))) + 1));
  const d = new Float32Array(n), vals = chans.map(() => new Float32Array(n)), pos = [];
  for (let k = 0; k < n; k++) {
    const t = k / (n - 1), P = A.map((a, i) => a + (B[i] - a) * t), v = toVox(geo, P);
    d[k] = length * t; pos.push(P);
    chans.forEach((c, j) => (vals[j][k] = sample(c.raw, geo.shape, v[0], v[1], v[2])));
  }
  return { length, d, vals, pos };
}

/** statistics of every voxel whose centre lies inside the sphere (centre C, radius r, both physical) */
export function sphereStats(chans, geo, C, r) {
  const lo = C.map((c, i) => Math.max(0, Math.ceil((c - r - geo.origin[i]) / geo.voxel[i]))),
    hi = C.map((c, i) => Math.min(geo.shape[i] - 1, Math.floor((c + r - geo.origin[i]) / geo.voxel[i])));
  const acc = chans.map(() => ({ n: 0, sum: 0, sum2: 0, min: Infinity, max: -Infinity }));
  const [, Y, X] = geo.shape; let n = 0;
  for (let z = lo[0]; z <= hi[0]; z++) {
    const dz = (geo.origin[0] + z * geo.voxel[0] - C[0]) / r;
    for (let y = lo[1]; y <= hi[1]; y++) {
      const dy = (geo.origin[1] + y * geo.voxel[1] - C[1]) / r, dzy = dz * dz + dy * dy; if (dzy > 1) continue;
      for (let x = lo[2]; x <= hi[2]; x++) {
        const dx = (geo.origin[2] + x * geo.voxel[2] - C[2]) / r; if (dzy + dx * dx > 1) continue;
        const k = (z * Y + y) * X + x; n++;
        chans.forEach((c, j) => { const v = c.raw[k], a = acc[j]; a.sum += v; a.sum2 += v * v; if (v < a.min) a.min = v; if (v > a.max) a.max = v; });
      }
    }
  }
  const voxVol = geo.voxel[0] * geo.voxel[1] * geo.voxel[2];
  return {
    n, volume: n * voxVol, sphereVolume: (4 / 3) * Math.PI * r ** 3,
    chans: acc.map((a) => { const mean = n ? a.sum / n : NaN; return { mean, sd: n > 1 ? Math.sqrt(Math.max(0, a.sum2 / n - mean * mean)) : 0, min: n ? a.min : NaN, max: n ? a.max : NaN, sum: a.sum }; }),
  };
}

/**
 * Pick the voxel under the mouse in 3D: march the same ray the renderer does (in the box's object space) through the
 * visible channels' windowed values. MIP -> brightest point on the ray; volume -> where it becomes 50% opaque.
 */
export function pick3D({ ndc, camera, mesh, chans, shape, crop, mode, density }) {
  const ray = new THREE.Raycaster(); ray.setFromCamera(ndc, camera);
  const inv = mesh.matrixWorld.clone().invert();
  const o = ray.ray.origin.clone().applyMatrix4(inv), p2 = ray.ray.origin.clone().add(ray.ray.direction).applyMatrix4(inv), d = p2.sub(o).normalize();
  const lo = [crop.min[0] - 0.5, -(crop.max[1] - 0.5), crop.min[2] - 0.5], hi = [crop.max[0] - 0.5, -(crop.min[1] - 0.5), crop.max[2] - 0.5];
  let t0 = -Infinity, t1 = Infinity; const O = [o.x, o.y, o.z], D = [d.x, d.y, d.z];
  for (let i = 0; i < 3; i++) {
    if (Math.abs(D[i]) < 1e-12) { if (O[i] < lo[i] || O[i] > hi[i]) return null; continue; }
    let a = (lo[i] - O[i]) / D[i], b = (hi[i] - O[i]) / D[i]; if (a > b) [a, b] = [b, a]; t0 = Math.max(t0, a); t1 = Math.min(t1, b);
  }
  t0 = Math.max(t0, 0); if (t1 <= t0) return null;
  const [Z, Y, X] = shape, step = 1 / (2 * Math.max(X, Y, Z));
  const vis = chans.filter((c) => c.on), win = (c, v) => { const s = c.win[1] - c.win[0] || 1e-9; const w = (v - c.win[0]) / s; return w < 0 ? 0 : w > 1 ? 1 : w; };
  let best = -1, bestP = null, acc = 0; const k = density * step * Math.max(X, Y, Z) * 0.05;
  for (let t = t0; t <= t1; t += step) {
    const x = Math.floor((O[0] + D[0] * t + 0.5) * X), y = Math.floor((0.5 - (O[1] + D[1] * t)) * Y), z = Math.floor((O[2] + D[2] * t + 0.5) * Z);
    if (x < 0 || y < 0 || z < 0 || x >= X || y >= Y || z >= Z) continue;
    const idx = (z * Y + y) * X + x; let s = 0; for (const c of vis) s += win(c, c.raw[idx]);
    if (mode === 0) { if (s > best) { best = s; bestP = [z, y, x]; } }
    else { const a = 1 - Math.exp(-s * k), contrib = (1 - acc) * a; acc += contrib; if (contrib > best) { best = contrib; bestP = [z, y, x]; } if (acc >= 0.5) return [z, y, x]; }
  }
  return best > 0 ? bestP : null;
}

/** 3D markers for measurements, children of the volume box (object space) */
export function createOverlays(mesh) {
  const g = new THREE.Group(); g.renderOrder = 6; mesh.add(g);
  const sphereGeo = new THREE.WireframeGeometry(new THREE.SphereGeometry(1, 20, 12));
  const obj = (p, shape) => new THREE.Vector3((p[2] + 0.5) / shape[2] - 0.5, 0.5 - (p[1] + 0.5) / shape[1], (p[0] + 0.5) / shape[0] - 0.5);
  const mat = (color) => new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.95 });
  const dot = (p, shape, color, ext) => { const m = new THREE.Mesh(new THREE.SphereGeometry(0.008, 10, 8), new THREE.MeshBasicMaterial({ color, depthTest: false }));
    m.position.copy(obj(p, shape)); m.scale.set(1 / mesh.scale.x, 1 / mesh.scale.y, 1 / mesh.scale.z); m.renderOrder = 7; return m; };
  return {
    clear() { g.children.slice().forEach((c) => { g.remove(c); c.traverse?.((o) => o.geometry?.dispose()); }); },
    /** m: {type, a, b, c (voxel coords at this level), r (physical), color}; geo for scaling */
    add(m, geo) {
      const { shape } = geo, grp = new THREE.Group();
      if (m.type === 'point') grp.add(dot(m.a, shape, m.color));
      if (m.type === 'line' || m.type === 'pending') {
        grp.add(dot(m.a, shape, m.color));
        if (m.b) { grp.add(dot(m.b, shape, m.color)); const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints([obj(m.a, shape), obj(m.b, shape)]), mat(m.color)); l.renderOrder = 6; grp.add(l); }
      }
      if (m.type === 'sphere') {
        const s = new THREE.LineSegments(sphereGeo, mat(m.color)); s.position.copy(obj(m.a, shape));
        const ext = [shape[2] * geo.voxel[2], shape[1] * geo.voxel[1], shape[0] * geo.voxel[0]];
        s.scale.set(m.r / ext[0], m.r / ext[1], m.r / ext[2]); s.renderOrder = 6; grp.add(s);
      }
      g.add(grp);
    },
  };
}

// ---------- CSV ----------
const q = (v) => (v == null || (typeof v === 'number' && !isFinite(v)) ? '' : typeof v === 'number' ? +v.toPrecision(7) : /[",\n]/.test(v) ? `"${String(v).replace(/"/g, '""')}"` : v);
export const toCSV = (rows) => rows.map((r) => r.map(q).join(',')).join('\n') + '\n';
export function download(name, text) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' })); a.download = name;
  document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
