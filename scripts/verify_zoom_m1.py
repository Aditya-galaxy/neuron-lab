"""Checks for the /zoom milestone 1 data. Independent of build_zoom_m1.py where it matters:

1. BigBrain section: re-read the raw precomputed chunks with plain HTTP + gzip + numpy (no CloudVolume) and compare
   voxel by voxel with the array the build used; report JPEG error.
2. Surface <-> section registration: where the pial surface crosses the section plane, tissue should be on the inside.
   Compare the measured offset with shifted offsets (control): the true offset should give the best contrast.
3. H01 cells: recount from the cached 4 um scale (independent read) and compare counts/centroids.
Usage: .venv/bin/python scripts/verify_zoom_m1.py [bigbrain] [cells] [vessels]
"""
import gzip, json, sys, urllib.request
from pathlib import Path
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'web/public/data/zoom'; CACHE = ROOT / 'data/raw/zoom'; RAW = ROOT / 'data/raw/bigbrain'
M = json.loads((OUT / 'm1.json').read_text())
BASE = 'https://neuroglancer.humanbrainproject.eu/precomputed/BigBrainRelease.2015/8bit'


def raw_read(key, size, chunk, box):
    """Read box [[x0,y0,z0],[x1,y1,z1]) from an unsharded raw uint8 precomputed scale, chunk files by HTTP."""
    (x0, y0, z0), (x1, y1, z1) = box
    out = np.zeros((x1 - x0, y1 - y0, z1 - z0), np.uint8)
    cx, cy, cz = chunk
    jobs = [(gx, gy, gz) for gx in range(x0 // cx * cx, x1, cx) for gy in range(y0 // cy * cy, y1, cy) for gz in range(z0 // cz * cz, z1, cz)]

    def one(j):
        gx, gy, gz = j
        ex, ey, ez = min(gx + cx, size[0]), min(gy + cy, size[1]), min(gz + cz, size[2])
        b = urllib.request.urlopen(f'{BASE}/{key}/{gx}-{ex}_{gy}-{ey}_{gz}-{ez}', timeout=60).read()
        if b[:2] == b'\x1f\x8b': b = gzip.decompress(b)
        a = np.frombuffer(b, np.uint8).reshape((ez - gz, ey - gy, ex - gx)).transpose(2, 1, 0)  # file is x fastest
        sx0, sx1 = max(gx, x0), min(ex, x1); sy0, sy1 = max(gy, y0), min(ey, y1); sz0, sz1 = max(gz, z0), min(ez, z1)
        out[sx0 - x0:sx1 - x0, sy0 - y0:sy1 - y0, sz0 - z0:sz1 - z0] = a[sx0 - gx:sx1 - gx, sy0 - gy:sy1 - gy, sz0 - gz:sz1 - gz]

    from concurrent.futures import ThreadPoolExecutor
    with ThreadPoolExecutor(16) as ex:
        list(ex.map(one, jobs))
    return out


def check_bigbrain():
    from PIL import Image
    b = urllib.request.urlopen(BASE + '/info').read()
    info = json.loads(gzip.decompress(b) if b[:2] == b'\x1f\x8b' else b)
    for name, npy in (('detail', 'section20.npy'), ('overview', 'section80.npy')):
        s = M['section'][name]; sc = info['scales'][s['mip']]
        a = raw_read(sc['key'], sc['size'], sc['chunk_sizes'][0], s['voxel_box'])[:, 0, :]
        ref = a.T[::-1]
        built = np.load(CACHE / npy)
        jpg = np.asarray(Image.open(OUT / s['file']).convert('L')).astype(int)
        print(f'{name}: {ref.shape} voxels, identical to build: {np.array_equal(ref, built)}; '
              f'JPEG mean |err| {np.abs(jpg - ref).mean():.2f}, 99th pct {np.percentile(np.abs(jpg - ref), 99):.0f} (of 255)')
    # registration: pial surface crossing the overview plane
    import nibabel as nib
    s = M['section']['overview']; img = np.load(CACHE / 'section80.npy').astype(float)
    res = np.array(s['res_mm']); y = s['y_mm_centre']
    off = np.load(RAW / 'pc_offset.npy')

    def contrast(dx, dz):
        vals = []
        for side in ('left', 'right'):
            g = nib.load(RAW / f'gray_{side}_327680.surf.gii'); v = g.darrays[0].data.astype(float); f = g.darrays[1].data
            # surface normals (outward for a closed pial surface)
            n = np.zeros_like(v); fn = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
            for k in range(3): np.add.at(n, f[:, k], fn)
            n /= np.linalg.norm(n, axis=1, keepdims=True) + 1e-12
            near = np.abs(v[:, 1] - y) < res[1] / 2
            p = v[near]; nn = n[near]
            for sgn, store in ((-1, 'in'), (1, 'out')):
                q = p + sgn * 1.0 * nn  # 1 mm inside / outside
                col = np.round((q[:, 0] - off[0] - dx) / res[0] - 0.5).astype(int) - int(round((s['x_mm'][0] - off[0]) / res[0]))
                row = img.shape[0] - 1 - (np.round((q[:, 2] - off[2] - dz) / res[2] - 0.5).astype(int) - int(round((s['z_mm'][0] - off[2]) / res[2])))
                ok = (col >= 0) & (col < img.shape[1]) & (row >= 0) & (row < img.shape[0])
                vals.append((store, img[row[ok], col[ok]]))
        ins = np.concatenate([v for k, v in vals if k == 'in']); outs = np.concatenate([v for k, v in vals if k == 'out'])
        return outs.mean() - ins.mean(), len(ins)

    c0, n = contrast(0, 0)
    print(f'registration: pial crossing points {n}; outside-minus-inside brightness (1 mm each side) {c0:.1f} at the derived offset')
    for d in (1.0, 2.0):
        cs = [contrast(dx, dz)[0] for dx, dz in ((d, 0), (-d, 0), (0, d), (0, -d))]
        print(f'  control, offset shifted {d} mm (+x, -x, +z, -z): ' + ', '.join(f'{c:.1f}' for c in cs))


def check_cells():
    c = np.load(CACHE / 'cells.npy')  # id, x, y, z (um), volume
    a = np.load('/private/tmp/claude-501/s/703760849372/scratchpad/cb4096.npy') if Path('/private/tmp/claude-501/s/703760849372/scratchpad/cb4096.npy').exists() else None
    print(f'cells: {len(c)} at 2 um; ids {int(c[:, 0].min())}..{int(c[:, 0].max())}')
    if a is not None:
        ids = np.unique(a); ids = ids[ids > 0]
        common = np.intersect1d(ids.astype(np.int64), c[:, 0].astype(np.int64))
        print(f'  4 um scale (separate read) has {len(ids)} ids; {len(common)} shared; ids only at 2 um: {len(c) - len(common)}')
        # centroid agreement for shared ids
        idx = {int(i): k for k, i in enumerate(c[:, 0])}
        X, Y, Z = np.nonzero(a); v = a[X, Y, Z].astype(np.int64)
        n = np.bincount(v); sx = np.bincount(v, X + 0.5); sy = np.bincount(v, Y + 0.5); sz = np.bincount(v, Z + 0.5)
        r = np.array([4.096, 4.096, 4.224])
        p4 = np.stack([sx[common] / n[common] * r[0], sy[common] / n[common] * r[1], sz[common] / n[common] * r[2]], 1)
        p2 = c[[idx[int(i)] for i in common], 1:4]
        d = np.linalg.norm(p4 - p2, axis=1)
        print(f'  centroid distance 2 um vs 4 um scale: median {np.median(d):.2f} um, 95th pct {np.percentile(d, 95):.2f} um')
    built = np.frombuffer((OUT / 'cells.bin').read_bytes(), np.uint8)
    o, dt, sh = M['cells']['arrays']['pos']
    q = np.frombuffer(built[o:o + np.prod(sh) * 2].tobytes(), np.uint16).reshape(sh) / 10
    print(f'  cells.bin positions vs cache: max |err| {np.abs(q - c[:, 1:4]).max():.3f} um (0.1 um quantization)')


if __name__ == '__main__':
    for s in sys.argv[1:] or ['bigbrain', 'cells']:
        {'bigbrain': check_bigbrain, 'cells': check_cells}[s]()
