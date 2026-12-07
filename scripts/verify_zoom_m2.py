"""Checks for /zoom milestone 2 (one H01 neuron and its synapses).

(a) by_id index: 60 of the matched annotations are looked up again in the separate by_id index (single-annotation
    encoding, with relationships). Geometry and type must be identical, and the post- (or pre-) synaptic c3 cell
    must be one of the segments the build found under this neuron.
(b) Every synapse should sit on the neuron: distance from each input's post point (and each output's pre point) to
    the neuron's level-1 surface mesh.
(c) Counts by type are printed (the type is machine-classified by the H01 team).
"""
import json, sys
from pathlib import Path
import numpy as np

sys.path.insert(0, str(Path(__file__).parent))
from build_zoom_m2 import H, Shards, ungz, fetch, decode_by_id, CELL, VOX, OUT, CACHE  # noqa: E402

J = json.loads((OUT / 'm2.json').read_text())


def check_by_id():
    info = json.loads(ungz(fetch(H + 'c3/synapses/precomputed/info')))
    R = Shards(H + 'c3/synapses/precomputed/by_id/', info['by_id']['sharding'])
    ids = np.load(CACHE / 'm2_ann_ids.npy'); n_in = J['inputs']['n']
    rng = np.random.default_rng(1); pick = rng.choice(np.nonzero(ids)[0], 60, replace=False)
    pos = np.concatenate([np.array(J['inputs']['pos']).reshape(-1, 3), np.array(J['outputs']['pos']).reshape(-1, 3)])
    typ = np.concatenate([J['inputs']['type'], J['outputs']['type']])
    segs = {s: set(int(k) for k in J['c3_segments'][s]) for s in J['c3_segments']}
    ok_geo = ok_typ = ok_rel = 0
    for k in pick:
        pts, t, (pre, post) = decode_by_id(R.get(int(ids[k])))
        side = 'post' if k < n_in else 'pre'
        p = pts[3:] if side == 'post' else pts[:3]
        ok_geo += np.allclose(p * VOX, pos[k], atol=0.0011); ok_typ += t == typ[k]
        ok_rel += bool(set(post if side == 'post' else pre) & segs[side])
    print(f'(a) by_id index, 60 matched synapses: geometry equal {ok_geo}/60, type equal {ok_typ}/60, its cell is one of the c3 segments found under this neuron {ok_rel}/60 (synapses matched through the spatial index can lie in other, small segments)')


def check_distance():
    import trimesh
    from cloudvolume import CloudVolume
    m = CloudVolume('gs://h01-release/data/20210601/proofread_104', use_https=True, progress=False).mesh.get([CELL], lod=1)[CELL]
    tm = trimesh.Trimesh(m.vertices / 1000, m.faces, process=False)
    for side, key in (('inputs', 'post point'), ('outputs', 'pre point')):
        p = np.array(J[side]['pos']).reshape(-1, 3)
        _, d, _ = trimesh.proximity.closest_point(tm, p)
        print(f'(b) {side} ({len(p)}): {key} to the neuron surface (level 1, {len(m.faces):,} triangles): median {np.median(d):.2f} um, '
              f'95th pct {np.percentile(d, 95):.2f} um, within 1 um {np.mean(d < 1) * 100:.1f}%, max {d.max():.2f} um')


if __name__ == '__main__':
    check_by_id(); check_distance()
    print('(c) counts', J['counts'])
