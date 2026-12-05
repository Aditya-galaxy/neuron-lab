"""Segment (root) ids in seg_m1300 for the proofread neurons, looked up at each nucleus centre."""
import json, numpy as np, pandas as pd, concurrent.futures as cf
from cloudvolume import CloudVolume
cv = CloudVolume('precomputed://gs://iarpa_microns/minnie/minnie65/seg_m1300', use_https=True, progress=False, fill_missing=True)
n = pd.read_pickle('data/raw/node_data_v1.pkl').reset_index(drop=True)
def look(i):
    r = n.loc[i]; p = np.array([r.nucleus_x / 8, r.nucleus_y / 8, r.nucleus_z / 40]).astype(int)
    c = np.asarray(cv[p[0]-3:p[0]+4, p[1]-3:p[1]+4, p[2]:p[2]+1]).ravel(); c = c[c != 0]
    ids, k = np.unique(c, return_counts=True); return int(i), int(ids[np.argmax(k)])
with cf.ThreadPoolExecutor(16) as ex:
    roots = dict(ex.map(look, n.index[n.proofread_status.notna()].tolist()))
json.dump({str(k): v for k, v in roots.items()}, open('data/proof_roots.json', 'w'))
print(len(roots), len(set(roots.values())))
