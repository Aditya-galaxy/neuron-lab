"""Find real synapses between connected proofread neurons and build zoom scenes for them.

The full v1300 synapse table is a single 20 GB gzip stream (~12 h to download here), so synapses are located directly:
  1. take pairs the published connection table (Ding et al. 2025 edges) lists as connected, both proofread
  2. find where the sending cell's surface comes within 250 nm of the receiving cell's surface (lod-2 meshes)
  3. accept a contact only if the synaptic-cleft segmentation has a cleft touching BOTH cells there
Direction (which cell sends) comes from the published connection table.

Outputs web/public/data/synapses/<key>.{json,bin,_em.jpg} via build_synapse.build, and synapses/index.json.
"""
import json, os, sys
import numpy as np, pandas as pd
from scipy import ndimage
from scipy.spatial import cKDTree
from cloudvolume import CloudVolume

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "scripts"))
from build_synapse import build, CLEFT, KW  # noqa: E402

OUT = os.path.join(ROOT, "web", "public", "data", "synapses")
N_FEATURED = int(os.environ.get("N_FEATURED", 24))
SEG0 = CloudVolume("precomputed://gs://iarpa_microns/minnie/minnie65/seg_m1300", mip=0, **KW)
MESH = CloudVolume("precomputed://gs://iarpa_microns/minnie/minnie65/seg_m1300", **KW)

meta = json.load(open(os.path.join(ROOT, "web/public/data/neurons.json")))
N = meta["neurons"]
roots = {int(k): v for k, v in json.load(open(os.path.join(ROOT, "data/proof_roots.json"))).items()}
E = np.fromfile(os.path.join(ROOT, "web/public/data/edges.bin"), np.uint32).reshape(-1, 3)
pairs = [(int(a), int(b), int(s)) for a, b, s in E if int(a) in roots and int(b) in roots and a != b]
pairs.sort(key=lambda r: -r[2])
print("connected proofread pairs:", len(pairs), flush=True)

n = pd.read_pickle(os.path.join(ROOT, "data/raw/node_data_v1.pkl")).reset_index(drop=True)
pos_nm = n[["nucleus_x", "nucleus_y", "nucleus_z"]].to_numpy(float)
center_nm = (pos_nm.min(0) + pos_nm.max(0)) / 2  # same frame as build_data.py

_mesh = {}
def verts(root):
    if root not in _mesh:
        _mesh[root] = np.asarray(MESH.mesh.get(root, lod=2)[root].vertices, float)
    return _mesh[root]


def contact_sites(pre, post, max_sites=4):
    a, b = verts(pre), verts(post)
    d, _ = cKDTree(a).query(b, distance_upper_bound=250)
    c = b[np.isfinite(d)]
    if not len(c):
        return []
    cell = np.floor(c / 1500).astype(np.int64)
    _, inv, cnt = np.unique(cell, axis=0, return_inverse=True, return_counts=True)
    order = np.argsort(-cnt)[:max_sites]
    return [c[inv.ravel() == g].mean(0) for g in order]


def verify(site_nm, pre, post):
    """Return (cleft centre in nm, cleft voxel count) if a cleft touches both cells near site, else None."""
    half = np.array([640, 640, 400])
    res = np.array(CLEFT.resolution, float)
    lo, hi = np.floor((site_nm - half) / res).astype(int), np.ceil((site_nm + half) / res).astype(int)
    cl = np.asarray(CLEFT[lo[0]:hi[0], lo[1]:hi[1], lo[2]:hi[2]])[..., 0]
    if not cl.any():
        return None
    seg = np.asarray(SEG0[lo[0]:hi[0], lo[1]:hi[1], lo[2]:hi[2]])[..., 0]
    best = None
    for cid in np.unique(cl[cl != 0]):
        m = cl == cid
        ring = ndimage.binary_dilation(m, structure=np.ones((3, 3, 1), bool), iterations=3) & ~m
        labels = set(np.unique(seg[ring]).tolist())
        if pre in labels and post in labels and (best is None or m.sum() > best[1]):
            best = ((np.argwhere(m).mean(0) + lo) * res, int(m.sum()))
    return best


index, per_pre = [], {}
os.makedirs(OUT, exist_ok=True)
for a, b, nsyn in pairs:
    if len(index) >= N_FEATURED:
        break
    if per_pre.get(a, 0) >= 2:
        continue
    pre, post = roots[a], roots[b]
    try:
        found = None
        for site in contact_sites(pre, post):
            found = verify(site, pre, post)
            if found:
                break
    except Exception as e:  # network hiccup: skip the pair
        print("pair", a, b, "error", e, flush=True); continue
    if not found:
        print("pair", a, b, "no verified cleft", flush=True); continue
    c_nm, size = found
    key = f"p{a}_{b}"
    if not os.path.exists(os.path.join(OUT, f"{key}.json")):
        build(key, list(c_nm / [4, 4, 40]), pre, post, dict(size=size, pre=a, post=b, n_syn_pair=nsyn, method="contact+cleft"))
    per_pre[a] = per_pre.get(a, 0) + 1
    index.append(dict(key=key, pre=a, post=b, size=size, nsyn=nsyn, p=[round(float(v), 2) for v in (c_nm - center_nm) / 1000]))
    json.dump(index, open(os.path.join(OUT, "index.json"), "w"))  # usable while the rest build
    print(f"{len(index)}/{N_FEATURED}", key, "cleft voxels", size, flush=True)

for f in os.listdir(OUT):
    if f.startswith("test"):
        os.remove(os.path.join(OUT, f))
print("done:", len(index), "synapses", flush=True)
