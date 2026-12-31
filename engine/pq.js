// Research (31 Dec): the real bid and ask when buying before the open at the VWAP band squeeze, and at 9:31 and 15:55.
import fs from 'node:fs'; import zlib from 'node:zlib'; import { get } from './tickfeat.js'; import { isoNy } from './clock.js'; import { log, warn } from './log.js';
export async function runPq() {
  const req = JSON.parse(fs.readFileSync(new URL('./oreq.json', import.meta.url), 'utf8')), out = [], t0 = Date.now(); let k = 0, bad = 0;
  await Promise.all(Array.from({ length: 40 }, async () => { while (k < req.length) { const [i, d, s, m] = req[k++]; try { const T = Date.parse(isoNy(d, '09:30')), f = [i];
    for (const x of [m, 1, 385]) { const r = await get(`/v2/stocks/${encodeURIComponent(s)}/quotes`, { start: new Date(T + x * 60000).toISOString(), end: new Date(T + (x + 3) * 60000).toISOString(), feed: 'sip', limit: '200' }), v = (r.quotes || []).filter((z) => z.bp > 0 && z.ap > z.bp).map((z) => [(100 * (z.ap - z.bp)) / z.ap, z.bp, z.ap]).sort((a, b) => a[0] - b[0]); f.push(v.length ? v[v.length >> 1].map((z) => +z.toFixed(4)) : null); } out.push(f); } catch (e) { if (bad++ < 9) warn('pq', e); } if (out.length % 2000 === 0) log(`pq ${out.length} ${Math.round((Date.now() - t0) / 1000)}s`); } }));
  return { files: { 'pq.json.gz': zlib.gzipSync(JSON.stringify(out)) }, n: out.length, bad };
}
