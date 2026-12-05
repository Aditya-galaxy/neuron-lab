// Three orthogonal slice views (XY, YZ, XZ) through the crosshair, drawn on the CPU from the raw data.
// Hover reads out the raw value of every channel at that voxel; click moves the crosshair; wheel steps the slice.
export function createSlices(el, { onCross, onHover }) {
  const views = ['xy', 'yz', 'xz'].map((k) => {
    const box = document.createElement('div'); box.className = 'slice'; box.dataset.k = k;
    const cv = document.createElement('canvas'), lab = document.createElement('span'); lab.className = 'sliceLab';
    box.append(cv, lab); el.append(box);
    return { k, box, cv, ctx: cv.getContext('2d'), lab };
  });
  let D = null; // {chans:[{raw, lut(v)->[r,g,b] scaled 0..1, on}], shape:[Z,Y,X], voxel:[z,y,x]}
  const cross = [0, 0, 0];

  // view k -> (width axis, height axis, fixed axis), axes as indices into [z, y, x]
  const AX = { xy: [2, 1, 0], yz: [0, 1, 2], xz: [2, 0, 1] };
  const NAME = ['z', 'y', 'x'];

  function idx(z, y, x) { const [, Y, X] = D.shape; return (z * Y + y) * X + x; }

  function draw() {
    if (!D) return;
    for (const v of views) {
      const [wa, ha, fa] = AX[v.k], W = D.shape[wa], H = D.shape[ha];
      if (v.cv.width !== W || v.cv.height !== H) { v.cv.width = W; v.cv.height = H; v.img = v.ctx.createImageData(W, H); }
      // keep the physical aspect ratio
      v.cv.style.aspectRatio = `${W * D.voxel[wa]} / ${H * D.voxel[ha]}`;
      const px = v.img.data, p = [0, 0, 0]; p[fa] = cross[fa];
      px.fill(0);
      for (const ch of D.chans) {
        if (!ch.on) continue;
        const { raw } = ch, [cr, cg, cb] = ch.rgb, lo = ch.win[0], span = (Math.abs(ch.win[1] - ch.win[0]) < 1e-9 ? 1e-9 : ch.win[1] - ch.win[0]), g = ch.gamma;
        for (let j = 0; j < H; j++) {
          p[ha] = j;
          for (let i = 0; i < W; i++) {
            p[wa] = i;
            let t = (raw[idx(p[0], p[1], p[2])] - lo) / span; t = t <= 0 ? 0 : t >= 1 ? 1 : g === 1 ? t : Math.pow(t, g);
            const o = 4 * (j * W + i); px[o] += cr * t * 255; px[o + 1] += cg * t * 255; px[o + 2] += cb * t * 255;
          }
        }
      }
      for (let o = 3; o < px.length; o += 4) px[o] = 255;
      v.ctx.putImageData(v.img, 0, 0);
      // crosshair lines
      v.ctx.strokeStyle = 'rgba(93,255,138,.55)'; v.ctx.lineWidth = Math.max(W, H) / 300;
      v.ctx.beginPath(); v.ctx.moveTo(cross[wa] + 0.5, 0); v.ctx.lineTo(cross[wa] + 0.5, H); v.ctx.moveTo(0, cross[ha] + 0.5); v.ctx.lineTo(W, cross[ha] + 0.5); v.ctx.stroke();
      v.lab.textContent = `${v.k.toUpperCase()} · ${NAME[fa]} = ${cross[fa]} / ${D.shape[fa] - 1}`;
    }
  }

  function voxelAt(v, e) {
    const [wa, ha, fa] = AX[v.k], r = v.cv.getBoundingClientRect();
    const i = Math.floor(((e.clientX - r.left) / r.width) * D.shape[wa]), j = Math.floor(((e.clientY - r.top) / r.height) * D.shape[ha]);
    if (i < 0 || j < 0 || i >= D.shape[wa] || j >= D.shape[ha]) return null;
    const p = [...cross]; p[wa] = i; p[ha] = j; p[fa] = cross[fa]; return p;
  }
  let raf = 0;
  const redraw = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; draw(); }); };
  for (const v of views) {
    v.cv.addEventListener('mousemove', (e) => { if (!D) return; const p = voxelAt(v, e); if (p) onHover(p, values(p)); });
    v.cv.addEventListener('mouseleave', () => onHover(null));
    v.cv.addEventListener('click', (e) => { if (!D) return; const p = voxelAt(v, e); if (p) { cross.splice(0, 3, ...p); redraw(); onCross([...cross]); } });
    v.cv.addEventListener('wheel', (e) => {
      if (!D) return; e.preventDefault(); const fa = AX[v.k][2];
      cross[fa] = Math.min(D.shape[fa] - 1, Math.max(0, cross[fa] + (e.deltaY > 0 ? 1 : -1))); redraw(); onCross([...cross]);
    }, { passive: false });
  }
  function values(p) { return D.chans.map((ch) => ch.raw[idx(p[0], p[1], p[2])]); }

  return {
    setData(d) { D = d; cross.splice(0, 3, ...d.shape.map((n) => n >> 1)); draw(); return [...cross]; },
    update(d) { if (D) Object.assign(D, d); redraw(); },
    setCross(p) { cross.splice(0, 3, ...p); redraw(); },
    get cross() { return [...cross]; },
    values,
  };
}
