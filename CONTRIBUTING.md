# Contributing

Thank you for wanting to help. One person looks after this project, so a reply can take a week or more.

## The most useful things you can send
1. **A stack where the cell fixer fails.** Open an issue with what you expected and what happened. Only share images you are
   allowed to make public: no unpublished data without your group's agreement, and never patient data.
2. **What stopped you.** A step you could not find, or a format that would not open.
3. **Code.** The [starter tasks](docs/starter-tasks.md) are a good way in. For anything larger, open an issue first so you do
   not spend a weekend on something that does not fit.

## House rules
- **Real data, honest words.** Say what is measured, what is approximate and what is a model. Label models "Model".
- **Prove numbers.** Compare a new measurement with an independent tool (numpy, scipy, tifffile) and say how in the pull request.
- **Held-back images.** If you tune a setting, report results on images you did not tune on, including where it got worse.
- **Files stay on the user's computer.** No uploads, accounts or analytics.
- **Every edit can be undone.** In the cell fixer, change labels only through `commit()` in `web/src/viewer/fix.js`.

## Making a change
```
npm --prefix web ci && npm --prefix web run assets
npm --prefix web run dev       # http://localhost:5287
npm --prefix web run check     # before a pull request; needs Google Chrome
```
Plain JavaScript, three.js and Vite, no framework. The cell fixer lives in `web/src/viewer/`: `cells.js` has the calculations with
no page code, `fix.js` the edits and panel. If you change behaviour, add to `web/checks/fixcells.mjs`; keep each check under
30 seconds. GitHub runs the same checks on pull requests. The maintainer deploys the site.

By contributing you agree that your code is released under the BSD 3-Clause licence. If you add data, add its source and
licence to `DATA-LICENSES.md`. Be kind and assume good intent.
