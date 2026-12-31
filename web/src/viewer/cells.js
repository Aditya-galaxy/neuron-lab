// Finding and fixing errors in a 3D label image: pure functions on arrays, shared by the page, the worker and the
// tests (checks/cells.mjs). Volumes are [z][y][x] in one array, 0 = background; voxel = [z, y, x] in µm (or file units).
// Each cell is handled on its own bounding box, so an edit costs the size of the cell, not of the image.

const N6 = [[-1, 0, 0], [1, 0, 0], [0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1]];
export const CLEAR = 4; // the edge of a cell is clear when the cell stands out this many times the spread of its surroundings (contrast in fitOutline)
const SAME = 0.55; // an outline is listed when it shares less than this with the edge seen in the image
export const H_FRAC = 0.12; // a peak of the distance map is its own cell if it rises this share of the typical size above the saddle (as in Reconstruct)
const PART = 0.1; // a second centre with less of the cell than this is a lump on the outline, not a second cell (in nine test images: under 2%, or over 15%)

/** Exact Euclidean distance to the background in µm (Felzenszwalb & Huttenlocher), anisotropic. Outside the box is not background. */
export function edt(mask, [Z, Y, X], voxel) {
  const n = mask.length, d = new Float32Array(n), INF = 1e20; for (let i = 0; i < n; i++) d[i] = mask[i] ? INF : 0;
  const pass = (len, stride, count, base, sp) => {
    const f = new Float64Array(len), v = new Int32Array(len), zz = new Float64Array(len + 1), w2 = sp * sp;
    for (let c = 0; c < count; c++) {
      const b = base(c); for (let i = 0; i < len; i++) f[i] = d[b + i * stride];
      let k = 0; v[0] = 0; zz[0] = -INF; zz[1] = INF;
      for (let q = 1; q < len; q++) { let s; do { const p = v[k]; s = (f[q] + w2 * q * q - (f[p] + w2 * p * p)) / (2 * w2 * (q - p)); if (s <= zz[k]) k--; else break; } while (k >= 0); k++; v[k] = q; zz[k] = s; zz[k + 1] = INF; }
      k = 0; for (let q = 0; q < len; q++) { while (zz[k + 1] < q) k++; const p = v[k]; d[b + q * stride] = w2 * (q - p) ** 2 + f[p]; }
    }
  };
  pass(X, 1, Z * Y, (c) => c * X, voxel[2]);
  pass(Y, X, Z * X, (c) => ((c / X) | 0) * Y * X + (c % X), voxel[1]);
  if (Z > 1) pass(Z, Y * X, Y * X, (c) => c, voxel[0]);
  for (let i = 0; i < n; i++) d[i] = Math.sqrt(d[i]);
  return d;
}

/** The cell on its own box with one empty voxel around it. off = voxel [z,y,x] of the box corner in the image. */
export function cut(lab, [Z, Y, X], id, bbox) {
  const off = [bbox[0] - 1, bbox[1] - 1, bbox[2] - 1], dim = [bbox[3] - bbox[0] + 3, bbox[4] - bbox[1] + 3, bbox[5] - bbox[2] + 3], [dz, dy, dx] = dim, mask = new Uint8Array(dz * dy * dx); let n = 0;
  for (let z = bbox[0]; z <= bbox[3]; z++) for (let y = bbox[1]; y <= bbox[4]; y++) {
    let a = (z * Y + y) * X + bbox[2], b = ((z - off[0]) * dy + (y - off[1])) * dx + 1;
    for (let x = bbox[2]; x <= bbox[5]; x++, a++, b++) if (lab[a] === id) { mask[b] = 1; n++; }
  }
  return { mask, dim, off, n };
}
const toImage = ({ dim: [, dy, dx], off }, [, Y, X], i) => ((((i / (dy * dx)) | 0) + off[0]) * Y + (((i / dx) | 0) % dy) + off[1]) * X + (i % dx) + off[2];

/** A mask that only says "cell" or "not a cell": number its separate pieces (sides touching) 1, 2, … in the order met. Specks under 1% of the
 *  typical piece (the one that holds the middle voxel when pieces are sorted by size) are left out: { labels, n, specks }. */
export function numberPieces(mask, [Z, Y, X]) {
  let R = 0; for (let i = 0; i < mask.length; i++) if (mask[i] && (i % X === 0 || !mask[i - 1])) R++;
  const from = new Int32Array(R), to = new Int32Array(R), row = new Int32Array(Z * Y + 1), up = Int32Array.from({ length: R }, (_, k) => k), size = new Float64Array(R); let r = 0; // runs along x, joined where they overlap in the row or slice before
  const root = (k) => { while (up[k] !== k) k = up[k] = up[up[k]]; return k; }, join = (a, b) => { a = root(a); b = root(b); if (a < b) up[b] = a; else up[a] = b; };
  const meet = (p, a, b) => { let q = row[p]; const e = row[p + 1]; for (let k = a; k < b; k++) { while (q < e && to[q] <= from[k]) q++; for (let m = q; m < e && from[m] < to[k]; m++) join(k, m); } };
  for (let z = 0, i = 0; z < Z; z++) for (let y = 0; y < Y; y++) {
    const w = z * Y + y; row[w] = r; for (let x = 0; x < X;) { if (!mask[i + x]) { x++; continue; } from[r] = x; while (x < X && mask[i + x]) x++; to[r++] = x; } i += X; row[w + 1] = r;
    if (y) meet(w - 1, row[w], r); if (z) meet(w - Y, row[w], r);
  }
  let all = 0; for (let k = 0; k < R; k++) { size[root(k)] += to[k] - from[k]; all += to[k] - from[k]; }
  const big = size.filter((v) => v > 0).sort(); let half = 0, k = big.length; while (k && half < all / 2) half += big[--k]; const least = 0.01 * (big[k] ?? 0);
  const labels = new Int32Array(mask.length), id = new Int32Array(R); let n = 0, specks = 0;
  for (let w = 0; w < Z * Y; w++) for (let q = row[w]; q < row[w + 1]; q++) { const t = root(q); if (!id[t]) { if (size[t] < least) { id[t] = -1; specks++; } else id[t] = ++n; } if (id[t] > 0) labels.fill(id[t], w * X + from[q], w * X + to[q]); }
  return { labels, n, specks };
}

/** Separate pieces (corner contact counts as joined), largest first: { n, part (1..n per voxel) } */
export function pieces(mask, [dz, dy, dx]) {
  const part = new Int32Array(mask.length), st = [], size = [0]; let n = 0;
  for (let s = 0; s < mask.length; s++) {
    if (!mask[s] || part[s]) continue; part[s] = ++n; size[n] = 0; st.push(s);
    while (st.length) { // the box has an empty rim, so neighbours never leave it
      const i = st.pop(); size[n]++;
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) { const j = i + (a * dy + b) * dx + c; if (mask[j] && !part[j]) { part[j] = n; st.push(j); } }
    }
  }
  const order = Array.from({ length: n }, (_, k) => k + 1).sort((a, b) => size[b] - size[a]), to = new Int32Array(n + 1); order.forEach((o, k) => (to[o] = k + 1));
  for (let i = 0; i < part.length; i++) part[i] = to[part[i]];
  return { n, part, size: order.map((o) => size[o]) };
}

/** Centres of the cell: peaks of the distance map with how far each rises above the saddle to a higher one. Most distinct first. */
export function peaks(d, mask, [, dy, dx]) {
  const vox = []; for (let i = 0; i < mask.length; i++) if (mask[i]) vox.push(i);
  const order = Uint32Array.from(vox).sort((a, b) => d[b] - d[a] || a - b), par = new Int32Array(mask.length).fill(-1), top = new Int32Array(mask.length), out = [];
  const find = (i) => { while (par[i] !== i) { par[i] = par[par[i]]; i = par[i]; } return i; }, nb = [1, -1, dx, -dx, dy * dx, -dy * dx];
  for (const i of order) {
    par[i] = i; top[i] = i;
    for (const s of nb) { const j = i + s; if (par[j] < 0) continue; let a = find(i), b = find(j); if (a === b) continue; if (d[top[a]] < d[top[b]]) [a, b] = [b, a]; const h = d[top[b]]; if (h > d[i]) out.push({ i: top[b], r: h, rise: h - d[i], neck: d[i] / h }); par[b] = a; }
  }
  for (const i of order) if (par[i] === i) out.push({ i: top[i], r: d[top[i]], rise: Infinity, neck: 0 });
  return out.sort((a, b) => b.rise - a.rise || b.r - a.r);
}

/** Grow seeds (indices into the box) through the mask, deepest voxels first: part 1..k per voxel; unreachable voxels stay 0. */
export function grow(d, mask, [, dy, dx], seeds) {
  let dm = 0; for (const v of d) if (v > dm && v < 1e9) dm = v;
  const L = 512, bk = Array.from({ length: L }, () => []), lev = (v) => Math.min(L - 1, Math.floor((v / (dm || 1)) * (L - 1))), part = new Int32Array(mask.length), nb = [1, -1, dx, -dx, dy * dx, -dy * dx];
  seeds.forEach((s, k) => { if (!part[s]) { part[s] = k + 1; bk[lev(d[s])].push(s); } });
  for (let l = L - 1; l >= 0; l--) { let q = bk[l]; while (q.length) { bk[l] = []; for (const i of q) for (const s of nb) { const j = i + s; if (mask[j] && !part[j]) { part[j] = part[i]; bk[Math.min(l, lev(d[j]))].push(j); } } q = bk[l]; } } // ring by ring, so equal depths share fairly
  return part;
}

/** The most distinct second centre that holds a real share of the cell; if none does, the most distinct one with its small share. */
function partner(d, mask, dim, pk, ok = () => true) {
  let n = 0, first = null; for (const v of mask) n += v;
  for (const p of pk.slice(1, 6)) { if (!ok(p)) continue; const g = grow(d, mask, dim, [pk[0].i, p.i]); let k = 0; for (const v of g) if (v === 2) k++; const q = { ...p, share: Math.min(k, n - k) / n }; if (q.share >= PART) return first ? { ...q, first: first.share } : q; first ??= q; }
  return first;
}
const at = (c, i) => { const [, dy, dx] = c.dim; return [(i / (dy * dx)) | 0, ((i / dx) | 0) % dy, i % dx]; };
/** Split a cell. seeds = image voxels [z,y,x] (one per part), or none: separate pieces, else its two most distinct centres,
 *  else two halves across its long axis. Returns { how, parts: [[image index…], …] } largest first, or null if it cannot be split. */
export function split(lab, shape, voxel, id, bbox, seeds = null) {
  const c = cut(lab, shape, id, bbox); if (c.n < 2) return null; let part, how;
  const pc = pieces(c.mask, c.dim);
  if (!seeds && pc.n > 1) { part = pc.part; how = 'pieces'; }
  else {
    const d = edt(c.mask, c.dim, voxel); let s;
    if (seeds) {
      how = 'points';
      s = seeds.map((p) => { let best = -1, bd = Infinity; for (let i = 0; i < c.mask.length; i++) if (c.mask[i]) { const q = at(c, i), e = q.reduce((a, v, k) => a + ((v + c.off[k] - p[k]) * voxel[k]) ** 2, 0); if (e < bd) { bd = e; best = i; } } return best; });
      if (new Set(s).size < 2) return null;
      const up = s.map((i) => climb(d, i, c.dim)); // a click beside the centre means that centre
      if (new Set(up).size === s.length) s = up; else { part = nearest(c, voxel, s); } // two points on one hump: divide by distance
    } else {
      const pk = peaks(d, c.mask, c.dim), two = partner(d, c.mask, c.dim, pk, (p) => p.neck < 0.95);
      if (two?.share >= PART) { how = 'centres'; s = [pk[0].i, two.i]; } // never cut off a mere speck
      else { how = 'halves'; part = halves(c, voxel); }
    }
    if (how !== 'halves') {
      part ??= grow(d, c.mask, c.dim, s);
      if (part.some((v, i) => !v && c.mask[i])) { const q = nearest(c, voxel, s); part.forEach((v, i) => { if (!v && q[i]) part[i] = q[i]; }); } // loose crumbs go to the nearest seed
    }
  }
  const parts = []; for (let i = 0; i < part.length; i++) if (part[i]) (parts[part[i] - 1] ??= []).push(toImage(c, shape, i));
  const ok = parts.filter(Boolean).sort((a, b) => b.length - a.length); return ok.length > 1 ? { how, parts: ok } : null;
}
const climb = (d, i, [, dy, dx]) => { for (;;) { let b = i; for (let a = -1; a <= 1; a++) for (let e = -1; e <= 1; e++) for (let f = -1; f <= 1; f++) { const j = i + (a * dy + e) * dx + f; if (d[j] > d[b]) b = j; } if (b === i) return i; i = b; } };
const nearest = (c, voxel, seeds) => { const S = seeds.map((s) => at(c, s)), part = new Int32Array(c.mask.length); for (let i = 0; i < part.length; i++) if (c.mask[i]) { const q = at(c, i); let bd = Infinity; S.forEach((o, j) => { const e = q.reduce((a, v, m) => a + ((v - o[m]) * voxel[m]) ** 2, 0); if (e < bd) { bd = e; part[i] = j + 1; } }); } return part; };
function halves(c, voxel) { // plane through the centre, across the longest direction (power iteration on the covariance)
  const m = [0, 0, 0], C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], P = []; for (let i = 0; i < c.mask.length; i++) if (c.mask[i]) { const q = at(c, i).map((v, k) => v * voxel[k]); P.push([i, q]); q.forEach((v, k) => (m[k] += v)); }
  m.forEach((_, k) => (m[k] /= P.length)); for (const [, q] of P) for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) C[a][b] += (q[a] - m[a]) * (q[b] - m[b]);
  let v = [0.51, 0.62, 0.59]; for (let t = 0; t < 60; t++) { const w = C.map((r) => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]), l = Math.hypot(...w) || 1; v = w.map((x) => x / l); }
  const part = new Int32Array(c.mask.length); for (const [i, q] of P) part[i] = q.reduce((a, x, k) => a + (x - m[k]) * v[k], 0) > 0 ? 1 : 2; return part;
}

/** Slices (along z) with none of the cell between slices that have some: voxels that fill them, by shape-based interpolation. */
export function fillBetween(lab, shape, voxel, id, bbox) {
  const c = cut(lab, shape, id, bbox), [dz, dy, dx] = c.dim, A = dy * dx, have = [], out = [];
  for (let z = 0; z < dz; z++) { const m = c.mask.subarray(z * A, (z + 1) * A); if (m.some((v) => v)) have.push(z); }
  const info = (z) => { const m = c.mask.slice(z * A, (z + 1) * A), inv = m.map((v) => 1 - v), a = edt(m, [1, dy, dx], voxel), b = edt(inv, [1, dy, dx], voxel); let n = 0, cy = 0, cx = 0; m.forEach((v, i) => { if (v) { n++; cy += (i / dx) | 0; cx += i % dx; } }); return { d: a.map((v, i) => v - b[i]), cy: cy / n, cx: cx / n }; };
  for (let k = 1; k < have.length; k++) {
    const z0 = have[k - 1], z1 = have[k]; if (z1 - z0 < 2) continue; const a = info(z0), b = info(z1), val = (s, y, x) => { y = Math.round(y); x = Math.round(x); return y < 0 || x < 0 || y >= dy || x >= dx ? -1e9 : s.d[y * dx + x]; };
    for (let z = z0 + 1; z < z1; z++) { const t = (z - z0) / (z1 - z0), my = a.cy + (b.cy - a.cy) * t, mx = a.cx + (b.cx - a.cx) * t; // both outlines slid onto the line between their centres
      for (let y = 1; y < dy - 1; y++) for (let x = 1; x < dx - 1; x++) if ((1 - t) * val(a, y - my + a.cy, x - mx + a.cx) + t * val(b, y - my + b.cy, x - mx + b.cx) > 0) out.push(toImage(c, shape, z * A + y * dx + x)); }
  }
  return out;
}

/** Voxels of a round brush at p: a disc in the slice (axis = 0 z, 1 y, 2 x) or a ball when axis is null. r in µm. */
export function brush([Z, Y, X], voxel, p, r, axis = null) {
  const n = [Z, Y, X], R = voxel.map((v, k) => (k === axis ? 0 : Math.floor(r / v))), out = [];
  for (let a = -R[0]; a <= R[0]; a++) for (let b = -R[1]; b <= R[1]; b++) for (let c = -R[2]; c <= R[2]; c++) {
    if ((a * voxel[0]) ** 2 + (b * voxel[1]) ** 2 + (c * voxel[2]) ** 2 > r * r) continue; const q = [p[0] + a, p[1] + b, p[2] + c];
    if (q.every((v, k) => v >= 0 && v < n[k])) out.push((q[0] * Y + q[1]) * X + q[2]);
  }
  return out;
}

/** Everything measured on one cell, from the voxels inside box `bb` (null if none are left). Same definitions as the worker's table. */
export function measureCell(lab, chans, [Z, Y, X], voxel, id, bb) {
  let n = 0; const c = [0, 0, 0], b = [Z, Y, X, -1, -1, -1], sum = chans.map(() => 0), max = chans.map(() => -Infinity); let edge = false;
  for (let z = bb[0]; z <= bb[3]; z++) for (let y = bb[1]; y <= bb[4]; y++) for (let x = bb[2], i = (z * Y + y) * X + x; x <= bb[5]; x++, i++) {
    if (lab[i] !== id) continue; n++; c[0] += z; c[1] += y; c[2] += x;
    if (z < b[0]) b[0] = z; if (y < b[1]) b[1] = y; if (x < b[2]) b[2] = x; if (z > b[3]) b[3] = z; if (y > b[4]) b[4] = y; if (x > b[5]) b[5] = x;
    if (x === 0 || y === 0 || x === X - 1 || y === Y - 1 || (Z > 1 && (z === 0 || z === Z - 1))) edge = true;
    for (let k = 0; k < chans.length; k++) { const v = chans[k][i]; sum[k] += v; if (v > max[k]) max[k] = v; }
  }
  return n ? { id, voxels: n, volume: n * voxel[0] * voxel[1] * voxel[2], centroid: c.map((v) => v / n), bbox: b, edge, mean: sum.map((s) => s / n), sum, max } : null;
}

/** Shape facts used to judge one cell. */
export function facts(lab, raw, shape, voxel, o) {
  const [Z, Y, X] = shape, c = cut(lab, shape, o.id, o.bbox), pc = pieces(c.mask, c.dim), d = edt(c.mask, c.dim, voxel), pk = peaks(d, c.mask, c.dim), two = partner(d, c.mask, c.dim, pk, (p) => p.rise >= 0.05 * pk[0].r), n = [Z, Y, X], st = [Y * X, X, 1];
  const fa = [voxel[1] * voxel[2], voxel[0] * voxel[2], voxel[0] * voxel[1]], touch = new Map(); let area = 0, sh = 0, ns = 0;
  for (let k = 0; k < c.mask.length; k++) {
    if (!c.mask[k]) continue; const i = toImage(c, shape, k), p = at(c, k).map((v, a) => v + c.off[a]);
    for (const s of N6) {
      const a = s[0] ? 0 : s[1] ? 1 : 2, e = s[a], q = p[a] + e; if (q < 0 || q >= n[a]) continue; const j = i + e * st[a], l = lab[j]; if (l === o.id) continue;
      area += fa[a]; if (l) touch.set(l, (touch.get(l) || 0) + fa[a]);
      else { const q2 = q + e; if (q2 >= 0 && q2 < n[a] && !lab[j + e * st[a]]) { sh += raw[j + e * st[a]]; ns++; } } // two voxels out: past the blurred rim
    }
  }
  return { pieces: pc.n, loose: 1 - pc.size[0] / c.n, deep: pk[0]?.r ?? 0, second: two?.share >= PART ? { rise: two.rise, neck: two.neck, r: two.r } : null, lump: pk[1] && pk[1].i !== (two?.share >= PART ? two.i : -1) ? { rise: pk[1].rise, neck: pk[1].neck, share: two?.i === pk[1].i ? two.share : two?.first ?? 0 } : null, touch: [...touch].sort((a, b) => b[1] - a[1]).slice(0, 8), area, around: ns ? sh / ns : null, slices: o.bbox[3] - o.bbox[0] + 1 };
}

const med = (a) => { if (!a.length) return NaN; const s = Float64Array.from(a).sort(); return (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2; };
// Height over width of the typical cell. Far below 1 in a stack deep enough to hold whole cells: the slices were probably never joined into cells.
function tall(use, shape, voxel) {
  const w = use.map((o) => Math.sqrt((o.bbox[4] - o.bbox[1] + 1) * voxel[1] * (o.bbox[5] - o.bbox[2] + 1) * voxel[2])), t = med(use.map((o, k) => ((o.bbox[3] - o.bbox[0] + 1) * voxel[0]) / w[k]));
  return { tall: t, sliced: use.length >= 20 && t < 0.35 && shape[0] * voxel[0] > med(w) };
}
/** What is normal in this image: medians over the cells that do not touch its edge (over all, if few). */
export function normal(objs, F, shape, voxel) {
  const inner = objs.filter((o) => !o.edge), use = inner.length >= 8 ? inner : objs, lv = use.map((o) => Math.log(o.volume)), m = med(lv), contrast = use.map((o) => { const f = F.get(o.id); return f?.around == null ? NaN : o.mean[0] - f.around; }).filter(Number.isFinite);
  return { n: use.length, volume: Math.exp(m), spread: Math.max(0.2, 1.4826 * med(lv.map((v) => Math.abs(v - m)))), deep: med(use.map((o) => F.get(o.id).deep)), slices: med(use.map((o) => F.get(o.id).slices)), contrast: med(contrast), mean: med(use.map((o) => o.mean[0])), ...tall(use, shape, voxel) };
}

/** Why a cell looks wrong: [{ kind, score 0..1, text, with? }], strongest first. Hints for a person to check, not verdicts. */
export function suspicions(o, f, N, byId, F) {
  const out = [], rel = o.volume / N.volume, z = Math.log(rel) / N.spread, times = (v) => (v >= 10 ? v.toFixed(0) : v.toFixed(1)), add = (kind, score, text, w) => out.push({ kind, score: Math.min(1, score), text, with: w });
  if (f.pieces > 1) add('pieces', f.loose > 0.05 ? 0.95 : 0.35 + 4 * f.loose, `In ${f.pieces} separate pieces`);
  const s = f.second;
  const real = (c) => f.pieces === 1 && c && c.rise >= H_FRAC * 2 * N.deep, u = f.lump;
  if (!real(s) && real(u)) add('bump', 0.45 + 0.4 * (1 - u.neck), `A small lump sticks out (${u.share < 0.01 ? 'under 1' : Math.round(100 * u.share)}% of the cell): more likely a rough outline than a second cell`);
  if (real(s)) add('merge', 0.45 + 0.4 * (1 - s.neck) + 0.15 * Math.max(0, Math.min(1, Math.log2(rel))), `Two centres joined by a neck ${Math.round(100 * s.neck)}% as wide: may be two cells`);
  if (z > 2.5) add('big', Math.min(0.85, 0.3 + 0.1 * z), `${times(rel)}× the typical volume`);
  if ((z < -2.5 || rel < 0.1) && !o.edge) add('small', rel < 0.1 ? 0.96 : Math.min(0.8, 0.25 + 0.1 * -z), `${rel < 0.01 ? 'Under 1' : Math.round(100 * rel)}% of the typical volume`); // under a tenth: a speck, whatever its shape or its neighbours say (Cellpose 4 leaves many)
  for (const [id, a] of f.touch) { // a fragment: much of its surface lies against one neighbour, and together they are still one normal cell
    const p = byId.get(id), g = F.get(id); if (!p || !g || p.volume < o.volume || (p.volume === o.volume && p.id < o.id)) continue; const share = a / f.area, both = (o.volume + p.volume) / N.volume;
    if (share >= 0.25 && both < Math.exp(1.5 * N.spread) && (rel < 0.6 || share >= 0.4)) { add('split', 0.35 + 0.6 * share + 0.2 * Math.max(0, 0.6 - rel), `${Math.round(100 * share)}% of its surface touches one neighbour: may be part of it`, id); break; }
  }
  const sp = out.find((x) => x.kind === 'split'), sm = out.find((x) => x.kind === 'small'); if (sp && sm) { sp.score = Math.max(sp.score, sm.score); sm.score = sp.score - 0.01; } // the reason that names the fix comes first
  if (f.slices === 1 && N.slices >= 3) add('flat', 0.6, 'Only one slice thick');
  const t = f.fit; if (t && t.contrast >= CLEAR && t.same < SAME) add('outline', 0.3 + 0.5 * (1 - t.same), t.share < 0.8 ? `Outline holds about ${times(1 / t.share)}× the volume that is bright: may be drawn too large` : t.share > 1.25 ? `The bright region is about ${times(t.share)}× as large: may be drawn too small` : 'Outline does not follow the bright region');
  const lo = out.find((x) => x.kind === 'outline'), bi = out.find((x) => x.kind === 'big'), bu = out.find((x) => x.kind === 'bump'), why = out.find((x) => x.kind === 'merge') ?? lo; if (bu && bi) { bu.score = Math.max(bu.score, bi.score); bi.score = bu.score - 0.02; } if (lo && bi) { why.score = Math.max(why.score, bi.score, lo.score); bi.score = why.score - 0.02; if (lo !== why) lo.score = Math.min(lo.score, why.score - 0.01); } // same here: large because it is two cells, or because the outline is loose
  if (f.around != null && N.contrast > 0 && o.mean[0] - f.around < 0.15 * N.contrast && !(t?.contrast >= CLEAR)) add('dim', bi ? Math.max(0.6, ...out.map((x) => x.score)) + 0.01 : 0.6, bi ? 'Very large and hardly brighter than what surrounds it: probably background, not a cell' : 'Hardly brighter than what surrounds it: may not be a cell');
  if (f.doubt) add('flow', Math.min(0.3 + 0.1 * Math.min(4, f.doubt), ...out.map((x) => x.score - 0.01)), `Cellpose was unsure here: its own prediction fits this cell ${times(f.doubt)}× worse than usual`); // never first when another reason names the fix
  return out.sort((a, b) => b.score - a.score);
}

/** Bright, unlabelled blobs about as thick as a cell: [{ centroid, voxels, idx }], largest first. */
export function missed(lab, raw, [Z, Y, X], voxel, N, objs, F, limit = 200) {
  const n = lab.length, inside = med(objs.map((o) => o.mean[0])), out = med(objs.map((o) => F.get(o.id)?.around).filter((v) => v != null)); if (!(inside > out)) return [];
  const thr = out + 0.5 * (inside - out), mask = new Uint8Array(n), A = Y * X, stp = [1, -1, X, -X, A, -A];
  for (let z = 0, i = 0; z < Z; z++) for (let y = 0; y < Y; y++) for (let x = 0; x < X; x++, i++) {
    if (lab[i] || raw[i] <= thr) continue; if ((x && lab[i - 1]) || (x < X - 1 && lab[i + 1]) || (y && lab[i - X]) || (y < Y - 1 && lab[i + X])) continue; mask[i] = 1; // not the bright rim of a labelled cell
  }
  const d = edt(mask, [Z, Y, X], voxel), seen = new Uint8Array(n), res = [], vv = voxel[0] * voxel[1] * voxel[2];
  for (let s = 0; s < n; s++) {
    if (!mask[s] || seen[s]) continue; const st = [s], idx = []; seen[s] = 1; let deep = 0; const c = [0, 0, 0];
    while (st.length) { const i = st.pop(), x = i % X, y = ((i / X) | 0) % Y, z = (i / A) | 0; idx.push(i); c[0] += z; c[1] += y; c[2] += x; if (d[i] > deep) deep = d[i];
      for (let k = 0; k < 6; k++) { if ((k === 0 && x === X - 1) || (k === 1 && !x) || (k === 2 && y === Y - 1) || (k === 3 && !y) || (k === 4 && z === Z - 1) || (k === 5 && !z)) continue; const j = i + stp[k]; if (mask[j] && !seen[j]) { seen[j] = 1; st.push(j); } } }
    const v = idx.length * vv; if (v >= 0.2 * N.volume && deep >= 0.45 * N.deep) res.push({ centroid: c.map((q) => q / idx.length), voxels: idx.length, volume: v, idx: Uint32Array.from(idx) });
  }
  return res.sort((a, b) => b.voxels - a.voxels).slice(0, limit);
}

/** Whole-image check: shape facts per cell, what is normal here, and likely missed cells. */
export function checkAll(lab, raw, shape, voxel, objs, tick = () => {}) {
  const F = new Map(); objs.forEach((o, k) => { const f = facts(lab, raw, shape, voxel, o), t = fitOutline(lab, raw, shape, voxel, o, { quick: true }); f.fit = t && { same: t.same, share: t.share, contrast: t.contrast }; F.set(o.id, f); if (k % 50 === 49) tick(k + 1, objs.length); });
  const N = normal(objs, F, shape, voxel); return { F, N, missed: missed(lab, raw, shape, voxel, N, objs, F) };
}

/** Where the image puts the edge of one cell: halfway in brightness between the cell's own typical
 *  value (median of its brighter part) and what surrounds it, after a light blur. Voxels of other cells are never taken. Returns { idx (image indices of the new outline), same (overlap with the
 *  label, 0..1), share (new / old size), contrast (difference in units of the background's spread) } or null if there is no clear edge. */
export function fitOutline(lab, raw, shape, voxel, o, { level = 0.5, reach = 0.15, quick = false, wide = false } = {}) {
  const [Z, Y, X] = shape, dia = Math.cbrt((6 * o.volume) / Math.PI), near = Math.max(reach * dia, wide ? 5 * Math.min(voxel[1], voxel[2]) : 0), pad = voxel.map((v, k) => (shape[k] > 1 ? Math.max(2, Math.ceil(near / v)) : 0)), lo = [0, 1, 2].map((k) => Math.max(0, o.bbox[k] - pad[k])), hi = [0, 1, 2].map((k) => Math.min(shape[k] - 1, o.bbox[k + 3] + pad[k]));
  const [dz, dy, dx] = [0, 1, 2].map((k) => hi[k] - lo[k] + 1), n = dz * dy * dx, own = new Uint8Array(n), other = new Uint8Array(n), a = new Float32Array(n), pos = (i) => ((((i / (dy * dx)) | 0) + lo[0]) * Y + (((i / dx) | 0) % dy) + lo[1]) * X + (i % dx) + lo[2];
  for (let i = 0; i < n; i++) { const j = pos(i), l = lab[j]; a[i] = raw[j]; if (l === o.id) own[i] = 1; else if (l) other[i] = 1; }
  const s = Math.min(voxel[1], voxel[2]), blur = () => { for (const [k, st, len] of [[2, 1, dx], [1, dx, dy], [0, dy * dx, dz]]) { // by one xy voxel, less along a coarse z
    const w = Math.exp(-0.5 * (voxel[k] / s) ** 2), t = 1 / (1 + 2 * w), line = new Float32Array(len); if (len < 2) continue;
    for (let u = 0; u < n; u += st * len) for (let i = u; i < u + st; i++) { for (let q = 0; q < len; q++) line[q] = a[i + q * st]; for (let q = 0; q < len; q++) a[i + q * st] = t * (line[q] + w * (line[q ? q - 1 : 0] + line[q < len - 1 ? q + 1 : q])); }
  } };
  const main = (mask) => { const seen = new Int32Array(n), st = []; let best = 0, bn = 0, c = 0; // the connected part that holds most of the cell
    for (let i = 0; i < n; i++) { if (!mask[i] || seen[i]) continue; seen[i] = ++c; st.push(i); let k = 0; while (st.length) { const j = st.pop(), x = j % dx, y = ((j / dx) | 0) % dy, z = (j / (dy * dx)) | 0; if (own[j]) k++; for (const [e, ok] of [[1, x < dx - 1], [-1, x > 0], [dx, y < dy - 1], [-dx, y > 0], [dy * dx, z < dz - 1], [-dy * dx, z > 0]]) if (ok && mask[j + e] && !seen[j + e]) { seen[j + e] = c; st.push(j + e); } } if (k > bn) { bn = k; best = c; } }
    return best ? Uint8Array.from(seen, (v) => (v === best ? 1 : 0)) : null; };
  const sharp = a.slice(); blur(); const im = a.slice(), dim = [dz, dy, dx], away = (m) => edt(Uint8Array.from(m, (v) => 1 - v), dim, voxel), first = away(own), q = (v, f) => v[Math.floor(f * (v.length - 1))]; let inside = own, out = first, keep, contrast, lights;
  for (let turn = 0; turn < 2; turn++) { // the second time around, what counts as cell and as background follows the first outline, not the label
    const bgv = [], fgv = []; for (let i = 0; i < n; i++) { if (inside[i]) fgv.push(im[i]); else if (!other[i] && out[i] >= 0.4 * near && out[i] <= 1.5 * near) bgv.push(im[i]); } // background: near the cell but past its rim
    if (bgv.length < 20 || fgv.length < 20) { if (keep) break; return null; } const B = Float32Array.from(bgv).sort(), F = Float32Array.from(fgv).sort(), bg = q(B, 0.5), hot = q(F, 0.85), core = F.filter((v) => v > (bg + hot) / 2), fg = core.length ? q(core, 0.5) : hot, sd = Math.max(1e-6, (q(B, 0.84) - q(B, 0.16)) / 2); if (!(fg > bg)) { if (keep) break; return null; } if (!turn) { contrast = (fg - bg) / sd; lights = [bg, fg]; }
    const thr = bg + level * (fg - bg), mask = new Uint8Array(n); for (let i = 0; i < n; i++) if (!other[i] && im[i] > thr && (own[i] || first[i] <= near)) mask[i] = 1;
    const best = main(mask);
    if (!best) { if (keep) break; return null; } keep = best;
    for (let z = 0; z < dz; z++) { const A = dy * dx, open = new Uint8Array(A), b = z * A, st = [], push = (k) => { if (!open[k] && !keep[b + k]) { open[k] = 1; st.push(k); } }; for (let x = 0; x < dx; x++) { push(x); push((dy - 1) * dx + x); } for (let y = 0; y < dy; y++) { push(y * dx); push(y * dx + dx - 1); } // fill dark holes, slice by slice
      while (st.length) { const k = st.pop(), x = k % dx, y = (k / dx) | 0; if (x) push(k - 1); if (x < dx - 1) push(k + 1); if (y) push(k - dx); if (y < dy - 1) push(k + dx); } for (let k = 0; k < A; k++) if (!open[k] && !other[b + k]) keep[b + k] = 1; }
    let size = 0; for (let i = 0; i < n; i++) size += keep[i]; out = null; if (quick || size < 1.25 * o.voxels) break; inside = keep; out = away(keep); // only a label drawn too small needs it: its surroundings were partly the cell itself
  }
  // Smooth the outline (noise makes it ragged; less for small cells) and move it to where the brightness falls fastest. Blur in the microscope does not move that
  // place, and a bright rim hardly does, while "halfway in brightness" lands outside a bright rim. Averaged over the whole surface it is found to a fraction of a voxel.
  const passes = Math.min(4, Math.floor(dia / s / 10)); if (quick) a.set(keep, 0); else { out ??= away(keep); const deep = edt(keep, dim, voxel); for (let i = 0; i < n; i++) a[i] = keep[i] ? s / 2 - deep[i] : out[i] - s / 2; }
  if (quick) for (let i = 0; i < n; i++) a[i] = 0.5 - a[i]; for (let k = 0; k < passes; k++) blur(); // a is now below 0 inside, above 0 outside: half a voxel's step for the list, the distance in µm for Fit
  let move = 0, left = 0; if (passes && !quick) { // too few voxels in a small cell to say
    const w = s / 2, H = 14, sum = new Float64Array(2 * H + 1), cnt = new Float64Array(2 * H + 1), clear = other.includes(1) ? away(other) : null; // mean brightness of the unsmoothed image against the distance to the outline
    for (let i = 0; i < n; i++) { const b = a[i] / w + H, c = Math.floor(b), t = b - c; if (c < 0 || c >= 2 * H || other[i] || (clear && clear[i] < 6 * s)) continue; sum[c] += (1 - t) * sharp[i]; cnt[c] += 1 - t; sum[c + 1] += t * sharp[i]; cnt[c + 1] += t; }
    const fall = Array.from(sum, (v, k) => (cnt[k - 1] > 5 && cnt[k + 1] > 5 ? sum[k - 1] / cnt[k - 1] - sum[k + 1] / cnt[k + 1] : 0)); let k = H; for (let b = H - 6; b <= H + 6; b++) if (fall[b] > fall[k]) k = b;
    const P = Array.from(sum, (v, k) => (cnt[k] > 5 ? v / cnt[k] : 0)), rim = Math.max(...P.slice(H - 6, H + 1)); let m = 0, c = 0; for (let i = 0; i < n; i++) if (a[i] < -8 * w) { m += sharp[i]; c++; } // cells that are much brighter in the middle keep the halfway edge: there it is the better one (platy000)
    const l = fall[k - 1], r = fall[k + 1], d = l - 2 * fall[k] + r;
    if (c > 20 && rim > 0.9 * (m / c) && Math.abs(k - H) < 6 && d < 0) move = (k - H + (0.5 * (l - r)) / d) * w;
  }
  for (let i = 0; i < n; i++) left += keep[i] = a[i] < move && !other[i] ? 1 : 0; if (!left) return null; if (!quick) { keep = main(keep); if (!keep) return null; }
  const idx = []; let both = 0; for (let i = 0; i < n; i++) if (keep[i]) { idx.push(pos(i)); if (own[i]) both++; }
  const fit = { idx, same: both / (idx.length + o.voxels - both), share: idx.length / o.voxels, contrast, lights };
  if (!quick && !wide && fit.share < 0.9) { // it shrank. Was the label too large, or so small that its surroundings were the cell itself? Then it is clearly darker further out, and that is the background to use
    const f = fitOutline(lab, raw, shape, voxel, o, { level, reach: 2 * reach, wide: true }); if (f && lights[0] - f.lights[0] > 0.3 * (lights[1] - lights[0])) return f; }
  return fit;
}

