// Research (31 Dec): 5-minute candles from 4:00 to 16:00 for every liquid stock and day, for the VWAP band squeeze before the open.
import fs from 'node:fs'; import zlib from 'node:zlib'; import { get } from './tickfeat.js'; import { isoNy } from './clock.js'; import { log, warn } from './log.js';
export async function runVw() {
  const { s: S, r: req } = JSON.parse(fs.readFileSync(new URL('./vreq.json', import.meta.url), 'utf8')), t0 = Date.now(), files = {}, parts = {}; let k = 0, bad = 0, n = 0;
  const B = 144, W = 2 + 2 + B * 5;   // int16: day, stock, price scale (float32), then o h l c in 1/10000 of the reference and log volume
  await Promise.all(Array.from({ length: 12 }, async () => {
    while (k < req.length && Date.now() - t0 < 150 * 60000) {
      const q = k++, [d, ix] = req[q], T = Date.parse(isoNy(d, '04:00')), got = {};
      try {
        for (let j = 0; j < ix.length; j += 80) { const g = ix.slice(j, j + 80); let token;
          do { const r = await get('/v2/stocks/bars', { symbols: g.map((i) => S[i]).join(','), timeframe: '5Min', start: new Date(T).toISOString(), end: new Date(T + 719 * 60000).toISOString(), feed: 'sip', adjustment: 'raw', limit: '10000', ...(token ? { page_token: token } : {}) }); for (const s in r.bars || {}) (got[s] = got[s] || []).push(...r.bars[s]); token = r.next_page_token; } while (token); }
        const bufs = [];
        for (const i of ix) { const a = got[S[i]]; if (!a) continue; let pre = 0, ref = 0; for (const x of a) if (Date.parse(x.t) < T + 330 * 60000) { pre++; ref = x.c; } if (pre < 6) continue;
          const f = new Int16Array(W).fill(-32768); f[0] = q; f[1] = i; new Float32Array(f.buffer, 4, 1)[0] = ref;
          for (const x of a) { const b = Math.round((Date.parse(x.t) - T) / 300000); if (b < 0 || b >= B) continue; [x.o, x.h, x.l, x.c].forEach((p, z) => { f[4 + b * 5 + z] = Math.max(-32000, Math.min(32000, Math.round((p / ref - 1) * 20000))); }); f[8 + b * 5] = Math.round(1500 * Math.log(x.v + 1)); }
          bufs.push(Buffer.from(f.buffer)); n++; }
        const y = d.slice(0, 4) + (d.slice(5, 7) > '06' ? 'b' : 'a'); (parts[y] = parts[y] || []).push(zlib.gzipSync(Buffer.concat(bufs)));
      } catch (e) { if (bad++ < 20) warn(`vw ${d}`, e); }
      if (q % 100 === 0) log(`vw ${q}/${req.length} rows ${n} bad ${bad} ${Math.round((Date.now() - t0) / 1000)}s`);
    }
  }));
  for (const y in parts) files[`vw-${y}.gz`] = Buffer.concat(parts[y]);
  return { files, n, bad };
}
