// Research (31 Dec): minute prices of the whole session and the real bid and ask at the open for the picks of the opening model.
import fs from 'node:fs'; import zlib from 'node:zlib'; import { get } from './tickfeat.js'; import { isoNy } from './clock.js'; import { log, warn } from './log.js';
const TT = [-3600, -1800, -300, 60, 300, 900, 1800, 23100], N = 390 * 4 + 1 + TT.length * 3;
export async function runPicks() {
  const req = JSON.parse(fs.readFileSync(new URL('./oreq.json', import.meta.url), 'utf8')), out = [], t0 = Date.now(); let k = 0, bad = 0;
  await Promise.all(Array.from({ length: 40 }, async () => {
    while (k < req.length && Date.now() - t0 < 80 * 60000) {
      const [i, d, s] = req[k++];
      try {
        const T = Date.parse(isoNy(d, '09:30')), f = new Float32Array(N).fill(NaN); f[0] = i;
        const path = `/v2/stocks/${encodeURIComponent(s)}`;
        const [r, ...qs] = await Promise.all([get(`${path}/bars`, { timeframe: '1Min', start: new Date(T).toISOString(), end: new Date(T + 390 * 60000 - 1000).toISOString(), feed: 'sip', adjustment: 'raw', limit: '1000' }),
          ...TT.map((x) => get(`${path}/quotes`, { start: new Date(T + x * 1000).toISOString(), end: new Date(T + x * 1000 + 60000).toISOString(), feed: 'sip', limit: '200' }))]);
        for (const x of r.bars || []) { const m = Math.round((Date.parse(x.t) - T) / 60000); if (m >= 0 && m < 390) { f[1 + m * 4] = x.o; f[2 + m * 4] = x.h; f[3 + m * 4] = x.l; f[4 + m * 4] = x.c; } }
        qs.forEach((q, j) => { const v = (q.quotes || []).filter((x) => x.bp > 0 && x.ap > x.bp); if (!v.length) return; const sp = v.map((x) => (x.ap - x.bp) / x.ap).sort((a, b) => a - b), md = v[v.length >> 1]; f[1561 + j * 3] = md.bp; f[1562 + j * 3] = md.ap; f[1563 + j * 3] = 100 * sp[sp.length >> 1]; });
        out.push(Buffer.from(f.buffer));
      } catch (e) { if (bad++ < 20) warn(`opicks ${s} ${d}`, e); }
      if (out.length % 1000 === 0) log(`opicks ${out.length}/${req.length} bad ${bad} ${Math.round((Date.now() - t0) / 1000)}s`);
    }
  }));
  const files = {}, per = 3000; for (let j = 0; j * per < out.length; j++) files[`opicks-${j}.bin.gz`] = zlib.gzipSync(Buffer.concat(out.slice(j * per, (j + 1) * per)));
  return { files, n: out.length, bad };
}
