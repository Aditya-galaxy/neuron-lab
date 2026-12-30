// OME-Zarr (OME-NGFF v0.4 = zarr v2, v0.5 = zarr v3) reading, entirely in the browser.
// Sources: an https URL, a local folder (read in place, nothing uploaded), or a zipped .ozx file / URL.
import * as zarr from 'zarrita';
import ZipFileStore from '@zarrita/storage/zip';

const UNIT_TO_UM = { nanometer: 1e-3, micrometer: 1, micron: 1, millimeter: 1e3, centimeter: 1e4, meter: 1e6, angstrom: 1e-4 };
const COLORS = ['#ff3df0', '#3dff6a', '#3dc8ff', '#ffd23d', '#ff6a3d', '#ffffff'];

// counts bytes so the UI can show progress
class Counting {
  constructor(inner, onBytes) { this.inner = inner; this.onBytes = onBytes; }
  async get(key, opts) { const v = await this.inner.get(key, opts); if (v) this.onBytes(v.byteLength); return v; }
  async getRange(key, range, opts) { // sharded zarr v3 reads byte ranges
    const v = this.inner.getRange ? await this.inner.getRange(key, range, opts) : sliceRange(await this.inner.get(key, opts), range);
    if (v) this.onBytes(v.byteLength); return v;
  }
}
function sliceRange(buf, r) {
  if (!buf) return undefined;
  return 'suffixLength' in r ? buf.subarray(buf.length - r.suffixLength) : buf.subarray(r.offset, r.offset + r.length);
}

// a store over files picked with <input webkitdirectory> or dropped as a folder (paths relative to the zarr root)
class FileMapStore {
  constructor(map) { this.map = map; }
  async get(key) { const f = this.map.get(key.slice(1)); return f ? new Uint8Array(await f.arrayBuffer()) : undefined; }
  async getRange(key, r) {
    const f = this.map.get(key.slice(1)); if (!f) return undefined;
    const b = 'suffixLength' in r ? f.slice(f.size - r.suffixLength) : f.slice(r.offset, r.offset + r.length);
    return new Uint8Array(await b.arrayBuffer());
  }
}

/** files: [{path, file}] with paths relative to the picked folder. Finds the zarr root inside. */
export function storeFromFiles(entries) {
  const paths = entries.map((e) => e.path);
  const isRoot = (p) => /(^|\/)(\.zattrs|zarr\.json)$/.test(p);
  // shallowest metadata file marks the root (the picked folder itself, or a .zarr inside it)
  const roots = paths.filter(isRoot).sort((a, b) => a.split('/').length - b.split('/').length);
  if (!roots.length) throw new Error('No .zattrs or zarr.json found. Pick the .zarr folder itself.');
  const prefix = roots[0].replace(/(\.zattrs|zarr\.json)$/, '');
  const map = new Map();
  for (const { path, file } of entries) if (path.startsWith(prefix)) map.set(path.slice(prefix.length), file);
  const name = prefix.replace(/\/$/, '').split('/').pop() || entries[0]?.path.split('/')[0] || 'local';
  return { store: new FileMapStore(map), name };
}

export function storeFromUrl(url) {
  url = url.trim().replace(/\/+$/, '');
  if (/\.ozx$|\.zip$/i.test(url)) return { store: ZipFileStore.fromUrl(url), name: url.split('/').pop() };
  return { store: new zarr.FetchStore(url), name: url.split('/').pop() };
}
export function storeFromZipFile(file) { return { store: ZipFileStore.fromBlob(file), name: file.name }; }

async function openGroup(store, path = '/') {
  const loc = zarr.root(store).resolve(path);
  try { return await zarr.open(loc, { kind: 'group' }); } catch (e) { throw new Error(`Could not open the zarr group at ${path} (${e.message})`); }
}

/** Opens an OME-Zarr image and describes it. */
export async function openImage({ store, name }, onBytes = () => {}) {
  const s = new Counting(store, onBytes);
  let path = '/', g = await openGroup(s, path);
  let attrs = g.attrs.ome || g.attrs;
  if (!attrs.multiscales && (attrs['bioformats2raw.layout'] || g.attrs['bioformats2raw.layout'])) { // bioformats2raw: images live in 0/, 1/, …
    path = '/0'; g = await openGroup(s, path); attrs = g.attrs.ome || g.attrs;
  }
  if (attrs.plate || attrs.well) throw new Error('This is an HCS plate. Open one field of view (e.g. A/1/0) instead.');
  const ms = attrs.multiscales?.[0];
  if (!ms) throw new Error('No OME "multiscales" metadata found. Is this an OME-Zarr image?');
  const version = attrs.version || ms.version || (g.attrs.ome ? '0.5' : '0.4');
  const axes = (ms.axes || ['t', 'c', 'z', 'y', 'x'].slice(-5)).map((a) => (typeof a === 'string' ? { name: a } : a));
  const idx = Object.fromEntries(axes.map((a, i) => [a.name.toLowerCase(), i]));
  if (idx.x == null || idx.y == null) throw new Error('Image needs x and y axes.');

  const levels = [];
  for (const d of ms.datasets) {
    const arr = await zarr.open(zarr.root(s).resolve(`${path}/${d.path}`.replace(/\/+/g, '/')), { kind: 'array' });
    let scale = axes.map(() => 1), trans = axes.map(() => 0);
    for (const t of [...(ms.coordinateTransformations || []), ...(d.coordinateTransformations || [])]) {
      if (t.type === 'scale' && t.scale) scale = scale.map((v, i) => v * t.scale[i]);
      if (t.type === 'translation' && t.translation) trans = trans.map((v, i) => v + t.translation[i]);
    }
    levels.push({ path: d.path, arr, shape: arr.shape, chunks: arr.chunks, dtype: arr.dtype, scale, trans });
  }
  const um = (ax) => (ax == null ? 1 : UNIT_TO_UM[axes[ax].unit] ?? 1);
  const unitKnown = ['x', 'y', 'z'].some((k) => idx[k] != null && UNIT_TO_UM[axes[idx[k]].unit]);
  const nC = idx.c != null ? levels[0].shape[idx.c] : 1, nT = idx.t != null ? levels[0].shape[idx.t] : 1;
  const omero = attrs.omero || g.attrs.omero;
  const channels = Array.from({ length: nC }, (_, c) => {
    const o = omero?.channels?.[c];
    return {
      label: o?.label || (nC > 1 ? `Channel ${c + 1}` : name),
      color: /^#?[0-9a-f]{1,8}$/i.test(o?.color) ? '#' + o.color.replace('#', '').padStart(6, '0') : nC === 1 ? '#ffffff' : COLORS[c % COLORS.length],
      window: o?.window && o.window.end > o.window.start ? [o.window.start, o.window.end] : null,
      visible: o?.active !== false && c < 6,
    };
  });
  return { name: ms.name || name, version, axes, idx, levels, nC, nT, channels, unitKnown, umPerUnit: { x: um(idx.x), y: um(idx.y), z: um(idx.z) } };
}

/** voxel size (µm) and origin of a level, as [z, y, x] */
export function levelGeometry(img, L) {
  const lv = img.levels[L], g = (k) => (img.idx[k] == null ? null : img.idx[k]);
  const pick = (k, arr, dflt) => (g(k) == null ? dflt : arr[g(k)] * img.umPerUnit[k]);
  return {
    shape: ['z', 'y', 'x'].map((k) => (g(k) == null ? 1 : lv.shape[g(k)])),
    voxel: ['z', 'y', 'x'].map((k) => pick(k, lv.scale, 1)),
    origin: ['z', 'y', 'x'].map((k) => pick(k, lv.trans, 0)),
  };
}

/** finest level whose 3D volume fits the voxel budget (per channel) */
export function chooseLevel(img, budget = 256 ** 3) {
  for (let L = 0; L < img.levels.length; L++) { const [z, y, x] = levelGeometry(img, L).shape; if (z * y * x <= budget) return L; }
  return img.levels.length - 1;
}

/** loads one channel at one time point as a dense [z][y][x] typed array */
export async function loadChannel(img, L, c, t = 0) {
  if (img.loadChannel) return img.loadChannel(L, c, t); // TIFF (see tiff.js)
  const lv = img.levels[L];
  const sel = img.axes.map((a, i) => (i === img.idx.c ? c : i === img.idx.t ? t : null));
  const r = await zarr.get(lv.arr, sel);
  // remaining axes keep their order; reorder to z, y, x if they are not already
  const rest = img.axes.map((a, i) => i).filter((i) => i !== img.idx.c && i !== img.idx.t);
  const order = ['z', 'y', 'x'].map((k) => img.idx[k]).filter((i) => i != null);
  let data = r.data;
  if (rest.join() !== order.join()) throw new Error('Axis order other than (t, c, z, y, x) is not supported yet.');
  if (!(data instanceof Uint8Array || data instanceof Uint16Array || data instanceof Int16Array || data instanceof Float32Array || data instanceof Int8Array || data instanceof Uint32Array || data instanceof Int32Array || data instanceof Float64Array))
    throw new Error(`Data type ${lv.dtype} is not supported.`);
  const contiguous = r.stride.every((s, i) => s === r.shape.slice(i + 1).reduce((a, b) => a * b, 1));
  if (!contiguous) { // F-order or strided result: copy into C order
    const out = new data.constructor(data.length), sh = r.shape, st = r.stride, n = sh.length;
    const ix = new Array(n).fill(0);
    for (let k = 0; k < out.length; k++) { let off = 0; for (let d = 0; d < n; d++) off += ix[d] * st[d]; out[k] = data[off]; for (let d = n - 1; d >= 0; d--) { if (++ix[d] < sh[d]) break; ix[d] = 0; } }
    data = out;
  }
  return data;
}

/** robust range from a sample of values: [p(lo), p(hi)], plus true min/max */
export function stats(data, lo = 0.0005, hi = 0.9995) {
  const n = data.length, stride = Math.max(1, Math.floor(n / 400000)), s = new Float32Array(Math.ceil(n / stride));
  let min = Infinity, max = -Infinity;
  for (let i = 0, k = 0; i < n; i += stride, k++) { const v = data[i]; s[k] = v; if (v < min) min = v; if (v > max) max = v; }
  s.sort();
  return { min, max, lo: s[Math.floor(lo * (s.length - 1))], hi: s[Math.floor(hi * (s.length - 1))], p50: s[s.length >> 1] };
}
