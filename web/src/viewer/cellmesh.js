// A segment's own surface mesh from the dataset (Neuroglancer multi-resolution Draco), decoded in the browser and
// placed in the same physical coordinates as the loaded image box, so the whole cell is seen around the box.
import * as THREE from 'three';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';

let draco = null;
const loader = () => { if (!draco) { draco = new DRACOLoader(); draco.setDecoderPath('/draco/'); draco.setDecoderConfig({ type: 'wasm' }); } return draco; };
const decode = (bytes) => new Promise((res, rej) => loader().decodeDracoFile(bytes.slice().buffer, res, undefined, undefined, undefined, rej));

/** Fetch and decode lod `l` of segment manifest `man`. Returns nm positions (x, y, z) and triangle indices. */
export async function loadCellMesh(M, man, l, progress = () => {}, box = null) {
  const frags = await M.fragments(man, l, (k, n) => progress(`Fetching mesh fragments ${k}/${n}`), box);
  let nv = 0, nt = 0, k = 0;
  loader().setWorkerLimit(Math.min(8, navigator.hardwareConcurrency || 4));
  const parts = await Promise.all(frags.map(async (f) => { // decoded in parallel by DRACOLoader's worker pool
    const g = await decode(f.bytes); progress(`Decoding ${++k}/${frags.length}`);
    const p = g.attributes.position.array, idx = g.index ? g.index.array : Uint32Array.from({ length: p.length / 3 }, (_, i) => i);
    const nm = new Float64Array(p.length);
    for (let i = 0; i < p.length; i += 3) { const v = f.toNm(p[i], p[i + 1], p[i + 2]); nm[i] = v[0]; nm[i + 1] = v[1]; nm[i + 2] = v[2]; }
    nv += p.length / 3; nt += idx.length / 3; g.dispose(); return { nm, idx };
  }));
  const pos = new Float64Array(nv * 3), tri = new Uint32Array(nt * 3); let ov = 0, ot = 0;
  for (const { nm, idx } of parts) { pos.set(nm, ov * 3); for (let i = 0; i < idx.length; i++) tri[ot + i] = idx[i] + ov; ov += nm.length / 3; ot += idx.length; }
  return { pos, tri, vertices: nv, triangles: nt };
}

/** Scene geometry in the volume box's object space (-0.5..0.5 spans the loaded box; image row 0 at the top). */
export function cellGeometry(cm, geo) {
  const [Z, Y, X] = geo.shape, [vz, vy, vx] = geo.voxel, [oz, oy, ox] = geo.origin, P = new Float32Array(cm.pos.length);
  for (let i = 0; i < P.length; i += 3) {
    const x = cm.pos[i] / 1000, y = cm.pos[i + 1] / 1000, z = cm.pos[i + 2] / 1000; // µm
    P[i] = (x - ox) / (vx * X) - 0.5; P[i + 1] = 0.5 - (y - oy) / (vy * Y); P[i + 2] = Z > 1 ? (z - oz) / (vz * Z) - 0.5 : 0;
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setIndex(new THREE.BufferAttribute(cm.tri, 1)); g.computeVertexNormals();
  return g;
}

/** Bright outline of the loaded box (object space -0.5..0.5), so it can be found when the whole cell is in view. */
export function boxOutline() {
  const g = new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1));
  const l = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0xffd84a, depthTest: false, transparent: true }));
  l.renderOrder = 10; return l;
}

/** A ring of constant screen size marking the box, for views where the box is a few pixels wide. */
export function boxMarker() {
  const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d');
  x.strokeStyle = '#ffd84a'; x.lineWidth = 5; x.beginPath(); x.arc(32, 32, 26, 0, Math.PI * 2); x.stroke();
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), sizeAttenuation: false, depthTest: false, transparent: true }));
  sp.scale.set(0.045, 0.045, 1); sp.renderOrder = 11; return sp;
}

/** Wavefront OBJ in µm (x, y, z as in the dataset). */
export function cellObj(cm, title) {
  const out = [`# ${title} · units µm`];
  for (let i = 0; i < cm.pos.length; i += 3) out.push(`v ${+(cm.pos[i] / 1000).toFixed(4)} ${+(cm.pos[i + 1] / 1000).toFixed(4)} ${+(cm.pos[i + 2] / 1000).toFixed(4)}`);
  for (let t = 0; t < cm.tri.length; t += 3) out.push(`f ${cm.tri[t] + 1} ${cm.tri[t + 1] + 1} ${cm.tri[t + 2] + 1}`);
  return new Blob([out.join('\n')], { type: 'text/plain' });
}
