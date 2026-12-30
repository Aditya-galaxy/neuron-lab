# Neuron Lab

**Check and fix 3D cell segmentations in your browser.** Open an image with its Cellpose `_seg.npy`, or a label TIFF from StarDist or Fiji. Neuron Lab
lists the cells that look wrong and why; you merge, split, repaint or refit them, then export corrected labels, measurements and
a log of every change. Nothing to install, and your files are not uploaded.

**[Try it on a practice image](https://neuronlab.web.app/viewer?practice)** · [open your own](https://neuronlab.web.app/viewer) · [neuronlab.web.app](https://neuronlab.web.app)

![Nuclei reconstructed as 3D surfaces (cells3d, Allen Institute for Cell Science)](media/viewer-reconstruct.png)

> Research prototype, maintained by one person. Nobody outside the project has tested the cell fixer yet. If you try it on real
> data, a report of where it fails is the most useful thing you can send: Help › Report a Problem writes one for you to check and send.

## What is in here
| | | Details |
|---|---|---|
| **Check and fix cells** | Finds likely mistakes in a 3D segmentation and helps you correct them | [docs/check-and-fix.md](docs/check-and-fix.md) |
| **Viewer** | Opens TIFF, OME-TIFF, OME-Zarr and Neuroglancer volumes; slices, measurements, reconstruction | [docs/viewer.md](docs/viewer.md) |
| **Human zoom** | A guided zoom from a whole human brain to one receptor, in measured data | [docs/human-zoom.md](docs/human-zoom.md) |
| **Cortex tour** | 12,894 recorded neurons of mouse visual cortex, 148 full shapes, real synapses | [docs/cortex-tour.md](docs/cortex-tour.md) |

## How well does the cell fixer work?
Tested on Cellpose 3 results for six images (1,098 cells, 638 wrong) that were not used to choose its settings:

- **The repairs are the stronger part.** Among 52 cells listed as merged, splitting and fitting took right cells from 6 to 71 (one cell can become two right ones).
- **With a plain label file, the list is not clearly better than a one-line rule.** It flagged 506 cells and 362 of them were wrong (72%), but 58% of all cells were wrong. Taking the
  same number of cells with the most unusual size finds 340, and picking at random about 287. A lead of 22 cells could be chance (95% range: 5 fewer to 48 more). It missed the other 276 wrong cells.
- **With a Cellpose `_seg.npy` it is clearly better.** It then also sees where Cellpose was unsure, flags 573 cells and finds 419 of the 638 wrong ones. The same number of
  most unusual sizes finds 372, so the lead is 47 cells (20 to 74).
- For the 270 cells flagged mainly for their outline that could be compared with a reference, "Fit outline" raised the number of right cells from 132 to 220. It made
  206 better and 48 worse. The best simple alternative, trimming two voxels off every cell, gets 165.
- On realistic made-up nuclei whose surface is known exactly, fitted outlines are 0.07 µm off on average, a third of a voxel, and volumes about 3% too large
  ([docs/precision.md](docs/precision.md)). This is measured again with every change to the code.
- Two public images from another lab, with masks that hold one value for every nucleus, open as they are. Two presses of Split took the first from 46 to 50 right of 54 nuclei; the second had 41 of 43 right
  and stayed there. On both, the list found the same number of wrong pieces as picking the most unusual sizes.
- One of the six, a confocal stack, was segmented so badly (8 of 256 cells right) that it should be segmented again, not fixed; the Viewer
  now says so. Without it: 421 of 842 cells flagged, 281 of them wrong (67%), out of 390 wrong cells (72%).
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
