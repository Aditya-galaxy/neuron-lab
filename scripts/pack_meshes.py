# Pack the Cortex tour's 148 cell shapes for the web: Draco, 14 bits per axis (about 0.06 µm steps).
# Reads web/public/data/meshes/*.bin (from build_data.py; not deployed), writes web/public/data/cells/*.drc, and
# checks every file it wrote: same triangles as the original, points moved by no more than one step.
# Run: uv run --no-project --with numpy --with DracoPy python scripts/pack_meshes.py
import os, numpy as np, DracoPy
SRC, OUT, Q = 'web/public/data/meshes/', 'web/public/data/cells/', 14
os.makedirs(OUT, exist_ok=True)
canon = lambda T: np.unique(np.take_along_axis(T, (np.argmin(T, 1)[:, None] + np.arange(3)) % 3, 1), axis=0)  # same winding, smallest index first
def normals(A, T):  # area-weighted point directions, as three.js makes them, and how far each point's triangles agree (0: they cancel)
    A = A.astype(float); c = np.cross(A[T[:, 2]] - A[T[:, 1]], A[T[:, 0]] - A[T[:, 1]]); n = np.zeros_like(A); w = np.zeros(len(A))
    for j in range(3): np.add.at(n, T[:, j], c); np.add.at(w, T[:, j], np.linalg.norm(c, axis=1))
    l = np.linalg.norm(n, axis=1); return n / np.maximum(l, 1e-12)[:, None], l / np.maximum(w, 1e-12)
has = turned = none = gained = 0
tot0 = tot1 = faces = lost = merged = 0; worst = 0.; bad = []
for f in sorted(os.listdir(SRC), key=lambda s: int(s.split('.')[0])):
    b = open(SRC + f, 'rb').read(); nv, nf = map(int, np.frombuffer(b, '<u4', 2))
    P = np.frombuffer(b, '<f4', nv * 3, 8).reshape(-1, 3); T = np.frombuffer(b, '<u4', nf * 3, 8 + nv * 12).reshape(-1, 3).astype(np.int64)
    x = DracoPy.encode(P, faces=T.astype(np.uint32), quantization_bits=Q, compression_level=10)
    open(OUT + f.replace('.bin', '.drc'), 'wb').write(x)
    d = DracoPy.decode(x); lo = P.min(0); step = float(np.ptp(P, 0).max()) / (2 ** Q - 1)
    # both meshes on the same whole-number grid, points numbered by their place on it
    num = lambda G: (G.astype(np.int64) * np.array([1 << 32, 1 << 16, 1])).sum(1)
    inv32 = np.float32(2 ** Q - 1) / np.float32(np.ptp(P, 0).max())
    k0 = num(np.floor((P - lo) * inv32 + np.float32(0.5)))  # the originals, rounded the way Draco does it (32-bit floats, halves up)
    k1 = num(np.rint((d.points.astype(float) - lo) / step)); U, inv = np.unique(np.concatenate([k0, k1]), return_inverse=True)
    real = lambda A: A[(A[:, 0] != A[:, 1]) & (A[:, 1] != A[:, 2]) & (A[:, 0] != A[:, 2])]  # triangles that still have an area
    t0, t1 = canon(real(inv[:nv][T])), canon(real(inv[nv:][np.asarray(d.faces, np.int64)]))
    if not np.array_equal(t0, t1): bad.append(f)
    first = {}; [first.setdefault(k, p) for k, p in zip(k1, d.points)]
    worst = max(worst, max(float(np.abs(first[k] - p).max()) if k in first else 0. for k, p in zip(k0, P)))
    u1, i1, r1 = np.unique(k1, return_index=True, return_inverse=True)  # the shape as the browser rebuilds it: repeated points joined
    n0, c0 = normals(P, T); n1, c1 = normals(d.points[i1], r1.reshape(-1)[np.asarray(d.faces, np.int64)])
    at = np.minimum(np.searchsorted(u1, k0), len(u1) - 1); ok = u1[at] == k0; firm = ok & (c0 > 0.05); flat = ok & (c0 < 1e-3)
    has += firm.sum(); turned += ((n0 * n1[at]).sum(1)[firm] < np.cos(np.radians(15))).sum(); none += flat.sum(); gained += (c1[at][flat] > 0.05).sum()
    used = np.unique(k0[np.unique(T)]); assert np.isin(used, k1).all(), f
    tot0 += len(b); tot1 += len(x); faces += nf; lost += nf - len(real(inv[:nv][T])); merged += nv - len(np.unique(k0))
print(f'{len(os.listdir(OUT))} shapes, {tot0/1e6:.1f} -> {tot1/1e6:.1f} MB; {faces:,} triangles, {lost} shrink to nothing at this step size; {merged} points merged; largest move {worst:.3f} µm per axis')
print('PASS all triangles kept' if not bad else f'FAIL {len(bad)}: {bad[:5]}')
print(f'shading: {turned:,} of {has:,} points with a direction turn by more than 15 degrees ({100*turned/has:.2f}%); {none:,} points on flat two-sided ribbons have none, in the originals too; {gained} of them gain one')
