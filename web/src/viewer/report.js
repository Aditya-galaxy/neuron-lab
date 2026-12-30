// The text of a problem report: what kind of image and what happened, never names, voxels or positions. The person sees it,
// can edit it, and sends it themselves.
import { HOW } from './fix.js';
const count = (list) => { const m = new Map(); for (const k of list) m.set(k, (m.get(k) || 0) + 1); return [...m].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${n} ${k}`).join(', ') || 'none'; };

export function reportText(S, seg) {
  const { G, fix: { E } } = seg, g = S.geo, L = [`Neuron Lab ${__VERSION__}`, `Browser: ${navigator.userAgent}`];
  if (S.failed) L.push(`Last error: ${S.failed}`);
  if (g && S.img) L.push(`Image: ${g.shape.slice().reverse().join(' × ')} voxels (x × y × z), ${S.img.levels[S.L]?.dtype}, ${S.img.nC} channel${S.img.nC > 1 ? 's' : ''}, ${S.img.nT} time point${S.img.nT > 1 ? 's' : ''}`, `Voxel size: ${g.voxel.slice().reverse().map((v) => +v.toPrecision(4)).join(' × ')} ${S.img.unitKnown ? 'µm' : '(not in the file)'}`, `Format: ${S.img.format}`);
  else L.push('No image open');
  if (G.res) L.push(`Cells: ${G.res.objs.length}, from ${!G.params?.file ? 'the Viewer’s own reconstruction' : /\.npy$/i.test(G.params.file) ? 'a numpy or Cellpose _seg.npy file' : 'a label TIFF or the practice image'}`);
  if (E.on && E.list) {
    const made = E.log.filter((o) => o.kind && !/^looks right$/i.test(o.kind)), ok = [...E.state.values()].filter((s) => s === 'ok').length;
    if (/\.npy$/i.test(G.params?.file ?? '')) L.push(`Cellpose’s own prediction: ${E.arrows ? 'used' : 'not in the file, or it does not fit these cells'}`);
    L.push(`Still on the list: ${count(E.list.map((x) => HOW[x.why[0].kind].toLowerCase()))}`, `Marked “looks right”: ${ok}`, `Changes: ${count(made.map((o) => o.kind.toLowerCase()))}`);
  }
  return L.join('\n');
}
/** A new public issue with the text filled in; the person still has to press Submit on GitHub. */
export const reportUrl = (say, text) => `https://github.com/Aditya-galaxy/neuron-lab/issues/new?labels=${encodeURIComponent('cell fixer')}&title=${encodeURIComponent(say.trim().split('\n')[0].slice(0, 80))}&body=${encodeURIComponent(`${say.trim()}\n\n\`\`\`\n${text.trim()}\n\`\`\`\n`.slice(0, 6000))}`;
