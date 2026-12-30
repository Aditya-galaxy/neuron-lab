// Neuron Lab Viewer: open TIFF and OME-Zarr images (file, folder, URL) and explore them in 3D, in slices and in VR.
// Layout follows desktop scientific viewers: menu bar, layers dock, canvas with a tool bar, tabbed side dock, status bar.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { openImage, storeFromUrl, storeFromFiles, storeFromZipFile, levelGeometry, chooseLevel, loadChannel, stats } from './omezarr.js';
import { createVolume, MAXC } from './volume.js';
import { openTiff, isTiffName } from './tiff.js';
import { openPrecomputed, isPrecomputedUrl } from './precomputed.js';
import { createSegmenter } from './segment.js';
import { createSlices } from './slices.js';
import { practice } from './practice.js';
import { readNpy } from './npy.js';
import { numberPieces } from './cells.js';
import { reportText, reportUrl } from './report.js';
import { setupVR } from '../vr.js';
import { esc } from './html.js';
import { toUm, toVox, pointValues, lineProfile, sphereStats, pick3D, createOverlays, toCSV, download } from './measure.js';

const $ = (id) => document.getElementById(id);
const SAMPLES = [
  { name: 'Marmoset neurons · light microscopy', url: 'https://ome-zarr-scivis.s3.us-east-1.amazonaws.com/v0.5/96x2/marmoset_neurons.ome.zarr' },
  { name: 'Neocortical layer 1 axons · light microscopy', url: 'https://ome-zarr-scivis.s3.us-east-1.amazonaws.com/v0.5/96x2/neocortical_layer_1_axons.ome.zarr' },
  { name: 'HeLa cell · FIB-SEM (OpenOrganelle)', url: 'https://janelia-cosem-datasets.s3.amazonaws.com/jrc_hela-2/jrc_hela-2.zarr/recon-1/em/fibsem-uint8', invert: true, mode: 1 },
  { name: 'Carp · CT', url: 'https://ome-zarr-scivis.s3.us-east-1.amazonaws.com/v0.5/96x2/carp.ome.zarr' },
  { name: 'Mouse visual cortex, 1 mm³ · EM (MICrONS)', url: 'gs://iarpa_microns/minnie/minnie65/em', seg: 'gs://iarpa_microns/minnie/minnie65/seg_m1300', mode: 1 },
  { name: 'Human temporal cortex, 1 mm³ · EM (H01)', url: 'gs://h01-release/data/20210601/4nm_raw', seg: 'gs://h01-release/data/20210601/c3', mode: 1 },
  { name: 'Fly central brain · EM (FlyEM hemibrain)', url: 'gs://neuroglancer-janelia-flyem-hemibrain/emdata/clahe_yz/jpeg', seg: 'gs://neuroglancer-janelia-flyem-hemibrain/v1.2/segmentation', mode: 1 },
];
const BUDGET = 256 ** 3, HARD_MAX = 640 ** 3;

// ---------- renderer ----------
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setClearColor(0x000000);
$('stage').appendChild(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(40, 1, 0.005, 100);
camera.position.set(0.55, 0.35, 1.9);
const controls = new OrbitControls(camera, renderer.domElement); controls.enableDamping = true; controls.dampingFactor = 0.1;
const vol = createVolume(); scene.add(vol.group); vol.group.visible = false;
const vr = setupVR(renderer, { current: () => ({ scene, camera, target: controls.target, unitsPerMetre: 0.6, level: 'volume' }), onScale() {} });
const clock = new THREE.Clock();
renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.1);
  if (renderer.xr.isPresenting) vr.render(scene, dt); else { controls.update(); renderer.render(scene, camera); }
});
// the canvas fills its docked area, not the window
const fit = () => { const w = $('stage').clientWidth, h = $('stage').clientHeight; if (!w || !h) return; camera.aspect = w / h; camera.updateProjectionMatrix(); renderer.setSize(w, h); };
new ResizeObserver(fit).observe($('stage')); fit();

// ---------- state ----------
const UI = { left: true, right: true }; // panels shown
const S = { img: null, L: 0, t: 0, geo: null, chans: [], gamma: 1, loadId: 0 };
const slices = createSlices($('slices'), { onCross: (p) => vol.setCross(...p, S.geo.shape), onHover: showReadout, onPick: (p) => handlePick(p, false) });

function fail(what, name, e, ms = 12000) { console.error(e); status(''); S.failed = `${what}: ${e.message}`; toast(`Could not ${what}${name ? ` ${name}` : ''}: ${e.message}`, ms, true); } // S.failed goes into a problem report, without the file's name
function toast(msg, ms = 4000, report = false) { const t = $('toast'); t.textContent = msg; if (report) { const b = document.createElement('button'); b.textContent = 'Report a problem'; b.onclick = () => act('report'); t.append(' ', b); } t.classList.remove('hidden'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.add('hidden'), ms); }
function status(msg) { $('vstatus').classList.toggle('hidden', !msg); if (msg) $('vstatusText').textContent = msg; }
const fmtMB = (b) => (b > 1e9 ? (b / 1e9).toFixed(2) + ' GB' : (b / 1e6).toFixed(1) + ' MB');
const fmtUm = (v, known) => (known ? (v >= 1000 ? (v / 1000).toFixed(2) + ' mm' : v >= 1 ? v.toFixed(2) + ' µm' : (v * 1000).toFixed(1) + ' nm') : v.toFixed(3) + ' units');
const bytesPer = (dtype) => ({ uint8: 1, int8: 1, uint16: 2, int16: 2, uint32: 4, int32: 4, float32: 4, float64: 8 })[dtype] || 4;

// ---------- open ----------
async function openSource(src, opts = {}) {
  const id = ++S.loadId; let bytes = 0;
  $('hello').classList.add('hidden');
  status('Reading metadata…');
  try {
    const img = await (src.image ? async () => src.image : src.precomputed ? openPrecomputed : src.tiff ? openTiff : openImage)(src.precomputed || src.tiff || src, (b) => { bytes += b; if (id === S.loadId && S.statusBase) status(`${S.statusBase} · ${fmtMB(bytes)}`); });
    if (id !== S.loadId) return;
    const f = src.tiff?.file; S.fileKey = f ? `${f.name}|${f.size}|${f.lastModified}` : opts.url || `${img.name}|${img.levels[0].shape}`; if (!opts.url) S.url = null;
    S.img = img; S.t = 0; S.invert = !!opts.invert;
    seg.G.layer = null; S.segUrl = null; $('layerUrl').value = opts.seg || ''; $('layerNote').textContent = '';
    setMode(opts.mode ?? 0);
    // forget everything about the previous dataset
    S.slicesReady = false; S.prevShape = null; resetCrop(); M.list = []; M.pending = null; M.sel = null;
    $('readout').innerHTML = '<span class="dim">Hover a slice to read values. Click to move the crosshair; scroll to step through slices.</span>';
    S.chans = img.channels.map((c) => ({ ...c, on: c.visible, raw: null }));
    if (opts.region && img.setRegion) img.setRegion(opts.region);
    buildLevelSelect(); buildTime(); buildRegion();
    const target = chooseLevel(img, BUDGET), coarse = img.levels.length - 1;
    const coarseN = levelGeometry(img, coarse).shape.reduce((a, b) => a * b, 1);
    if (target !== coarse && coarseN >= 32 ** 3) await loadLevel(coarse, id, () => (bytes = 0), true); // quick preview first (skipped when it would be a few voxels)
    await loadLevel(target, id, () => (bytes = 0));
    if (opts.url) { S.url = opts.url; shareUrl(); }
    if (opts.segOn && id === S.loadId) seg.loadLayer();
    if (opts.labels && id === S.loadId) await openLabels(opts.labels);
  } catch (e) {
    if (id !== S.loadId) return;
    fail('open', src.tiff?.file?.name ?? 'it', e);
    if (!S.img) $('hello').classList.remove('hidden');
  }
}

let backToFix = false; // the voxel size was opened from “Check and fix cells”: go back there once it is set
async function loadLevel(L, id = S.loadId, reset = () => {}, preview = false) {
  const img = S.img, geo = levelGeometry(img, L), n = geo.shape.reduce((a, b) => a * b, 1);
  if (n > HARD_MAX) { toast(`That resolution has ${(n / 1e6).toFixed(0)} M voxels per channel, too many for the browser. Pick a coarser one.`); return; }
  const shown = S.chans.map((c, i) => i).slice(0, MAXC);
  if (img.nC > MAXC) toast(`This image has ${img.nC} channels; showing the first ${MAXC}.`);
  for (const [k, c] of shown.entries()) {
    reset(); S.statusBase = `${preview ? 'Preview' : 'Loading'} ${geo.shape[2]}×${geo.shape[1]}×${geo.shape[0]} · channel ${k + 1}/${shown.length}`; status(S.statusBase);
    const raw = await loadChannel(img, L, c, S.t);
    if (id !== S.loadId) return;
    const ch = S.chans[c], st = stats(raw, 0.005, 0.999), full = stats(raw, 0, 0.99995);
    const isByte = raw instanceof Uint8Array;
    ch.raw = raw; ch.st = st;
    ch.norm = isByte ? [0, 255] : [full.lo, Math.max(full.hi, full.lo + 1e-6)];
    if (!ch.win || ch.level == null || (ch.autoWin && !preview && ch.autoFromPreview)) { // first load: omero window if given, else robust percentiles (a preview's auto window is redone on the real level)
      // robust percentiles; a metadata window is kept only if it isn't much narrower (narrow windows saturate MIP)
      const auto = [st.lo, st.hi];
      ch.win = ch.window && ch.window[1] - ch.window[0] >= 0.6 * (auto[1] - auto[0]) ? [Math.max(ch.window[0], st.min), Math.min(ch.window[1], st.max)] : auto;
      if (!(ch.win[1] > ch.win[0])) ch.win = [st.min, st.max];
      if (ch.level == null) ch.invert = S.invert;
      ch.autoWin = true; ch.autoFromPreview = preview;
    }
    ch.level = L;
    const [a, b] = ch.norm, span = b - a, tex = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) { const v = ((raw[i] - a) / span) * 255; tex[i] = v < 0 ? 0 : v > 255 ? 255 : v; }
    ch.tex8 = tex;
  }
  S.L = L; S.geo = geo; $('levelSel').value = String(L);
  const umPerUnit = vol.setData(shown.map((c) => S.chans[c].tex8), geo.shape, geo.voxel);
  S.umPerUnit = umPerUnit;
  vol.group.visible = true;
  const cross = S.slicesReady ? slices.cross.map((v, i) => Math.min(v, geo.shape[i] - 1)) : null;
  prepChannels();
  const p = slices.setData({ chans: sliceChans(), shape: geo.shape, voxel: geo.voxel });
  if (cross && S.prevShape) { const r = cross.map((v, i) => Math.round(((v + 0.5) / S.prevShape[i]) * geo.shape[i] - 0.5)); slices.setCross(r); vol.setCross(...r, geo.shape); }
  else vol.setCross(...p, geo.shape);
  S.prevShape = geo.shape; S.slicesReady = true;
  buildInfo(); buildChannels(); buildCrop(); applyAll(); defaultRadius(); refreshMeasures(); if (!preview) seg.setup();
  $('vleft').classList.toggle('hidden', !UI.left); $('vright').classList.toggle('hidden', !UI.right); $('toolbar').classList.remove('hidden');
  $('mbTitle').textContent = img.name; document.title = `${img.name} · Neuron Lab Viewer`;
  $('sbVoxel').textContent = `${geo.shape.slice().reverse().join('×')} · ${geo.voxel.slice().reverse().map((v) => +v.toPrecision(3)).join('×')} ${img.unitKnown ? 'µm' : 'units'} · level ${S.L}`;
  S.statusBase = preview ? S.statusBase : ''; status(preview ? 'Preview shown · loading full resolution…' : '');
}

// ---------- cell labels made elsewhere (Cellpose, StarDist, Fiji): a label TIFF on the same grid as the image ----------
function sizeHint(a, b, xyz) { // why two sizes differ, in words that say what to do
  const s = `it is ${xyz(a)} voxels, but the image is ${xyz(b)} (x × y × z). They must be the same size.`, r = a.map((v, k) => v / b[k]);
  if (a[0] === 1 && b[0] > 1) return s + ' These labels are one slice: run the segmentation on the whole stack.'; if (b[0] === 1 && a[0] > 1) return s + ' The open image is one slice: open the whole stack.';
  if ([...a].sort((x, y) => x - y).join() === [...b].sort((x, y) => x - y).join()) return s + ' The sides match in another order: save the labels as slices × rows × columns.';
  if (a[0] !== b[0] && a[1] === b[1] && a[2] === b[2]) return s + (S.img.nT > 1 && a[0] === b[0] * S.img.nT ? ` The labels seem to hold all ${S.img.nT} time points: save them one time point at a time.` : ' The number of slices differs: check that both come from the same stack.');
  return s + (r.every((v) => v !== 1 && Math.abs(v - r[2]) < 0.02) || (r[1] !== 1 && Math.abs(r[1] - r[2]) < 0.02) ? ' One of them seems to have been resized: save the labels at the size of the original image.' : ' Check that they belong together.'); }
const looksLikeLabels = (n) => /\.npy$/i.test(n) || isTiffName(n) && /mask|label|(^|[_.-])(seg|lbl)([_.-]|$)/i.test(n);
async function openLabels(src) { // { file } or { labels, shape, name, key }
  const id = S.loadId, xyz = (s) => s.slice().reverse().join(' × ');
  try {
    let lab = src.labels, shape = src.shape, flow = null, numbered = '', name = src.name ?? src.file.name, key = src.key ?? `${src.file.name}|${src.file.size}|${src.file.lastModified}`;
    if (!lab) {
      status('Reading labels…');
      if (/\.npy$/i.test(name)) ({ labels: lab, shape, flow } = await readNpy(src.file)); else if (!isTiffName(name)) throw new Error(/\.png$/i.test(name) ? 'a PNG holds one slice only. Save the labels as a 3D TIFF, or open the Cellpose _seg.npy.' : 'cell labels must be a TIFF (.tif), a Cellpose _seg.npy or a numpy .npy file.');
      else { const im = await openTiff({ file: src.file }), [T, C, Z, Y, X] = im.levels[0].shape; shape = [T * C * Z, Y, X];
      if (!/int/.test(im.levels[0].dtype) && !/float/.test(im.levels[0].dtype)) throw new Error('its values are not whole numbers.');
      if (Math.max(T, C, Z) !== T * C * Z) throw new Error(`it has ${C} channels, ${T} time points and ${Z} slices. Save the labels alone, as one 3D stack.`);
      const parts = []; for (let t = 0; t < T; t++) for (let c = 0; c < C; c++) parts.push(await im.loadChannel(0, c, t)); // some programs save slices as time points or channels
      if (parts.length === 1) lab = parts[0]; else { lab = new parts[0].constructor(parts.length * parts[0].length); parts.forEach((p, k) => lab.set(p, k * p.length)); }
      }
      const real = /Float/.test(lab.constructor.name); let one = 0, many = false; for (let i = 0; i < lab.length; i++) { const q = lab[i]; if (q < 0 || (real && q !== Math.floor(q))) throw new Error('its values are not whole numbers from 0 up, so it is an image and not cell labels.'); if (q && q !== one) { if (one) many = true; else one = q; } }
      if (one && !many) { const m = numberPieces(lab, shape); if (m.n > 1 || one === 255) { lab = m.labels; numbered = `Every cell in this file had the same value (${one}), so its ${m.n.toLocaleString()} separate piece${m.n === 1 ? ' was' : 's were'} numbered here. Cells that touch are still one piece: check for merged cells.${m.specks ? ` ${m.specks.toLocaleString()} speck${m.specks === 1 ? '' : 's'} under 1% of the usual size left out.` : ''}`; } }
    }
    if (id !== S.loadId) return; const L = S.img.levels.findIndex((_, k) => levelGeometry(S.img, k).shape.join() === shape.join());
    if (L < 0) throw new Error(sizeHint(shape, levelGeometry(S.img, 0).shape, xyz));
    if (L !== S.L) { await loadLevel(L); if (id !== S.loadId) return; if (S.L !== L) { status(''); return; } }
    seg.loadLabels(lab, { name, key: `${S.fileKey}|${S.t}|${key}`, flow, numbered }); showTab('objects'); if (numbered) toast(numbered, 12000);
  } catch (e) { fail('use the labels', src.name ?? src.file.name, e); }
}
const OTHER = /\.(czi|lif|nd2|oib|oif|lsm|ims|vsi|h5|hdf5|npz|mrc|nii|png|jpe?g)$/i;
function openFiles(files, both = false) { // an image, a label file for the open image, or both together
  const lab = files.length > 1 ? files.find((f) => looksLikeLabels(f.name)) : null, img = files.find((f) => f !== lab);
  if (files.length > 1 && !lab) toast(`Opening ${img.name}. To open cell labels with it, put “mask” or “label” in their file name, or use File › Open Cell Labels.`, 7000);
  if (files.length === 1 && S.geo && looksLikeLabels(img.name)) return openLabels({ file: img });
  if (/\.npy$/i.test(img.name)) return fail('open', img.name, new Error(files.length > 1 ? 'only one of the files can be cell labels. Drop the image and one label file.' : 'these are cell labels. Drop the image and this file together, or open the image first.'));
  const other = OTHER.exec(img.name)?.[1].toLowerCase(); if (other) return fail('open', img.name, new Error(/png|jpe?g/.test(other) ? 'it holds one flat picture. Open a 3D stack: TIFF or OME-Zarr.' : `${other.toUpperCase()} files cannot be opened directly. Open it in Fiji, choose File › Save As › Tiff, and open that.`));
  if (both && files.length === 1) { toast('Image opened without labels. Next, press “Open cell labels…” on the right and choose the _seg.npy or label TIFF.', 9000); showTab('objects'); }
  openSource(fromFileAny(img), lab ? { labels: { file: lab } } : {});
}
function openPractice() { const p = practice(); openSource({ image: p.image }, { labels: { labels: p.labels, shape: p.shape, name: 'practice labels', key: 'practice2' } }); return p; }

// ---------- UI ----------
function buildInfo() {
  const { img, geo } = S, lv = img.levels[S.L], known = img.unitKnown;
  $('dsName').textContent = img.name;
  const ext = geo.shape.map((n, i) => n * geo.voxel[i]);
  const rows = [
    ['Format', img.format || `OME-NGFF v${img.version}`],
    ['Full size', `${img.levels[0].shape.join(' × ')} (${img.axes.map((a) => a.name).join(', ')})`],
    ['Type', lv.dtype],
    ['Voxel', `${geo.voxel.slice().reverse().map((v) => fmtUm(v, known)).join(' × ')} (x, y, z)${S.L ? ` · full res ${levelGeometry(img, 0).voxel.slice().reverse().map((v) => fmtUm(v, known)).join(' × ')}` : ''}`],
    ['Extent', `${ext.slice().reverse().map((v) => fmtUm(v, known)).join(' × ')}`],
    ['Shown', `level ${S.L} of ${img.levels.length - 1} · ${geo.shape.slice().reverse().join(' × ')} voxels`],
  ];
  if (!known) rows.push(['Units', 'not given in the metadata']);
  $('dsInfo').innerHTML = rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('');
  // voxel size override: files without a pixel size (or with a wrong one) make every measurement and the 3D shape wrong
  const v0 = levelGeometry(img, 0).voxel.slice().reverse(), box = $('voxEdit');
  const zWarn = known && img.zUnknown && !img.voxelSetByUser;
  box.classList.toggle('warn', !known || zWarn);
  box.innerHTML = `<summary>${!known ? '⚠ No voxel size in this file: set it (µm)' : zWarn ? '⚠ No z step in this file (assumed equal to x): check it' : 'Correct the voxel size'}</summary>
    <div class="row">${['x', 'y', 'z'].map((k, i) => `<label>${k} <input type="number" min="0" step="any" id="vox_${k}" value="${known ? +v0[i].toPrecision(4) : ''}" placeholder="µm"></label>`).join('')}
    <button id="voxApply">Apply</button></div><p class="dim">Pixel size in x and y, and the step between slices in z, in micrometres. Find them in the microscope's acquisition settings.</p>`;
  if (!known || zWarn) box.open = true;
  $('sbWarn').classList.toggle('hidden', known && !zWarn); $('sbWarn').textContent = !known ? '⚠ No voxel size: measurements in pixels · Set…' : '⚠ z step not in file (assumed = x) · Check…';
  $('voxApply').onclick = () => {
    const want = ['z', 'y', 'x'].map((k) => +$(`vox_${k}`).value);
    if (want.some((w) => !(w > 0))) { toast('Enter all three sizes in µm'); return; }
    const fixing = backToFix || seg.fix.E.on, cells = seg.keepLabels(); backToFix = false;
    S.setVoxel(want).then(() => { if (cells) seg.loadLabels(cells.labels, { ...cells.opts, start: fixing }); }).then(() => toast('Voxel size applied: measurements and segmentation now use µm')).catch((err) => toast(err.message));
  };
}
/** The voxel size the user gave, in µm (z, y, x), instead of the one in the file; reads the image again. Saved with the fixer's progress. */
S.setVoxel = (want) => {
  const img = S.img, cur = levelGeometry(img, 0).voxel, r = want.map((w, i) => w / cur[i]);
  for (const lv of img.levels) ['z', 'y', 'x'].forEach((k, i) => { const j = img.idx[k]; if (j != null) { lv.scale[j] *= r[i]; lv.trans[j] *= r[i]; } });
  img.unitKnown = true; img.voxelSetByUser = want; return loadLevel(S.L);
};
function buildLevelSelect() {
  const img = S.img;
  $('levelSel').innerHTML = img.levels.map((lv, L) => {
    const g = levelGeometry(img, L), n = g.shape.reduce((a, b) => a * b, 1), mb = (n * (bytesPer(lv.dtype) + 1) * Math.min(img.nC, MAXC));
    return `<option value="${L}" ${n > HARD_MAX ? 'disabled' : ''}>${L}: ${g.shape.slice().reverse().join('×')} · ${fmtMB(mb)}${n > HARD_MAX ? ' (too big)' : ''}</option>`;
  }).join('');
}
$('levelSel').onchange = (e) => loadLevel(+e.target.value).catch((err) => toast(err.message));
function buildTime() {
  $('timeRow').classList.toggle('hidden', S.img.nT <= 1);
  $('timeSl').max = S.img.nT - 1; $('timeSl').value = 0; $('timeLab').textContent = `0 / ${S.img.nT - 1}`;
}
let timeT = 0;
$('timeSl').oninput = (e) => { $('timeLab').textContent = `${e.target.value} / ${S.img.nT - 1}`; clearTimeout(timeT); timeT = setTimeout(() => { S.t = +e.target.value; loadLevel(S.L).catch((err) => toast(err.message)); }, 300); };

const EYE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z"/><circle cx="12" cy="12" r="3"/></svg>';
// Layers, as in napari: one row per channel (and one for reconstructed objects); the selected layer shows its controls
function buildChannels() { // the rows are made anew each time, so the keyboard focus is put back on the same button
  const f = document.activeElement, at = f?.closest('#chanList .layer') && f.matches('.eye, .lname') ? [[...$('chanList').children].indexOf(f.closest('.layer')), f.matches('.eye') ? '.eye' : '.lname'] : null;
  drawChannels(); if (at) $('chanList').children[at[0]]?.querySelector(at[1])?.focus();
}
function drawChannels() {
  const el = $('chanList'); el.innerHTML = '';
  const live = S.chans.slice(0, MAXC).map((ch, c) => [ch, c]).filter(([ch]) => ch.raw);
  if (S.selLayer == null || (S.selLayer !== 'obj' && !S.chans[S.selLayer]?.raw)) S.selLayer = live[0]?.[1] ?? null;
  if (S.selLayer === 'obj' && !seg.G.res) S.selLayer = live[0]?.[1] ?? null;
  const row = (sel, inner) => { const d = document.createElement('div'); d.className = 'layer' + (sel ? ' sel' : ''); d.innerHTML = inner; el.append(d); return d; };
  if (seg.G.res) { // labels layer (on top, as in napari)
    const sel = S.selLayer === 'obj', on = $('segShow').checked;
    const d = row(sel, `<div class="lrow"><button class="eye ${on ? '' : 'off'}" title="Show surfaces" aria-pressed="${on}">${EYE}</button><span class="swatch" style="background:conic-gradient(#e6a 0 25%,#6be 0 50%,#ad6 0 75%,#fc6 0)"></span><button class="lname" aria-pressed="${sel}">Objects</button><span class="lkind">labels · ${seg.G.res.objs.length}</span></div>
      ${sel && !seg.fix.E.on ? `<div class="lctl"><label class="row">Opacity <input type="range" class="op" min="0.2" max="1" step="0.05" value="${$('segOp').value}"/></label><div class="lfoot"><span class="grow dim">Table and exports in Objects</span><button class="tbl">Open</button></div></div>` : ''}`);
    d.querySelector('.eye').onclick = (e) => { e.stopPropagation(); $('segShow').click(); buildChannels(); };
    d.querySelector('.lrow').onclick = () => { S.selLayer = 'obj'; buildChannels(); };
    if (sel && !seg.fix.E.on) { d.querySelector('.op').oninput = (e) => { $('segOp').value = e.target.value; $('segOp').dispatchEvent(new Event('input')); }; d.querySelector('.tbl').onclick = () => showTab('objects'); }
  }
  for (const [ch, c] of live) {
    const sel = S.selLayer === c, { min, max } = ch.st, step = ch.raw instanceof Float32Array || ch.raw instanceof Float64Array ? (max - min) / 1000 || 0.001 : 1;
    const d = row(sel, `<div class="lrow"><button class="eye ${ch.on ? '' : 'off'}" title="Show" aria-label="Show ${esc(ch.label)}" aria-pressed="${!!ch.on}">${EYE}</button><input type="color" class="swatch" value="${ch.color}" title="Colour" aria-label="Colour of ${esc(ch.label)}"/><button class="lname" aria-pressed="${sel}">${esc(ch.label)}</button><span class="lkind">image</span></div>
      ${sel ? `<div class="lctl"><div class="dim">Contrast limits</div><div class="clim"><input type="number" class="loN" step="any" aria-label="Darkest value shown"/><input type="number" class="hiN" step="any" aria-label="Brightest value shown"/></div>
        <div class="win"><input type="range" class="lo" aria-label="Darkest value shown" min="${min}" max="${max}" step="${step}" value="${ch.win[0]}"/><input type="range" class="hi" aria-label="Brightest value shown" min="${min}" max="${max}" step="${step}" value="${ch.win[1]}"/></div>
        <div class="lfoot"><label class="chk"><input type="checkbox" class="invC" ${ch.invert ? 'checked' : ''}/> Invert</label><span class="grow"></span><button class="auto" title="Contrast limits from the 0.5–99.9 percentiles">Auto</button></div>
        <div class="dim small">Data range ${fmtVal(min)} – ${fmtVal(max)} · ${S.img.levels[S.L].dtype}</div></div>` : ''}`);
    const q = (k) => d.querySelector(k);
    q('.eye').onclick = (e) => { e.stopPropagation(); ch.on = !ch.on; applyAll(); buildChannels(); };
    q('.swatch').onclick = (e) => e.stopPropagation(); q('.swatch').oninput = (e) => { ch.color = e.target.value; applyAll(); };
    q('.lrow').onclick = () => { S.selLayer = c; buildChannels(); };
    if (!sel) continue;
    const lab = () => { q('.loN').value = +(+ch.win[0]).toPrecision(6); q('.hiN').value = +(+ch.win[1]).toPrecision(6); q('.lo').value = ch.win[0]; q('.hi').value = ch.win[1]; };
    q('.invC').onchange = (e) => { ch.invert = e.target.checked; applyAll(); };
    q('.lo').oninput = (e) => { ch.autoWin = false; ch.win[0] = Math.min(+e.target.value, ch.win[1]); lab(); applyAll(); };
    q('.hi').oninput = (e) => { ch.autoWin = false; ch.win[1] = Math.max(+e.target.value, ch.win[0]); lab(); applyAll(); };
    q('.loN').onchange = (e) => { ch.autoWin = false; const v = +e.target.value; if (isFinite(v)) ch.win[0] = Math.min(v, ch.win[1]); lab(); applyAll(); };
    q('.hiN').onchange = (e) => { ch.autoWin = false; const v = +e.target.value; if (isFinite(v)) ch.win[1] = Math.max(v, ch.win[0]); lab(); applyAll(); };
    q('.auto').onclick = () => { ch.win = [ch.st.lo, ch.st.hi]; lab(); applyAll(); };
    lab();
  }
}
const fmtVal = (v) => (Number.isInteger(v) ? String(v) : Math.abs(v) >= 100 ? v.toFixed(1) : v.toPrecision(3));

function prepChannels() { // colour + window in raw and in 8-bit texture units
  S.chans.slice(0, MAXC).forEach((ch) => {
    if (!ch.raw) return;
    const col = new THREE.Color(ch.color); ch.rgb = [col.r, col.g, col.b];
    ch.winRaw = ch.invert ? [ch.win[1], ch.win[0]] : ch.win;
    const [a, b] = ch.norm; ch.winTex = ch.winRaw.map((v) => (v - a) / (b - a));
  });
}
const sliceChans = () => S.chans.slice(0, MAXC).filter((c) => c.raw).map((c) => ({ raw: c.raw, on: c.on, rgb: c.rgb, win: c.winRaw, gamma: S.gamma }));
function applyAll() {
  prepChannels();
  S.chans.slice(0, MAXC).forEach((ch, c) => { if (ch.raw) vol.setChannel(c, { on: ch.on, color: ch.color, win: ch.winTex }); });
  slices.update({ chans: sliceChans() }); seg.fix.refresh();
}

// render settings
function setMode(m) { vol.uniforms.uMode.value = +m; [...$('modeSeg').children].forEach((b) => b.classList.toggle('on', b.dataset.m === String(m))); $('densRow').style.opacity = +m === 1 ? 1 : 0.4; $('densSl').disabled = +m !== 1; }
$('modeSeg').onclick = (e) => { if (e.target.dataset.m != null) setMode(e.target.dataset.m); };
$('densRow').style.opacity = 0.4; $('densSl').disabled = true;
$('gammaSl').oninput = (e) => { S.gamma = +e.target.value; vol.uniforms.uGamma.value = S.gamma; applyAll(); };
$('densSl').oninput = (e) => (vol.uniforms.uDensity.value = +e.target.value);
$('brightSl').oninput = (e) => (vol.uniforms.uBright.value = +e.target.value);
$('qualSl').oninput = (e) => (vol.uniforms.uQuality.value = +e.target.value);
vol.uniforms.uDensity.value = 1.5;
$('crossChk').onchange = (e) => vol.showCross(e.target.checked);

const crop = { min: [0, 0, 0], max: [1, 1, 1] }; // x, y, z
function resetCrop() {
  crop.min = [0, 0, 0]; crop.max = [1, 1, 1]; vol.setCrop(crop.min, crop.max);
  $('cropRows').querySelectorAll('.cropRow').forEach((r) => { const [lo, hi] = r.querySelectorAll('input'); lo.value = 0; hi.value = 1; });
}
function buildCrop() {
  if ($('cropRows').childElementCount) return;
  ['x', 'y', 'z'].forEach((k, i) => {
    const r = document.createElement('div'); r.className = 'cropRow';
    r.innerHTML = `<span>${k}</span><input type="range" min="0" max="1" step="0.005" value="0" aria-label="Crop ${k}, from"/><input type="range" min="0" max="1" step="0.005" value="1" aria-label="Crop ${k}, to"/>`;
    const [lo, hi] = r.querySelectorAll('input');
    lo.oninput = () => { crop.min[i] = Math.min(+lo.value, crop.max[i] - 0.01); vol.setCrop(crop.min, crop.max); };
    hi.oninput = () => { crop.max[i] = Math.max(+hi.value, crop.min[i] + 0.01); vol.setCrop(crop.min, crop.max); };
    $('cropRows').append(r);
  });
}

// Large volumes (precomputed): load a box of the volume. Crop, then load the crop at the finest level that fits.
const fmtRegion = (r) => r.min.map((v, d) => `${['x', 'y', 'z'][d]} ${+v.toFixed(3)}–${+r.max[d].toFixed(3)}`).join(' · ') + ' µm';
function shareUrl() {
  if (!S.url) return;
  let q = '?url=' + encodeURIComponent(S.url);
  if (S.img?.getRegion) { const r = S.img.getRegion(), f = S.img.fullRegion(); if (r.min.some((v, d) => v !== f.min[d] || r.max[d] !== f.max[d])) q += '&region=' + [...r.min, ...r.max].map((v) => +v.toFixed(3)).join(','); }
  if (seg.G.layer?.on) q += '&seg=' + encodeURIComponent(seg.G.layer.url);
  history.replaceState(null, '', q);
}
function buildRegion() {
  const on = !!S.img?.setRegion; $('regionBox').classList.toggle('hidden', !on); if (!on) return;
  const r = S.img.getRegion(), f = S.img.fullRegion(), whole = r.min.every((v, d) => v === f.min[d] && r.max[d] === f.max[d]);
  $('regionTxt').textContent = whole ? 'Whole volume' : fmtRegion(r);
  $('regionAll').disabled = whole;
}
async function loadRegion(r) {
  const img = S.img, id = ++S.loadId; img.setRegion(r);
  S.slicesReady = false; S.prevShape = null; resetCrop(); M.list = []; M.pending = null; M.sel = null; refreshMeasures();
  buildLevelSelect(); buildRegion(); shareUrl();
  try { await loadLevel(chooseLevel(img, BUDGET), id); } catch (e) { console.error(e); status(''); toast('Could not load: ' + e.message, 8000); }
}
$('regionLoad').onclick = () => {
  if (!S.geo) return;
  const g = S.geo, ext = [0, 1, 2].map((d) => g.shape[2 - d] * g.voxel[2 - d]), o = [0, 1, 2].map((d) => g.origin[2 - d]); // x, y, z
  if (crop.min.every((v) => v === 0) && crop.max.every((v) => v === 1)) { toast('Drag the Crop sliders to a smaller box first, then load it.'); return; }
  loadRegion({ min: o.map((v, d) => v + crop.min[d] * ext[d]), max: o.map((v, d) => v + crop.max[d] * ext[d]) });
};
$('regionAll').onclick = () => S.img?.fullRegion && loadRegion(S.img.fullRegion());

function showReadout(p, vals) {
  if (!p) return;
  const { geo, img } = S, known = img.unitKnown;
  const pos = p.map((v, i) => geo.origin[i] + v * geo.voxel[i]);
  const chans = S.chans.slice(0, MAXC).filter((c) => c.raw);
  $('readout').innerHTML = `<div><b>x</b> ${p[2]} <b>y</b> ${p[1]} <b>z</b> ${p[0]} <span class="dim">voxel, level ${S.L}</span></div>
    <div class="dim">${pos.slice().reverse().map((v) => fmtUm(v, known)).join(', ')}</div>
    ${(() => { const s = seg.idAt(p); return s ? `<div>${s.replace(/^segment (\d+)/, 'Segment <span class="segId">$1</span>')}</div>` : ''; })()}
    ${vals.map((v, i) => `<div><i style="background:${chans[i].color}"></i>${esc(chans[i].label)}: <b>${fmtVal(v)}</b></div>`).join('')}`;
  $('sbPos').textContent = `x ${p[2]}  y ${p[1]}  z ${p[0]}  (${pos.slice().reverse().map((v) => fmtUm(v, known)).join(', ')})`;
  $('sbVals').innerHTML = vals.map((v, i) => `<i style="background:${chans[i].color}"></i>${fmtVal(v)}`).join('');
}

// ---------- measuring tools ----------
const M = { tool: 'inspect', list: [], pending: null, sel: null, next: 1, radius: null };
const overlays = createOverlays(vol.mesh);
const COLS = ['#ffd23d', '#3dc8ff', '#ff6a3d', '#b07cff', '#5dff8a', '#ff4f9a'];
const HINTS = {
  inspect: 'Click a slice, or the 3D view (picks the brightest point along the ray), to move the crosshair.',
  point: 'Click a slice or the 3D view to pin a point and record its values.',
  line: 'Click two points to measure their distance and the intensity profile between them. Esc cancels.',
  sphere: 'Click to place a sphere. It reports voxel count, volume and statistics per channel.',
};
const unit = () => (S.img?.unitKnown ? 'µm' : 'units');
const liveChans = () => S.chans.slice(0, MAXC).filter((c) => c.raw);
const fmtN = (v) => (v == null || !isFinite(v) ? '–' : Math.abs(v) >= 1000 || Number.isInteger(v) ? Math.round(v).toLocaleString() : Math.abs(v) >= 10 ? v.toFixed(1) : v.toPrecision(3));
const fmtL = (v) => `${v >= 100 ? v.toFixed(1) : v.toPrecision(3)} ${unit()}`;

function setTool(t) {
  M.tool = t; M.pending = null;
  [...$('toolSeg').children].forEach((b) => b.classList.toggle('on', b.dataset.t === t));
  $('toolHint').textContent = HINTS[t]; $('radRow').classList.toggle('hidden', t !== 'sphere');
  renderer.domElement.style.cursor = t === 'inspect' ? '' : 'crosshair';
  refreshMeasures();
}
$('toolSeg').onclick = (e) => { if (e.target.dataset.t) setTool(e.target.dataset.t); };
function defaultRadius() {
  if (M.radius != null || !S.geo) return;
  const ext = Math.min(...S.geo.shape.map((n, i) => n * S.geo.voxel[i])), r = ext * 0.06, p = 10 ** Math.floor(Math.log10(r));
  M.radius = [1, 2, 5, 10].map((k) => k * p).reduce((a, b) => (Math.abs(b - r) < Math.abs(a - r) ? b : a));
  $('radIn').value = +M.radius.toPrecision(3); $('radUnit').textContent = unit();
}
$('radIn').oninput = (e) => {
  const r = +e.target.value; if (!(r > 0)) return; M.radius = r;
  const m = M.list.find((x) => x.id === M.sel); if (m?.type === 'sphere') { m.r = r; refreshMeasures(); }
};

/** p: voxel [z, y, x] at the level on screen. Returns true if a tool used the click. */
function handlePick(p, from3D) {
  if (!S.geo) return false;
  const A = toUm(S.geo, p);
  if (M.tool === 'inspect') { if (!from3D) seg.pickVoxel(p); if (from3D) { slices.setCross(p); vol.setCross(...p, S.geo.shape); showReadout(p, slices.values(p)); } return false; }
  slices.setCross(p); vol.setCross(...p, S.geo.shape);
  if (M.tool === 'point') addMeasure({ type: 'point', A });
  if (M.tool === 'sphere') addMeasure({ type: 'sphere', A, r: M.radius });
  if (M.tool === 'line') {
    if (!M.pending) { M.pending = { type: 'pending', A, color: COLS[(M.next - 1) % COLS.length] }; refreshMeasures(); toast('Now click the second point', 2000); }
    else { addMeasure({ type: 'line', A: M.pending.A, B: A }); M.pending = null; }
  }
  return true;
}
function addMeasure(m) {
  m.id = M.next++; m.color = COLS[(m.id - 1) % COLS.length]; m.name = `${{ point: 'Point', line: 'Line', sphere: 'Sphere' }[m.type]} ${m.id}`;
  M.list.push(m); M.sel = m.id; refreshMeasures(); showTab('meas');
}
function compute(m) {
  const ch = liveChans(), g = S.geo;
  if (m.type === 'point') m.res = { vals: pointValues(ch, g, m.A) };
  if (m.type === 'line') m.res = lineProfile(ch, g, m.A, m.B);
  if (m.type === 'sphere') m.res = sphereStats(ch, g, m.A, m.r);
}
function refreshMeasures() {
  if (!S.geo) return;
  const g = S.geo, ch = liveChans();
  overlays.clear();
  const marks = [];
  for (const m of [...M.list, ...(M.pending ? [M.pending] : [])]) {
    if (m.type !== 'pending') compute(m);
    const a = toVox(g, m.A), b = m.B && toVox(g, m.B);
    overlays.add({ type: m.type, a, b, r: m.r, color: m.color }, g);
    marks.push({ type: m.type, a, b, r: m.r && g.voxel.map((v) => m.r / v), color: m.color });
  }
  slices.setMarks(marks);
  const list = $('mList');
  if (!M.list.length) list.innerHTML = '<p class="dim">None yet. Pick Point, Line or Sphere above.</p>';
  else list.innerHTML = M.list.map((m) => {
    const r = m.res; let head = '', rows = '';
    if (m.type === 'point') { head = ''; rows = ch.map((c, j) => `<div><i style="background:${c.color}"></i>${esc(c.label)}: <b>${fmtN(r.vals[j])}</b></div>`).join(''); }
    if (m.type === 'line') { head = fmtL(r.length); rows = ch.map((c, j) => { let mx = -Infinity, mn = Infinity, s = 0; for (const v of r.vals[j]) { mx = Math.max(mx, v); mn = Math.min(mn, v); s += v; } return `<div><i style="background:${c.color}"></i>${esc(c.label)}: mean <b>${fmtN(s / r.vals[j].length)}</b> · ${fmtN(mn)}–${fmtN(mx)}</div>`; }).join(''); }
    if (m.type === 'sphere') { head = `r ${fmtL(m.r)} · ${r.n.toLocaleString()} voxels · ${fmtN(r.volume)} ${unit()}³`; rows = ch.map((c, j) => { const s = r.chans[j]; return `<div><i style="background:${c.color}"></i>${esc(c.label)}: mean <b>${fmtN(s.mean)}</b> ± ${fmtN(s.sd)} · max ${fmtN(s.max)} · sum ${fmtN(s.sum)}</div>`; }).join(''); }
    return `<div class="m ${m.id === M.sel ? 'sel' : ''}" data-id="${m.id}"><div class="mTop"><i style="background:${m.color}"></i><b>${m.name}</b> <span class="dim">${head}</span><button class="del" title="Delete">×</button></div><div class="mVals">${rows}</div></div>`;
  }).join('');
  const sel = M.list.find((m) => m.id === M.sel);
  $('profileBox').classList.toggle('hidden', sel?.type !== 'line');
  if (sel?.type === 'line') drawProfile(sel);
  $('mNote').textContent = M.list.length ? `Computed on resolution level ${S.L} (voxel ${g.voxel.slice().reverse().map((v) => +v.toPrecision(3)).join(' × ')} ${unit()}). Lines are sampled by trilinear interpolation; spheres count every voxel whose centre is inside.${S.L ? ' Pick a finer level for more precise numbers.' : ''}` : '';
}
$('mList').onclick = (e) => {
  const row = e.target.closest('.m'); if (!row) return; const id = +row.dataset.id;
  if (e.target.classList.contains('del')) { M.list = M.list.filter((m) => m.id !== id); if (M.sel === id) M.sel = null; refreshMeasures(); return; }
  M.sel = id; const m = M.list.find((x) => x.id === id);
  const p = toVox(S.geo, m.A).map((v, i) => Math.min(S.geo.shape[i] - 1, Math.max(0, Math.round(v)))); slices.setCross(p); vol.setCross(...p, S.geo.shape);
  if (m.type === 'sphere') { M.radius = m.r; $('radIn').value = +m.r.toPrecision(4); }
  refreshMeasures();
};
$('clearBtn').onclick = () => { M.list = []; M.sel = null; M.pending = null; refreshMeasures(); };

function drawProfile(m) {
  const cv = $('profile'), c = cv.getContext('2d'), W = cv.width, H = cv.height, pad = { l: 8, r: 8, t: 10, b: 26 }, r = m.res, ch = liveChans();
  c.clearRect(0, 0, W, H); c.fillStyle = 'rgba(255,255,255,.03)'; c.fillRect(0, 0, W, H);
  c.strokeStyle = 'rgba(255,255,255,.12)'; c.lineWidth = 1; c.beginPath(); c.moveTo(pad.l, H - pad.b); c.lineTo(W - pad.r, H - pad.b); c.stroke();
  const legend = [];
  ch.forEach((cc, j) => {
    const v = r.vals[j]; let mn = Infinity, mx = -Infinity; for (const x of v) { mn = Math.min(mn, x); mx = Math.max(mx, x); }
    const span = mx - mn || 1; c.strokeStyle = cc.color; c.lineWidth = 2.2; c.beginPath();
    for (let k = 0; k < v.length; k++) { const x = pad.l + (k / (v.length - 1)) * (W - pad.l - pad.r), y = H - pad.b - ((v[k] - mn) / span) * (H - pad.t - pad.b); k ? c.lineTo(x, y) : c.moveTo(x, y); }
    c.stroke(); legend.push(`${cc.label} ${fmtN(mn)}–${fmtN(mx)}`);
  });
  c.fillStyle = '#8d978f'; c.font = '20px -apple-system, sans-serif'; c.textBaseline = 'bottom';
  c.textAlign = 'left'; c.fillText('0', pad.l, H - 2); c.textAlign = 'right'; c.fillText(fmtL(r.length), W - pad.r, H - 2); c.textAlign = 'left';
  $('profLab').textContent = `${m.name}: each channel scaled to its own range (${legend.join('; ')})`;
}
$('profile').onmousemove = (e) => {
  const m = M.list.find((x) => x.id === M.sel); if (!m || m.type !== 'line') return;
  const rc = e.target.getBoundingClientRect(), t = Math.min(1, Math.max(0, (e.clientX - rc.left) / rc.width)), k = Math.round(t * (m.res.d.length - 1));
  $('profLab').textContent = `${fmtL(m.res.d[k])} along ${m.name}: ` + liveChans().map((c, j) => `${c.label} ${fmtN(m.res.vals[j][k])}`).join(' · ');
};
$('profile').onmouseleave = () => { const m = M.list.find((x) => x.id === M.sel); if (m) drawProfile(m); };

const fileBase = () => (S.img?.name || 'image').replace(/[^\w.-]+/g, '_');
$('csvBtn').onclick = () => {
  if (!M.list.length) return toast('No measurements yet.');
  const u = unit(), ch = liveChans(), g = S.geo, vx = g.voxel.slice().reverse().map((v) => +v.toPrecision(6)).join('x'), rows = [
    ['dataset', 'level', `voxel_xyz_${u}`, 'id', 'type', 'channel', `x_${u}`, `y_${u}`, `z_${u}`, `x2_${u}`, `y2_${u}`, `z2_${u}`, `length_${u}`, `radius_${u}`, 'n_voxels', `volume_${u}3`, 'value', 'mean', 'sd', 'min', 'max', 'sum']];
  for (const m of M.list) ch.forEach((c, j) => {
    const base = [S.img.name, S.L, vx, m.name, m.type, c.label, m.A[2], m.A[1], m.A[0], m.B?.[2], m.B?.[1], m.B?.[0]];
    if (m.type === 'point') rows.push([...base, null, null, null, null, m.res.vals[j]]);
    if (m.type === 'line') { const v = m.res.vals[j]; let s = 0, mn = Infinity, mx = -Infinity; for (const x of v) { s += x; mn = Math.min(mn, x); mx = Math.max(mx, x); } rows.push([...base, m.res.length, null, null, null, null, s / v.length, null, mn, mx, null]); }
    if (m.type === 'sphere') { const s = m.res.chans[j]; rows.push([...base, null, m.r, m.res.n, m.res.volume, null, s.mean, s.sd, s.min, s.max, s.sum]); }
  });
  download(`${fileBase()}_measurements.csv`, toCSV(rows));
};
$('profCsv').onclick = () => {
  const m = M.list.find((x) => x.id === M.sel); if (m?.type !== 'line') return;
  const u = unit(), ch = liveChans(), rows = [[`distance_${u}`, `x_${u}`, `y_${u}`, `z_${u}`, ...ch.map((c) => c.label)]];
  m.res.d.forEach((d, k) => rows.push([d, m.res.pos[k][2], m.res.pos[k][1], m.res.pos[k][0], ...ch.map((c, j) => m.res.vals[j][k])]));
  download(`${fileBase()}_${m.name.replace(' ', '_')}_profile.csv`, toCSV(rows));
};

// click (not drag) in the 3D view picks a voxel
let downAt = null;
renderer.domElement.addEventListener('pointerdown', (e) => (downAt = [e.clientX, e.clientY]));
renderer.domElement.addEventListener('pointerup', (e) => {
  if (!downAt || !S.geo || Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 4) return;
  const rc = renderer.domElement.getBoundingClientRect(), ndc = new THREE.Vector2(((e.clientX - rc.left) / rc.width) * 2 - 1, -((e.clientY - rc.top) / rc.height) * 2 + 1);
  vol.mesh.updateMatrixWorld();
  if (M.tool === 'inspect' && seg.pick(ndc)) return; // clicked a reconstructed object
  const chans = liveChans().map((c) => ({ raw: c.raw, on: c.on, win: c.winRaw }));
  const p = pick3D({ ndc, camera, mesh: vol.mesh, chans, shape: S.geo.shape, crop, mode: vol.uniforms.uMode.value, density: vol.uniforms.uDensity.value });
  if (p) handlePick(p, true); else if (M.tool !== 'inspect') toast('Nothing visible there. Click on a bright structure.', 2000);
});
addEventListener('keydown', (e) => {
  const mod = e.metaKey || e.ctrlKey;
  if (mod && e.key.toLowerCase() === 'o') { e.preventDefault(); act(e.shiftKey ? 'openFolder' : 'openFile'); return; }
  if (mod && e.key.toLowerCase() === 'l') { e.preventDefault(); act('openUrl'); return; }
  if (e.target.closest?.('input, select, textarea, dialog')) return;
  if (mod || e.altKey) return;
  if (e.key === 'Escape') closeMenus();
  if (e.key === '?') { act('keys'); return; }
  if (S.geo && (e.key === '1' || e.key === '2')) { setMode(+e.key - 1); return; }
  if (S.geo && e.key.toLowerCase() === 'r') { act('reset'); return; }
  if (e.key === 'Escape' && M.pending) { M.pending = null; refreshMeasures(); }
  const t = { i: 'inspect', p: 'point', l: 'line', s: 'sphere' }[e.key.toLowerCase()]; if (t && S.geo) setTool(t);
  if ((e.key === 'Delete' || e.key === 'Backspace') && M.sel) { M.list = M.list.filter((m) => m.id !== M.sel); M.sel = null; refreshMeasures(); }
});
setTool('inspect');

// ---------- sources ----------
const openSample = (s) => { $('urlIn').value = s.url; openSource(fromUrlAny(s.url), { url: s.url, invert: s.invert, mode: s.mode, seg: s.seg }); };
$('helloSamples').innerHTML = '<div class="lab">Sample data (streamed)</div>';
SAMPLES.forEach((s) => {
  const b = document.createElement('button'); b.textContent = s.name; b.onclick = () => { closeMenus(); openSample(s); }; $('sampleMenu').append(b);
  const h = document.createElement('button'); h.textContent = s.name; h.onclick = () => openSample(s); $('helloSamples').append(h);
});
const fromUrlAny = (u) => (isPrecomputedUrl(u) ? { precomputed: u } : isTiffName(u.split('?')[0]) ? { tiff: { url: u } } : storeFromUrl(u));
$('openForm').onsubmit = (e) => { e.preventDefault(); const u = $('urlIn').value.trim(); if (!u) return; $('urlDlg').close(); openSource(fromUrlAny(u), { url: u }); };
$('folderIn').onchange = (e) => {
  const files = [...e.target.files]; if (!files.length) return;
  try { openSource(storeFromFiles(files.map((f) => ({ path: f.webkitRelativePath || f.name, file: f })))); } catch (err) { toast(err.message, 7000); }
  e.target.value = '';
};
const fromFileAny = (f) => (isTiffName(f.name) ? { tiff: { file: f } } : storeFromZipFile(f));
$('ozxIn').onchange = (e) => { const f = [...e.target.files], both = S.wantLabels; S.wantLabels = false; if (f.length) openFiles(f, both); e.target.value = ''; };
$('ozxIn').oncancel = () => (S.wantLabels = false);
$('labIn').onchange = (e) => { const f = e.target.files[0]; if (f && S.geo) openLabels({ file: f }); e.target.value = ''; };

// drag and drop a .zarr folder (or .ozx file) anywhere
addEventListener('dragover', (e) => { e.preventDefault(); $('dropHint').classList.remove('hidden'); });
addEventListener('dragleave', (e) => { if (!e.relatedTarget) $('dropHint').classList.add('hidden'); });
addEventListener('drop', async (e) => {
  e.preventDefault(); $('dropHint').classList.add('hidden');
  const item = [...e.dataTransfer.items].find((i) => i.kind === 'file'); if (!item) return; const dropped = [...e.dataTransfer.files];
  const entry = item.webkitGetAsEntry?.();
  if (entry?.isDirectory) {
    status('Reading folder…');
    const out = [];
    const walk = async (ent, path) => {
      if (ent.isFile) { out.push({ path, file: await new Promise((res, rej) => ent.file(res, rej)) }); return; }
      const rd = ent.createReader(); let batch;
      do { batch = await new Promise((res, rej) => rd.readEntries(res, rej)); for (const c of batch) await walk(c, `${path}/${c.name}`); } while (batch.length);
    };
    try { await walk(entry, entry.name); openSource(storeFromFiles(out)); } catch (err) { status(''); toast(err.message, 7000); }
  } else if (dropped.length) openFiles(dropped);
});

const qs = new URLSearchParams(location.search).get('url');
const qr = new URLSearchParams(location.search).get('region')?.split(',').map(Number);
const region = qr?.length === 6 && qr.every(Number.isFinite) ? { min: qr.slice(0, 3), max: qr.slice(3) } : null;
const qseg = new URLSearchParams(location.search).get('seg');
if (qs) { $('urlIn').value = qs; { const smp = SAMPLES.find((s) => s.url === qs); openSource(fromUrlAny(qs), { url: qs, invert: smp?.invert, mode: smp?.mode, region, seg: qseg || smp?.seg, segOn: !!qseg }); } }
const seg = createSegmenter({ S, vol, slices, scene, camera, controls, $, toast, status, liveChans, sliceChans, unit, fmtN, fileBase, onFix: () => { setTool('inspect'); UI.right = true; $('vright').classList.remove('hidden'); }, onCross: (p) => { slices.setCross(p); vol.setCross(...p, S.geo.shape); showReadout(p, slices.values(p)); },
  onChange: () => { if (seg.G.res) S.selLayer = 'obj'; if (S.geo) buildChannels(); shareUrl(); } });
// ---------- application shell: menus, tabs, panels ----------
const closeMenus = () => document.querySelectorAll('.menu.open').forEach((m) => m.classList.remove('open'));
function syncMenus() {
  const has = { image: !!S.geo, meas: M.list.length > 0, objects: !!seg.G.res, cells: !!seg.G.res && !seg.G.params.imported };
  document.querySelectorAll('.dd [data-need]').forEach((b) => (b.disabled = !has[b.dataset.need]));
  const on = { mode0: vol.uniforms.uMode.value === 0, mode1: vol.uniforms.uMode.value === 1, cross: $('crossChk').checked, surf: $('segShow').checked, left: UI.left, right: UI.right,
    'tool-inspect': M.tool === 'inspect', 'tool-point': M.tool === 'point', 'tool-line': M.tool === 'line', 'tool-sphere': M.tool === 'sphere' };
  document.querySelectorAll('.dd [data-act]').forEach((b) => b.classList.toggle('on', !!on[b.dataset.act]));
}
document.querySelectorAll('.menu > .mtop').forEach((b) => {
  b.onclick = (e) => { e.stopPropagation(); const m = b.parentElement, was = m.classList.contains('open'); closeMenus(); if (!was) { syncMenus(); m.classList.add('open'); } };
  b.onmouseenter = () => { if (document.querySelector('.menu.open') && !b.parentElement.classList.contains('open')) { closeMenus(); syncMenus(); b.parentElement.classList.add('open'); } };
});
addEventListener('pointerdown', (e) => { if (!e.target.closest('.menu')) closeMenus(); });
document.addEventListener('click', (e) => { const b = e.target.closest('[data-act]'); if (b && !b.disabled) { closeMenus(); act(b.dataset.act); } });
document.querySelectorAll('dialog [data-close]').forEach((b) => (b.onclick = () => b.closest('dialog').close()));

function showTab(t) {
  if (!UI.right) { UI.right = true; if (S.geo) $('vright').classList.remove('hidden'); }
  document.querySelectorAll('#rtabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === t));
  document.querySelectorAll('#vright .tab').forEach((d) => d.classList.toggle('hidden', d.dataset.tab !== t));
}
$('rtabs').onclick = (e) => { if (e.target.dataset.tab) showTab(e.target.dataset.tab); };
const click = (id) => $(id).click();
function act(a) {
  if (a === 'openFile') return click('ozxIn');
  if (a === 'openBoth') { S.wantLabels = true; return click('ozxIn'); }
  if (a === 'openFolder') return click('folderIn');
  if (a === 'practice') return void openPractice();
  if (a === 'openLabels') { if (S.geo) click('labIn'); return; }
  if (a === 'fix') { showTab('objects'); return click('fixStart'); }
  if (a === 'openUrl') { $('urlDlg').showModal(); $('urlIn').select(); return; }
  if (a === 'keys') return $(seg.fix.E.on ? 'fixDlg' : 'keysDlg').showModal();
  if (a === 'report') { $('repText').value = reportText(S, seg); $('repDlg').showModal(); $('repSay').focus(); return; }
  if (a === 'repCopy') return void navigator.clipboard.writeText(`${$('repSay').value.trim()}\n\n${$('repText').value}`.trim()).then(() => toast('Copied. Paste it into your reply or an email.'), () => { $('repText').select(); toast('Could not copy by itself: press ⌘C now.'); });
  if (a === 'repGit') return void window.open(reportUrl($('repSay').value, $('repText').value), '_blank', 'noopener');
  if (a === 'about') return $('aboutDlg').showModal();
  if (!S.geo && !['left', 'right'].includes(a)) return;
  if (a === 'expMeas') return click('csvBtn');
  if (a === 'expObj') return click('segCsv');
  if (a === 'expLab') return click('segLab');
  if (a === 'expMesh') return click('segObj');
  if (a === 'shot') { renderer.render(scene, camera); renderer.domElement.toBlob((b) => { const u = URL.createObjectURL(b), l = document.createElement('a'); l.href = u; l.download = `${fileBase()}_3d.png`; l.click(); setTimeout(() => URL.revokeObjectURL(u), 1000); }, 'image/png'); return; }
  if (a === 'mode0' || a === 'mode1') return setMode(+a.slice(4));
  if (a === 'cross') { $('crossChk').click(); return; }
  if (a === 'surf') { $('segShow').click(); buildChannels(); return; }
  if (a === 'left' || a === 'right') { UI[a] = !UI[a]; if (S.geo) $(a === 'left' ? 'vleft' : 'vright').classList.toggle('hidden', !UI[a]); return; }
  if (a === 'reset') { camera.position.set(0.55, 0.35, 1.9); controls.target.set(0, 0, 0); controls.update(); return; }
  if (a.startsWith('tool-')) return setTool(a.slice(5));
  if (a === 'recon') return showTab('objects');
  if (a === 'voxel') { if (seg.fix.E.on) { backToFix = true; seg.fix.stop(); toast('Set the voxel size and press Apply. The cells are then checked again. Your changes are kept.', 7000); } showTab('info'); $('voxEdit').open = true; return; }
}
// the WebXR button lives in the status bar, and only when a headset is available
{ const vb = $('vrBtn'); if (vb) { $('sbVR').append(vb); const chk = () => vb.classList.toggle('hidden', /NOT|ONLY|ALLOWED/i.test(vb.textContent) || vb.style.display === 'none'); new MutationObserver(chk).observe(vb, { childList: true, characterData: true, subtree: true, attributes: true }); chk(); } }

if (new URLSearchParams(location.search).has('practice')) openPractice();

window.__viewer = { openLabels, practice, S, M, vol, slices, camera, controls, renderer, scene, openSource, storeFromUrl, handlePick, setTool, seg };
