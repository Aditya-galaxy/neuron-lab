import { defineConfig } from 'vite';
import fs from 'node:fs';
import path from 'node:path';

// dev only: POST /__save?name=clip.webm writes the body to ../media/ (used by the in-page demo recorder)
const devSave = {
  name: 'dev-save',
  apply: 'serve',
  configureServer(server) {
    server.middlewares.use('/__save', (req, res) => {
      const name = path.basename(new URL(req.url, 'http://x').searchParams.get('name') || 'clip.webm');
      const dir = path.resolve(__dirname, '..', 'media'); fs.mkdirSync(dir, { recursive: true });
      const out = fs.createWriteStream(path.join(dir, name));
      req.pipe(out); out.on('finish', () => { res.end('saved ' + name); });
    });
  },
};
// local-only data (927 MB of fine meshes among it) is copied with public/ and must never reach the site: drop it from every build
const dropLocal = {
  name: 'drop-local-data', apply: 'build',
  closeBundle() { const d = path.resolve(__dirname, 'dist'); for (const f of ['data/hires', 'data/hires2', 'data/hires3', 'data/meshes', 'test']) fs.rmSync(path.join(d, f), { recursive: true, force: true }); },
};
export default defineConfig({ plugins: [devSave, dropLocal], build: { rollupOptions: { input: { main: path.resolve(__dirname, 'index.html'), tour: path.resolve(__dirname, 'tour.html'), viewer: path.resolve(__dirname, 'viewer.html'), zoom: path.resolve(__dirname, 'zoom.html') } } } });
