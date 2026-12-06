"""Run the viewer's reconstruction (seg.worker.js under Node, default settings) on image/label pairs and score it.
    .venv/bin/python scripts/bench_seg.py NAME VZ,VY,VX img1.tif:gt1.tif [img2.tif:gt2.tif ...]
Images are passed as uint16 (rescaled to 0..65535 if another dtype), exactly as the viewer would hold them.
Prints one line per pair and the pooled totals (matches summed over all images)."""
import sys, os, json, subprocess, tempfile, numpy as np, tifffile
sys.path.insert(0, os.path.dirname(__file__))
from score_seg import score

HERE = os.path.dirname(os.path.abspath(__file__))
name, vox, pairs = sys.argv[1], sys.argv[2], sys.argv[3:]
opts = os.environ.get('SEG_OPTS', '{}')
tot = dict(gt=0, pred=0, tp=0); ious = []
tmp = tempfile.mkdtemp()
for p in pairs:
    ip, gp = p.split(':')
    img = tifffile.imread(ip); gt = tifffile.imread(gp)
    img = np.squeeze(img); gt = np.squeeze(gt)
    assert img.shape == gt.shape, (img.shape, gt.shape)
    if img.dtype != np.uint16:
        f = img.astype(np.float64); f = (f - f.min()) / max(1e-9, f.max() - f.min()) * 65535; img = f.astype(np.uint16)
    raw, out = os.path.join(tmp, 'in.u16'), os.path.join(tmp, 'out.i32')
    img.tofile(raw)
    shp = ','.join(map(str, img.shape))
    r = subprocess.run(['node', os.path.join(HERE, 'seg_harness.mjs'), raw, shp, vox, opts, out], capture_output=True, text=True)
    if r.returncode: print(r.stderr); sys.exit(1)
    pred = np.fromfile(out, np.int32).reshape(img.shape)
    s = score(pred, gt)
    print(os.path.basename(ip), shp, s, flush=True)
    for k in tot: tot[k] += s[k]
    ious += [s['mean_iou_matched']] * s['tp']
P = tot['tp'] / max(1, tot['pred']); R = tot['tp'] / max(1, tot['gt'])
print(json.dumps(dict(dataset=name, images=len(pairs), **tot, f1=round(2 * P * R / max(1e-9, P + R), 3),
                      mean_iou=round(float(np.mean(ious)) if ious else 0, 3))))
