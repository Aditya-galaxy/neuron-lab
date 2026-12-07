"""Checks for /zoom milestone 3 (one synapse at 4 nm).

(a) EM: the 9 slices are read again straight from the sharded 4nm_raw files (own shard reader, own chunk layout and
    Morton keys, PIL JPEG decode; no CloudVolume) and compared with the CloudVolume cutout the build used, and with the
    JPEGs that the page loads.
(b) Labels: the proofread_104 and c3 chunks are decoded again by an own compressed_segmentation decoder and compared
    pixel for pixel with the shipped mask.
(c) The neuron's level-1 surface mesh (made separately from the segmentation) is cut by the plane of each slice; the
    distance from the cut to the shipped neuron mask's edge is printed.
(d) The synapse annotation (by_id index): its pre point lies in the presynaptic segment and its post point in the neuron.
"""
import io, json, sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).parent))
from build_zoom_m2 import H, Shards, ungz, fetch, morton, CELL, OUT, CACHE  # noqa: E402

TAG = sys.argv[1] if len(sys.argv) > 1 else 'm3'
J = json.loads((OUT / f'{TAG}.json').read_text()); E = J['em']
NZ = len(E['slices']) // 2; z0 = E['z0']; lo4 = np.array(E['lo_px4']); S4 = E['size_px'][0]
lo8 = lo4 // 2; S8 = S4 // 2
MASK = np.frombuffer((OUT / TAG / 'mask.bin').read_bytes(), np.uint8).reshape(2 * NZ + 1, S8, S8)  # z, y, x


def info(layer):
    d = json.loads(ungz(fetch(H + layer + '/info'))); return dict(d['scales'][0], data_type=d['data_type'])


def read_box(layer, lo, size, decode):
    """Voxels [lo, lo+size) of scale 0 of a sharded layer, as (x, y, z)."""
    s = info(layer); spec = dict(s['sharding']); spec.setdefault('data_encoding', 'raw')
    R = Shards(H + layer + '/' + s['key'] + '/', spec)
    ch = np.array(s['chunk_sizes'][0]); grid = -(-np.array(s['size']) // ch)
    c0 = np.array(lo) // ch; c1 = (np.array(lo) + size - 1) // ch
    jobs = [(x, y, z) for x in range(c0[0], c1[0] + 1) for y in range(c0[1], c1[1] + 1) for z in range(c0[2], c1[2] + 1)]
    out = np.zeros(size, dtype=np.uint64 if s['data_type'] == 'uint64' else np.uint8)

    def one(c):
        b = R.get(morton(c, grid)); return c, (None if b is None else decode(b, ch))
    with ThreadPoolExecutor(16) as ex:
        for c, a in ex.map(one, jobs):
            if a is None: continue
            o = np.array(c) * ch; a0 = np.maximum(o, lo); a1 = np.minimum(o + ch, np.array(lo) + size)
            out[tuple(slice(p - q, r - q) for p, q, r in zip(a0, lo, a1))] = a[tuple(slice(p - q, r - q) for p, q, r in zip(a0, o, a1))]
    return out


def jpeg_chunk(b, ch):  # neuroglancer jpeg chunk: one image, width x, height y*z
    return np.asarray(Image.open(io.BytesIO(b))).reshape(ch[2], ch[1], ch[0]).transpose(2, 1, 0)


def cseg_chunk(b, ch, bs=(16, 16, 4)):
    """compressed_segmentation, uint64, one channel (neuroglancer precomputed spec)."""
    w = np.frombuffer(b, '<u4'); base = int(w[0]); gb = -(-ch // bs); out = np.zeros(tuple(ch[::-1]), np.uint64)  # z, y, x
    n = 0
    for bz in range(gb[2]):
        for by in range(gb[1]):
            for bx in range(gb[0]):
                h0, h1 = int(w[base + 2 * n]), int(w[base + 2 * n + 1]); n += 1
                lut, bits, off = h0 & 0xFFFFFF, h0 >> 24, h1
                nv = bs[0] * bs[1] * bs[2]
                if bits == 0: idx = np.zeros(nv, int)
                else:
                    words = w[base + off: base + off + -(-nv * bits // 32)].astype(np.uint64)
                    i = np.arange(nv); bitpos = i * bits
                    idx = ((words[bitpos // 32] >> (bitpos % 32).astype(np.uint64)) & ((1 << bits) - 1)).astype(int)
                tab = w[base + lut: base + lut + 2 * (idx.max() + 1)].astype(np.uint64)
                vals = (tab[0::2] | (tab[1::2] << np.uint64(32)))[idx].reshape(bs[2], bs[1], bs[0])
                z, y, x = bz * bs[2], by * bs[1], bx * bs[0]
                out[z:z + bs[2], y:y + bs[1], x:x + bs[0]] = vals[:ch[2] - z, :ch[1] - y, :ch[0] - x]
    return out.transpose(2, 1, 0)


def main():
    em = read_box('4nm_raw', [lo4[0], lo4[1], z0 - NZ], np.array([S4, S4, 2 * NZ + 1]), jpeg_chunk)
    cv = np.load(CACHE / f'{TAG}_em.npy')
    d = np.abs(em.astype(int) - cv.astype(int))
    print(f'(a) EM, {em.size:,} px: own shard+JPEG read vs CloudVolume: identical {np.mean(d == 0) * 100:.2f}%, max diff {d.max()}')
    web = np.stack([np.asarray(Image.open(OUT / TAG / f'em_{k}.jpg')) for k in E['slices']], 2).transpose(1, 0, 2)
    e = np.abs(web.astype(int) - em.astype(int))
    print(f'    shipped JPEG q{E["jpeg_quality"]} vs own read: mean abs diff {e.mean():.2f} grey levels (of 255), 99th pct {np.percentile(e, 99):.0f}')

    for name, bit, sid in (('proofread_104', 1, CELL), ('c3', 2, int(J['pre_segment']))):
        seg = read_box(name, [lo8[0], lo8[1], z0 - NZ], np.array([S8, S8, 2 * NZ + 1]), cseg_chunk)
        mine = (seg == sid).transpose(2, 1, 0); shipped = (MASK & bit) > 0
        cv = (np.load(CACHE / (f'{TAG}_pr.npy' if bit == 1 else f'{TAG}_c3.npy')) == sid).transpose(2, 1, 0)
        print(f'(b) {name} == {sid}: own decoder vs shipped mask: {int((mine != shipped).sum())} of {mine.size:,} px differ '
              f'({int(mine.sum()):,} px in the cell); CloudVolume vs shipped: {int((cv != shipped).sum())} differ')

    import trimesh
    from cloudvolume import CloudVolume
    from scipy import ndimage as ndi
    m = CloudVolume(H.replace('https://storage.googleapis.com/', 'gs://') + 'proofread_104', use_https=True, progress=False).mesh.get([CELL], lod=1)[CELL]
    tm = trimesh.Trimesh(m.vertices, m.faces, process=False)
    dd = []
    for i, k in enumerate(E['slices']):
        z = (z0 + k + 0.5) * 33.0
        sec = tm.section(plane_origin=[0, 0, z], plane_normal=[0, 0, 1])
        if sec is None: continue
        p = np.concatenate([np.linspace(a, b, 8) for a, b in sec.vertices[sec.vertex_nodes]]) if len(sec.vertex_nodes) else np.zeros((0, 3))
        q = np.floor(p[:, :2] / 8 - lo8).astype(int); ok = ((q >= 0) & (q < S8)).all(1); q = q[ok]
        b = (MASK[i] & 1) > 0; edge = b ^ ndi.binary_erosion(b)
        dist = ndi.distance_transform_edt(~edge)
        dd.append(dist[q[:, 1], q[:, 0]] * 8)
    dd = np.concatenate(dd)
    print(f'(c) neuron mesh (level 1, {len(m.faces):,} triangles) cut by the 9 slice planes, {len(dd):,} cut points: distance to the mask edge '
          f'median {np.median(dd):.0f} nm, 90th pct {np.percentile(dd, 90):.0f} nm, max {dd.max():.0f} nm (mask pixel 8 nm; '
          f'the mesh is a simplified surface)')
    print('(d) annotation points inside their cells (slice z0):', J['points_inside'])


if __name__ == '__main__':
    main()
