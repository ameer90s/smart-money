// Research (31 Dec): official opening and closing auction prices, the last price before the open and the price at 15:45, for every liquid stock and day.
import fs from 'node:fs'; import zlib from 'node:zlib'; import { get } from './tickfeat.js'; import { isoNy } from './clock.js'; import { log, warn } from './log.js';
const best = (a, cs) => { let b = null; for (const x of a || []) if (cs.includes(x.c) && x.p > 0 && (!b || (x.s || 0) > (b.s || 0))) b = x; return b; };
export async function runAuct() {
  const { s: S, r: req } = JSON.parse(fs.readFileSync(new URL('./aureq.json', import.meta.url), 'utf8')), out = [], t0 = Date.now(); let k = 0, bad = 0, shown = 0;
  const many = async (path, q, key, on) => { let token; do { const r = await get(path, { ...q, limit: '10000', ...(token ? { page_token: token } : {}) }); for (const s in r[key] || {}) on(s, r[key][s]); token = r.next_page_token; } while (token); };
  await Promise.all(Array.from({ length: 12 }, async () => {
    while (k < req.length && Date.now() - t0 < 85 * 60000) {
      const n = k++, [d, ix] = req[n], syms = ix.map((i) => S[i]), F = {}; for (let j = 0; j < syms.length; j++) { F[syms[j]] = new Float32Array(12).fill(NaN); F[syms[j]][0] = n; F[syms[j]][1] = ix[j]; }
      try {
        const T = Date.parse(isoNy(d, '09:30'));
        for (let j = 0; j < syms.length; j += 150) {
          const sy = syms.slice(j, j + 150).join(',');
          await Promise.all([
            many('/v2/stocks/auctions', { symbols: sy, start: d, end: d, feed: 'sip' }, 'auctions', (s, a) => { for (const x of a) { if (shown < 2) { shown++; log('sample ' + s + ' ' + JSON.stringify(x).slice(0, 700)); } const o = best(x.o, ['O']) || best(x.o, ['Q']), q = best(x.o, ['Q']), c = best(x.c, ['6']) || best(x.c, ['M']), m = best(x.c, ['M']), f = F[s]; if (!f) continue; if (o) { f[2] = o.p; f[3] = o.s || 0; } if (q) f[4] = q.p; if (c) { f[5] = c.p; f[6] = c.s || 0; } if (m) f[7] = m.p; } }),
            many('/v2/stocks/bars', { symbols: sy, timeframe: '5Min', start: new Date(T - 5400000).toISOString(), end: new Date(T - 301000).toISOString(), feed: 'sip', adjustment: 'raw' }, 'bars', (s, a) => { const f = F[s]; if (!f) return; if (Number.isNaN(f[9])) f[9] = 0; for (const x of a) { f[8] = x.c; f[9] += x.v; f[10] = Math.round((Date.parse(x.t) - T) / 60000); } }),
            many('/v2/stocks/bars', { symbols: sy, timeframe: '5Min', start: new Date(T + 370 * 60000).toISOString(), end: new Date(T + 374 * 60000).toISOString(), feed: 'sip', adjustment: 'raw' }, 'bars', (s, a) => { if (F[s] && a.length) F[s][11] = a[a.length - 1].c; }),
          ]);
        }
        for (const s of syms) out.push(Buffer.from(F[s].buffer));
      } catch (e) { if (bad++ < 20) warn(`auct ${d}`, e); }
      if (n % 200 === 0) log(`auct ${n}/${req.length} bad ${bad} ${Math.round((Date.now() - t0) / 1000)}s`);
    }
  }));
  const files = {}, per = 200000; for (let j = 0; j * per < out.length; j++) files[`auct-${j}.bin.gz`] = zlib.gzipSync(Buffer.concat(out.slice(j * per, (j + 1) * per)));
  return { files, n: out.length, bad };
}
