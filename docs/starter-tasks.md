# Starter tasks

Each stands alone. Comment on, or open, an issue before you begin so two people do not do the same one.

## Small
1. **Plant a loose outline in the practice image.** `/viewer?practice` has nine planted mistakes but no loose outline, so people
   cannot try "Fit outline" without their own data. Change `web/src/viewer/practice.js` and the counts in `web/checks/fixcells.mjs`.
   *Done when* the list shows it, F fixes it, and the checks pass.
2. **Update the GitHub Actions versions** in `.github/workflows/checks.yml`; the run warns that the current ones use an old Node.
   *Done when* the run passes without the warning.

## Medium
3. **Open Cellpose `_seg.npy` files.** Today people must save labels as TIFF first. Read the `masks` array in the browser, next to
   `web/src/viewer/labeltiff.js`. *Done when* a file saved by Cellpose opens with every voxel equal to numpy's reading.
4. **Fit outline without harm.** On held-back images, fitting made 22 of 265 cells worse by more than 0.1 IoU. Find what they
   share and skip or warn on them. See `fitOutline` in `web/src/viewer/cells.js`.
   *Done when* fewer get worse on images you did not tune on, without losing most of the gains.

## Harder
5. **Cells cut into parts.** The check finds 109 of 253. See `suspicions` in `cells.js`.
6. **Missed cells.** None of the 7 suggestions tested was a labelled nucleus. See `missed` in `cells.js`. Improve it, or show with
   numbers that it should go.

How to get the test images and run the scoring: [development.md](development.md).
