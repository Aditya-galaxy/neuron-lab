"""/zoom milestone 4: one glutamate receptor (RCSB PDB 9OOR, human GluN1/GluN2B NMDA receptor, cryo-EM) as a surface.

Why this entry: the synapse of milestone 3 is excitatory; NMDA- and AMPA-type glutamate receptors sit in the
postsynaptic density of such spines. The PDB has no full-length human AMPA receptor (human GluA1-4 entries are
X-ray structures of fragments, checked 2026-12-07), but has full-length human NMDA receptors. 9OOR is the open-channel
state with glutamate and glycine bound (Kang et al., Nature 2025), 3.15 A.

Steps (all from the deposited mmCIF, first model, protein atoms only; water, lipids and the oxysterol are left out
of the surface):
  1. Orient: +z from the centre of the transmembrane helices to the centre of the amino-terminal domains (so the
     receptor stands with its membrane part at z = 0, pointing into the cleft).
  2. Solvent-excluded surface on a 0.5 A grid (probe 1.4 A, Bondi radii): the solvent-accessible region from the atoms,
     then the points farther than the probe radius from outside it; marching cubes, then simplified for display.
  3. Each vertex takes the chain of its nearest atom.
Writes web/public/data/zoom/m4.bin (float32 xyz nm, uint32 triangles, uint8 chain) and m4.json (metadata from the RCSB
API, ligand positions, sizes, and the membrane point and normal at the M3 synapse for the labelled Model view).
"""
import gzip, json, sys, urllib.request
from pathlib import Path
import numpy as np
from scipy import ndimage as ndi
from scipy.spatial import cKDTree

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'web/public/data/zoom'; RAW = ROOT / 'data/raw/pdb'; RAW.mkdir(parents=True, exist_ok=True)
# entries shipped: tag -> settings. Residue ranges (as deposited) are used only to orient the receptor (centroids).
CONF = {
    # milestone 4: human NMDA receptor (GluN1/GluN2B) for the excitatory spine synapse of m3
    'm4': dict(pdb='9OOR', chains=None, tmd=[(555, 660), (805, 860)], atd=[(1, 380)],
               ligands=(('GLU', 'glutamate'), ('GLY', 'glycine')), synapse='m3'),
    # milestone 6: human GABA-A receptor alpha1-beta2-gamma2 with GABA (Kim et al., Nature 2020) for the inhibitory synapse
    # of m6. Chains A-E are the receptor; chains I-L are a mouse Fab fragment added for imaging and are left out.
    # Pentameric receptor: extracellular domain about residues 1-210, M1-M4 helices from about 225 (the M3-M4 loop was
    # removed in the construct).
    'm6r': dict(pdb='6X3Z', chains='ABCDE', tmd=[(225, 360)], atd=[(1, 210)], ligands=(('ABU', 'GABA'),), synapse='m6'),
}
TAG = 'm4'; PDB = CONF[TAG]['pdb']
RADII = {'C': 1.70, 'N': 1.55, 'O': 1.52, 'S': 1.80}
PROBE, H, TRIS = 1.4, 0.5, 90_000
# residue ranges (UniProt numbering, as deposited): transmembrane helices M1-M4 and the amino-terminal domain, used only
# to orient the receptor (centroids)
TMD, ATD = CONF[TAG]['tmd'], CONF[TAG]['atd']


def rcsb(path):
    import requests
    r = requests.get('https://data.rcsb.org/rest/v1/core/' + path, timeout=60); r.raise_for_status(); return r.json()


def atoms():
    f = RAW / f'{PDB}.cif.gz'
    if not f.exists(): urllib.request.urlretrieve(f'https://files.rcsb.org/download/{PDB}.cif.gz', f)
    L = gzip.open(f, 'rt').read().splitlines()
    k0 = [k for k, l in enumerate(L) if l.startswith('_atom_site.')][0]; cols = []; j = k0
    while L[j].startswith('_atom_site.'): cols.append(L[j].split('.')[1].strip()); j += 1
    C = {c: i for i, c in enumerate(cols)}; rows = []
    while j < len(L) and L[j].startswith(('ATOM', 'HETATM')): rows.append(L[j].split()); j += 1
    assert {r[C['pdbx_PDB_model_num']] for r in rows} == {'1'}
    rows = [r for r in rows if r[C['label_alt_id']] in ('.', 'A') and r[C['type_symbol']] != 'H']
    g = lambda c: np.array([r[C[c]] for r in rows])
    return dict(group=g('group_PDB'), el=g('type_symbol'), comp=g('label_comp_id'), chain=g('auth_asym_id'), res=g('auth_seq_id').astype(int),
                xyz=np.stack([g('Cartn_x'), g('Cartn_y'), g('Cartn_z')], 1).astype(float))


def in_ranges(res, R):
    m = np.zeros(len(res), bool)
    for a, b in R: m |= (res >= a) & (res <= b)
    return m


def rot_to_z(v):
    v = v / np.linalg.norm(v); z = np.array([0, 0, 1.0]); c = np.cross(v, z); s = np.linalg.norm(c); d = v @ z
    K = np.array([[0, -c[2], c[1]], [c[2], 0, -c[0]], [-c[1], c[0], 0]])
    return np.eye(3) + K + K @ K * ((1 - d) / s ** 2)


def surface(xyz, rad):
    from skimage.measure import marching_cubes
    lo = xyz.min(0) - rad.max() - PROBE - 3 * H; hi = xyz.max(0) + rad.max() + PROBE + 3 * H
    shape = np.ceil((hi - lo) / H).astype(int) + 1
    T = cKDTree(xyz); sas = np.zeros(shape, bool)
    gx, gy = [lo[d] + np.arange(shape[d]) * H for d in (0, 1)]
    X, Y = np.meshgrid(gx, gy, indexing='ij'); XY = np.stack([X.ravel(), Y.ravel()], 1)
    for k in range(shape[2]):  # slab by slab: inside the solvent-accessible surface if within r + probe of an atom
        P = np.column_stack([XY, np.full(len(XY), lo[2] + k * H)])
        d, i = T.query(P, k=6, distance_upper_bound=rad.max() + PROBE)
        ok = np.isfinite(d); dd = np.where(ok, d - np.where(ok, rad[np.minimum(i, len(rad) - 1)], 0), np.inf)
        sas[:, :, k] = (dd.min(1) < PROBE).reshape(shape[0], shape[1])
    field = ndi.distance_transform_edt(sas) * H - PROBE  # > 0 inside the solvent-excluded volume
    v, f, _, _ = marching_cubes(field, 0.0, spacing=(H, H, H))
    return v + lo, f[:, ::-1].copy()  # field rises inward: flip so triangles face out (counter-clockwise from outside)


def protein(A):
    p = A['group'] == 'ATOM'
    return p if CONF[TAG]['chains'] is None else p & np.isin(A['chain'], list(CONF[TAG]['chains']))


def main():
    A = atoms()
    prot = protein(A)
    xyz = A['xyz']
    tm = prot & in_ranges(A['res'], TMD); atd = prot & in_ranges(A['res'], ATD)
    R = rot_to_z(xyz[atd].mean(0) - xyz[tm].mean(0)); o = xyz[tm].mean(0)
    X = (xyz - o) @ R.T  # Angstrom, oriented
    P = X[prot]; rad = np.array([RADII.get(e, 1.8) for e in A['el'][prot]])
    v, f = surface(P, rad)
    print(f'surface: {len(v):,} vertices, {len(f):,} triangles before simplification')
    import fast_simplification, trimesh
    v2, f2 = fast_simplification.simplify(v.astype(np.float32), f.astype(np.int64), target_reduction=1 - TRIS / len(f))
    tmesh = trimesh.Trimesh(v2, f2, process=True); tmesh.remove_unreferenced_vertices()
    v2, f2 = np.asarray(tmesh.vertices), np.asarray(tmesh.faces)
    _, near = cKDTree(P).query(v2)
    chains = sorted(set(A['chain'][prot])); ch = np.array([chains.index(c) for c in A['chain'][prot][near]], np.uint8)
    nm = (v2 / 10).astype(np.float32)
    with open(OUT / f'{TAG}.bin', 'wb') as fh:
        fh.write(nm.tobytes()); fh.write(f2.astype(np.uint32).tobytes()); fh.write(ch.tobytes())
    np.save(ROOT / f'data/raw/zoom/{TAG}_full_v.npy', v); np.save(ROOT / f'data/raw/zoom/{TAG}_full_f.npy', f)

    lig = {}
    for comp, name in CONF[TAG]['ligands']:
        m = (A['group'] == 'HETATM') & (A['comp'] == comp)
        lig[name] = [dict(chain=str(c), pos_nm=(X[m & (A['chain'] == c)].mean(0) / 10).round(3).tolist()) for c in sorted(set(A['chain'][m]))]

    # metadata straight from the RCSB API
    e = rcsb(f'entry/{PDB}'); ents = [rcsb(f'polymer_entity/{PDB}/{k}') for k in e['rcsb_entry_container_identifiers']['polymer_entity_ids']]
    subunits = {}
    for d in ents:
        for c in d['rcsb_polymer_entity_container_identifiers']['auth_asym_ids']:
            subunits[c] = dict(name=d['rcsb_polymer_entity']['pdbx_description'], organism=[o['ncbi_scientific_name'] for o in d['rcsb_entity_source_organism']],
                               host=[h['ncbi_scientific_name'] for h in d.get('rcsb_entity_host_organism', [])], uniprot=d['rcsb_polymer_entity_container_identifiers'].get('uniprot_ids'))
    cit = e['rcsb_primary_citation']
    meta = dict(id=PDB, title=e['struct']['title'], method=e['exptl'][0]['method'], resolution_A=e['rcsb_entry_info']['resolution_combined'][0],
                released=e['rcsb_accession_info']['initial_release_date'][:10],
                citation=dict(title=cit['title'], journal=cit.get('journal_abbrev'), year=cit.get('year'), doi=cit.get('pdbx_database_id_DOI'), authors=cit.get('rcsb_authors', [])[:3]))

    # the membrane at the M3 synapse: walk from the post point toward the pre point in the centre section until the
    # neuron's mask ends (8 nm pixels); the normal points from the neuron into the cleft (post -> pre)
    SY = CONF[TAG]['synapse']; J3 = json.loads((OUT / f'{SY}.json').read_text()); E = J3['em']; S8 = J3['mask']['size_px'][0]; NZ = len(E['slices']) // 2
    mask = np.frombuffer((OUT / SY / 'mask.bin').read_bytes(), np.uint8).reshape(-1, S8, S8)[NZ]
    pre, post = np.array(J3['pre_um'][:2]), np.array(J3['post_um'][:2]); n = (pre - post) / np.linalg.norm(pre - post)
    o8 = np.array(E['origin_um'])
    ts = np.arange(0, np.linalg.norm(pre - post) + 1e-9, 0.002)
    inside = [bool(mask[int((p[1] - o8[1]) / 0.008), int((p[0] - o8[0]) / 0.008)] & 1) for p in (post + t * n for t in ts)]
    edge = post + ts[int(np.argmin(inside))] * n
    pre_in = [bool(mask[int((p[1] - o8[1]) / 0.008), int((p[0] - o8[0]) / 0.008)] & 2) for p in (post + t * n for t in ts)]
    t0, t1 = ts[int(np.argmin(inside))], ts[int(np.argmax(pre_in))]
    gap_nm = round(float((t1 - t0) * 1000))  # from the neuron's outline to the axon's, along post -> pre (8 nm pixels)

    span = nm.max(0) - nm.min(0); aspan = (X[prot].max(0) - X[prot].min(0)) / 10
    J = dict(meta=meta, subunits=subunits, chains=chains, atoms_protein=int(prot.sum()), file=f'{TAG}.bin', excluded_chains=sorted(set(A['chain'][(A['group'] == 'ATOM') & ~prot])), synapse=SY,
             arrays=dict(pos=[0, 'float32', [len(nm), 3]], tri=[nm.nbytes, 'uint32', [len(f2), 3]], chain=[nm.nbytes + f2.size * 4, 'uint8', [len(nm)]]),
             surface=dict(kind='solvent-excluded', probe_A=PROBE, grid_A=H, radii='Bondi', triangles_full=int(len(f)), triangles=int(len(f2)), vertices=int(len(nm))),
             size_nm=dict(mesh=span.round(2).tolist(), atoms=aspan.round(2).tolist()),
             ligands=lig, orient='z: centre of M1-M4 helices -> centre of the extracellular domains (residue ranges in CONF); origin at the M1-M4 centre',
             membrane=dict(point_um=edge.round(4).tolist(), z_um=(E['z0'] + 0.5) * 0.033, normal=n.round(4).tolist(),
                           gap_to_axon_nm=gap_nm, note='edge of the neuron mask along post -> pre in the centre section (8 nm pixels); gap = to the axon mask'))
    (OUT / f'{TAG}.json').write_text(json.dumps(J, indent=1))
    print(json.dumps(dict(size=J['size_nm'], tris=len(f2), lig=lig, membrane=J['membrane'], sub={k: (v['organism'], v['host']) for k, v in subunits.items()}), indent=0))
    print('bytes', (OUT / f'{TAG}.bin').stat().st_size)


if __name__ == '__main__':
    if len(sys.argv) > 1: TAG = sys.argv[1]; PDB = CONF[TAG]['pdb']; TMD, ATD = CONF[TAG]['tmd'], CONF[TAG]['atd']
    main()
