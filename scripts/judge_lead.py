"""Is the list's lead over picking the most unusual sizes more than chance? Cells are drawn again at random within each image, 5,000 times.
    OUT=rows.json node scripts/judge_flow.mjs FLOWS ROWS NAME [...]   then   DIR=folder python scripts/judge_lead.py rows.json"""
import json, os, sys, numpy as np
D = os.environ.get('DIR', os.path.join(os.path.dirname(os.path.abspath(__file__)), '../data/raw/real/cp')); R = json.load(open(sys.argv[1])); rng = np.random.default_rng(1); X = []; T = []
for n in dict.fromkeys(r['n'] for r in R):
    v = np.bincount(np.fromfile(f'{D}/{n}.lab', np.uint16)); r = [q for q in R if q['n'] == n]; vol = np.array([v[q['id']] for q in r]); bad = np.array([not q['ok'] for q in r]); li = np.array([q['list'] for q in r]); fl = li | np.array([q['d'] for q in r])
    order = np.argsort(-np.abs(np.log(vol / np.sort(vol)[len(vol) // 2])), kind='stable'); size = lambda k: np.isin(np.arange(len(r)), order[:k])
    row = [len(r), bad.sum()]; d = []
    for f in (li, fl): s = size(f.sum()); row += [f.sum(), (bad & f).sum(), (bad & s).sum(), f.sum() * bad.mean()]; d.append(bad * (f.astype(int) - s))
    X.append(np.stack(d, 1)); T.append(row)
t = np.sum(T, 0); B = np.array([sum(x[rng.integers(0, len(x), len(x))].sum(0) for x in X) for _ in range(5000)])
print(f'{t[0]:.0f} cells, {t[1]:.0f} wrong')
for k, name in enumerate(('list', "list + Cellpose's own prediction")):
    f, w, s, c = t[2 + 4 * k:6 + 4 * k]; lo, hi = np.percentile(B[:, k], [2.5, 97.5]); print(f'{name}: {f:.0f} flagged, {w:.0f} wrong; same number by unusual size {s:.0f}, at random {c:.0f}; lead {w - s:.0f} (95% {lo:.0f} to {hi:.0f})')
