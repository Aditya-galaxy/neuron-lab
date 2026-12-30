// How precise are the repairs? Runs them on realistic made-up nuclei whose surface is known exactly (phantom.mjs) and measures the distance to it in µm.
//   node checks/precision.mjs [seed ...]        LIMITS=0 only prints
import { phantom } from './phantom.mjs';
const C = await import(process.env.CELLS || '../src/viewer/cells.js');
const med = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : NaN; }, mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
export const boxOf = (lab, [Z, Y, X], id) => { const b = [Z, Y, X, -1, -1, -1]; for (let i = 0; i < lab.length; i++) if (lab[i] === id) { const p = [(i / (Y * X)) | 0, ((i / X) | 0) % Y, i % X]; for (let k = 0; k < 3; k++) { if (p[k] < b[k]) b[k] = p[k]; if (p[k] > b[k + 3]) b[k + 3] = p[k]; } } return b; };

/** Distance of a voxel outline to the exact surface, over the faces between inside and outside: mean signed (bias), mean size, 95th percentile. */
export function toSurface(idx, cell, [, Y, X], voxel) {
  const s = new Set(idx), d = []; for (const i of idx) { const z = (i / (Y * X)) | 0, y = ((i / X) | 0) % Y, x = i % X, p = [(z + 0.5) * voxel[0], (y + 0.5) * voxel[1], (x + 0.5) * voxel[2]];
    for (const [k, e, j] of [[1, 1, i + X], [1, -1, i - X], [2, 1, i + 1], [2, -1, i - 1]]) if (!s.has(j)) { const q = p.slice(); q[k] += (e * voxel[k]) / 2; d.push(cell.signed(q)); } }
  const a = d.map(Math.abs).sort((u, v) => u - v); return { bias: mean(d), size: mean(a), far: a[Math.floor(0.95 * (a.length - 1))] };
}
const line = (n, r) => { const c = r.filter(Boolean); console.log(`  ${n.padEnd(28)} ${String(c.length).padStart(3)}/${r.length} | distance ${mean(c.map((x) => x.size)).toFixed(3)} µm, bias ${(mean(c.map((x) => x.bias)) >= 0 ? '+' : '') + mean(c.map((x) => x.bias)).toFixed(3)}, 95% within ${mean(c.map((x) => x.far)).toFixed(2)} | volume off by ${med(c.map((x) => 100 * Math.abs(x.vol))).toFixed(1)}% (${(100 * mean(c.map((x) => x.vol))).toFixed(1)}%)`); return { size: mean(c.map((x) => x.size)), bias: mean(c.map((x) => x.bias)), vol: med(c.map((x) => 100 * Math.abs(x.vol))), done: c.length / r.length }; };

export function measure({ name, ...opt }) {
  const P = phantom(opt), { shape, voxel, raw, truth, cells, touching } = P, [Z, Y, X] = shape, vv = voxel[0] * voxel[1] * voxel[2], out = {}, got = { exact: [], loose: [], tight: [], shifted: [], ideal: [] }, was = { loose: [], tight: [], shifted: [] }, pair = new Set(touching.flat());
  const judge = (idx, c) => ({ ...toSurface(idx, c, shape, voxel), vol: (idx.length * vv) / c.exact().volume - 1 });
  const ids = cells.map((c, k) => k + 1).filter((id) => !pair.has(id)), vox = new Map(ids.map((id) => [id, []])); truth.forEach((v, i) => vox.get(v)?.push(i));
  for (const [k, id] of ids.entries()) { const c = cells[id - 1]; if (!vox.get(id).length) continue; got.ideal.push(judge(vox.get(id), c)); const turn = (k * 2.4) % 6.28, step = [0, 0.8 * Math.sin(turn), 0.8 * Math.cos(turn)];
    for (const [kind, grow, move] of [['exact', 0, 0], ['loose', 0.8, 0], ['tight', -0.8, 0], ['shifted', 0, 1]]) {
      const lab = truth.slice(), idx = [], b = boxOf(truth, shape, id); for (const i of vox.get(id)) lab[i] = 0;
      for (let z = Math.max(0, b[0] - 2); z <= Math.min(Z - 1, b[3] + 2); z++) for (let y = Math.max(0, b[1] - 6); y <= Math.min(Y - 1, b[4] + 6); y++) for (let x = Math.max(0, b[2] - 6); x <= Math.min(X - 1, b[5] + 6); x++) { const i = (z * Y + y) * X + x; if (!lab[i] && c.signed([(z + 0.5) * voxel[0], (y + 0.5) * voxel[1] - move * step[1], (x + 0.5) * voxel[2] - move * step[2]]) < grow) { lab[i] = id; idx.push(i); } }
      if (was[kind]) was[kind].push(judge(idx, c)); const t = C.fitOutline(lab, raw, shape, voxel, C.measureCell(lab, [raw], shape, voxel, id, boxOf(lab, shape, id))); got[kind].push(t && judge(t.idx, c)); } }
  console.log(`\n${name}: ${ids.length} separate nuclei, voxel ${voxel.join(' × ')} µm`); out.ideal = line('best possible with voxels', got.ideal);
  for (const k of ['loose', 'tight', 'shifted']) { line(`${k} by 0.8 µm`, was[k]); out[k] = line('  after Fit', got[k]); } out.exact = line('already exact, after Fit', got.exact);
  // pairs pressed together and labelled as one: Split, then each half against its own nucleus
  const lab = truth.slice(); for (const [a, b] of touching) for (let i = 0; i < lab.length; i++) if (lab[i] === b) lab[i] = a; const objs = [...new Set(lab)].filter(Boolean).map((id) => C.measureCell(lab, [raw], shape, voxel, id, boxOf(lab, shape, id))), F = C.checkAll(lab, raw, shape, voxel, objs), halves = [];
  for (const [a, b] of touching) { const s = C.split(lab, shape, voxel, a, boxOf(lab, shape, a)); if (!s || s.parts.length < 2) { halves.push(0, 0); continue; } let wrong = 0, all = 0; const q = s.parts.map((p) => { let k = 0; for (const i of p) if (truth[i] === a) k++; return k / p.length; }); s.parts.forEach((p, k) => { for (const i of p) { all++; if ((truth[i] === a) !== q[k] > 0.5) wrong++; } }); halves.push(1 - wrong / all); }
  out.split = halves.length ? Math.min(...halves) : 1; if (halves.length) console.log(`  Split of ${touching.length} touching pairs: voxels on the right side ${halves.map((v) => (100 * v).toFixed(1) + '%').join(', ')}`);
  const by = new Map(objs.map((o) => [o.id, o])), listed = objs.map((o) => [o.id, C.suspicions(o, F.F.get(o.id), F.N, by, F.F).map((w) => w.kind)]).filter(([, w]) => w.length); out.found = touching.filter(([a]) => listed.some(([id, w]) => id === a && w.includes('merge'))).length; out.alarms = listed.filter(([id]) => !pair.has(id)).length; console.log(`  List: ${out.found} of ${touching.length} joined pairs named as merged, ${out.alarms} of ${ids.length} good nuclei listed`); out.n = ids.length; out.pairs = touching.length; return out;
}
// Scenes and what must hold in them. "distance" is the mean distance of the fitted outline to the exact surface; the best a voxel outline can do here is 0.035 µm.
// The last two are hard on Fit from a label drawn far too small: the pixels around it are still the cell.
const SCENES = [{ name: 'Bright (top of a stack)', photons: 65 }, { name: 'Dim (deep in a stack)', photons: 9 }, { name: 'Fine voxels', photons: 65, voxel: [0.3, 0.1, 0.1], shape: [56, 200, 200], size: [2.6, 3, 3.4], cells: 10, pairs: 1, limit: { size: 0.15, vol: 12 } },
  { name: 'Small cells, coarse voxels', photons: 65, voxel: [1, 0.4, 0.4], shape: [40, 120, 120], size: [2, 2.4, 2.8], cells: 14, pairs: 1, psf: [0.5, 0.15], limit: { size: 0.3, vol: 30, split: 0.95, alarms: 2, missed: 1 } }] /* 12 pixels wide, 5 slices tall: a blurred voxel is a large part of the cell */, LIMIT = { size: 0.1, vol: 6.5, split: 0.97, alarms: 1, missed: 0 };
if (process.argv[1]?.endsWith('precision.mjs')) {
  const seeds = process.argv.slice(2).map(Number), wrong = [], extra = process.env.OPT ? JSON.parse(process.env.OPT) : {}; if (!seeds.length) seeds.push(1);
  for (const seed of seeds) for (const { limit, ...s } of SCENES) { const L = { ...LIMIT, ...limit }, r = measure({ seed, fade: 60, shape: [40, 224, 224], cells: 12, pairs: 2, ...s, ...extra }), must = (ok, what) => ok || wrong.push(`${s.name}, seed ${seed}: ${what}`);
    for (const k of ['loose', 'tight', 'shifted', 'exact']) must(r[k].done === 1 && r[k].size <= L.size && r[k].vol <= L.vol, `Fit from ${k} is ${r[k].size.toFixed(3)} µm off, volume ${r[k].vol.toFixed(1)}%`); must(r.split >= L.split, `Split puts ${(100 * (1 - r.split)).toFixed(1)}% on the wrong side`); must(r.pairs - r.found <= L.missed, `${r.pairs - r.found} joined pairs not listed`); must(r.alarms <= L.alarms, `${r.alarms} good nuclei listed`); }
  if (process.env.LIMITS !== '0') { if (wrong.length) { console.log('\n✗ not precise enough:\n  ' + wrong.join('\n  ')); process.exit(1); } console.log('\n✓ the repairs are as precise as they should be'); }
}
