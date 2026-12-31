# Check and fix a segmentation
For people who already have a 3D result from Cellpose, StarDist or Fiji and spend hours correcting it. Press
"Open image + cell labels", or drop both files together (or File › Open Cell Labels), or press "try it on a synthetic image" (`/viewer?practice`), which has ten planted mistakes: three merged pairs, three cut
cells, two missed cells, one false cell and one loose outline.
- **Labels it opens:** a Cellpose `_seg.npy`, a plain numpy `.npy`, or a label TIFF, the same size as the image and one time point
  at a time. A mask in which every cell has the same value (such as 0 and 255) opens too: its separate pieces are numbered, specks under 1% of the usual size
  are left out, and the page says so. Nuclei that touch are then one piece until you split them. `web/src/viewer/npy.js` reads the masks (2.5 of 26 MB for one real file), then the flow picture slice by slice. It never runs code from
  the file: anything it does not know becomes an inert placeholder. Checked voxel by voxel against numpy 1 and 2 (`scripts/test_npy.mjs`)
  and on files saved by Cellpose 3.1.1 and 4.3 (see below).
- **Report a problem** (Help menu, the panel, or an error message): prepares a text with the image size, voxel size, number of cells,
  what is on the list and which changes were made. It holds no image, labels or file names. The page sends nothing: you copy it or
  open it as a public GitHub issue.
- **Find:** every cell is measured and compared with the others in the image. The list gives a plain reason for each: looks
  merged (two centres joined by a neck), looks cut in two (much of its surface lies against one neighbour), in pieces,
  very large or small, one slice thick, an outline that does not follow the image, or faint. Bright spots with no label are shown only on request.
- **Faint** means hardly brighter than the surroundings compared with the other cells, and without a clear edge. Cells deep in a stack are dim but often have a clear
  edge, so being dim is not enough.
- **No slice step in the file:** the panel asks for it first, because the list judges cells by their shape.
- **Rough outline, not two cells:** a second centre that holds under 10% of the cell is a lump on the outline, so the button is Fit, not
  Split. Automatic split never cuts off such a speck. In nine test images these parts held under 2% of the cell, or over 15%, with nothing between.
- **The whole result looks wrong:** when the typical cell is less than 0.35 times as tall as it is wide, in a stack deep enough to hold whole cells, the
  Viewer says that slices were probably never joined, and suggests segmenting again before it shows a list. This rests on one bad result (0.08; the
  other eight images: 0.62 to 2.0), and cells that really are flat will trigger it too. It needs the voxel size.
- **Cellpose unsure** (only with a `_seg.npy`): Cellpose predicts at every voxel the direction to the centre of its cell. `flow.js` measures
  how well each cell agrees with that, plane by plane, and lists a cell that disagrees at least twice as much as the typical cell in the image.
  It reads the colour picture of the flows (`flows[0]`), which the code of Cellpose 3 and 4 writes from both the window and scripts; its colours hold the direction
  to within rounding. If the picture is missing, resized or does not belong to the cells, the list works as before. The idea of leading people to where
  a model is unsure comes from [VessQC](https://arxiv.org/abs/2511.22236).
- **Fix:** merge, split (at the neck, or at points you click), delete, paint, erase, new cell, fill between painted slices.
  Painting never takes voxels from a neighbour unless you allow it. Undo and redo for every step.
- **After a fix:** the panel says what was done, checks the new cells again, and offers Next and Undo. After a split or merge it first shows
  the edge seen in the image in yellow, if that edge is clear: F fits the cells to it, → keeps the plain cut. Enter never changes a cell's shape, except to split at points you placed.
- **Keep:** progress is saved in the browser (IndexedDB) per image and label file, and offered when the same two files are
  opened again, with the voxel size you typed in. Exports: label TIFF (IDs from the file are kept, new cells get new IDs), measurements with a review
  column, and a log of every change (time, action, cells, voxels, place).
- Code: `web/src/viewer/cells.js` (pure functions), `fix.js` (edits and panel), `bigslice.js` (the large slice), `practice.js`.

- **Fit outline (F):** redraws a cell where its brightness falls halfway from its own typical value to what surrounds it. The
  outline is then smoothed a little, less for small cells, because noise makes it ragged, and moved to where the brightness falls fastest (measured in [precision.md](precision.md)). The proposed edge is shown in yellow first; "Fit all" does every loose outline as one step that can be undone.
  Cells that look merged and are also loose keep Split as the main button but show the yellow edge too: of 31 such cells in the test
  below, 26 really were merged, and fitting alone made 23 better and 5 worse. Loose cells that are faint, tiny, flat or cut get no
  preview, because fitting did not help them.

How good is it? Tested on Cellpose 3 (cyto3) results against expert or known labels. A cell is right when it overlaps one of them with
IoU >= 0.5 and does not also cover half of another (9 cells count as wrong only because of that). The outline rule was set on
three images (star27, skull, platy000) and then tested unchanged on six others: three *Platynereis* embryos, one
*Platynereis* confocal stack and two synthetic StarDist stacks, 1,098 cells of which 638 were wrong. Results with Cellpose 4 are [below](#with-cellpose-4).

| Error | cells | found without the outline rule | found now |
|---|---|---|---|
| Badly drawn outline | 213 | 34 | 124 |
| Merged | 96 | 51 | 63 |
| Part of a cell | 253 | 86 | 110 |
| Not a cell | 76 | 61 | 67 |

- It flags 508 cells and 364 of them are wrong (72%). Before, it flagged 246 and 232 were wrong (94%): the list is longer now,
  and the extra cells that count as right are mostly drawn loosely.
- Where the outline was the main reason (265 cells with an expert cell to compare), fitting made 206 better and 44 worse (19 of them
  by more than 0.1 IoU). Median IoU went from 0.50 to 0.66, right cells from 132 to 220, and two right cells became wrong. Simpler ways get fewer right:
  165 by trimming two voxels off every cell in each slice (the best of one, two or three), 148 with an Otsu threshold inside the cell.
- The faint rule, the smoothing and the rule for specks were changed in December 2026, on the first three images and one from another lab (below), and these numbers measured again. They hardly moved.
  The two simpler ways above were measured before the last change, on 270 cells.
- **Compared with a one-line rule it gains little without a `_seg.npy`.** For each image we took as many cells as the list has, by most unusual size (`scripts/judge_baseline.mjs`):

  | Really wrong, of those picked | picked | the list | unusual size | at random |
  |---|---|---|---|---|
  | All six images | 508 | 364 | 341 | 288 |
  | All six, with Cellpose's own prediction | 574 | 420 | 372 | 323 |
  | Without the confocal stack described below | 423 | 283 | 264 | 205 |

  On three of the six images the two found the same number. The list also says why a cell looks wrong and which repair fits, which size alone does not. 
  Drawing the cells at random again and again (bootstrap within each image) gives the list a lead of 23 wrong cells, with a 95% range of -4 to +49: not clearly better (`scripts/judge_lead.py`). With a
  `_seg.npy` the lead is 48 (21 to 74): clearly better.
- It still misses 274 of the 638 wrong cells (218 with Cellpose's own prediction, below). 
- **One of the six images distorts these totals.** On the confocal stack Cellpose got 8 of 256 cells right, and the list found 81 of the 248 wrong ones. We first
  blamed the dim image. Most of it was our setting: slices were segmented one by one and joined. On the same 300 x 300 crop (152 true cells) that gave 52 right of 230,
  and full 3D gave 106 right of 140. Without this image, 423 of 842 cells are listed and 283 of them are wrong (67%), out of 390 wrong cells (73%);
  with Cellpose's own prediction 476 are listed and 326 are wrong (68%), which is 83% of the wrong cells.
- Suggestions of missed cells are unproven: on the first three images tested none of 7 matched an expert-labelled nucleus. They are hidden until you ask for them.
- Nobody outside this project has used the tool yet.

With Cellpose's own prediction (rule set on the same three images, then tested once on the same six):

| Error | cells | label TIFF | `_seg.npy` |
|---|---|---|---|
| Badly drawn outline | 213 | 124 | 132 |
| Merged | 96 | 63 | 77 |
| Part of a cell | 253 | 110 | 142 |
| Not a cell | 76 | 67 | 69 |

- It adds 66 cells to the list, and 56 of them are wrong (85%). In all, 574 cells are listed and 420 are wrong (73%).
- It depends on the image: one synthetic stack gained 14 wrong cells for 5 false alarms, another gained nothing. On its own it ranks wrong
  cells above right ones about as well as the list does (0.72 against 0.70, where 0.5 is guessing); it helps because it finds different ones.
- Checked in Chrome on two files saved by a script with Cellpose 3.1.1: the same cells as a separate Python calculation.
- Cellpose 4.3: five files opened with every label and every byte of the flow picture equal to what numpy reads: full 3D and stitched, each saved by a script and by
  the Cellpose window, and one saved after deleting a cell in the window. The window and the saving code were Cellpose's own; the network output fed to them came from
  the older cyto3 model. Real results of the new model are tested [below](#with-cellpose-4).

Does the main button help? Right cells (IoU >= 0.5) among the listed ones, on the same six images (`scripts/judge_buttons.mjs`):

| Reason and button | listed | before | after the button | then fitted to the image |
|---|---|---|---|---|
| Looks merged: Split | 52 | 6 | 46 | 71 (21 cases better, 1 worse) |
| Looks cut in two: Merge | 46 | 26 | 22 | 30 (9 better, 1 worse) |
| Rough outline: Fit | 32 | 6 | 13 | |
| Loose outline: Fit | 266 | 132 | 221 | |
| Speck or faint blob: Delete | 66 | 1 | 0 | (65 were wrong) |

- "Before" for a cut cell counts the neighbour too. Merging alone moved the neighbour closer to the true cell in 24 cases and further away in 4 (all nine images), but few cross
  the 0.5 line until the outline is fitted.
- The six images had been looked at before these buttons were designed, so this table is weaker evidence than the ones above.

## With Cellpose 4
The same nine images again on 31 December 2026, with Cellpose 4.3 and its default model (`cpsam_v2`, released June 2026) and default settings. Two rules were changed after looking at the
results on star27 and platy000 (star28 had also been seen): cells under a tenth of the typical volume are always listed (unless the image edge cuts them), and Delete is the main button for them and for very large faint blobs. The rules were then left alone and the six images
scored once. star28 is not a clean test, but it is only 31 of the 1,079 cells.

| Image | expert cells | right with Cellpose 3 | right with Cellpose 4 | wrong cells with Cellpose 4 |
|---|---|---|---|---|
| star28 (synthetic) | 20 | 5 | 20 | 11 |
| star29 (synthetic) | 164 | 93 | 157 | 32 |
| platy100 | 113 | 70 | 99 | 18 |
| platy200 | 198 | 114 | 168 | 46 |
| platy300 | 311 | 170 | 234 | 79 |
| ish (confocal) | 163 | 8 | 113 | 102 |
| All | 969 | 460 | 791 | 288 |

| Of 1,079 cells, 288 wrong | picked | really wrong: the list | unusual size | at random | lead over size (95% range) |
|---|---|---|---|---|---|
| Label TIFF | 246 | 210 (85%) | 185 | 75 | 25 (12 to 38) |
| `_seg.npy` | 280 | 220 (79%) | 192 | 86 | 28 (15 to 41) |

| Error | cells | label TIFF | `_seg.npy` |
|---|---|---|---|
| Part of a cell | 125 | 104 | 109 |
| Not a cell | 81 | 66 | 69 |
| Merged | 68 | 36 | 38 |
| Badly drawn outline | 14 | 4 | 4 |

| Reason and button | listed | right before | after the button | then fitted to the image |
|---|---|---|---|---|
| Speck or faint blob: Delete | 110 | 1 | 0 | (109 were wrong) |
| Looks merged: Split | 37 | 10 | 66 | 60 (none better, 5 worse) |
| Looks cut in two: Merge | 44 | 39 | 39 | 39 |
| Rough outline: Fit | 21 | 12 | 15 | |
| Loose outline: Fit | 17 | 16 | 13 | |

- **The mistakes are different.** Badly drawn outlines went from 213 to 14. What is left is mostly pieces, specks and joined cells.
- **Fit usually makes a Cellpose 4 cell worse.** Of the 791 right cells, fitting moved 632 further from the expert's outline and 65 closer, and made 47 wrong. Of the 17 cells listed as loose, only one was wrong,
  and fitting made 16 worse. The Viewer says this next to the button, but still offers Fit, because it cannot tell which program made the labels.
- The list misses 78 wrong cells, 32 of them merged. Cellpose's own prediction, which helped much with Cellpose 3, adds 34 cells here and only 10 of them are wrong.
- The "whole result looks wrong" message, right for the confocal stack with Cellpose 3, does not appear with Cellpose 4 (typical height over width 0.72 to 1.33 on the six images).
- A real 1.1 GB `_seg.npy` (113 slices of 660 x 700) opened in about 10 seconds. On a Mac with 8 GB, Chrome was closed by the system when the model was running at the same time.
- As with Cellpose 3, the synthetic and the *ish* and *platy* images were run in the mode given in `scripts/cellpose_labels.py` (full 3D or slices joined). We do not know whether the new model was trained on any of these images.

## Another lab's files
Opened as they are: two images of mouse embryo nuclei with the masks of the lab's own Biom3D model
([public data](https://doi.org/10.18145/t2dq-1j51), slice step 1 µm from [their paper](https://doi.org/10.21769/bioprotoc.5878)). Both masks hold only 0 and 255. The
faint rule and the smoothing were set partly on the first image. The second was opened once, after the code was final.

| Image | reference nuclei | right before | right after Split | listed | really wrong, of those | the same number by unusual size |
|---|---|---|---|---|---|---|
| ...LaminGFP-10 | 54 | 46 | 50 (2 presses) | 14 | 11 of 17 | 11 |
| ...LaminGFP-31 | 43 | 41 | 41 (1 press) | 8 | 5 of 5 | 5 |

- On the second image the split separated two nuclei that are clearly apart from the side, but the reference joins them too, so it does not count as a gain.
- Here the list found no more than unusual size does. Two images show that such files can be used, not how well it works in general.
- The reference leaves out some nuclei that are visible deep in the first stack, at least 4 of the 17 pieces counted as wrong there. So "really wrong" is too high in this table.
- Nuclei deep in the first stack are still listed as faint in 2 cases.

- To repeat: `scripts/cellpose_labels.py` (runs the Cellpose version that is installed; `DIR=` keeps the results of each apart), `judge_prep.py`, `judge_fix.mjs`, `judge_buttons.mjs`, `judge_baseline.mjs`, and `judge_flow.mjs` for the table with `_seg.npy` (needs the test images in `data/raw/real`).

Speed: a 113 x 660 x 700 stack (52 million voxels, 230 cells) opened in 7 s, was checked in 2 s, and edits took under 0.2 s
on an Apple laptop. Limits: the image must fit in memory (640 cubed voxels at most), one time point at a time, labels must be
a TIFF of the same size as the image, and undo history ends when you press Done or reload.
