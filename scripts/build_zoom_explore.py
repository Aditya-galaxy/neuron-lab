"""/zoom milestone 7 (Explore): both annotation points of every synapse of the M2 neuron, so the page can open any of
them at 4 nm, read live from the H01 bucket.

Writes web/public/data/zoom/explore.bin: float32 [n, 6], inputs first then outputs, in the order of m2.json, as
(this neuron's point xyz, the partner cell's point xyz) in annotation units (8, 8, 33 nm). Inputs: self = post point,
partner = pre point; outputs: self = pre point, partner = post point. Source: proofread_104/synapse_locations.csv.
Also explore_ann.bin: uint64 [n], the c3 synapse annotation id of each (matched by build_zoom_m2.py), so the page can read
the partner cell's segment id from the annotation's own relationships.
"""
import csv, json, sys
from pathlib import Path
import numpy as np

sys.path.insert(0, str(Path(__file__).parent))
from build_zoom_m2 import CELL, CSV, OUT, VOX, CACHE  # noqa: E402


def main():
    rows = [r for r in csv.reader(open(CSV)) if r[0] == str(CELL)]
    J = json.loads((OUT / 'm2.json').read_text()); out = []
    for side, key in (('post', 'inputs'), ('pre', 'outputs')):
        P = np.array([[float(x) for x in r[5:11]] for r in rows if r[1] == side])
        self_, partner = (P[:, 3:], P[:, :3]) if side == 'post' else (P[:, :3], P[:, 3:])
        assert len(P) == J[key]['n'], (key, len(P), J[key]['n'])
        d = np.abs(self_ * VOX - np.array(J[key]['pos']).reshape(-1, 3)).max()
        assert d < 1e-3, f'{key}: CSV order differs from m2.json ({d} um)'
        out.append(np.hstack([self_, partner]))
    A = np.vstack(out).astype(np.float32)
    assert np.array_equal(A.astype(np.float64), np.vstack(out)), 'points not exact in float32'
    (OUT / 'explore.bin').write_bytes(A.tobytes())
    ann = np.load(CACHE / 'm2_ann_ids.npy').astype('<u8'); assert len(ann) == len(A) and (ann > 0).all()
    (OUT / 'explore_ann.bin').write_bytes(ann.tobytes())
    print(A.shape, (OUT / 'explore.bin').stat().st_size, 'bytes;', len(ann), 'annotation ids')


if __name__ == '__main__':
    main()
