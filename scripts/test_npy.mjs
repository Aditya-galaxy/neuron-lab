// Compares web/src/viewer/npy.js with numpy, voxel by voxel: node scripts/test_npy.mjs FOLDER (made by make_test_npy.py)
import fs from 'node:fs'; import { readNpy } from '../web/src/viewer/npy.js';
const dir = process.argv[2], list = JSON.parse(fs.readFileSync(`${dir}/list.json`)); let bad = 0;
for (const [n, shape] of Object.entries(list)) {
  const size = fs.statSync(`${dir}/${n}.npy`).size, f = await fs.openAsBlob(`${dir}/${n}.npy`); let read = 0; const slice = f.slice.bind(f); f.slice = (a, b) => { read += Math.min(b, size) - a; return slice(a, b); };
  try { const t = new Uint32Array(Uint8Array.from(fs.readFileSync(`${dir}/${n}.raw`)).buffer), r = await readNpy(f); let d = r.labels.length === t.length && r.shape.join() === shape.join() ? 0 : -1; if (!d) for (let i = 0; i < t.length; i++) if (r.labels[i] !== t[i]) d++; if (d) bad++; console.log(d ? '✗' : '✓', n, r.shape.join('×'), `${d} differ`, `read ${(read / 1e3).toFixed(0)} of ${(size / 1e3).toFixed(0)} kB`); } catch (e) { bad++; console.log('✗', n, e.message); }
}
// broken and hostile files must give a plain message, never run or hang
const py = (s) => Buffer.concat([Buffer.from([0x93]), Buffer.from('NUMPY'), Buffer.from([1, 0]), (() => { const h = "{'descr': '|O', 'fortran_order': False, 'shape': (), }\n", b = Buffer.alloc(2); b.writeUInt16LE(h.length); return Buffer.concat([b, Buffer.from(h)]); })(), Buffer.from(s, 'latin1')]);
const seg = fs.readFileSync(`${dir}/${Object.keys(list).find((n) => /gui$/.test(n)) ?? Object.keys(list)[0]}.npy`);
for (const [what, b] of [['empty', Buffer.alloc(0)], ['text', Buffer.from('hello, this is not numpy')], ['cut short', seg.subarray(0, seg.length >> 1)], ['asks to run a command', py("\x80\x03cos\nsystem\nX\x04\x00\x00\x00ls /\x85R.")], ['old text pickle', py('(lp0\nI1\na.')]]) { try { await readNpy(new Blob([b])); bad++; console.log('✗', what, 'was accepted'); } catch (e) { console.log('✓', what, '→', e.message); } }
console.log(bad ? `${bad} failed` : 'all match'); process.exitCode = bad ? 1 : 0;
