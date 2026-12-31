# Neuron Lab

**Check and fix 3D cell segmentations in your browser.** Open an image with its Cellpose `_seg.npy`, or a label TIFF from StarDist or Fiji. Neuron Lab
lists the cells that look wrong and why; you merge, split, repaint or refit them, then export corrected labels, measurements and
a log of every change. Nothing to install, and your files are not uploaded.

**[Try it on a practice image](https://neuronlab.web.app/viewer?practice)** · [open your own](https://neuronlab.web.app/viewer) · [neuronlab.web.app](https://neuronlab.web.app)

![Nuclei reconstructed as 3D surfaces (cells3d, Allen Institute for Cell Science)](media/viewer-reconstruct.png)

> Research prototype, maintained by one person.

## What is in here
| | | Details |
|---|---|---|
| **Check and fix cells** | Finds likely mistakes in a 3D segmentation and helps you correct them | [docs/check-and-fix.md](docs/check-and-fix.md) |
| **Viewer** | Opens TIFF, OME-TIFF, OME-Zarr and Neuroglancer volumes; slices, measurements, reconstruction | [docs/viewer.md](docs/viewer.md) |
| **Human zoom** | A guided zoom from a whole human brain to one receptor, in measured data | [docs/human-zoom.md](docs/human-zoom.md) |
| **Cortex tour** | 12,894 recorded neurons of mouse visual cortex, 148 full shapes, real synapses | [docs/cortex-tour.md](docs/cortex-tour.md) |

## How well does the cell fixer work?
Tested on six images that were not used to choose its settings, segmented by the old and the new Cellpose (default settings, no fine-tuning):

| | Cellpose 3 (cyto3) | Cellpose 4 (cpsam_v2) |
|---|---|---|
| Cells found, and really wrong | 1,098, 638 wrong | 1,079, 288 wrong |
| Flagged by the list, and really wrong | 508, 364 wrong (72%) | 246, 210 wrong (85%) |
| The same number, picked by most unusual size | 341 wrong | 185 wrong |
| Split: right cells before and after | 6 to 46, then 71 with Fit | 10 to 66, but 60 with Fit |
| Fit on cells listed as loose | 132 to 221 right, of 266 | 16 to 13 right, of 17 |
| Delete on specks and faint blobs | 65 of 66 were wrong | 109 of 110 were wrong |

- **With Cellpose 4, use Split and Delete, and leave the outlines alone.** Its outlines are already good. Fit moved 632 of 791 right cells further from the expert's outline and made 47 of them wrong.

With Cellpose 3:

- **The repairs are the stronger part.** Among 52 cells listed as merged, splitting and fitting took right cells from 6 to 71 (one cell can become two right ones).
- **With a plain label file, the list is not clearly better than a one-line rule.** It flagged 508 cells and 364 of them were wrong (72%), but 58% of all cells were wrong. Taking the
  same number of cells with the most unusual size finds 341, and picking at random about 288. A lead of 23 cells could be chance (95% range: 4 fewer to 49 more). It missed the other 274 wrong cells.
  With Cellpose 4 the lead of 25 is clear (12 to 38), and it missed 78.
- **With a Cellpose `_seg.npy` it is clearly better.** It then also sees where Cellpose was unsure, flags 574 cells and finds 420 of the 638 wrong ones. The same number of
  most unusual sizes finds 372, so the lead is 48 cells (21 to 74). With Cellpose 4 this extra sight adds little: 34 more cells, 10 of them wrong.
- For the 265 cells flagged mainly for their outline that could be compared with a reference, "Fit outline" raised the number of right cells from 132 to 220. It made
  206 better and 44 worse. The best simple alternative, trimming two voxels off every cell, gets 165.
- On realistic made-up nuclei whose surface is known exactly, fitted outlines are 0.07 µm off on average, a third of a voxel, and volumes about 3% too large
  ([docs/precision.md](docs/precision.md)). This is measured again with every change to the code.
- Two public images from another lab, with masks that hold one value for every nucleus, open as they are. Two presses of Split took the first from 46 to 50 right of 54 nuclei; the second had 41 of 43 right
  and stayed there. On both, the list found the same number of wrong pieces as picking the most unusual sizes.
- One of the six, a confocal stack, was segmented so badly (8 of 256 cells right) that it should be segmented again, not fixed; the Viewer
  now says so. Without it: 423 of 842 cells flagged, 283 of them wrong (67%), out of 390 wrong cells (72%).
- Crowded images where cells are cut into parts are its weakest point. Suggestions of unlabelled cells were wrong in all 7 cases tested, so they are hidden until you ask.

Limits: the image must fit in memory (640 cubed voxels at most) and one time point is open at a time. Method and full table:
[docs/check-and-fix.md](docs/check-and-fix.md).

## Run it
Needs Node 20 or newer.
```
npm --prefix web ci
npm --prefix web run assets   # once: hand-tracking model for the Cortex tour (downloaded from Google)
npm --prefix web run dev      # http://localhost:5287
```
`npm --prefix web run check` builds the site and tests it in Google Chrome. More in [docs/development.md](docs/development.md).

## Contributing
See [CONTRIBUTING.md](CONTRIBUTING.md) and the [starter tasks](docs/starter-tasks.md). You do not need to write code: an image
where the tool fails is just as welcome.

## Licence and citation
The code is [BSD 3-Clause](LICENSE). **The bundled data is not**: each file keeps its source's licence, and the BigBrain files are
**non-commercial**. See [DATA-LICENSES.md](DATA-LICENSES.md) before you reuse them. To cite the software, use
[CITATION.cff](CITATION.cff), and please cite the data sets as well.
