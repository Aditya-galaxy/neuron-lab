// Run the viewer's segmentation worker (web/src/viewer/seg.worker.js) under Node on a raw volume, for testing.
//   node scripts/seg_harness.mjs in.u16 Z,Y,X vz,vy,vx '{"sigma":1,"split":true}' out.i32
import fs from 'node:fs';
const [inp, shp, vox, opt, out] = process.argv.slice(2);
const shape = shp.split(',').map(Number), voxel = vox.split(',').map(Number), o = JSON.parse(opt || '{}');
const raw = new Uint16Array(fs.readFileSync(inp).buffer.slice(0));
let done = null;
const self = { postMessage: (m) => { if (m.type === 'progress') return; if (m.type === 'error') { console.error(m.msg); process.exit(1); } if (m.type === 'preview' || m.type === 'done') done = m; } };
new Function('self', fs.readFileSync(new URL('../web/src/viewer/seg.worker.js', import.meta.url), 'utf8'))(self);
const t0 = Date.now(), base = { raw, shape, voxel, sigma: o.sigma ?? Math.min(...voxel), key: 'k' };
self.onmessage({ data: { cmd: 'preview', ...base } });
const thr = o.thr ?? done.otsu;
self.onmessage({ data: { cmd: 'run', ...base, thr, split: o.split ?? true, diameter: o.diameter ?? null, minVol: o.minVol ?? null, h: o.h ?? null, hFrac: o.hFrac, dropEdge: false, extra: [] } });
fs.writeFileSync(out, Buffer.from(done.labels.buffer));
console.log(JSON.stringify({ n: done.objs.length, seeds: done.seeds, thr: +thr.toFixed(1), diameter: done.diameter && +done.diameter.toFixed(2), minVol: done.minVol && +done.minVol.toFixed(1), s: (Date.now() - t0) / 1000 }));
