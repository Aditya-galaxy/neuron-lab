// Demo recorder: composites the 3D canvas + a caption into a 1280×720 canvas and records it (MediaRecorder).
// Used to make the short demo video: window.__lab.rec.start() / .stop() -> saved to media/ by the dev server.
export function createRecorder(glCanvas) {
  const W = 1280, H = 720, c = document.createElement('canvas'); c.width = W; c.height = H;
  const ctx = c.getContext('2d');
  let mr = null, chunks = [];
  const R = { caption: '', sub: '', step: '', on: false };

  function wrap(text, maxW) {
    const words = text.split(' '), lines = []; let line = '';
    for (const w of words) { const t = line ? line + ' ' + w : w; if (ctx.measureText(t).width > maxW && line) { lines.push(line); line = w; } else line = t; }
    if (line) lines.push(line); return lines;
  }
  R.draw = () => {
    if (!R.on) return;
    ctx.drawImage(glCanvas, 0, 0, W, H);
    ctx.font = '600 22px -apple-system, "SF Pro Display", Inter, sans-serif'; ctx.fillStyle = '#e8ece9'; ctx.textBaseline = 'top';
    ctx.fillStyle = '#5dff8a'; ctx.beginPath(); ctx.arc(34, 36, 6, 0, 7); ctx.fill();
    ctx.fillStyle = '#e8ece9'; ctx.fillText('Neuron Lab', 50, 24);
    ctx.font = '15px -apple-system, Inter, sans-serif'; ctx.fillStyle = '#9aa49c'; ctx.fillText('real mouse visual cortex · MICrONS data', 50, 52);
    if (R.caption) {
      ctx.font = '500 28px -apple-system, "SF Pro Display", Inter, sans-serif';
      const lines = wrap(R.caption, 980), lh = 38, bh = 34 + lines.length * lh + (R.sub ? 30 : 0) + (R.step ? 24 : 0), y0 = H - 40 - bh;
      ctx.fillStyle = 'rgba(5,8,10,.68)'; roundRect(W / 2 - 540, y0, 1080, bh, 14); ctx.fill();
      ctx.textAlign = 'center'; let y = y0 + 18;
      if (R.step) { ctx.font = '13px -apple-system, Inter, sans-serif'; ctx.fillStyle = '#8d978f'; ctx.fillText(R.step, W / 2, y); y += 24; ctx.font = '500 28px -apple-system, "SF Pro Display", Inter, sans-serif'; }
      ctx.fillStyle = '#e8ece9'; for (const l of lines) { ctx.fillText(l, W / 2, y); y += lh; }
      if (R.sub) { ctx.font = '17px -apple-system, Inter, sans-serif'; ctx.fillStyle = '#5dff8a'; ctx.fillText(R.sub, W / 2, y + 4); }
      ctx.textAlign = 'left';
    }
  };
  function roundRect(x, y, w, h, r) { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); }
  R.start = () => {
    chunks = []; R.on = true;
    const type = ['video/webm;codecs=vp9', 'video/webm'].find((t) => MediaRecorder.isTypeSupported(t));
    mr = new MediaRecorder(c.captureStream(30), { mimeType: type, videoBitsPerSecond: 12e6 });
    mr.ondataavailable = (e) => e.data.size && chunks.push(e.data); mr.start(500);
  };
  R.stop = (name = 'demo.webm') => new Promise((res) => {
    mr.onstop = async () => { R.on = false; const blob = new Blob(chunks, { type: 'video/webm' });
      const r = await fetch('/__save?name=' + encodeURIComponent(name), { method: 'POST', body: blob }); res(await r.text() + ' ' + blob.size); };
    mr.stop();
  });
  return R;
}
