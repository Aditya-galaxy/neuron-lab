"""Fetch a higher-detail surface mesh of one proofread MICrONS neuron for the homepage figure.
    .venv/bin/python scripts/fetch_hires_mesh.py INDEX [LOD] [MAX_FACES]
Same lookup as build_data.py (segment under the nucleus, sanity-checked), but a finer level of detail and a lighter
decimation. Writes web/public/data/hires/<INDEX>.bin in the same format as meshes/<i>.bin (µm, centred)."""
import os, sys, numpy as np, pandas as pd
from cloudvolume import CloudVolume

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "web", "public", "data", os.environ.get("HIRES_DIR", "hires")); os.makedirs(OUT, exist_ok=True)
SEG = "precomputed://gs://iarpa_microns/minnie/minnie65/seg_m1300"
i, lod, maxf = int(sys.argv[1]), int(sys.argv[2]) if len(sys.argv) > 2 else 1, int(sys.argv[3]) if len(sys.argv) > 3 else 400000

n = pd.read_pickle(os.path.join(ROOT, "data/raw/node_data_v1.pkl")).reset_index(drop=True)
pos_nm = n[["nucleus_x", "nucleus_y", "nucleus_z"]].to_numpy(float)
center_nm = (pos_nm.min(0) + pos_nm.max(0)) / 2
cv = CloudVolume(SEG, use_https=True, progress=False, fill_missing=True)
r = n.loc[i]
p = np.array([r.nucleus_x / 8, r.nucleus_y / 8, r.nucleus_z / 40]).astype(int)
cut = np.asarray(cv[p[0]-3:p[0]+4, p[1]-3:p[1]+4, p[2]:p[2]+1]).ravel(); cut = cut[cut != 0]
ids, c = np.unique(cut, return_counts=True); sid = int(ids[np.argmax(c)])
m = cv.mesh.get(sid, lod=lod)[sid]
v, f = np.asarray(m.vertices, float), np.asarray(m.faces, np.int64)
print("segment", sid, "lod", lod, "faces", len(f), flush=True)
assert np.all((v.min(0) - 5000 <= pos_nm[i]) & (pos_nm[i] <= v.max(0) + 5000)), "mesh does not contain nucleus"
import pymeshlab
ms = pymeshlab.MeshSet(); ms.add_mesh(pymeshlab.Mesh(v, f.astype(np.int32)))
ms.meshing_remove_duplicate_vertices(); ms.meshing_remove_unreferenced_vertices()
if len(f) > maxf:
    ms.meshing_decimation_quadric_edge_collapse(targetfacenum=maxf, preservetopology=True, qualitythr=0.3, planarquadric=True)
m2 = ms.current_mesh(); v, f = m2.vertex_matrix(), m2.face_matrix()
vu = ((v - center_nm) / 1000.0).astype(np.float32)
with open(os.path.join(OUT, f"{i}.bin"), "wb") as fh:
    np.array([len(vu), len(f)], np.uint32).tofile(fh); vu.tofile(fh); np.asarray(f, np.uint32).tofile(fh)
print("wrote", len(vu), "vertices", len(f), "faces", flush=True)
