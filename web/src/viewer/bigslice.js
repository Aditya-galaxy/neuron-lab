// One large slice for checking and painting cells: zoom, pan, step through slices, cell outlines, brush.
// Drawn from the same raw arrays and label image as the small slices. Coordinates handed out are voxels [z, y, x].
const AX = { xy: [2, 1, 0], xz: [2, 0, 1], yz: [1, 0, 2] }, NAME = ['z', 'y', 'x'];

export function createBigSlice(el, h) { // h: { data() -> {chans, shape, voxel, labels, color(id), focus: Set, seeds, ghost, plan: Set} | null, down, move, up, brush() -> µm | 0, cursor() }
  const cv = document.createElement('canvas'), top = document.createElement('div'), c = cv.getContext('2d'), off = document.createElement('canvas'), oc = off.getContext('2d'); top.className = 'bsTop';
  top.innerHTML = `<div class="seg">${Object.keys(AX).map((k) => `<button data-v="${k}" class="${k === 'xy' ? 'on' : ''}">${k.toUpperCase()}</button>`).join('')}</div><input type="range" min="0" value="0" aria-label="Slice"><span class="num"></span><button data-v="fit" title="Show the whole slice (0)">Fit</button>`;
  el.append(cv, top); const V = { k: 'xy', pos: [0, 0, 0], zoom: 1, cx: 0, cy: 0, fill: 0.22, hover: null, dim: '' }, sl = top.querySelector('input'), lab = top.querySelector('span');
  const size = () => { const r = window.devicePixelRatio || 1, w = el.clientWidth, H = el.clientHeight; if (cv.width !== Math.round(w * r) || cv.height !== Math.round(H * r)) { cv.width = Math.round(w * r); cv.height = Math.round(H * r); } return [w, H, r]; };
  const base = (D) => { const [wa, ha] = AX[V.k], [w, H] = size(); return Math.min(w / (D.shape[wa] * D.voxel[wa]), (H - 40) / (D.shape[ha] * D.voxel[ha])); }; // screen px per µm at "fit"
  const map = (D) => { const [wa, ha, fa] = AX[V.k], [w, H] = size(), s = base(D) * V.zoom; return { wa, ha, fa, sx: s * D.voxel[wa], sy: s * D.voxel[ha], x0: w / 2 - V.cx * s * D.voxel[wa], y0: H / 2 + 14 - V.cy * s * D.voxel[ha] }; };
  function fit() { const D = h.data(); if (!D) return; const [wa, ha] = AX[V.k]; V.zoom = 1; V.cx = D.shape[wa] / 2; V.cy = D.shape[ha] / 2; redraw(); }

  let img = null;
  function draw() {
    const D = h.data(), [w, H, r] = size(); c.setTransform(r, 0, 0, r, 0, 0); c.fillStyle = '#000'; c.fillRect(0, 0, w, H); if (!D) return;
    const { wa, ha, fa, sx, sy, x0, y0 } = map(D), W = D.shape[wa], Hh = D.shape[ha], st = [D.shape[1] * D.shape[2], D.shape[2], 1], z = (V.pos[fa] = Math.min(D.shape[fa] - 1, Math.max(0, V.pos[fa])));
    if (off.width !== W || off.height !== Hh || !img) { off.width = W; off.height = Hh; img = oc.createImageData(W, Hh); }
    const px = img.data, o0 = z * st[fa]; px.fill(0);
    for (const ch of D.chans) { if (!ch.on) continue; const lo = ch.win[0], sp = ch.win[1] - ch.win[0] || 1e-9, g = ch.gamma, [R, G, B] = ch.rgb.map((v) => v * 255);
      for (let j = 0, o = 0; j < Hh; j++) for (let i = 0, k = o0 + j * st[ha]; i < W; i++, k += st[wa], o += 4) { let t = (ch.raw[k] - lo) / sp; t = t <= 0 ? 0 : t >= 1 ? 1 : g === 1 ? t : t ** g; px[o] += R * t; px[o + 1] += G * t; px[o + 2] += B * t; } }
    const L = D.labels;
    if (L) for (let j = 0, o = 0; j < Hh; j++) for (let i = 0, k = o0 + j * st[ha]; i < W; i++, k += st[wa], o += 4) {
      const id = L[k]; if (!id) continue; const q = D.color(id), a = D.focus.has(id) ? Math.min(0.6, V.fill * 1.9) : V.fill; px[o] += (q[0] - px[o]) * a; px[o + 1] += (q[1] - px[o + 1]) * a; px[o + 2] += (q[2] - px[o + 2]) * a;
    }
    if (D.ghost) for (const k of D.ghost) { const p = [(k / st[0]) | 0, ((k / st[1]) | 0) % D.shape[1], k % D.shape[2]]; if (p[fa] !== z) continue; const o = 4 * (p[ha] * W + p[wa]); px[o] = 255; px[o + 1] = px[o + 1] * 0.4 + 100; px[o + 2] *= 0.4; }
    for (let o = 3; o < px.length; o += 4) px[o] = 255;
    oc.putImageData(img, 0, 0); c.imageSmoothingEnabled = false; c.drawImage(off, x0, y0, W * sx, Hh * sy);
    if (L) { // outlines along voxel edges, only for what is on screen
      const i0 = Math.max(0, Math.floor(-x0 / sx)), i1 = Math.min(W - 1, Math.ceil((w - x0) / sx)), j0 = Math.max(0, Math.floor(-y0 / sy)), j1 = Math.min(Hh - 1, Math.ceil((H - y0) / sy)), paths = new Map(), at = (i, j) => (i < 0 || j < 0 || i >= W || j >= Hh ? 0 : L[o0 + j * st[ha] + i * st[wa]]);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const id = at(i, j); if (!id) continue; const l = at(i - 1, j) !== id, rr = at(i + 1, j) !== id, u = at(i, j - 1) !== id, b = at(i, j + 1) !== id; if (!(l || rr || u || b)) continue;
        let p = paths.get(id); if (!p) paths.set(id, (p = new Path2D())); const X = x0 + i * sx, Y = y0 + j * sy;
        if (l) { p.moveTo(X, Y); p.lineTo(X, Y + sy); } if (rr) { p.moveTo(X + sx, Y); p.lineTo(X + sx, Y + sy); } if (u) { p.moveTo(X, Y); p.lineTo(X + sx, Y); } if (b) { p.moveTo(X, Y + sy); p.lineTo(X + sx, Y + sy); }
      }
      for (const [id, p] of paths) { const f = D.focus.has(id); c.strokeStyle = f ? '#fff' : `rgb(${D.color(id)})`; c.lineWidth = f ? 2.2 : 1; c.stroke(p); }
    }
    if (D.plan) { // a proposed outline, in yellow
      const p = new Path2D(), q = [0, 0, 0], has = (i, j) => { if (i < 0 || j < 0 || i >= W || j >= Hh) return false; return D.plan.has(o0 + j * st[ha] + i * st[wa]); };
      for (const k of D.plan) { q[0] = (k / st[0]) | 0; q[1] = ((k / st[1]) | 0) % D.shape[1]; q[2] = k % D.shape[2]; if (q[fa] !== z) continue; const i = q[wa], j = q[ha], X = x0 + i * sx, Y = y0 + j * sy;
        if (!has(i - 1, j)) { p.moveTo(X, Y); p.lineTo(X, Y + sy); } if (!has(i + 1, j)) { p.moveTo(X + sx, Y); p.lineTo(X + sx, Y + sy); } if (!has(i, j - 1)) { p.moveTo(X, Y); p.lineTo(X + sx, Y); } if (!has(i, j + 1)) { p.moveTo(X, Y + sy); p.lineTo(X + sx, Y + sy); } }
      c.strokeStyle = '#111'; c.lineWidth = 4; c.stroke(p); c.strokeStyle = '#ffd23d'; c.lineWidth = 2; c.stroke(p);
    }
    for (const [n, s] of D.seeds.entries()) { const X = x0 + (s[wa] + 0.5) * sx, Y = y0 + (s[ha] + 0.5) * sy, near = Math.abs(s[fa] - z) < 1; c.globalAlpha = near ? 1 : 0.5; c.fillStyle = '#ffd23d'; c.beginPath(); c.arc(X, Y, 8, 0, 7); c.fill(); c.fillStyle = '#111'; c.font = '600 11px system-ui'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(n + 1, X, Y); c.globalAlpha = 1; }
    const b = h.brush(); if (b && V.hover) { c.strokeStyle = '#fff'; c.lineWidth = 1.2; c.beginPath(); c.arc(V.hover[0], V.hover[1], Math.max(2, (b * sx) / D.voxel[wa]), 0, 7); c.stroke(); }
    sl.max = D.shape[fa] - 1; sl.value = z; lab.textContent = `${NAME[fa]} ${z} / ${D.shape[fa] - 1}`; cv.style.cursor = b ? 'none' : h.cursor();
  }
  let raf = 0; const redraw = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; draw(); }); };
  const voxel = (e) => { const D = h.data(); if (!D) return null; const r = cv.getBoundingClientRect(), m = map(D), p = [...V.pos]; p[m.wa] = Math.floor((e.clientX - r.left - m.x0) / m.sx); p[m.ha] = Math.floor((e.clientY - r.top - m.y0) / m.sy); return p[m.wa] < 0 || p[m.ha] < 0 || p[m.wa] >= D.shape[m.wa] || p[m.ha] >= D.shape[m.ha] ? null : p; };
  const step = (n) => { V.pos[AX[V.k][2]] += n; draw(); };
  const zoomAt = (k, e) => { const D = h.data(); if (!D) return; const r = cv.getBoundingClientRect(), a = map(D), X = e.clientX - r.left, Y = e.clientY - r.top, u = (X - a.x0) / a.sx, v = (Y - a.y0) / a.sy; V.zoom = Math.min(80, Math.max(0.5, V.zoom * k)); const b = map(D); V.cx += u - (X - b.x0) / b.sx; V.cy += v - (Y - b.y0) / b.sy; redraw(); };
  let drag = null, acc = 0;
  cv.addEventListener('pointerdown', (e) => { try { cv.setPointerCapture(e.pointerId); } catch { /* synthetic event */ } const p = voxel(e), took = e.button === 0 && !V.space && p && h.down(p, e, AX[V.k][2]); drag = { x: e.clientX, y: e.clientY, took, moved: false, e, p }; });
  cv.addEventListener('pointermove', (e) => { const r = cv.getBoundingClientRect(); V.hover = [e.clientX - r.left, e.clientY - r.top]; const p = voxel(e);
    if (drag?.took) { if (p) h.move(p, e); } else if (drag) { const D = h.data(), dx = e.clientX - drag.x, dy = e.clientY - drag.y; if (D && (drag.moved || Math.hypot(dx, dy) > 4)) { drag.moved = true; const m = map(D); V.cx -= dx / m.sx; V.cy -= dy / m.sy; drag.x = e.clientX; drag.y = e.clientY; } }
    h.hover?.(p); redraw(); });
  const end = (e) => { if (!drag) return; const d = drag; drag = null; if (d.took) h.up(); else if (!d.moved && d.p && e.type === 'pointerup' && d.e.button === 0) h.click(d.p, e); };
  cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end); cv.addEventListener('pointerleave', () => { V.hover = null; h.hover?.(null); redraw(); }); cv.addEventListener('contextmenu', (e) => e.preventDefault());
  cv.addEventListener('wheel', (e) => { e.preventDefault(); if (e.ctrlKey || e.metaKey) return zoomAt(Math.exp(-e.deltaY * 0.01), e); acc += e.deltaMode ? e.deltaY * 30 : e.deltaY; const n = Math.trunc(acc / 30); if (n) { acc -= n * 30; step(Math.max(-3, Math.min(3, n))); } }, { passive: false });
  sl.oninput = () => { V.pos[AX[V.k][2]] = +sl.value; redraw(); };
  const view = (k) => { V.k = k; top.querySelectorAll('.seg button').forEach((x) => x.classList.toggle('on', x.dataset.v === k)); img = null; const D = h.data(); if (D) { const [wa, ha] = AX[k]; V.cx = V.pos[wa]; V.cy = V.pos[ha]; } redraw(); };
  top.onclick = (e) => { const v = e.target.dataset.v; if (v === 'fit') fit(); else if (v) { view(v); if (V.zoom === 1) fit(); } };
  new ResizeObserver(() => redraw()).observe(el);
  /** Show a cell: go to its middle slice and zoom so it fills about a third of the view. */
  function show(p, span) { const D = h.data(); if (!D) return; const [wa, ha] = AX[V.k]; V.pos = p.map(Math.round); V.cx = p[wa] + 0.5; V.cy = p[ha] + 0.5; if (span) { const [w, H] = size(), want = Math.min(w, H) / (3 * Math.max(...span)); V.zoom = Math.max(1, Math.min(60, want / base(D))); } redraw(); }
  return { redraw, draw, fit, show, step, view, V, el, canvas: cv };
}
