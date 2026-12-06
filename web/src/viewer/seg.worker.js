// Segmentation in a worker: smooth -> threshold -> 3D objects (connected components, optionally split by a
// distance-transform watershed) -> per-object measurements from the raw voxels -> surface meshes for display.
// All lengths are physical (voxel = [z, y, x] µm, or the file's units). Volumes come from voxel counts; surfaces are
// smoothed for display and their area is reported as an estimate.

const post = (type, data, transfer) => self.postMessage({ type, ...data }, transfer || []);
const progress = (msg) => post('progress', { msg });
let cache = null; // { key, smooth, shape, voxel } reused while only the threshold changes

self.onmessage = (e) => {
  const m = e.data;
  try {
    if (m.cmd === 'preview') { const sm = smoothed(m); post('preview', { field: sm.smooth, otsu: otsu(sm.smooth), range: sm.range }); }
    if (m.cmd === 'run') run(m);
    if (m.cmd === 'labels') imported(m);
  } catch (err) { post('error', { msg: err.message || String(err) }); }
};

function smoothed({ raw, shape, voxel, sigma, key }) {
  if (cache && cache.key === key) return cache;
  progress('Smoothing…');
  const n = raw.length, a = new Float32Array(n); for (let i = 0; i < n; i++) a[i] = raw[i];
  const s = voxel.map((v) => sigma / v);
  for (let ax = 0; ax < 3; ax++) if (s[ax] >= 0.3 && shape[ax] > 1) blur1d(a, shape, ax, s[ax]);
  let lo = Infinity, hi = -Infinity; for (let i = 0; i < n; i++) { if (a[i] < lo) lo = a[i]; if (a[i] > hi) hi = a[i]; }
  cache = { key, smooth: a, shape, voxel, range: [lo, hi] };
  return cache;
}
function blur1d(a, [Z, Y, X], ax, sig) {
  const r = Math.ceil(3 * sig), k = new Float32Array(2 * r + 1); let ks = 0;
  for (let i = -r; i <= r; i++) { k[i + r] = Math.exp(-(i * i) / (2 * sig * sig)); ks += k[i + r]; }
  for (let i = 0; i < k.length; i++) k[i] /= ks;
  const len = [Z, Y, X][ax], stride = [Y * X, X, 1][ax], line = new Float32Array(len);
  const outer = ax === 0 ? [Y, X] : ax === 1 ? [Z, X] : [Z, Y];
  for (let u = 0; u < outer[0]; u++) for (let v = 0; v < outer[1]; v++) {
    const base = ax === 0 ? u * X + v : ax === 1 ? u * Y * X + v : (u * Y + v) * X;
    for (let i = 0; i < len; i++) line[i] = a[base + i * stride];
    for (let i = 0; i < len; i++) { let s = 0; for (let j = -r; j <= r; j++) { const q = i + j < 0 ? -(i + j) - 1 : i + j >= len ? 2 * len - (i + j) - 1 : i + j; s += k[j + r] * line[Math.min(len - 1, Math.max(0, q))]; } a[base + i * stride] = s; }
  }
}
function otsu(a) {
  let lo = Infinity, hi = -Infinity; for (const v of a) { if (v < lo) lo = v; if (v > hi) hi = v; }
  const B = 1024, h = new Float64Array(B), w = (hi - lo) / B || 1;
  for (const v of a) h[Math.min(B - 1, Math.floor((v - lo) / w))]++;
  let tot = 0, sum = 0; for (let i = 0; i < B; i++) { tot += h[i]; sum += i * h[i]; }
  let wb = 0, sb = 0, best = -1, bi = 0;
  for (let i = 0; i < B; i++) { wb += h[i]; if (!wb) continue; const wf = tot - wb; if (!wf) break; sb += i * h[i]; const mb = sb / wb, mf = (sum - sb) / wf, v = wb * wf * (mb - mf) ** 2; if (v > best) { best = v; bi = i; } }
  return lo + (bi + 1) * w;
}

// exact Euclidean distance transform (Felzenszwalb & Huttenlocher), anisotropic, distance to the background in µm
function edt(mask, [Z, Y, X], voxel) {
  const n = mask.length, d = new Float32Array(n), INF = 1e20;
  for (let i = 0; i < n; i++) d[i] = mask[i] ? INF : 0;
  const pass = (len, stride, starts, sp) => {
    const f = new Float64Array(len), v = new Int32Array(len), zz = new Float64Array(len + 1), out = new Float64Array(len), w2 = sp * sp;
    for (const base of starts) {
      for (let i = 0; i < len; i++) f[i] = d[base + i * stride];
      let k = 0; v[0] = 0; zz[0] = -INF; zz[1] = INF;
      for (let q = 1; q < len; q++) {
        let s; do { const p = v[k]; s = (f[q] + w2 * q * q - (f[p] + w2 * p * p)) / (2 * w2 * (q - p)); if (s <= zz[k]) k--; else break; } while (k >= 0);
        k++; v[k] = q; zz[k] = s; zz[k + 1] = INF;
      }
      k = 0; for (let q = 0; q < len; q++) { while (zz[k + 1] < q) k++; const p = v[k]; out[q] = w2 * (q - p) ** 2 + f[p]; }
      for (let i = 0; i < len; i++) d[base + i * stride] = out[i];
    }
  };
  const S = (a, b, f) => { const o = []; for (let i = 0; i < a; i++) for (let j = 0; j < b; j++) o.push(f(i, j)); return o; };
  pass(X, 1, S(Z, Y, (z, y) => (z * Y + y) * X), voxel[2]);
  pass(Y, X, S(Z, X, (z, x) => z * Y * X + x), voxel[1]);
  if (Z > 1) pass(Z, Y * X, S(Y, X, (y, x) => y * X + x), voxel[0]);
  for (let i = 0; i < n; i++) d[i] = Math.sqrt(d[i]);
  return d;
}

// fill holes in each XY slice: background not connected to the slice border becomes object (textured nuclei, hollow rims)
function fillHolesXY(mask, [Z, Y, X]) {
  const A = Y * X, seen = new Uint8Array(A), st = new Int32Array(A);
  for (let z = 0; z < Z; z++) {
    const o = z * A; seen.fill(0); let sp = 0;
    const add = (k) => { if (!seen[k] && !mask[o + k]) { seen[k] = 1; st[sp++] = k; } };
    for (let x = 0; x < X; x++) { add(x); add((Y - 1) * X + x); } for (let y = 0; y < Y; y++) { add(y * X); add(y * X + X - 1); }
    while (sp) { const k = st[--sp], x = k % X, y = (k / X) | 0; if (x) add(k - 1); if (x < X - 1) add(k + 1); if (y) add(k - X); if (y < Y - 1) add(k + X); }
    for (let k = 0; k < A; k++) if (!seen[k]) mask[o + k] = 1;
  }
}

// 6-connected components of mask voxels not yet labelled; labels continue from `next`
function components(mask, lab, [Z, Y, X], next) {
  const n = mask.length, par = new Int32Array(n).fill(-1);
  const find = (i) => { while (par[i] !== i) { par[i] = par[par[i]]; i = par[i]; } return i; };
  const uni = (a, b) => { a = find(a); b = find(b); if (a !== b) par[Math.max(a, b)] = Math.min(a, b); };
  for (let z = 0, i = 0; z < Z; z++) for (let y = 0; y < Y; y++) for (let x = 0; x < X; x++, i++) {
    if (!mask[i] || lab[i]) continue; par[i] = i;
    if (x && par[i - 1] >= 0) uni(i, i - 1); if (y && par[i - X] >= 0) uni(i, i - X); if (z && par[i - X * Y] >= 0) uni(i, i - X * Y);
  }
  const map = new Map();
  for (let i = 0; i < n; i++) if (par[i] >= 0) { const r = find(i); let l = map.get(r); if (l == null) { l = next++; map.set(r, l); } lab[i] = l; }
  return next;
}

function run(m) {
  const { shape, voxel, thr, split, dropEdge, extra } = m, [Z, Y, X] = shape, n = Z * Y * X;
  let { diameter, minVol } = m;
  const sm = smoothed(m).smooth;
  progress('Thresholding…');
  const mask = new Uint8Array(n); let fg = 0; for (let i = 0; i < n; i++) if (sm[i] > thr) { mask[i] = 1; fg++; }
  if (fg > 0.6 * n) throw new Error(`${Math.round((100 * fg) / n)}% of the image is above the threshold. Raise it, or check that the objects are bright on a dark background.`);
  if (m.fillHoles !== false) { progress('Filling holes…'); fillHolesXY(mask, shape); fg = 0; for (let i = 0; i < n; i++) fg += mask[i]; }
  let lab = new Int32Array(n), seeds = 0;
  if (split) {
    progress('Distance transform…');
    const d = edt(mask, shape, voxel);
    if (!(diameter > 0)) { // typical size: twice the deepest point (inscribed radius) of each blob, median weighted by blob volume
      progress('Estimating object size…');
      const tmp = new Int32Array(n), nc = components(mask, tmp, shape, 1) - 1, deep = new Float32Array(nc + 1), vol = new Float64Array(nc + 1);
      for (let i = 0; i < n; i++) { const c = tmp[i]; if (c) { vol[c]++; if (d[i] > deep[c]) deep[c] = d[i]; } }
      const r = []; for (let c = 1; c <= nc; c++) if (deep[c] > 0) r.push([deep[c], vol[c]]);
      r.sort((a, b) => a[0] - b[0]); const tot = r.reduce((a, b) => a + b[1], 0); let acc = 0, med = 1;
      for (const [v, w] of r) { acc += w; if (acc >= tot / 2) { med = v; break; } }
      diameter = 2 * med; m.autoDiam = diameter;
    }
    if (minVol == null) minVol = (4 / 3) * Math.PI * (diameter / 6) ** 3;
    // centres = h-maxima of the distance map: a peak is its own object only if it rises at least h above the
    // saddle joining it to a higher peak (persistence). Ridges in long objects and bumps on rough surfaces stay one.
    progress('Finding object centres…');
    const h = m.h ?? (m.hFrac ?? 0.12) * diameter, kept = [];
    let dmax = 0; for (let i = 0; i < n; i++) if (d[i] > dmax) dmax = d[i];
    const NL = 8192, cntL = new Int32Array(NL + 1), lv = (v) => NL - 1 - Math.min(NL - 1, Math.floor((v / (dmax || 1)) * (NL - 1)));
    for (let i = 0; i < n; i++) if (mask[i]) cntL[lv(d[i]) + 1]++;
    for (let l = 0; l < NL; l++) cntL[l + 1] += cntL[l];
    const order = new Int32Array(cntL[NL]); for (let i = 0; i < n; i++) if (mask[i]) order[cntL[lv(d[i])]++] = i; // deepest first
    const par = new Int32Array(n).fill(-1), peak = new Int32Array(n);
    const find = (i) => { while (par[i] !== i) { par[i] = par[par[i]]; i = par[i]; } return i; };
    const pushSeed = (i) => { const x = i % X, y = ((i / X) | 0) % Y, z = (i / (X * Y)) | 0; kept.push([d[i], z, y, x]); };
    for (const i of order) {
      par[i] = i; peak[i] = i;
      const x = i % X, y = ((i / X) | 0) % Y, z = (i / (X * Y)) | 0;
      const nb = [x > 0 ? i - 1 : -1, x < X - 1 ? i + 1 : -1, y > 0 ? i - X : -1, y < Y - 1 ? i + X : -1, z > 0 ? i - X * Y : -1, z < Z - 1 ? i + X * Y : -1];
      for (const j of nb) {
        if (j < 0 || par[j] < 0) continue;
        let a = find(i), b = find(j); if (a === b) continue;
        if (d[peak[a]] < d[peak[b]]) [a, b] = [b, a]; // a = higher peak, b = lower
        if (d[peak[b]] - d[i] >= h) pushSeed(peak[b]); // b was a real object: keep its centre
        par[b] = a;
      }
    }
    for (let i = 0; i < n; i++) if (par[i] === i) pushSeed(peak[i]); // highest peak of every blob
    seeds = kept.length;
    progress(`Splitting around ${seeds} centres…`);
    // watershed: grow every centre outward through the mask, deepest (most interior) voxels first
    const L = 2048;
    const buckets = Array.from({ length: L }, () => []), lev = (v) => Math.min(L - 1, Math.floor((v / (dmax || 1)) * (L - 1)));
    kept.forEach((c, k) => { const i = (c[1] * Y + c[2]) * X + c[3]; lab[i] = k + 1; buckets[lev(c[0])].push(i); });
    for (let l = L - 1; l >= 0; l--) {
      const b = buckets[l];
      while (b.length) {
        const i = b.pop(), x = i % X, y = ((i / X) | 0) % Y, z = (i / (X * Y)) | 0, id = lab[i];
        const nb = [x > 0 ? i - 1 : -1, x < X - 1 ? i + 1 : -1, y > 0 ? i - X : -1, y < Y - 1 ? i + X : -1, z > 0 ? i - X * Y : -1, z < Z - 1 ? i + X * Y : -1];
        for (const j of nb) { if (j < 0 || !mask[j] || lab[j]) continue; lab[j] = id; buckets[Math.min(l, lev(d[j]))].push(j); }
      }
    }
    progress('Labelling the rest…');
    components(mask, lab, shape, seeds + 1); // thin pieces too small to hold a centre
  } else { progress('Finding objects…'); components(mask, lab, shape, 1); if (minVol == null) minVol = 0; }

  const { objs, mesh } = measure(lab, m, minVol, dropEdge);
  post('done', { labels: lab, objs, seeds, thr, fg, mesh, diameter: split ? diameter : null, minVol }, [lab.buffer, mesh.pos.buffer, mesh.idx.buffer, mesh.oid.buffer]);
}

// labels supplied by the caller (a dataset's own segmentation): measure and mesh every label, keep them all
const MAX_SURF = 20000; // more segments than this in view: labels on the slices only
function imported(m) {
  const { objs, mesh } = measure(m.labels, m, 0, false, true);
  post('done', { labels: m.labels, objs, mesh, imported: true }, [m.labels.buffer, mesh.pos.buffer, mesh.idx.buffer, mesh.oid.buffer]);
}

// per-object measurements from the raw voxels, ids renumbered 1..n (o.src = the id before), then surfaces
function measure(lab, m, minVol, dropEdge, multi = false) {
  const { shape, voxel, extra } = m, [Z, Y, X] = shape, n = Z * Y * X;
  // measure every object from the raw voxels
  progress('Measuring…');
  let maxId = 0; for (let i = 0; i < n; i++) if (lab[i] > maxId) maxId = lab[i];
  const cnt = new Float64Array(maxId + 1), cz = new Float64Array(maxId + 1), cy = new Float64Array(maxId + 1), cx = new Float64Array(maxId + 1);
  const bb = new Int32Array((maxId + 1) * 6); for (let k = 0; k <= maxId; k++) { bb.set([Z, Y, X, -1, -1, -1], 6 * k); }
  const edge = new Uint8Array(maxId + 1), chans = [m.raw, ...(extra || [])], sums = chans.map(() => new Float64Array(maxId + 1)), maxs = chans.map(() => new Float64Array(maxId + 1).fill(-Infinity));
  for (let z = 0, i = 0; z < Z; z++) for (let y = 0; y < Y; y++) for (let x = 0; x < X; x++, i++) {
    const id = lab[i]; if (!id) continue;
    cnt[id]++; cz[id] += z; cy[id] += y; cx[id] += x; const o = 6 * id;
    if (z < bb[o]) bb[o] = z; if (y < bb[o + 1]) bb[o + 1] = y; if (x < bb[o + 2]) bb[o + 2] = x; if (z > bb[o + 3]) bb[o + 3] = z; if (y > bb[o + 4]) bb[o + 4] = y; if (x > bb[o + 5]) bb[o + 5] = x;
    if (x === 0 || y === 0 || x === X - 1 || y === Y - 1 || (Z > 1 && (z === 0 || z === Z - 1))) edge[id] = 1;
    for (let c = 0; c < chans.length; c++) { const v = chans[c][i]; sums[c][id] += v; if (v > maxs[c][id]) maxs[c][id] = v; }
  }
  const vv = voxel[0] * voxel[1] * voxel[2], keep = new Int32Array(maxId + 1); let next = 0;
  const objs = [];
  for (let id = 1; id <= maxId; id++) {
    if (!cnt[id] || cnt[id] * vv < minVol || (dropEdge && edge[id])) continue;
    keep[id] = ++next; const o = 6 * id;
    objs.push({ id: next, src: id, voxels: cnt[id], volume: cnt[id] * vv, centroid: [cz[id] / cnt[id], cy[id] / cnt[id], cx[id] / cnt[id]],
      bbox: [bb[o], bb[o + 1], bb[o + 2], bb[o + 3], bb[o + 4], bb[o + 5]], edge: !!edge[id],
      mean: sums.map((s) => s[id] / cnt[id]), sum: sums.map((s) => s[id]), max: maxs.map((s) => s[id]) });
  }
  for (let i = 0; i < n; i++) lab[i] = keep[lab[i]];
  // nearest neighbour distance between centroids (µm)
  const P = multi ? [] : objs.map((o) => o.centroid.map((v, k) => v * voxel[k])); // not for dense segmentations (not shown, and O(n²))
  for (let a = 0; a < P.length; a++) { let best = Infinity; for (let b = 0; b < P.length; b++) if (a !== b) { const d = (P[a][0] - P[b][0]) ** 2 + (P[a][1] - P[b][1]) ** 2 + (P[a][2] - P[b][2]) ** 2; if (d < best) best = d; } objs[a].nn = Math.sqrt(best); }

  progress(`Building surfaces for ${objs.length} objects…`);
  if (multi && objs.length > MAX_SURF) { progress(''); return { objs, mesh: { pos: new Float32Array(0), idx: new Uint32Array(0), oid: new Float32Array(0), triangles: 0, skipped: true } }; }
  return { objs, mesh: (multi ? meshesAll : meshes)(lab, shape, voxel, objs) };
}

// naive surface nets per object (on its own bounding box), lightly smoothed; area summed in µm²
function meshes(lab, [Z, Y, X], voxel, objs) {
  const P = [], I = [], O = []; let nv = 0, total = 0;
  for (const o of objs) {
    const [z0, y0, x0, z1, y1, x1] = o.bbox, oz = z0 - 1, oy = y0 - 1, ox = x0 - 1, nz = z1 - z0 + 3, ny = y1 - y0 + 3, nx = x1 - x0 + 3;
    const inside = (z, y, x) => { const gz = z + oz, gy = y + oy, gx = x + ox; return gz >= 0 && gy >= 0 && gx >= 0 && gz < Z && gy < Y && gx < X && lab[(gz * Y + gy) * X + gx] === o.id ? 1 : 0; };
    const grid = new Uint8Array(nz * ny * nx); for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) grid[(z * ny + y) * nx + x] = inside(z, y, x);
    const g = (z, y, x) => grid[(z * ny + y) * nx + x];
    // a vertex in every cell (between 8 voxel centres) the surface passes through
    const cz = nz - 1, cy = ny - 1, cx = nx - 1, vid = new Int32Array(cz * cy * cx).fill(-1), vp = [];
    for (let z = 0; z < cz; z++) for (let y = 0; y < cy; y++) for (let x = 0; x < cx; x++) {
      let s = 0, k = 0, ax = 0, ay = 0, az = 0;
      for (let c = 0; c < 8; c++) s += g(z + (c >> 2), y + ((c >> 1) & 1), x + (c & 1));
      if (s === 0 || s === 8) continue;
      for (let c = 0; c < 8; c++) for (const d of [1, 2, 4]) { if (c & d) continue; const c2 = c | d; const v1 = g(z + (c >> 2), y + ((c >> 1) & 1), x + (c & 1)), v2 = g(z + (c2 >> 2), y + ((c2 >> 1) & 1), x + (c2 & 1)); if (v1 !== v2) { az += (c >> 2) + (c2 >> 2); ay += ((c >> 1) & 1) + ((c2 >> 1) & 1); ax += (c & 1) + (c2 & 1); k += 2; } }
      vid[(z * cy + y) * cx + x] = vp.length / 3; vp.push(z + az / k, y + ay / k, x + ax / k);
    }
    const tri = [], cell = (z, y, x) => (z < 0 || y < 0 || x < 0 || z >= cz || y >= cy || x >= cx ? -1 : vid[(z * cy + y) * cx + x]);
    // a quad across every voxel edge where inside meets outside (axes 0 = z, 1 = y, 2 = x)
    for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
      const a = g(z, y, x), p = [z, y, x];
      for (let d = 0; d < 3; d++) {
        const q = [...p]; q[d]++; if (q[0] >= nz || q[1] >= ny || q[2] >= nx) continue;
        const b = g(...q); if (a === b) continue;
        const u = (d + 1) % 3, w = (d + 2) % 3, c0 = [...p], c1 = [...p], c2 = [...p], c3 = [...p]; c1[u]--; c2[u]--; c2[w]--; c3[w]--;
        const v = [c0, c1, c2, c3].map((c) => cell(...c)); if (v.some((t) => t < 0)) continue;
        if (a) tri.push(v[0], v[1], v[2], v[0], v[2], v[3]); else tri.push(v[0], v[2], v[1], v[0], v[3], v[2]);
      }
    }
    // smooth (Laplacian, 3 passes) so the surface is not blocky
    const nvo = vp.length / 3, nbr = Array.from({ length: nvo }, () => new Set());
    for (let t = 0; t < tri.length; t += 3) for (let e = 0; e < 3; e++) { const a = tri[t + e], b = tri[t + ((e + 1) % 3)]; nbr[a].add(b); nbr[b].add(a); }
    let pos = Float64Array.from(vp);
    for (let it = 0; it < 3; it++) { const np = Float64Array.from(pos); for (let i = 0; i < nvo; i++) { if (!nbr[i].size) continue; let s0 = 0, s1 = 0, s2 = 0; for (const j of nbr[i]) { s0 += pos[3 * j]; s1 += pos[3 * j + 1]; s2 += pos[3 * j + 2]; } const k = nbr[i].size; np[3 * i] = 0.5 * pos[3 * i] + 0.5 * (s0 / k); np[3 * i + 1] = 0.5 * pos[3 * i + 1] + 0.5 * (s1 / k); np[3 * i + 2] = 0.5 * pos[3 * i + 2] + 0.5 * (s2 / k); } pos = np; }
    // area in µm² (positions are voxel-centre coordinates, offset into the full volume)
    let area = 0, mvol = 0;
    for (let t = 0; t < tri.length; t += 3) {
      const A = tri[t] * 3, B = tri[t + 1] * 3, C = tri[t + 2] * 3;
      const u = [0, 1, 2].map((k) => (pos[B + k] - pos[A + k]) * voxel[k]), v = [0, 1, 2].map((k) => (pos[C + k] - pos[A + k]) * voxel[k]);
      area += 0.5 * Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]);
      const a0 = [0, 1, 2].map((k) => pos[A + k] * voxel[k]); // enclosed volume by the divergence theorem (signed tetrahedra from the origin)
      mvol += (a0[0] * (u[1] * v[2] - u[2] * v[1]) + a0[1] * (u[2] * v[0] - u[0] * v[2]) + a0[2] * (u[0] * v[1] - u[1] * v[0])) / 6;
    }
    o.area = area; o.meshVol = Math.abs(mvol);
    for (let i = 0; i < nvo; i++) { P.push(pos[3 * i] + oz, pos[3 * i + 1] + oy, pos[3 * i + 2] + ox); O.push(o.id); } // voxel-index coordinates [z, y, x]
    for (const t of tri) I.push(t + nv);
    nv += nvo; total += tri.length / 3;
  }
  return { pos: Float32Array.from(P), idx: Uint32Array.from(I), oid: Float32Array.from(O), triangles: total };
}

// The same surfaces for many touching objects in one pass (dense EM segmentations, where neurites span the whole box
// and a pass per object would be too slow). Cells sit between 8 voxel centres; outside the box counts as background,
// so objects cut by the box are closed there. Each object present in a cell gets its own vertex in that cell.
function meshesAll(lab, [Z, Y, X], voxel, objs) {
  const at = (z, y, x) => (z < 0 || y < 0 || x < 0 || z >= Z || y >= Y || x >= X ? 0 : lab[(z * Y + y) * X + x]);
  const CZ = Z + 1, CY = Y + 1, CX = X + 1, first = new Int32Array(CZ * CY * CX), count = new Uint8Array(CZ * CY * CX);
  let vp = new Float32Array(1 << 20), vl = new Int32Array(1 << 18), nv = 0;
  const grow = () => { const a = new Float32Array(vp.length * 2); a.set(vp); vp = a; const b = new Int32Array(vl.length * 2); b.set(vl); vl = b; };
  const l = new Int32Array(8), seen = new Int32Array(8);
  for (let cz = 0, ci = 0; cz < CZ; cz++) for (let cy = 0; cy < CY; cy++) for (let cx = 0; cx < CX; cx++, ci++) {
    let same = true;
    for (let c = 0; c < 8; c++) { l[c] = at(cz - 1 + (c >> 2), cy - 1 + ((c >> 1) & 1), cx - 1 + (c & 1)); if (l[c] !== l[0]) same = false; }
    first[ci] = nv; if (same) continue;
    let ns = 0;
    for (let c = 0; c < 8; c++) {
      const L = l[c]; if (!L) continue; let dup = false; for (let j = 0; j < ns; j++) if (seen[j] === L) dup = true; if (dup) continue; seen[ns++] = L;
      let k = 0, az = 0, ay = 0, ax = 0;
      for (let a = 0; a < 8; a++) for (let d = 1; d <= 4; d <<= 1) { if (a & d) continue; const b = a | d; if ((l[a] === L) !== (l[b] === L)) { az += (a >> 2) + (b >> 2); ay += ((a >> 1) & 1) + ((b >> 1) & 1); ax += (a & 1) + (b & 1); k += 2; } }
      if (3 * nv + 3 > vp.length || nv + 1 > vl.length) grow();
      vp[3 * nv] = cz - 1 + az / k; vp[3 * nv + 1] = cy - 1 + ay / k; vp[3 * nv + 2] = cx - 1 + ax / k; vl[nv] = L; nv++;
    }
    count[ci] = ns;
  }
  const vert = (cz, cy, cx, L) => { const ci = (cz * CY + cy) * CX + cx, f = first[ci]; for (let j = f; j < f + count[ci]; j++) if (vl[j] === L) return j; return -1; };
  let tri = new Uint32Array(1 << 20), nt = 0; const put = (a, b, c) => { if (nt + 3 > tri.length) { const t = new Uint32Array(tri.length * 2); t.set(tri); tri = t; } tri[nt++] = a; tri[nt++] = b; tri[nt++] = c; };
  const quad = (L, p, d, fwd) => { // the 4 cells around the voxel edge from p along axis d, in cell coordinates (+1)
    const u = (d + 1) % 3, w = (d + 2) % 3, c0 = [p[0] + 1, p[1] + 1, p[2] + 1], c1 = [...c0], c2 = [...c0], c3 = [...c0]; c1[u]--; c2[u]--; c2[w]--; c3[w]--;
    const v0 = vert(c0[0], c0[1], c0[2], L), v1 = vert(c1[0], c1[1], c1[2], L), v2 = vert(c2[0], c2[1], c2[2], L), v3 = vert(c3[0], c3[1], c3[2], L);
    if (v0 < 0 || v1 < 0 || v2 < 0 || v3 < 0) return;
    if (fwd) { put(v0, v1, v2); put(v0, v2, v3); } else { put(v0, v2, v1); put(v0, v3, v2); }
  };
  const N = [Z, Y, X], p = [0, 0, 0];
  for (let d = 0; d < 3; d++) {
    const u = (d + 1) % 3, w = (d + 2) % 3;
    for (let i = -1; i < N[d]; i++) for (let j = 0; j < N[u]; j++) for (let k = 0; k < N[w]; k++) {
      p[d] = i; p[u] = j; p[w] = k; const a = at(p[0], p[1], p[2]); p[d] = i + 1; const b = at(p[0], p[1], p[2]); p[d] = i;
      if (a === b) continue;
      if (a) quad(a, p, d, true); if (b) quad(b, p, d, false);
    }
  }
  // smooth (Laplacian, 3 passes, neighbours along triangle edges)
  let pos = vp.subarray(0, 3 * nv); const acc = new Float64Array(3 * nv), deg = new Float64Array(nv);
  for (let it = 0; it < 3; it++) {
    acc.fill(0); deg.fill(0);
    for (let t = 0; t < nt; t += 3) for (let e = 0; e < 3; e++) { const a = tri[t + e], b = tri[t + ((e + 1) % 3)]; for (let q = 0; q < 3; q++) { acc[3 * a + q] += pos[3 * b + q]; acc[3 * b + q] += pos[3 * a + q]; } deg[a]++; deg[b]++; }
    const np = new Float32Array(3 * nv); for (let i = 0; i < nv; i++) for (let q = 0; q < 3; q++) np[3 * i + q] = deg[i] ? 0.5 * pos[3 * i + q] + (0.5 * acc[3 * i + q]) / deg[i] : pos[3 * i + q];
    pos = np;
  }
  // area and enclosed volume per object (µm), triangles grouped by object
  const maxId = objs.length, area = new Float64Array(maxId + 1), mvol = new Float64Array(maxId + 1), tcount = new Int32Array(maxId + 2);
  for (let t = 0; t < nt; t += 3) {
    const A = tri[t] * 3, B = tri[t + 1] * 3, C = tri[t + 2] * 3, id = vl[tri[t]];
    const u0 = (pos[B] - pos[A]) * voxel[0], u1 = (pos[B + 1] - pos[A + 1]) * voxel[1], u2 = (pos[B + 2] - pos[A + 2]) * voxel[2];
    const v0 = (pos[C] - pos[A]) * voxel[0], v1 = (pos[C + 1] - pos[A + 1]) * voxel[1], v2 = (pos[C + 2] - pos[A + 2]) * voxel[2];
    const n0 = u1 * v2 - u2 * v1, n1 = u2 * v0 - u0 * v2, n2 = u0 * v1 - u1 * v0;
    area[id] += 0.5 * Math.hypot(n0, n1, n2); mvol[id] += (pos[A] * voxel[0] * n0 + pos[A + 1] * voxel[1] * n1 + pos[A + 2] * voxel[2] * n2) / 6; tcount[id + 1] += 3;
  }
  for (const o of objs) { o.area = area[o.id]; o.meshVol = Math.abs(mvol[o.id]); }
  for (let i = 1; i < tcount.length; i++) tcount[i] += tcount[i - 1];
  const idx = new Uint32Array(nt), fill = tcount.slice(); for (let t = 0; t < nt; t += 3) { const id = vl[tri[t]], o = fill[id]; idx[o] = tri[t]; idx[o + 1] = tri[t + 1]; idx[o + 2] = tri[t + 2]; fill[id] += 3; }
  const oid = new Float32Array(nv); for (let i = 0; i < nv; i++) oid[i] = vl[i];
  return { pos: Float32Array.from(pos), idx, oid, triangles: nt / 3 };
}
