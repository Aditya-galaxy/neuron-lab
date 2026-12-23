// The Cortex tour's cell shapes: Draco files written by scripts/build_cells.py (14 bits per axis).
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { fetchBytes } from './fetchbytes.js';

let draco = null;
function decoder() {
  if (!draco) { draco = new DRACOLoader(); draco.setDecoderPath('/draco/'); draco.setDecoderConfig({ type: 'wasm' }); draco.setWorkerLimit(Math.min(4, navigator.hardwareConcurrency || 2)); }
  return draco;
}

/** Positions (µm) and triangle indices of neuron i; from 'fine' with five times the triangles. */
export async function loadShape(i, from = 'cells') {
  const buf = await fetchBytes(`/data/${from}/${i}.drc`), g = await new Promise((res, rej) => decoder().decodeDracoFile(buf, res, undefined, undefined, undefined, rej));
  const p = g.attributes.position.array, src = g.index.array, n = p.length / 3;
  // Draco repeats a point where the surface touches itself; joined again here, or the shading would show seams
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let k = 0; k < p.length; k++) { const a = k % 3; if (p[k] < lo[a]) lo[a] = p[k]; if (p[k] > hi[a]) hi[a] = p[k]; }
  const s = 16383 / Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]), seen = new Map(), to = new Uint32Array(n), pos = new Float32Array(p.length); let m = 0;
  for (let k = 0; k < n; k++) {
    const x = p[3 * k], y = p[3 * k + 1], z = p[3 * k + 2], key = (Math.round((x - lo[0]) * s) * 16384 + Math.round((y - lo[1]) * s)) * 16384 + Math.round((z - lo[2]) * s);
    let j = seen.get(key); if (j === undefined) { j = m++; seen.set(key, j); pos[3 * j] = x; pos[3 * j + 1] = y; pos[3 * j + 2] = z; }
    to[k] = j;
  }
  g.dispose();
  return { pos: pos.slice(0, m * 3), idx: Uint32Array.from(src, (k) => to[k]) };
}
export function doneWithShapes() { draco?.dispose(); draco = null; } // frees the decoder's workers; the next shape starts new ones
