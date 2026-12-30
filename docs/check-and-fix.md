# Check and fix a segmentation
For people who already have a 3D result from Cellpose, StarDist or Fiji and spend hours correcting it. Drop the image and
its labels together (or File › Open Cell Labels), or press "try it on a synthetic image" (`/viewer?practice`), which has ten planted mistakes: three merged pairs, three cut
cells, two missed cells, one false cell and one loose outline.
- **Labels it opens:** a Cellpose `_seg.npy`, a plain numpy `.npy`, or a label TIFF, the same size as the image and one time point
  at a time. `web/src/viewer/npy.js` reads the masks (2.5 of 26 MB for one real file), then the flow picture slice by slice. It never runs code from
  the file: anything it does not know becomes an inert placeholder. Checked voxel by voxel against numpy 1 and 2 (`scripts/test_npy.mjs`)
  and on two files saved by Cellpose 3.1.1; files from Cellpose 4 have not been tested.
- **Report a problem** (Help menu, the panel, or an error message): prepares a text with the image size, voxel size, number of cells,
  what is on the list and which changes were made. It holds no image, labels or file names. The page sends nothing: you copy it or
  open it as a public GitHub issue.
- **Find:** every cell is measured and compared with the others in the image. The list gives a plain reason for each: looks
  merged (two centres joined by a neck), looks cut in two (much of its surface lies against one neighbour), in pieces,
  very large or small, one slice thick, an outline that does not follow the image, faint, or a bright spot with no label.
- **Cellpose unsure** (only with a `_seg.npy`): Cellpose predicts at every voxel the direction to the centre of its cell. `flow.js` measures
  how well each cell agrees with that, plane by plane, and lists a cell that disagrees at least twice as much as the typical cell in the image.
  It reads the colour picture of the flows (`flows[0]`), which the code of Cellpose 3 and 4 writes from both the window and scripts; its colours hold the direction
  to within rounding. If the picture is missing, resized or does not belong to the cells, the list works as before. The idea of leading people to where
  a model is unsure comes from [VessQC](https://arxiv.org/abs/2511.22236).
- **Fix:** merge, split (at the neck, or at points you click), delete, paint, erase, new cell, fill between painted slices.
  Painting never takes voxels from a neighbour unless you allow it. Undo and redo for every step.
- **Keep:** progress is saved in the browser (IndexedDB) per image and label file, and offered when the same two files are
  opened again. Exports: label TIFF (IDs from the file are kept, new cells get new IDs), measurements with a review
  column, and a log of every change (time, action, cells, voxels, place).
- Code: `web/src/viewer/cells.js` (pure functions), `fix.js` (edits and panel), `bigslice.js` (the large slice), `practice.js`.

- **Fit outline (F):** redraws a cell where its brightness falls halfway from its own typical value to what surrounds it. The
  proposed edge is shown in yellow first; "Fit all" does every loose outline as one step that can be undone.
  Cells that look merged and are also loose keep Split as the main button but show the yellow edge too: of 39 such cells in the test
  below, 25 really were merged, and fitting alone made 31 better and 5 worse. Loose cells that are faint, tiny, flat or cut get no
  preview, because fitting did not help them.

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
- It still misses 276 of the 638 wrong cells (219 with Cellpose's own prediction, below). Dim, crowded data is the weakest: on the confocal stack Cellpose got 8 of 256 cells
  right and the list found 81 of the 248 wrong ones.
- Suggestions of missed cells are unproven: on the first three images tested none of 7 matched an expert-labelled nucleus.
- Nobody outside this project has used the tool yet.

With Cellpose's own prediction (rule set on the same three images, then tested once on the same six):

| Error | cells | label TIFF | `_seg.npy` |
|---|---|---|---|
| Badly drawn outline | 213 | 123 | 131 |
| Merged | 96 | 63 | 77 |
| Part of a cell | 253 | 109 | 142 |
| Not a cell | 76 | 67 | 69 |

- It adds 67 cells to the list, and 57 of them are wrong (85%). In all, 571 cells are listed and 419 are wrong (73%).
- It depends on the image: one synthetic stack gained 14 wrong cells for 5 false alarms, another gained nothing. On its own it ranks wrong
  cells above right ones about as well as the list does (0.72 against 0.69, where 0.5 is guessing); it helps because it finds different ones.
- Checked in Chrome on two files saved by a script with Cellpose 3.1.1: the same cells as a separate Python calculation. Files saved from the
  Cellpose window, and any from Cellpose 4, have not been tested; their layout was read from Cellpose's code.

- To repeat: `scripts/cellpose_labels.py`, `judge_prep.py`, `judge_fix.mjs`, and `judge_flow.mjs` for the last table (needs the test images in `data/raw/real`).

Speed: a 113 x 660 x 700 stack (52 million voxels, 230 cells) opened in 7 s, was checked in 2 s, and edits took under 0.2 s
on an Apple laptop. Limits: the image must fit in memory (640 cubed voxels at most), one time point at a time, labels must be
a TIFF of the same size as the image, and undo history ends when you press Done or reload.
