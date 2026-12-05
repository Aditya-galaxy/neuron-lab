import time, numpy as np, pandas as pd
from cloudvolume import CloudVolume
cv=CloudVolume('precomputed://gs://iarpa_microns/minnie/minnie65/seg_m1300', use_https=True, progress=False, mip=0, fill_missing=True)
print(cv.mesh.__class__.__name__, cv.meta.info.get('mesh'))
n=pd.read_pickle('data/raw/node_data_v1.pkl')
r=n[n.proofread_status=='whole_cell'].iloc[0]
p=np.array([r.nucleus_x/8, r.nucleus_y/8, r.nucleus_z/40]).astype(int)
t=time.time(); cut=cv[p[0]-2:p[0]+3, p[1]-2:p[1]+3, p[2]:p[2]+1]; ids,c=np.unique(cut,return_counts=True); print('ids',ids,c, time.time()-t)
sid=int(ids[np.argmax(c)])
info=cv.mesh.meta.info if hasattr(cv.mesh,'meta') else None
print(cv.mesh.meta.info)
for lod in [3,2,1]:
    t=time.time(); m=cv.mesh.get(sid, lod=lod)[sid]; print('lod',lod,len(m.vertices),len(m.faces), round(time.time()-t,1),'s', m.vertices.min(0), m.vertices.max(0))
