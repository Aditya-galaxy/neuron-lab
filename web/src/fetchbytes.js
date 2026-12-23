// Downloads a file; when nothing arrives for `stall` ms, or the connection breaks, it starts over, up to `tries` times.
// A slow download that keeps moving is left alone. A missing file (4xx) fails at once.
export async function fetchBytes(url, { stall = 12000, tries = 3 } = {}) {
  for (let k = 1; ; k++) {
    const stop = new AbortController(); let timer;
    const alive = () => { clearTimeout(timer); timer = setTimeout(() => stop.abort(new Error('stalled')), stall); };
    try {
      alive();
      const r = await fetch(url, { signal: stop.signal, ...(k > 1 ? { cache: 'reload' } : {}) });
      if (!r.ok) throw Object.assign(new Error(`${url} ${r.status}`), { final: r.status < 500 });
      const parts = [], rd = r.body.getReader(); let n = 0;
      for (;;) { alive(); const { done, value } = await rd.read(); if (done) break; parts.push(value); n += value.length; }
      const out = new Uint8Array(n); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; }
      return out.buffer;
    } catch (err) {
      if (err.final || k >= tries) throw new Error(`${url}: ${err.message} (try ${k})`);
      console.warn(`${url}: ${err.message}, trying again`);
    } finally { clearTimeout(timer); }
  }
}
