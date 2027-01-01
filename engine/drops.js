// Research (1 Jan): stocks that fell 7% under the high of the session: minutes of the day, five-minute candles of the days before, real bid and ask after the touch
import fs from 'node:fs'; import zlib from 'node:zlib'; import { get } from './tickfeat.js'; import { isoNy, addDays, fallbackSession } from './clock.js'; import { log, warn } from './log.js';
const at = (t) => new Date(t).toISOString(), ok = (q) => q.bp > 0 && q.ap > q.bp && q.ap / q.bp < 1.2, pack = (B, O, u) => (B || []).map((b) => [Math.round((Date.parse(b.t) - O) / u), b.o, b.h, b.l, b.c, b.v, b.n]);
async function bars(p) { const o = {}; let tk; do { const r = await get('/v2/stocks/bars', { feed: 'sip', adjustment: 'raw', limit: '10000', ...p, ...(tk ? { page_token: tk } : {}) }); for (const s in r.bars || {}) (o[s] = o[s] || []).push(...r.bars[s]); tk = r.next_page_token; } while (tk); return o; }
export async function runDrops() {
  const R = JSON.parse(fs.readFileSync(new URL('./drops.json', import.meta.url), 'utf8')), out = {}, t0 = Date.now(); let k = 0, n = 0, bad = 0;
  await Promise.all(Array.from({ length: 10 }, async () => { while (k < R.length && Date.now() - t0 < 150 * 60000) {
    const q = k++, [d, L] = R[q], O = Date.parse(isoNy(d, '04:00')), open = Date.parse(isoNy(d, '09:30')), E = Date.parse(isoNy(d, fallbackSession(d)?.close || '16:00')), y = (out[d.slice(0, 4)] = out[d.slice(0, 4)] || []);
    try { for (let a = 0; a < L.length; a += 12) {
      const S = L.slice(a, a + 12).map((x) => x[0]), m = await bars({ symbols: S.join(','), timeframe: '1Min', start: at(O), end: at(E - 1) }), f = await bars({ symbols: S.join(','), timeframe: '5Min', start: isoNy(addDays(d, -5), '04:00'), end: at(O - 1) });
      await Promise.all(S.map(async (s) => {
        let hi = 0; const T = {}; for (const b of m[s] || []) { const t = Date.parse(b.t); if (t < open) continue; hi = Math.max(hi, b.h); for (const z of [7, 10, 12]) if (!T[z] && t >= open + 300000 && b.l <= hi * (1 - z / 100)) T[z] = t; }
        if (!T[7] || T[7] > E - 3600000) return; const Q = {};
        for (const z of [7, 10, 12]) if (T[z] && T[z] < E - 1800000) { const r = await get(`/v2/stocks/${encodeURIComponent(s)}/quotes`, { start: at(T[z] + 60000), end: at(T[z] + 120000), feed: 'sip', limit: '200' }), v = (r.quotes || []).filter(ok); if (v.length) { const p = v.map((x) => x.ap / x.bp - 1).sort((x, w) => x - w); Q[z] = [Math.round((T[z] - O) / 60000), v[0].bp, v[0].ap, +(p[p.length >> 1] * 100).toFixed(4), v[0].bs, v[0].as]; } }
        y.push({ d, s, Q, m: pack(m[s], O, 60000), f: pack(f[s], O, 300000) }); n++;
      })); } } catch (e) { if (bad++ < 20) warn(`drops ${d}`, e); }
    if (q % 50 === 0) log(`drops ${q}/${R.length} n ${n} bad ${bad} ${Math.round((Date.now() - t0) / 1000)}s`);
  } }));
  const files = {}; for (const [y, a] of Object.entries(out)) for (let i = 0; i * 1500 < a.length; i++) files[`drops-${y}-${i}.gz`] = zlib.gzipSync(JSON.stringify(a.slice(i * 1500, (i + 1) * 1500))); return { files, n, bad };
}
