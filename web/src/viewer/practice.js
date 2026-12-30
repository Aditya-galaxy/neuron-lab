// A small made-up image with a label image that has known mistakes, to try "Check and fix cells" without data.
// Same numbers every time (seeded). It says "synthetic" wherever it is named.
export function practice() {
  let s = 7; const rnd = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }, gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(6.2832 * rnd());
  const shape = [40, 160, 160], voxel = [1, 0.5, 0.5], [Z, Y, X] = shape, truth = new Int32Array(Z * Y * X), sig = new Float32Array(Z * Y * X).fill(12), cells = [];
  const put = (c, r) => { const id = cells.push({ c, r }), b = 90 + 60 * rnd();
    for (let z = Math.max(0, Math.floor(c[0] - r[0] - 2)); z <= Math.min(Z - 1, c[0] + r[0] + 2); z++) for (let y = Math.max(0, Math.floor((c[1] - r[1]) / 0.5 - 4)); y <= Math.min(Y - 1, (c[1] + r[1]) / 0.5 + 4); y++) for (let x = Math.max(0, Math.floor((c[2] - r[2]) / 0.5 - 4)); x <= Math.min(X - 1, (c[2] + r[2]) / 0.5 + 4); x++) {
      const e = Math.sqrt(((z - c[0]) / r[0]) ** 2 + ((y * 0.5 - c[1]) / r[1]) ** 2 + ((x * 0.5 - c[2]) / r[2]) ** 2), i = (z * Y + y) * X + x; sig[i] = Math.max(sig[i], 12 + b / (1 + Math.exp((e - 1) * 12))); if (e <= 1 && !truth[i]) truth[i] = id;
    } };
  const r3 = () => [3.6 + rnd(), 3.8 + 1.4 * rnd(), 3.8 + 1.4 * rnd()];
  for (const [y, x] of [[14, 14], [14, 40], [66, 60]]) { put([19, y, x], [4, 4.4, 4.4]); put([20, y + 1, x + 8.6], [4, 4.4, 4.4]); } // three touching pairs
  for (let t = 0; t < 4000 && cells.length < 46; t++) { const r = r3(), c = [6 + 28 * rnd(), 7 + 66 * rnd(), 7 + 66 * rnd()]; if (cells.every((o) => Math.hypot(...o.c.map((v, k) => v - c[k])) > Math.max(...o.r) + Math.max(...r) + 1.2)) put(c, r); }
  const raw = new Uint8Array(sig.length); for (let i = 0; i < raw.length; i++) raw[i] = Math.max(0, Math.min(255, Math.round(sig[i] + Math.sqrt(sig[i]) * 0.9 * gauss())));
  // the mistakes: pairs merged, cells cut in two, cells left out, a false cell in the dark, one outline drawn too large
  const labels = truth.slice(), errors = { merged: [[1, 2], [3, 4], [5, 6]], cut: [10, 17, 25], missed: [12, 30], extra: [], loose: [33] }; let next = cells.length + 1;
  for (let i = 0, z = 0; z < Z; z++) for (let y = 0; y < Y; y++) for (let x = 0; x < X; x++, i++) { const v = truth[i]; if (!v) continue; if (v <= 6) labels[i] = v % 2 ? v : v - 1; if (errors.missed.includes(v)) labels[i] = 0; const k = errors.cut.indexOf(v); if (k >= 0 && x * 0.5 > cells[v - 1].c[2] + 0.6) labels[i] = next + k; }
  next += 3; let spot = null; for (let t = 0; t < 4000 && !spot; t++) { const c = [8 + 24 * rnd(), 8 + 64 * rnd(), 8 + 64 * rnd()]; if (cells.every((o) => Math.hypot(...o.c.map((v, k) => v - c[k])) > Math.max(...o.r) + 5)) spot = c; }
  if (spot) { errors.extra.push(next); for (let z = 0, i = 0; z < Z; z++) for (let y = 0; y < Y; y++) for (let x = 0; x < X; x++, i++) if (!labels[i] && ((z - spot[0]) / 3) ** 2 + ((y * 0.5 - spot[1]) / 3) ** 2 + ((x * 0.5 - spot[2]) / 3) ** 2 <= 1) labels[i] = next; }
  for (const id of errors.loose) { const { c, r } = cells[id - 1]; for (let z = 0, i = 0; z < Z; z++) for (let y = 0; y < Y; y++) for (let x = 0; x < X; x++, i++) if (!labels[i] && !truth[i] && ((z - c[0]) / r[0]) ** 2 + ((y * 0.5 - c[1]) / r[1]) ** 2 + ((x * 0.5 - c[2]) / r[2]) ** 2 <= 1.3 ** 2) labels[i] = id; }
  const image = { name: 'Synthetic practice nuclei', version: null, format: 'Synthetic image (made by this page)', axes: ['t', 'c', 'z', 'y', 'x'].map((name) => ({ name, unit: 'micrometer' })), idx: { t: 0, c: 1, z: 2, y: 3, x: 4 },
    levels: [{ path: '1', shape: [1, 1, ...shape], chunks: null, dtype: 'uint8', scale: [1, 1, ...voxel], trans: [0, 0, 0, 0, 0] }], nC: 1, nT: 1, channels: [{ label: 'nuclei', color: '#ffffff', window: null, visible: true }], unitKnown: true, umPerUnit: { x: 1, y: 1, z: 1 }, loadChannel: async () => raw };
  return { image, labels, truth, errors, shape, voxel };
}
