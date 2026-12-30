// "Reconstruct objects" panel: preview a threshold on the slices, run segmentation in a worker, show every object as a
// coloured 3D surface, list and measure them, export a CSV table and the surfaces (OBJ).
import * as THREE from 'three';
import { toCSV, download } from './measure.js';
import { labelTiff } from './labeltiff.js';
import { openSegmentation, openMeshes } from './precomputed.js';
import { esc } from './html.js';
import { createFixer } from './fix.js';
import { loadCellMesh, cellGeometry, cellObj, boxOutline, boxMarker } from './cellmesh.js';

const golden = (id) => { const h = (id * 0.6180339887) % 1, s = 0.62, l = 0.58, a = s * Math.min(l, 1 - l), f = (k) => { const t = (k + h * 12) % 12; return l - a * Math.max(-1, Math.min(t - 3, 9 - t, 1)); }; return [f(0), f(8), f(4)]; };

export function createSegmenter({ S, vol, slices, scene, camera, controls, $, toast, status, liveChans, unit, fmtN, fileBase, onCross, sliceChans, onFix = () => {}, onChange = () => {} }) {
  const worker = new Worker(new URL('./seg.worker.js', import.meta.url), { type: 'module' });
  const G = { field: null, thr: null, range: null, res: null, sel: null, sort: ['volume', -1], busy: false, mesh: null, layer: null };
  scene.add(new THREE.HemisphereLight(0xffffff, 0x223344, 1.5)); const dl = new THREE.DirectionalLight(0xffffff, 1.5); dl.position.set(1, 2, 3); scene.add(dl);
  const colorOf = (id) => golden(id).map((v) => Math.round(v * 255));

  const num = (id) => { const v = $(id).value.trim(); return v === '' ? null : Math.max(0, +v); }; // blank = automatic
  const params = () => ({ c: +$('segCh').value, sigma: num('segSmooth') ?? 0, split: $('segSplit').checked, diameter: num('segDiam'), minVol: num('segMin'), dropEdge: $('segEdge').checked });
  const key = (p) => `${S.loadId}|${S.L}|${S.t}|${p.c}|${p.sigma}|${S.geo.voxel.join()}`;
  const chans = () => liveChans();

  worker.onmessage = (e) => {
    const m = e.data;
    if (m.type === 'progress') status(m.msg);
    if (m.type === 'error') { G.busy = false; status(''); toast(m.msg, 8000); }
    if (m.type === 'preview') {
      status(''); G.field = m.field; G.range = m.range;
      const sl = $('segThr'); sl.min = m.range[0]; sl.max = m.range[1]; sl.step = (m.range[1] - m.range[0]) / 1000 || 1;
      if (G.thr == null || G.autoNext) { G.thr = m.otsu; G.autoNext = false; }
      sl.value = G.thr; showThr(); if (G.pendingRun) { G.pendingRun = false; run(); } else if (!G.res) slices.setOverlay({ field: G.field, thr: G.thr });
    }
    if (m.type === 'done') { G.busy = false; status(''); showResult(m); }
    if (m.type === 'checked') { status(''); if (m.key === G.checkId) fix.checked(m); }
  };
  function showThr() { $('segThrL').textContent = fmtN(G.thr); }

  function setup() { // after a dataset or level loads
    const relayer = G.layer?.on, cell = G.cell; clear(); if (cell && G.layer) { G.cell = cell; placeCell(); } G.field = null; G.thr = null; G.autoNext = true;
    const cs = chans(); $('segCh').innerHTML = cs.map((c, i) => `<option value="${i}">${esc(c.label)}</option>`).join('');
    const g = S.geo, ext = Math.min(...g.shape.map((n, i) => (n > 1 ? n * g.voxel[i] : Infinity))), minV = Math.min(...g.voxel.filter((v, i) => g.shape[i] > 1));
    if (!G.userSmooth) $('segSmooth').value = +minV.toPrecision(2);
    if (!G.userDiam) { $('segDiam').value = ''; $('segDiam').placeholder = 'auto'; }
    if (!G.userMin) { $('segMin').value = ''; $('segMin').placeholder = 'auto'; }
    document.querySelectorAll('.segUnit').forEach((el) => (el.textContent = unit()));
    $('segBox').classList.remove('hidden');
    $('layerBox').classList.toggle('hidden', !S.img?.setRegion);
    if (relayer && S.img?.setRegion) loadLayer(); // a new box or level: read its labels too
  }

  // ---------- the dataset's own segmentation ----------
  async function loadLayer() {
    const url = $('layerUrl').value.trim(); if (!url || !S.geo) { if (!url) toast('Paste the address of a segmentation layer first.'); return; }
    const id = S.loadId, geo = S.geo; G.busy = true;
    try {
      if (!G.layer || G.layer.url !== url) { status('Reading segmentation metadata…'); G.layer = { url, sg: await openSegmentation(url) }; }
      G.layer.on = true; S.segUrl = url; $('layerNote').textContent = 'Reading labels for this box…'; onChange();
      const r = await G.layer.sg.labelsFor(geo, (k, n) => status(`Reading labels · chunk ${k}/${n}`));
      if (id !== S.loadId || geo !== S.geo) return; // another box was loaded meanwhile
      Object.assign(G.layer, { ids: r.ids, scale: r.scale, res: r.res, resampled: r.resampled });
      const cs = chans(); status('Measuring segments…');
      G.chOrder = cs.map((_, i) => i); G.params = { c: 0, imported: true };
      worker.postMessage({ cmd: 'labels', labels: r.labels, raw: cs[0].raw, extra: cs.slice(1).map((c) => c.raw), shape: geo.shape, voxel: geo.voxel }, [r.labels.buffer]);
    } catch (e) { G.busy = false; status(''); console.error(e); toast('Could not read the segmentation: ' + e.message, 8000); if (G.layer && !G.layer.ids) G.layer = null; }
  }
  const segIdOf = (o) => o?.segId;
  function preview() {
    if (!S.geo) return; const p = params(), ch = chans()[p.c]; if (!ch) return;
    G.busy = true; status('Smoothing…');
    worker.postMessage({ cmd: 'preview', raw: ch.raw, shape: S.geo.shape, voxel: S.geo.voxel, sigma: p.sigma, key: key(p) });
  }
  function run() {
    if (!S.geo) return; const p = params(), cs = chans(); if (G.layer) G.layer.on = false;
    if (G.field == null || G.fieldKey !== key(p)) { G.fieldKey = key(p); G.pendingRun = true; preview(); return; }
    status('Segmenting…');
    worker.postMessage({ cmd: 'run', raw: cs[p.c].raw, extra: cs.filter((_, i) => i !== p.c).map((c) => c.raw), shape: S.geo.shape, voxel: S.geo.voxel,
      sigma: p.sigma, key: key(p), thr: G.thr, split: p.split, diameter: p.diameter, minVol: p.minVol, dropEdge: p.dropEdge });
    G.chOrder = [p.c, ...cs.map((_, i) => i).filter((i) => i !== p.c)]; G.params = { ...p, thr: G.thr };
  }

  function showResult(m) {
    fix.stop(true); disposeMesh(); G.edited = false; G.sel = null;
    const g = S.geo, [Z, Y, X] = g.shape, objs = m.objs, vv = g.voxel;
    const file = G.params.file, imp = !!G.params.imported; objs.forEach((o) => (o.fid = file ? G.ids[o.src] : o.id));
    if (imp && G.layer?.ids) objs.forEach((o) => (o.segId = String(G.layer.ids[o.src])));
    objs.forEach((o) => { o.eqd = Math.cbrt((6 * o.volume) / Math.PI); o.sph = o.area > 0 ? Math.min(1, (Math.cbrt(Math.PI) * (6 * (o.meshVol || o.volume)) ** (2 / 3)) / o.area) : NaN; /* area and volume of the same smoothed surface */ });
    G.res = { ...m, objs, byId: new Map(objs.map((o) => [o.id, o])) };
    G.params.diameter = m.diameter; G.params.minVol = m.minVol; // what was actually used (auto values filled in)
    if (!G.userDiam && m.diameter) $('segDiam').placeholder = `auto (${fmtN(m.diameter)})`; if (!G.userMin) $('segMin').placeholder = `auto (${fmtN(m.minVol)})`;
    // surfaces, as children of the volume box (its object space spans -0.5..0.5, image row 0 at the top)
    const pos = m.mesh.pos, P = new Float32Array(pos.length), col = new Float32Array(pos.length);
    for (let i = 0; i < pos.length; i += 3) {
      P[i] = (pos[i + 2] + 0.5) / X - 0.5; P[i + 1] = 0.5 - (pos[i + 1] + 0.5) / Y; P[i + 2] = Z > 1 ? (pos[i] + 0.5) / Z - 0.5 : 0;
      const c = golden(m.mesh.oid[i / 3]); col[i] = c[0]; col[i + 1] = c[1]; col[i + 2] = c[2];
    }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(P, 3)); geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('oid', new THREE.BufferAttribute(m.mesh.oid, 1)); geo.setIndex(new THREE.BufferAttribute(m.mesh.idx, 1)); geo.computeVertexNormals();
    G.mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.05, side: THREE.DoubleSide, transparent: +$('segOp').value < 1, opacity: +$('segOp').value }));
    G.mesh.visible = $('segShow').checked; vol.mesh.add(G.mesh); G.baseCol = col.slice();
    G.tris = new Map(); { const ix = m.mesh.idx, oid = m.mesh.oid; for (let t = 0; t < ix.length; t += 3) { const id = oid[ix[t]], r = G.tris.get(id); if (r) r[1] = t + 3; else G.tris.set(id, [t, t + 3]); } } // triangles are grouped by object
    slices.setOverlay({ labels: m.labels, color: colorOf, sel: null });
    const v = objs.map((o) => o.volume).sort((a, b) => a - b), q = (f) => v[Math.min(v.length - 1, Math.floor(f * (v.length - 1)))];
    const n = Z * Y * X;
    $('fixRow').classList.toggle('hidden', imp || !objs.length); $('segRes').classList.toggle('hidden', !objs.length);
    if (file) { nearest(); $('layerNote').textContent = '';
      $('segSum').innerHTML = `<b>${objs.length.toLocaleString()}</b> cells from ${esc(file)}${G.session?.log.length ? `, with ${G.session.log.length.toLocaleString()} change${G.session.log.length === 1 ? '' : 's'}` : ''} · median volume <b>${fmtN(q(0.5))}</b> ${unit()}³ (middle half ${fmtN(q(0.25))}–${fmtN(q(0.75))})${m.mesh.skipped ? ' · too many to draw as surfaces; they are shown on the slices' : ''}`;
      $('segNote').textContent = `${G.params.numbered || 'Labels read from the file; IDs are the ones in the file.'} Volumes and intensities come from the voxels; surface area is measured on the smoothed surface and is an estimate.`;
      table(); onChange(); if (G.wantFix) { G.wantFix = false; startFix(); } return; }
    if (imp) {
      const L = G.layer, rnm = L.res.map((v) => +(v * 1000).toFixed(1)).join(' × ');
      $('segSum').innerHTML = `<b>${objs.length.toLocaleString()}</b> segments in this box · ${objs.filter((o) => o.edge).length.toLocaleString()} cut by its edge${m.mesh.skipped ? ' · too many to draw as surfaces; they are shown on the slices. Load a smaller box for 3D.' : ''}`;
      $('layerNote').textContent = `${L.sg.name} · scale ${rnm} nm${L.resampled ? ', nearest-neighbour sampled onto the image grid' : ', same grid as the image'}`;
      $('segRes').classList.toggle('hidden', !objs.length); onChange();
      $('segNote').textContent = `Labels from the dataset's segmentation (${L.sg.name}, scale ${rnm} nm), read unchanged${L.resampled ? ' and sampled at each image voxel centre' : ''}. Voxel counts and volumes are for the part of each segment inside this box (level ${S.L}); segments marked ◧ continue outside it. Surfaces are built from these voxels and smoothed for display, so they are coarser than the dataset's own meshes; their area is an estimate.${m.mesh.triangles > 3e6 ? ' Many triangles: the 3D view may be slow.' : ''}`;
      table(); return;
    }
    $('layerNote').textContent = '';
    $('segSum').innerHTML = objs.length ? `<b>${objs.length.toLocaleString()}</b> objects${m.seeds ? ` (split from ${m.seeds.toLocaleString()} centres)` : ''} · median volume <b>${fmtN(q(0.5))}</b> ${unit()}³ (middle half ${fmtN(q(0.25))}–${fmtN(q(0.75))}) · ${(100 * m.fg / n).toFixed(1)}% of voxels above threshold`
      : 'No objects. Lower the threshold or the minimum size.';
    $('segRes').classList.toggle('hidden', !objs.length); onChange();
    $('segNote').textContent = `Threshold ${fmtN(m.thr)} on ${chans()[G.params.c].label} after ${G.params.sigma ? `Gaussian smoothing (σ ${G.params.sigma} ${unit()})` : 'no smoothing'}; holes filled in each slice${G.params.split ? `; touching objects split where the distance map has separate peaks at least ${fmtN(0.12 * (m.diameter || 0))} ${unit()} deep (h-maxima, 0.12 × typical size)` : ''}. Volumes and intensities come from the voxels (level ${S.L}); surface area is measured on the smoothed surface and is an estimate.${m.mesh.triangles > 3e6 ? ' Many triangles: the 3D view may be slow.' : ''}`;
    table();
  }
  function nearest() { // centroid to closest centroid
    const g = S.geo.voxel, o = G.res.objs, P = o.map((x) => x.centroid.map((v, k) => v * g[k])); if (o.length > 8000) { o.forEach((x) => (x.nn = NaN)); return; }
    P.forEach((p, a) => { let best = Infinity; P.forEach((q, b) => { if (a !== b) { const d = (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2; if (d < best) best = d; } }); o[a].nn = Math.sqrt(best); });
  }
  /** labels: integers in the image's own grid, values = cell IDs. session: progress to carry on with. */
  function loadLabels(labels, { name, key, session = null, start = true, flow = null, numbered = '' }) {
    let max = 0; for (const v of labels) if (v > max) max = v; const n = labels.length, lab = new Int32Array(n); let ids;
    if (max < 2 ** 24) { const seen = new Int32Array(max + 1); for (let i = 0; i < n; i++) if (labels[i] > 0) seen[labels[i]] = 1; ids = [0]; for (let v = 1; v <= max; v++) if (seen[v]) { seen[v] = ids.length; ids.push(v); } for (let i = 0; i < n; i++) if (labels[i] > 0) lab[i] = seen[labels[i]]; }
    else { const s = new Set(); let last = 0; for (let i = 0; i < n; i++) { const v = labels[i]; if (v > 0 && v !== last) { s.add(v); last = v; } } ids = [0, ...[...s].sort((a, b) => a - b)]; const to = new Map(ids.map((v, k) => [v, k])); last = 0; let k = 0; for (let i = 0; i < n; i++) { const v = labels[i]; if (v > 0) { if (v !== last) { k = to.get(v); last = v; } lab[i] = k; } } }
    if (ids.length < 2 && !session) throw new Error('there are no cells in it: every value is 0.');
    clear(); G.busy = true; G.ids = ids; G.flow = flow; G.session = session; G.wantFix = start; const cs = chans(), c = Math.min(cs.length - 1, +$('segCh').value || 0);
    G.chOrder = [c, ...cs.map((_, i) => i).filter((i) => i !== c)]; G.params = { c, file: name, key, numbered }; status(`Measuring ${ids.length - 1} cells…`);
    worker.postMessage({ cmd: 'labels', labels: lab, raw: cs[c].raw, extra: cs.filter((_, i) => i !== c).map((x) => x.raw), shape: S.geo.shape, voxel: S.geo.voxel }, [lab.buffer]);
  }
  function keepLabels() { // the file's cells with their changes, to carry over a reload of the image
    if (!G.res || !G.params.file) return null; const s = fix.E.on ? fix.snapshot() : { ...G.session, labels: fileLabels() }, { labels, ...session } = s; return { labels: labels.slice(), opts: { name: G.params.file, key: G.params.key, session: session.log ? session : null, start: false, flow: G.flow, numbered: G.params.numbered } };
  }
  function startFix() { if (!G.res?.objs.length) return; onFix(); fix.start({ key: G.params.key ?? `${S.fileKey}|${S.L}|${S.t}|reconstructed|${JSON.stringify(G.params)}`, restore: G.session }); }
  const fix = createFixer({ G, S, vol, slices, camera, controls, $, toast, status, liveChans: chans, sliceChans, unit, fmtN, fileBase, colorOf, onChange,
    check() { G.checkId = (G.checkId || 0) + 1; status('Checking cells…'); const c = G.chOrder[0]; worker.postMessage({ cmd: 'check', key: G.checkId, labels: G.res.labels, raw: chans()[c].raw, shape: S.geo.shape, voxel: S.geo.voxel, objs: G.res.objs, flow: G.params.file ? G.flow : null }); },
    reopen({ labels, ...session }, start) { const p = G.params, go = () => loadLabels(labels, opts), opts = { name: p.file ?? 'the reconstruction', key: fix.E.key, session, start, flow: p.file ? G.flow : null, numbered: p.numbered };
      if (!session.voxel || S.img.voxelSetByUser) return go(); // progress from an earlier visit: the voxel size typed in then comes back with it
      return S.setVoxel(session.voxel).then(go).then(() => toast(`Your changes are back, and so is the voxel size you set (${session.voxel.slice().reverse().map((v) => +v.toPrecision(3)).join(' × ')} µm).`, 6000)); } });
  function table() {
    if (!G.res) return; const [k, dir] = G.sort, cs = chans(), main = cs[G.params.c], imp = !!G.params.imported;
    const val = (o) => (k === 'mean' ? o.mean[0] : o[k]);
    const rows = [...G.res.objs].sort((a, b) => dir * (val(a) - val(b))).slice(0, 400);
    const th = (key, label) => `<th data-k="${key}" class="${G.sort[0] === key ? 'on' : ''}">${label}${G.sort[0] === key ? (dir < 0 ? ' ↓' : ' ↑') : ''}</th>`;
    $('segTable').innerHTML = `<table><thead><tr>${th('id', G.params?.imported ? 'Segment ID' : '#')}${th('volume', `Volume ${unit()}³`)}${imp ? '' : th('eqd', `Diam. ${unit()}`)}${th('mean', `Mean ${esc(main.label)}`)}${imp ? '' : th('nn', `Nearest ${unit()}`)}</tr></thead><tbody>${rows.map((o) => {
      const c = colorOf(o.id); return `<tr data-id="${o.id}" class="${o.id === G.sel ? 'sel' : ''}"><td class="${o.segId ? 'sid' : ''}"><i style="background:rgb(${c})"></i>${o.segId ?? o.fid}${o.edge ? '<span class="edge" title="Touches the edge of the image: may be cut off">◧</span>' : ''}</td><td>${fmtN(o.volume)}</td>${imp ? '' : `<td>${fmtN(o.eqd)}</td>`}<td>${fmtN(o.mean[0])}</td>${imp ? '' : `<td>${fmtN(o.nn)}</td>`}</tr>`;
    }).join('')}</tbody></table>${G.res.objs.length > 400 ? `<p class="dim">Showing 400 of ${G.res.objs.length.toLocaleString()}; the CSV has all of them.</p>` : ''}`;
  }
  function select(id, from3D, jump = true) {
    G.sel = id; if (!G.res) return;
    isolate();
    const o = G.res.byId.get(id);
    if (G.mesh) { // brighten the selected object, dim the rest
      const c = G.mesh.geometry.attributes.color, oid = G.mesh.geometry.attributes.oid.array;
      for (let i = 0; i < oid.length; i++) { const k = id == null || oid[i] === id ? (id == null ? 1 : 1.35) : 0.35; c.array[3 * i] = G.baseCol[3 * i] * k; c.array[3 * i + 1] = G.baseCol[3 * i + 1] * k; c.array[3 * i + 2] = G.baseCol[3 * i + 2] * k; }
      c.needsUpdate = true;
    }
    slices.setOverlay({ labels: G.res.labels, color: colorOf, sel: id });
    table(); detail(o);
    if (o && jump) { const p = o.centroid.map((v, i) => Math.min(S.geo.shape[i] - 1, Math.round(v))); onCross(p); const row = $('segTable').querySelector(`tr[data-id="${id}"]`); if (row && from3D) row.scrollIntoView({ block: 'nearest' }); }
  }
  function isolate() {
    if (!G.mesh) return; const r = $('segOnly').checked && G.sel != null ? G.tris.get(G.sel) : null;
    if (r) G.mesh.geometry.setDrawRange(r[0], r[1] - r[0]); else G.mesh.geometry.setDrawRange(0, Infinity);
  }
  function pickVoxel(p) { // a click on a slice: select the object under it
    if (!G.res) return; const g = S.geo.shape, id = G.res.labels[(p[0] * g[1] + p[1]) * g[2] + p[2]];
    select(id || null, true, false);
  }
  function idAt(p) { if (!G.res || !S.geo) return null; const g = S.geo.shape, id = G.res.labels[(p[0] * g[1] + p[1]) * g[2] + p[2]]; const o = id && G.res.byId.get(id); return o ? (o.segId ? `segment ${o.segId}` : `object ${o.fid}`) : null; }
  function detail(o) {
    if (!o) { $('segDetail').innerHTML = ''; return; }
    const g = S.geo, cs = chans(), pos = o.centroid.map((v, i) => g.origin[i] + v * g.voxel[i]), names = G.chOrder.map((i) => cs[i].label);
    $('segDetail').innerHTML = `${o.segId ? `<b>Segment <span class="segId">${o.segId}</span></b>${o.edge ? ' <span class="dim">· continues outside this box</span>' : ''}` : `<b>Object ${o.fid}</b>${o.edge ? ' <span class="dim">· touches the image edge</span>' : ''}`}<br>
      centre ${pos.slice().reverse().map((v) => fmtN(v)).join(', ')} ${unit()} · ${o.voxels.toLocaleString()} voxels<br>
      ${o.segId ? `volume in this box <b>${fmtN(o.volume)}</b> ${unit()}³ · surface ≈ ${fmtN(o.area)} ${unit()}²` : `volume <b>${fmtN(o.volume)}</b> ${unit()}³ · diameter ${fmtN(o.eqd)} ${unit()} (sphere of equal volume) · surface ≈ ${fmtN(o.area)} ${unit()}² · sphericity ${o.sph.toFixed(2)}`}<br>
      ${names.map((nm, j) => `${esc(nm)}: mean <b>${fmtN(o.mean[j])}</b> · max ${fmtN(o.max[j])} · sum ${fmtN(o.sum[j])}`).join('<br>')}${o.segId && G.layer?.sg.hasMeshes ? cellPanel(o) : ''}`;
  }

  // ---------- the dataset's own mesh of the selected segment (whole cell, beyond the box) ----------
  function cellPanel(o) {
    const c = G.cell;
    if (!c || c.segId !== o.segId) return `<div class="segBtns"><button class="cellLoad" title="The dataset's own surface mesh of this whole segment, placed around the loaded box">Load whole-cell mesh</button></div>`;
    const ext = c.ext.map((v) => fmtN(v)).join(' × ');
    return `<div class="cellInfo">Dataset mesh: ${c.cm.triangles.toLocaleString()} triangles · extent ${ext} µm (x × y × z)
      <div class="segBtns"><select class="cellLod" title="Level of detail (0 = finest)">${c.man.lods.map((l, k) => `<option value="${k}" ${k === c.lod ? 'selected' : ''}>LOD ${k} · ${(l.bytes / 1e6).toFixed(1)} MB</option>`).join('')}</select>
      <button class="cellView">${c.view === 'cell' ? 'Box view' : 'Whole cell'}</button><button class="cellObj" title="This mesh in µm">Mesh OBJ</button><button class="cellDrop">Remove</button></div></div>`;
  }
  async function loadCell(o, lod) {
    const L = G.layer; if (!L || !o?.segId) return;
    try {
      status('Reading mesh…');
      if (!L.meshes) L.meshes = await openMeshes(L.sg.url, L.sg.info.mesh);
      const man = G.cell?.segId === o.segId ? G.cell.man : await L.meshes.manifest(o.segId);
      if (!man) { status(''); toast('The dataset has no mesh for this segment.'); return; }
      if (lod == null) { lod = man.lods.findIndex((l) => l.bytes > 0 && l.bytes <= 6e6); if (lod < 0) lod = man.lods.length - 1; } // finest level under ~6 MB
      const cm = await loadCellMesh(L.meshes, man, lod, status);
      let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < cm.pos.length; i += 3) for (let d = 0; d < 3; d++) { const v = cm.pos[i + d] / 1000; if (v < lo[d]) lo[d] = v; if (v > hi[d]) hi[d] = v; }
      const view = G.cell?.segId === o.segId ? G.cell.view : 'cell';
      dropCell(); G.cell = { segId: o.segId, oid: o.id, man, lod, cm, view, ext: hi.map((v, d) => v - lo[d]) };
      placeCell(); status('');
      if (view === 'cell') frame('cell');
      $('segOnly').checked = true; isolate(); detail(o);
    } catch (e) { status(''); console.error(e); toast('Could not read the mesh: ' + e.message, 8000); }
  }
  function placeCell() {
    const c = G.cell; if (!c || !S.geo) return;
    const col = new THREE.Color(...golden(c.oid));
    c.mesh = new THREE.Mesh(cellGeometry(c.cm, S.geo), new THREE.MeshStandardMaterial({ color: col, roughness: 0.6, metalness: 0.05, side: THREE.DoubleSide }));
    vol.mesh.add(c.mesh); c.outline = boxOutline(); vol.mesh.add(c.outline);
    c.marker = boxMarker(); vol.mesh.updateMatrixWorld(true); vol.mesh.getWorldPosition(c.marker.position); scene.add(c.marker);
  }
  function dropCell() { const c = G.cell; if (c?.mesh) { vol.mesh.remove(c.mesh); c.mesh.geometry.dispose(); c.mesh.material.dispose(); } if (c?.outline) { vol.mesh.remove(c.outline); c.outline.geometry.dispose(); } if (c?.marker) { scene.remove(c.marker); c.marker.material.map.dispose(); c.marker.material.dispose(); } G.cell = null; }
  function frame(what) {
    if (G.cell?.marker) G.cell.marker.visible = what === 'cell';
    let box;
    if (what === 'cell' && G.cell?.mesh) box = new THREE.Box3().setFromObject(G.cell.mesh);
    else { const g = vol.mesh.geometry; if (!g.boundingBox) g.computeBoundingBox(); box = g.boundingBox.clone().applyMatrix4(vol.mesh.matrixWorld); }
    const c = box.getCenter(new THREE.Vector3()), r = Math.max(1e-3, box.getSize(new THREE.Vector3()).length() / 2);
    const dir = camera.position.clone().sub(controls.target).normalize();
    const fv = (camera.fov * Math.PI) / 180, fh = 2 * Math.atan(Math.tan(fv / 2) * camera.aspect), d = (1.08 * r) / Math.sin(Math.min(fv, fh) / 2); // fit the narrower side
    controls.target.copy(c); camera.position.copy(c).addScaledVector(dir, d);
    camera.near = Math.min(0.005, r / 500); camera.far = Math.max(100, r * 40); camera.updateProjectionMatrix();
  }
  $('segDetail').onclick = (e) => {
    const o = G.res?.byId.get(G.sel); if (!o) return;
    if (e.target.closest('.cellLoad')) loadCell(o);
    if (e.target.closest('.cellView') && G.cell) { G.cell.view = G.cell.view === 'cell' ? 'box' : 'cell'; frame(G.cell.view); detail(o); }
    if (e.target.closest('.cellObj') && G.cell) { const a = document.createElement('a'); a.href = URL.createObjectURL(cellObj(G.cell.cm, `${G.layer.sg.name} segment ${G.cell.segId} · LOD ${G.cell.lod}`)); a.download = `segment_${G.cell.segId}_lod${G.cell.lod}.obj`; document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000); }
    if (e.target.closest('.cellDrop')) { dropCell(); frame('box'); detail(o); }
  };
  $('segDetail').onchange = (e) => { const o = G.res?.byId.get(G.sel); if (e.target.closest('.cellLod') && o) loadCell(o, +e.target.value); };
  function pick(ndc) {
    const rc = new THREE.Raycaster(); rc.setFromCamera(ndc, camera); if (fix.E.on) return fix.pick(rc);
    if (!G.mesh || !G.mesh.visible) return false;
    const hit = rc.intersectObject(G.mesh, false)[0]; if (!hit) return false;
    select(G.mesh.geometry.attributes.oid.array[hit.face.a], true); return true;
  }
  function disposeMesh() { if (G.mesh) { vol.mesh.remove(G.mesh); G.mesh.geometry.dispose(); G.mesh.material.dispose(); G.mesh = null; } }
  function clear() { fix.stop(true); G.session = null; disposeMesh(); dropCell(); if (G.layer) G.layer.on = false; G.res = null; G.sel = null; $('segRes').classList.add('hidden'); $('segSum').textContent = ''; $('segDetail').innerHTML = ''; slices.setOverlay(null); vol.mesh.material.visible = true; $('segVol').checked = true; onChange(); }

  // ---------- exports ----------
  function csv() {
    if (!G.res) return; const g = S.geo, u = unit(), cs = chans(), names = G.chOrder.map((i) => cs[i].label), vx = g.voxel.slice().reverse().map((v) => +v.toPrecision(6)).join('x'), p = G.params;
    if (p.imported) {
      const L = G.layer, rows = [['dataset', 'segmentation', 'segmentation_scale_nm', 'level', `voxel_xyz_${u}`, 'id', 'segment_id', `x_${u}`, `y_${u}`, `z_${u}`, 'voxels_in_box', `volume_in_box_${u}3`, `surface_area_est_${u}2`, 'cut_by_box', ...names.flatMap((nm) => [`mean_${nm}`])]];
      for (const o of G.res.objs) { const pos = o.centroid.map((v, i) => g.origin[i] + v * g.voxel[i]); rows.push([S.img.name, L.sg.name, L.res.map((v) => +(v * 1000).toFixed(2)).join('x'), S.L, vx, o.id, o.segId, pos[2], pos[1], pos[0], o.voxels, o.volume, o.area, o.edge ? 1 : 0, ...names.map((_, j) => o.mean[j])]); }
      download(`${fileBase()}_segments.csv`, toCSV(rows)); return;
    }
    nearest(); const seen = (o) => ({ ok: 'looks right', edited: 'edited', new: 'new' })[fix.E.on ? fix.status(o.id) : G.session?.state.find((x) => x[0] === o.fid)?.[1]] ?? '', reviewed = fix.E.on || !!G.session;
    const rows = [['dataset', 'level', `voxel_xyz_${u}`, 'id', `x_${u}`, `y_${u}`, `z_${u}`, 'voxels', `volume_${u}3`, `equiv_diameter_${u}`, `surface_area_est_${u}2`, 'sphericity_est', `nearest_neighbour_${u}`, 'touches_edge',
      ...names.flatMap((nm) => [`mean_${nm}`, `sum_${nm}`, `max_${nm}`]), ...(reviewed ? ['review'] : []), ...(p.file ? ['labels_from'] : []), ...(p.file ? [] : ['threshold', 'threshold_channel', `smoothing_sigma_${u}`, 'split', `split_diameter_${u}`, `min_volume_${u}3`])]];
    for (const o of G.res.objs) {
      const pos = o.centroid.map((v, i) => g.origin[i] + v * g.voxel[i]);
      rows.push([S.img.name, S.L, vx, o.fid, pos[2], pos[1], pos[0], o.voxels, o.volume, o.eqd, o.area, o.sph, o.nn, o.edge ? 1 : 0, ...names.flatMap((_, j) => [o.mean[j], o.sum[j], o.max[j]]), ...(reviewed ? [seen(o)] : []), ...(p.file ? [p.file + (p.numbered ? ' (separate pieces numbered here)' : '')] : []),
        ...(p.file ? [] : [p.thr, cs[p.c].label, p.sigma, p.split ? 1 : 0, p.split ? p.diameter : null, p.minVol])]);
    }
    download(`${fileBase()}_objects.csv`, toCSV(rows));
  }
  function obj() {
    if (fix.E.on) return toast('Press Done first: surfaces are rebuilt from the corrected cells.'); if (!G.mesh) return; const g = S.geo, pos = G.res.mesh.pos, idx = G.res.mesh.idx, oid = G.res.mesh.oid, out = [`# Neuron Lab Viewer surfaces · ${S.img.name} · units ${unit()} · ${G.res.objs.length} objects`];
    for (let i = 0; i < pos.length; i += 3) out.push(`v ${+(g.origin[2] + pos[i + 2] * g.voxel[2]).toFixed(4)} ${+(g.origin[1] + pos[i + 1] * g.voxel[1]).toFixed(4)} ${+(g.origin[0] + pos[i] * g.voxel[0]).toFixed(4)}`);
    let cur = -1;
    for (let t = 0; t < idx.length; t += 3) { const id = oid[idx[t]]; if (id !== cur) { const sid = G.res.byId.get(id)?.segId; out.push(sid ? `o segment_${sid}` : `o object_${G.res.byId.get(id)?.fid ?? id}`); cur = id; } out.push(`f ${idx[t] + 1} ${idx[t + 1] + 1} ${idx[t + 2] + 1}`); }
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([out.join('\n')], { type: 'text/plain' })); a.download = `${fileBase()}_surfaces.obj`; document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  // ---------- wiring ----------
  $('segThr').oninput = (e) => { G.thr = +e.target.value; showThr(); if (G.field) slices.setOverlay({ field: G.field, thr: G.thr }); };
  $('segAuto').onclick = () => { G.autoNext = true; G.fieldKey = null; preview(); };
  $('segCh').onchange = () => { G.autoNext = true; G.fieldKey = key(params()); clear(); preview(); };
  $('segSmooth').onchange = () => { G.userSmooth = true; G.fieldKey = key(params()); preview(); };
  $('segDiam').onchange = (e) => (G.userDiam = e.target.value.trim() !== ''); $('segMin').onchange = (e) => (G.userMin = e.target.value.trim() !== '');
  $('segPrev').onclick = () => { G.fieldKey = key(params()); clear(); preview(); };
  $('segRun').onclick = run;
  $('layerLoad').onclick = loadLayer; $('layerUrl').onkeydown = (e) => e.key === 'Enter' && loadLayer();
  $('segOnly').onchange = isolate;
  $('segShow').onchange = (e) => G.mesh && (G.mesh.visible = e.target.checked);
  $('segVol').onchange = (e) => (vol.mesh.material.visible = e.target.checked);
  $('segOp').oninput = (e) => { if (!G.mesh) return; const v = +e.target.value; G.mesh.material.opacity = v; G.mesh.material.transparent = v < 1; G.mesh.material.needsUpdate = true; };
  function fileLabels() { // values = the IDs shown and in the CSV
    if (G.params.imported) return G.res.labels; let max = 0; for (const o of G.res.objs) if (o.id > max) max = o.id; const to = new Float64Array(max + 1); let same = true; for (const o of G.res.objs) { to[o.id] = o.fid; if (o.fid !== o.id) same = false; } if (same) return G.res.labels;
    const L = G.res.labels, out = new Uint32Array(L.length); for (let i = 0; i < L.length; i++) out[i] = to[L[i]]; return out;
  }
  function labelsOut() {
    if (!G.res) return; const g = S.geo;
    const { blob, bits, max } = labelTiff(fileLabels(), g.shape, g.voxel, g.origin, S.img.unitKnown ? 'micron' : 'pixel');
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `${fileBase()}_labels.tif`; document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    toast(`Label image saved: ${G.res.objs.length} objects, ${bits}-bit, level ${S.L} (${g.shape.slice().reverse().join(' × ')} voxels). Values match the CSV id column.`);
  }
  $('fixStart').onclick = startFix; $('fixCsv').onclick = csv; $('fixLab').onclick = labelsOut;
  $('segCsv').onclick = csv; $('segObj').onclick = obj; $('segLab').onclick = labelsOut;
  $('segClear').onclick = () => { clear(); if (G.field) slices.setOverlay({ field: G.field, thr: G.thr }); };
  $('segTable').onclick = (e) => {
    const h = e.target.closest('th'); if (h) { const k = h.dataset.k; G.sort = [k, G.sort[0] === k ? -G.sort[1] : -1]; table(); return; }
    const r = e.target.closest('tr[data-id]'); if (r) select(+r.dataset.id === G.sel ? null : +r.dataset.id);
  };
  return { loadLabels, keepLabels, fix, setup, clear, pick, select, pickVoxel, idAt, loadLayer, G };
}
