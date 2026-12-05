"""Build a zoomed-in synapse scene from MICrONS: real EM slices + 3D surfaces rebuilt from the segmentation.

For one synapse (centre point in 4x4x40 nm voxels, the CAVE table convention):
  synapses/<key>.json      metadata + box
  synapses/<key>.bin       meshes: u32 count, then per mesh: u32 role, u32 seg_lo, u32 seg_hi, u32 nv, u32 nf, f32 xyz (µm, box-centred), u32 faces
                           role 0 = presynaptic (sending) cell, 1 = postsynaptic (receiving) cell, 2 = neighbour process, 3 = synaptic cleft
  synapses/<key>_em.jpg    EM slices (8 nm px) stacked vertically, one per 40 nm section, CLAHE contrast
"""
import json, os, sys, time
import numpy as np
from cloudvolume import CloudVolume
from skimage import measure, exposure
from scipy import ndimage

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "web", "public", "data", "synapses")
os.makedirs(OUT, exist_ok=True)
KW = dict(use_https=True, progress=False, fill_missing=True)
SEG = CloudVolume("precomputed://gs://iarpa_microns/minnie/minnie65/seg_m1300", mip=1, **KW)   # 16x16x40 nm
CLEFT = CloudVolume("precomputed://gs://iarpa_microns/minnie/minnie65/clefts", mip=0, **KW)    # 8x8x40 nm
EM = CloudVolume("precomputed://gs://iarpa_microns/minnie/minnie65/em", mip=0, **KW)           # 8x8x40 nm

HALF_NM = np.array([2000, 2000, 1600])   # box half-size (nm): 4 x 4 x 3.2 µm
EM_HALF_NM = np.array([1600, 1600, 400]) # EM stack: 3.2 x 3.2 µm, 21 sections
N_NEIGHBOURS = 30


def mesh_from_mask(mask, res_nm, origin_nm, step=1, smooth=1.0, max_faces=9000):
    m = ndimage.gaussian_filter(mask.astype(np.float32), sigma=(smooth, smooth, smooth * res_nm[0] / res_nm[2]))
    if m.max() < 0.5:
        return None
    pad = np.pad(m, 1)
    v, f, _, _ = measure.marching_cubes(pad, 0.5, spacing=tuple(res_nm), step_size=step)
    v = v - res_nm + origin_nm  # undo pad, to absolute nm
    if len(f) > max_faces:
        import pymeshlab
        ms = pymeshlab.MeshSet(); ms.add_mesh(pymeshlab.Mesh(v.astype(float), f.astype(np.int32)))
        ms.meshing_decimation_quadric_edge_collapse(targetfacenum=max_faces, preservetopology=False, qualitythr=0.2)
        ms.meshing_remove_unreferenced_vertices()
        mm = ms.current_mesh(); v, f = mm.vertex_matrix(), mm.face_matrix()
    # drop faces touching stray vertices outside the cut-out (decimation can leave some at the origin)
    lo_ok, hi_ok = origin_nm - res_nm, origin_nm + (np.array(mask.shape) + 1) * res_nm
    good = np.all((v >= lo_ok) & (v <= hi_ok), axis=1)
    f = f[good[f].all(1)]
    return (v, f) if len(f) else None


def build(key, ctr_vox4, pre_root, post_root, meta):
    t0 = time.time()
    c_nm = np.array(ctr_vox4, float) * [4, 4, 40]
    lo_nm, hi_nm = c_nm - HALF_NM, c_nm + HALF_NM

    def cut(cv, lo, hi):
        res = np.array(cv.resolution, float)
        a, b = np.floor(lo / res).astype(int), np.ceil(hi / res).astype(int)
        return np.asarray(cv[a[0]:b[0], a[1]:b[1], a[2]:b[2]])[..., 0], a * res, res

    seg, seg_org, seg_res = cut(SEG, lo_nm, hi_nm)
    ids, counts = np.unique(seg[seg != 0], return_counts=True)
    order = np.argsort(-counts)
    keep = [i for i in ids[order] if i not in (pre_root, post_root)][:N_NEIGHBOURS]
    meshes = []
    for role, sid in [(0, pre_root), (1, post_root)] + [(2, s) for s in keep]:
        r = mesh_from_mask(seg == sid, seg_res, seg_org, max_faces=14000 if role < 2 else 3000)
        if r is not None:
            meshes.append((role, int(sid), *r))

    cl, cl_org, cl_res = cut(CLEFT, lo_nm, hi_nm)
    # the table's centre point sits near (not always inside) the cleft: take the commonest cleft id within ~250 nm
    ci = ((c_nm - cl_org) / cl_res).astype(int); r = np.ceil(250 / cl_res).astype(int)
    win = cl[max(ci[0]-r[0], 0):ci[0]+r[0]+1, max(ci[1]-r[1], 0):ci[1]+r[1]+1, max(ci[2]-r[2], 0):ci[2]+r[2]+1]
    win = win[win != 0]
    u, k = np.unique(win, return_counts=True)
    near = int(u[np.argmax(k)]) if win.size else 0
    for cid in np.unique(cl[cl != 0]):
        r = mesh_from_mask(cl == cid, cl_res, cl_org, smooth=0.7, max_faces=1500)
        if r is not None:
            meshes.append((3, int(cid) | (1 << 40 if cid == near else 0), *r))  # flag the cleft at this synapse

    with open(os.path.join(OUT, f"{key}.bin"), "wb") as fh:
        np.array([len(meshes)], np.uint32).tofile(fh)
        for role, sid, v, f in meshes:
            vu = ((v - c_nm) / 1000.0).astype(np.float32)
            np.array([role, sid & 0xFFFFFFFF, sid >> 32, len(vu), len(f)], np.uint32).tofile(fh)
            vu.tofile(fh); np.asarray(f, np.uint32).tofile(fh)

    em, em_org, em_res = cut(EM, c_nm - EM_HALF_NM, c_nm + EM_HALF_NM)
    slices = []
    for z in range(em.shape[2]):
        s = em[:, :, z].T.astype(float) / 255.0
        valid = s > 0.01
        s = exposure.equalize_adapthist(s, clip_limit=0.012) if valid.mean() > 0.5 else s
        slices.append((s * 255).astype(np.uint8))
    from PIL import Image
    Image.fromarray(np.concatenate(slices, 0)).save(os.path.join(OUT, f"{key}_em.jpg"), quality=86)

    info = dict(key=key, ctr_nm=c_nm.tolist(), box_um=(HALF_NM * 2 / 1000).tolist(),
                em=dict(n=len(slices), w=slices[0].shape[1], h=slices[0].shape[0], nm_per_px=em_res[0], dz_nm=em_res[2],
                        origin_um=((em_org - c_nm) / 1000).tolist()),
                n_meshes=len(meshes), cleft_found=bool(near), **meta)
    json.dump(info, open(os.path.join(OUT, f"{key}.json"), "w"))
    print(key, f"{len(meshes)} meshes, {len(slices)} EM sections, {time.time() - t0:.0f}s", flush=True)
    return info


if __name__ == "__main__":
    # smoke test on one row of the public v1300 synapse table
    row = "106675816,142854,244590,18572,142890,244657,18573,142946,244642,18573,508,84396795031127211,864691136041487043,84467163775312026,864691135568681196".split(",")
    build("test", [float(x) for x in row[4:7]], int(row[12]), int(row[14]), dict(size=float(row[10])))
