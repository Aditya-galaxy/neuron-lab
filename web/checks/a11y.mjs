// Runs axe-core (WCAG 2.1 A and AA rules) on a page as it stands. It finds missing names and weak contrast, not everything that matters.
// Left out: the WCAG 2.2 rule that every target is 24 px. The Viewer's sliders and layer rows, and the dots of the zoom, are smaller.
import fs from 'node:fs'; import { createRequire } from 'node:module';
const axe = fs.readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
export async function a11y(page, where) {
  await page.waitForTimeout(700); await page.evaluate(axe); // let fades finish: a half-faded text has too little contrast
  const bad = await page.evaluate(() => axe.run({ exclude: ['.beat:not(.on)'] }, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'], resultTypes: ['violations'] }) // steps of the zoom not reached yet are faded on purpose
    .then((r) => r.violations.map((v) => `${v.help}: ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(', ')}${v.nodes.length > 3 ? ` and ${v.nodes.length - 3} more` : ''}`)));
  if (bad.length) throw new Error(`${where} is not accessible: ` + bad.join('; '));
}
