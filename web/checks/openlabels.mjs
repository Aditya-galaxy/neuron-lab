// Opening cell labels: a Cellpose _seg.npy (written by numpy, see scripts/make_test_npy.py --check-file), what the page says
// about files it cannot use, and the problem report.
import fs from 'node:fs'; import { labelTiff } from '../src/viewer/labeltiff.js';
const must = (ok, what) => { if (!ok) throw new Error(what); };
const box = (a) => a % 10 >= 2 && a % 10 < 8, cell = (z, y, x) => (box(y) && box(x) && z >= 2 && z < 8 ? (1 + Math.floor(y / 10) * 3 + Math.floor(x / 10)) * 37 : 0);
const tif = async (name, shape, f) => { const a = new Int32Array(shape[0] * shape[1] * shape[2]); for (let z = 0, i = 0; z < shape[0]; z++) for (let y = 0; y < shape[1]; y++) for (let x = 0; x < shape[2]; x++) a[i++] = f(z, y, x); return { name, mimeType: 'image/tiff', buffer: Buffer.from(await labelTiff(a, shape, [1, 0.5, 0.5]).blob.arrayBuffer()) }; };

export async function openLabels(page, open) {
  await open(); const npy = { name: 'secret-patient_seg.npy', mimeType: 'application/octet-stream', buffer: fs.readFileSync(new URL('./files/cells_seg.npy', import.meta.url)) }, img = await tif('secret-patient.tif', [10, 30, 30], (z, y, x) => (cell(z, y, x) ? 900 : 100) + ((z * 7 + y * 5 + x * 3) % 11));
  const said = (re) => page.waitForFunction((s) => new RegExp(s, 'i').test(document.getElementById('toast').textContent) && !document.getElementById('toast').classList.contains('hidden'), re.source, { timeout: 6000 }).catch(async () => { throw new Error(`expected a message like ${re}, got: ${await page.locator('#toast').textContent()}`); });
  // files that cannot be opened say what to do instead
  await page.setInputFiles('#ozxIn', npy); await said(/these are cell labels.*Drop the image/); await page.setInputFiles('#ozxIn', { name: 'a.czi', mimeType: '', buffer: Buffer.from('x') }); await said(/CZI files cannot be opened directly.*Fiji/);
  // the image and the Cellpose file dropped together
  await page.setInputFiles('#ozxIn', [img, npy]); await page.waitForFunction(() => window.__viewer.seg.fix.E.N);
  const got = await page.evaluate(() => { const { G } = window.__viewer.seg, m = new Map(G.res.objs.map((o) => [o.id, o.fid])); return Array.from(G.res.labels, (v) => (v ? m.get(v) : 0)); }); let bad = 0; for (let z = 0, i = 0; z < 10; z++) for (let y = 0; y < 30; y++) for (let x = 0; x < 30; x++, i++) if (got[i] !== cell(z, y, x)) bad++; must(got.length === 9000 && !bad, `${bad} voxels of the Cellpose file differ`);
  // Cellpose's arrows in the file: the one cell they do not fit is listed
  const unsure = await page.evaluate(() => { const { E } = window.__viewer.seg.fix; return { used: !!E.arrows, ids: E.list.filter((x) => x.why.some((w) => w.kind === 'flow')).map((x) => window.__viewer.seg.G.res.byId.get(x.id).fid) }; }); must(unsure.used && unsure.ids.join() === '185', 'cells Cellpose was unsure of: ' + JSON.stringify(unsure));
  // labels that do not fit: the reason, and the cells already open stay
  for (const [f, re] of [[await tif('turned_mask.tif', [30, 10, 30], () => 1), /another order/], [await tif('half_mask.tif', [10, 15, 15], () => 1), /resized/], [await tif('one_mask.tif', [1, 30, 30], () => 1), /one slice/], [await tif('yesno_mask.tif', [10, 30, 30], (z, y, x) => (cell(z, y, x) ? 255 : 0)), /same value \(255\)/], [{ ...npy, buffer: npy.buffer.subarray(0, 4000) }, /ends too early/]]) { await page.setInputFiles('#labIn', f); await said(re); }
  must((await page.evaluate(() => window.__viewer.seg.G.res.objs.length)) === 9, 'a refused label file changed the open cells');
  // the report: from the message, with useful facts and nothing that names the file
  await page.click('#toast button'); const text = await page.inputValue('#repText'); must(/30 × 30 × 10 voxels/.test(text) && /Cells: 9, from a numpy or Cellpose/.test(text) && /Last error: use the labels: the file ends too early/.test(text) && /Cellpose’s own prediction: used/.test(text) && /0\.5 × 0\.5 × 1 µm/.test(text), 'the report misses facts: ' + text); must(!/secret|patient/i.test(text), 'the report names the file: ' + text);
  await page.fill('#repSay', 'It missed a cell & more'); await page.evaluate(() => { window.open = (u) => { window.OPENED = u; }; Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t) => { window.COPIED = t; } }, configurable: true }); });
  await page.click('[data-act=repGit]'); const u = new URL(await page.evaluate(() => window.OPENED)); must(u.pathname === '/Aditya-galaxy/neuron-lab/issues/new' && u.searchParams.get('title') === 'It missed a cell & more' && u.searchParams.get('body').includes(text.split('\n')[3]), 'the GitHub link is wrong: ' + u);
  await page.click('[data-act=repCopy]'); must((await page.evaluate(() => window.COPIED)) === `It missed a cell & more\n\n${text}`, 'copy gives other text'); return text;
}
