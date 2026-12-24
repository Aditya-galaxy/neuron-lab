# Neuron Lab

Explore a real piece of mouse visual cortex in 3D: 12,894 recorded neurons, 148 full 3D cell shapes,
8,128 measured synaptic connections, a real electron-microscope section, and each neuron's measured
response replayed over time. Built from the public MICrONS release (Allen Institute, Baylor, Princeton).

**Live: https://neuronlab.web.app** · viewer: https://neuronlab.web.app/viewer · gene level: https://neuronlab.web.app/#genes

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

## Deploy
Firebase Hosting, site `neuronlab` in project `talkthrough-hybrid` (config in web/firebase.json):
```
cd web && npx vite build && npx firebase-tools deploy --only hosting:neuronlab --project talkthrough-hybrid
```
A first visit to the Cortex tour downloads about 11 MB of data (8.3 MB of it the 148 cell shapes); data files are cached for a day.

## Controls
Drag to rotate, scroll to zoom, click a neuron for details. Space = play, 1/2/3 = view mode, R = reset.
✋ Hands: pinch + move to rotate, pinch with both hands to zoom (webcam, runs locally).
🎙 Voice (Chrome only): play, pause, two photon, electron, tissue, layer four, all layers, orientation, reset.

## Virtual probe

Press **P** (or the Probe button) to drop a probe into the recorded cortex. It opens on the spot with the most measured
wiring; click anywhere to move it, and drag the slider to set the radius. For the neurons inside the sphere it reports:

- how many there are, by layer, and their density (recorded cells per mm³)
- measured connections and synapses between them. Every measured connection starts at one of the 148 proofread cells, so
  a probe with no proofread cells inside shows none
- mean pairwise Pearson correlation of their trial-averaged responses
- shared orientation preference (circular mean on doubled angles, with agreement R from 0 to 1) and mean OSI
- the mean response trace, the nearest cells (click one to select it), and a CSV of every cell inside with all 120 bins

It is a readout of the dataset, not an electrical recording. Responses are scaled 0–1 per cell, so amplitudes are not
compared across cells; correlation does not depend on that scaling. The numbers were checked against an independent
numpy computation on the same files.

## Zoom into a synapse
Click a proofread neuron (one with a full shape). Its info panel lists real synapses you can fly into.
Each opens a 4 × 4 × 3.2 µm cube: 21 real electron-microscope sections (8 nm/pixel, 40 nm apart) and
3D surfaces rebuilt from the segmentation for the sending axon (amber), the receiving cell (blue), ~30
neighbouring processes (grey), and every synaptic cleft in the cube (red; this synapse's cleft glows).
The 3D is cut at the current section, so shapes line up with the image. Use [ and ] to step through sections.

How the synapses were found: the full v1300 synapse table is one 20 GB gzip stream (~12 h to download
here), so `scripts/build_synapses_all.py` finds them directly. It takes pairs the published connection
table lists as connected, finds where the sending cell comes within 250 nm of the receiving cell, and
keeps a contact only if the cleft segmentation has a cleft touching both cells. Direction comes from
the connection table.

## Go deeper: molecules (a model)
From a synapse, "Go deeper" opens a 240 × 240 nm patch at the centre of its cleft, shown as a cutaway through
the release site. Press Release (or Space) to fire a vesicle. A caption and a real-time clock walk through 7 steps:
Ca²⁺ enters through channels → SNAREs zip and close the gap → a fusion pore opens → the vesicle collapses into the
membrane (area-conserving: the presynaptic membrane moves outward to make room) → glutamate crosses the cleft →
bound AMPA receptors light up and let Na⁺ through → unbinding, and a fresh vesicle docks.
- Real: protein shapes, atom by atom, from the PDB: AMPA receptor 3KG2, NMDA receptor 4PE5, SNARE complex 1SFC
  (`scripts/build_molecules.py` orients them in the membrane); cleft ~20 nm; vesicle ~40 nm; this cleft's area,
  measured from the segmentation.
- Model: protein counts and positions (16 receptors in a nanocluster), 2,000 glutamate drawn (estimates are
  ~2,000–8,000 per vesicle), ions (drawn far larger than real), the membrane geometry, and timing. The clock
  shows roughly when each step happens after a spike (~5 ms in all); the film runs ~2,000× slower, and molecules move
  slower still. Water and most other proteins (synaptotagmin, complexin, transporters…) are not shown.
- Why not real vesicles: at 8 nm/pixel the vesicles in this scan are too faint to detect reliably, so none are claimed.

## Deepest level: DNA → RNA → protein (a model of one real gene)

From the molecular view, **🧬 Where do receptors come from?** (or press **G**) follows the AMPA receptor back to its
gene. Direct link: `/#genes`. Seven steps, with the real sequence shown letter by letter in the panel:

1. **Gene** — mouse *Gria2* on chromosome 3, 122,778 letters, encoding GluA2
2. **Transcription** — RNA polymerase II unwinds the helix and copies the real genomic DNA from the transcription start
3. **RNA editing** — the intron folds back onto exon 11 and ADAR2 turns codon 607 from CAG (Q) into CIG, read as CGG (R)
4. **Splicing** — introns (about 92% of the gene) loop out and are removed; the exons join
5. **Export** — the mRNA leaves the nucleus through a nuclear pore
6. **Translation** — a ribosome on the ER reads it at real speed (~5 amino acids per second), the 21-amino-acid signal
   peptide threads into the ER, then sped up to all 883 amino acids
7. **Assembly** — four subunits come together into the receptor (PDB 3KG2), the same channel that opens at the synapse

Real: every letter (NCBI RefSeq NM_013540.4 and NC_000069.7, fetched and checked by `scripts/build_gene.py`: the coding
sequence translates to NCBI's protein exactly, codon 607 is CAG, exon 1 matches the chromosome and intron 1 starts with
GT), exon lengths, the editing site, the signal peptide and the receptor's atoms. Model: the shapes of the polymerase,
ribosome, pore and ADAR2, intron lengths, chain folding and the timing (each step's real duration is in its caption).

## Viewer: open your own OME-Zarr or TIFF
`/viewer.html` (linked from the tour) opens OME-Zarr images (NGFF v0.4 / zarr v2 and v0.5 / zarr v3, including sharded
arrays) from a URL, a local `.zarr` folder (button or drag and drop; read in place, nothing is uploaded), or a zipped `.ozx`.
Layout follows desktop scientific viewers (napari, Fiji): a menu bar (File, View, Analyze, Help, with the usual
shortcuts), a layers list (one row per channel with visibility, colour and contrast limits; reconstructed objects appear as
a labels layer), the 3D canvas with a tool bar (Inspect, Point, Line, Sphere), a tabbed side panel (Slices, Measurements,
Objects, Image) and a status bar with cursor position, raw values, voxel size and metadata warnings.
It also opens TIFF stacks: plain multi-page TIFF, ImageJ hyperstacks (channels, slices, frames, spacing, unit), OME-TIFF
(dimension order, physical sizes, channel names and colours) and BigTIFF, from a file or URL. A TIFF is read whole into
memory (up to ~2 billion voxels per channel); coarser levels are made by block averaging. Multi-file OME-TIFF and >4 GB
ImageJ files are not supported: save as OME-TIFF or convert with bioformats2raw. If a file has no pixel size (or a
wrong one), set it under the dataset info; every measurement and the segmentation then use it.
- 3D: maximum-intensity projection or translucent volume, up to 4 channels with colour, contrast, invert, gamma; crop per axis.
- Slices: XY, YZ, XZ at true physical aspect through a crosshair; hover shows raw values and position in µm.
- Resolution: picks the finest level that fits ~16.8 M voxels per channel, shows the coarsest level first as a preview.
- Share: `viewer.html?url=…` reopens a URL dataset (`&region=x0,y0,z0,x1,y1,z1` in µm for large volumes).
- Large EM volumes (Neuroglancer precomputed): open `gs://`, `s3://` or `https://` precomputed image layers, raw, JPEG
  or PNG chunks, unsharded or sharded (`neuroglancer_uint64_sharded_v1`, identity or murmurhash3 hash, gzip). The whole
  volume opens at a coarse scale; crop, then "Load crop at full detail" loads that box at the finest scale that fits.
  `gs://` is read through the Cloud Storage JSON API, which allows cross-origin reads of public buckets. Samples:
  MICrONS mouse visual cortex, H01 human temporal cortex, FlyEM hemibrain. Checked against CloudVolume: whole MICrONS
  at 4 µm (15.1 M voxels), a MICrONS crop at 8 × 8 × 40 nm (raw, gzip, sharded), an H01 crop at 4 × 4 × 33 nm
  (JPEG, sharded) and a hemibrain crop at 32 nm: identical voxel counts, sums and samples. The murmurhash3 path
  matches the `mmh3` library.
- Segmentation layers (Objects tab → Segmentation layer, or `&seg=` in the share link): reads a precomputed
  segmentation (`compressed_segmentation` or raw, uint64 or uint32, sharded or not) for the box that is loaded, at the
  coarsest scale that is at least as fine as the image, sampled at each image voxel centre (identity when the grids
  match). Labels show on the slices; hover shows the segment ID; click a cell on a slice or in 3D to select it, see its
  ID and voxel count, and isolate its surface ("Only selected"). Surfaces are built from those voxels in one pass over
  all labels (the dataset's own meshes are finer); above 20,000 segments in view only the slices are drawn. CSV export
  has one row per segment with its dataset ID. The samples come with MICrONS `seg_m1300`, H01 `c3` and hemibrain v1.2.
  Checked against CloudVolume: a MICrONS box at 8 × 8 × 40 nm (2.10 M voxels, 91 segments), a hemibrain box at 16 nm
  (2.10 M), an H01 box at 8 × 8 × 33 nm (1.05 M), a 24 nm grid sampled from the 16 nm MICrONS scale, and a hemibrain
  box hanging off the volume's edge: every voxel's ID identical. The viewer's own CSV for the MICrONS box gives the
  same voxel count and ID sum.
- Whole-cell meshes: for a selected segment, "Load whole-cell mesh" reads the dataset's own surface mesh
  (`neuroglancer_multilod_draco`, sharded; Draco decoded in the browser with three.js's decoder) at the finest level of
  detail under ~6 MB (other levels in the menu) and places it in the same coordinates as the loaded box, which is
  outlined and ringed in yellow. "Box view" / "Whole cell" switch the camera; "Mesh OBJ" saves it in µm. Checked against
  CloudVolume `mesh.get`: MICrONS segment 864691135502028213 at LOD 0 (979,588 vertices, 1,926,490 triangles) and
  LOD 2, and hemibrain body 5813059915 at LOD 1 (1,240,307 triangles): same vertex and triangle counts, bounding box
  and mean vertex position.
- Tested on: marmoset neurons, layer 1 axons, carp CT (OME-Zarr Open SciVis, v0.5 sharded), HeLa FIB-SEM
  (OpenOrganelle, v0.4 blosc), and a local 2-channel uint16 folder made by `scripts/make_test_omezarr.py`.
- Measure (keys I / P / L / S): Inspect (click a slice or the 3D view; in 3D it picks the brightest voxel along the ray in
  MIP, or where the ray turns 50% opaque in Volume mode), Point (values at a voxel), Line (length + per-channel intensity
  profile, trilinear), Sphere (voxel count, volume, mean, SD, min, max, sum of every voxel whose centre is inside).
  Positions are kept in µm, so measurements survive resolution changes and are recomputed on the level on screen.
  Export: measurements CSV (one row per measurement per channel) and line-profile CSV. Checked against numpy on the
  synthetic test image: identical counts, volumes, means, SDs, sums and profile values.
- Reconstruct (segment into 3D objects): pick a channel, smooth (Gaussian, σ in µm), threshold (Otsu, or drag with a
  magenta preview on the slices), fill holes in each slice, optionally split touching objects (watershed on the distance
  map from h-maxima seeds: a peak becomes its own object only if it rises 0.12 × the typical size above the saddle to a
  higher one; the typical size is estimated from the image when left blank), then filter by minimum volume and image
  edge. Each object gets a smoothed 3D surface you can click, a row in a sortable table (volume, equivalent diameter,
  surface area, sphericity, nearest neighbour, per-channel mean / sum / max) and a coloured outline on the slices.
  Export the table as CSV (with every setting used), the surfaces as OBJ in µm, and the label image as an
  ImageJ-calibrated TIFF (each voxel = its object's CSV id, 0 = background; 16-bit, or 32-bit above 65,535 objects) to
  check or continue in Fiji, napari or MorphoLibJ. The label TIFF is checked voxel-for-voxel and for voxel size with
  tifffile, and reopens in the viewer with its calibration. Runs in a Web Worker, on your machine.
  Volumes and intensities come from the voxels; surface area and sphericity come from the smoothed surface (estimates).

  Tested with default settings and the voxel size each dataset's authors publish (nothing tuned per dataset;
  `scripts/seg_harness.mjs` runs the same worker under Node, `scripts/bench_seg.py IMG:GT …` runs and scores a set;
  a match is IoU ≥ 0.5; counts are summed over all images of a set):

  | Data | Truth | Found | Matched | F1 | Mean IoU |
  |---|---|---|---|---|---|
  | Mouse skull nuclei, real light-sheet (EmbedSeg Mouse-Skull-Nuclei-CBG, test X2_right), expert labels | 38 | 37 | 32 | 0.85 | 0.82 |
  | same, scikit-image reference (Otsu, fill holes, h-maxima watershed), best of 12 settings | 38 | 39 | 32 | 0.83 | 0.81 |
  | Platynereis embryo nuclei, real light-sheet, 9 stacks at different stages (EmbedSeg Platynereis-Nuclei-CBG; voxel 2.031 × 0.406 × 0.406 µm), expert labels | 1,832 | 1,512 | 1,202 | 0.72 | 0.70 |
  | Platynereis nuclei, real confocal (EmbedSeg Platynereis-ISH-Nuclei-CBG, test X02; voxel 0.45 µm), expert labels | 163 | 145 | 93 | 0.60 | 0.71 |
  | Synthetic nuclei (`scripts/make_test_tiff.py`) | 36 | 35 | 35 | 0.99 | 0.98 |
  | Synthetic noisy, touching nuclei (StarDist `demo3D` test set, 3 stacks; z step taken as 2 × x from object shape) | 235 | 26 | 5 | 0.04 | 0.65 |
  | Human iPS cell nuclei, real confocal (Allen Institute for Cell Science, via scikit-image `cells3d`, ch. 2), no labels | – | 23 | visual check: nuclei and a mitotic cell separated; dim top slices give fragments | | |

  The split depth h was 0.15 × the typical size until the Platynereis sets were added; 0.12 scores at least as well on all
  three real sets (skull unchanged, Platynereis 0.69 → 0.72, ISH 0.52 → 0.60) and was chosen on these same images, so
  treat the table as a measurement of the defaults, not a held-out benchmark. Recall falls as embryos get denser
  (Platynereis F1 0.97 on the two youngest stacks, 0.62 on the oldest): crowded nuclei merge. The StarDist demo
  set fails because one global threshold marks twice the labelled foreground in its noisy, blurred images, so objects
  merge before splitting; learned models (StarDist, EmbedSeg, Cellpose) are the right tool there.

  Compared with Cellpose 3 (`scripts/bench_cellpose.py`, run in `.venv-cp`): pretrained `nuclei` and `cyto3`, no
  fine-tuning, in full 3D (`do_3D`, anisotropy from the voxel size) and as 2D slices joined across z (`CP_STITCH=0.25`).
  Cellpose gets the median annotated equivalent diameter of each set and a minimum size of a sphere of diameter / 6
  (the viewer's rule). F1 at IoU ≥ 0.5, counts summed per set:

  | Data | Ours | 3D nuclei | 3D cyto3 | slices nuclei | slices cyto3 |
  |---|---|---|---|---|---|
  | Mouse skull nuclei (38) | **0.85** | 0.56 | 0.73 | 0.24 | 0.67 |
  | Platynereis ISH confocal (163) | **0.60** | 0.05 | 0.22 | 0.00 | 0.04 |
  | StarDist demo3D, 3 stacks (235) | 0.04 | 0.36 | **0.57** | 0.30 | 0.04 |
  | Platynereis light-sheet, stacks 000 / 200 / 350 (628) | **0.71** | 0.19 | 0.05* | 0.06 | 0.57 |

  \* stacks 000 and 200 only (stack 350 did not finish); 3,622 objects found for 236 annotated. The skull set was run
  at 1 × 1 × 1 voxels (our result is the same at the published size; Cellpose did worse with it). On Apple silicon,
  Cellpose 3D took up to 43 min on one 113 × 660 × 700 stack. Our defaults were chosen on these images and Cellpose
  was not fine-tuned, so this compares the methods as shipped, not their best; a fine-tuning test needs held-out images.
  The one synthetic miss is two nuclei whose centres are 5.1 µm apart with 5 µm radii (half fused). Classical methods
  only: dim or unevenly lit regions (one global threshold) and crowded tissue need a learned model (planned). Files
  without a z step (cells3d) need it entered under the dataset info.

  ![Reconstructed hiPSC nuclei (cells3d, Allen Institute for Cell Science)](media/viewer-reconstruct.png)
- Not yet: annotation with notes, saving/loading sessions, HCS plates, labels (see `docs/pro-plan.md`).

### Check and fix a segmentation (first version)
For people who already have a 3D result from Cellpose, StarDist or Fiji and spend hours correcting it. Drop the image and
its label TIFF together (or File › Open Cell Labels), or press "try it on a synthetic image" (`/viewer?practice`).
- **Find:** every cell is measured and compared with the others in the image. The list gives a plain reason for each: looks
  merged (two centres joined by a neck), looks cut in two (much of its surface lies against one neighbour), in pieces,
  very large or small, one slice thick, an outline that does not follow the image, faint, or a bright spot with no label.
- **Fix:** merge, split (at the neck, or at points you click), delete, paint, erase, new cell, fill between painted slices.
  Painting never takes voxels from a neighbour unless you allow it. Undo and redo for every step.
- **Keep:** progress is saved in the browser (IndexedDB) per image and label file, and offered when the same two files are
  opened again. Exports: label TIFF (IDs from the file are kept, new cells get new IDs), measurements with a review
  column, and a log of every change (time, action, cells, voxels, place).
- Code: `web/src/viewer/cells.js` (pure functions), `fix.js` (edits and panel), `bigslice.js` (the large slice), `practice.js`.

- **Fit outline (F):** redraws a cell where its brightness falls halfway from its own typical value to what surrounds it. The
  proposed edge is shown in yellow first; "Fit all" does every loose outline as one step that can be undone.

How good is it? Tested on Cellpose 3 (cyto3) results against expert or known labels (IoU >= 0.5 = right). The outline rule was set on
three images (star27, skull, platy000) and then tested unchanged on six others: three *Platynereis* embryos, one
*Platynereis* confocal stack and two synthetic StarDist stacks, 1,098 cells of which 638 were wrong.

| Error | cells | found without the outline rule | found now |
|---|---|---|---|
| Badly drawn outline | 213 | 34 | 123 |
| Merged | 96 | 51 | 63 |
| Part of a cell | 253 | 86 | 109 |
| Not a cell | 76 | 61 | 67 |

- It flags 504 cells and 362 of them are wrong (72%). Before, it flagged 246 and 232 were wrong (94%): the list is longer now,
  and the extra cells that count as right are mostly drawn loosely.
- Where the outline was the main reason (265 cells with an expert cell to compare), fitting made 204 better and 44 worse (22 of them
  by more than 0.1 IoU). Median IoU went from 0.49 to 0.66, right cells from 130 to 218, and one right cell became wrong.
- It still misses 276 of the 638 wrong cells. Dim, crowded data is the weakest: on the confocal stack Cellpose got 8 of 256 cells
  right and the list found 81 of the 248 wrong ones.
- Suggestions of missed cells are unproven: on the first three images tested none of 7 matched an expert-labelled nucleus.
- Nobody outside this project has used the tool yet.
- To repeat: `scripts/cellpose_labels.py`, `judge_prep.py`, `judge_fix.mjs` (needs the test images in `data/raw/real`).

Speed: a 113 x 660 x 700 stack (52 million voxels, 230 cells) opened in 7 s, was checked in 2 s, and edits took under 0.2 s
on an Apple laptop. Limits: the image must fit in memory (640 cubed voxels at most), one time point at a time, labels must be
a TIFF of the same size as the image, and undo history ends when you press Done or reload.

## Human zoom (`/zoom`)
A guided zoom from a whole human brain into a slab of human cortex, measured data throughout
(https://neuronlab.web.app/zoom). Milestone 1 of `docs/human-zoom-plan.md`:

- **BigBrain** (Amunts et al. 2013; CC BY-NC-SA 4.0, so derived files here carry the same licence): the pial
  surface (simplified for display from 327,680 to 81,920 triangles per hemisphere), with the front third of the DKT
  "middle temporal gyrus" marked on both sides. One real coronal section is shown where it was cut: the published 80 µm
  level for the whole section, and one 20 µm section (index 4206 of 7,404) around the gyrus. Orange lines are where the
  full-resolution surface crosses that plane inside the atlas region.
- **Specimen jump** card: BigBrain (post-mortem, 65-year-old man, light microscopy) → H01 (surgical sample, electron
  microscopy). The two are different people; the marked region is the matching atlas region, not where H01 was cut.
- **H01** (Shapson-Coe et al. 2024; CC BY 4.0): 49,364 cell bodies at their centroids (2 µm level of `cell_bodies`),
  sized by equivalent-sphere diameter and coloured by the published `layers` map; 1,477 blood-vessel segments from the
  dataset meshes (level 1, 520,224 triangles, simplified for display to 300,000).

Build and checks: `scripts/build_zoom_m1.py` writes `web/public/data/zoom/` (with a manifest, `m1.json`, recording every
display choice); `scripts/verify_zoom_m1.py` checks it:
- Both section images are voxel-identical to an independent read of the raw precomputed chunks (plain HTTP + gzip, no
  CloudVolume). JPEG error: mean 1.2 (20 µm) and 0.86 (80 µm) grey levels of 255.
- Surface-to-section registration: 1 mm outside the pial surface is 41.5 grey levels brighter than 1 mm inside at the
  derived offset; shifting the offset 1 mm lowers this to 18–30, and 2 mm to 0–7.
- H01 cell bodies: every one of the 49,220 ids at the 4 µm level is found at 2 µm (144 small ones only at 2 µm).
  The coarser levels of this layer were made by taking every other voxel: each level is shifted by half a voxel
  (measured 0.51 µm and 1.02 µm), so centroids are moved to the finest grid (−0.96 µm in x and y). After removing that
  shift, centroids agree between levels to a median of 0.67 µm.

### Levels 2–3: one neuron and its synapses (milestone 2)
- Neuron: H01 proofread cell 4582188328 (layer 3 pyramidal, one of the 104 corrected by hand). Its mesh is streamed from
  the H01 bucket by the viewer's reader (level 3, then level 2); vertices and triangles match CloudVolume at both levels.
- Synapses: the authors' list for this cell (`proofread_104/synapse_locations.csv`): 5,140 inputs and 304 outputs.
  The excitatory/inhibitory type comes from the c3 synapse annotations, read by a decoder written from the Neuroglancer
  spec (`scripts/build_zoom_m2.py`): 4,638 inputs via the `post_synaptic_cell` index and the rest via the spatial index;
  all 5,444 matched bit-exactly by pre and post point. Inputs: 3,204 excitatory, 1,936 inhibitory (machine-classified).
- Checks (`scripts/verify_zoom_m2.py`): 60 random synapses re-read from the separate `by_id` index have identical
  geometry and type; every synapse lies within 1 µm of the neuron's level-1 surface (median 0.02 µm, max 0.63 µm).
- Caveat shown on the page: 102 of the 304 outputs are classified inhibitory, though a pyramidal cell's outputs should
  all be excitatory, a sign of the classifier's error rate.

### Level 4: one synapse at 4 nm (milestone 3)
- Synapse: input 1656 of the neuron (annotation 35797205, machine-classified excitatory), on a spine 82 µm from the
  cell body. Picked by eye as the clearest of 12 randomly drawn excitatory inputs whose pre and post points lie in one
  section (40–120 µm from the soma).
- `scripts/build_zoom_m3.py` writes 9 sections (z 639–647) of `4nm_raw` at full resolution, 640 × 640 px (2.56 µm),
  re-encoded JPEG q92 (mean error 2.2 grey levels; no smoothing or contrast change), and an 8 nm label mask: the neuron
  from `proofread_104`, the presynaptic segment 5032703168 from `c3`. The page draws the mask as outlines in a shader and
  places the section at its measured position in the block; the step before shows the neuron's finest mesh (level 0),
  only the fragments within 6 µm of the synapse.
- Checks (`scripts/verify_zoom_m3.py`): the EM read again from the raw shards with an own reader and JPEG decode is
  identical to CloudVolume (all 3,686,400 px); both masks match an own compressed_segmentation decoder and CloudVolume
  pixel for pixel; the neuron's level-1 mesh cuts these sections a median 16 nm from the mask edge (90th pct 25 nm); the
  annotation's pre point lies in the presynaptic segment and its post point in the neuron.

### Level 5: a glutamate receptor (milestone 4)
- Molecule: PDB 9OOR, human GluN1/GluN2B NMDA receptor, open state with glutamate and glycine bound, cryo-EM 3.15 Å
  (Kang et al., Nature 2025); all chains *Homo sapiens*, expressed in Sf9 insect cells (RCSB metadata). The PDB has no
  full-length human AMPA receptor (human GluA1–4 entries are X-ray fragments), so the plan's AMPA default became NMDA.
- `scripts/build_zoom_m4.py`: own mmCIF parse, oriented from the centre of the M1–M4 helices to the amino-terminal
  domains, solvent-excluded surface (0.5 Å grid, probe 1.4 Å, Bondi radii), marching cubes, simplified from 1,504,724 to
  90,000 triangles, chain per vertex. Lipids, water and the bound oxysterol are left out.
- A second specimen-jump card (tissue → purified protein), then the receptor beside the synapse at true size (17 nm),
  a close-up with glutamate and glycine marked, and a view labelled **Model** that stands it in the spine membrane at
  the synapse (membrane point = where the neuron's mask ends on the post → pre line; the outlines are 66 nm apart there).
- Checks (`scripts/verify_zoom_m4.py`): atoms identical to gemmi's reading of the same file; the surface lies a median
  0.03 nm (max 0.15 nm) outside the atoms' van der Waals spheres and encloses every atom centre (winding number 1);
  extent 13.5 × 9.9 × 17.3 nm vs 13.2 × 9.5 × 17.0 nm between the outermost atom centres.

### Level 6: the inhibitory branch (milestone 6)
- Steps 19–24 go back to the same neuron for the other kind of synapse: input 1702, machine-classified inhibitory, on
  the cell body (8 µm from its centre). It was picked by eye as the clearest of the 17 inhibitory inputs that lie within
  14 µm of the soma centre and within one section: a flat axon ending full of vesicles, lying against the cell body.
  `scripts/build_zoom_m3.py m6` makes the same 4 nm crop and masks as M3. The checks (`scripts/verify_zoom_m3.py m6`)
  give the same results: the EM and both masks are pixel-identical to my own decoders, the mesh cut is a median 16 nm
  (max 45 nm) from the mask edge, and both annotation points lie inside their cells.
- Receptor: PDB 6X3Z, human GABA-A α1β2γ2 with GABA bound, cryo-EM 3.23 Å (Kim et al., Nature 2020). The mouse Fab
  chains I–L (added for imaging) are left out. `scripts/build_zoom_m4.py m6r` makes the same solvent-excluded surface
  (788,116 → 90,000 triangles, 8.2 × 8.4 × 11.7 nm). The checks (`scripts/verify_zoom_m4.py m6r`): 13,653 atoms,
  identical to gemmi; the surface is a median 0.03 nm (max 0.15 nm) outside the atoms; winding number 1 for every
  atom centre tested.
- Like M4, the branch has a specimen-jump card, a true-size step, a close-up and a labelled **Model** step.
- The page code now handles any number of synapses (`syns`, keyed `exc`/`inh`) and receptors (`recs`, keyed `nmda`/`gaba`).

### Explore: any synapse at 4 nm, read live (milestone 7)
- Step 25 shows the whole neuron with all 5,444 of its synapses. Click or tap any dot, or press **Open a random
  synapse**, to open that synapse at 4 nm. The browser reads it live from the public H01 bucket: the same 2.56 µm,
  9-section crop as the two shipped synapses, plus both segmentations at 8 nm. A read takes about 5–30 s, through the
  Cloud Storage JSON API, the only route a page can use: direct bucket URLs send no CORS headers.
- Readers: the Viewer's own sharded precomputed reader with JPEG chunks (`web/src/viewer/precomputed.js`), its
  compressed_segmentation decoder, and a new `openAnnotationIndex` for the synapse annotations' `by_id` index.
  `web/src/zoom/live.js` builds the crop.
- Green outline: the proofread neuron. Magenta: the partner's c3 segment, named by the annotation's own `pre`/`post`
  relationship (read live), as in the M3 and M6 builds. The page checks that each annotation's points match the
  synapse list, and says when the partner is missing from the crop, when the annotation names the neuron itself, or
  when the neuron's point lies more than 48 nm from its outline (it is typically 0–24 nm: the point sits at the contact).
- `scripts/build_zoom_explore.py` writes `explore.bin` (both points of every synapse, float32, 131 KB) and
  `explore_ann.bin` (annotation ids, 44 KB).
- Checked in the browser: opening synapses 1656 (M3) and 1702 (M6) live gives exactly the shipped pixels: 0 of
  3,686,400 EM pixels and 0 of 921,600 mask pixels differ, and the partner ids are the same. This only holds with
  numpy's round-half-to-even for the crop centre; `Math.round` moved the M6 crop by 2 px.

### Mouse beside human (milestone 8)
- Steps 26–29: a specimen-jump card (H01 to MICrONS), then a column of mouse visual cortex beside one of human
  temporal cortex at one scale, lined up at the top of layer 2/3: layers with their thickness, cells coloured
  neuron / glia, and one pyramidal neuron each. A third scene in µm (`stageCmp`); data in `m8.json` + `m8.bin` (2.4 MB).
- Mouse data, token-free: `nucleus_detection_v0.csv` and `nucleus_neuron_svm.csv` (static files on BossDB open data,
  `bossdb-open-data/iarpa_microns/minnie/minnie65/`) and `aibs_metamodel_celltypes_v661` (static copy of materialization
  1412, `gs://mat_dbs/public/minnie65_phase3_v1/v1412/`). Positions are in 4 × 4 × 40 nm voxels. The 12,894 recorded
  cells used elsewhere are not used for density: they are a biased subset.
- Mouse layers: in a 500 × 400 µm box inside V1 (x 450–950, z 650–1050 µm), depth measured along the normal to
  the layers (they tilt -4.92° in x, fitted from the 23P|4P crossing). Boundaries where the most common
  excitatory type changes (23P→4P→5P→6P, machine types); top of L2/3 and of white matter where neuron density
  crosses half its level inside the layer. L2/3 166, L4 118, L5 144, L6 210 µm. L1 is not measured: the volume stops
  about 108 µm above L2/3.
- Human layers: the authors' layer map, thickness as the median along the normal (fitted to the L3|L4 boundary):
  L2 314, L3 471, L4 294, L5 495, L6 272 µm, L2–L6 1834 µm (mouse 638 µm). L1 is not measured: the
  slab's edge cuts it at a slant.
- Human cell types: the H01 c3 segment properties carry the authors' labels (layer, neuron / glial / blood-vessel
  cell, subtypes) for 46,637 segments. Each of the 49,364 cell bodies is linked by reading c3 (2 µm level) at its
  centre, or the commonest labelled id in its 3 × 3 × 3 neighbourhood: 44,975 + 2,988 linked, 1,401 not (grey).
  Totals: 15,836 neurons, 31,245 glia.
- Neurons per mm³ (L2/3, L4, L5, L6): mouse 240k, 271k, 166k, 193k; human 26k, 31k, 17k, 13k.
  Glia per neuron in L2/3: mouse 0.166, human 0.741. Per mm³ of tissue as each data set gives it,
  with no shrinkage correction. The mouse values are higher than typical light-microscopy counts, and the page says so.
- Columns: each is 0.5 mm wide and 60 µm thick. The mouse column is centred on its neuron. The human column is
  chosen by rule: 0.5 mm where every boundary from L1|L2 to L6|WM lies inside the volume and the boundaries spread
  least (centre u = 2498 µm along the layers). The column through the human neuron leaves the volume
  before L6, so the neuron is drawn 721 µm sideways, at its own depth below the top of L2, and the caption
  says so. Cells are drawn from 110 µm above L2/3 to 150 µm into white matter, all at one dot size.
- Neurons: human 4582188328 (the story's cell). Mouse nucleus 292713, chosen by rule: the proofread whole-cell
  23P in the box whose soma is nearest the middle of L2/3. Both are level-2 meshes, simplified for display to
  60,000 triangles.
- `scripts/build_zoom_m8.py` builds it (about 35 s once the c3 lookup is cached; that lookup reads the 2 µm c3
  level, about 5 min). `scripts/verify_zoom_m8.py` checks it independently. Mouse boundaries from the recorded
  cells' own layer calls are within 5 µm. Mouse density from the other classifier, in a shifted box, is within 6%.
  For human layers, the map agrees with the cell's own layer tag for 94.7% of cells. Human L2–L6 counts from the
  tags are within 5%. That L3 alone differs by 12% is reported, not hidden: the tags and the map place cells near
  boundaries differently, and the authors left 1,515 cells layer-unclassified. Human thickness from straight
  boundary fits is within 7%. Both meshes enclose their own soma point.

### Scroll story and homepage hero (milestone 5, polish)
- `/zoom` is a scroll story: the 3D stage is pinned full-screen, and each of the 18 steps is one screen with a short
  headline and one line. Scrolling (or the rail, arrow keys, `?step=N` / `#step-N`) moves the camera. The full
  numbers and methods for each step are in **How we know**, and full citations are under **Sources**. The two
  specimen jumps keep their own screens, and the one view that is not a measurement keeps its **Model** label.
- Mobile: the picture fills the top 60% of the screen and the words sit below it. On card screens the scale bar and labels are hidden.
- First view loads about 1.6 MB compressed (brain mesh 943 KB, sections 450 KB, JS about 140 KB). EM slices load when reached (about 280 KB each).
- Homepage hero: six frames of the zoom, captured headless from `/zoom?step=N&noui` (steps 1, 3, 8, 10, 14, 17), each
  captioned with its source and with the specimen jumps named. `public/img/zoom.jpg` (also the share image) is the
  same six frames.

### Polish pass (milestone 9)

- Labels never cover each other, the header, the scale bar or the words. `placeLabels()` tries other sides of a label's point and leaves it out if none is free.
- Phone: the header fits; the mouse-beside-human layers are one line each, the mouse's on the left; a long caption (an opened synapse) pushes the scale bar up. The Cortex tour's views, controls and panels fit the screen.
- Bright micrographs: dark backing behind labels, scale bar, header and words.
- With "reduce motion" set in the system, the camera jumps instead of gliding.
- Fixed: "Another random one" did nothing once a synapse was open; on screens with a visible scrollbar, labels sat up to 15 px off the picture.

### Cell shapes of the Cortex tour

`scripts/build_cells.py` makes `data/cells/*.drc` from the fine meshes in `data/hires3` (53.5 million triangles, 927 MB, local only): seams joined, a tenth of the triangles kept with the topology and only the mesh's own points, then Draco at 14 bits per axis. Checked against the fine meshes, as the browser rebuilds them:

| | now | first version |
|---|---|---|
| Triangles | 5.3 million | 2.1 million |
| Surface area, share of the fine mesh (median; range) | 0.94; 0.80 to 1.20 | 0.38; 0.20 to 0.62 |
| Points with no shading direction (flattened) | 0.7% | 41.6% |
| Fine surface more than 5 µm from the shape | under 0.01% | 10.1% |
| Surface more than 1 µm from any real one | 0.1% | 1.5% |

Small bumps and spines are smoothed over. The first version (`data/meshes`) is used only by the figure renderer. The build never copies `hires*`, `meshes` and `test` to `dist` (`web/vite.config.js`), and `firebase.json` ignores them.

**The neuron you click** gets a finer shape from `data/fine/*.drc` (`build_cells.py --fine`: half of the triangles, 0.1 to 0.4 MB each, 29.5 MB in all), so its spines show. Median surface area is 0.96 of the fine mesh (0.93 to 0.97), and under 0.1% of the surface is more than 1 µm off. The last four stay fine; older ones go back to the light shape. If the download fails, the light shape stays and a message says so. In the tissue views the marker ball is hidden for a selected cell with a 3D shape, because it covered the real cell body.

### Loading order of the Cortex tour

The page opens as soon as the cell positions and connections are in (0.3 MB); activity, the tissue image and the cell shapes follow in that order, named in a line above the controls. Until activity arrives, cells have one even brightness and the panels say it is still loading. A part that fails is named and does not stop the others. A download that receives nothing for 12 seconds is started again, up to three tries (`web/src/fetchbytes.js`). Shapes load eight at a time, nearest the centre of the view first, and one that hangs does not hold up the rest. On a simulated 0.25 MB/s connection the first picture came after 3 to 4 seconds, against 15 before.

### Electron-microscope and Fresh tissue views

The dots for all 12,894 recorded cells start switched off in these two views, because they covered the tissue; the checkbox brings them back, and each view keeps its own setting. With them off, the selected cell, its partners and the cells inside the probe still show. The tissue image is drawn darker than it was taken so the cell shapes stand out, and the selected cell is orange.

## Checks
`npm run check` in `web/` builds the site and runs both (about a minute; needs Google Chrome):

- `checks/build.mjs`: no local-only files, normal size, every linked file present, the tour's data complete, and the build newer than the code. Firebase runs it before every deploy and stops the deploy if it fails.
- `checks/fixcells.mjs` (run by `pages.mjs`): fixes all nine planted mistakes of the practice image with real clicks and compares
  with the true cells, then undo, redo, paint, fill, reload and continue, export and read back.
- `checks/pages.mjs`: opens the home page, human zoom, Viewer (with a small 3D TIFF) and Cortex tour in Chrome with other sites blocked. In the tour it loads all 148 shapes with one download stuck, checks that clicks never pick hidden cells, and that a clicked neuron gets its finer shape.

GitHub runs them on every push (`.github/workflows/checks.yml`). It never sees files that git ignores, so only the check before a deploy can catch those.

## VR
The "Enter VR" button (WebXR) appears only where the browser reports a VR headset; it shows whichever level is open, at walk-in scale: cortex 1 m = 350 µm, synapse
1 m = 1.4 µm, molecules 1 m = 40 nm (you stand inside the cleft). Hold a trigger to glide where you look; on the
molecular level, grip fires a vesicle. It works in the Quest browser or Vision Pro Safari when they reach the dev
server over the LAN (`npx vite --host`; WebXR needs https except on localhost), or in desktop Chrome with a PC headset.
It has not been tested on a headset yet.

## Demo video
`window.__lab.rec.start()` / `.stop('name.webm')` records the canvas with captions; the dev server saves it to
`media/` (dev-only middleware in `web/vite.config.js`). Convert it for X with
`ffmpeg -i media/demo.webm -c:v libx264 -crf 20 -pix_fmt yuv420p -movflags +faststart media/neuron-lab-demo.mp4`.

## What is real
- Measured: neuron positions, 3D shapes (segmentation v1300), connections and synapse counts, EM tissue, tuning, activity.
- Activity is `in_vivo_mean_resp`: each neuron's response averaged over repeats of the same natural movie clips
  (120 time bins; the release does not document the bin width). It is a replay, not a live recording.
- Illustrative: pulses travelling along connections (wiring is real, timing is not measured).
- Approximate: "Fresh tissue" colours.

Data: Ding et al. 2025, Nature, "Functional connectomics reveals general wiring rule in mouse visual cortex";
MICrONS Consortium. Data is CC-BY 4.0 — credit MICrONS if you share images.
