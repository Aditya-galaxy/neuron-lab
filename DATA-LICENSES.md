# Licences of the bundled data

The BSD licence in `LICENSE` covers the code only. The files below come from, or are derived from, public data sets and keep
their terms. Terms were read on the providers' own pages on 2026-12-30. This is a summary, not legal advice.

## Non-commercial: BigBrain, CC BY-NC-SA 4.0
Credit it, do not use it commercially, and share changed versions under the same licence.

- `web/public/data/zoom/brain.bin`, `section20.jpg`, `section80.jpg`, `overlay.json`, and the BigBrain entries of `m1.json`
- `web/public/img/hero/z1.jpg`, `web/public/img/hero/z2.jpg`, and `web/public/img/zoom.jpg` (one picture that includes both)

Changes made: surface simplified, sections cropped and saved as JPEG, atlas region marked. Source: Amunts et al. 2013,
doi:10.1126/science.1235381. Licence: https://ftp.bigbrainproject.org/bigbrain-ftp/License.txt
**For commercial use, remove these files.** The Viewer and the cell fixer do not need them.

## Reuse with credit: CC BY 4.0
| Files | Source | Terms |
|---|---|---|
| `web/public/data/neurons.json`, `activity.bin`, `edges.bin`, `em_slice.*`, `cells/`, `fine/`, `meshes/`, `synapses/`; the mouse parts of `web/public/data/zoom/m8.*`; `data/*.json`; `web/public/img/tour.jpg`, `fig-*.jpg` | MICrONS Consortium 2025, doi:10.1038/s41586-025-08790-w; connection table from Ding et al. 2025 | https://www.microns-explorer.org/terms-and-conditions |
| Everything else in `web/public/data/zoom/` except the BigBrain files above and the receptors `m4.*`, `m6r.*`; `web/public/img/hero/z3.jpg` to `z5.jpg` | H01, Shapson-Coe et al. 2024, doi:10.1126/science.adk4858 | https://h01-release.storage.googleapis.com/data.html |

Changes made: positions re-centred, meshes simplified and compressed, images cropped and saved as JPEG, contrast stretched.
The scripts in `scripts/` record each step.

## No restriction stated, or public domain
| Files | Source | Terms |
|---|---|---|
| `web/public/data/molecules/` (3KG2, 4PE5, 1SFC), `web/public/data/zoom/m4.*` (9OOR), `m6r.*` (6X3Z), `web/public/img/hero/z6.jpg` | RCSB Protein Data Bank | CC0 1.0, https://www.rcsb.org/pages/usage-policy |
| `web/public/data/gene/gria2.json` | NCBI RefSeq NM_013540.4, NC_000069.7 | NCBI places no restrictions; submitters may hold rights, https://www.ncbi.nlm.nih.gov/home/about/policies/ |
| `web/public/img/viewer.jpg`, `reconstruct.jpg`, `media/viewer-reconstruct.png` | `cells3d`, Allen Institute for Cell Science via scikit-image | CC0, https://gitlab.com/scikit-image/data |

The Viewer's practice image is synthetic, made by `web/src/viewer/practice.js`, and is covered by the code licence.

## Other people's code
- `web/public/draco/`: Google Draco decoder, copied from three.js, Apache 2.0.
- npm packages (three.js, three-mesh-bvh, zarrita, geotiff: MIT; MediaPipe, playwright-core: Apache 2.0) are installed, not bundled.
- The hand-tracking model is downloaded from Google by `npm run assets`, not bundled.
- Some data-building scripts call pymeshlab, which is GPL-3.0. The site does not use it.

## Used for testing, not in this repository
EmbedSeg and StarDist test images. For EmbedSeg, the release page says CC BY 4.0 but its attached licence file is
Attribution-NonCommercial 4.0, so treat them as non-commercial unless the authors say otherwise.
