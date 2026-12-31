// "Check and fix cells": lists the cells of a label image that look wrong, and edits them (merge, split, delete, paint,
// erase, add) on a large slice with a 3D view beside it. Every edit is one operation { idx, before, after }, so undo, the
// change log and autosave all follow from it. Cells that are not touched keep their voxels and their IDs.
import { esc } from './html.js';
import * as THREE from 'three';
import { CLEAR, split, brush, fillBetween, fitOutline, measureCell, facts, suspicions } from './cells.js';
import { meshes } from './surface.js';
import { createBigSlice } from './bigslice.js';
import { toCSV, download } from './measure.js';

const DB = 'neuronlab-viewer', KEEP = 200e6; // bytes of undo history
const idb = (mode, f) => new Promise((ok, no) => { const o = indexedDB.open(DB, 1); o.onupgradeneeded = () => o.result.createObjectStore('fixes'); o.onerror = () => no(o.error); o.onsuccess = () => { const t = o.result.transaction('fixes', mode), r = f(t.objectStore('fixes')); t.oncomplete = () => { o.result.close(); ok(r.result); }; t.onerror = t.onabort = () => { o.result.close(); no(t.error); }; }; });
const pipe = async (data, T) => new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(T)).arrayBuffer());

export const HOW = { merge: 'Looks merged', bump: 'Rough outline', split: 'Looks cut in two', pieces: 'In pieces', big: 'Very large', small: 'Very small', flat: 'One slice', outline: 'Loose outline', dim: 'Faint', flow: 'Cellpose unsure', miss: 'Possibly missed' };
export function createFixer({ G, S, vol, slices, camera, controls, $, toast, status, liveChans, sliceChans, unit, fmtN, fileBase, colorOf, check, reopen, onChange }) {
  const E = { on: false, sel: [], tool: 'select', seeds: [], undo: [], redo: [], bytes: 0, state: new Map(), F: new Map(), N: null, missed: [], cur: null, stroke: null, ghost: null, fresh: false, r: 0, key: null, busy: false, log: [], after: null, showMiss: false, anyway: false };
  const group = new THREE.Group(), extra = new Map(); group.name = 'fix'; vol.mesh.add(group);
  const R = () => G.res, obj = (id) => R()?.byId.get(id), fid = (id) => obj(id)?.fid ?? E.fids.get(id) ?? id, chans = () => liveChans().map((c) => c.raw), at = (p) => { const [, Y, X] = S.geo.shape; return R().labels[(p[0] * Y + p[1]) * X + p[2]]; };
  E.fids = new Map();

  // ---------- views ----------
  const big = createBigSlice($('bigslice'), {
    data: () => (E.on && R() ? { chans: sliceChans(), shape: S.geo.shape, voxel: S.geo.voxel, labels: E.hide ? null : R().labels, color: colorOf, focus: new Set(E.sel), seeds: E.seeds, ghost: E.stroke ? E.stroke.set : E.ghost, plan: E.plan } : null),
    brush: () => (E.tool === 'paint' || E.tool === 'erase' ? E.r : 0), cursor: () => (E.tool === 'split' ? 'cell' : 'crosshair'),
    down(p, e, axis) { if (E.tool !== 'paint' && E.tool !== 'erase') return false; const erase = E.tool === 'erase' || e.altKey;
      if (!erase && !E.sel.length && !E.fresh) { toast('Select the cell to paint first (V, then click it), or press N for a new cell.'); return false; }
      E.stroke = { erase, axis: $('fixBall').checked ? null : axis, set: new Set(), last: p }; dab(p); return true; },
    move(p) { const a = E.stroke.last, n = Math.max(1, ...p.map((v, k) => Math.abs(v - a[k]))), st = Math.max(1, Math.floor(n / Math.max(1, Math.ceil(n / Math.max(1, (0.5 * E.r) / Math.min(...S.geo.voxel)))))); for (let t = st; t < n; t += st) dab(p.map((v, k) => Math.round(a[k] + ((v - a[k]) * t) / n))); dab(p); E.stroke.last = p; },
    up() { const s = E.stroke; E.stroke = null; if (!s.set.size) return; const idx = [...s.set]; if (s.erase) commit('Erase', [[idx, 0]]); else if (E.fresh || !E.sel.length) { E.fresh = false; const id = newId(); commit('New cell', [[idx, id]]); select([id]); } else commit('Paint', [[idx, E.sel[0]]]); },
    click(p, e) { const id = at(p);
      if (E.tool === 'split') { if (!id) return; if (id !== E.sel[0]) { E.seeds = []; select([id]); } E.seeds.push(p); panel(); return big.redraw(); }
      if (e.shiftKey && id) select(E.sel.includes(id) ? E.sel.filter((x) => x !== id) : [...E.sel, id]); else select(id ? [id] : []);
      slices.setCross(p); vol.setCross(...p, S.geo.shape); },
    hover(p) { const id = p && at(p); $('sbPos').textContent = p ? `x ${p[2]}  y ${p[1]}  z ${p[0]}${id ? `  ·  cell ${fid(id)}` : ''}` : ''; },
  });
  function dab(p) { const L = R().labels, { erase, axis, set } = E.stroke, keep = $('fixKeep').checked, me = E.fresh ? -1 : E.sel[0]; for (const i of brush(S.geo.shape, S.geo.voxel, p, E.r, axis)) { const l = L[i]; if (erase ? l && (!E.sel.length || E.sel.includes(l)) : l !== me && (!l || !keep)) set.add(i); } big.redraw(); }

  function surface(id) { // one cell's surface in the volume box's own coordinates
    const o = obj(id), [Z, Y, X] = S.geo.shape, m = meshes(R().labels, S.geo.shape, S.geo.voxel, [o]), P = new Float32Array(m.pos.length); shape(o);
    for (let i = 0; i < P.length; i += 3) { P[i] = (m.pos[i + 2] + 0.5) / X - 0.5; P[i + 1] = 0.5 - (m.pos[i + 1] + 0.5) / Y; P[i + 2] = Z > 1 ? (m.pos[i] + 0.5) / Z - 0.5 : 0; }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setIndex(new THREE.BufferAttribute(m.idx, 1)); g.computeVertexNormals(); return g;
  }
  const shape = (o) => { o.eqd = Math.cbrt((6 * o.volume) / Math.PI); o.sph = o.area > 0 ? Math.min(1, (Math.cbrt(Math.PI) * (6 * (o.meshVol || o.volume)) ** (2 / 3)) / o.area) : NaN; };
  const mat = (id, a) => new THREE.MeshStandardMaterial({ color: new THREE.Color(...colorOf(id).map((v) => v / 255)), roughness: 0.55, metalness: 0.05, side: THREE.DoubleSide, transparent: a < 1, opacity: a, depthWrite: a === 1 });
  const cache = new Map(); // id -> geometry, dropped when the cell changes
  const geom = (id) => { let g = cache.get(id); if (!g) { if (cache.size > 80) for (const [k, v] of cache) { if (!extra.has(k)) { v.dispose(); cache.delete(k); } if (cache.size <= 40) break; } cache.set(id, (g = surface(id))); } return g; };
  function draw3D() { // selected cells solid with their neighbours faint; with nothing selected, every cell
    for (const m of [...group.children]) { group.remove(m); m.material.dispose(); } const some = E.sel.length > 0, show = $('segShow').checked;
    if (G.mesh) G.mesh.visible = show && !some; const add = (id, a) => { if (obj(id)) { const m = new THREE.Mesh(geom(id), mat(id, a)); m.userData.id = id; group.add(m); } };
    if (!E.on || !some) { if (show) for (const id of extra.keys()) add(id, 1); return; }
    for (const id of E.sel) add(id, 1); const near = new Set(); for (const id of E.sel) for (const [n] of E.F.get(id)?.touch ?? []) if (!E.sel.includes(n)) near.add(n); for (const id of [...near].slice(0, 16)) add(id, 0.16);
  }
  function frame(o) { if (!o) return; const [Z, Y, X] = S.geo.shape, b = o.bbox, c = vol.mesh.localToWorld(new THREE.Vector3(((b[2] + b[5] + 1) / 2) / X - 0.5, 0.5 - ((b[1] + b[4] + 1) / 2) / Y, Z > 1 ? ((b[0] + b[3] + 1) / 2) / Z - 0.5 : 0)), s = vol.mesh.getWorldScale(new THREE.Vector3()), r = Math.max(((b[5] - b[2] + 1) / X) * s.x, ((b[4] - b[1] + 1) / Y) * s.y, ((b[3] - b[0] + 1) / Z) * s.z), dir = camera.position.clone().sub(controls.target).normalize(); controls.target.copy(c); camera.position.copy(c).addScaledVector(dir, Math.max(0.03, r * 2.6)); }
  function hideBase(id) { const r = G.tris?.get(id); if (!r || !G.mesh) return; const ix = G.mesh.geometry.index; ix.array.fill(ix.array[r[0]], r[0], r[1]); ix.needsUpdate = true; G.tris.delete(id); } // its old surface becomes empty triangles

  // ---------- edits ----------
  const fit = (id) => fitOutline(R().labels, chans()[G.chOrder[0]], S.geo.shape, S.geo.voxel, obj(id)), loose = () => (E.list ?? []).filter((x) => x.why?.[0].kind === 'outline');
  const fits = (it) => it?.why[0].kind === 'bump' || (['outline', 'merge'].includes(it?.why[0].kind) && it.why.some((w) => w.kind === 'outline')); // where fitting helped in tests; not for faint, flat or cut cells
  function fitted(id, f, taken) { const L = R().labels, now = new Set(f.idx), add = f.idx.filter((i) => !L[i] && !taken?.has(i)); if (taken) for (const i of add) taken.add(i); return [[voxelsOf(id).filter((i) => !now.has(i)), 0], [add, id]]; } // never a neighbour's voxels
  const judge = (id, fit = E.F.get(id)?.fit) => { const f = facts(R().labels, chans()[G.chOrder[0]], S.geo.shape, S.geo.voxel, obj(id)); f.fit = fit; f.doubt = E.arrows?.get(id); E.F.set(id, f); return f; };
  const edge = (id) => { const f = fit(id); return f && f.contrast >= 2 ? f : null; }; // the outline seen in the image, if there is a clear one
  /** After a change: say what was done, look at the result again, and offer Next. refit: show the edge of the new cells, to fit them too. */
  function after(text, ids, refit = false) {
    const odd = []; let plan = null; for (const id of ids.filter(obj)) { const f = edge(id), F = E.F.get(id); if (F) { F.fit = f && { same: f.same, share: f.share, contrast: f.contrast }; for (const w of suspicions(obj(id), F, E.N, R().byId, E.F)) if (w.kind !== 'flow' && !(refit && ['outline', 'bump'].includes(w.kind))) odd.push(`Cell ${fid(id)}: ${w.text}`); } if (refit && f && f.same < 0.95 && f.contrast >= CLEAR) { plan ??= new Set(); for (const i of f.idx) plan.add(i); } }
    select(ids); E.plan = plan; E.after = { text, ids, odd, refit: !!plan }; panel(); big.redraw(); }
  const newId = () => { const id = ++E.next; E.fids.set(id, ++E.nextFid); return id; };
  /** changes: [[image indices, new id], …] as one step. */
  function commit(kind, changes, { note = '', mark = 'edited' } = {}) {
    const L = R().labels; let n = 0; for (const [ix, id] of changes) for (const i of ix) if (L[i] !== id) n++; if (!n && kind !== 'Looks right') return false; const missedBefore = E.missed;
    const idx = new Uint32Array(n), before = new Int32Array(n), after = new Int32Array(n); let k = 0; for (const [ix, id] of changes) for (const i of ix) if (L[i] !== id) { idx[k] = i; before[k] = L[i]; after[k++] = id; L[i] = id; }
    const ids = new Set(before); for (const a of after) ids.add(a); ids.delete(0); const op = { kind, idx, before, after, was: [], names: [...new Set(before)].filter(Boolean).map(fid), time: new Date(), note, n, missed: missedBefore, mark, fits: new Map([...ids].map((id) => [id, E.F.get(id)?.fit])) };
    if (!n) ids.add(E.sel[0]); op.ids = [...ids]; if (!n) op.names = op.ids.map(fid);
    for (const id of ids) { op.was.push([id, E.state.get(id)]); E.state.set(id, mark); }
    E.missed = E.missed.filter((m) => { let k = 0; for (const i of m.idx) if (L[i]) k++; return k < 0.5 * m.idx.length; });
    touched(op); op.result = op.ids.filter((id) => obj(id)).map(fid); op.centre = centre(op); E.undo.push(op); E.bytes += 12 * n; E.redo = []; E.log.push(op);
    while (E.bytes > KEEP && E.undo.length > 1) E.bytes -= 12 * E.undo.shift().n; done(); return true;
  }
  function centre(op) { const o = obj(op.ids[0]), g = S.geo; let p = o?.centroid; if (!p) { const [, Y, X] = g.shape; p = [0, 0, 0]; for (const i of op.idx) { p[0] += (i / (Y * X)) | 0; p[1] += ((i / X) | 0) % Y; p[2] += i % X; } p = p.map((v) => v / op.n); } return p.map((v, k) => g.origin[k] + v * g.voxel[k]); }
  function touched(op) { // re-measure the cells of one step, and re-judge them and what they touch
    const [Z, Y, X] = S.geo.shape, box = new Map(), res = R(), cs = G.chOrder.map((i) => chans()[i]);
    const grow = (id, z, y, x) => { if (!id) return; let bb = box.get(id); if (!bb) box.set(id, (bb = [Z, Y, X, -1, -1, -1])); if (z < bb[0]) bb[0] = z; if (y < bb[1]) bb[1] = y; if (x < bb[2]) bb[2] = x; if (z > bb[3]) bb[3] = z; if (y > bb[4]) bb[4] = y; if (x > bb[5]) bb[5] = x; };
    for (let k = 0; k < op.idx.length; k++) { const i = op.idx[k], z = (i / (Y * X)) | 0, y = ((i / X) | 0) % Y, x = i % X; grow(op.before[k], z, y, x); grow(op.after[k], z, y, x); }
    const near = new Set(op.ids); for (const id of op.ids) for (const [n] of E.F.get(id)?.touch ?? []) near.add(n);
    if (op.idx.length) for (const id of op.ids) {
      const old = obj(id), bb = box.get(id) ?? old.bbox, b = old ? bb.map((v, k) => (k < 3 ? Math.min(v, old.bbox[k]) : Math.max(v, old.bbox[k]))) : bb, m = measureCell(res.labels, cs, S.geo.shape, S.geo.voxel, id, b); hideBase(id); cache.get(id)?.dispose(); cache.delete(id); extra.delete(id);
      if (!m) { res.byId.delete(id); E.F.delete(id); if (old) res.objs.splice(res.objs.indexOf(old), 1); continue; }
      const o = old ?? {}; Object.assign(o, m, { fid: E.fids.get(id) }); if (!old) { res.objs.push(o); res.byId.set(id, o); } extra.set(id, true); shape(o);
    }
    for (const id of op.ids) if (obj(id)) { const f = judge(id, op.fits?.get(id)); for (const [n] of f.touch) near.add(n); }
    for (const id of near) if (obj(id) && !op.ids.includes(id)) judge(id);
    G.edited = true;
  }
  function flip(from, to, key) { const op = from.pop(); if (!op) return; const L = R().labels, v = op[key]; for (let i = 0; i < op.idx.length; i++) L[op.idx[i]] = v[i];
    if (key === 'before') { for (const [id, s] of op.was) s ? E.state.set(id, s) : E.state.delete(id); E.log.splice(E.log.indexOf(op), 1); const m = E.missed; E.missed = op.missed; op.missed = m; E.bytes -= 12 * op.n; }
    else { for (const [id] of op.was) E.state.set(id, op.mark); E.log.push(op); const m = E.missed; E.missed = op.missed; op.missed = m; E.bytes += 12 * op.n; }
    touched(op); to.push(op); E.seeds = []; done(); const keep = op.ids.filter((id) => obj(id)); const it = key === 'before' && keep.map((id) => E.list.find((x) => x.id === id)).find(Boolean); it ? take(it) : select(keep.slice(0, 2)); toast(`${key === 'before' ? 'Undid' : 'Redid'}: ${op.kind.toLowerCase()}`, 1800); }
  const undo = () => flip(E.undo, E.redo, 'before'), redo = () => flip(E.redo, E.undo, 'after');
  function done() { E.sel = E.sel.filter((id) => obj(id)); rate(); save(); draw3D(); panel(); big.redraw(); slices.setOverlay({ labels: R().labels, color: colorOf, sel: E.sel[0] ?? null }); onChange(); }
  const voxelsOf = (id) => { const L = R().labels, o = obj(id), [, Y, X] = S.geo.shape, out = []; for (let z = o.bbox[0]; z <= o.bbox[3]; z++) for (let y = o.bbox[1]; y <= o.bbox[4]; y++) for (let x = o.bbox[2], i = (z * Y + y) * X + x; x <= o.bbox[5]; x++, i++) if (L[i] === id) out.push(i); return out; };
  const act = {
    merge(ids = E.sel) { if (ids.length < 2) return toast('Select two or more cells: click one, then Shift-click the others.'); const o = [...ids].map(obj).sort((a, b) => b.volume - a.volume), k = o[0].id, n = o.map((x) => x.fid); if (commit('Merge', o.slice(1).map((x) => [voxelsOf(x.id), k]))) after(`Merged ${n.length > 2 ? `${n.length} cells` : `cell ${n[1]}`} into cell ${n[0]}.`, [k], true); },
    split() { const id = E.sel[0]; if (!id) return toast('Select the cell to split first.'); if (E.sel.length > 1 && !E.pair) return toast('Select one cell to split.'); const pts = E.seeds.length >= 2 ? E.seeds : null, r = split(R().labels, S.geo.shape, S.geo.voxel, id, obj(id).bbox, pts); if (!r) return toast('Could not split it there. Put the points in different parts of the cell.');
      const made = r.parts.slice(1).map((p) => [p, newId()]), ids = [id, ...made.map((m) => m[1])]; E.seeds = []; commit('Split', made, { note: { pieces: 'separate pieces', centres: 'two centres', halves: 'across the long axis', points: 'at points' }[r.how] }); tool('select', true);
      after(`Split into ${ids.length > 4 ? `${ids.length} cells` : `cells ${ids.slice(0, -1).map(fid).join(', ')} and ${fid(ids.at(-1))}`}${{ pieces: ', its separate pieces.', centres: ', at the neck.', halves: '. No neck was found, so it was cut across the middle. If that is wrong, undo and place points (K).', points: ', at your points.' }[r.how]}`, ids, r.how !== 'pieces'); },
    fit() { const ids = E.after?.refit ? E.after.ids : E.pair ? E.sel.slice(0, 1) : E.sel; if (!ids.length) return toast('Select a cell first.'); const taken = new Set(), ch = [], done = []; for (const id of ids.filter(obj)) { const f = edge(id); if (f) { ch.push(...fitted(id, f, taken)); done.push(id); } } if (!done.length) return toast('No clear edge in the image here. Use Paint and Erase instead.');
      if (commit(done.length > 1 ? 'Fit outlines' : 'Fit outline', ch)) after(`Fitted ${done.length > 1 ? `the outlines of cells ${done.map(fid).join(', ')}` : `the outline of cell ${fid(done[0])}`} to the image.`, ids); else toast('The outline already follows the edge in the image.'); },
    fitall() { const ids = loose().map((x) => x.id), taken = new Set(), ch = []; for (const id of ids) { const f = fit(id); if (f) ch.push(...fitted(id, f, taken)); } if (commit('Fit outlines', ch, { note: `${ids.length} cells` })) after(`Fitted ${ids.length} outlines. Step through a few to check them. Undo reverts all of them.`, []); },
    del() { if (!E.sel.length) return toast('Select a cell first.'); const ids = E.pair ? E.sel.slice(0, 1) : E.sel, n = ids.map(fid); /* a suggested pair: only the piece, never its neighbour */ if (commit('Delete', ids.map((id) => [voxelsOf(id), 0]))) after(`Deleted ${n.length > 1 ? `${n.length} cells` : `cell ${n[0]}`}.`, []); },
    largest() { const id = E.sel[0], r = id && split(R().labels, S.geo.shape, S.geo.voxel, id, obj(id).bbox); if (r?.how === 'pieces' && commit('Remove small pieces', r.parts.slice(1).map((p) => [p, 0]))) after(`Kept the largest piece of cell ${fid(id)}.`, [id]); },
    fill() { const id = E.sel[0], L = R().labels, v = id && fillBetween(L, S.geo.shape, S.geo.voxel, id, obj(id).bbox).filter((i) => !L[i]); if (v?.length) { if (commit('Fill between slices', [[v, id]])) after(`Filled the empty slices of cell ${fid(id)}.`, [id]); } else toast('Nothing to fill: the empty slices between are taken by other cells.'); },
    ok() { const it = cur(); if (it?.miss) { E.skipped.push(it.miss.idx[0]); E.missed = E.missed.filter((m) => m !== it.miss); E.cur = null; rate(); save(); toast('Taken off the list: not a cell.', 1800); return next(1); }
      if (!E.sel.length || (!it && E.state.get(E.sel[0]))) return next(1); if (!it && E.sel.length > 1) return toast('Several cells are selected. Press M to merge them, or click one.'); const n = fid(E.sel[0]); commit('Looks right', [], { mark: 'ok' }); toast(`Cell ${n} marked “looks right”. Undo with ⌘Z.`, 2500); next(1); },
    add() { const it = cur(); if (!it?.miss) return; const id = newId(), L = R().labels, was = E.missed; E.missed = was.filter((m) => m !== it.miss); const ok = commit('Add missed cell', [[Array.from(it.miss.idx).filter((i) => !L[i]), id]], { mark: 'new' }); if (ok) { E.undo.at(-1).missed = was; after(`Added cell ${fid(id)}.`, [id]); } },
    miss() { E.showMiss = !E.showMiss; if (cur()?.miss) E.cur = E.ghost = null; rate(); panel(); big.redraw(); }, anyway() { E.anyway = true; next(1); },
    fresh() { select([]); E.fresh = true; tool('paint'); toast('Paint the new cell. Keep painting on other slices to give it depth.'); },
    undo, redo, next: () => next(1), prev: () => next(-1),
  };

  // ---------- what to look at ----------
  function rate() { // the to-do list: judged cells not yet handled, strongest suspicion first; an edited cell returns only if it is in pieces
    E.list = []; if (!E.N || !R()) return;
    for (const o of R().objs) { const st = E.state.get(o.id); if (st === 'ok') continue; const f = E.F.get(o.id); if (!f) continue; let w = suspicions(o, f, E.N, R().byId, E.F); if (st) w = w.filter((x) => x.kind === 'pieces'); if (w.length) E.list.push({ id: o.id, why: w, score: w[0].score + 0.05 * (w.length - 1) }); }
    if (E.showMiss) for (const m of E.missed) E.list.push({ id: `m${m.idx[0]}`, miss: m, score: 0.55 + 0.25 * Math.min(1, m.volume / E.N.volume), why: [{ kind: 'miss', text: 'Bright, about as thick as a cell, but not labelled' }] });
    E.list.sort((a, b) => b.score - a.score);
  }
  const cur = () => E.list?.find((x) => x.id === E.cur);
  const warn = () => E.N?.sliced && S.img.unitKnown && !(S.img.zUnknown && !S.img.voxelSetByUser) && !E.anyway; // the whole result looks wrong
  const noStep = () => S.geo.shape[0] > 1 && (!S.img.unitKnown || S.img.zUnknown) && !S.img.voxelSetByUser; // shapes, and so the list, depend on it
  function take(it) { const w = it.why[0].with; select(w && obj(w) ? [it.id, w] : [it.id], it.id, true); E.pair = E.sel.length > 1; if (fits(it)) { const f = edge(it.id); E.plan = f && new Set(f.idx); } panel(); big.redraw(); } // select it as the list does: with its neighbour and the edge seen in the image
  function go(it) { if (!it) return; E.cur = it.id; E.seeds = []; E.fresh = false; E.after = null; E.plan = null; tool('select', true); const g = S.geo;
    if (it.miss) { E.sel = []; E.ghost = it.miss.idx; const s = Math.cbrt(it.miss.volume) * 1.3; big.show(it.miss.centroid, [s, s, s]); slices.setCross(it.miss.centroid.map(Math.round)); draw3D(); panel(); return; }
    const o = obj(it.id), p = o.centroid.map((v, i) => Math.max(o.bbox[i], Math.min(o.bbox[i + 3], Math.round(v)))); take(it); big.show(p, [0, 1, 2].map((k) => (o.bbox[k + 3] - o.bbox[k] + 1) * g.voxel[k])); slices.setCross(p); vol.setCross(...p, g.shape); panel(); frame({ bbox: E.sel.map((id) => obj(id).bbox).reduce((a, b) => a.map((v, k) => (k < 3 ? Math.min(v, b[k]) : Math.max(v, b[k])))) }); }
  function next(d) { if (warn()) { select([]); return; } if (!E.list?.length) { E.cur = null; E.after ? select([]) : panel(); return; } const k = E.list.findIndex((x) => x.id === E.cur); go(E.list[k < 0 ? Math.min(E.at ?? 0, E.list.length - 1) : (k + d + E.list.length) % E.list.length]); }
  function select(ids, item = null, quiet = false) { E.pair = false; E.plan = null; E.after = null; E.sel = ids.filter((id) => obj(id)); E.ghost = null; if (item == null) { const it = E.list?.find((x) => x.id === E.sel[0]); E.cur = it ? it.id : null; } else E.cur = item; if (E.tool !== 'split') E.seeds = []; if (E.sel.length) E.fresh = false; draw3D(); panel(); big.redraw(); slices.setOverlay({ labels: R().labels, color: colorOf, sel: E.sel[0] ?? null }); if (!quiet) G.sel = E.sel[0] ?? null; }
  function tool(t, quiet) { E.tool = t; if (E.after && t !== 'select') { E.after = null; E.plan = null; } if (t !== 'split') E.seeds = []; if (t !== 'paint') E.fresh = false; document.querySelectorAll('#fixTools [data-ft]').forEach((b) => b.classList.toggle('on', b.dataset.ft === t)); $('fixBrush').classList.toggle('hidden', t !== 'paint' && t !== 'erase'); if (!quiet) panel(); big.redraw(); }

  const gap = (o) => { const f = E.F.get(o.id); if (!f || f.pieces < 2) return false; const [, Y, X] = S.geo.shape, b = o.bbox, L = R().labels; for (let z = b[0] + 1; z < b[3]; z++) { let hit = false; for (let y = b[1]; y <= b[4] && !hit; y++) for (let x = b[2], i = (z * Y + y) * X + x; x <= b[5]; x++, i++) if (L[i] === o.id) { hit = true; break; } if (!hit) return true; } return false; };
  function panel() {
    if (!E.on) return; const bad = warn(), it = cur(), o = obj(E.sel[0]), n = E.list?.length ?? 0, b = (a, t, cls = '', k = '') => `<button data-fix="${a}" class="${cls}">${t}${k ? `<kbd>${k}</kbd>` : ''}</button>`; const kept = E.list?.findIndex((x) => x.id === E.cur); if (kept >= 0) E.at = kept;
    const checked = [...E.state].filter(([id, s]) => obj(id) && s).length;
    $('fixHead').innerHTML = E.N ? `${bad ? '' : `<b>${n.toLocaleString()}</b> to look at · `}${R().objs.length.toLocaleString()} cells · ${checked.toLocaleString()} checked or edited` : '<span class="dim">Checking every cell…</span>';
    let h = '';
    if (E.after) { const a = E.after, last = b('next', n && !bad ? 'Next' : 'Done here', a.refit ? '' : 'primary', '→'); h = `<b>${esc(a.text)}</b>${a.refit ? `<p class="dim">Yellow is the edge seen in the image. Fit ${a.ids.length > 1 ? 'the new cells' : 'the cell'} to it, or keep ${a.ids.length > 1 ? 'the plain cut' : 'it as it is'}. Cellpose 4 outlines are usually better left as they are.</p>` : ''}${a.odd.length ? `<p class="dim">Checked again, and this still looks unusual:</p><ul>${a.odd.slice(0, 4).map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}<div class="segBtns">${a.refit ? b('fit', 'Fit to yellow edge', 'primary', 'F') + b('next', a.ids.length > 1 ? 'Keep plain cut' : 'Keep as it is', '', '→') : last}${b('undo', 'Undo', '', '⌘Z')}</div>`; }
    else if (bad && !o) h = `<b>This whole result looks wrong</b><p>The typical cell is only ${E.N.tall.toFixed(2)}× as tall as it is wide, so most “cells” here are probably thin slices of cells. Segmenting again will be faster than fixing them one by one.</p><p class="dim">In Cellpose, use full 3D (do_3D) with anisotropy ${+(S.geo.voxel[0] / Math.sqrt(S.geo.voxel[1] * S.geo.voxel[2])).toPrecision(3)}, the slice step divided by the pixel size. Also check the voxel size below. If your cells really are this flat, carry on.</p><div class="segBtns">${b('anyway', `Check them anyway (${n.toLocaleString()})`)}</div>`;
    else if (E.tool === 'split' && o) h = `<b>Split cell ${o.fid}</b><p>Click the centre of each part. ${E.seeds.length} point${E.seeds.length === 1 ? '' : 's'} placed.</p><div class="segBtns">${E.seeds.length >= 2 ? b('split', `Split into ${E.seeds.length}`, 'primary', '↵') : b('split', 'Split automatically', '', 'S')}${b('cancel', 'Cancel', '', 'Esc')}</div>`;
    else if (it?.miss) h = `<b>${HOW.miss}</b><p>${it.why[0].text}. ${fmtN(it.miss.volume)} ${unit()}³, shown in orange.</p><div class="segBtns">${b('add', 'Add as a cell', 'primary')}${b('ok', 'Not a cell', '', '↵')}${b('next', 'Skip', '', '→')}</div>`;
    else if (E.sel.length > 1) h = `${E.pair ? `<b>Cell ${o.fid}</b> <span class="dim">and its neighbour, cell ${fid(E.sel[1])}</span>` : `<b>${E.sel.length} cells selected</b> <span class="dim">${E.sel.slice(0, 6).map(fid).join(', ')}</span>`}${it ? `<ul>${it.why.map((w) => `<li>${esc(w.text)}</li>`).join('')}</ul>` : ''}<div class="segBtns">${b('merge', 'Merge', 'primary', 'M')}${it ? b('ok', 'Looks right', '', '↵') : ''}${b('del', E.pair ? `Delete cell ${o.fid}` : `Delete all ${E.sel.length}`, '', 'X')}${it ? b('next', 'Skip', '', '→') : ''}</div>`;
    else if (o) { const k = it?.why[0].kind, tiny = ['small', 'dim', 'flat'].includes(k), speck = o.volume < 0.2 * E.N?.volume || (k === 'dim' && it.why.some((w) => w.kind === 'big')); h = `<b>Cell ${o.fid}</b> <span class="dim">${{ ok: '· looks right', edited: '· edited', new: '· new' }[E.state.get(o.id)] ?? ''}</span>${it ? `<ul>${it.why.map((w) => `<li>${esc(w.text)}</li>`).join('')}</ul>` : ''}<p class="dim">${fmtN(o.volume)} ${unit()}³ · mean ${fmtN(o.mean[0])}${o.edge ? ' · touches the image edge' : ''}</p>
      <div class="segBtns">${gap(o) ? b('fill', 'Fill between slices', 'primary') : ''}${k === 'pieces' ? b('largest', 'Keep largest piece', 'primary') + b('split', 'Make separate cells') : (k === 'outline' || k === 'bump' ? b('fit', 'Fit outline', 'primary', 'F') : '') + b('split', 'Split', k === 'merge' || k === 'big' ? 'primary' : '', 'S') + b('points', 'Split at points…', '', 'K')}${k === 'outline' || k === 'bump' ? '' : b('fit', 'Fit outline', '', 'F')}${b('del', 'Delete', tiny && speck ? 'primary' : '', 'X')}</div>${k === 'outline' && loose().length > 1 ? `<p class="dim">Yellow is the edge seen in the image. Cellpose 4 outlines are usually better left as they are.</p><div class="segBtns">${b('fitall', `Fit all ${loose().length} loose outlines`)}</div>` : fits(it) && E.plan ? `<p class="dim">Yellow is the edge seen in the image.${k === 'merge' ? ' One cell? Fit it. Two cells? Split them first.' : ' Cellpose 4 outlines are usually better left as they are.'}</p>` : tiny && !speck ? '<p class="dim">Is there a cell in the image here? Then keep it, or fix its outline with Paint. If not, delete it.</p>' : k === 'flow' ? '<p class="dim">Is it part of a neighbour? Shift-click that one and merge. Two cells? Split. Wrong edge? Fit or paint.</p>' : ''}<div class="segBtns">${b('ok', 'Looks right', '', '↵')}${n && !bad ? b('next', it ? 'Skip' : 'Next to check', !it && E.state.get(o.id) ? 'primary' : '', '→') : ''}</div>`; }
    else if (E.fresh) h = '<b>New cell</b><p>Paint it on the slice, then step to the next slice and paint again.</p>';
    else h = E.N ? noStep() && (n || !E.log.length) ? `<b>Set the slice step first</b><p>This file does not say how far apart the slices are, so ${S.img.unitKnown ? 'they are taken to be as close as the pixels' : 'every voxel is taken to be a cube'}. That squashes or stretches the cells, and the list judges them by their shape.</p><div class="segBtns"><button data-act="voxel" class="primary">Set voxel size…</button>${n ? b('next', 'Start anyway', '', '→') : ''}</div>` : n ? `<p>Click a cell, or start with the most suspicious one.</p><div class="segBtns">${b('next', 'Start checking', 'primary', '→')}</div>` : '<p><b>Nothing left on the list.</b> These are hints, so it is still worth stepping through the slices. Then export below.</p>' : '';
    $('fixNow').innerHTML = h; $('fixUndo').disabled = !E.undo.length; $('fixRedo').disabled = !E.redo.length;
    const m = E.missed.length; $('fixMiss').innerHTML = E.N && m && !bad ? `<button class="link" data-fix="miss">${E.showMiss ? 'Hide' : 'Show'} ${m} bright spot${m === 1 ? '' : 's'} without a label</button> <span class="dim">Often wrong: in our tests none of 7 was a real cell.</span>` : '';
    $('fixList').innerHTML = (bad ? [] : E.list ?? []).slice(0, 300).map((x) => `<button data-item="${x.id}" class="${x.id === E.cur ? 'on' : ''}"><i style="background:${x.miss ? '#ff9a3d' : `rgb(${colorOf(x.id)})`}"></i><span>${HOW[x.why[0].kind]}</span><span class="dim">${x.miss ? 'no label' : `cell ${fid(x.id)}`}</span></button>`).join('') + (n > 300 && !bad ? `<p class="dim">and ${n - 300} more</p>` : '');
    $('fixList').querySelector('.on')?.scrollIntoView({ block: 'nearest' });
    $('fixLog').textContent = E.log.length ? `${E.log.length} change${E.log.length === 1 ? '' : 's'} logged${E.saved ? ` · saved in this browser ${E.saved}` : ''}` : 'No changes yet.';
  }

  // ---------- saved progress ----------
  function snapshot() { const L = R().labels, m = new Uint32Array(E.next + 1); for (const o of R().objs) m[o.id] = o.fid; const out = new Uint32Array(L.length); for (let i = 0; i < L.length; i++) out[i] = m[L[i]]; return { labels: out, state: [...E.state].filter(([id]) => obj(id)).map(([id, s]) => [fid(id), s]), log: E.log.map((o) => (o.row ? o : { row: row(o) })), nextFid: E.nextFid, skip: E.skipped, voxel: S.img.voxelSetByUser || null }; }
  const clock = (t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  let timer = 0; function save() { if (!E.key) return; clearTimeout(timer); E.saved = ''; timer = setTimeout(store, 1200); }
  async function store() { timer = 0; const key = E.key; if (!E.log.length && !E.skipped.length) { idb('readwrite', (s) => s.delete(key)).catch(() => {}); return; }
    try { const s = snapshot(), gz = await pipe(s.labels, new CompressionStream('gzip')); await idb('readwrite', (st) => st.put({ ...s, labels: gz, when: Date.now() }, key)); if (E.on && key === E.key && !timer) { E.saved = clock(Date.now()); panel(); } } catch (e) { console.warn(e); $('fixLog').textContent = 'Could not save progress in this browser. Export before closing.'; } }
  async function offer() { const key = E.key, v = await idb('readonly', (s) => s.get(key)).catch(() => null); if (!v || key !== E.key || E.log.length) return; const n = v.log.length;
    $('fixResume').innerHTML = `<p>You made ${n} change${n === 1 ? '' : 's'} to this file on ${new Date(v.when).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}.</p><div class="segBtns"><button class="primary" data-r="1">Continue</button><button data-r="0">Start over</button></div>`; $('fixResume').classList.remove('hidden');
    $('fixResume').onclick = async (e) => { const r = e.target.dataset.r; if (!r) return; $('fixResume').classList.add('hidden'); if (r === '0') { if (!E.log.length) idb('readwrite', (s) => s.delete(key)); return; } try { status('Restoring…'); const u = await pipe(v.labels, new DecompressionStream('gzip')); await reopen({ ...v, labels: new Uint32Array(u.buffer) }, true); } catch (err) { status(''); toast('Could not restore: ' + err.message); } }; }

  // ---------- exports ----------
  const row = (o) => [o.time.toISOString(), o.kind, o.note, o.names.join(' '), o.result.join(' '), o.n, +o.centre[2].toPrecision(6), +o.centre[1].toPrecision(6), +o.centre[0].toPrecision(6)];
  const logOut = () => { const u = unit(); download(`${fileBase()}_changes.csv`, toCSV([['time', 'action', 'how', 'cells_before', 'cells_after', 'voxels_changed', `x_${u}`, `y_${u}`, `z_${u}`], ...E.log.map((o) => o.row ?? row(o))])); };

  // ---------- on, off ----------
  function start({ key, restore } = {}) {
    if (!R()) return; stop(true); const o = R().objs; E.on = true; E.next = o.reduce((a, x) => Math.max(a, x.id), 0); E.nextFid = Math.max(o.reduce((a, x) => Math.max(a, x.fid), 0), restore?.nextFid ?? 0); E.key = key; E.fids = new Map(o.map((x) => [x.id, x.fid])); E.N = null; E.arrows = null; E.F = new Map(); E.missed = []; E.list = []; E.log = restore ? restore.log.slice() : []; E.skipped = restore?.skip?.slice() ?? []; E.after = null; E.anyway = false; E.showMiss = false; E.saved = restore?.when ? clock(restore.when) : ''; E.state = new Map(); if (restore) { const by = new Map(o.map((x) => [x.fid, x.id])); for (const [f, s] of restore.state) if (by.has(f)) E.state.set(by.get(f), s); }
    document.body.classList.add('fixing'); $('fixBox').classList.remove('hidden'); $('segVol').checked = false; vol.mesh.material.visible = false; $('levelSel').disabled = $('timeSl').disabled = true;
    const v = S.geo.voxel; if (!E.r) setR(4 * Math.min(v[1], v[2])); tool('select', true); requestAnimationFrame(() => { big.V.pos = slices.cross; big.fit(); }); draw3D(); panel(); onChange(); check(); if (key && !restore) offer();
  }
  function checked(m) { if (!E.on) return; E.F = m.F; E.N = m.N; E.arrows = m.arrows; if (m.arrows) for (const [id, d] of m.arrows) if (E.F.has(id)) E.F.get(id).doubt = d; E.missed = m.missed.filter((x) => !E.skipped.includes(x.idx[0])); if (E.log.length) for (const x of E.log) if (x.ids) for (const id of x.ids) if (obj(id)) judge(id); rate(); panel(); draw3D(); if (m.arrowsFailed) { console.warn(m.arrowsFailed); S.failed = `read Cellpose’s own prediction: ${m.arrowsFailed}`; toast('Cellpose’s own prediction in this file could not be read. The list works without it, but finds fewer wrong cells.', 9000, true); } }
  function stop(quiet) { if (!E.on) return; if (timer) { clearTimeout(timer); store(); } const keep = !quiet && G.edited ? snapshot() : null; E.on = false; E.N = null; E.sel = []; E.seeds = []; E.undo = []; E.redo = []; E.bytes = 0; E.ghost = null; E.cur = null; E.fids.clear(); E.saved = ''; E.after = null; E.plan = null; E.at = 0; for (const g of cache.values()) g.dispose(); cache.clear(); extra.clear(); draw3D(); document.body.classList.remove('fixing'); $('fixBox').classList.add('hidden'); $('fixResume').classList.add('hidden'); $('levelSel').disabled = $('timeSl').disabled = false; vol.mesh.material.visible = $('segVol').checked = true; if (G.mesh) G.mesh.visible = $('segShow').checked; if (!quiet) onChange(); if (keep) reopen(keep, false); }
  function setR(r) { const v = Math.min(...S.geo.voxel.slice(1)); E.r = Math.max(v / 2, Math.min(200 * v, r)); $('fixR').value = +E.r.toPrecision(3); big.redraw(); }

  // ---------- wiring ----------
  document.addEventListener('click', (e) => { if (!E.on) return; const b = e.target.closest('[data-fix]'), i = e.target.closest('[data-item]'), t = e.target.closest('[data-ft]'); if (i) { const v = i.dataset.item; go(E.list.find((x) => String(x.id) === v)); } else if (t) t.dataset.ft === 'new' ? act.fresh() : tool(t.dataset.ft); else if (b) { const a = b.dataset.fix; if (a === 'points') tool('split'); else if (a === 'cancel') tool('select'); else act[a]?.(); } });
  $('fixR').onchange = (e) => +e.target.value > 0 && setR(+e.target.value); $('fixLogCsv').onclick = logOut; $('fixUndo').onclick = undo; $('fixRedo').onclick = redo; $('fixHelp').onclick = () => $('fixDlg').showModal(); $('fixDone').onclick = () => stop();
  addEventListener('keydown', (e) => {
    if (!E.on || e.target.closest?.('input:not([type=checkbox]):not([type=range]), select, textarea, dialog')) return; if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('button:focus-visible')) return; const k = e.key.toLowerCase(), mod = e.metaKey || e.ctrlKey; let hit = true;
    if (mod && k === 'z') e.shiftKey ? redo() : undo(); else if (mod && k === 'y') redo(); else if (mod || e.altKey) return;
    else if (k === 'v') tool('select'); else if (k === 'b') tool('paint'); else if (k === 'e') tool('erase'); else if (k === 'k') { if (E.sel.length) tool('split'); else toast('Select the cell to split first.'); } else if (k === 'm') act.merge(); else if (k === 'n') act.fresh(); else if (k === 'f') act.fit(); else if (k === 's') act.split(); else if (k === 'x' || k === 'delete' || k === 'backspace') act.del();
    else if (k === 'enter') { if (E.tool === 'split') E.seeds.length >= 2 ? act.split() : toast('Click the centre of each part first, or press S to split automatically.'); else if (E.after) next(1); else act.ok(); } else if (k === 'arrowright') next(1); else if (k === 'arrowleft') next(-1); else if (k === 'arrowup') big.step(1); else if (k === 'arrowdown') big.step(-1);
    else if (k === '[') setR(E.r / 1.25); else if (k === ']') setR(E.r * 1.25); else if (k === '0') big.fit(); else if (k === 'h') { E.hide = !E.hide; big.redraw(); } else if (k === ' ') big.V.space = true;
    else if (k === 'escape') { if (E.seeds.length || E.tool !== 'select') tool('select'); else select([]); } else if (!'ipl'.includes(k)) hit = false;
    if (hit) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);
  addEventListener('keyup', (e) => { if (e.key === ' ') big.V.space = false; }, true);
  addEventListener('beforeunload', (e) => { if (E.on && E.log.length && !E.saved) e.preventDefault(); });
  function pick(rc) { if (!E.on) return false; const h = rc.intersectObjects([...group.children, ...(G.mesh?.visible ? [G.mesh] : [])], false)[0]; if (!h) return true; const id = h.object.userData.id ?? G.mesh.geometry.attributes.oid.array[h.face.a], o = obj(id); if (o) { select([id]); big.show(o.centroid); } return true; }
  return { start, stop, checked, snapshot, pick, act, select, tool, big, E, go, refresh: () => { big.redraw(); if (E.on) draw3D(); }, status: (id) => E.state.get(id) };
}
