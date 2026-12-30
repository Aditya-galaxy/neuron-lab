// How well does "Check and fix cells" find and repair Cellpose errors? Needs judge_prep.py output.
//   node --max-old-space-size=6000 scripts/judge_fix.mjs NAME [...]
import fs from 'node:fs'; import * as C from '../web/src/viewer/cells.js';
const dir = process.env.DIR || new URL('../data/raw/real/cp/', import.meta.url).pathname, rd = (f) => { const b = fs.readFileSync(dir + f); return new Uint16Array(b.buffer, b.byteOffset, b.length / 2); }, med = (a) => { a = [...a].sort((x, y) => x - y); return a.length ? a[a.length >> 1] : NaN; }, level = +(process.env.LEVEL || 0.5), all = [];
for (const n of process.argv.slice(2)) {
  const J = JSON.parse(fs.readFileSync(dir + n + '.json')), raw = rd(n + '.im'), gt = rd(n + '.gt'), lab = Int32Array.from(rd(n + '.lab')), [Z, Y, X] = J.shape, bb = new Map(), gn = new Map();
  for (let z = 0, i = 0; z < Z; z++) for (let y = 0; y < Y; y++) for (let x = 0; x < X; x++, i++) { if (gt[i]) gn.set(gt[i], (gn.get(gt[i]) || 0) + 1); const l = lab[i]; if (!l) continue; const b = bb.get(l); if (!b) bb.set(l, [z, y, x, z, y, x]); else { if (y < b[1]) b[1] = y; if (x < b[2]) b[2] = x; b[3] = z; if (y > b[4]) b[4] = y; if (x > b[5]) b[5] = x; } }
  const objs = [...bb].map(([id, b]) => C.measureCell(lab, [raw], J.shape, J.voxel, id, b)), by = new Map(objs.map((o) => [o.id, o])); let t = Date.now(); const r = C.checkAll(lab, raw, J.shape, J.voxel, objs), ms = Date.now() - t; t = Date.now();
  const rows = objs.map((o) => { const f = C.fitOutline(lab, raw, J.shape, J.voxel, o, { level }), j = J.cells[o.id], w = C.suspicions(o, r.F.get(o.id), r.N, by, r.F); let after = null; if (f && j.gt) { let k = 0; for (const i of f.idx) if (gt[i] === j.gt) k++; after = k / (f.idx.length + gn.get(j.gt) - k); } return { n, id: o.id, ...j, same: f?.same, share: f?.share, contrast: f?.contrast, after, why: w.map((x) => x.kind), s: w[0]?.score ?? 0 }; });
  all.push(...rows); report(n, rows, `check ${ms} ms, outlines ${Date.now() - t} ms`);
}
if (process.argv.length > 3) report('ALL', all, '');
if (process.env.DUMP) fs.writeFileSync(process.env.DUMP, JSON.stringify(all));
function report(n, rows, extra) {
  const bad = rows.filter((x) => x.e !== 'ok'), fl = rows.filter((x) => x.why.length), g = (l) => `${fl.filter((x) => l.includes(x.e)).length}/${rows.filter((x) => l.includes(x.e)).length}`;
  console.log(`\n${n}: ${rows.length} cells, ${bad.length} wrong; flagged ${fl.length}, of which wrong ${fl.filter((x) => x.e !== 'ok').length}. ${extra}\n  found: merged ${g(['merged'])} part ${g(['part'])} false ${g(['false'])} outline ${g(['poor'])}`);
  for (const [name, set] of [['outline', ['poor']], ['right', ['ok']]]) { const a = rows.filter((x) => set.includes(x.e) && x.after != null); if (a.length) console.log(`  fit to image, ${name} cells (${a.length}): IoU ${med(a.map((x) => x.iou)).toFixed(2)} -> ${med(a.map((x) => x.after)).toFixed(2)}; better ${a.filter((x) => x.after > x.iou + 0.02).length}, worse ${a.filter((x) => x.after < x.iou - 0.02).length}; now right ${a.filter((x) => x.after >= 0.5).length}; same ${med(a.map((x) => x.same)).toFixed(2)}`); }
  const o = fl.filter((x) => x.why.includes('outline')), h = o.filter((x) => x.after != null); if (o.length) console.log(`  outline flags ${o.length}: wrong cells ${o.filter((x) => x.e !== 'ok').length}, bad outline ${o.filter((x) => x.e === 'poor').length}; fitting makes better ${h.filter((x) => x.after > x.iou + 0.02).length}, worse ${h.filter((x) => x.after < x.iou - 0.02).length}`);
}
