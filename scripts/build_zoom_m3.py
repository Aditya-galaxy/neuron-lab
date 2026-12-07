"""/zoom milestone 3: one synapse of the M2 neuron at 4 nm (H01 electron microscopy).

The synapse is input 1656 of cell 4582188328 (row order of proofread_104/synapse_locations.csv, 'post' rows): picked by
eye from 12 random excitatory inputs that lie within one section (pre and post points in the same z slice), 40-120 um
from the soma, because its vesicles and cleft are the clearest of the 12 in a single section.

Writes web/public/data/zoom/m3/:
  em_{k}.jpg   4 nm raw EM, 640 x 640 px (2.56 um), slices k = -4..4 around the synapse (33 nm apart), re-encoded JPEG q92
  mask.bin     uint8 per 8 nm pixel, 320 x 320 x 9 (z-major, then y, then x): bit 0 = the proofread neuron
               (proofread_104 == cell), bit 1 = the presynaptic segment (c3 == the pre cell of this synapse)
and m3.json (geometry, ids, sources).
"""
import csv, io, json, sys
from pathlib import Path
import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).parent))
from build_zoom_m2 import H, Shards, ungz, fetch, decode_by_id, CELL, VOX, CSV, OUT, CACHE  # noqa: E402

HALF = 320          # 4 nm px each side -> 640 px = 2.56 um
NZ = 4              # slices each side
# the synapses shipped: input index (post rows of the CSV, in file order) -> output name
#   m3  input 1656, excitatory, on a spine (milestone 3; see above)
#   m6  input 1702, inhibitory, on the cell body (milestone 6): picked by eye from the 17 inhibitory inputs within 14 um of
#       the soma centre that lie within one section, as the clearest presynaptic ending (a flat bouton full of vesicles,
#       with a mitochondrion, against the soma)
PICKS = {'m3': 1656, 'm6': 1702}
CV = dict(use_https=True, progress=False, parallel=1)


def main(tag='m3'):
    K = PICKS[tag]; D = OUT / tag; D.mkdir(exist_ok=True)
    from cloudvolume import CloudVolume
    rows = [r for r in csv.reader(open(CSV)) if r[0] == str(CELL) and r[1] == 'post']
    P = np.array([[float(x) for x in r[5:11]] for r in rows])[K]          # 8, 8, 33 nm units
    ann = int(np.load(CACHE / 'm2_ann_ids.npy')[K])
    info = json.loads(ungz(fetch(H + 'c3/synapses/precomputed/info')))
    pts, typ, (pre_ids, post_ids) = decode_by_id(Shards(H + 'c3/synapses/precomputed/by_id/', info['by_id']['sharding']).get(ann))
    assert np.array_equal(pts, P.astype(np.float32)), 'by_id geometry differs from the CSV'
    pre_id = int(pre_ids[0]); print('annotation', ann, 'type', typ, 'pre', pre_ids, 'post', post_ids)

    mid8 = (P[:3] + P[3:]) / 2
    c4 = np.round(mid8[:2]).astype(int) * 2          # 4 nm px, on the 8 nm grid
    z0 = int(P[2])
    lo4 = c4 - HALF; lo8 = lo4 // 2; assert (lo4 % 2 == 0).all()
    em = np.asarray(CloudVolume(H.replace('https://storage.googleapis.com/', 'gs://') + '4nm_raw', mip=0, **CV)[
        lo4[0]:lo4[0] + 2 * HALF, lo4[1]:lo4[1] + 2 * HALF, z0 - NZ:z0 + NZ + 1])[..., 0]
    seg = {}
    for name in ('proofread_104', 'c3'):
        v = CloudVolume(H.replace('https://storage.googleapis.com/', 'gs://') + name, mip=0, fill_missing=True, **CV)  # proofread_104 stores only chunks near its cells
        seg[name] = np.asarray(v[lo8[0]:lo8[0] + HALF, lo8[1]:lo8[1] + HALF, z0 - NZ:z0 + NZ + 1])[..., 0]
    np.save(CACHE / f'{tag}_em.npy', em); np.save(CACHE / f'{tag}_pr.npy', seg['proofread_104']); np.save(CACHE / f'{tag}_c3.npy', seg['c3'])
    post = seg['proofread_104'] == CELL; pre = seg['c3'] == pre_id
    mask = (post.astype(np.uint8) | (pre.astype(np.uint8) << 1)).transpose(2, 1, 0)  # z, y, x
    (D / 'mask.bin').write_bytes(mask.tobytes())

    errs = []
    for i, k in enumerate(range(-NZ, NZ + 1)):
        a = em[:, :, i].T
        buf = io.BytesIO(); Image.fromarray(a).save(buf, 'JPEG', quality=92); (D / f'em_{k}.jpg').write_bytes(buf.getvalue())
        errs.append(np.abs(np.asarray(Image.open(io.BytesIO(buf.getvalue())), float) - a).mean())

    def frac(m, p8):  # is the annotation point inside the mask (8 nm px, slice z0)?
        q = np.floor(p8[:2]).astype(int) - lo8
        return bool(m[q[0], q[1], NZ])
    J = dict(
        cell=str(CELL), input_index=K, annotation_id=str(ann), type=int(typ), type_name={1: 'inhibitory', 2: 'excitatory'}.get(int(typ)),
        pre_segment=str(pre_id), post_segments=[str(x) for x in post_ids],
        pre_um=(P[:3] * VOX).round(4).tolist(), post_um=(P[3:] * VOX).round(4).tolist(),
        em=dict(res_nm=[4, 4, 33], lo_px4=lo4.tolist(), size_px=[2 * HALF, 2 * HALF], z0=z0, slices=list(range(-NZ, NZ + 1)),
                origin_um=[lo4[0] * 0.004, lo4[1] * 0.004], size_um=[2 * HALF * 0.004] * 2, jpeg_quality=92,
                reencode_mean_abs_err=[round(float(e), 2) for e in errs]),
        mask=dict(res_nm=[8, 8, 33], size_px=[HALF, HALF, 2 * NZ + 1], order='z,y,x', bits={'1': 'proofread neuron (proofread_104)', '2': 'presynaptic segment (c3)'},
                  px_post=[int(post[..., i].sum()) for i in range(2 * NZ + 1)], px_pre=[int(pre[..., i].sum()) for i in range(2 * NZ + 1)]),
        points_inside=dict(pre_in_pre=frac(pre, P[:3]), post_in_post=frac(post, P[3:])),
        sources=dict(em=H + '4nm_raw', post=H + 'proofread_104', pre=H + 'c3', synapse=H + 'c3/synapses/precomputed (by_id)'))
    (OUT / f'{tag}.json').write_text(json.dumps(J, indent=1))
    print(json.dumps({k: J[k] for k in ('type_name', 'pre_segment', 'points_inside')}), 'jpeg err', J['em']['reencode_mean_abs_err'],
          'post px', J['mask']['px_post'], 'pre px', J['mask']['px_pre'])


if __name__ == '__main__':
    main(*sys.argv[1:2])
