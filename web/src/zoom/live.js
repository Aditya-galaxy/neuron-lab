// Explore (milestone 7): open any synapse of the neuron at 4 nm, read live from the public H01 bucket in the browser.
// The same crop as the shipped synapses (milestones 3 and 6): 640 × 640 pixels of 4 nm (2.56 µm), 9 sections of 33 nm
// around the synapse; outlines from the 8 nm segmentations. Readers: the viewer's own sharded precomputed reader
// (JPEG chunks) and compressed_segmentation decoder, checked against the Python build on the shipped crops.
import { openPrecomputed, openSegmentation, openAnnotationIndex } from '../viewer/precomputed.js';

const H = 'gs://h01-release/data/20210601/';
export const HALF = 320, NZ = 4; // 4 nm px each side; sections each side
const rnd = (v) => { const f = Math.floor(v), d = v - f; return d > 0.5 || (d === 0.5 && f % 2 !== 0) ? f + 1 : f; }; // round half to even, as numpy (the shipped crops)
let em = null, pr = null, c3 = null, ann = null;
export const open = () => Promise.all([
  em || openPrecomputed(H + '4nm_raw').then((v) => (em = v)),
  pr || openSegmentation(H + 'proofread_104').then((v) => (pr = v)),
  c3 || openSegmentation(H + 'c3').then((v) => (c3 = v)),
  ann || openAnnotationIndex(H + 'c3/synapses/precomputed').then((v) => (ann = v)),
]);

/** One synapse annotation (single-annotation encoding): 2 points (6 float32), the type (uint32), then for each
 *  relationship (pre, post) a uint32 count and that many uint64 segment ids. */
export async function annotation(id) {
  await open(); const b = await ann.get(id); if (!b) return null;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), pts = Array.from({ length: 6 }, (_, k) => v.getFloat32(4 * k, true)), type = v.getUint32(24, true);
  let o = 28; const rels = [];
  for (let r = 0; r < 2; r++) { const n = v.getUint32(o, true); o += 4; const ids = []; for (let k = 0; k < n; k++, o += 8) ids.push(v.getBigUint64(o, true)); rels.push(ids); }
  return { pts, type, pre: rels[0], post: rels[1] };
}

/** self, partner: annotation points (8, 8, 33 nm units) of this neuron's side and the partner's side; annId: the c3
 *  synapse annotation; input: whether the neuron is the postsynaptic side.
 *  Returns { em: Uint8Array per section (y, x, 640 × 640), mask: Uint8Array (z, y, x, 320 × 320 × 9; bit 1 = the neuron,
 *  bit 2 = the partner's c3 segment, named by the annotation), geometry in µm and the ids found }. */
export async function loadLive(cell, self, partner, annId, input, progress = () => {}) {
  await open();
  const A = await annotation(annId);
  if (A && [0, 1, 2].some((d) => A.pts[d] !== (input ? partner : self)[d] || A.pts[3 + d] !== (input ? self : partner)[d])) throw new Error('the annotation\'s points differ from the synapse list');
  const partnerId = A ? (input ? A.pre : A.post)[0] ?? null : null;
  const mid = [0, 1, 2].map((d) => (self[d] + partner[d]) / 2);
  const c4 = [rnd(mid[0]) * 2, rnd(mid[1]) * 2]; // 4 nm px, on the 8 nm grid
  const z0 = rnd(mid[2]), lo4 = [c4[0] - HALF, c4[1] - HALF], lo8 = [lo4[0] / 2, lo4[1] / 2], S4 = 2 * HALF, NS = 2 * NZ + 1;
  // image: region in µm, finest level
  em.setRegion({ min: [lo4[0] * 0.004, lo4[1] * 0.004, (z0 - NZ) * 0.033], max: [(lo4[0] + S4) * 0.004, (lo4[1] + S4) * 0.004, (z0 + NZ + 1) * 0.033] });
  const L0 = em.levels[0];
  if (Math.abs(L0.s.res[0] - 0.004) > 1e-9) throw new Error('unexpected finest scale ' + L0.s.res);
  const geo = { shape: [NS, HALF, HALF], voxel: [0.033, 0.008, 0.008], origin: [(z0 - NZ) * 0.033, lo8[1] * 0.008, lo8[0] * 0.008] };
  let parts = 0; const tick = () => progress(++parts / 3);
  const [img, P, C] = await Promise.all([em.loadChannel(0, 0, 32).then((v) => (tick(), v)), pr.labelsFor(geo, () => {}, 24).then((v) => (tick(), v)), c3.labelsFor(geo, () => {}, 24).then((v) => (tick(), v))]);
  const [Z, Y, X] = [L0.shape[2], L0.shape[3], L0.shape[4]];
  if (Z !== NS || Y !== S4 || X !== S4) throw new Error(`image box ${X}×${Y}×${Z}`);
  const ems = Array.from({ length: NS }, (_, k) => img.subarray(k * S4 * S4, (k + 1) * S4 * S4));
  const cellK = P.ids.findIndex((v) => v === BigInt(cell));
  // the partner: the c3 segment the annotation names on the other side
  const partK = partnerId === null ? -1 : C.ids.findIndex((v) => v === partnerId);
  const mask = new Uint8Array(NS * HALF * HALF);
  for (let i = 0; i < mask.length; i++) mask[i] = (cellK > 0 && P.labels[i] === cellK ? 1 : 0) | (partK > 0 && C.labels[i] === partK ? 2 : 0);
  const sq = [Math.floor(self[0]) - lo8[0], Math.floor(self[1]) - lo8[1], Math.round(self[2]) - (z0 - NZ)];
  // distance (nm, in its section) from this neuron's annotation point to the nearest pixel of the neuron
  let selfNm = null;
  if (sq.every((v, d) => v >= 0 && v < (d === 2 ? NS : HALF))) { let best = Infinity; const z = sq[2] * HALF * HALF;
    for (let y = 0; y < HALF; y++) for (let x = 0; x < HALF; x++) if (mask[z + y * HALF + x] & 1) best = Math.min(best, Math.hypot(x - sq[0], y - sq[1]));
    selfNm = Number.isFinite(best) ? Math.round(best * 8) : null; }
  return {
    ems, mask, z0, lo4, size_px: [S4, S4], slices: Array.from({ length: NS }, (_, k) => k - NZ),
    origin_um: [lo4[0] * 0.004, lo4[1] * 0.004], size_um: [S4 * 0.004, S4 * 0.004],
    mid_um: [mid[0] * 0.008, mid[1] * 0.008, mid[2] * 0.033], ctr_um: [(lo4[0] + HALF) * 0.004, (lo4[1] + HALF) * 0.004, (z0 + 0.5) * 0.033],
    partner_segment: partnerId === null ? null : String(partnerId), partner_in_crop: partK > 0, type: A?.type ?? null, cell_found: cellK > 0, self_nm: selfNm,
    scales: { em: L0.s.key, neuron: P.scale, partner: C.scale },
  };
}
