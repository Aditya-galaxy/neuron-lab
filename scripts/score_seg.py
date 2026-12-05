"""Score a viewer segmentation (raw int32 labels saved from the browser) against a ground-truth label TIFF.
    .venv/bin/python scripts/score_seg.py pred.i32 gt.tif
Reports object counts, matches at IoU >= 0.5 (precision, recall, F1) and mean IoU of matched objects."""
import sys, numpy as np, tifffile
def score(pred, gt):
    gi, pi = gt.ravel().astype(np.int64), pred.ravel().astype(np.int64)
    ng, npr = gi.max() + 1, pi.max() + 1
    inter = np.bincount(gi * npr + pi, minlength=ng * npr).reshape(ng, npr)
    sg, sp = inter.sum(1), inter.sum(0)
    iou = inter / (sg[:, None] + sp[None, :] - inter + 1e-9)
    iou[0, :] = 0; iou[:, 0] = 0
    G = [g for g in range(1, ng) if sg[g]]; P = [p for p in range(1, npr) if sp[p]]
    best = iou.argmax(1); m = [(g, best[g], iou[g, best[g]]) for g in G if iou[g, best[g]] >= 0.5]  # IoU>0.5 matches are unique
    tp = len(m); prec = tp / max(1, len(P)); rec = tp / max(1, len(G))
    return dict(gt=len(G), pred=len(P), tp=tp, precision=round(prec, 3), recall=round(rec, 3),
                f1=round(2 * prec * rec / max(1e-9, prec + rec), 3), mean_iou_matched=round(float(np.mean([x[2] for x in m])) if m else 0, 3),
                gt_fg=round(float((gt > 0).mean()), 4), pred_fg=round(float((pred > 0).mean()), 4))
if __name__ == '__main__':
    gt = tifffile.imread(sys.argv[2]); pred = np.fromfile(sys.argv[1], np.int32).reshape(gt.shape)
    print(score(pred, gt))
