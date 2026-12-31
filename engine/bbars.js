// Research (31 Dec): 5-minute candles with extended hours before each recommendation, for the Bollinger band the user sees on his chart.
import fs from 'node:fs'; import zlib from 'node:zlib'; import { get } from './tickfeat.js'; import { isoNy } from './clock.js'; import { log, warn } from './log.js';
export async function runBars() {
  const req = JSON.parse(fs.readFileSync(new URL('./breq.json', import.meta.url), 'utf8')), out = {}, t0 = Date.now(); let k = 0, bad = 0, n = 0;
  await Promise.all(Array.from({ length: 24 }, async () => {
    while (k < req.length) {
      const [i, d, s, m] = req[k++];
      try {
        const T = Date.parse(isoNy(d, '09:30')), a = T - 4 * 86400000, b = T + (m + (i >= 9000 ? 30 : 0)) * 60000, z = []; let token, p = 0;
        do { const r = await get(`/v2/stocks/${encodeURIComponent(s)}/bars`, { timeframe: '5Min', start: new Date(a).toISOString(), end: new Date(b).toISOString(), feed: 'sip', adjustment: 'raw', limit: '10000', ...(token ? { page_token: token } : {}) }); for (const x of r.bars || []) z.push([Math.round((Date.parse(x.t) - T) / 60000), x.o, x.h, x.l, x.c, x.v]); token = r.next_page_token; } while (token && ++p < 4);
        out[i] = z.slice(-90); n++;
      } catch (e) { if (bad++ < 20) warn(`bbars ${s} ${d}`, e); }
      if (n % 2000 === 0) log(`bbars ${n}/${req.length} bad ${bad} ${Math.round((Date.now() - t0) / 1000)}s`);
    }
  }));
  return { files: { 'bbars.json.gz': zlib.gzipSync(JSON.stringify(out)) }, n, bad };
}
