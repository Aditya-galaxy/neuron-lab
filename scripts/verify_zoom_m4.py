"""Checks for /zoom milestone 4 (receptor surface from PDB 9OOR).

(a) Atoms: the protein atoms read by gemmi (an independent mmCIF library; the entry has no legacy PDB-format file)
    must match the build's own mmCIF parse, coordinate for coordinate.
(b) Size: the shipped mesh's extent along each axis vs the atoms' extent (it should exceed it by about two atomic
    radii, 0.3-0.4 nm, since the surface wraps the atoms).
(c) Fit: distance from every shipped vertex to the nearest atom's van der Waals sphere (0 where the probe touches an
    atom; larger in the crevices the probe cannot enter, bounded by the probe radius in theory) and the share of atom
    centres that lie inside the shipped (simplified) surface.
"""
import json, sys
from pathlib import Path
import numpy as np
from scipy.spatial import cKDTree

sys.path.insert(0, str(Path(__file__).parent))
import build_zoom_m4 as B  # noqa: E402
from build_zoom_m4 import in_ranges, rot_to_z, RAW, OUT, RADII  # noqa: E402
TAG = sys.argv[1] if len(sys.argv) > 1 else 'm4'
B.TAG = TAG; B.PDB = PDB = B.CONF[TAG]['pdb']; TMD, ATD = B.CONF[TAG]['tmd'], B.CONF[TAG]['atd']; CH = B.CONF[TAG]['chains']

J = json.loads((OUT / f'{TAG}.json').read_text()); b = (OUT / f'{TAG}.bin').read_bytes()
nv, nt = J['surface']['vertices'], J['surface']['triangles']
V = np.frombuffer(b, np.float32, nv * 3).reshape(-1, 3); F = np.frombuffer(b, np.uint32, nt * 3, nv * 12).reshape(-1, 3)


def gemmi_atoms():  # gemmi: an independent, widely used mmCIF reader
    import gemmi
    st = gemmi.read_structure(str(RAW / f'{PDB}.cif.gz')); out = []
    for ch in st[0]:
        if CH is not None and ch.name not in CH: continue
        for r in ch:
            if r.het_flag != 'A': continue
            for at in r:
                if at.element.name != 'H' and at.altloc in ('\0', 'A'): out.append((at.pos.x, at.pos.y, at.pos.z))
    return np.array(out)


def winding(V, F, Q, chunk=64):
    """Generalized winding number of points Q w.r.t. the triangle mesh (1 inside, 0 outside; works without watertightness)."""
    A, B, C = V[F[:, 0]], V[F[:, 1]], V[F[:, 2]]; out = np.empty(len(Q))
    for s in range(0, len(Q), chunk):
        q = Q[s:s + chunk, None, :]; a, b, c = A[None] - q, B[None] - q, C[None] - q
        la, lb, lc = (np.linalg.norm(x, axis=2) for x in (a, b, c))
        det = np.einsum('ijk,ijk->ij', a, np.cross(b, c))
        den = la * lb * lc + np.einsum('ijk,ijk->ij', a, b) * lc + np.einsum('ijk,ijk->ij', b, c) * la + np.einsum('ijk,ijk->ij', c, a) * lb
        out[s:s + chunk] = np.arctan2(det, den).sum(1) / (2 * np.pi)
    return out


def main():
    A = B.atoms(); prot = B.protein(A)
    a = gemmi_atoms(); m = A['xyz'][prot]
    same = len(a) == len(m) and np.allclose(a, m, atol=0.0005)
    print(f'(a) protein heavy atoms: own mmCIF parse {len(m):,}, gemmi {len(a):,}; coordinates identical: {same}')

    xyz = A['xyz']; tm = prot & in_ranges(A['res'], TMD); atd = prot & in_ranges(A['res'], ATD)
    R = rot_to_z(xyz[atd].mean(0) - xyz[tm].mean(0)); X = ((xyz - xyz[tm].mean(0)) @ R.T)[prot] / 10  # nm
    rad = np.array([RADII.get(e, 1.8) for e in A['el'][prot]]) / 10
    me, ae = V.max(0) - V.min(0), X.max(0) - X.min(0)
    print('(b) extent nm (x, y, z): mesh', me.round(2).tolist(), 'atom centres', ae.round(2).tolist(), 'difference', (me - ae).round(2).tolist(),
          f'| height along the membrane normal {me[2]:.1f} nm')
    d, i = cKDTree(X).query(V, k=8); s = (d - rad[i]).min(1)
    print(f'(c) vertex to nearest atom surface: median {np.median(s):.3f} nm, 95th pct {np.percentile(s, 95):.3f} nm, max {s.max():.3f} nm '
          f'(probe radius 0.14 nm; simplification moves vertices)')
    w = winding(V.astype(np.float64), F, X[::4])
    print(f'    atom centres inside the shipped (simplified) surface (winding number > 0.5; every 4th atom): {np.mean(w > 0.5) * 100:.2f}% of {len(w):,}; '
          f'winding number range {w.min():.3f}-{w.max():.3f}')
    print('(d) RCSB metadata:', J['meta']['method'], J['meta']['resolution_A'], 'A;', {c: (v['organism'][:1], v['host'][:1]) for c, v in J['subunits'].items()}, 'left out:', J.get('excluded_chains'))


if __name__ == '__main__':
    main()
