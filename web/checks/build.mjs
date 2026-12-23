// Is web/dist fit to publish? Runs on GitHub after each push and, through firebase.json's "predeploy", before every deploy.
//   node checks/build.mjs [folder]
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), dist = path.resolve(process.argv[2] || path.join(web, 'dist'));
const bad = [], walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
if (!fs.existsSync(path.join(dist, 'index.html'))) { console.error('✗ no build in ' + dist + ': run npx vite build'); process.exit(1); }
const files = walk(dist).map((f) => ({ f, rel: path.relative(dist, f), st: fs.statSync(f) })), has = (p) => files.some((x) => x.rel === p), mb = (n) => (n / 1e6).toFixed(0) + ' MB';

// local working files (hires3 alone is 927 MB and was once published by mistake)
const local = files.filter((x) => /^(data\/(hires|meshes|raw)|test\/|figures\.html)/.test(x.rel) || /\.(log|py|map)$/.test(x.rel));
if (local.length) bad.push(`${local.length} local-only files (${mb(local.reduce((a, x) => a + x.st.size, 0))}), for example ${local[0].rel}`);
const total = files.reduce((a, x) => a + x.st.size, 0);
if (total > 260e6) bad.push(`the build is ${mb(total)}; it is normally about 240 MB, so something extra got in (raise this limit if it is meant)`);

// the pages, and every file of ours they point to
for (const p of ['index', 'tour', 'zoom', 'viewer', '404']) {
  if (!has(p + '.html')) { bad.push(`${p}.html is missing`); continue; }
  const html = fs.readFileSync(path.join(dist, p + '.html'), 'utf8');
  for (const [, u] of html.matchAll(/(?:src|href)="(\/[^"#?]*)/g)) { const r = decodeURIComponent(u.slice(1)); if (r && !has(r) && !has(r + '.html')) bad.push(`${p}.html points to ${u}, which is not in the build`); }
}

// the tour's data belongs together
if (has('data/neurons.json')) {
  const m = JSON.parse(fs.readFileSync(path.join(dist, 'data/neurons.json'))), size = (p) => files.find((x) => x.rel === p)?.st.size;
  const want = m.neurons.filter((n) => n.mesh).map((n) => n.i), lost = ['cells', 'fine'].flatMap((d) => want.filter((i) => !size(`data/${d}/${i}.drc`)).map((i) => `${d}/${i}`));
  if (want.length !== m.meshes) bad.push(`neurons.json promises ${m.meshes} shapes but marks ${want.length}`);
  if (lost.length) bad.push(`cell shapes missing or empty: ${lost.slice(0, 8).join(', ')}${lost.length > 8 ? '…' : ''} (${lost.length})`);
  if (size('data/activity.bin') !== m.neurons.length * m.bins) bad.push('activity.bin does not fit neurons.json');
  if (size('data/edges.bin') !== m.edges * 12) bad.push('edges.bin does not fit neurons.json');
} else bad.push('data/neurons.json is missing');

// a build older than the code would publish yesterday's site
if (!process.argv[2]) {
  const built = fs.statSync(path.join(dist, 'index.html')).mtimeMs, src = [...walk(path.join(web, 'src')), ...['index', 'tour', 'zoom', 'viewer'].map((p) => path.join(web, p + '.html')), path.join(web, 'vite.config.js')];
  const newer = src.filter((f) => fs.statSync(f).mtimeMs > built); if (newer.length) bad.push(`${path.relative(web, newer[0])} changed after the build: run npx vite build`);
}
if (bad.length) { console.error('✗ do not publish this build:\n' + bad.map((b) => '  - ' + b).join('\n')); process.exit(1); }
console.log(`✓ build is fit to publish: ${files.length} files, ${mb(total)}`);
