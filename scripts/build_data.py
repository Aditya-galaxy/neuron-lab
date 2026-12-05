"""Build the Neuron Lab dataset from the public MICrONS release (mouse visual cortex).

Outputs (web/public/data):
  neurons.json      per-neuron metadata (position in µm, layer, area, tuning)
  activity.bin      uint8 [n_neurons x 120] trial-averaged measured response (in vivo), min-max per neuron
  edges.bin         uint32 [n_edges x 3] (pre_idx, post_idx, n_synapses) for measured connected pairs
  meshes/<i>.bin    simplified neuron surface: header(u32 nv, u32 nf) + f32 xyz(µm) + u32 faces
  em_slice.jpg      real electron-microscope section through the volume (+ em_slice.json placement)
"""
import json, os, sys, concurrent.futures as cf
import numpy as np, pandas as pd
from cloudvolume import CloudVolume

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "web", "public", "data")
os.makedirs(os.path.join(OUT, "meshes"), exist_ok=True)
SEG = "precomputed://gs://iarpa_microns/minnie/minnie65/seg_m1300"
EM = "precomputed://gs://iarpa_microns/minnie/minnie65/em"
TARGET_FACES = 14000
import threading
MESHLAB_LOCK = threading.Lock()  # pymeshlab is not thread-safe

n = pd.read_pickle(os.path.join(ROOT, "data/raw/node_data_v1.pkl")).reset_index(drop=True)
e = pd.read_pickle(os.path.join(ROOT, "data/raw/edge_data_v1.pkl"))
e = e[e.population == "Connected"]

pos_nm = n[["nucleus_x", "nucleus_y", "nucleus_z"]].to_numpy(float)
center_nm = (pos_nm.min(0) + pos_nm.max(0)) / 2
to_um = lambda p: (np.asarray(p, float) - center_nm) / 1000.0  # µm, centred; y = cortical depth (pia -> white matter)

# ---- activity (measured, trial-averaged) ----
act = np.stack(n.in_vivo_mean_resp.to_numpy()).astype(float)
lo, hi = act.min(1, keepdims=True), act.max(1, keepdims=True)
act8 = np.round(255 * (act - lo) / np.maximum(hi - lo, 1e-9)).astype(np.uint8)
act8.tofile(os.path.join(OUT, "activity.bin"))

# ---- edges (measured synaptic connections) ----
idx = {nid: i for i, nid in enumerate(n.nucleus_id)}
E = np.array([(idx[a], idx[b], s) for a, b, s in zip(e.pre_nucleus_id, e.post_nucleus_id, e.n_synapses)
              if a in idx and b in idx], dtype=np.uint32)
E.tofile(os.path.join(OUT, "edges.bin"))

# ---- meshes for proofread neurons ----
cv = CloudVolume(SEG, use_https=True, progress=False, fill_missing=True)
proof = n.index[n.proofread_status.notna()].tolist()

def fetch(i):
    path = os.path.join(OUT, "meshes", f"{i}.bin")
    if os.path.exists(path):
        return i, "cached"
    r = n.loc[i]
    p = np.array([r.nucleus_x / 8, r.nucleus_y / 8, r.nucleus_z / 40]).astype(int)
    cut = np.asarray(cv[p[0]-3:p[0]+4, p[1]-3:p[1]+4, p[2]:p[2]+1]).ravel()
    cut = cut[cut != 0]
    if not len(cut):
        return i, "no segment at nucleus"
    ids, c = np.unique(cut, return_counts=True)
    sid = int(ids[np.argmax(c)])
    m = cv.mesh.get(sid, lod=3)[sid]
    v, f = np.asarray(m.vertices, float), np.asarray(m.faces, np.int64)
    # sanity: the mesh must enclose the nucleus point we looked it up from
    if not np.all((v.min(0) - 5000 <= pos_nm[i]) & (pos_nm[i] <= v.max(0) + 5000)):
        return i, "mesh does not contain nucleus"
    with MESHLAB_LOCK:
        import pymeshlab  # robust decimation for thin tube-like neurites (quadric alone stalls on draco seams)
        ms = pymeshlab.MeshSet(); ms.add_mesh(pymeshlab.Mesh(v, f.astype(np.int32)))
        ms.meshing_remove_duplicate_vertices(); ms.meshing_remove_unreferenced_vertices()
        if len(f) > TARGET_FACES:
            ms.meshing_decimation_quadric_edge_collapse(targetfacenum=TARGET_FACES, preservetopology=False,
                                                        qualitythr=0.1, planarquadric=True)
        m2 = ms.current_mesh(); v, f = m2.vertex_matrix(), m2.face_matrix()
    vu = to_um(v).astype(np.float32)
    with open(path, "wb") as fh:
        np.array([len(vu), len(f)], np.uint32).tofile(fh)
        vu.tofile(fh)
        np.asarray(f, np.uint32).tofile(fh)
    return i, f"ok seg={sid} faces={len(f)}"

mesh_ok = []
with cf.ThreadPoolExecutor(8) as ex:
    for i, msg in ex.map(fetch, proof):
        print(i, msg, flush=True)
        if msg.startswith("ok") or msg == "cached":
            mesh_ok.append(i)

# ---- neuron metadata ----
def f(x, nd=3):
    return None if pd.isna(x) else round(float(x), nd)
P = to_um(pos_nm)
neurons = [dict(i=i, id=int(r.nucleus_id), p=[round(c, 1) for c in P[i]], layer=str(r.layer),
                area=str(r.brain_area), proof=None if pd.isna(r.proofread_status) else str(r.proofread_status),
                ori=f(r.pref_ori_iv, 1), osi=f(r.osi_iv), fit=f(r.cc_norm_cvt), mesh=i in mesh_ok)
           for i, r in n.iterrows()]

# ---- real EM section (grayscale tissue) through the middle of the volume ----
em = CloudVolume(EM, mip=5, use_https=True, progress=False, fill_missing=True)  # 256x256x40 nm
res = np.array(em.resolution, float)
lo_nm, hi_nm = pos_nm.min(0) - 40000, pos_nm.max(0) + 40000
zc = int(center_nm[2] / res[2])
x0, x1 = int(lo_nm[0] / res[0]), int(hi_nm[0] / res[0])
y0, y1 = int(lo_nm[1] / res[1]), int(hi_nm[1] / res[1])
bb = em.bounds
x0, y0 = max(x0, bb.minpt[0]), max(y0, bb.minpt[1]); x1, y1 = min(x1, bb.maxpt[0]), min(y1, bb.maxpt[1])
img = np.asarray(em[x0:x1, y0:y1, zc:zc+1])[:, :, 0, 0].T  # rows = y
from PIL import Image
img = img.astype(float)
tissue = img > 8  # outside the imaged volume is black
lo_p, hi_p = np.percentile(img[tissue], [0.5, 99.7])
img = np.where(tissue, np.clip((img - lo_p) / (hi_p - lo_p), 0, 1) * 250 + 5, 0)  # keep tissue >= 5, outside = 0
im = Image.fromarray(img.astype(np.uint8))
if im.width > 4096:
    im = im.resize((4096, int(im.height * 4096 / im.width)), Image.LANCZOS)
im.save(os.path.join(OUT, "em_slice.jpg"), quality=88)
c0, c1 = to_um([x0 * res[0], y0 * res[1], zc * res[2]]), to_um([x1 * res[0], y1 * res[1], zc * res[2]])
json.dump(dict(min=[round(c, 1) for c in c0], max=[round(c, 1) for c in c1], nm_per_px=float(res[0])),
          open(os.path.join(OUT, "em_slice.json"), "w"))

json.dump(dict(source="MICrONS minnie65 (mouse visual cortex), Ding et al. 2025 functional connectomics release; "
                      "segmentation v1300; EM mip5",
               bins=int(act.shape[1]), n=len(neurons), meshes=len(mesh_ok), edges=int(len(E)),
               neurons=neurons), open(os.path.join(OUT, "neurons.json"), "w"), separators=(",", ":"))
print("neurons", len(neurons), "meshes", len(mesh_ok), "edges", len(E), "em", im.size)
