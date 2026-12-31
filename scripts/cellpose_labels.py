"""Cellpose label images for testing the Viewer's "Check and fix cells", saved beside the other test data (not in git).
    .venv-cp/bin/python scripts/cellpose_labels.py NAME [...]     (names below; writes data/raw/real/cp/NAME.tif)
Then: .venv-cp/bin/python scripts/judge_prep.py NAME && node scripts/judge_fix.mjs NAME
With Cellpose 3 installed it runs cyto3, told the true median diameter; with Cellpose 4 its default model (cpsam_v2) and default settings.
DIR=folder keeps the results elsewhere; SEG=1 also saves the _seg.npy file that Cellpose's own code writes."""
import sys, os, time, numpy as np, tifffile
R = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../data/raw/real/'); P = 'Platynereis-Nuclei-CBG/Platynereis-Nuclei-CBG/train/'; I = 'Platynereis-ISH-Nuclei-CBG/Platynereis-ISH-Nuclei-CBG/test/'; K = 'skull/Mouse-Skull-Nuclei-CBG/test/'
# name: image, expert labels, voxel z and x (µm), stitch threshold (0 = full 3D)
SETS = {f'platy{k}': (P + f'images/dataset_hdf5_{k}_0.tif', P + f'masks/dataset_hdf5_{k}_0.tif', 2.031, .406, .25) for k in ('000', '050', '100', '150', '200', '250', '300', '350')}
SETS |= {f'star{k}': (f'stardist/test/images/stack_00{k}.tif', f'stardist/test/masks/stack_00{k}.tif', 2, 1, 0) for k in (27, 28, 29)}
SETS |= {'skull': (K + 'images/X2_right.tif', K + 'masks/Y2_right.tif', 1, 1, 0), 'ish': (I + 'images/X02_test.tif', I + 'masks/Y02_test.tif', .45, .45, .25)}
OUT = os.environ.get('DIR', R + 'cp').rstrip('/') + '/'
if __name__ == '__main__':
    from importlib.metadata import version; from cellpose import models, io
    v4 = int(version('cellpose').split('.')[0]) >= 4; m = models.CellposeModel(gpu=True) if v4 else models.CellposeModel(gpu=True, model_type='cyto3'); os.makedirs(OUT, exist_ok=True)
    for n in sys.argv[1:]:
        ip, gp, vz, vx, st = SETS[n]; img = np.squeeze(tifffile.imread(R + ip)).astype(np.float32); v = np.bincount(np.squeeze(tifffile.imread(R + gp)).ravel())[1:]; v = v[v > 0] * vz * vx * vx
        d = (6 * np.median(v) / np.pi) ** (1 / 3) / vx; ms = int((4 / 3) * np.pi * (d / 6) ** 3 * vx / vz); t = time.time(); kw = dict(z_axis=0) if v4 else dict(channels=[0, 0], z_axis=0, diameter=d, min_size=ms)
        lab, fl = (m.eval(img, do_3D=False, stitch_threshold=st, **kw) if st else m.eval(img, do_3D=True, anisotropy=vz / vx, **kw))[:2]
        if os.environ.get('FLOWS'): os.makedirs(os.environ['FLOWS'], exist_ok=True); np.save(f"{os.environ['FLOWS']}/{n}_rgb.npy", fl[0])
        tifffile.imwrite(OUT + f'{n}.tif', lab.astype(np.uint16), compression='zlib'); print(n, img.shape, int(lab.max()), 'cells', f'{time.time() - t:.0f} s', flush=True)
        if os.environ.get('SEG'): io.masks_flows_to_seg(img, lab, fl, f'{OUT}{n}.tif')
