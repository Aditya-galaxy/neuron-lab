// Cell labels from numpy files: a plain array (.npy), or the "masks" inside a Cellpose _seg.npy.
// A _seg.npy is a pickled Python dict. This reads the few pickle steps needed to find the arrays and never runs anything a
// file asks for: unknown classes become inert placeholders. Large byte blocks (flows, images) are skipped, not loaded; of the
// flows only the place of the arrow picture is noted, for flow.js to read slice by slice.
// Formats: numpy.lib.format; docs.python.org/3/library/pickletools.html
const SMALL = 1 << 16, text = new TextDecoder(), latin = new TextDecoder('latin1');

function source(blob) { // sequential reads through a window, so a file of several GB costs no memory
  let buf = new Uint8Array(0), start = 0, p = 0;
  const need = async (n) => { if (p + n <= start + buf.length && p >= start) return; const b = blob.slice(p, p + Math.max(n, SMALL)); if (b.size < n) throw new Error('the file ends too early. It may be damaged or only partly copied.'); buf = new Uint8Array(await b.arrayBuffer()); start = p; };
  const take = async (n) => { await need(n); const a = buf.subarray(p - start, p - start + n); p += n; return a; };
  const uint = async (n) => { const a = await take(n); let v = 0; for (let i = n - 1; i >= 0; i--) v = v * 256 + a[i]; return v; };
  return { take, uint, byte: async () => (await take(1))[0], str: async (n) => text.decode(await take(n)), line: async () => { const o = []; for (let c; (c = (await take(1))[0]) !== 10; ) o.push(c); return latin.decode(Uint8Array.from(o)); }, skip: (n) => { const at = p; p += n; if (p > blob.size) throw new Error('the file ends too early. It may be damaged or only partly copied.'); return { at, n }; }, get pos() { return p; } };
}

async function unpickle(s) {
  const st = [], marks = [], memo = new Map(), popMark = () => st.splice(marks.pop()), pairs = (m, a) => { if (m instanceof Map) for (let i = 0; i < a.length; i += 2) m.set(a[i], a[i + 1]); }, push = (v) => st.push(v), top = () => st[st.length - 1];
  const call = (f, a) => { const n = f?.name ?? '';
    if (/^numpy\.(core|_core)\.multiarray\._reconstruct$/.test(n)) return { nd: true };
    if (n === 'numpy.dtype') return { dtype: String(a[0]), order: '|' };
    if (/^numpy\.(core|_core)\.numeric\._frombuffer$/.test(n)) return { nd: true, raw: a[0], type: a[1], shape: a[2], fortran: a[3] === 'F' };
    return { opaque: n }; };
  for (;;) {
    const op = await s.byte();
    switch (op) {
      case 0x80: await s.byte(); break; // PROTO
      case 0x95: await s.take(8); break; // FRAME
      case 0x2e: return st.pop(); // STOP
      case 0x28: marks.push(st.length); break; case 0x30: st.pop(); break; case 0x31: popMark(); break; case 0x32: push(top()); break;
      case 0x4e: push(null); break; case 0x88: push(true); break; case 0x89: push(false); break;
      case 0x4a: push((await s.uint(4)) | 0); break; case 0x4b: push(await s.byte()); break; case 0x4d: push(await s.uint(2)); break;
      case 0x8a: case 0x8b: { const n = await s.uint(op === 0x8a ? 1 : 4), a = n ? await s.take(n) : []; let v = 0; for (let i = n - 1; i >= 0; i--) v = v * 256 + a[i]; push(n && a[n - 1] > 127 ? v - 256 ** n : v); break; }
      case 0x47: { const a = (await s.take(8)).slice(); push(new DataView(a.buffer).getFloat64(0)); break; }
      case 0x8c: push(await s.str(await s.uint(1))); break; case 0x58: push(await s.str(await s.uint(4))); break; case 0x8d: push(await s.str(await s.uint(8))); break;
      case 0x55: push(await s.str(await s.uint(1))); break; case 0x54: push(s.skip(await s.uint(4))); break;
      case 0x43: push(s.skip(await s.uint(1))); break; case 0x42: push(s.skip(await s.uint(4))); break; case 0x8e: case 0x96: push(s.skip(await s.uint(8))); break;
      case 0x5d: case 0x29: push([]); break; case 0x7d: push(new Map()); break; case 0x8f: push([]); break;
      case 0x61: { const v = st.pop(); top()?.push?.(v); break; } case 0x65: case 0x90: { const a = popMark(), t = top(); if (Array.isArray(t)) for (const v of a) t.push(v); break; }
      case 0x73: { const v = st.pop(), k = st.pop(); pairs(top(), [k, v]); break; } case 0x75: { const a = popMark(); pairs(top(), a); break; }
      case 0x74: case 0x6c: case 0x91: push(popMark()); break; case 0x64: { const a = popMark(), m = new Map(); pairs(m, a); push(m); break; }
      case 0x85: push(st.splice(-1)); break; case 0x86: push(st.splice(-2)); break; case 0x87: push(st.splice(-3)); break;
      case 0x63: { const m = await s.line(); push({ name: `${m}.${await s.line()}` }); break; } case 0x93: { const n = st.pop(), m = st.pop(); push({ name: `${m}.${n}` }); break; }
      case 0x52: case 0x81: { const a = st.pop(), f = st.pop(); push(call(f, a)); break; } case 0x92: { st.pop(); const a = st.pop(), f = st.pop(); push(call(f, a)); break; }
      case 0x62: { const v = st.pop(), o = top(); if (o?.nd && Array.isArray(v)) Object.assign(o, { shape: v[1], type: v[2], fortran: v[3], raw: v[4] }); else if (o?.dtype && Array.isArray(v)) o.order = v[1]; break; } // BUILD
      case 0x71: memo.set(await s.uint(1), top()); break; case 0x72: memo.set(await s.uint(4), top()); break; case 0x94: memo.set(memo.size, top()); break;
      case 0x68: push(memo.get(await s.uint(1))); break; case 0x6a: push(memo.get(await s.uint(4))); break;
      default: throw new Error('it was saved in a way this page cannot read. In Cellpose, use File › Save masks as PNG/TIF and open the .tif.');
    }
  }
}

const TYPES = { u1: Uint8Array, i1: Int8Array, u2: Uint16Array, i2: Int16Array, u4: Uint32Array, i4: Int32Array, f4: Float32Array, f8: Float64Array };
async function numbers(blob, at, code, order, shape, fortran) {
  if (code === 'b1') throw new Error('it only says “cell” or “not a cell”, without separating the cells. Save the numbered masks instead.');
  const n = shape.reduce((a, b) => a * b, 1), size = +code.slice(1), wide = code === 'i8' || code === 'u8', T = wide ? Uint32Array : TYPES[code]; if (!T) throw new Error(`its values are of a type this page cannot read (${code}).`);
  if (at + n * size > blob.size) throw new Error('the file ends too early. It may be damaged or only partly copied.');
  let out;
  if (!wide && order !== '>') out = new T(await blob.slice(at, at + n * size).arrayBuffer());
  else { out = new T(n); const step = 1 << 22, le = order !== '>', get = { u2: 'getUint16', i2: 'getInt16', u4: 'getUint32', i4: 'getInt32', f4: 'getFloat32', f8: 'getFloat64' }[code];
    for (let i = 0; i < n; i += step) { const m = Math.min(step, n - i), d = new DataView(await blob.slice(at + i * size, at + (i + m) * size).arrayBuffer()); for (let k = 0; k < m; k++) if (wide) { if (d.getUint32(k * 8 + (le ? 4 : 0), le)) throw new Error('it has values below 0 or too large for cell labels.'); out[i + k] = d.getUint32(k * 8 + (le ? 0 : 4), le); } else out[i + k] = d[get](k * size, le); } }
  if (!fortran || shape.length < 2) return out;
  const [Z, Y, X] = shape.length === 2 ? [1, ...shape] : shape, c = new T(n); for (let z = 0, i = 0; z < Z; z++) for (let y = 0; y < Y; y++) for (let x = 0; x < X; x++, i++) c[i] = out[z + Z * (y + Y * x)]; return c;
}

/** File or Blob -> { labels, shape: [Z, Y, X], cellpose, flow: { blob, at } | null }. Throws an Error whose message a person can act on. */
export async function readNpy(blob) {
  const s = source(blob), m = blob.size < 12 ? [] : await s.take(8); if (latin.decode(Uint8Array.from(m.slice(1, 6))) !== 'NUMPY' || m[0] !== 0x93) throw new Error('it is not a numpy file, although its name ends in .npy.');
  const head = latin.decode(await s.take(await s.uint(m[6] === 1 ? 2 : 4))), descr = /'descr':\s*'([^']+)'/.exec(head)?.[1], fortran = /'fortran_order':\s*True/.test(head), dims = /'shape':\s*\(([^)]*)\)/.exec(head)?.[1].split(',').map((x) => x.trim()).filter(Boolean).map(Number);
  if (!descr || !dims) throw new Error('it is a numpy file of a kind this page cannot read.');
  let a = { shape: dims, fortran, code: descr.slice(1), order: descr[0], at: s.pos }, cellpose = false, pic = null;
  if (/O/.test(descr)) {
    const root = await unpickle(s), d = root?.raw?.[0], k = d instanceof Map ? d.get('masks') : null; if (!(d instanceof Map)) throw new Error('it holds Python objects, not cell labels.'); if (!k?.nd || !k.raw?.n || !k.type?.dtype) throw new Error('it has no “masks” in it. Run Cellpose on the image, save, and open the new _seg.npy.');
    a = { shape: k.shape, fortran: k.fortran, code: k.type.dtype.replace(/^[<>|=]/, ''), order: k.type.order, at: k.raw.at }; cellpose = true; pic = d.get('flows')?.[0];
  }
  let shape = a.shape.slice(); while (shape.length > 3 && shape.includes(1)) shape.splice(shape.indexOf(1), 1);
  if (shape.length < 2 || shape.length > 3) throw new Error(`it has ${shape.length} dimensions (${a.shape.join(' × ')}). Cell labels need to be one 3D stack: slices × rows × columns.`);
  const labels = await numbers(blob, a.at, a.code, a.order, shape, a.fortran); if (shape.length === 2) shape = [1, ...shape];
  const ps = pic?.nd && pic.type?.dtype?.replace(/^[<>|=]/, '') === 'u1' && !pic.fortran && Array.isArray(pic.shape) ? pic.shape.filter((v, i, s) => v !== 1 || i >= s.length - 3) : [], fits = ps.length > 2 && ps.at(-1) === 3 && (ps.length === 3 ? [1, ...ps] : ps).join() === [...shape, 3].join() && pic.raw?.n === labels.length * 3;
  return { labels, shape, cellpose, flow: fits ? { blob, at: pic.raw.at } : null };
}
