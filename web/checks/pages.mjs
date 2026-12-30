// Opens the built pages in Chrome and uses them. Requests to other sites are blocked, so only our own files count.
//   node checks/pages.mjs [folder]      (needs Google Chrome; set CI=1 for software rendering)
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core'; import { fixCells, fitOutlines } from './fixcells.mjs'; import { openLabels } from './openlabels.mjs'; import { a11y } from './a11y.mjs';
const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), dist = path.resolve(process.argv[2] || path.join(web, 'dist'));
const TYPE = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.png': 'image/png', '.wasm': 'application/wasm' };
const server = http.createServer((q, r) => {
  let f = path.join(dist, decodeURIComponent(new URL(q.url, 'http://x').pathname)); if (f.endsWith(path.sep)) f += 'index.html'; if (!fs.existsSync(f)) f += '.html';
  if (!f.startsWith(dist) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'content-type': TYPE[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r);
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok)); const home = `http://127.0.0.1:${server.address().port}`;
// a browser per check: Chrome 159 on macOS quits by itself about 30 s after a script starts it, even on an empty page
const launch = () => chromium.launch({ channel: 'chrome', args: process.env.CI ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] : [] });

let failed = 0;
function must(ok, what) { if (!ok) throw new Error(what); }
async function check(name, url, job, { quiet = false } = {}) {
  if (process.env.ONLY && !name.includes(process.env.ONLY)) return; // ONLY=tour runs the checks with “tour” in the name
  const t = Date.now(), wrong = [], browser = await launch(), page = await browser.newPage({ viewport: { width: 1000, height: 640 } }); page.setDefaultTimeout(150e3);
  await page.route((u) => u.origin !== home && u.protocol.startsWith('http'), (r) => r.abort());
  page.on('crash', () => wrong.push('the page crashed'));
  page.on('pageerror', (e) => wrong.push('page error: ' + e.message));
  page.on('console', (m) => { if (quiet !== 'console' && m.type() === 'error' && (m.location().url || home).startsWith(home)) wrong.push('console error: ' + m.text().slice(0, 200)); });
  page.on('response', (r) => { if (r.url().startsWith(home) && r.status() >= 400) wrong.push(`${r.status()} ${new URL(r.url()).pathname}`); });
  try { await job(page, () => page.goto(home + url)); if (quiet !== true) must(!wrong.length, [...new Set(wrong)].slice(0, 5).join('; ')); console.log(`✓ ${name} (${((Date.now() - t) / 1e3).toFixed(0)} s)`); }
  catch (e) { failed++; console.log(`✗ ${name}: ${e.message.split('\n')[0]}`); }
  await browser.close();
}
const opened = (page) => page.waitForFunction(() => !document.getElementById('loading'));

await Promise.all([
  check('home page opens', '/', async (page, open) => { await open(); must(await page.locator('h1').first().isVisible(), 'no heading'); must(await page.locator('a[href="/tour"]').count(), 'no link to the tour'); await a11y(page, 'the home page'); await page.setViewportSize({ width: 390, height: 800 }); await a11y(page, 'the home page on a phone'); await page.goto(home + '/404.html'); await a11y(page, 'the “not found” page'); }),

  check('human zoom opens with its steps', '/zoom', async (page, open) => {
    await open(); await page.waitForFunction(() => document.getElementById('loading').classList.contains('hidden'));
    const n = await page.locator('#rail > *').count(); must(n >= 20, `only ${n} steps`); await a11y(page, 'the human zoom');
  }),

  check('viewer opens a small 3D TIFF', '/viewer', async (page, open) => {
    await open(); const [W, H, D] = [12, 10, 3], head = 8, img = W * H, tag = (t, y, v) => { const b = Buffer.alloc(12); b.writeUInt16LE(t, 0); b.writeUInt16LE(y, 2); b.writeUInt32LE(1, 4); b.writeUInt32LE(v, 8); return b; };
    const parts = [Buffer.from([0x49, 0x49, 42, 0, 8, 0, 0, 0])]; const ifd = 2 + 12 * 9 + 4;
    for (let z = 0; z < D; z++) { const at = head + z * (ifd + img), n = Buffer.alloc(2), nx = Buffer.alloc(4); n.writeUInt16LE(9); nx.writeUInt32LE(z < D - 1 ? at + ifd + img : 0);
      parts.push(n, tag(256, 4, W), tag(257, 4, H), tag(258, 3, 8), tag(259, 3, 1), tag(262, 3, 1), tag(273, 4, at + ifd), tag(277, 3, 1), tag(278, 4, H), tag(279, 4, img), nx, Buffer.from(Array.from({ length: img }, (_, k) => (k * 7 + z * 40) % 256))); }
    const evil = 'small <img src=x onerror=document.title=String.fromCharCode(33)>'; await page.setInputFiles('#ozxIn', { name: evil + '.tif', mimeType: 'image/tiff', buffer: Buffer.concat(parts) });
    await page.waitForFunction(() => window.__viewer.S.geo); const s = await page.evaluate(() => [...window.__viewer.S.geo.shape].join('×')); must(s === `${D}×${H}×${W}`, 'read as ' + s);
    must((await page.locator('#chanList .lname').textContent()).includes('<img'), 'the name of the file is not shown as it is'); must(!(await page.locator('#app img[src=x]').count()), 'the name of a file was run as HTML');
    await a11y(page, 'the Viewer');
  }),

  check('viewer checks and fixes cells, undoes, resumes and exports', '/viewer?practice', async (page, open) => { await fixCells(page, open); await a11y(page, 'the cell fixer');
    const cur = () => page.evaluate(() => { const E = window.__viewer.seg.fix.E; return JSON.stringify([E.cur, E.log.length, [...E.state]]); }), was = await cur(); await page.locator('#chanList .lname').last().focus(); // Enter on a layer picks the layer, twice, and leaves the cells alone
    await page.keyboard.press('Enter'); await page.keyboard.press('Enter'); must(await page.evaluate(() => window.__viewer.S.selLayer === 0 && document.activeElement.matches('#chanList .lname')), 'Enter on a layer does not pick it and stay there'); must((await cur()) === was, 'Enter on a layer changed a cell');
    await a11y(page, 'the settings of an image layer'); }, { quiet: 'console' }),

  check('viewer opens Cellpose files, explains what it cannot open, and prepares a report', '/viewer', async (page, open) => { await openLabels(page, open); }, { quiet: 'console' }),

  check('viewer start page: buttons readable, both files together, a note on phones', '/viewer', async (page, open) => {
    await open(); const low = await page.evaluate(() => { const L = (c) => { const v = c.match(/[\d.]+/g).slice(0, 3).map((x) => (x /= 255) <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; }; return [...document.querySelectorAll('button.primary, #hello .fmt')].map((b) => { const s = getComputedStyle(b), bg = b.matches('button') ? s.backgroundColor : 'rgb(0,0,0)', [x, y] = [L(s.color), L(bg)].sort((a, b) => b - a); return [b.textContent.slice(0, 30), +((x + 0.05) / (y + 0.05)).toFixed(2)]; }).filter((x) => x[1] < 4.5); });
    must(!low.length, 'too little contrast: ' + JSON.stringify(low)); must(await page.locator('[data-act=openBoth]').isVisible(), 'no button for image and labels together'); must(await page.locator('#smallNote').isHidden(), 'the phone note shows on a computer');
    const [ch] = await Promise.all([page.waitForEvent('filechooser'), page.click('[data-act=openBoth]')]); must(ch.isMultiple(), 'only one file can be chosen');
    await a11y(page, 'the start page'); await page.setViewportSize({ width: 375, height: 700 }); must(await page.locator('#smallNote').isVisible(), 'no note on a phone'); const fits = await page.evaluate(() => document.getElementById('hello').getBoundingClientRect().right <= innerWidth); must(fits, 'the start page is wider than the phone'); await a11y(page, 'the start page on a phone');
  }),

  check('viewer fits loose outlines to the image', '/viewer?practice', fitOutlines),

  check('cortex tour says so when data is missing', '/tour', async (page, open) => {
    await page.route(/activity\.bin|\.drc$/, (r) => r.fulfill({ status: 404 })); await open(); await opened(page);
    await page.waitForFunction(() => /^Could not load activity, some cell shapes/.test(document.getElementById('pending').textContent));
  }, { quiet: true }),
]);

// on its own: 5.3 million triangles are heavy without a graphics card
await check('cortex tour loads and survives a stuck download', '/tour', async (page, open) => {
  let asked = 0; await page.route('**/cells/43.drc', (r) => (++asked === 1 ? undefined : r.continue())); // the first try never gets an answer
  await open(); await opened(page); await page.waitForFunction(() => { const p = document.getElementById('pending'); return /^Could not/.test(p.textContent) || (p.classList.contains('hidden') && window.__lab.meshes > 0); });
  const said = await page.locator('#pending').textContent(); must(!said, `the page says "${said}"`);
  const n = await page.evaluate(() => window.__lab.meshes); must(n === 148, `${n} of 148 shapes`); must(asked === 2, `the stuck shape was asked for ${asked} times, not 2`);
  must(await page.locator('#vrBtn').isHidden(), 'the VR button shows without a headset');
});
await check('cortex tour clicks pick what is shown', '/tour', async (page, open) => { // apart from the one above, so that each stays well under 30 s
  await open(); await opened(page); await page.waitForFunction(() => document.getElementById('pending').classList.contains('hidden') && window.__lab.meshes === 148);
  const sweep = (mode, dots) => page.evaluate(async ([mode, dots]) => {
    const $ = (i) => document.getElementById(i), cv = window.__lab.renderer.domElement; cv.setPointerCapture = cv.releasePointerCapture = () => {};
    document.querySelector(`[data-mode=${mode}]`).click(); const before = $('showSomas').checked; if (dots !== null && before !== dots) $('showSomas').click();
    const shapes = new Set((await (await fetch('/data/neurons.json')).json()).neurons.filter((x) => x.mesh).map((x) => x.i)), r = { before, shape: 0, dot: 0, at: null };
    for (let x = 240; x < 960; x += 40) for (let y = 90; y < 540; y += 45) {
      window.__lab.select(-1); for (const t of ['pointerdown', 'pointerup']) cv.dispatchEvent(new PointerEvent(t, { clientX: x, clientY: y, bubbles: true, pointerId: 1, pointerType: 'mouse' }));
      const s = window.__lab.S.selected; if (s < 0) continue; if (shapes.has(s)) { r.shape++; r.at = [x, y]; } else r.dot++;
    }
    window.__lab.select(-1); return r;
  }, [mode, dots]);
  const two = await sweep('fluor', null), em = await sweep('em', null), on = await sweep('em', true), tissue = await sweep('tissue', null);
  must(two.before && two.dot && two.shape, 'two-photon: clicks should pick dots and shapes, got ' + JSON.stringify(two));
  must(!em.before && !tissue.before, 'the dots should start switched off in the tissue views');
  must(em.shape && !em.dot && !tissue.dot, 'clicks picked hidden cells: ' + JSON.stringify({ em, tissue })); must(on.dot, 'switching the dots on did nothing');
  await page.evaluate(() => { document.querySelector('[data-mode=em]').click(); if (document.getElementById('showSomas').checked) document.getElementById('showSomas').click(); });
  await page.mouse.click(...em.at); await page.waitForFunction(() => window.__lab.S.selected >= 0, null, { timeout: 20e3 }); // and once with a real mouse
  must(await page.locator('#info').isVisible(), 'the panel of the clicked neuron did not open');
});
await check('cortex tour gives a clicked neuron its finer shape', '/tour', async (page, open) => {
  await open(); await opened(page); await page.waitForFunction(() => document.getElementById('pending').classList.contains('hidden') && window.__lab.meshes > 0); await page.evaluate(() => document.querySelector('[data-mode=em]').click());
  // the clicked neuron gets its finer shape; only the last four keep it
  const tri = (i) => page.evaluate((i) => window.__lab.triangles(i), i), idle = () => page.waitForFunction(() => document.getElementById('pending').classList.contains('hidden'));
  await idle(); const cells = await page.evaluate(async () => { window.__lab.select(-1); return (await (await fetch('/data/neurons.json')).json()).neurons.filter((x) => x.mesh).map((x) => x.i).slice(-6); });
  const seen = {}; for (const i of cells) { await page.evaluate((i) => window.__lab.select(i), i); await idle(); seen[i] = await tri(i); }
  const now = await Promise.all(cells.map(tri)), light = now.slice(0, 2), kept = now.slice(2);
  must(cells.slice(0, 2).every((i, k) => seen[i] > 4 * light[k]), 'a clicked neuron did not get a finer shape and then give it back: ' + JSON.stringify({ seen, now }));
  must(cells.slice(2).every((i, k) => kept[k] === seen[i]), 'the last four clicked neurons did not keep the finer shape: ' + JSON.stringify({ seen, now }));
  await a11y(page, 'the cortex tour');
});
server.close();
if (failed) { console.error(`\n${failed} check${failed > 1 ? 's' : ''} failed`); process.exit(1); }
console.log('\nall page checks passed');
