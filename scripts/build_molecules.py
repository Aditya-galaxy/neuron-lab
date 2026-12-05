"""Real atomic structures (RCSB PDB) for the molecular view, oriented for a synapse.

  3KG2  AMPA receptor GluA2 (Sobolevsky et al. 2009)       -> embedded in the postsynaptic membrane
  4PE5  NMDA receptor GluN1/GluN2B (Karakas & Furukawa 2014) -> embedded in the postsynaptic membrane
  1SFC  neuronal SNARE complex (Sutton et al. 1998)        -> zips a vesicle onto the presynaptic membrane

Receptors are rotated so the axis from the transmembrane domain to the amino-terminal domain points +z
(into the cleft) and the transmembrane centre sits at z = 0 (membrane mid-plane).
Output web/public/data/molecules/<id>.bin: f32 xyz (nm) + u8 element + u8 chain + u8 region per heavy atom
(region 0 other, 1 transmembrane, 2 glutamate-binding domain), and molecules/index.json.
"""
import json, os, urllib.request
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "web", "public", "data", "molecules")
RAW = os.path.join(ROOT, "data", "raw", "pdb")
os.makedirs(OUT, exist_ok=True); os.makedirs(RAW, exist_ok=True)
ELEM = {"C": 0, "N": 1, "O": 2, "S": 3}

# residue ranges (author numbering): transmembrane segments and ligand-binding (glutamate/glycine) domain
SPEC = {
    "3KG2": dict(name="AMPA receptor (GluA2)", tm=[(510, 630), (780, 830)], lbd=[(390, 505), (632, 775)], atd=[(1, 380)]),
    "4PE5": dict(name="NMDA receptor (GluN1/GluN2B)", tm=[(545, 660), (805, 850)], lbd=[(395, 540), (665, 800)], atd=[(1, 390)]),
    "1SFC": dict(name="SNARE complex (synaptobrevin, syntaxin, SNAP-25)", keep=4),  # file holds 3 copies
}


def parse(pdb_id):
    path = os.path.join(RAW, f"{pdb_id}.pdb")
    if not os.path.exists(path):
        urllib.request.urlretrieve(f"https://files.rcsb.org/download/{pdb_id}.pdb", path)
    xyz, el, ch, res = [], [], [], []
    for line in open(path):
        if line.startswith("ENDMDL"):
            break  # first model only
        if not line.startswith("ATOM"):
            continue
        e = line[76:78].strip() or line[12:16].strip()[0]
        if e == "H":
            continue
        xyz.append([float(line[30:38]), float(line[38:46]), float(line[46:54])])
        el.append(ELEM.get(e, 0)); ch.append(line[21]); res.append(int(line[22:26]))
    return np.array(xyz) / 10.0, np.array(el, np.uint8), np.array(ch), np.array(res)  # Å -> nm


def in_ranges(res, ranges):
    m = np.zeros(len(res), bool)
    for a, b in ranges:
        m |= (res >= a) & (res <= b)
    return m


def rot_to_z(v):
    v = v / np.linalg.norm(v); z = np.array([0, 0, 1.0])
    c = np.cross(v, z); s = np.linalg.norm(c); d = v @ z
    if s < 1e-8:
        return np.eye(3) if d > 0 else np.diag([1, -1, -1])
    K = np.array([[0, -c[2], c[1]], [c[2], 0, -c[0]], [-c[1], c[0], 0]])
    return np.eye(3) + K + K @ K * ((1 - d) / s ** 2)


index = {}
for pid, spec in SPEC.items():
    xyz, el, ch, res = parse(pid)
    if "keep" in spec:  # first complex only
        first = list(dict.fromkeys(ch))[:spec["keep"]]; m = np.isin(ch, first)
        xyz, el, ch, res = xyz[m], el[m], ch[m], res[m]
    region = np.zeros(len(xyz), np.uint8)
    if "tm" in spec:
        tm, lbd, atd = in_ranges(res, spec["tm"]), in_ranges(res, spec["lbd"]), in_ranges(res, spec["atd"])
        R = rot_to_z(xyz[atd].mean(0) - xyz[tm].mean(0))
        xyz = (xyz - xyz[tm].mean(0)) @ R.T
        region[tm], region[lbd] = 1, 2
        bind = xyz[lbd].mean(0)
    else:  # SNARE rod: long axis along x, centred
        c = xyz - xyz.mean(0); w, V = np.linalg.eigh(np.cov(c.T))
        xyz = c @ V[:, ::-1]
        bind = np.zeros(3)
    chains = {c: i for i, c in enumerate(dict.fromkeys(ch))}
    with open(os.path.join(OUT, f"{pid}.bin"), "wb") as fh:
        xyz.astype(np.float32).tofile(fh)
        np.stack([el, np.array([chains[c] for c in ch], np.uint8), region], 1).astype(np.uint8).tofile(fh)
    index[pid] = dict(name=spec["name"], atoms=int(len(xyz)), chains=len(chains),
                      min=xyz.min(0).round(2).tolist(), max=xyz.max(0).round(2).tolist(), bind=bind.round(2).tolist())
    print(pid, spec["name"], len(xyz), "atoms", "z range", xyz[:, 2].min().round(1), xyz[:, 2].max().round(1), "nm",
          "binding domain z", round(float(bind[2]), 1))
json.dump(index, open(os.path.join(OUT, "index.json"), "w"), indent=1)
