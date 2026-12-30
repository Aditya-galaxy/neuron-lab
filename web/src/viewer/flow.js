// How well does each cell agree with Cellpose's own arrows? Cellpose predicts, at every voxel, the direction to the centre of
// its cell, and joins voxels whose arrows meet. A cell whose arrows do not lead to its own centre is one it was unsure of.
// Every _seg.npy holds these arrows as a picture (flows[0], RGB): plot.dx_to_circ writes the direction of the first two flow
// components as three cosines 120 degrees apart. Those are y and x when slices were stitched, z and y in full 3D.
// The idea of leading people to where a model is unsure is from VessQC (arXiv 2511.22236).
const MIN = 0.05, TIMES = 2;

/** Mean of 1 - cos(angle between the arrow and the way to the centre) per cell: 0 = perfect, about 1 = unrelated.
 *  slab(z) gives (a Promise of) the RGB bytes of one slice. As Cellpose does, centres are taken plane by plane.
 *  Returns { score: Map id -> mean, typical, full3D } or null when the arrows do not belong to these cells. */
export async function flowScores(lab, [Z, Y, X], voxel, objs, slab) {
  const A = Y * X, at = new Map(); let len = 0; // sums per cell, axis and plane; `at` gives where each axis of a cell starts
  objs.forEach((o, k) => { const b = o.bbox, d = [0, 1, 2].map((a) => b[a + 3] - b[a] + 1); at.set(o.id, [len - b[0], len + d[0] - b[1], len + d[0] + d[1] - b[2], k]); len += d[0] + d[1] + d[2]; });
  const n = new Float64Array(len), cz = new Float64Array(len), cy = new Float64Array(len), cx = new Float64Array(len);
  for (let z = 0, i = 0, l = 0, P = null; z < Z; z++) for (let y = 0; y < Y; y++) for (let x = 0; x < X; x++, i++) {
    if (!lab[i]) continue; if (lab[i] !== l) { l = lab[i]; P = at.get(l); } if (!P) continue;
    for (let a = 0; a < 3; a++) { const k = P[a] + (a === 0 ? z : a === 1 ? y : x); n[k]++; cz[k] += z; cy[k] += y; cx[k] += x; }
  }
  for (let k = 0; k < len; k++) if (n[k]) { cz[k] /= n[k]; cy[k] /= n[k]; cx[k] /= n[k]; }
  const vz = voxel[0] / voxel[2], vy = voxel[1] / voxel[2], sum = [0, 1].map(() => new Float64Array(objs.length)), cnt = [0, 1].map(() => new Float64Array(objs.length));
  for (let z = 0; z < Z; z++) {
    const q = await slab(z);
    for (let y = 0, j = 0, i = z * A, l = 0, P = null; y < Y; y++) for (let x = 0; x < X; x++, i++, j += 3) {
      if (!lab[i]) continue; if (lab[i] !== l) { l = lab[i]; P = at.get(l); } if (!P) continue;
      const f0 = (q[j + 1] + q[j + 2] - 2 * q[j]) / 3, f1 = (q[j + 1] - q[j + 2]) / 1.7320508, fm = Math.sqrt(f0 * f0 + f1 * f1) + 1e-6, o = P[3];
      let k = P[0] + z, a = (cy[k] - y) * vy, b = cx[k] - x, m = Math.sqrt(a * a + b * b), ey = 0; // plane across z
      if (m >= 1) { sum[0][o] += 1 - (a * f0 + b * f1) / (m * fm); cnt[0][o]++; ey = a / m; }
      if (Z < 2) continue; let ez = 0;
      k = P[1] + y; a = (cz[k] - z) * vz; b = cx[k] - x; m = Math.sqrt(a * a + b * b); if (m >= 1) ez += a / m;
      k = P[2] + x; a = (cz[k] - z) * vz; b = (cy[k] - y) * vy; m = Math.sqrt(a * a + b * b); if (m >= 1) { ez += a / m; ey += b / m; }
      m = Math.sqrt(ez * ez + ey * ey); if (m > 0.1) { sum[1][o] += 1 - (ez * f0 + ey * f1) / (m * fm); cnt[1][o]++; }
    }
  }
  const got = [0, 1].map((t) => { const score = new Map(); objs.forEach((o, k) => cnt[t][k] && score.set(o.id, sum[t][k] / cnt[t][k])); const a = [...score.values()].sort((x, y) => x - y), h = a.length >> 1; return { score, typical: a.length ? (a.length % 2 ? a[h] : (a[h - 1] + a[h]) / 2) : Infinity }; });
  const full3D = got[1].typical < got[0].typical, best = got[+full3D]; return best.typical < 0.6 ? { ...best, full3D } : null;
}

/** How many times more a cell disagrees than the typical one, when that is enough to list it; else null. Set on three images. */
export function doubt(R, id) { const s = R?.score.get(id); return s == null || s < MIN || s < TIMES * R.typical ? null : s / Math.max(R.typical, MIN / TIMES); }
