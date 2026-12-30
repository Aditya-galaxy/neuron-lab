# Human zoom (`/zoom`)
A guided zoom from a whole human brain into a slab of human cortex, measured data throughout
(https://neuronlab.web.app/zoom). Milestone 1 of [human-zoom-plan.md](human-zoom-plan.md):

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

## Levels 2–3: one neuron and its synapses (milestone 2)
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

## Level 4: one synapse at 4 nm (milestone 3)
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

## Level 5: a glutamate receptor (milestone 4)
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

## Level 6: the inhibitory branch (milestone 6)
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

## Explore: any synapse at 4 nm, read live (milestone 7)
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

## Mouse beside human (milestone 8)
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

## Scroll story and homepage hero (milestone 5, polish)
- `/zoom` is a scroll story: the 3D stage is pinned full-screen, and each of the 18 steps is one screen with a short
  headline and one line. Scrolling (or the rail, arrow keys, `?step=N` / `#step-N`) moves the camera. The full
  numbers and methods for each step are in **How we know**, and full citations are under **Sources**. The two
  specimen jumps keep their own screens, and the one view that is not a measurement keeps its **Model** label.
- Mobile: the picture fills the top 60% of the screen and the words sit below it. On card screens the scale bar and labels are hidden.
- First view loads about 1.6 MB compressed (brain mesh 943 KB, sections 450 KB, JS about 140 KB). EM slices load when reached (about 280 KB each).
- Homepage hero: six frames of the zoom, captured headless from `/zoom?step=N&noui` (steps 1, 3, 8, 10, 14, 17), each
  captioned with its source and with the specimen jumps named. `public/img/zoom.jpg` (also the share image) is the
  same six frames.

## Polish pass (milestone 9)

- Labels never cover each other, the header, the scale bar or the words. `placeLabels()` tries other sides of a label's point and leaves it out if none is free.
- Phone: the header fits; the mouse-beside-human layers are one line each, the mouse's on the left; a long caption (an opened synapse) pushes the scale bar up. The Cortex tour's views, controls and panels fit the screen.
- Bright micrographs: dark backing behind labels, scale bar, header and words.
- With "reduce motion" set in the system, the camera jumps instead of gliding.
- Fixed: "Another random one" did nothing once a synapse was open; on screens with a visible scrollbar, labels sat up to 15 px off the picture.
