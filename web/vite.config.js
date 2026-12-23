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
// public/ is copied here rather than by Vite, because it also holds local-only data (927 MB of fine meshes) that must never reach the site
const LOCAL = ['data/hires', 'data/hires2', 'data/hires3', 'data/meshes', 'test'];
const copyPublic = {
  name: 'copy-public', apply: 'build',
  writeBundle() {
    const from = path.resolve(__dirname, 'public');
    fs.cpSync(from, path.resolve(__dirname, 'dist'), { recursive: true, mode: fs.constants.COPYFILE_FICLONE, filter: (f) => !LOCAL.includes(path.relative(from, f)) && !f.endsWith('.DS_Store') });
  },
};
export default defineConfig({ plugins: [devSave, copyPublic], build: { copyPublicDir: false, rollupOptions: { input: { main: path.resolve(__dirname, 'index.html'), tour: path.resolve(__dirname, 'tour.html'), viewer: path.resolve(__dirname, 'viewer.html'), zoom: path.resolve(__dirname, 'zoom.html') } } } });
