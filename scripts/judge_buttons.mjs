// Does the main button for each reason leave more right cells than before (IoU >= 0.5)? Needs judge_prep.py output.
//   node --max-old-space-size=4000 scripts/judge_buttons.mjs NAME [...]      (DIR=folder to read other arrays)
import fs from 'node:fs'; import * as C from '../web/src/viewer/cells.js';
const dir = process.env.DIR || new URL('../data/raw/real/cp/', import.meta.url).pathname, rd = (f) => { const b = fs.readFileSync(dir + f); return new Uint16Array(b.buffer, b.byteOffset, b.length / 2); }, all = [];
for (const n of process.argv.slice(2)) {
  const J = JSON.parse(fs.readFileSync(dir + n + '.json')), raw = rd(n + '.im'), gt = rd(n + '.gt'), lab = Int32Array.from(rd(n + '.lab')), S = J.shape, [Z, Y, X] = S, bb = new Map(), gn = new Map();
  for (let z = 0, i = 0; z < Z; z++) for (let y = 0; y < Y; y++) for (let x = 0; x < X; x++, i++) { if (gt[i]) gn.set(gt[i], (gn.get(gt[i]) || 0) + 1); const l = lab[i]; if (!l) continue; const b = bb.get(l); if (!b) bb.set(l, [z, y, x, z, y, x]); else { if (y < b[1]) b[1] = y; if (x < b[2]) b[2] = x; b[3] = z; if (y > b[4]) b[4] = y; if (x > b[5]) b[5] = x; } }
  const objs = [...bb].map(([id, b]) => C.measureCell(lab, [raw], S, J.voxel, id, b)), by = new Map(objs.map((o) => [o.id, o])), r = C.checkAll(lab, raw, S, J.voxel, objs);
  const right = (idx) => { const c = new Map(); for (const i of idx) if (gt[i]) c.set(gt[i], (c.get(gt[i]) || 0) + 1); for (const [g, k] of c) if (k / (idx.length + gn.get(g) - k) >= 0.5) return 1; return 0; };
  const vox = (o) => { const out = [], b = o.bbox; for (let z = b[0]; z <= b[3]; z++) for (let y = b[1]; y <= b[4]; y++) for (let x = b[2], i = (z * Y + y) * X + x; x <= b[5]; x++, i++) if (lab[i] === o.id) out.push(i); return out; };
  const fitted = (id, bbox, idx, least = 2) => { const t = C.fitOutline(lab, raw, S, J.voxel, C.measureCell(lab, [raw], S, J.voxel, id, bbox)); return right(t && t.contrast >= least ? t.idx : idx); }, paint = (idx, id) => { for (const i of idx) lab[i] = id; }; // on the labels as they are at that moment; after a split or merge the Viewer offers Fit only where the edge is clear
  for (const o of objs) {
    const w = C.suspicions(o, r.F.get(o.id), r.N, by, r.F); if (!w.length) continue; const kind = w[0].kind, me = vox(o), x = { kind, wrong: J.cells[o.id].e !== 'ok', now: right(me), done: 0, refit: 0 };
    if (kind === 'merge' || kind === 'big') { const s = C.split(lab, S, J.voxel, o.id, o.bbox); if (!s) continue; const ids = s.parts.map((_, k) => (k ? 1e6 + k : o.id)); s.parts.forEach((p, k) => paint(p, ids[k])); s.parts.forEach((p, k) => { x.done += right(p); x.refit += fitted(ids[k], o.bbox, p, C.CLEAR); }); paint(me, o.id); }
    else if (kind === 'split') { const p = by.get(w[0].with), pv = vox(p), both = [...me, ...pv]; x.now += right(pv); paint(me, p.id); x.done = right(both); x.refit = fitted(p.id, o.bbox.map((v, k) => (k < 3 ? Math.min(v, p.bbox[k]) : Math.max(v, p.bbox[k]))), both, C.CLEAR); paint(me, o.id); }
    else if (kind === 'outline' || kind === 'bump') x.done = x.refit = fitted(o.id, o.bbox, me);
    else if (['small', 'dim', 'flat'].includes(kind) && (o.volume < 0.2 * r.N.volume || (kind === 'dim' && w.some((y) => y.kind === 'big')))) x.kind = 'speck'; // the same rule as in web/src/viewer/fix.js
    else continue; all.push(x);
  }
  console.log(`${n}: ${objs.length} cells, typical height / width ${r.N.tall.toFixed(2)}${r.N.sliced ? ' -> "this whole result looks wrong"' : ''}`);
}
const sum = (l, k) => l.reduce((a, x) => a + x[k], 0);
for (const [k, name] of [['merge', 'Looks merged: Split'], ['big', 'Very large: Split'], ['split', 'Looks cut in two: Merge'], ['bump', 'Rough outline: Fit'], ['outline', 'Loose outline: Fit'], ['speck', 'Speck, faint blob: Delete']]) { const l = all.filter((x) => x.kind === k); console.log(`${name.padEnd(25)} ${l.length} listed, ${l.filter((x) => x.wrong).length} wrong; right cells ${sum(l, 'now')} -> ${sum(l, 'done')}, then fitted ${sum(l, 'refit')} (better ${l.filter((x) => x.refit > x.done).length}, worse ${l.filter((x) => x.refit < x.done).length})`); }
