"""Human zoom, milestone 8: mouse beside human, at one scale.

Mouse: MICrONS cubic millimetre of mouse visual cortex (minnie65). Human: H01 temporal cortex. Each column is measured
in its own dataset's terms and stated as such:
  - layers. Mouse: boundaries where the dominant excitatory cell type changes (MICrONS cell-type model
    aibs_metamodel_celltypes_v661, machine), in depth measured along the normal to the layers (the layers tilt 4.9 deg
    in x); L1|L2/3 and L6|white matter where neuron density crosses half of its level just inside the layer.
    Human: the authors' published layer map (data/20210601/layers), thickness measured along the normal.
  - cells. Mouse: nucleus_detection_v0 (all nuclei over 25 um^3) with the metamodel's types; nucleus_neuron_svm as a
    second, independent neuron classifier. Human: cell_bodies segmentation, typed by the H01 authors' own cell labels
    (c3 segment properties: neuron / glial / blood-vessel cell / unknown), linked by reading c3 at each cell-body centre.
  - one pyramidal neuron each: the human one is the story's proofread cell 4582188328; the mouse one is chosen by rule
    (proofread whole cell, 23P, V1, inside the measurement box, soma nearest the middle of L2/3).
Densities are per mm^3 of tissue as each dataset's voxel size gives it; no correction for shrinkage.

Inputs (token-free public files; see docs/human-zoom.md): data/raw/microns_static/{nucleus_detection_v0.csv, nucleus_neuron_svm.csv,
celltypes_v1412.csv.gz (+_header.csv)}, data/raw/node_data_v1.pkl, data/raw/zoom/{cells.npy, layers2000.npy},
data/raw/h01_props/segment_properties_info.json.
Run: uv run --no-project --with 'pandas>=2.2' --with numpy --with cloud-volume --with fast-simplification python scripts/build_zoom_m8.py
"""
import gzip, json, sys, time
from pathlib import Path
import numpy as np, pandas as pd

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / 'data/raw'; MS = RAW / 'microns_static'; CACHE = RAW / 'zoom'
OUT = ROOT / 'web/public/data/zoom'
BOX = (450, 950, 650, 1050)  # mouse measurement box, um: x, z (inside V1, segmentation coverage even; checked below)
SLAB = 60.0                  # thickness of the displayed slab of cells, um (both columns)
HALFW = 250.0                # half-width of each displayed column, um
ABOVE = 110.0                # cells drawn from this far above the top of L2/3 (the mouse tissue ends ~108 um above it)
BELOW_WM = 150.0             # ... down to this far below the top of the white matter
MOUSE_CELL = 292713          # nucleus id, chosen by the rule above (re-checked in main)
HUMAN_CELL = 4582188328
FACES = 60000                # display simplification target, both meshes
K = {'neuron': 1, 'glia': 2, 'vessel': 3, 'unknown': 0}


def pack(parts):
    out, idx, pos = bytearray(), {}, 0
    for name, a in parts:
        a = np.ascontiguousarray(a); b = a.tobytes(); idx[name] = [pos, a.dtype.name, list(a.shape)]
        out += b; pos += len(b); pad = (-pos) % 4; out += b'\0' * pad; pos += pad
    return bytes(out), idx


def simplify(v, f, target=FACES):
    import fast_simplification
    if len(f) <= target: return v.astype(np.float32), f.astype(np.uint32), len(f)
    v2, f2 = fast_simplification.simplify(v.astype(np.float32), f.astype(np.int32), target_reduction=1 - target / len(f))
    return v2.astype(np.float32), f2.astype(np.uint32), len(f)


# ---------------------------------------------------------------- mouse
def mouse():
    det = pd.read_csv(MS / 'nucleus_detection_v0.csv', header=None, names=['id', 'valid', 'sv', 'root', 'x', 'y', 'z', 'vol'])
    svm = pd.read_csv(MS / 'nucleus_neuron_svm.csv', header=None, names=['id', 'valid', 'sv', 'root', 'x', 'y', 'z', 'sys', 'ct'])
    hdr = [l.split(',')[0] for l in (MS / 'celltypes_v1412_header.csv').read_text().split()]
    typ = pd.read_csv(MS / 'celltypes_v1412.csv.gz', header=None, names=hdr)
    m = det.merge(svm[['id', 'ct']], on='id', how='left').merge(typ[['target_id', 'classification_system', 'cell_type']], left_on='id', right_on='target_id', how='left')
    m['x'] *= 0.004; m['y'] *= 0.004; m['z'] *= 0.040  # 4, 4, 40 nm voxels -> um
    x0, x1, z0, z1 = BOX
    B = m[(m.x >= x0) & (m.x < x1) & (m.z >= z0) & (m.z < z1)].copy()
    # coverage: nuclei per 100 um x 50 um column at depths 400-1050 um (no empty columns inside the box)
    cov = np.histogram2d(B.x[(B.y > 400) & (B.y < 1050)], B.z[(B.y > 400) & (B.y < 1050)], bins=[np.arange(x0, x1 + 1, 100), np.arange(z0, z1 + 1, 50)])[0]
    T = B[B.cell_type.notna()]

    # tilt: the 23P|4P crossing (equal counts) in each 100 um of x
    bx = []
    for xa in range(x0, x1, 100):
        s_ = T[(T.x >= xa) & (T.x < xa + 100)]; ys = np.arange(450, 800, 2.0)
        ca = np.array([((s_.cell_type == '23P') & (abs(s_.y - y) < 15)).sum() for y in ys]); cb = np.array([((s_.cell_type == '4P') & (abs(s_.y - y) < 15)).sum() for y in ys])
        i = np.nonzero((ca[:-1] > cb[:-1]) & (ca[1:] <= cb[1:]))[0]; bx.append((xa + 50, float(ys[i[0]])))
    s = float(np.polyfit(*np.array(bx).T, 1)[0]); k = np.sqrt(1 + s * s)
    for D in (m, B, T): D['d'] = (D.y - s * (D.x - 700)) / k; D['u'] = ((D.x - 700) + s * D.y) / k
    T = B[B.cell_type.notna()]
    ys = np.arange(250, 1250, 2.0); w = 10
    slabvol = lambda h: (x1 - x0) * (z1 - z0) * h * k / 1e9  # mm^3 of a slab of normal thickness h inside the box

    def prof(sel, dd): return np.array([((abs(dd - y) < w) & sel).sum() for y in ys]) / slabvol(2 * w)
    c = lambda names: prof(T.cell_type.isin(names).values, T.d.values)
    p23, p4, p5, p6 = c(['23P']), c(['4P']), c(['5P-IT', '5P-ET', '5P-NP']), c(['6P-IT', '6P-CT'])
    neu = prof((B.ct == 'neuron').values, B.d.values)

    def x_(a, b, lo, hi):
        i = [j for j in range(len(ys) - 1) if lo < ys[j] < hi and a[j] > b[j] and a[j + 1] <= b[j + 1]]; return float(ys[i[0]])
    b23_4 = x_(p23, p4, 450, 750); b4_5 = x_(p4, p5, b23_4, 800); b5_6 = x_(p5, p6, b4_5, 1000)
    med23 = np.median(neu[(ys > b23_4 - 120) & (ys < b23_4)]); b1_23 = float(ys[np.nonzero((ys < b23_4) & (neu < med23 / 2))[0].max() + 1])
    med6 = np.median(neu[(ys > b5_6) & (ys < b5_6 + 120)]); b6_w = float(ys[np.nonzero((ys > b5_6) & (neu < med6 / 2))[0].min()])
    top = float(np.percentile(B.d, 0.05))
    bounds = dict(top_of_tissue=top, L1_L23=b1_23, L23_L4=b23_4, L4_L5=b4_5, L5_L6=b5_6, L6_WM=b6_w)
    kind = np.where(T.classification_system.isin(['excitatory_neuron', 'inhibitory_neuron']), 'neuron', np.where(T.cell_type == 'pericyte', 'vessel', 'glia'))
    T = T.assign(kind=kind)
    layers = {}
    for name, a, b in [('L2/3', b1_23, b23_4), ('L4', b23_4, b4_5), ('L5', b4_5, b5_6), ('L6', b5_6, b6_w)]:
        v = slabvol(b - a); sb = (B.d >= a) & (B.d < b); st = (T.d >= a) & (T.d < b)
        nn = int((st & (T.kind == 'neuron')).sum()); ng = int((st & (T.kind == 'glia')).sum())
        layers[name] = dict(thickness_um=round(b - a), volume_mm3=round(v, 5), neurons=nn, glia=ng, vessel_cells=int((st & (T.kind == 'vessel')).sum()),
                            nuclei_detected=int(sb.sum()), neurons_per_mm3=round(nn / v), glia_per_mm3=round(ng / v), glia_per_neuron=round(ng / nn, 3),
                            svm_neurons_per_mm3=round(int((sb & (B.ct == 'neuron')).sum()) / v))
    # the neuron, by rule
    nd = pd.read_pickle(RAW / 'node_data_v1.pkl')
    J = json.loads((ROOT / 'web/public/data/neurons.json').read_text())['neurons']
    has = {d['id'] for d in J if d.get('mesh')}
    nd = nd[nd.nucleus_id.isin(has) & (nd.proofread_status == 'whole_cell') & (nd.brain_area == 'V1')].merge(typ[['target_id', 'cell_type']], left_on='nucleus_id', right_on='target_id')
    nd = nd[nd.cell_type == '23P']
    nd['x'], nd['y'], nd['z'] = nd.nucleus_x / 1000, nd.nucleus_y / 1000, nd.nucleus_z / 1000
    nd = nd[(nd.x >= x0) & (nd.x < x1) & (nd.z >= z0) & (nd.z < z1)]
    nd['d'] = (nd.y - s * (nd.x - 700)) / k; nd['u'] = ((nd.x - 700) + s * nd.y) / k
    pick = nd.iloc[np.argmin(abs(nd.d - (b1_23 + b23_4) / 2))]
    assert int(pick.nucleus_id) == MOUSE_CELL, ('rule now picks', int(pick.nucleus_id))
    # display slab around the neuron
    zc = float(pick.z); u0 = float(pick.u)
    # display: from the whole table (the measurement box would clip the tilted column)
    Tm = m[m.cell_type.notna()]
    Tm = Tm.assign(kind=np.where(Tm.classification_system.isin(['excitatory_neuron', 'inhibitory_neuron']), 'neuron', np.where(Tm.cell_type == 'pericyte', 'vessel', 'glia')))
    D = Tm[(abs(Tm.z - zc) < SLAB / 2) & (abs(Tm.u - u0) < HALFW) & (Tm.d >= b1_23 - ABOVE) & (Tm.d < b6_w + BELOW_WM)]
    shown = dict(cells=len(D), nuclei_detected_in_slab=int(((abs(m.z - zc) < SLAB / 2) & (abs(m.u - u0) < HALFW) & (m.d >= b1_23 - ABOVE) & (m.d < b6_w + BELOW_WM)).sum()),
                 x_um=[round(float(D.x.min())), round(float(D.x.max()))])
    pos = np.column_stack([D.u - u0, D.d - b1_23, D.z - zc]).astype(np.float32)
    kd = D.kind.map(K).to_numpy(np.uint8)
    # mesh: the segment under the nucleus in seg_m1300 (as build_data.py), level 2
    from cloudvolume import CloudVolume
    cv = CloudVolume('precomputed://gs://iarpa_microns/minnie/minnie65/seg_m1300', use_https=True, progress=False, fill_missing=True)
    p = np.array([pick.nucleus_x / 8, pick.nucleus_y / 8, pick.nucleus_z / 40]).astype(int)
    cut = np.asarray(cv[p[0] - 3:p[0] + 4, p[1] - 3:p[1] + 4, p[2]:p[2] + 1]).ravel(); cut = cut[cut != 0]
    ids, cn = np.unique(cut, return_counts=True); sid = int(ids[np.argmax(cn)])
    mm = cv.mesh.get(sid, lod=2)[sid]; v = np.asarray(mm.vertices, float) / 1000; f = np.asarray(mm.faces, np.int64)
    mu = ((v[:, 0] - 700) + s * v[:, 1]) / k - u0; md = (v[:, 1] - s * (v[:, 0] - 700)) / k - b1_23; mz = v[:, 2] - zc
    V, F, nf = simplify(np.column_stack([mu, md, mz]), f)
    meas = dict(depth_extent_um=round(float(md.max() - md.min())), lateral_extent_um=round(float(mu.max() - mu.min())),
                soma_depth_below_L23_top_um=round(float(pick.d - b1_23)))
    J = dict(source='MICrONS minnie65 (mouse visual cortex): nucleus_detection_v0 and nucleus_neuron_svm (static CSVs, bossdb-open-data), aibs_metamodel_celltypes_v661 (static copy, materialization v1412), functional node_data_v1, seg_m1300 mesh',
             tilt_deg=round(float(np.degrees(np.arctan(s))), 2), tilt_fits=bx, box_um=dict(x=[x0, x1], z=[z0, z1]), coverage_min_max=[int(cov.min()), int(cov.max())],
             bounds_um={k_: round(v_, 1) for k_, v_ in bounds.items()}, layers=layers,
             neuron=dict(nucleus_id=MOUSE_CELL, segment=str(sid), cell_type='23P (machine)', proofread='whole_cell', area='V1', mesh_level=2, triangles_full=nf, triangles=len(F), **meas),
             slab=dict(thickness_um=SLAB, half_width_um=HALFW, z_um=round(zc, 1), above_L23_um=ABOVE, below_WM_um=BELOW_WM, **shown))
    print('mouse', json.dumps({k_: J[k_] for k_ in ('tilt_deg', 'bounds_um', 'coverage_min_max')}), flush=True)
    for n_, L in layers.items(): print('  ', n_, L)
    print('  neuron', J['neuron'], 'slab', J['slab'])
    return J, pos, kd, V, F


# ---------------------------------------------------------------- human
def human_c3_ids(C):
    """c3 segment at each cell-body centre (2 um level); a labelled id in the 3x3x3 neighbourhood if the centre misses."""
    f = CACHE / 'm8_c3ids.npy'
    if f.exists(): return np.load(f)
    from cloudvolume import CloudVolume
    tagged = set(int(i) for i in json.loads(gzip.open(RAW / 'h01_props/segment_properties_info.json').read())['inline']['ids'])
    cv = CloudVolume('gs://h01-release/data/20210601/c3', mip=[2048, 2048, 2112], use_https=True, progress=False, fill_missing=True)
    res = np.array(cv.resolution, float) / 1000; ij = np.floor(C[:, 1:4] / res).astype(int)
    out = np.zeros(len(C), np.uint64); how = np.zeros(len(C), np.uint64); X = cv.shape[0]
    for x0 in range(0, X, 192):
        x1 = min(X, x0 + 192); off = max(0, x0 - 1); a = np.asarray(cv[off:min(X, x1 + 1), :, :])[..., 0]
        for q in np.nonzero((ij[:, 0] >= x0) & (ij[:, 0] < x1))[0]:
            i, j, z = ij[q]; c = int(a[i - off, j, min(z, a.shape[2] - 1)])
            if c in tagged: out[q] = c; how[q] = 1; continue
            nb = [int(v) for v in a[max(0, i - off - 1):i - off + 2, max(0, j - 1):j + 2, max(0, z - 1):z + 2].ravel() if int(v) in tagged]
            if nb: vv, nn = np.unique(nb, return_counts=True); out[q] = vv[np.argmax(nn)]; how[q] = 2
        print('  c3 ids', x0, '/', X, flush=True)
    r = np.column_stack([C[:, 0].astype(np.uint64), out, how]); np.save(f, r); return r


def human():
    C = np.load(CACHE / 'cells.npy')  # id, x, y, z (um), volume
    L = np.load(CACHE / 'layers2000.npy'); res = np.array([2.0, 2.0, 2.112])
    P = json.loads(gzip.open(RAW / 'h01_props/segment_properties_info.json').read())['inline']
    tags = P['properties'][0]['tags']; tv = P['properties'][0]['values']
    T = {int(i): set(v) for i, v in zip(P['ids'], tv)}
    ti = {t: tags.index(t) for t in ('neuron', 'glial', 'blood-vessel-cell', 'unknown-type')}

    def kindof(cid):
        t = T.get(int(cid))
        if t is None: return 'unknown'
        return 'neuron' if ti['neuron'] in t else 'glia' if ti['glial'] in t else 'vessel' if ti['blood-vessel-cell'] in t else 'unknown'
    R = human_c3_ids(C); assert (R[:, 0] == C[:, 0].astype(np.uint64)).all()
    kind = np.array([kindof(c) if c else 'unknown' for c in R[:, 1]])
    # one c3 segment can hold several cell bodies (merged): count each body once, typed by its segment
    li = np.clip(np.floor(C[:, 1:4] / res).astype(int), 0, np.array(L.shape) - 1); lay = L[li[:, 0], li[:, 1], li[:, 2]].astype(int)
    # the normal to the layers: the L3|L4 boundary (middle section) fitted as a line
    zc = L.shape[2] // 2; Lm = L[:, :, zc]

    def bpts(a, b):
        return np.vstack([np.argwhere(((Lm[:-1, :] == a) & (Lm[1:, :] == b)) | ((Lm[:-1, :] == b) & (Lm[1:, :] == a))) + [0.5, 0],
                          np.argwhere(((Lm[:, :-1] == a) & (Lm[:, 1:] == b)) | ((Lm[:, :-1] == b) & (Lm[:, 1:] == a))) + [0, 0.5]]) * 2.0 + 1.0
    Pb = bpts(3, 4); _, _, vt = np.linalg.svd(Pb - Pb.mean(0)); tang = vt[0]; nrm = np.array([-tang[1], tang[0]])
    cen = {kk: np.argwhere(Lm == kk).mean(0) * 2 for kk in (1, 7)}
    if np.dot(cen[7] - cen[1], nrm) < 0: nrm = -nrm
    tang = np.array([nrm[1], -nrm[0]])  # (tangent, normal-down) has the same handedness as (x, y)
    # thickness of each layer along the normal, sampled through the whole slab
    step = 0.5; th = {kk: [] for kk in range(1, 8)}; th23 = []; th26 = []
    for z in range(3, L.shape[2] - 3, 4):
        Lz = L[:, :, z]
        for p0 in Pb[::max(1, len(Pb) // 200)]:
            ts = np.arange(-3000, 3000, step); pts = p0 + np.outer(ts, nrm); ij = np.floor(pts / 2.0).astype(int)
            ok = (ij[:, 0] >= 0) & (ij[:, 0] < Lz.shape[0]) & (ij[:, 1] >= 0) & (ij[:, 1] < Lz.shape[1]); lab = np.zeros(len(ts), int); lab[ok] = Lz[ij[ok, 0], ij[ok, 1]]

            def run(ks):
                w = np.nonzero(np.isin(lab, ks))[0]
                if not len(w): return None
                lo, hi = w.min(), w.max()
                if lo == 0 or hi == len(ts) - 1 or hi - lo + 1 != len(w): return None
                return lo, hi, lab[lo - 1], lab[hi + 1]
            for kk in range(2, 7):
                r = run([kk])
                if r and r[2] == kk - 1 and r[3] == kk + 1: th[kk].append((r[1] - r[0] + 1) * step)
            r = run([2, 3])
            if r and r[2] == 1 and r[3] == 4: th23.append((r[1] - r[0] + 1) * step)
            r = run([2, 3, 4, 5, 6])
            if r and r[2] == 1 and r[3] == 7: th26.append((r[1] - r[0] + 1) * step)
    names = {1: 'L1', 2: 'L2', 3: 'L3', 4: 'L4', 5: 'L5', 6: 'L6', 7: 'WM'}
    q = lambda v: dict(median=round(float(np.median(v))), p10=round(float(np.percentile(v, 10))), p90=round(float(np.percentile(v, 90))), lines=len(v))
    thick = {names[kk]: q(v) for kk, v in th.items() if v}; thick['L2/3'] = q(th23); thick['L2-L6'] = q(th26)
    # per-layer counts (layer of each cell body from the layer map) over the layer's whole volume in the map
    lv = {kk: float((L == kk).sum() * res.prod() / 1e9) for kk in range(1, 8)}
    layers = {}
    for name, ks in [('L1', [1]), ('L2/3', [2, 3]), ('L2', [2]), ('L3', [3]), ('L4', [4]), ('L5', [5]), ('L6', [6]), ('WM', [7])]:
        sel = np.isin(lay, ks); v = sum(lv[kk] for kk in ks); nn = int((sel & (kind == 'neuron')).sum()); ng = int((sel & (kind == 'glia')).sum())
        layers[name] = dict(volume_mm3=round(v, 5), cells=int(sel.sum()), neurons=nn, glia=ng, vessel_cells=int((sel & (kind == 'vessel')).sum()), unknown=int((sel & (kind == 'unknown')).sum()),
                            neurons_per_mm3=round(nn / v), glia_per_mm3=round(ng / v), glia_per_neuron=round(ng / nn, 3) if nn else None)
        if name in thick: layers[name]['thickness_um'] = thick[name]['median']
    # the column: 500 um wide, every boundary L1|L2 ... L6|WM inside the volume, the layers flattest (least spread of each
    # boundary's depth across the column, summed), in the slab's middle section
    M2 = json.loads((OUT / 'm2.json').read_text()); s0 = np.array(M2['soma']['centroid_um'])
    zlo = max(-s0[2], -SLAB / 2)  # the drawn slab: SLAB um of z around the neuron's soma, inside the volume
    zm = int((s0[2] + zlo + SLAB / 2) / res[2]); Lz = L[:, :, zm]  # boundaries at the slab's middle section
    tis = np.argwhere(Lz > 0) * 2.0 + 1; Ut, Dt = tis @ tang, tis @ nrm

    def bdepths(u, zz=zm, lo=None, hi=None):
        ts = np.arange(Dt.min() - 50, Dt.max() + 50, 1.0); P2 = u * tang + np.outer(ts, nrm); ij = np.floor(P2 / 2.0).astype(int)
        ok = (ij[:, 0] >= 0) & (ij[:, 0] < L.shape[0]) & (ij[:, 1] >= 0) & (ij[:, 1] < L.shape[1]); lab = np.zeros(len(ts), int); lab[ok] = L[ij[ok, 0], ij[ok, 1], zz]
        out = {}
        for a in range(1, 7):
            i = np.nonzero((lab[:-1] == a) & (lab[1:] == a + 1))[0]
            if len(i): out[a] = float(ts[i[0]] + 0.5)
        w = np.nonzero(lab > 0)[0]; out['top'] = float(ts[w.min()]) if len(w) else None
        return out
    grid = {round(float(u)): bdepths(u) for u in np.arange(Ut.min(), Ut.max(), 10.0)}
    best = None
    for uc in grid:
        cols = [grid.get(uc + du) for du in range(-int(HALFW), int(HALFW) + 1, 10)]
        if any(c_ is None or any(a not in c_ for a in range(1, 7)) for c_ in cols): continue
        spread = sum(max(c_[a] for c_ in cols) - min(c_[a] for c_ in cols) for a in range(1, 7))
        if best is None or spread < best[0]: best = (spread, uc)
    spread, uc = best; d0 = grid[uc][1]  # depth (along the normal) of L1|L2 at the column's centre
    # the neuron: its own depth below the top of L2 on the normal line through its soma
    u_s = float(s0[:2] @ tang); z_i = int(s0[2] / res[2]); bs = bdepths(u_s, z_i)
    d_soma_from_L12 = float(s0[:2] @ nrm) - bs[1]
    U = C[:, 1:3] @ tang - uc; Dd = C[:, 1:3] @ nrm - d0; Z = C[:, 3] - s0[2]
    zsel = (Z >= zlo) & (Z < zlo + SLAB)
    wm = grid[uc][6] - d0
    sel = zsel & (abs(U) < HALFW) & (Dd >= -ABOVE) & (Dd < wm + BELOW_WM)
    pos = np.column_stack([U[sel], Dd[sel], Z[sel] - (zlo + SLAB / 2)]).astype(np.float32)
    kd = np.array([K[x] for x in kind[sel]], np.uint8)
    curves = {}
    for a in list(range(1, 7)) + ['top']:
        key = 'top of tissue' if a == 'top' else f'{names[a]}|{names[a + 1]}'
        curves[key] = [[du, round(grid[uc + du][a] - d0, 1)] for du in range(-int(HALFW), int(HALFW) + 1, 10) if grid.get(uc + du) and grid[uc + du].get(a) is not None]
    from cloudvolume import CloudVolume
    mm = CloudVolume('gs://h01-release/data/20210601/proofread_104', use_https=True, progress=False).mesh.get([HUMAN_CELL], lod=2)[HUMAN_CELL]
    v = np.asarray(mm.vertices, float) / 1000; f = np.asarray(mm.faces, np.int64)
    mu = v[:, :2] @ tang - u_s; md = v[:, :2] @ nrm - bs[1]; mz = v[:, 2] - (s0[2] + zlo + SLAB / 2)  # soma column, depth below its own L1|L2
    V, F, nf = simplify(np.column_stack([mu, md, mz]), f)
    meas = dict(depth_extent_um=round(float(md.max() - md.min())), lateral_extent_um=round(float(mu.max() - mu.min())), soma_depth_below_L23_top_um=round(d_soma_from_L12))
    J = dict(source='H01 (human temporal cortex): cell_bodies, layers, c3 segment properties (the authors\' cell labels), proofread_104 mesh',
             normal_xy=nrm.round(5).tolist(), thickness_um=thick, layers=layers,
             link=dict(cells=len(C), centre_hits=int((R[:, 2] == 1).sum()), neighbour_hits=int((R[:, 2] == 2).sum()), unlinked=int((R[:, 2] == 0).sum()),
                       kinds={kk: int((kind == kk).sum()) for kk in K}),
             neuron=dict(cell=str(HUMAN_CELL), tags=M2['tags'], mesh_level=2, triangles_full=nf, triangles=len(F), **meas),
             column=dict(rule='500 um wide; every boundary L1|L2 to L6|WM inside the volume; least summed spread of the boundary depths across it (slab middle section)',
                         centre_u_um=uc, boundary_spread_um=round(spread), neuron_u_um=round(u_s), neuron_shift_um=round(u_s - uc), depths_um={names[a] + '|' + names[a + 1]: round(grid[uc][a] - d0, 1) for a in range(1, 7)}),
             slab=dict(thickness_um=SLAB, half_width_um=HALFW, z_um=[round(float(s0[2] + zlo), 1), round(float(s0[2] + zlo + SLAB), 1)], cells=int(sel.sum()), above_L23_um=ABOVE, below_WM_um=BELOW_WM),
             curves=curves)
    print('human thickness', thick, flush=True)
    for n_, L_ in layers.items(): print('  ', n_, L_)
    print('  link', J['link'], 'neuron', J['neuron'], 'slab', J['slab'], 'column', J['column'])
    return J, pos, kd, V, F


def main():
    t = time.time()
    Jm, pm, km, Vm, Fm = mouse()
    Jh, ph, kh, Vh, Fh = human()
    data, idx = pack([('mouse_pos', pm), ('mouse_kind', km), ('human_pos', ph), ('human_kind', kh),
                      ('mouse_v', Vm), ('mouse_f', Fm), ('human_v', Vh), ('human_f', Fh)])
    (OUT / 'm8.bin').write_bytes(data)
    J = dict(file='m8.bin', bytes=len(data), arrays=idx, kinds={str(v): k for k, v in K.items()},
             frame='per column: x across the layers (um, 0 at the neuron), y depth along the normal to the layers (um, 0 at the top of L2/3, down positive), z across the slab (um, 0 mid-slab)',
             densities_note='per mm^3 of tissue as each dataset gives it (voxel sizes as published); no correction for shrinkage during preparation',
             mouse=Jm, human=Jh)
    (OUT / 'm8.json').write_text(json.dumps(J, indent=1))
    print(f'wrote m8.bin {len(data):,} bytes, m8.json  ({time.time() - t:.0f}s)')


if __name__ == '__main__':
    main()
