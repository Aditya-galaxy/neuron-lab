// Neuron Lab Viewer: open OME-Zarr images (URL, local folder, .ozx) and explore them in 3D, in slices and in VR.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { openImage, storeFromUrl, storeFromFiles, storeFromZipFile, levelGeometry, chooseLevel, loadChannel, stats } from './omezarr.js';
import { createVolume, MAXC } from './volume.js';
import { openTiff, isTiffName } from './tiff.js';
import { createSegmenter } from './segment.js';
import { createSlices } from './slices.js';
import { setupVR } from '../vr.js';
import { toUm, toVox, pointValues, lineProfile, sphereStats, pick3D, createOverlays, toCSV, download } from './measure.js';

const $ = (id) => document.getElementById(id);
const SAMPLES = [
  { name: 'Marmoset neurons · light microscopy', url: 'https://ome-zarr-scivis.s3.us-east-1.amazonaws.com/v0.5/96x2/marmoset_neurons.ome.zarr' },
  { name: 'Neocortical layer 1 axons · light microscopy', url: 'https://ome-zarr-scivis.s3.us-east-1.amazonaws.com/v0.5/96x2/neocortical_layer_1_axons.ome.zarr' },
  { name: 'HeLa cell · FIB-SEM (OpenOrganelle)', url: 'https://janelia-cosem-datasets.s3.amazonaws.com/jrc_hela-2/jrc_hela-2.zarr/recon-1/em/fibsem-uint8', invert: true, mode: 1 },
  { name: 'Carp · CT', url: 'https://ome-zarr-scivis.s3.us-east-1.amazonaws.com/v0.5/96x2/carp.ome.zarr' },
];
const BUDGET = 256 ** 3, HARD_MAX = 640 ** 3;

// ---------- renderer ----------
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); renderer.setSize(innerWidth, innerHeight);
renderer.setClearColor(0x05070a);
$('stage').appendChild(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 0.005, 100);
camera.position.set(0.55, 0.35, 1.9);
const controls = new OrbitControls(camera, renderer.domElement); controls.enableDamping = true; controls.dampingFactor = 0.1;
const vol = createVolume(); scene.add(vol.group); vol.group.visible = false;
const vr = setupVR(renderer, { current: () => ({ scene, camera, target: controls.target, unitsPerMetre: 0.6, level: 'volume' }), onScale() {} });
const clock = new THREE.Clock();
renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.1);
  if (renderer.xr.isPresenting) vr.render(scene, dt); else { controls.update(); renderer.render(scene, camera); }
});
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });

// ---------- state ----------
const S = { img: null, L: 0, t: 0, geo: null, chans: [], gamma: 1, loadId: 0 };
const slices = createSlices($('slices'), { onCross: (p) => vol.setCross(...p, S.geo.shape), onHover: showReadout, onPick: (p) => handlePick(p, false) });

function toast(msg, ms = 4000) { const t = $('toast'); t.textContent = msg; t.classList.remove('hidden'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.add('hidden'), ms); }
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
    const img = await (src.tiff ? openTiff : openImage)(src.tiff || src, (b) => { bytes += b; if (id === S.loadId && S.statusBase) status(`${S.statusBase} · ${fmtMB(bytes)}`); });
    if (id !== S.loadId) return;
    S.img = img; S.t = 0; S.invert = !!opts.invert;
    setMode(opts.mode ?? 0);
    // forget everything about the previous dataset
    S.slicesReady = false; S.prevShape = null; resetCrop(); M.list = []; M.pending = null; M.sel = null;
    $('readout').innerHTML = '<span class="dim">Hover a slice to read values. Click to move the crosshair; scroll to step through slices.</span>';
    S.chans = img.channels.map((c) => ({ ...c, on: c.visible, raw: null }));
    buildLevelSelect(); buildTime();
    const target = chooseLevel(img, BUDGET), coarse = img.levels.length - 1;
    if (target !== coarse) await loadLevel(coarse, id, () => (bytes = 0), true); // quick preview first
    await loadLevel(target, id, () => (bytes = 0));
    if (opts.url) history.replaceState(null, '', '?url=' + encodeURIComponent(opts.url));
  } catch (e) {
    if (id !== S.loadId) return;
    console.error(e); status(''); toast('Could not open: ' + e.message, 8000);
    if (!S.img) $('hello').classList.remove('hidden');
  }
}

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
    if (!ch.win || ch.level == null) { // first load: omero window if given, else robust percentiles
      // robust percentiles; a metadata window is kept only if it isn't much narrower (narrow windows saturate MIP)
      const auto = [st.lo, st.hi];
      ch.win = ch.window && ch.window[1] - ch.window[0] >= 0.6 * (auto[1] - auto[0]) ? [Math.max(ch.window[0], st.min), Math.min(ch.window[1], st.max)] : auto;
      if (!(ch.win[1] > ch.win[0])) ch.win = [st.min, st.max];
      ch.invert = S.invert;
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
  $('vleft').classList.remove('hidden'); $('vright').classList.remove('hidden');
  S.statusBase = preview ? S.statusBase : ''; status(preview ? 'Preview shown · loading full resolution…' : '');
}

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
  $('dsInfo').innerHTML = rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');
  // voxel size override: files without a pixel size (or with a wrong one) make every measurement and the 3D shape wrong
  const v0 = levelGeometry(img, 0).voxel.slice().reverse(), box = $('voxEdit');
  const zWarn = known && img.zUnknown && !img.voxelSetByUser;
  box.classList.toggle('warn', !known || zWarn);
  box.innerHTML = `<summary>${!known ? '⚠ No voxel size in this file: set it (µm)' : zWarn ? '⚠ No z step in this file (assumed equal to x): check it' : 'Correct the voxel size'}</summary>
    <div class="row">${['x', 'y', 'z'].map((k, i) => `<label>${k} <input type="number" min="0" step="any" id="vox_${k}" value="${known ? +v0[i].toPrecision(4) : ''}" placeholder="µm"></label>`).join('')}
    <button id="voxApply">Apply</button></div><p class="dim">Pixel size in x and y, and the step between slices in z, in micrometres. Find them in the microscope's acquisition settings.</p>`;
  if (!known || zWarn) box.open = true;
  $('voxApply').onclick = () => {
    const want = ['z', 'y', 'x'].map((k) => +$(`vox_${k}`).value);
    if (want.some((w) => !(w > 0))) { toast('Enter all three sizes in µm'); return; }
    const cur = levelGeometry(img, 0).voxel, r = want.map((w, i) => w / cur[i]);
    for (const lv of img.levels) ['z', 'y', 'x'].forEach((k, i) => { const j = img.idx[k]; if (j != null) { lv.scale[j] *= r[i]; lv.trans[j] *= r[i]; } });
    img.unitKnown = true; img.voxelSetByUser = true;
    loadLevel(S.L).then(() => toast('Voxel size applied: measurements and segmentation now use µm')).catch((err) => toast(err.message));
  };
}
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

function buildChannels() {
  const el = $('chanList'); el.innerHTML = '';
  S.chans.slice(0, MAXC).forEach((ch, c) => {
    if (!ch.raw) return;
    const { min, max } = ch.st, step = ch.raw instanceof Float32Array || ch.raw instanceof Float64Array ? (max - min) / 1000 || 0.001 : 1;
    const d = document.createElement('div'); d.className = 'chan';
    d.innerHTML = `<div class="chHead"><input type="checkbox" ${ch.on ? 'checked' : ''} class="on" title="Show"/><input type="color" value="${ch.color}" class="col" title="Colour"/>
      <span class="chName">${ch.label}</span><button class="auto" title="Reset contrast to the 0.5–99.9% range">Auto</button></div>
      <div class="win"><input type="range" class="lo" min="${min}" max="${max}" step="${step}" value="${ch.win[0]}"/><input type="range" class="hi" min="${min}" max="${max}" step="${step}" value="${ch.win[1]}"/></div>
      <div class="winLab"><span class="loL"></span><label class="inv"><input type="checkbox" class="invC" ${ch.invert ? 'checked' : ''}/> invert</label><span class="hiL"></span></div>`;
    const q = (s) => d.querySelector(s), lab = () => { q('.loL').textContent = fmtVal(ch.win[0]); q('.hiL').textContent = fmtVal(ch.win[1]); };
    q('.on').onchange = (e) => { ch.on = e.target.checked; applyAll(); };
    q('.col').oninput = (e) => { ch.color = e.target.value; applyAll(); };
    q('.invC').onchange = (e) => { ch.invert = e.target.checked; applyAll(); };
    q('.lo').oninput = (e) => { ch.win[0] = Math.min(+e.target.value, ch.win[1]); lab(); applyAll(); };
    q('.hi').oninput = (e) => { ch.win[1] = Math.max(+e.target.value, ch.win[0]); lab(); applyAll(); };
    q('.auto').onclick = () => { ch.win = [ch.st.lo, ch.st.hi]; q('.lo').value = ch.win[0]; q('.hi').value = ch.win[1]; lab(); applyAll(); };
    lab(); el.append(d);
  });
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
  slices.update({ chans: sliceChans() });
}

// render settings
function setMode(m) { vol.uniforms.uMode.value = +m; [...$('modeSeg').children].forEach((b) => b.classList.toggle('on', b.dataset.m === String(m))); $('densRow').style.opacity = +m === 1 ? 1 : 0.4; }
$('modeSeg').onclick = (e) => { if (e.target.dataset.m != null) setMode(e.target.dataset.m); };
$('densRow').style.opacity = 0.4;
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
    r.innerHTML = `<span>${k}</span><input type="range" min="0" max="1" step="0.005" value="0"/><input type="range" min="0" max="1" step="0.005" value="1"/>`;
    const [lo, hi] = r.querySelectorAll('input');
    lo.oninput = () => { crop.min[i] = Math.min(+lo.value, crop.max[i] - 0.01); vol.setCrop(crop.min, crop.max); };
    hi.oninput = () => { crop.max[i] = Math.max(+hi.value, crop.min[i] + 0.01); vol.setCrop(crop.min, crop.max); };
    $('cropRows').append(r);
  });
}

function showReadout(p, vals) {
  if (!p) return;
  const { geo, img } = S, known = img.unitKnown;
  const pos = p.map((v, i) => geo.origin[i] + v * geo.voxel[i]);
  const chans = S.chans.slice(0, MAXC).filter((c) => c.raw);
  $('readout').innerHTML = `<div><b>x</b> ${p[2]} <b>y</b> ${p[1]} <b>z</b> ${p[0]} <span class="dim">voxel, level ${S.L}</span></div>
    <div class="dim">${pos.slice().reverse().map((v) => fmtUm(v, known)).join(', ')}</div>
    ${vals.map((v, i) => `<div><i style="background:${chans[i].color}"></i>${chans[i].label}: <b>${fmtVal(v)}</b></div>`).join('')}`;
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
  if (M.tool === 'inspect') { if (from3D) { slices.setCross(p); vol.setCross(...p, S.geo.shape); showReadout(p, slices.values(p)); } return false; }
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
  M.list.push(m); M.sel = m.id; refreshMeasures();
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
    if (m.type === 'point') { head = ''; rows = ch.map((c, j) => `<div><i style="background:${c.color}"></i>${c.label}: <b>${fmtN(r.vals[j])}</b></div>`).join(''); }
    if (m.type === 'line') { head = fmtL(r.length); rows = ch.map((c, j) => { let mx = -Infinity, mn = Infinity, s = 0; for (const v of r.vals[j]) { mx = Math.max(mx, v); mn = Math.min(mn, v); s += v; } return `<div><i style="background:${c.color}"></i>${c.label}: mean <b>${fmtN(s / r.vals[j].length)}</b> · ${fmtN(mn)}–${fmtN(mx)}</div>`; }).join(''); }
    if (m.type === 'sphere') { head = `r ${fmtL(m.r)} · ${r.n.toLocaleString()} voxels · ${fmtN(r.volume)} ${unit()}³`; rows = ch.map((c, j) => { const s = r.chans[j]; return `<div><i style="background:${c.color}"></i>${c.label}: mean <b>${fmtN(s.mean)}</b> ± ${fmtN(s.sd)} · max ${fmtN(s.max)} · sum ${fmtN(s.sum)}</div>`; }).join(''); }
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
  const ndc = new THREE.Vector2((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
  vol.mesh.updateMatrixWorld();
  if (M.tool === 'inspect' && seg.pick(ndc)) return; // clicked a reconstructed object
  const chans = liveChans().map((c) => ({ raw: c.raw, on: c.on, win: c.winRaw }));
  const p = pick3D({ ndc, camera, mesh: vol.mesh, chans, shape: S.geo.shape, crop, mode: vol.uniforms.uMode.value, density: vol.uniforms.uDensity.value });
  if (p) handlePick(p, true); else if (M.tool !== 'inspect') toast('Nothing visible there. Click on a bright structure.', 2000);
});
addEventListener('keydown', (e) => {
  if (e.target.closest?.('input, select, textarea')) return;
  if (e.key === 'Escape' && M.pending) { M.pending = null; refreshMeasures(); }
  const t = { i: 'inspect', p: 'point', l: 'line', s: 'sphere' }[e.key.toLowerCase()]; if (t && S.geo) setTool(t);
  if ((e.key === 'Delete' || e.key === 'Backspace') && M.sel) { M.list = M.list.filter((m) => m.id !== M.sel); M.sel = null; refreshMeasures(); }
});
setTool('inspect');

// ---------- sources ----------
SAMPLES.forEach((s, i) => $('samples').insertAdjacentHTML('beforeend', `<option value="${i}">${s.name}</option>`));
$('samples').onchange = (e) => { const s = SAMPLES[+e.target.value]; e.target.value = ''; if (!s) return; $('urlIn').value = s.url; openSource(storeFromUrl(s.url), { url: s.url, invert: s.invert, mode: s.mode }); };
const fromUrlAny = (u) => (isTiffName(u.split('?')[0]) ? { tiff: { url: u } } : storeFromUrl(u));
$('openForm').onsubmit = (e) => { e.preventDefault(); const u = $('urlIn').value.trim(); if (u) openSource(fromUrlAny(u), { url: u }); };
$('folderBtn').onclick = () => $('folderIn').click();
$('ozxBtn').onclick = () => $('ozxIn').click();
$('folderIn').onchange = (e) => {
  const files = [...e.target.files]; if (!files.length) return;
  try { openSource(storeFromFiles(files.map((f) => ({ path: f.webkitRelativePath || f.name, file: f })))); } catch (err) { toast(err.message, 7000); }
  e.target.value = '';
};
const fromFileAny = (f) => (isTiffName(f.name) ? { tiff: { file: f } } : storeFromZipFile(f));
$('ozxIn').onchange = (e) => { const f = e.target.files[0]; if (f) openSource(fromFileAny(f)); e.target.value = ''; };

// drag and drop a .zarr folder (or .ozx file) anywhere
addEventListener('dragover', (e) => { e.preventDefault(); $('dropHint').classList.remove('hidden'); });
addEventListener('dragleave', (e) => { if (!e.relatedTarget) $('dropHint').classList.add('hidden'); });
addEventListener('drop', async (e) => {
  e.preventDefault(); $('dropHint').classList.add('hidden');
  const item = [...e.dataTransfer.items].find((i) => i.kind === 'file'); if (!item) return;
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
  } else { const f = item.getAsFile(); if (f) openSource(fromFileAny(f)); }
});

const qs = new URLSearchParams(location.search).get('url');
if (qs) { $('urlIn').value = qs; { const smp = SAMPLES.find((s) => s.url === qs); openSource(fromUrlAny(qs), { url: qs, invert: smp?.invert, mode: smp?.mode }); } }
const seg = createSegmenter({ S, vol, slices, scene, camera, $, toast, status, liveChans, unit, fmtN, fileBase, onCross: (p) => { slices.setCross(p); vol.setCross(...p, S.geo.shape); showReadout(p, slices.values(p)); } });
window.__viewer = { S, M, vol, slices, camera, controls, renderer, scene, openSource, storeFromUrl, handlePick, setTool, seg };
