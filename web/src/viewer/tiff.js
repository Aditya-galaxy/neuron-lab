// TIFF stacks (plain multi-page, ImageJ hyperstacks, OME-TIFF, BigTIFF) read in the browser with geotiff.js.
// The result looks like an opened OME-Zarr image (same fields openImage returns), so the rest of the viewer works
// unchanged. Coarser resolution levels are made on demand by averaging 2×2(×2) blocks of the full-resolution data.
import { fromBlob, fromUrl } from 'geotiff';

const UNIT_UM = { micron: 1, microns: 1, um: 1, 'µm': 1, 'μm': 1, 'µm': 1, micrometer: 1, nm: 1e-3, nanometer: 1e-3, mm: 1e3, millimeter: 1e3,
  cm: 1e4, centimeter: 1e4, m: 1e6, meter: 1e6, 'Å': 1e-4, angstrom: 1e-4, pixel: null, pixels: null, '': null };
const COLORS = ['#00ff66', '#ff2fd0', '#00c8ff', '#ffb000', '#ff3b3b', '#ffffff'];
const RGB = ['#ff3b3b', '#00ff66', '#3b7bff', '#ffffff'];
const rat = (v) => (v == null ? null : Array.isArray(v) || ArrayBuffer.isView(v) ? (v.length >= 2 && v[1] ? v[0] / v[1] : v[0]) : +v);

export const isTiffName = (name) => /\.(ome\.)?tiff?$|\.btf$|\.tf8$/i.test(name || '');

/** src: { file } or { url } */
export async function openTiff(src, onBytes = () => {}) {
  const tiff = src.file ? await fromBlob(src.file) : await fromUrl(src.url, { allowFullFile: false });
  const name = (src.file?.name || src.url.split('/').pop() || 'image').replace(/\.(ome\.)?tiff?$/i, '');
  const n = await tiff.getImageCount();
  const first = await tiff.getImage(0), fd = first.fileDirectory;
  const W = first.getWidth(), H = first.getHeight(), spp = first.getSamplesPerPixel();
  const desc = String(fd.ImageDescription || '');
  let Z = n, C = 1, T = 1, order = 'XYZCT', vx = null, vy = null, vz = null, chMeta = [], format = 'TIFF', samplesAsChannels = false, zUnknown = false;

  if (/<OME[\s>]/.test(desc)) { // OME-TIFF: dimensions, order, physical sizes and channel names from the OME-XML
    format = 'OME-TIFF';
    const xml = new DOMParser().parseFromString(desc, 'application/xml'), px = xml.getElementsByTagNameNS('*', 'Pixels')[0];
    if (px) {
      const a = (k) => px.getAttribute(k);
      Z = +a('SizeZ') || 1; C = +a('SizeC') || 1; T = +a('SizeT') || 1; order = a('DimensionOrder') || order;
      const sz = (k) => { const v = +a(`PhysicalSize${k}`); if (!(v > 0)) return null; const u = a(`PhysicalSize${k}Unit`) || 'µm'; const f = UNIT_UM[u] ?? UNIT_UM[u.toLowerCase()]; return f == null ? null : v * f; };
      vx = sz('X'); vy = sz('Y'); vz = sz('Z');
      chMeta = [...px.getElementsByTagNameNS('*', 'Channel')].map((c) => {
        const col = c.getAttribute('Color'); let hex = null;
        if (col != null) { const v = (+col) >>> 0; hex = '#' + [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255].map((x) => x.toString(16).padStart(2, '0')).join(''); if (hex === '#ffffff' || hex === '#000000') hex = null; }
        return { label: c.getAttribute('Name') || c.getAttribute('ID'), color: hex };
      });
      if (spp > 1 && C === spp && Z * T === n) samplesAsChannels = true; // interleaved RGB described as channels
    }
  } else if (desc.startsWith('ImageJ=')) { // ImageJ hyperstack: pages ordered channel, then slice, then frame
    format = 'ImageJ TIFF';
    const kv = Object.fromEntries(desc.split('\n').map((l) => l.split('=')).filter((p) => p.length === 2).map(([k, v]) => [k.trim(), v.trim()]));
    C = +kv.channels || 1; T = +kv.frames || 1; Z = +kv.slices || Math.max(1, Math.floor((+kv.images || n) / (C * T))); order = 'XYCZT';
    const f = kv.unit != null ? UNIT_UM[kv.unit] ?? UNIT_UM[kv.unit.toLowerCase()] ?? null : null;
    const rx = rat(fd.XResolution), ry = rat(fd.YResolution);
    if (f != null) { if (rx > 0) vx = f / rx; if (ry > 0) vy = f / ry; if (+kv.spacing > 0) vz = f * +kv.spacing; }
    else { // no unit= line: fall back to the TIFF resolution tags (cm or inch); z spacing stays unknown
      const ru = fd.ResolutionUnit ?? 1, per = ru === 3 ? 1e4 : ru === 2 ? 25400 : null;
      if (per && rx > 0 && rx !== 72 && rx !== 96) { vx = per / rx; vy = ry > 0 ? per / ry : vx; zUnknown = true; }
    }
    if (C * Z * T > n) throw new Error(`This ImageJ file says it holds ${C * Z * T} images but contains ${n} pages. Very large ImageJ files (over 4 GB) store images outside the TIFF structure; save it as OME-TIFF or OME-Zarr instead.`);
  } else { // plain TIFF: pages are z; RGB samples are channels
    const ru = fd.ResolutionUnit ?? 2, rx = rat(fd.XResolution), ry = rat(fd.YResolution), per = ru === 3 ? 1e4 : ru === 2 ? 25400 : null;
    if (per && rx > 0 && rx !== 72 && rx !== 96) { vx = per / rx; vy = ry > 0 ? per / ry : vx; } // 72/96 dpi are screen defaults, not a pixel size
  }
  if (spp > 1 && C === 1) { C = spp; samplesAsChannels = true; }
  if (vx != null && vz == null && Z > 1) zUnknown = true; // x/y known, z step not given: assume cubic voxels but say so
  const unitKnown = vx != null;
  vx ??= 1; vy ??= vx; vz ??= unitKnown ? vx : 1;

  // which page holds (c, z, t)
  const dims = order.replace(/^XY/, '').split(''), size = { Z, C: samplesAsChannels ? 1 : C, T };
  const page = (c, z, t) => { const v = { Z: z, C: samplesAsChannels ? 0 : c, T: t }; let i = 0, m = 1; for (const d of dims) { i += v[d] * m; m *= size[d]; } return i; };
  if (page(C - 1, Z - 1, T - 1) >= n) throw new Error(`The file has ${n} pages, fewer than the ${Z * C * T} its metadata describes. Multi-file OME-TIFF is not supported yet; open the whole set in Fiji and save one file.`);

  const sample = await first.readRasters({ window: [0, 0, 1, 1], samples: [0] });
  const Typed = sample[0].constructor, dtype = { Uint8Array: 'uint8', Uint16Array: 'uint16', Int16Array: 'int16', Uint32Array: 'uint32', Int32Array: 'int32', Float32Array: 'float32', Float64Array: 'float64', Int8Array: 'int8' }[Typed.name] || 'float32';
  if (Z * H * W > 2.2e9) throw new Error(`${(Z * H * W / 1e9).toFixed(1)} billion voxels per channel is more than a browser can hold. Convert it to OME-Zarr (bioformats2raw) to open it in pieces.`);

  // resolution levels: halve every axis that is still at least 128 voxels long
  const fac = [[1, 1, 1]]; let [z, y, x] = [Z, H, W];
  while (x > 64 || y > 64) { const f = fac[fac.length - 1]; const nf = [z >= 128 ? f[0] * 2 : f[0], y >= 128 ? f[1] * 2 : f[1], x >= 128 ? f[2] * 2 : f[2]]; if (nf.join() === f.join()) break; fac.push(nf); [z, y, x] = [Math.ceil(Z / nf[0]), Math.ceil(H / nf[1]), Math.ceil(W / nf[2])]; }
  const levels = fac.map((f) => ({ path: f.join('x'), shape: [T, C, Math.ceil(Z / f[0]), Math.ceil(H / f[1]), Math.ceil(W / f[2])], chunks: null, dtype, scale: [1, 1, vz * f[0], vy * f[1], vx * f[2]], trans: [0, 0, 0, 0, 0], f }));
  const channels = Array.from({ length: C }, (_, c) => ({
    label: chMeta[c]?.label || (samplesAsChannels && C <= 4 ? ['Red', 'Green', 'Blue', 'Alpha'][c] : C > 1 ? `Channel ${c + 1}` : name),
    color: chMeta[c]?.color || (samplesAsChannels && C <= 4 ? RGB[c] : C === 1 ? '#ffffff' : COLORS[c % COLORS.length]),
    window: null, visible: c < 6 && !(samplesAsChannels && c === 3),
  }));

  const cache = new Map(); // full-resolution volumes, newest last
  async function full(c, t) {
    const key = `${c},${t}`; if (cache.has(key)) return cache.get(key);
    const out = new Typed(Z * H * W);
    for (let k = 0; k < Z; k++) {
      const img = await tiff.getImage(page(c, k, t));
      const r = await img.readRasters({ samples: [samplesAsChannels ? c : 0] });
      out.set(r[0], k * H * W); onBytes(r[0].byteLength);
    }
    cache.set(key, out); while (cache.size > 3) cache.delete(cache.keys().next().value);
    return out;
  }
  async function loadChannel(L, c, t = 0) {
    const src = await full(c, t), f = levels[L].f; if (L === 0) return src;
    const [, , oz, oy, ox] = levels[L].shape, out = new Typed(oz * oy * ox), isInt = !(src instanceof Float32Array || src instanceof Float64Array);
    for (let k = 0; k < oz; k++) for (let j = 0; j < oy; j++) for (let i = 0; i < ox; i++) {
      let s = 0, m = 0;
      for (let a = k * f[0]; a < Math.min(Z, (k + 1) * f[0]); a++) for (let b = j * f[1]; b < Math.min(H, (j + 1) * f[1]); b++) {
        const row = (a * H + b) * W; for (let d = i * f[2]; d < Math.min(W, (i + 1) * f[2]); d++) { s += src[row + d]; m++; }
      }
      out[(k * oy + j) * ox + i] = isInt ? Math.round(s / m) : s / m;
    }
    return out;
  }
  return {
    name, version: null, format: `${format}${(tiff.bigTiff ? ' (BigTIFF)' : '')}`,
    axes: [{ name: 't' }, { name: 'c' }, { name: 'z', unit: 'micrometer' }, { name: 'y', unit: 'micrometer' }, { name: 'x', unit: 'micrometer' }],
    idx: { t: 0, c: 1, z: 2, y: 3, x: 4 }, levels, nC: C, nT: T, channels, unitKnown, zUnknown, umPerUnit: { x: 1, y: 1, z: 1 }, loadChannel,
  };
}
