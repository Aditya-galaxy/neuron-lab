// Neuron Lab Viewer: open OME-Zarr images (URL, local folder, .ozx) and explore them in 3D, in slices and in VR.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { openImage, storeFromUrl, storeFromFiles, storeFromZipFile, levelGeometry, chooseLevel, loadChannel, stats } from './omezarr.js';
import { createVolume, MAXC } from './volume.js';
import { createSlices } from './slices.js';
import { setupVR } from '../vr.js';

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
const slices = createSlices($('slices'), { onCross: (p) => vol.setCross(...p, S.geo.shape), onHover: showReadout });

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
    const img = await openImage(src, (b) => { bytes += b; if (id === S.loadId && S.statusBase) status(`${S.statusBase} · ${fmtMB(bytes)}`); });
    if (id !== S.loadId) return;
    S.img = img; S.t = 0; S.invert = !!opts.invert;
    setMode(opts.mode ?? 0);
    // forget everything about the previous dataset
    S.slicesReady = false; S.prevShape = null; resetCrop();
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
  buildInfo(); buildChannels(); buildCrop(); applyAll();
  $('vleft').classList.remove('hidden'); $('vright').classList.remove('hidden');
  S.statusBase = preview ? S.statusBase : ''; status(preview ? 'Preview shown · loading full resolution…' : '');
}

// ---------- UI ----------
function buildInfo() {
  const { img, geo } = S, lv = img.levels[S.L], known = img.unitKnown;
  $('dsName').textContent = img.name;
  const ext = geo.shape.map((n, i) => n * geo.voxel[i]);
  const rows = [
    ['Format', `OME-NGFF v${img.version}`],
    ['Full size', `${img.levels[0].shape.join(' × ')} (${img.axes.map((a) => a.name).join(', ')})`],
    ['Type', lv.dtype],
    ['Voxel', `${geo.voxel.slice().reverse().map((v) => fmtUm(v, known)).join(' × ')} (x, y, z)${S.L ? ` · full res ${levelGeometry(img, 0).voxel.slice().reverse().map((v) => fmtUm(v, known)).join(' × ')}` : ''}`],
    ['Extent', `${ext.slice().reverse().map((v) => fmtUm(v, known)).join(' × ')}`],
    ['Shown', `level ${S.L} of ${img.levels.length - 1} · ${geo.shape.slice().reverse().join(' × ')} voxels`],
  ];
  if (!known) rows.push(['Units', 'not given in the metadata']);
  $('dsInfo').innerHTML = rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');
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

// ---------- sources ----------
SAMPLES.forEach((s, i) => $('samples').insertAdjacentHTML('beforeend', `<option value="${i}">${s.name}</option>`));
$('samples').onchange = (e) => { const s = SAMPLES[+e.target.value]; e.target.value = ''; if (!s) return; $('urlIn').value = s.url; openSource(storeFromUrl(s.url), { url: s.url, invert: s.invert, mode: s.mode }); };
$('openForm').onsubmit = (e) => { e.preventDefault(); const u = $('urlIn').value.trim(); if (u) openSource(storeFromUrl(u), { url: u }); };
$('folderBtn').onclick = () => $('folderIn').click();
$('ozxBtn').onclick = () => $('ozxIn').click();
$('folderIn').onchange = (e) => {
  const files = [...e.target.files]; if (!files.length) return;
  try { openSource(storeFromFiles(files.map((f) => ({ path: f.webkitRelativePath || f.name, file: f })))); } catch (err) { toast(err.message, 7000); }
  e.target.value = '';
};
$('ozxIn').onchange = (e) => { const f = e.target.files[0]; if (f) openSource(storeFromZipFile(f)); e.target.value = ''; };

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
  } else { const f = item.getAsFile(); if (f) openSource(storeFromZipFile(f)); }
});

const qs = new URLSearchParams(location.search).get('url');
if (qs) { $('urlIn').value = qs; { const smp = SAMPLES.find((s) => s.url === qs); openSource(storeFromUrl(qs), { url: qs, invert: smp?.invert, mode: smp?.mode }); } }
window.__viewer = { S, vol, slices, camera, controls, openSource, storeFromUrl };
