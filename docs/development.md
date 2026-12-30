# Development

## Run
```
npm --prefix web install && npm --prefix web run assets   # once: MediaPipe runtime + hand model, served locally
npm --prefix web run dev                                  # http://localhost:5287
```
Rebuild the data (≈10 min, downloads ~500 MB to data/raw first — see scripts/build_data.py):
```
uv sync && uv run python scripts/build_data.py
uv run --no-project --with "numpy<2.3" --with scipy --with pymeshlab --with DracoPy python scripts/build_cells.py   # the cell shapes the site loads, from the fine meshes
uv run python scripts/proof_roots.py && uv run python scripts/build_synapses_all.py   # synapse scenes (~2 min each)
uv run python scripts/build_molecules.py                                             # PDB structures
```

## Deploy (maintainer only)
Firebase Hosting, site `neuronlab` in project `talkthrough-hybrid` (config in web/firebase.json):
```
cd web && npx vite build && npx firebase-tools deploy --only hosting:neuronlab --project talkthrough-hybrid
```
A first visit to the Cortex tour downloads about 11 MB of data (8.3 MB of it the 148 cell shapes); data files are cached for a day.

## Checks
`npm run check` in `web/` builds the site and runs both (about a minute; needs Google Chrome):

- `checks/build.mjs`: no local-only files, normal size, every linked file present, the tour's data complete, and the build newer than the code. Firebase runs it before every deploy and stops the deploy if it fails.
- `checks/fixcells.mjs` (run by `pages.mjs`): fixes all ten planted mistakes of the practice image with real clicks and compares
  with the true cells, then undo, redo, paint, fill, reload and continue, export and read back. It also checks that the main button
  never undoes the last fix, that Enter only moves on, and the warning about a result cut into slices.
- `checks/openlabels.mjs` (run by `pages.mjs`): opens a Cellpose-style `_seg.npy`, checks what the page says about files it cannot use, and
  the problem report. For the reader itself, `scripts/make_test_npy.py OUT` then `node scripts/test_npy.mjs OUT` compares it with numpy.
- `checks/a11y.mjs` (run by `pages.mjs`): runs [axe-core](https://github.com/dequelabs/axe-core) (WCAG 2.1 A and AA rules) on every page and on the cell fixer in use.
  It finds missing names and weak contrast. It cannot tell whether the site works well with a screen reader, which nobody has tested. The WCAG 2.2 rule of 24-pixel targets is left out: some controls are smaller.
- Text that comes from a file or a link (such as a channel name) must go through `esc()` in `src/viewer/html.js` before it is put into `innerHTML`; `pages.mjs` opens a file with HTML in its name.
- `checks/pages.mjs`: opens the home page, human zoom, Viewer (with a small 3D TIFF) and Cortex tour in Chrome with other sites blocked. In the tour it loads all 148 shapes with one download stuck, checks that clicks never pick hidden cells, and that a clicked neuron gets its finer shape.

GitHub runs them on every push (`.github/workflows/checks.yml`). It never sees files that git ignores, so only the check before a deploy can catch those.

## Demo video
`window.__lab.rec.start()` / `.stop('name.webm')` records the canvas with captions; the dev server saves it to
`media/` (dev-only middleware in `web/vite.config.js`). Convert it for X with
`ffmpeg -i media/demo.webm -c:v libx264 -crf 20 -pix_fmt yuv420p -movflags +faststart media/neuron-lab-demo.mp4`.

## Test images for the cell fixer (not in the repo)
The numbers in [check-and-fix.md](check-and-fix.md) and [viewer.md](viewer.md) come from public images. Download them from their
authors and unpack them under `data/raw/real/`; the exact paths are the `SETS` table in `scripts/cellpose_labels.py`.

- EmbedSeg releases (Mouse-Skull-Nuclei-CBG, Platynereis-Nuclei-CBG, Platynereis-ISH-Nuclei-CBG): https://github.com/juglab/EmbedSeg/releases
- StarDist `demo3D`: https://github.com/stardist/stardist

Then, in a Python 3.11 environment called `.venv-cp` with `cellpose<4` and `tifffile`:
```
.venv-cp/bin/python scripts/cellpose_labels.py star28
.venv-cp/bin/python scripts/judge_prep.py star28 && node scripts/judge_fix.mjs star28
# the same with Cellpose's own prediction: FLOWS=dir keeps the flow pictures, DUMP=file keeps the rows
FLOWS=out .venv-cp/bin/python scripts/cellpose_labels.py star28 && DUMP=out/star28.rows node scripts/judge_fix.mjs star28 && node scripts/judge_flow.mjs out out star28
```
`judge_prep.py` writes raw arrays of up to about 300 MB per image to `data/raw/real/cp/`; delete them after each run.
star27, skull and platy000 were used to choose settings. Judge a change on the other images, and say which you used.
