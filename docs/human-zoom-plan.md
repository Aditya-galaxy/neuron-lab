# Human zoom tour: plan

One continuous zoom through the human brain, from the whole organ (≈15 cm) to a single receptor molecule (≈15 nm):
seven orders of magnitude. Each level shows real measured data. Where the data changes from one person or sample to
another, the screen says so ("specimen jump"). Nothing is painted or generated, and the only modelled element (where a
molecule would sit) is labelled Model.

Same rule as the rest of the site: simplify how things look, never what was measured.

## Levels and data (checked 2026-12-06)

| # | Scale | What you see | Source (all real data) | Status |
|---|---|---|---|---|
| 0 | 15 cm → 1 cm | Whole brain, then the temporal lobe | **BigBrain**: a whole human brain sectioned and imaged at 20 µm. Neuroglancer precomputed at `neuroglancer.humanbrainproject.eu/precomputed/BigBrainRelease.2015/8bit` (scales 20, 40 … µm; CORS open) | Opens in the viewer's precomputed reader as is |
| — | | **Specimen jump 1**: BigBrain donor → H01 donor. The H01 site is marked on BigBrain at its approximate location (anterior temporal lobe) and labelled approximate | | |
| 1 | 3 mm → 100 µm | The H01 block: cortical layers, every cell body, blood vessels | **H01** (Harvard / Google, CC BY 4.0) `gs://h01-release/data/20210601/`: `layers` (layer segmentation), `cell_bodies`, `blood_vessels_segmented`, `masking` | Segmentations read by the new segmentation reader |
| 2 | 500 µm → 10 µm | One neuron, whole | H01 `c3` segmentation meshes (multi-LOD Draco, sharded), or the 104 proofread cells in `proofread_104` | Mesh reader exists (verified on MICrONS and hemibrain); add an H01 check |
| 3 | 50 µm → 1 µm | That neuron's synapses, excitatory and inhibitory | H01 `c3/synapses/precomputed`: `neuroglancer_annotations_v1`, LINE annotations with a `type` property (inhibitory / excitatory, machine-classified) and sharded `pre_synaptic_cell` / `post_synaptic_cell` indexes | **New**: annotation reader (by-relationship lookup reuses the shard reader) |
| 4 | 2 µm → 50 nm | One synapse in the EM: vesicles, cleft, the two cells | H01 `4nm_raw` (JPEG, sharded) plus `c3` labels for the pre- and post-synaptic cells | Both readers exist and are verified |
| — | | **Specimen jump 2**: tissue → purified protein. The molecule was not imaged in this tissue | | |
| 5 | 50 nm → 1 nm | An AMPA-type glutamate receptor at true size beside the synaptic cleft, with one shared scale bar | RCSB PDB cryo-EM structure. Candidates from a PDB search for GRIA2 + *Homo sapiens* + cryo-EM: 8SS7 (2.76 Å, 2023, GluA2 with TARP γ5 and cornichon-2) | **New**: offline mmCIF → surface mesh; the chain organism must be checked before use |

Placing the receptor *on* the EM synapse would be a picture of where receptors sit, not a measurement. So the default
shows it beside the cleft at the same scale. An optional "in place" view would be labelled **Model**.

## How it works

- **New page `/zoom`**, linked from the homepage and the tour. It keeps the tour's look: dark stage, one caption panel
  and a scale bar that is always on screen.
- **One zoom control**: scroll or drag, plus Next / Back buttons that run guided steps. A readout shows the field width
  ("field of view 1.2 mm") and the zoom relative to the whole brain.
- **One scene per level, each in its own units** (cm, µm, nm), so float32 precision never runs out. At a hand-off the
  next level's target sits where the previous level showed it, at the same screen size, and the two cross-fade.
  Specimen jumps cross-fade more slowly and show a card naming both samples.
- **Captions per level**: specimen (donor, age and sex as published, tissue source), method, voxel size or resolution,
  dataset, licence and citation. The image, segmentation and mesh readers already return the scale and source used.
- **Load only what is needed**: each level streams when it is next. Aim for under 5 MB before the first level shows.
  BigBrain at 320 µm and the H01 block at its coarsest scales are small.

## Accuracy checks (before release)

- **BigBrain**: voxel values for a crop match the published volume, read by an independent reader
  (CloudVolume or nibabel), as for the other datasets.
- **H01 meshes and labels**: compare with CloudVolume, as for MICrONS and the hemibrain.
- **Synapses**: (a) the decoded records match a reference decoder written separately from the spec, on one cell;
  (b) every synapse of the chosen neuron lies within about 1 µm of that neuron's mesh (a quantitative check that IDs
  and coordinates are right); (c) the excitatory and inhibitory counts are reported and the type is labelled "machine-classified".
- **Location of the H01 site on BigBrain**: drawn as an approximate region, never a point, with the uncertainty
  stated. The two brains are different people.
- **Molecule**: the chain organism, method and resolution come from RCSB metadata and are shown in the caption. The mesh
  size is checked against the atomic coordinates (overall height in nm).

## Milestones

**Status 2026-12-07: milestone 8 shipped** (Mouse beside human: MICrONS mouse visual cortex beside H01 at one scale, with layer thickness, neuron and glia density, and one pyramidal neuron each; checks in the README). Before that, **milestone 7 shipped** (Explore: any of the neuron's 5,444 synapses opened at 4 nm, read live from H01 in the browser). Milestone 6 shipped earlier that day (an inhibitory branch: an inhibitory synapse on the cell body at 4 nm, then a human GABA-A receptor, PDB 6X3Z, with its own card and Model view). Milestone 5 shipped earlier that day (polish: `/zoom` rebuilt as an Apple-style scroll story with How we know and Sources panels, plus a homepage hero made from zoom frames). Milestone 4 shipped earlier that day (receptor PDB 9OOR, human NMDA, beside the synapse, close-up, and a labelled Model view; milestones 2 and 3, the neuron with its synapses and one synapse at 4 nm, shipped the same day; checks in the README). Molecule decision: no full-length human AMPA receptor exists in the PDB, so a human NMDA receptor (also at excitatory spine synapses) replaced it. Milestone 1 shipped 2026-12-06 (https://neuronlab.web.app/zoom). Decisions made on the way:
- BigBrain licence confirmed: CC BY-NC-SA 4.0 (License.txt in the release). Derived files carry the same licence;
  the non-commercial clause matters if the site is ever sold.
- The H01 paper does not state which hemisphere, so the atlas region is marked on both.
- The section is shown at its own plane (BigBrain was cut coronally), with the surface hidden while it is on screen so
  the surface behind does not show through the sulci.
- H01 `cell_bodies` coarser levels are strided; centroids are corrected to the finest grid.
- Hand-offs are by Next/Back between levels; free scroll-zoom works within a level. A continuous scroll across levels
  is left for milestone 5.


1. **Brain to block**: the `/zoom` page shell, zoom control and scale bar; BigBrain level 0; H01 block level 1
   (layers, cell bodies, vessels); specimen jump 1 card. Shippable on its own.
2. **Neuron and synapses**: H01 mesh check; the annotation reader with the synapse checks; level 2 to 3 hand-off.
3. **Into the EM**: level 4 synapse crop with pre/post labels; a guided pick of one clear synapse (vesicles visible).
4. **Molecule**: offline mmCIF → mesh script; level 5 with specimen jump 2 and the optional labelled Model view.
5. **Polish**: captions, citations, mobile layout, performance budget, homepage card and figure, README.
6. **Inhibitory branch** (added after the plan): an inhibitory synapse on the soma at 4 nm and a GABA-A receptor, answering the open question below about pairing a GABA-A receptor with the inhibitory synapses.
7. **Explore** (added after the plan): a final step where any synapse opens at 4 nm, read live, with the same crop and outlines as milestones 3 and 6.
8. **Mouse beside human** (added after the plan): a specimen-jump card, then a mouse (MICrONS) and a human (H01) column at one scale, layer thickness, neurons and glia per mm³, and one pyramidal neuron each, each measured in its own data set's terms.

## Open questions

- **Licence of BigBrain data**: the website images are CC BY-SA; the volume's own terms need confirming on EBRAINS
  before release (a non-commercial clause would matter if the site is ever sold).
- **Which neuron**: a layer 3 pyramidal cell from `proofread_104` (manually proofread, so its synapses are the most
  reliable) is the default choice.
- **Molecule**: an AMPA receptor (main excitatory receptor) is the default; a GABA-A receptor could pair with the
  inhibitory synapses.
- **Mouse beside human**: a split view at level 1 or 2 comparing MICrONS with H01 is possible later. It is out of scope
  for the first release.
