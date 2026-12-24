"""Judge every predicted cell against the expert labels, and write raw arrays for judge_fix.mjs (data/raw/real/cp/NAME.*)."""
import sys, os, json, numpy as np, tifffile
from collections import Counter
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from cellpose_labels import SETS, R
for n in sys.argv[1:]:
    ip, gp, vz, vx, _ = SETS[n]; im = np.squeeze(tifffile.imread(R + ip)); gt = np.squeeze(tifffile.imread(R + gp)).astype(np.int64); lab = tifffile.imread(R + f'cp/{n}.tif').astype(np.int64)
    out = R + f'cp/{n}'; np.clip(im.astype(np.float32), 0, 65535).astype(np.uint16).tofile(out + '.im'); lab.astype(np.uint16).tofile(out + '.lab'); gt.astype(np.uint16).tofile(out + '.gt')
    c = np.zeros((lab.max() + 1, gt.max() + 1), np.int64); np.add.at(c, (lab.ravel(), gt.ravel()), 1); a, b = c.sum(1), c.sum(0); res = {}
    for i in range(1, len(a)):
        if not a[i]: continue
        r = c[i].copy(); bg = r[0]; r[0] = 0; j = int(r.argmax()); iou = r[j] / (a[i] + b[j] - r[j]) if r[j] else 0; cover = int((r[1:] >= .5 * b[1:])[b[1:] > 0].sum())
        e = 'merged' if cover > 1 else 'ok' if iou >= .5 else 'false' if bg > .7 * a[i] and r[j] < .5 * b[j] else 'part' if r[j] >= .5 * a[i] and r[j] < .6 * b[j] else 'poor'
        res[i] = dict(e=e, iou=round(float(iou), 3), gt=j, inside=round(float(r[j] / a[i]), 2), covered=round(float(r[j] / b[j]), 2) if j else 0)
    missed = {int(k): [float(x.mean()) for x in np.nonzero(gt == k)] for k in range(1, len(b)) if b[k] and c[0, k] > .8 * b[k]}
    json.dump(dict(shape=im.shape, voxel=[vz, vx, vx], cells=res, missed=missed), open(out + '.json', 'w'))
    s = [v for v in res.values() if v['e'] == 'poor']; ok = [v['iou'] for v in res.values() if v['e'] == 'ok']
    print(n, dict(Counter(v['e'] for v in res.values())), f'missed {len(missed)} of {int((b[1:] > 0).sum())}; median IoU of right cells {np.median(ok) if ok else 0:.2f}'); print('  poor: label/true volume, share inside, share covered:', [(round(v['covered'] / max(v['inside'], .01), 1) ** -1 if 0 else round(v['covered'] / max(v['inside'], .01), 1), v['inside'], v['covered']) for v in s][:14])
