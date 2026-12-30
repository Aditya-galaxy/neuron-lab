# Cortex tour (`/tour`)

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

## Cell shapes of the Cortex tour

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

## Loading order of the Cortex tour

The page opens as soon as the cell positions and connections are in (0.3 MB); activity, the tissue image and the cell shapes follow in that order, named in a line above the controls. Until activity arrives, cells have one even brightness and the panels say it is still loading. A part that fails is named and does not stop the others. A download that receives nothing for 12 seconds is started again, up to three tries (`web/src/fetchbytes.js`). Shapes load eight at a time, nearest the centre of the view first, and one that hangs does not hold up the rest. On a simulated 0.25 MB/s connection the first picture came after 3 to 4 seconds, against 15 before.

## Electron-microscope and Fresh tissue views

The dots for all 12,894 recorded cells start switched off in these two views, because they covered the tissue; the checkbox brings them back, and each view keeps its own setting. With them off, the selected cell, its partners and the cells inside the probe still show. The tissue image is drawn darker than it was taken so the cell shapes stand out, and the selected cell is orange.

## VR
The "Enter VR" button (WebXR) appears only where the browser reports a VR headset; it shows whichever level is open, at walk-in scale: cortex 1 m = 350 µm, synapse
1 m = 1.4 µm, molecules 1 m = 40 nm (you stand inside the cleft). Hold a trigger to glide where you look; on the
molecular level, grip fires a vesicle. It works in the Quest browser or Vision Pro Safari when they reach the dev
server over the LAN (`npx vite --host`; WebXR needs https except on localhost), or in desktop Chrome with a PC headset.
It has not been tested on a headset yet.

## What is real
- Measured: neuron positions, 3D shapes (segmentation v1300), connections and synapse counts, EM tissue, tuning, activity.
- Activity is `in_vivo_mean_resp`: each neuron's response averaged over repeats of the same natural movie clips
  (120 time bins; the release does not document the bin width). It is a replay, not a live recording.
- Illustrative: pulses travelling along connections (wiring is real, timing is not measured).
- Approximate: "Fresh tissue" colours.

Data: Ding et al. 2025, Nature, "Functional connectomics reveals general wiring rule in mouse visual cortex";
MICrONS Consortium. Data is CC-BY 4.0 — credit MICrONS if you share images.
