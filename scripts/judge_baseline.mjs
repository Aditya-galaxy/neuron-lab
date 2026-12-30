// Is the list better than a one-line rule? Compares it with the same number of cells per image picked by unusual size
// (largest |log(volume / median)|) and with picking at random. Needs judge_prep.py output.
//   node --max-old-space-size=4000 scripts/judge_baseline.mjs NAME [...]      (DIR=folder to read other arrays)
import fs from 'node:fs'; import * as C from '../web/src/viewer/cells.js';
const dir = process.env.DIR || new URL('../data/raw/real/cp/', import.meta.url).pathname, rd = (f) => { const b = fs.readFileSync(dir + f); return new Uint16Array(b.buffer, b.byteOffset, b.length / 2); }, all = { cells: 0, wrong: 0, listed: 0, list: 0, size: 0, chance: 0 };
const show = (n, r) => console.log(`${n}: ${r.cells} cells, ${r.wrong} wrong | ${r.listed} listed; really wrong: list ${r.list}, unusual size ${r.size}, at random ${r.chance.toFixed(0)}`);
for (const n of process.argv.slice(2)) {
  const J = JSON.parse(fs.readFileSync(dir + n + '.json')), raw = rd(n + '.im'), lab = Int32Array.from(rd(n + '.lab')), S = J.shape, [Z, Y, X] = S, bb = new Map();
  for (let z = 0, i = 0; z < Z; z++) for (let y = 0; y < Y; y++) for (let x = 0; x < X; x++, i++) { const l = lab[i]; if (!l) continue; const b = bb.get(l); if (!b) bb.set(l, [z, y, x, z, y, x]); else { if (y < b[1]) b[1] = y; if (x < b[2]) b[2] = x; b[3] = z; if (y > b[4]) b[4] = y; if (x > b[5]) b[5] = x; } }
  const objs = [...bb].map(([id, b]) => C.measureCell(lab, [raw], S, J.voxel, id, b)), by = new Map(objs.map((o) => [o.id, o])), r = C.checkAll(lab, raw, S, J.voxel, objs), wrong = (l) => l.filter((o) => J.cells[o.id].e !== 'ok').length;
  const list = objs.filter((o) => C.suspicions(o, r.F.get(o.id), r.N, by, r.F).length), med = objs.map((o) => o.voxels).sort((a, b) => a - b)[objs.length >> 1], odd = (o) => Math.abs(Math.log(o.voxels / med));
  const k = list.length, x = { cells: objs.length, wrong: wrong(objs), listed: k, list: wrong(list), size: wrong([...objs].sort((a, b) => odd(b) - odd(a)).slice(0, k)), chance: k * wrong(objs) / objs.length };
  show(n, x); for (const q in all) all[q] += x[q];
}
if (process.argv.length > 3) show('ALL', all);
