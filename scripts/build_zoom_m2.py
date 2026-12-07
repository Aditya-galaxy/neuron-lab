"""Build the data for the /zoom page, milestone 2: one proofread H01 neuron and its synapses.

Neuron: proofread_104 segment 4582188328 (tags L3, pyramidal, neuron). Its mesh is streamed in the page from the
H01 bucket by the viewer's mesh reader; here we only record its id and soma.

Synapses: the authors' published list for the proofread cells (proofread_104/synapse_locations.csv: one row per
synapse, the cell as pre- or postsynaptic, with pre and post points). The excitatory / inhibitory type is not in the
CSV; it is a property of the c3 synapse annotations (neuroglancer_annotations_v1, machine-classified). We read those
with a decoder written here from the Neuroglancer spec (sharded relationship index), for the c3 segments the CSV
points fall in, and match each CSV row to an annotation by its exact pre and post points.

Output: web/public/data/zoom/m2.json
"""
import csv, gzip, json, struct, sys, urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import numpy as np, mmh3

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'web/public/data/zoom'; CACHE = ROOT / 'data/raw/zoom'; CACHE.mkdir(parents=True, exist_ok=True)
CSV = ROOT / 'data/raw/h01/synapse_locations.csv'  # https://storage.googleapis.com/h01-release/data/20210601/proofread_104/synapse_locations.csv
H = 'https://storage.googleapis.com/h01-release/data/20210601/'
CELL = 4582188328
VOX = np.array([0.008, 0.008, 0.033])  # um per annotation / CSV unit (x, y, z)


def fetch(url, rng=None):
    req = urllib.request.Request(url, headers={'Range': f'bytes={rng[0]}-{rng[1] - 1}'} if rng else {})
    for k in range(4):
        try:
            return urllib.request.urlopen(req, timeout=60).read()
        except Exception:
            if k == 3: raise


def ungz(b): return gzip.decompress(b) if b[:2] == b'\x1f\x8b' else b


class Shards:
    """neuroglancer_uint64_sharded_v1 reader (spec: github.com/google/neuroglancer/.../sharded.md)."""
    def __init__(self, base, spec):
        self.base, self.s, self.cache = base, spec, {}

    def _loc(self, key):
        s = self.s; k = key >> s['preshift_bits']
        h = mmh3.hash64(k.to_bytes(8, 'little'), seed=0, x64arch=False, signed=False)[0] if s['hash'] == 'murmurhash3_x86_128' else k
        mini = h & ((1 << s['minishard_bits']) - 1); shard = (h >> s['minishard_bits']) & ((1 << s['shard_bits']) - 1)
        return f"{shard:0{max(1, -(-s['shard_bits'] // 4))}x}.shard", mini

    def get(self, key):
        name, mini = self._loc(key); s = self.s; isz = 16 << s['minishard_bits']
        if (name, mini) not in self.cache:
            a, b = struct.unpack('<QQ', fetch(self.base + name, (16 * mini, 16 * mini + 16)))
            if a == b: self.cache[(name, mini)] = {}
            else:
                m = fetch(self.base + name, (isz + a, isz + b))
                if s['minishard_index_encoding'] == 'gzip': m = ungz(m)
                v = np.frombuffer(m, '<u8').reshape(3, -1)
                ids = np.cumsum(v[0]); starts = np.cumsum(v[1] + np.concatenate([[0], v[2][:-1]])); sizes = v[2]
                self.cache[(name, mini)] = {int(i): (int(st) + isz, int(sz)) for i, st, sz in zip(ids, starts, sizes)}
        e = self.cache[(name, mini)].get(key)
        if e is None: return None
        d = fetch(self.base + name, (e[0], e[0] + e[1]))
        return ungz(d) if s['data_encoding'] == 'gzip' else d


def decode_multi(b, nprops_bytes=4):
    """Multiple-annotation encoding for LINE + one uint32 property: uint64 count, records, then uint64 ids."""
    n = struct.unpack_from('<Q', b, 0)[0]; rec = 24 + nprops_bytes
    r = np.frombuffer(b, np.uint8, n * rec, 8).reshape(n, rec)
    pts = r[:, :24].copy().view('<f4').reshape(n, 6); typ = r[:, 24:28].copy().view('<u4')[:, 0]
    ids = np.frombuffer(b, '<u8', n, 8 + n * rec)
    return pts, typ, ids


def decode_by_id(b, nrel=2):
    """Single-annotation encoding (by_id): record, then for each relationship uint32 count + uint64 ids."""
    pts = np.frombuffer(b, '<f4', 6, 0); typ = struct.unpack_from('<I', b, 24)[0]; o = 28; rels = []
    for _ in range(nrel):
        k = struct.unpack_from('<I', b, o)[0]; o += 4; rels.append([int(x) for x in np.frombuffer(b, '<u8', k, o)]); o += 8 * k
    return pts, typ, rels


_CV = None
def c3_ids_at(points, n=240):
    """c3 segment ids at a sample of points (annotation units), read at full resolution. Synapse points can sit on the
    unlabelled cleft, so each point takes the most common non-zero label in a 7 x 7 x 1 voxel neighbourhood."""
    global _CV
    from cloudvolume import CloudVolume
    if _CV is None: _CV = CloudVolume('gs://h01-release/data/20210601/c3', mip=0, use_https=True, progress=False, fill_missing=True)
    rng = np.random.default_rng(len(points)); pick = points[rng.choice(len(points), min(n, len(points)), replace=False)].astype(int)
    def one(p):
        a = np.asarray(_CV[p[0] - 3:p[0] + 4, p[1] - 3:p[1] + 4, p[2]:p[2] + 1]).ravel(); a = a[a > 0]
        if not len(a): return 0
        u, c = np.unique(a, return_counts=True); return int(u[np.argmax(c)])
    with ThreadPoolExecutor(12) as ex:
        got = list(ex.map(one, pick))
    u, c = np.unique([g for g in got if g], return_counts=True)
    return {int(a): int(b) for a, b in zip(u, c)}


def morton(c, shape):
    """Compressed Morton code of grid cell c for a grid of this shape (Neuroglancer spatial index chunk key)."""
    bits = [max(0, int(np.ceil(np.log2(g)))) for g in shape]; code, o = 0, 0
    for i in range(max(bits)):
        for d in range(3):
            if i < bits[d]: code |= ((int(c[d]) >> i) & 1) << o; o += 1
    return code


def spatial_lookup(info, lines):
    """All annotations in the spatial-index chunks (every level) that contain the pre and post points of these lines."""
    lb = np.array(info['lower_bound'], float); found = {}
    jobs = set()
    for L, sp in enumerate(info['spatial']):
        cs = np.array(sp['chunk_size']); g = np.array(sp['grid_shape'])
        for ln in lines:
            for p in (ln[:3], ln[3:]):
                c = np.clip(np.floor((p - lb) / cs).astype(int), 0, g - 1); jobs.add((L, tuple(c)))
    readers = {L: Shards(H + 'c3/synapses/precomputed/' + sp['key'] + '/', sp['sharding']) for L, sp in enumerate(info['spatial']) if 'sharding' in sp}
    def one(job):
        L, c = job; sp = info['spatial'][L]
        b = readers[L].get(morton(c, sp['grid_shape'])) if L in readers else ungz(fetch(H + 'c3/synapses/precomputed/' + sp['key'] + '/' + '_'.join(map(str, c))))
        return decode_multi(b) if b else None
    with ThreadPoolExecutor(16) as ex:
        res = list(ex.map(one, sorted(jobs)))
    print(f'    spatial index: {len(jobs)} chunks read', flush=True)
    for r in res:
        if r is None: continue
        for p, t, i in zip(*r): found[int(i)] = (p, t, i)
    return list(found.values())


def main():
    info = json.loads(ungz(fetch(H + 'c3/synapses/precomputed/info')))
    rel = {r['id']: r for r in info['relationships']}
    rows = [r for r in csv.reader(open(CSV)) if r[0] == str(CELL)]
    pp = np.array([r[1] for r in rows]); P = np.array([[float(x) for x in r[5:11]] for r in rows])  # prex..postz
    S = np.array([[float(x) for x in r[2:5]] for r in rows])
    print(f'CSV rows for {CELL}: {len(rows)} ({(pp == "post").sum()} inputs, {(pp == "pre").sum()} outputs)')
    out = {}
    for side, relname, col in (('post', 'post_synaptic_cell', slice(3, 6)), ('pre', 'pre_synaptic_cell', slice(0, 3))):
        m = pp == side
        R = Shards(H + 'c3/synapses/precomputed/' + rel[relname]['key'] + '/', rel[relname]['sharding'])
        segs, key, allp, allt, alli = {}, {}, [], [], []
        Pm = P[m]; idx = -np.ones(len(Pm), int)
        for rnd in range(1):  # relationship index for the c3 segments under a sample of points
            todo = np.nonzero(idx < 0)[0]
            if not len(todo): break
            new = {k: v for k, v in c3_ids_at(Pm[todo, col]).items() if k not in segs}
            segs.update(new)
            for sid in new:
                b = R.get(sid)
                if b:
                    pts, t, ids = decode_multi(b)
                    for p, tt, ii in zip(pts, t, ids):
                        kk = tuple(np.round(p).astype(int))
                        if kk not in key: key[kk] = len(allp); allp.append(p); allt.append(tt); alli.append(ii)
            idx = np.array([key.get(tuple(np.round(p).astype(int)), -1) for p in Pm])
            print(f'  {side} round {rnd + 1}: {len(segs)} c3 segments, {len(allp)} annotations decoded, matched {(idx >= 0).sum()} of {len(Pm)}', flush=True)
        via_rel = int((idx >= 0).sum())
        # the rest: the spatial index (every annotation sits in one chunk of one of its levels that contains it)
        todo = np.nonzero(idx < 0)[0]
        for p, t, i in spatial_lookup(info, Pm[todo]):
            kk = tuple(np.round(p).astype(int))
            if kk not in key: key[kk] = len(allp); allp.append(p); allt.append(t); alli.append(i)
        idx = np.array([key.get(tuple(np.round(p).astype(int)), -1) for p in Pm])
        print(f'  {side}: matched {via_rel} via the relationship index, {(idx >= 0).sum() - via_rel} more via the spatial index; unmatched {(idx < 0).sum()}', flush=True)
        allp, allt, alli = np.array(allp), np.array(allt), np.array(alli, dtype=np.uint64)
        exact = np.array([k >= 0 and np.array_equal(allp[k], Pm[j]) for j, k in enumerate(idx)])
        print(f'  {side}: bit-exact float match of both points: {exact.sum()} of {(idx >= 0).sum()} matched')
        typ = np.where(idx >= 0, allt[np.maximum(idx, 0)], 0)
        out[side] = dict(rows=np.nonzero(m)[0], typ=typ, ann_id=np.where(idx >= 0, alli[np.maximum(idx, 0)], 0), segs=segs,
                         decoded=int(len(allp)))
    # soma: the cell body (H01 cell_bodies) that the neuron's mesh passes through most
    from cloudvolume import CloudVolume
    mv = CloudVolume('gs://h01-release/data/20210601/proofread_104', use_https=True, progress=False).mesh.get([CELL], lod=3)[CELL].vertices / 1000
    cb = CloudVolume('gs://h01-release/data/20210601/cell_bodies', mip=4, use_https=True, progress=False, fill_missing=True)
    lo = np.floor(mv.min(0) / [2.048, 2.048, 2.112]).astype(int); hi = np.ceil(mv.max(0) / [2.048, 2.048, 2.112]).astype(int) + 1
    hi = np.minimum(hi, cb.shape[:3])
    a = np.asarray(cb[lo[0]:hi[0], lo[1]:hi[1], lo[2]:hi[2]])[..., 0]
    vi = np.clip((mv / [2.048, 2.048, 2.112]).astype(int) - lo, 0, np.array(a.shape) - 1)
    hit = a[vi[:, 0], vi[:, 1], vi[:, 2]]; u, c = np.unique(hit[hit > 0], return_counts=True)
    soma_id = int(u[np.argmax(c)])
    cells = np.load(CACHE / 'cells.npy'); soma = cells[cells[:, 0] == soma_id][0]
    print(f'  soma: cell body {soma_id} ({c.max()} of {len(mv)} mesh vertices inside), centroid {soma[1:4].round(1)} um, diameter {(6 * soma[4] / np.pi) ** (1 / 3):.1f} um')

    def pts(side, which):  # um
        r = out[side]['rows']; c = {'pre': slice(0, 3), 'post': slice(3, 6), 'loc': None}[which]
        q = S[r] if c is None else P[r, c]
        return (q * VOX).round(3)
    J = dict(cell=str(CELL), tags=['L3', 'pyramidal', 'neuron'], mesh=dict(source='gs://h01-release/data/20210601/proofread_104', dir='mesh'),
             soma=dict(cell_body_id=soma_id, centroid_um=soma[1:4].round(2).tolist(), diameter_um=round(float((6 * soma[4] / np.pi) ** (1 / 3)), 1)),
             inputs=dict(n=int(len(out['post']['rows'])), pos=pts('post', 'post').ravel().tolist(), type=out['post']['typ'].tolist()),
             outputs=dict(n=int(len(out['pre']['rows'])), pos=pts('pre', 'pre').ravel().tolist(), type=out['pre']['typ'].tolist()),
             type_codes={'0': 'not matched', '1': 'inhibitory', '2': 'excitatory'},
             counts={side: {k: int((out[side]['typ'] == v).sum()) for k, v in (('excitatory', 2), ('inhibitory', 1), ('unmatched', 0))} for side in out},
             c3_segments={side: out[side]['segs'] for side in out}, annotations_decoded={side: out[side]['decoded'] for side in out},
             source='synapse_locations.csv (proofread_104) for location; c3/synapses/precomputed relationship index for type (machine-classified)')
    np.save(CACHE / 'm2_ann_ids.npy', np.concatenate([out['post']['ann_id'], out['pre']['ann_id']]))
    (OUT / 'm2.json').write_text(json.dumps(J, separators=(',', ':')))
    print('counts', J['counts'], 'bytes', (OUT / 'm2.json').stat().st_size)


if __name__ == '__main__':
    main()
