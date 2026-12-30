# Viewer: open your own OME-Zarr or TIFF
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

  ![Reconstructed hiPSC nuclei (cells3d, Allen Institute for Cell Science)](../media/viewer-reconstruct.png)
- Not yet: annotation with notes, HCS plates (see `pro-plan.md`).

See also: [Check and fix a segmentation](check-and-fix.md).
