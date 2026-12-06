// Neuroglancer "precomputed" image volumes, read in the browser (MICrONS, H01, FlyEM and other large EM / LM volumes).
// Spec: github.com/google/neuroglancer/tree/master/src/datasource/precomputed
// Supported: raw, jpeg and png chunk encodings; unsharded and neuroglancer_uint64_sharded_v1 (identity or
// murmurhash3_x86_128 hash, raw or gzip). Volumes are far larger than memory, so the viewer loads a region: the
// whole extent at a coarse scale first, then a cropped box at a finer scale (see setRegion).
// gs:// paths are read through the Cloud Storage JSON API, which allows cross-origin reads for public buckets.

const COLORS = ['#ffffff', '#3dff6a', '#ff3df0', '#3dc8ff'];

export const isPrecomputedUrl = (u) => /^precomputed:\/\//i.test(u) || /^gs:\/\//i.test(u) || /\/info\/?$/.test(u);

function fetcher(url) {
  url = url.replace(/^precomputed:\/\//i, '').replace(/\/info\/?$/, '').replace(/\/+$/, '');
  let make;
  const gs = url.match(/^gs:\/\/([^/]+)\/?(.*)$/) || url.match(/^https:\/\/storage\.googleapis\.com\/(?!storage\/)([^/]+)\/?(.*)$/);
  if (gs) { const [, bucket, prefix] = gs; make = (p) => `https://storage.googleapis.com/storage/v1/b/${bucket}/o/${encodeURIComponent((prefix ? prefix + '/' : '') + p)}?alt=media`; }
  else if (/^s3:\/\//i.test(url)) { const [, bucket, prefix] = url.match(/^s3:\/\/([^/]+)\/?(.*)$/i); make = (p) => `https://${bucket}.s3.amazonaws.com/${prefix ? prefix + '/' : ''}${p}`; }
  else make = (p) => `${url}/${p}`;
  return { url, make };
}

async function get(F, path, range, onBytes) {
  // range reads skip the HTTP cache: Chrome serialises concurrent requests for one URL behind a cache lock, and every
  // chunk of a shard is a range of the same file
  const r = await fetch(F.make(path), range ? { headers: { Range: `bytes=${range[0]}-${range[1] - 1}` }, cache: 'no-store' } : undefined);
  if (r.status === 404 || r.status === 403) return null; // missing chunk = empty space
  if (!r.ok) throw new Error(`${r.status} reading ${path}`);
  const b = new Uint8Array(await r.arrayBuffer()); onBytes(b.byteLength);
  if (range && r.status === 200) return b.subarray(range[0], range[1]); // server ignored Range
  return b;
}
const gunzip = async (b) => new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());

// ---- sharding ----
function murmur3x86_128lo64(id) { // MurmurHash3_x86_128 of the 8-byte little-endian key, seed 0 -> low 64 bits (h2:h1)
  const k = [Number(id & 0xffffffffn), Number((id >> 32n) & 0xffffffffn)];
  let h1 = 0, h2 = 0, h3 = 0, h4 = 0; const c1 = 0x239b961b, c2 = 0xab0e9789, c3 = 0x38b34ae5; const rotl = (x, r) => (x << r) | (x >>> (32 - r));
  // tail: 8 bytes = k1 (bytes 0-3) and k2 (bytes 4-7); no full 16-byte blocks
  let k2 = Math.imul(k[1], c2); k2 = rotl(k2, 16); k2 = Math.imul(k2, c3); h2 ^= k2;
  let k1 = Math.imul(k[0], c1); k1 = rotl(k1, 15); k1 = Math.imul(k1, c2); h1 ^= k1;
  h1 ^= 8; h2 ^= 8; h3 ^= 8; h4 ^= 8;
  h1 = (h1 + h2 + h3 + h4) | 0; h2 = (h2 + h1) | 0; h3 = (h3 + h1) | 0; h4 = (h4 + h1) | 0;
  const fmix = (h) => { h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16; return h; };
  h1 = fmix(h1); h2 = fmix(h2); h3 = fmix(h3); h4 = fmix(h4);
  h1 = (h1 + h2 + h3 + h4) | 0; h2 = (h2 + h1) | 0;
  return (BigInt(h2 >>> 0) << 32n) | BigInt(h1 >>> 0);
}
function mortonCompressed(g, grid) { // neuroglancer compressed Z-index of chunk grid position g (x, y, z)
  const bits = grid.map((n) => Math.ceil(Math.log2(Math.max(1, n))));
  let out = 0n, j = 0n;
  for (let i = 0; i < Math.max(...bits); i++) for (let d = 0; d < 3; d++) if (i < bits[d]) { if ((g[d] >> i) & 1) out |= 1n << j; j++; }
  return out;
}
function shardReader(F, key, sh, onBytes) {
  const mb = BigInt(sh.minishard_bits), sb = BigInt(sh.shard_bits), pre = BigInt(sh.preshift_bits);
  const idxBytes = 16 * 2 ** sh.minishard_bits, digits = Math.ceil(sh.shard_bits / 4), cache = new Map();
  async function minishard(shardName, mini) {
    const k = `${shardName}/${mini}`; if (cache.has(k)) return cache.get(k);
    const p = (async () => {
      const ix = await get(F, shardName, [mini * 16, mini * 16 + 16], onBytes); if (!ix) return null;
      const dv = new DataView(ix.buffer, ix.byteOffset, 16), s = Number(dv.getBigUint64(0, true)), e = Number(dv.getBigUint64(8, true));
      if (e <= s) return new Map();
      let b = await get(F, shardName, [idxBytes + s, idxBytes + e], onBytes);
      if (sh.minishard_index_encoding === 'gzip') b = await gunzip(b);
      const n = b.byteLength / 24, v = new DataView(b.buffer, b.byteOffset, b.byteLength), m = new Map();
      let id = 0n, pos = 0n;
      for (let i = 0; i < n; i++) {
        id += v.getBigUint64(i * 8, true);
        const start = pos + v.getBigUint64((n + i) * 8, true), size = v.getBigUint64((2 * n + i) * 8, true);
        m.set(id, [Number(start), Number(size)]); pos = start + size;
      }
      return m;
    })();
    cache.set(k, p); return p;
  }
  return async (chunkId) => {
    const h = sh.hash === 'murmurhash3_x86_128' ? murmur3x86_128lo64(chunkId >> pre) : chunkId >> pre;
    const mini = Number(h & ((1n << mb) - 1n)), shard = (h >> mb) & ((1n << sb) - 1n);
    const name = `${key}/${shard.toString(16).padStart(digits, '0')}.shard`;
    const m = await minishard(name, mini); const loc = m?.get(chunkId); if (!loc) return null;
    let b = await get(F, name, [idxBytes + loc[0], idxBytes + loc[0] + loc[1]], onBytes);
    if (b && sh.data_encoding === 'gzip') b = await gunzip(b);
    return b;
  };
}

async function decodeImage(bytes, type, w, h, nc) { // jpeg / png chunk -> channel-planar values
  const bmp = await createImageBitmap(new Blob([bytes], { type }), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const cv = new OffscreenCanvas(bmp.width, bmp.height), cx = cv.getContext('2d', { willReadFrequently: true });
  cx.drawImage(bmp, 0, 0); const px = cx.getImageData(0, 0, bmp.width, bmp.height).data;
  if (bmp.width !== w || bmp.height !== h) throw new Error(`Chunk image is ${bmp.width}×${bmp.height}, expected ${w}×${h}.`);
  const n = bmp.width * bmp.height, out = new Uint8Array(n * nc);
  for (let c = 0; c < nc; c++) for (let i = 0; i < n; i++) out[c * n + i] = px[i * 4 + c];
  return out;
}

const TYPED = { uint8: Uint8Array, uint16: Uint16Array, uint32: Uint32Array, uint64: BigUint64Array, int8: Int8Array, int16: Int16Array, int32: Int32Array, float32: Float32Array };

export async function openPrecomputed(url, onBytes = () => {}) {
  const F = fetcher(url);
  const infoB = await get(F, 'info', null, onBytes); if (!infoB) throw new Error('No precomputed "info" file at this address.');
  const info = JSON.parse(new TextDecoder().decode(infoB));
  if (info.type === 'segmentation') throw new Error('This is a segmentation layer. Open the image (EM) layer; segmentations are not supported yet.');
  const dtype = info.data_type; if (!TYPED[dtype] || dtype === 'uint64') throw new Error(`Data type ${dtype} is not supported.`);
  const nc = info.num_channels || 1;
  const scales = info.scales.map((s) => ({
    key: s.key, size: s.size, res: s.resolution.map((r) => r / 1000), off: s.voxel_offset || [0, 0, 0], cs: s.chunk_sizes[0], enc: s.encoding,
    read: s.sharding ? shardReader(F, s.key, s.sharding, onBytes) : null,
  }));
  for (const s of scales) if (!['raw', 'jpeg', 'png'].includes(s.enc)) s.unsupported = s.enc;
  const usable = scales.filter((s) => !s.unsupported); if (!usable.length) throw new Error(`Chunk encoding ${scales[0].enc} is not supported yet.`);
  const s0 = usable[0];
  // region in physical µm (x, y, z), whole extent by default
  const full = { min: s0.off.map((o, d) => o * s0.res[d]), max: s0.off.map((o, d) => (o + s0.size[d]) * s0.res[d]) };
  let region = { min: [...full.min], max: [...full.max] };
  const boxAt = (s) => [0, 1, 2].map((d) => { // voxel box of the region at scale s, clipped to the data
    const lo = Math.max(s.off[d], Math.floor(region.min[d] / s.res[d] + 1e-6)), hi = Math.min(s.off[d] + s.size[d], Math.ceil(region.max[d] / s.res[d] - 1e-6));
    return [lo, Math.max(lo + 1, hi)];
  });
  const levels = [];
  function rebuild() {
    levels.length = 0;
    for (const s of usable) {
      const b = boxAt(s);
      levels.push({ path: s.key, s, box: b, shape: [1, nc, b[2][1] - b[2][0], b[1][1] - b[1][0], b[0][1] - b[0][0]], chunks: [1, 1, s.cs[2], s.cs[1], s.cs[0]], dtype,
        scale: [1, 1, s.res[2], s.res[1], s.res[0]], trans: [0, 0, b[2][0] * s.res[2], b[1][0] * s.res[1], b[0][0] * s.res[0]] });
    }
  }
  rebuild();

  async function chunk(s, g) { // one chunk, channel-planar [c][z][y][x], with its actual (edge-clipped) size
    const lo = g.map((v, d) => s.off[d] + v * s.cs[d]), hi = lo.map((v, d) => Math.min(v + s.cs[d], s.off[d] + s.size[d])), sz = hi.map((v, d) => v - lo[d]);
    let b;
    if (s.read) { const grid = s.size.map((n, d) => Math.ceil(n / s.cs[d])); b = await s.read(mortonCompressed(g, grid)); }
    else b = await get(F, `${s.key}/${lo[0]}-${hi[0]}_${lo[1]}-${hi[1]}_${lo[2]}-${hi[2]}`, null, onBytes);
    if (!b) return { lo, sz, data: null };
    let data;
    if (s.enc === 'raw') { const T = TYPED[dtype]; data = new T(b.buffer.slice(b.byteOffset, b.byteOffset + sz[0] * sz[1] * sz[2] * nc * T.BYTES_PER_ELEMENT)); }
    else data = await decodeImage(b, s.enc === 'jpeg' ? 'image/jpeg' : 'image/png', sz[0], sz[1] * sz[2], nc);
    return { lo, sz, data };
  }

  async function loadChannel(L, c) {
    const lv = levels[L], s = lv.s, b = lv.box, [Z, Y, X] = [lv.shape[2], lv.shape[3], lv.shape[4]], out = new TYPED[dtype](Z * Y * X);
    const g0 = b.map(([lo], d) => Math.floor((lo - s.off[d]) / s.cs[d])), g1 = b.map(([, hi], d) => Math.floor((hi - 1 - s.off[d]) / s.cs[d]));
    const todo = []; for (let z = g0[2]; z <= g1[2]; z++) for (let y = g0[1]; y <= g1[1]; y++) for (let x = g0[0]; x <= g1[0]; x++) todo.push([x, y, z]);
    if (todo.length > 6000) throw new Error(`That region needs ${todo.length} chunks. Pick a smaller box or a coarser level.`);
    let k = 0;
    const work = async () => {
      while (k < todo.length) {
        const { lo, sz, data } = await chunk(s, todo[k++]); if (!data) continue;
        const plane = sz[0] * sz[1] * sz[2], base = c * plane;
        for (let z = Math.max(lo[2], b[2][0]); z < Math.min(lo[2] + sz[2], b[2][1]); z++)
          for (let y = Math.max(lo[1], b[1][0]); y < Math.min(lo[1] + sz[1], b[1][1]); y++) {
            const x0 = Math.max(lo[0], b[0][0]), x1 = Math.min(lo[0] + sz[0], b[0][1]);
            const src = base + ((z - lo[2]) * sz[1] + (y - lo[1])) * sz[0] + (x0 - lo[0]), dst = ((z - b[2][0]) * Y + (y - b[1][0])) * X + (x0 - b[0][0]);
            out.set(data.subarray(src, src + x1 - x0), dst);
          }
      }
    };
    await Promise.all(Array.from({ length: 12 }, work));
    return out;
  }

  const name = F.url.replace(/^(gs|s3):\/\//, '').split('/').filter(Boolean).slice(-3).join('/');
  return {
    name, version: null, format: `Neuroglancer precomputed (${[...new Set(usable.map((s) => s.enc))].join(', ')}${usable.some((s) => s.read) ? ', sharded' : ''})`,
    axes: [{ name: 't' }, { name: 'c' }, { name: 'z', unit: 'micrometer' }, { name: 'y', unit: 'micrometer' }, { name: 'x', unit: 'micrometer' }],
    idx: { t: 0, c: 1, z: 2, y: 3, x: 4 }, levels, nC: nc, nT: 1, unitKnown: true, zUnknown: false, umPerUnit: { x: 1, y: 1, z: 1 },
    channels: Array.from({ length: nc }, (_, c) => ({ label: nc > 1 ? `Channel ${c + 1}` : name.split('/').pop() || 'image', color: COLORS[c % COLORS.length], window: null, visible: c < 4 })),
    loadChannel: (L, c) => loadChannel(L, c),
    // regions are in µm (x, y, z); full extent is the whole volume
    fullRegion: () => ({ min: [...full.min], max: [...full.max] }), getRegion: () => ({ min: [...region.min], max: [...region.max] }),
    setRegion(r) { region = { min: r.min.map((v, d) => Math.max(full.min[d], v)), max: r.max.map((v, d) => Math.min(full.max[d], v)) }; rebuild(); },
    _test: { mortonCompressed, murmur3x86_128lo64 },
  };
}
