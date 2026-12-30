"""Label files as numpy and Cellpose write them, for checking web/src/viewer/npy.js (compared by scripts/test_npy.mjs).
    python scripts/make_test_npy.py OUT        every .npy gets a .raw (uint32, C order) and a line in list.json
Real Cellpose files: run with the .venv-cp environment and add --cellpose NAME (names in cellpose_labels.py)."""
import sys, os, json, pickle, numpy as np
out = sys.argv[1]; os.makedirs(out, exist_ok=True); L = {}
def keep(name, truth): t = np.asarray(truth); t = t.reshape((1,) * (3 - t.ndim) + t.shape) if t.ndim < 3 else t; t.astype('<u4').tofile(f'{out}/{name}.raw'); L[name] = list(t.shape)
def seg(name, d, protocol=None):
    if protocol is None: np.save(f'{out}/{name}.npy', d)
    else:
        import numpy.lib.format as F
        with open(f'{out}/{name}.npy', 'wb') as f: F.write_array_header_1_0(f, {'descr': '|O', 'fortran_order': False, 'shape': ()}); pickle.dump(np.array(d, dtype=object), f, protocol=protocol)
    keep(name, np.squeeze(d['masks']) if d['masks'].ndim > 3 else d['masks'])
rng = np.random.default_rng(1); m = np.kron(rng.integers(0, 90, (5, 6, 7)), np.ones((2, 3, 4), int)); v = np.__version__[0]
if '--cellpose' in sys.argv:
    import tifffile; from cellpose import models, io; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); from cellpose_labels import SETS, R
    for n in sys.argv[sys.argv.index('--cellpose') + 1:]:
        img = np.squeeze(tifffile.imread(R + SETS[n][0])).astype(np.float32); M = models.CellposeModel(gpu=True, model_type='cyto3')
        for how, kw in (('3d', dict(do_3D=True)), ('stitch', dict(stitch_threshold=0.25))):
            masks, flows, _ = M.eval(img, channels=[0, 0], z_axis=0, diameter=20, **kw); f = f'{n}_{how}_cp'; io.masks_flows_to_seg(img, masks, flows, f'{out}/{f}.tif', diams=20.0); back = np.load(f'{out}/{f}_seg.npy', allow_pickle=True).item()['masks']; keep(f + '_seg', back); print(f, masks.shape, back.dtype, int(back.max()), 'cells', os.path.getsize(f'{out}/{f}_seg.npy') // 1000, 'kB')
else:
    for dt in ('<u2', '>u2', '<u4', '<i4', '<i8', '>i8', '|u1', '<f4', '<f8'): np.save(f'{out}/v{v}_plain_{dt[1:]}{"be" if dt[0] == ">" else ""}.npy', m.astype(dt)); keep(f'v{v}_plain_{dt[1:]}{"be" if dt[0] == ">" else ""}', m)
    np.save(f'{out}/v{v}_fortran.npy', np.asfortranarray(m.astype('u2'))); keep(f'v{v}_fortran', m); np.save(f'{out}/v{v}_flat.npy', m[3]); keep(f'v{v}_flat', m[3]); np.save(f'{out}/v{v}_one.npy', m[None].astype('u2')); keep(f'v{v}_one', m)
    gui = lambda x: {'outlines': x * 0, 'colors': np.zeros((90, 3), np.uint8), 'masks': x, 'current_channel': 0, 'filename': '/data/é stack.tif', 'flows': [np.zeros((4, *x.shape), np.float32), [], None, np.zeros(3)], 'zdraw': [None, [1, 2, 300]] * 600, 'model_path': 0, 'flow_threshold': 0.4, 'cellprob_threshold': -1.5, 'normalize_params': {'lowhigh': None, 'percentile': [1.0, 99.0], 'invert': False, 'tile': np.float64(3.5)}, 'restore': None, 'ratio': np.float32(1.0), 'diameter': 30.0, 'big': 2 ** 70, 'neg': -5, 'set': {1, 2}, 'tup': (1, 2, 3, 4), 'after': x}
    seg(f'v{v}_gui', gui(m.astype('u2'))); seg(f'v{v}_gui_fortran', gui(np.asfortranarray(m.astype('u4')))); seg(f'v{v}_shared', {'a': m, 'masks': m, 'b': m})
    for p in (3, 4, 5):  # numpy itself never writes protocol 2
        seg(f'v{v}_protocol{p}', gui(m.astype('u2')), p)
p = f'{out}/list.json'; old = json.load(open(p)) if os.path.exists(p) else {}; json.dump({**old, **L}, open(p, 'w'))
# web/checks/files/cells_seg.npy: nine box-shaped cells as the Cellpose window saves them, with arrows to each centre (the middle cell's point outwards) (voxel rule repeated in web/checks/openlabels.mjs)
if '--check-file' in sys.argv:
    z, y, x = np.mgrid[:10, :30, :30]; box = lambda a: (a % 10 >= 2) & (a % 10 < 8); b = ((1 + y // 10 * 3 + x // 10) * 37 * (box(y) & box(x) & (z >= 2) & (z < 8))).astype('u2'); d = gui(b); d['zdraw'] = [None] * 9
    dy, dx = 4.5 - y % 10, 4.5 - x % 10; far = b == 5 * 37; dy = np.where(far, -dy, dy); dx = np.where(far, -dx, dx); m = np.where(b > 0, 127 / np.hypot(dy, dx), 0); a = np.arctan2(dx, dy) + np.pi  # as cellpose.plot.dx_to_circ
    d['flows'] = [np.stack([m * (np.cos(a + k * 2 * np.pi / 3) + 1) for k in range(3)], -1).astype('u1'), b.astype('u1')]
    np.save(os.path.join(os.path.dirname(os.path.abspath(__file__)), '../web/checks/files/cells_seg.npy'), d)
