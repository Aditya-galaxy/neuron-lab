// Surfaces of labelled objects, for the worker (all objects) and the page (cells that were just edited).
// naive surface nets per object (on its own bounding box), lightly smoothed; area summed in µm²
export function meshes(lab, [Z, Y, X], voxel, objs) {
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
