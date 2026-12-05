// Three orthogonal slice views (XY, YZ, XZ) through the crosshair, drawn on the CPU from the raw data.
// Hover reads out the raw value of every channel at that voxel; click moves the crosshair; wheel steps the slice.
export function createSlices(el, { onCross, onHover, onPick }) {
  const views = ['xy', 'yz', 'xz'].map((k) => {
    const box = document.createElement('div'); box.className = 'slice'; box.dataset.k = k;
    const cv = document.createElement('canvas'), lab = document.createElement('span'); lab.className = 'sliceLab';
    box.append(cv, lab); el.append(box);
    return { k, box, cv, ctx: cv.getContext('2d'), lab };
  });
  let D = null; // {chans:[{raw, lut(v)->[r,g,b] scaled 0..1, on}], shape:[Z,Y,X], voxel:[z,y,x]}
  const cross = [0, 0, 0];
  let marks = []; // {type, a, b, r: [rz, ry, rx] voxel radii, color}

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
      if (D.overlay) drawOverlay(px, wa, ha, fa, W, H);
      for (let o = 3; o < px.length; o += 4) px[o] = 255;
      v.ctx.putImageData(v.img, 0, 0);
      // crosshair lines
      v.ctx.strokeStyle = 'rgba(93,255,138,.55)'; v.ctx.lineWidth = Math.max(W, H) / 300;
      v.ctx.beginPath(); v.ctx.moveTo(cross[wa] + 0.5, 0); v.ctx.lineTo(cross[wa] + 0.5, H); v.ctx.moveTo(0, cross[ha] + 0.5); v.ctx.lineTo(W, cross[ha] + 0.5); v.ctx.stroke();
      drawMarks(v, wa, ha, fa, W, H);
      v.lab.textContent = `${v.k.toUpperCase()} · ${NAME[fa]} = ${cross[fa]} / ${D.shape[fa] - 1}`;
    }
  }

  // segmentation overlay: {field, thr} tints voxels above the threshold (preview); {labels, color(id), sel} tints
  // each object in its colour, with its outline brighter; the selected object stands out
  function drawOverlay(px, wa, ha, fa, W, H) {
    const o = D.overlay, p = [0, 0, 0]; p[fa] = cross[fa];
    const val = (i, j) => { if (i < 0 || j < 0 || i >= W || j >= H) return 0; p[wa] = i; p[ha] = j; const k = idx(p[0], p[1], p[2]); return o.labels ? o.labels[k] : o.field[k] > o.thr ? 1 : 0; };
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
      const id = val(i, j); if (!id) continue;
      const edge = val(i - 1, j) !== id || val(i + 1, j) !== id || val(i, j - 1) !== id || val(i, j + 1) !== id;
      const c = o.labels ? o.color(id) : [255, 64, 200], sel = o.labels && id === o.sel, a = edge ? (sel ? 1 : 0.85) : sel ? 0.55 : o.labels ? 0.28 : 0.35;
      const q = 4 * (j * W + i); px[q] = px[q] * (1 - a) + c[0] * a; px[q + 1] = px[q + 1] * (1 - a) + c[1] * a; px[q + 2] = px[q + 2] * (1 - a) + c[2] * a;
    }
  }

  // measurements drawn on each view: lines in projection (solid near this slice, faint elsewhere), spheres as the
  // ellipse where this slice cuts them, points as rings
  function drawMarks(v, wa, ha, fa, W, H) {
    const c = v.ctx, lw = Math.max(W, H) / 220, at = (p) => [p[wa] + 0.5, p[ha] + 0.5];
    for (const m of marks) {
      c.strokeStyle = c.fillStyle = m.color; c.lineWidth = lw; c.globalAlpha = 1;
      if (m.type === 'sphere') {
        const d = cross[fa] - m.a[fa], rf = m.r[fa]; if (Math.abs(d) > rf) continue;
        const k = Math.sqrt(1 - (d / rf) ** 2), [x, y] = at(m.a);
        c.beginPath(); c.ellipse(x, y, Math.max(0.5, m.r[wa] * k), Math.max(0.5, m.r[ha] * k), 0, 0, 7); c.stroke(); continue;
      }
      const near = (p) => Math.abs(p[fa] - cross[fa]) <= 1.5;
      const ring = (p) => { const [x, y] = at(p); c.globalAlpha = near(p) ? 1 : 0.45; c.beginPath(); c.arc(x, y, lw * 2.6, 0, 7); c.stroke(); };
      ring(m.a);
      if (m.b) { ring(m.b); c.globalAlpha = 0.85; c.setLineDash([lw * 3, lw * 2]); const [x1, y1] = at(m.a), [x2, y2] = at(m.b); c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke(); c.setLineDash([]); }
    }
    c.globalAlpha = 1;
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
    v.cv.addEventListener('click', (e) => {
      if (!D) return; const p = voxelAt(v, e); if (!p) return;
      if (onPick?.(p, v.k)) return; // a measuring tool took the click
      cross.splice(0, 3, ...p); redraw(); onCross([...cross]);
    });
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
    setMarks(m) { marks = m; redraw(); },
    setOverlay(o) { if (D) { D.overlay = o; redraw(); } },
    get cross() { return [...cross]; },
    values,
  };
}
