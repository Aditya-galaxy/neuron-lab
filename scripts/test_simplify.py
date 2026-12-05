import numpy as np, time, pymeshlab
d=open('web/public/data/meshes/0.bin','rb').read()
nv,nf=np.frombuffer(d[:8],np.uint32); v=np.frombuffer(d[8:8+nv*12],np.float32).reshape(-1,3); f=np.frombuffer(d[8+nv*12:],np.uint32).reshape(-1,3)
print(nv,nf)
ms=pymeshlab.MeshSet(); ms.add_mesh(pymeshlab.Mesh(v.astype(float),f.astype(np.int32)))
t=time.time()
ms.meshing_remove_duplicate_vertices(); ms.meshing_remove_unreferenced_vertices()
ms.meshing_decimation_quadric_edge_collapse(targetfacenum=14000, preservetopology=False, qualitythr=0.1, planarquadric=True)
m=ms.current_mesh(); print(m.vertex_number(), m.face_number(), time.time()-t)
