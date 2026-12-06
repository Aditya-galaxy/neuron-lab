"""Benchmark Cellpose 3 (pretrained 'nuclei' model, 3D mode) on image/label pairs, scored like bench_seg.py.
    .venv-cp/bin/python scripts/bench_cellpose.py NAME VZ,VY,VX img1.tif:gt1.tif [...]
Diameter (xy pixels) is the median equivalent diameter of the labelled nuclei, i.e. what a user who knows the
object size would type; objects under a sphere of diameter/6 are dropped (the viewer's rule); set CP_DIAM to override. Anisotropy = VZ / VX."""
import sys, os, json, time, numpy as np, tifffile
sys.path.insert(0, os.path.dirname(__file__))
from score_seg import score
from cellpose import models
name, vox, pairs = sys.argv[1], [float(v) for v in sys.argv[2].split(',')], sys.argv[3:]
model = models.CellposeModel(gpu=True, model_type=os.environ.get('CP_MODEL', 'nuclei'))
tot = dict(gt=0, pred=0, tp=0); ious = []
for p in pairs:
    ip, gp = p.split(':'); img = np.squeeze(tifffile.imread(ip)).astype(np.float32); gt = np.squeeze(tifffile.imread(gp))
    if 'CP_DIAM' in os.environ: d = float(os.environ['CP_DIAM'])
    else:
        v = np.bincount(gt.ravel())[1:]; v = v[v > 0] * np.prod(vox)            # µm³
        d = (6 * np.median(v) / np.pi) ** (1 / 3) / vox[2]                        # µm -> xy pixels
    t = time.time()
    ms = int((4 / 3) * np.pi * (d / 6) ** 3 * vox[2] / vox[0])  # same minimum volume rule as the viewer (sphere of d/6), in voxels
    st = os.environ.get('CP_STITCH')  # slice-by-slice 2D masks joined across z at this IoU, instead of full 3D
    lab, *_ = (model.eval(img, channels=[0, 0], z_axis=0, do_3D=False, stitch_threshold=float(st), diameter=d, min_size=ms) if st
               else model.eval(img, channels=[0, 0], z_axis=0, do_3D=True, anisotropy=vox[0] / vox[2], diameter=d, min_size=ms))
    s = score(lab.astype(np.int32), gt)
    print(os.path.basename(ip), img.shape, f'diam {d:.1f}px', f'{time.time() - t:.0f}s', s, flush=True)
    for k in tot: tot[k] += s[k]
    ious += [s['mean_iou_matched']] * s['tp']
P = tot['tp'] / max(1, tot['pred']); R = tot['tp'] / max(1, tot['gt'])
print(json.dumps(dict(dataset=name, model=os.environ.get('CP_MODEL', 'nuclei') + (f"+stitch{os.environ['CP_STITCH']}" if os.environ.get('CP_STITCH') else ''), **tot, f1=round(2 * P * R / max(1e-9, P + R), 3), mean_iou=round(float(np.mean(ious)) if ious else 0, 3))), flush=True)
