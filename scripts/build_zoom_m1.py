"""Build the data for the /zoom page, milestone 1 (whole brain -> H01 block).

Everything here is measured data, read from the published volumes. Display simplifications (mesh decimation,
JPEG) are recorded in m1.json and shown in the page captions.

Inputs (data/raw/bigbrain, downloaded from ftp://bigbrain.loris.ca/BigBrainRelease.2015/):
  gray_{left,right}_327680.surf.gii   pial surfaces, histological space (mm)
  {lh,rh}.DKTatlas40.label.gii        DKT parcellation on those vertices
  pc_offset.npy                       precomputed voxel corner (mm) -> histological world (mm), derived and checked
                                      against full8_400um_optbal.mnc (r = 0.991)
Remote:
  BigBrain 8-bit precomputed (neuroglancer.humanbrainproject.eu), H01 release gs://h01-release/data/20210601/

Output: web/public/data/zoom/ (m1.json, brain.bin, cells.bin, vessels.bin, section80.jpg, section20.jpg)
Usage: .venv/bin/python scripts/build_zoom_m1.py [step ...]   steps: brain section cells vessels (default: all)
"""
import json, sys, time
from pathlib import Path
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / 'data/raw/bigbrain'
CACHE = ROOT / 'data/raw/zoom'; CACHE.mkdir(parents=True, exist_ok=True)
OUT = ROOT / 'web/public/data/zoom'; OUT.mkdir(parents=True, exist_ok=True)
BB = 'precomputed://https://neuroglancer.humanbrainproject.eu/precomputed/BigBrainRelease.2015/8bit'
H01 = 'gs://h01-release/data/20210601/'
OFF = np.load(RAW / 'pc_offset.npy')  # world_mm = voxel_index * res_mm + OFF  (x, y, z)
MTG = 15  # DKT middletemporal
MANI = OUT / 'm1.json'
LOD = 1  # vessel mesh level of detail (0 finest); level 3 is too coarse for capillaries


def manifest():
    return json.loads(MANI.read_text()) if MANI.exists() else {}


def save_manifest(m):
    m = {**manifest(), **m}  # merge, so steps run in parallel processes keep each other's entries
    MANI.write_text(json.dumps(m, indent=1, default=lambda o: o.item() if hasattr(o, "item") else o.tolist()))


def pack(parts):
    """Concatenate arrays 4-byte aligned; returns bytes and {name: [offset, dtype, shape]}."""
    out, idx, pos = bytearray(), {}, 0
    for name, a in parts:
        a = np.ascontiguousarray(a); b = a.tobytes()
        idx[name] = [pos, a.dtype.name, list(a.shape)]
        out += b; pos += len(b)
        pad = (-pos) % 4; out += b'\0' * pad; pos += pad
    return bytes(out), idx


def hemi(side):
    import nibabel as nib
    g = nib.load(RAW / f'gray_{side}_327680.surf.gii')
    v = g.darrays[0].data.astype(np.float64); f = g.darrays[1].data.astype(np.int64)
    lab = nib.load(RAW / f'{"lh" if side == "left" else "rh"}.DKTatlas40.label.gii').darrays[0].data
    return v, f, lab


def anterior_third(v, lab):
    m = lab == MTG; y = v[m, 1]; lo, hi = y.min(), y.max()
    cut = hi - (hi - lo) / 3
    return m, cut, (float(lo), float(hi))


def step_brain(M):
    import fast_simplification
    from scipy.spatial import cKDTree
    # orientation check: +y must be anterior (frontal pole in front of occipital pole)
    v, f, lab = hemi('left')
    assert v[lab == 28, 1].mean() > v[lab == 11, 1].mean() + 40, 'expected +y anterior (superiorfrontal vs lateraloccipital)'
    parts, info, allv = [], {}, []
    for side in ('left', 'right'):
        v, f, lab = hemi(side)
        m, cut, rng = anterior_third(v, lab)
        region = np.zeros(len(v), np.uint8); region[m] = 1; region[m & (v[:, 1] >= cut)] = 2
        vs, fs = fast_simplification.simplify(v.astype(np.float32), f.astype(np.int32), target_reduction=0.75)
        near = cKDTree(v).query(vs)[1]
        rs = region[near]
        info[side] = dict(vertices_full=int(len(v)), triangles_full=int(len(f)), vertices=int(len(vs)), triangles=int(len(fs)),
                          mtg_y_range_mm=rng, anterior_third_from_y_mm=float(cut),
                          mtg_vertices_full=int(m.sum()), anterior_vertices_full=int((region == 2).sum()))
        parts.append((side, vs, fs, rs)); allv.append(vs)
    allv = np.concatenate(allv); lo = allv.min(0) - 0.01; hi = allv.max(0) + 0.01
    arrs = []
    for side, vs, fs, rs in parts:
        q = np.round((vs - lo) / (hi - lo) * 65535).astype(np.uint16)
        arrs += [(side + '_pos', q), (side + '_tri', fs.astype(np.uint16 if len(vs) < 65536 else np.uint32)), (side + '_region', rs)]
    data, idx = pack(arrs)
    (OUT / 'brain.bin').write_bytes(data)
    M['brain'] = dict(file='brain.bin', bytes=len(data), arrays=idx, bbox_mm=[lo.tolist(), hi.tolist()], quant='uint16 over bbox_mm',
                      hemis=info, region_codes={'0': 'other', '1': 'middle temporal gyrus (DKT)', '2': 'anterior third of middle temporal gyrus'},
                      source='BigBrain pial (gray) surfaces gray_{left,right}_327680, histological space; DKT40 labels (BigBrain_space/DKT)',
                      simplified='quadric decimation to 25% of triangles for display (fast_simplification); labels from nearest original vertex')
    print('brain', len(data), 'bytes', {s: (i['vertices'], i['triangles']) for s, i in info.items()})


def bigbrain_slice(mip, y_mm, x_mm, z_mm):
    """One coronal plane (constant y) of the precomputed volume. Returns (image[z rows top=superior, x cols], meta)."""
    from cloudvolume import CloudVolume
    cv = CloudVolume(BB, mip=mip, progress=False, fill_missing=False, cache=str(CACHE / 'cv'))
    res = np.array(cv.resolution, float) / 1e6  # mm
    iy = int(np.floor((y_mm - OFF[1]) / res[1]))
    ix0 = max(0, int(np.floor((x_mm[0] - OFF[0]) / res[0]))); ix1 = min(cv.shape[0], int(np.ceil((x_mm[1] - OFF[0]) / res[0])))
    iz0 = max(0, int(np.floor((z_mm[0] - OFF[2]) / res[2]))); iz1 = min(cv.shape[2], int(np.ceil((z_mm[1] - OFF[2]) / res[2])))
    a = np.asarray(cv[ix0:ix1, iy:iy + 1, iz0:iz1])[:, 0, :, 0]  # (x, z)
    img = a.T[::-1]  # rows: z descending (superior at top); cols: x ascending (left hemisphere on the left)
    meta = dict(mip=mip, scale=cv.scale['key'], res_mm=res.tolist(), y_index=iy,
                y_mm=float(iy * res[1] + OFF[1]), y_mm_centre=float((iy + 0.5) * res[1] + OFF[1]),
                x_mm=[float(ix0 * res[0] + OFF[0]), float(ix1 * res[0] + OFF[0])],
                z_mm=[float(iz0 * res[2] + OFF[2]), float(iz1 * res[2] + OFF[2])], voxel_box=[[ix0, iy, iz0], [ix1, iy + 1, iz1]],
                shape=list(img.shape))
    return img, meta


def step_section(M):
    from PIL import Image
    v, f, lab = hemi('left')
    m, cut, rng = anterior_third(v, lab)
    y0 = (cut + rng[1]) / 2  # middle of the anterior third
    near = m & (np.abs(v[:, 1] - y0) < 0.6)
    cx, cz = v[near, 0].mean(), v[near, 2].mean()
    # whole coronal section, published 80 um level
    img80, m80 = bigbrain_slice(2, y0, (-75, 75), (-62, 70))
    np.save(CACHE / 'section80.npy', img80)
    Image.fromarray(img80).save(OUT / 'section80.jpg', quality=88)
    # temporal lobe at full resolution (20 um level), 24 mm square around the MTG in this plane
    h = 12.0
    img20, m20 = bigbrain_slice(0, y0, (cx - h, cx + h), (cz - h, cz + h))
    np.save(CACHE / 'section20.npy', img20)
    Image.fromarray(img20).save(OUT / 'section20.jpg', quality=90)
    # where the left/right pial surfaces cross this plane, for the overlay check (not drawn on the page)
    M['section'] = dict(plane='coronal (constant y), the original cutting plane of BigBrain', y_target_mm=float(y0),
                        mtg_centre_in_plane_mm=[float(cx), float(cz)], overview=dict(file='section80.jpg', **m80),
                        detail=dict(file='section20.jpg', **m20), jpeg_quality={'section80.jpg': 88, 'section20.jpg': 90},
                        source='BigBrain 2015 release, 8-bit precomputed volume (neuroglancer.humanbrainproject.eu)',
                        note='80 um level is the publisher\'s downsampled volume (averages 4 sections); 20 um level is one section')
    print('section y', y0, '80um', img80.shape, '20um', img20.shape)


def plane_cut(v, f, y):
    """Exact segments where triangle mesh (v, f) crosses the plane y = const. Returns (k, 2, 2) as (x, z) and the triangle ids."""
    s = v[f, 1] - y  # (n, 3)
    hit = (s.min(1) < 0) & (s.max(1) > 0)
    segs, tid = [], np.nonzero(hit)[0]
    for t in tid:
        p = []
        for a, b in ((0, 1), (1, 2), (2, 0)):
            sa, sb = s[t, a], s[t, b]
            if (sa < 0) != (sb < 0):
                w = sa / (sa - sb); q = v[f[t, a]] + w * (v[f[t, b]] - v[f[t, a]]); p.append((q[0], q[2]))
        segs.append(p[:2])
    return np.array(segs), tid


def step_overlay(M):
    """DKT middle temporal gyrus where the full-resolution pial surface crosses the section plane (drawn on the section)."""
    y = M['section']['overview']['y_mm_centre']
    out = {}
    for side in ('left', 'right'):
        v, f, lab = hemi(side)
        m, cut, rng = anterior_third(v, lab)
        segs, tid = plane_cut(v, f, y)
        mtg = (lab[f[tid]] == MTG).all(1)
        out[side] = dict(pial=np.round(segs, 3).reshape(-1).tolist(), mtg=np.round(segs[mtg], 3).reshape(-1).tolist(),
                         pial_segments=int(len(segs)), mtg_segments=int(mtg.sum()), plane_in_anterior_third=bool(y >= cut))
        print(side, len(segs), 'pial segments,', int(mtg.sum()), 'MTG; plane in anterior third:', y >= cut)
    (OUT / 'overlay.json').write_text(json.dumps(out))
    M['overlay'] = dict(file='overlay.json', y_mm=y, format='flat [x0, z0, x1, z1, ...] in mm (histological space)',
                        source='full-resolution pial surface (327,680 triangles) cut exactly by the section plane; DKT40 labels')


def read_all(url, mip, slab=None):
    from cloudvolume import CloudVolume
    cv = CloudVolume(url, mip=mip, use_https=True, progress=False, fill_missing=True, cache=False)
    return cv


def step_cells(M):
    from cloudvolume import CloudVolume
    cv = read_all(H01 + 'cell_bodies', 4)  # 2048 x 2048 x 2112 nm
    res = np.array(cv.resolution, float) / 1000; X, Y, Z = cv.shape[:3]
    cnt = np.zeros(1, np.int64); sx = cnt.astype(float); sy = sx.copy(); sz = sx.copy()
    t = time.time()
    for x0 in range(0, X, 256):
        a = np.asarray(cv[x0:min(X, x0 + 256), :, :])[..., 0].astype(np.int64)
        n = int(a.max()) + 1
        if n > len(cnt):
            cnt = np.pad(cnt, (0, n - len(cnt))); sx = np.pad(sx, (0, n - len(sx))); sy = np.pad(sy, (0, n - len(sy))); sz = np.pad(sz, (0, n - len(sz)))
        ii, jj, kk = np.nonzero(a); ids = a[ii, jj, kk]
        cnt += np.bincount(ids, minlength=len(cnt))[:len(cnt)]
        sx += np.bincount(ids, weights=ii + x0 + 0.5, minlength=len(cnt))[:len(cnt)]
        sy += np.bincount(ids, weights=jj + 0.5, minlength=len(cnt))[:len(cnt)]
        sz += np.bincount(ids, weights=kk + 0.5, minlength=len(cnt))[:len(cnt)]
        print(f'  cells x {x0}/{X}  {time.time() - t:.0f}s', flush=True)
    ids = np.nonzero(cnt)[0]; ids = ids[ids > 0]
    c = cnt[ids].astype(float)
    pos = np.stack([sx[ids] / c * res[0], sy[ids] / c * res[1], sz[ids] / c * res[2]], 1)  # um, voxel centres
    # The coarser scales of this layer were made by taking every other voxel (measured: the 1->2 um and 2->4 um levels
    # are each shifted by half a voxel). Voxel i of this scale is finest voxel i * f, so its centre is shifted back
    # by (res - res_finest) / 2 to sit on the finest grid.
    res0 = np.array(CloudVolume(H01 + 'cell_bodies', mip=0, use_https=True).resolution, float) / 1000
    grid_shift = (res - res0) / 2
    pos -= grid_shift
    vol = c * res.prod()  # um^3
    diam = (6 * vol / np.pi) ** (1 / 3)
    np.save(CACHE / 'cells.npy', np.column_stack([ids, pos, vol]))
    # layer of each cell: nearest voxel of the published layer segmentation at 2000 x 2000 x 2112 nm
    from cloudvolume import CloudVolume
    lv = CloudVolume(H01 + 'layers', mip=2, use_https=True, progress=False, fill_missing=True, cache=False)
    lres = np.array(lv.resolution, float) / 1000
    L = np.asarray(lv[:, :, :])[..., 0]
    np.save(CACHE / 'layers2000.npy', L)
    li = np.clip(np.floor(pos / lres).astype(int), 0, np.array(L.shape) - 1)
    layer = L[li[:, 0], li[:, 1], li[:, 2]].astype(np.uint8)
    # layer centroids and extents (for labels)
    lay = {}
    names = ['L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'WM']
    for k in range(1, 8):
        w = np.argwhere(L[::2, ::2, :] == k)
        if len(w) == 0: continue
        p = (w * [2, 2, 1] + 0.5) * lres
        lay[names[k - 1]] = dict(id=k, centroid_um=p.mean(0).round(1).tolist(), cells=int((layer == k).sum()),
                                 volume_mm3=float((L == k).sum() * lres.prod() / 1e9))
    ext = (np.array(cv.shape[:3]) * res).tolist()
    q = np.round(pos * 10).astype(np.uint16)  # 0.1 um
    dq = np.round(np.minimum(diam, 6553) * 10).astype(np.uint16)
    data, idx = pack([('pos', q), ('diam', dq), ('layer', layer)])
    (OUT / 'cells.bin').write_bytes(data)
    M['cells'] = dict(file='cells.bin', bytes=len(data), arrays=idx, count=int(len(ids)), units='pos 0.1 um (x, y, z); diam 0.1 um',
                      volume_extent_um=ext, scale_nm=cv.resolution.tolist(),
                      diameter='equivalent-sphere diameter from voxel count at 2.048 x 2.048 x 2.112 um (coarse)',
                      no_layer=int((layer == 0).sum()), layers=lay, grid_correction_um=(-grid_shift).tolist(),
                      grid_note='coarser scales are strided (half-voxel shift per level, measured); centroids moved to the finest grid',
                      source='H01 cell_bodies segmentation (gs://h01-release/data/20210601/cell_bodies), layers from data/20210601/layers')
    print('cells', len(ids), 'layer counts', {k: v['cells'] for k, v in lay.items()}, 'no layer', int((layer == 0).sum()))


def step_vessels(M):
    from cloudvolume import CloudVolume
    import fast_simplification
    cv = CloudVolume(H01 + 'blood_vessels_segmented', use_https=True, progress=False)
    import urllib.request
    props = 'https://storage.googleapis.com/h01-release/data/20210601/blood_vessels_segmented/segment_properties/info'
    b = urllib.request.urlopen(props).read()
    ids = [int(i) for i in json.loads(__import__('gzip').decompress(b) if b[:2] == b'\x1f\x8b' else b)['inline']['ids']]
    V, F, n, used, missing = [], [], 0, {}, []
    t = time.time()
    for k in range(0, len(ids), 50):
        try:
            ms = cv.mesh.get(ids[k:k + 50], lod=LOD)
        except Exception:  # a segment without a mesh: fetch one by one and count the missing ones
            ms = {}
            for sid in ids[k:k + 50]:
                try: ms.update(cv.mesh.get([sid], lod=LOD))
                except Exception: missing.append(sid)
        for sid, m in ms.items():
            if len(m.faces) == 0: continue
            V.append(m.vertices / 1000.0); F.append(m.faces + n); n += len(m.vertices); used[sid] = len(m.faces)
        print(f'  vessels {k + 50}/{len(ids)}  {time.time() - t:.0f}s', flush=True)
    V = np.concatenate(V).astype(np.float32); F = np.concatenate(F).astype(np.int32)
    full = len(F)
    target = 300000
    if full > target:
        V, F = fast_simplification.simplify(V, F, target_reduction=1 - target / full)
    np.save(CACHE / 'vessels_v.npy', V); np.save(CACHE / 'vessels_f.npy', F)
    lo = V.min(0) - 0.5; hi = V.max(0) + 0.5
    q = np.round((V - lo) / (hi - lo) * 65535).astype(np.uint16)
    data, idx = pack([('pos', q), ('tri', F.astype(np.uint32))])
    (OUT / 'vessels.bin').write_bytes(data)
    M['vessels'] = dict(file='vessels.bin', bytes=len(data), arrays=idx, bbox_um=[lo.tolist(), hi.tolist()], quant='uint16 over bbox_um',
                        segments=len(used), segments_listed=len(ids), segments_without_mesh=missing, triangles_dataset_lod=full, triangles=int(len(F)), lod=LOD,
                        simplified=f'quadric decimation from {full} to {len(F)} triangles for display' if full > target else 'none',
                        source='H01 blood_vessels_segmented meshes (multi-LOD Draco), gs://h01-release/data/20210601/blood_vessels_segmented')
    print('vessels', len(used), 'segments', full, '->', len(F), 'tris', len(data), 'bytes')


if __name__ == '__main__':
    steps = sys.argv[1:] or ['brain', 'section', 'overlay', 'cells', 'vessels']
    M = manifest()
    M['licence'] = {'bigbrain': 'CC BY-NC-SA 4.0 (Amunts et al. 2013, Science 340:1472). Derived files here carry the same licence.',
                    'h01': 'CC BY 4.0 (Shapson-Coe et al. 2024, Science 384:eadk4858)'}
    for s in steps:
        globals()['step_' + s](M); save_manifest({k: M[k] for k in ('licence', s)})
