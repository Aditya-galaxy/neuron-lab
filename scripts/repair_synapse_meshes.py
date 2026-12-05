"""Drop stray vertices from synapse scene meshes (in place).
Decimation can leave vertices at the origin (absolute 0 nm), which shows up as giant slivers ~1.3 mm long.
Keeps only faces whose three vertices lie inside the scene cube (+ margin), then removes unreferenced vertices."""
import glob, os, sys
import numpy as np

LIMIT_UM = 3.0  # cube half-size is 2 µm (x, y) and 1.6 µm (z); allow a margin
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

def repair(path):
    buf = open(path, "rb").read(); off = 4; out = []; fixed = 0
    count = int(np.frombuffer(buf, np.uint32, 1)[0])
    for _ in range(count):
        role, lo, hi, nv, nf = np.frombuffer(buf, np.uint32, 5, off); off += 20
        v = np.frombuffer(buf, np.float32, nv * 3, off).reshape(-1, 3); off += nv * 12
        f = np.frombuffer(buf, np.uint32, nf * 3, off).reshape(-1, 3); off += nf * 12
        ok_v = np.all(np.abs(v) <= LIMIT_UM, axis=1)
        keep = ok_v[f].all(1)
        used = np.zeros(len(v), bool); used[f[keep].ravel()] = True
        if not keep.all() or not used.all():
            fixed += 1
        remap = np.cumsum(used) - 1
        v2, f2 = v[used], remap[f[keep]].astype(np.uint32)
        if len(f2):
            out.append((role, lo, hi, v2, f2))
    with open(path, "wb") as fh:
        np.array([len(out)], np.uint32).tofile(fh)
        for role, lo, hi, v2, f2 in out:
            np.array([role, lo, hi, len(v2), len(f2)], np.uint32).tofile(fh)
            v2.astype(np.float32).tofile(fh); f2.tofile(fh)
    return fixed, count

for p in sorted(glob.glob(os.path.join(ROOT, "web/public/data/synapses/*.bin"))):
    fixed, count = repair(p)
    if fixed:
        print(os.path.basename(p), f"repaired {fixed}/{count} meshes")
