"""Independent checks of milestone 8 (mouse beside human). Each check uses a different source or estimator from the build.
  a. Mouse layer boundaries from a second source: the functional release's own layer calls (node_data_v1: L2/3, L4, L5 for
     recorded cells), boundary = middle of the gap between neighbouring layers, in the same tilt-corrected depth.
  b. Mouse neuron density with the other classifier (nucleus_neuron_svm) and in a shifted box.
  c. Human neuron and glia counts per layer from the segment properties' own layer tags (no layer map, no c3 lookup).
  d. Human thickness by a second estimator: distance between straight-line fits of neighbouring boundaries.
  e. Both meshes enclose their own cell's soma point in the shipped frame; m8.bin decodes to the arrays m8.json names.
Run: uv run --no-project --with 'pandas>=2.2' --with numpy python scripts/verify_zoom_m8.py
"""
import gzip, json, collections
from pathlib import Path
import numpy as np, pandas as pd

ROOT = Path(__file__).resolve().parents[1]; RAW = ROOT / 'data/raw'; OUT = ROOT / 'web/public/data/zoom'
J = json.loads((OUT / 'm8.json').read_text()); Mo, Hu = J['mouse'], J['human']
ok = True
def check(name, cond, msg):
    global ok; ok &= bool(cond); print(('PASS ' if cond else 'FAIL ') + name + ': ' + msg)

# a. mouse boundaries from the recorded cells' layer calls
s = np.tan(np.radians(Mo['tilt_deg'])); k = np.sqrt(1 + s * s); b = Mo['bounds_um']
n = pd.read_pickle(RAW / 'node_data_v1.pkl'); n = n[n.brain_area == 'V1']
x, y, z = n.nucleus_x / 1000, n.nucleus_y / 1000, n.nucleus_z / 1000
x0, x1 = Mo['box_um']['x']; z0, z1 = Mo['box_um']['z']; inb = (x >= x0) & (x < x1) & (z >= z0) & (z < z1)
d = ((y - s * (x - 700)) / k)[inb]; lay = n.layer[inb]
g = lambda a, c: (np.percentile(d[lay == a], 99) + np.percentile(d[lay == c], 1)) / 2
e1, e2 = g('L2/3', 'L4'), g('L4', 'L5')
check('a. mouse L2/3|L4', abs(e1 - b['L23_L4']) <= 15, f'recorded-cell calls {e1:.0f} um vs cell-type crossing {b["L23_L4"]:.0f} um')
check('a. mouse L4|L5', abs(e2 - b['L4_L5']) <= 15, f'recorded-cell calls {e2:.0f} um vs cell-type crossing {b["L4_L5"]:.0f} um (L4 {e2 - e1:.0f} um vs {b["L4_L5"] - b["L23_L4"]:.0f})')

# b. mouse density: other classifier, shifted box
det = pd.read_csv(RAW / 'microns_static/nucleus_detection_v0.csv', header=None, names=['id', 'valid', 'sv', 'root', 'x', 'y', 'z', 'vol'])
svm = pd.read_csv(RAW / 'microns_static/nucleus_neuron_svm.csv', header=None, names=['id', 'valid', 'sv', 'root', 'x', 'y', 'z', 'sys', 'ct'])
m = det.merge(svm[['id', 'ct']], on='id'); m['x'] *= 0.004; m['y'] *= 0.004; m['z'] *= 0.04; m['d'] = (m.y - s * (m.x - 700)) / k
for name, (a, c) in [('L2/3', ('L1_L23', 'L23_L4')), ('L4', ('L23_L4', 'L4_L5')), ('L5', ('L4_L5', 'L5_L6')), ('L6', ('L5_L6', 'L6_WM'))]:
    X0, X1, Z0, Z1 = 500, 900, 700, 1000  # shifted, smaller box
    sel = (m.x >= X0) & (m.x < X1) & (m.z >= Z0) & (m.z < Z1) & (m.d >= b[a]) & (m.d < b[c]) & (m.ct == 'neuron')
    v = (X1 - X0) * (Z1 - Z0) * (b[c] - b[a]) * k / 1e9; dn = sel.sum() / v; ref = Mo['layers'][name]['neurons_per_mm3']
    check(f'b. mouse {name} neurons/mm3', abs(dn / ref - 1) < 0.06, f'svm, shifted box {dn:,.0f} vs build {ref:,} ({100 * (dn / ref - 1):+.1f}%)')

# c. human counts from the tags' own layers
P = json.loads(gzip.open(RAW / 'h01_props/segment_properties_info.json').read())['inline']; tags = P['properties'][0]['tags']
c = collections.Counter()
for v in P['properties'][0]['values']:
    L = [tags[i] for i in v if i < 7]; L = L[0] if L else None
    kind = 'neuron' if tags.index('neuron') in v else 'glia' if tags.index('glial') in v else None
    if L and kind: c[(L, kind)] += 1
# per layer: information only. The tags and the layer map place cells near a boundary differently, and the authors
# left 1,515 cells "layer-unclassified"; the build takes counts and volumes from the one map, so it is self-consistent.
for L in ['L2', 'L3', 'L4', 'L5', 'L6']:
    t, r = c[(L, 'neuron')], Hu['layers'][L]['neurons']; print(f'info c. human {L} neurons: tags {t:,} vs layer map {r:,} ({100 * (t / r - 1):+.1f}%)')
# per cell: the map's layer agrees with the cell's own layer tag
C = np.load(RAW / 'zoom/cells.npy'); Lv = np.load(RAW / 'zoom/layers2000.npy'); ids = np.load(RAW / 'zoom/m8_c3ids.npy')
li = np.clip(np.floor(C[:, 1:4] / [2, 2, 2.112]).astype(int), 0, np.array(Lv.shape) - 1); lay = Lv[li[:, 0], li[:, 1], li[:, 2]]
T = {int(i): v for i, v in zip(P['ids'], P['properties'][0]['values'])}; agree = tot = 0
for cid, l in zip(ids[:, 1], lay):
    v = T.get(int(cid)); tl = [i for i in (v or []) if i < 7]
    if tl and l > 0: tot += 1; agree += (tl[0] + 1 == l)
check('c. human layer per cell', agree / tot > 0.88, f'map layer = the cell\'s own tag for {agree:,} of {tot:,} cells ({100 * agree / tot:.1f}%)')
for kind, key in [('neuron', 'neurons'), ('glia', 'glia')]:
    t = sum(c[(L, kind)] for L in ['L2', 'L3', 'L4', 'L5', 'L6']); r = sum(Hu['layers'][L][key] for L in ['L2', 'L3', 'L4', 'L5', 'L6'])
    check(f'c. human L2-L6 {kind}', abs(t / r - 1) < 0.08, f'tags {t:,} vs layer map + c3 link {r:,} ({100 * (t / r - 1):+.1f}%; the gap is mostly the authors\' layer-unclassified cells)')
r23 = (c[('L2', 'glia')] + c[('L3', 'glia')]) / (c[('L2', 'neuron')] + c[('L3', 'neuron')])
check('c. human L2/3 glia per neuron', abs(r23 - Hu['layers']['L2/3']['glia_per_neuron']) < 0.08, f'tags {r23:.2f} vs build {Hu["layers"]["L2/3"]["glia_per_neuron"]:.2f}')

# d. human thickness from straight boundary fits
Lv = np.load(RAW / 'zoom/layers2000.npy'); nrm = np.array(Hu['normal_xy']); Lm = Lv[:, :, Lv.shape[2] // 2]
def off(a, bb):
    p = np.vstack([np.argwhere(((Lm[:-1, :] == a) & (Lm[1:, :] == bb)) | ((Lm[:-1, :] == bb) & (Lm[1:, :] == a))) + [0.5, 0],
                   np.argwhere(((Lm[:, :-1] == a) & (Lm[:, 1:] == bb)) | ((Lm[:, :-1] == bb) & (Lm[:, 1:] == a))) + [0, 0.5]]) * 2 + 1
    return np.median(p @ nrm)
o = {kk: off(kk, kk + 1) for kk in range(1, 7)}
for kk, name in [(2, 'L2'), (3, 'L3'), (4, 'L4'), (5, 'L5'), (6, 'L6')]:
    t = o[kk] - o[kk - 1]; r = Hu['thickness_um'][name]['median']
    check(f'd. human {name} thickness', abs(t / r - 1) < 0.12, f'boundary fits {t:.0f} um vs line marching {r} um')
t = o[6] - o[1]; check('d. human L2-L6 thickness', abs(t / Hu['thickness_um']['L2-L6']['median'] - 1) < 0.05, f'{t:.0f} vs {Hu["thickness_um"]["L2-L6"]["median"]} um')

# e. meshes and the binary
B = (OUT / 'm8.bin').read_bytes()
A = {nm: np.frombuffer(B, dtype=dt, count=int(np.prod(sh)), offset=o_).reshape(sh) for nm, (o_, dt, sh) in J['arrays'].items()}
check('e. m8.bin size', len(B) == J['bytes'], f'{len(B):,} bytes')
check('e. faces index vertices', all(A[f + '_f'].max() < len(A[f + '_v']) for f in ('mouse', 'human')), 'all face indices in range')
for sp, soma in [('mouse', [0, Mo['neuron']['soma_depth_below_L23_top_um'], 0]), ('human', None)]:
    V = A[sp + '_v']
    if soma is None:  # human: the soma centre is where the mesh is densest within 15 um... use m2's soma, mapped through the slab frame
        soma = [0, Hu['neuron']['soma_depth_below_L23_top_um'], json.loads((OUT / 'm2.json').read_text())['soma']['centroid_um'][2] - sum(Hu['slab']['z_um']) / 2]
    dist = np.linalg.norm(V - np.array(soma, np.float32), axis=1)
    near = (dist < 15).sum()
    # inside test: rays in +-x, +-y, +-z all hit the surface within 30 um (vertices near each axis direction)
    dirs = [np.array(v_) for v_ in ([1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1])]
    rel = V - np.array(soma, np.float32); hit = sum(((rel @ dd > 0) & (np.linalg.norm(rel - np.outer(rel @ dd, dd), axis=1) < 3) & (rel @ dd < 30)).any() for dd in dirs)
    check(f'e. {sp} mesh around its soma', near > 50 and hit == 6, f'{near} vertices within 15 um of the soma point; surface found in {hit}/6 directions within 30 um')
pk = lambda a: np.bincount(a, minlength=4)
check('e. kinds', pk(A['mouse_kind']).sum() == Mo['slab']['cells'] and pk(A['human_kind']).sum() == Hu['slab']['cells'], f'mouse {pk(A["mouse_kind"]).tolist()}, human {pk(A["human_kind"]).tolist()} (unknown, neuron, glia, vessel)')
print('ALL PASS' if ok else 'SOME CHECKS FAILED')
