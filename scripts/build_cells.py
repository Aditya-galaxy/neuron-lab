"""The Cortex tour's 148 cell shapes: web/public/data/cells/<i>.drc, from the fine meshes in web/public/data/hires3
(local only, 927 MB; made by fetch_hires_mesh.py with HIRES_DIR=hires3).

Each fine mesh is joined at its seams, its non-manifold edges and points are split, and it is simplified to a tenth of its
triangles by quadric edge collapse that keeps the topology and only reuses the mesh's own points, so thin branches stay
tubes. Then Draco, 14 bits per axis. Every file is decoded again and checked as the browser rebuilds it (repeated points
joined, see web/src/cellshape.js) against the fine mesh.
  uv run --no-project --with "numpy<2.3" --with scipy --with pymeshlab --with DracoPy python scripts/build_cells.py [--fine] [--check]
--fine makes data/fine/*.drc with half of the triangles: the shape the tour loads for a neuron someone clicks."""
import json, os, sys, numpy as np, DracoPy
from concurrent.futures import ProcessPoolExecutor
from scipy.spatial import cKDTree
SRC, OUT, OLD, Q, SHARE = 'web/public/data/hires3/', 'web/public/data/cells/', 'web/public/data/meshes/', 14, 0.10
FINE = '--fine' in sys.argv
if FINE: OUT, SHARE = 'web/public/data/fine/', 0.50

def read(p):
    b = open(p, 'rb').read(); nv, nf = map(int, np.frombuffer(b, '<u4', 2))
    return np.frombuffer(b, '<f4', nv * 3, 8).reshape(-1, 3).astype(float), np.frombuffer(b, '<u4', nf * 3, 8 + nv * 12).reshape(-1, 3).astype(np.int64)
def join(P, T, g):  # points on the same spot (grid g) become one; triangles without area and repeats go
    _, first, inv = np.unique(np.rint((P - P.min(0)) / g).astype(np.int64), axis=0, return_index=True, return_inverse=True)
    T = inv.reshape(-1)[T]; T = T[(T[:, 0] != T[:, 1]) & (T[:, 1] != T[:, 2]) & (T[:, 0] != T[:, 2])]
    return P[first], T[np.unique(np.sort(T, 1), axis=0, return_index=True)[1]]
def area_flat(P, T):  # surface area, and the share of points whose triangles cancel (no shading direction)
    c = np.cross(P[T[:, 2]] - P[T[:, 1]], P[T[:, 0]] - P[T[:, 1]]); a = np.linalg.norm(c, axis=1); n = np.zeros_like(P); w = np.zeros(len(P))
    for j in range(3): np.add.at(n, T[:, j], c); np.add.at(w, T[:, j], a)
    u = w > 0; return a.sum() / 2, int((np.linalg.norm(n, axis=1)[u] < .05 * w[u]).sum()), int(u.sum())
def sample(P, T, n):
    r = np.random.default_rng(1); a = np.linalg.norm(np.cross(P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]]), axis=1); t = T[r.choice(len(T), n, p=a / a.sum())]
    u, v = r.random((2, n)); m = u + v > 1; u[m], v[m] = 1 - u[m], 1 - v[m]
    return P[t[:, 0]] + u[:, None] * (P[t[:, 1]] - P[t[:, 0]]) + v[:, None] * (P[t[:, 2]] - P[t[:, 0]])
def off(A, B): d = cKDTree(B).query(A)[0]; return [float(np.median(d)), float((d > 1).mean()), float((d > 5).mean())]

def one(f):
    i = int(f.split('.')[0]); P, T = join(*read(SRC + f), .002); out = f'{OUT}{i}.drc'
    if '--check' not in sys.argv:
        import pymeshlab
        ms = pymeshlab.MeshSet(); ms.add_mesh(pymeshlab.Mesh(P, T.astype(np.int32))); ms.meshing_repair_non_manifold_edges(); ms.meshing_repair_non_manifold_vertices()
        ms.meshing_decimation_quadric_edge_collapse(targetfacenum=int(len(T) * SHARE), preservetopology=True, preservenormal=True, optimalplacement=False, qualitythr=.3)
        m = ms.current_mesh(); V, F = m.vertex_matrix(), m.face_matrix()
        open(out, 'wb').write(DracoPy.encode(V.astype('f4'), faces=F.astype('u4'), quantization_bits=Q, compression_level=10))
    d = DracoPy.decode(open(out, 'rb').read()); V = d.points.astype(float); V, F = join(V, np.asarray(d.faces, np.int64), np.ptp(V, 0).max() / (2 ** Q - 1))
    S, N = sample(P, T, 60000), sample(P, T, 600000); a0, _, _ = area_flat(P, T); a1, fl, n = area_flat(V, F); O = read(OLD + f); a2, fl2, n2 = area_flat(*O); V2 = sample(V, F, 200000)
    return dict(i=i, bytes=os.path.getsize(out), tri=len(F), fine_tri=len(T), area=a1 / a0, old_area=a2 / a0, flat=[fl, n], old_flat=[fl2, n2], missing=off(S, V2), old_missing=off(S, sample(*O, 200000)), false=off(V2, N), old_false=off(sample(*O, 200000), N), move=float(np.abs(V.min(0) - P.min(0)).max()))

if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    with ProcessPoolExecutor(4) as e: R = list(e.map(one, sorted(os.listdir(SRC), key=lambda s: int(s.split('.')[0]))))
    g = lambda k, j=None: np.array([r[k] if j is None else r[k][j] for r in R], float)
    print(f"{len(R)} shapes, {g('bytes').sum()/1e6:.1f} MB, {g('tri').sum():,.0f} triangles (fine meshes {g('fine_tri').sum():,.0f})")
    for nm, p in (('new', ''), ('old', 'old_')):
        print(f"{nm}: surface area {np.median(g(p+'area')):.2f} of the fine mesh (median; {g(p+'area').min():.2f} to {g(p+'area').max():.2f}); points without a direction {100*g(p+'flat',0).sum()/g(p+'flat',1).sum():.1f}%; "
              f"fine surface more than 1 µm from it {100*g(p+'missing',1).mean():.1f}%, more than 5 µm {100*g(p+'missing',2).mean():.2f}%; surface more than 1 µm from any real one {100*g(p+'false',1).mean():.1f}% (worst cell {100*g(p+'false',1).max():.1f}%)")
    json.dump(R, open('data/fine_check.json' if FINE else 'data/cells_check.json', 'w'))
    # area: a tenth of the triangles cannot carry every bump and spine, so up to a quarter less is accepted (48 cells lie between 0.80 and 0.90);
    # lost branches would show in 'missing' (under 2% of the surface more than 5 µm away), false ones in 'false'
    bad = [r['i'] for r in R if not .75 < r['area'] < 1.35 or r['false'][1] > .03 or r['flat'][0] > .04 * r['flat'][1] or r['missing'][2] > .02]; print('ALL PASS' if not bad else f'LOOK AT {bad}')
