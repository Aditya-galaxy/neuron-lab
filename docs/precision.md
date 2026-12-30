# How precise are the repairs?
Hand-drawn outlines cannot answer this: they are often half a voxel or more off themselves. So `web/checks/phantom.mjs` makes nuclei whose surface is known exactly, and
`web/checks/precision.mjs` measures how far the tool's result is from it. It runs with every change to the code (`npm --prefix web run check:precision`, about 15 s) and stops a change that makes the repairs less precise.

**These are made-up nuclei.** They show how precise the tool can be when its picture of a nucleus is right. They do not show how well it does on your images.

## The images
- Each nucleus is a formula: a rotated ellipsoid with smooth bumps. Its volume comes from an integral, and agrees with counted voxels to 0.6%.
- The picture is made the way a confocal microscope makes one: uneven DNA stain (fine grain, bright spots, dark nucleoli, a bright rim), blur that is longer in z and grows with depth, light
  lost with depth, haze, and photon noise.
- The settings follow two public images of mouse embryo nuclei ([data](https://doi.org/10.18145/t2dq-1j51)), voxel 0.207 x 0.207 x 1 µm:

| | real images | made up |
|---|---|---|
| Noise per voxel near the top (counts) | 15 to 22 | 8 |
| Noise per voxel, 33 to 47 slices down | 5 to 10 | 4 to 5 |
| Variation of brightness inside nuclei (spread / mean) | 0.5 to 0.8 | 0.4 |

  So the made-up nuclei are a little smoother than the real ones, and near the top less noisy.

## Results
Mean distance between the outline and the exact surface, over all side faces of the voxels. An outline made of voxels cannot do better than about 0.035 µm here. 13 separate nuclei
(scenes 1 and 11; settings were chosen on scene 1), each started from four outlines:

| Start | before | after Fit, bright | after Fit, dim |
|---|---|---|---|
| 0.8 µm too large | 0.80 µm | 0.07 µm | 0.07 µm |
| 0.8 µm too small | 0.80 µm | 0.07 µm | 0.07 µm |
| shifted by 0.8 µm | 0.41 µm | 0.07 µm | 0.07 µm |
| already exact | 0.03 µm | 0.07 µm | 0.07 µm |

- That is about a third of a voxel. Volumes are about 3% too large.
- An outline that is already exact gets slightly worse. Fit is for outlines that are clearly off.
- Split puts 98 to 99.7% of the voxels of four touching pairs on the right side. All four pairs were on the list, and no good nucleus was.

## What it found
Fit used to draw the edge halfway between the brightness of the cell and its surroundings. On nuclei with a bright rim that lands half a voxel outside the true edge, so volumes came out 7% too large.
Nobody could have seen that against hand-drawn outlines. Fit now moves the outline to where the brightness falls fastest, averaged over the whole surface in the unsmoothed image. It does this only for
cells that are not much brighter in the middle, and measures the surroundings again when the label was far too small. Over scenes 1 to 3 the mean distance went from 0.108 to 0.076 µm and the volume error from 5.5% to 3.0%.

It is not better everywhere:
- Dim nuclei without a bright rim got slightly worse, from 0.10 to 0.12 µm.
- Against expert outlines on the six test images it changed almost nothing: 221 right cells instead of 222 of 271 after Fit, 28 instead of 29 after Merge and Fit, Split the same.
- On one of the images used for tuning (skull), fitted outlines now agree a little less with the expert's (median IoU 0.81 instead of 0.84), on another (Clermont) a little more (0.66 instead of 0.64).

A version that finds the edge separately at 1,500 places on each nucleus was tried and dropped: it was no more precise.

## Not covered
Membrane stains, crowded tissue, cells that are not roughly round, other voxel sizes, and the top and bottom of cells, where a 1 µm slice step limits everything.
