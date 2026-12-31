// Research (31 Dec): what the second child could feel at the moment of its choice. Real bid and ask, signed volume before it, news before it. Nothing after the moment is an input; the exit quote and the minute path are for the result only.
import fs from 'node:fs'; import zlib from 'node:zlib'; import { get } from './tickfeat.js'; import { isoNy, fallbackSession } from './clock.js'; import { log, warn } from './log.js';
const at = (t) => new Date(t).toISOString(), ok = (q) => q.bp > 0 && q.ap > q.bp && q.ap / q.bp < 1.1, bad_ = new Set(['Z', 'U', '4', 'W', 'B', '7', 'V', 'C', 'N', 'R', 'H', 'P', 'G']), med = (a) => (a.length ? [...a].sort((x, y) => x - y)[a.length >> 1] : null);
export async function runSenses() {
  const only = 0, all = JSON.parse(fs.readFileSync(new URL('./senses.json', import.meta.url), 'utf8')), req = only ? all.filter((_, i) => i % Math.floor(all.length / only) === 0).slice(0, only) : all, t0 = Date.now(), out = [], path = {}; let k = 0, bad = 0;
  await Promise.all(Array.from({ length: 10 }, async () => { while (k < req.length && Date.now() - t0 < 200 * 60000) {
    const q = k++, [d, L] = req[q], S = [...new Set(L.map((x) => x[1]))].sort(), O = Date.parse(isoNy(d, '09:30')), close = fallbackSession(d)?.close || '16:00', E = Date.parse(isoNy(d, close)) - 300000;
    try {
      const news = [], bars = {}, qx = {}; let tk;
      do { const r = await get('/v1beta1/news', { symbols: S.join(','), start: at(O - 86400000), end: at(O + 12600000), limit: '50', sort: 'asc', include_content: 'false', ...(tk ? { page_token: tk } : {}) }); if (only && !tk) log(`news ${d} ${S.join(',')} ${JSON.stringify(r).slice(0, 700)}`); news.push(...(r.news || [])); tk = r.next_page_token; } while (tk);
      do { const r = await get('/v2/stocks/bars', { symbols: S.join(','), timeframe: '1Min', start: at(O), end: at(E - 60000), feed: 'sip', adjustment: 'raw', limit: '10000', ...(tk ? { page_token: tk } : {}) }); for (const s in r.bars || {}) (bars[s] = bars[s] || []).push(...r.bars[s]); tk = r.next_page_token; } while (tk);
      for (const s of S) { const z = await get(`/v2/stocks/${encodeURIComponent(s)}/quotes`, { start: at(E - 120000), end: at(E), feed: 'sip', limit: '50', sort: 'desc' }), e = (z.quotes || []).find(ok); qx[s] = e ? [e.bp, e.ap] : null; path[d + ' ' + s] = (bars[s] || []).map((b) => [Math.round((Date.parse(b.t) - O) / 60000), b.o, b.h, b.l, b.c]); }
      for (const [m, s] of L) {
        const T = O + (m - 66) * 300000, u = `/v2/stocks/${encodeURIComponent(s)}/`;
        const [a, b, c] = await Promise.all([get(u + 'quotes', { start: at(T - 60000), end: at(T - 1), feed: 'sip', limit: '1000', sort: 'desc' }), get(u + 'quotes', { start: at(T + 5000), end: at(T + 65000), feed: 'sip', limit: '50' }), get(u + 'trades', { start: at(T - 900000), end: at(T - 1), feed: 'sip', limit: '10000', sort: 'desc' })]);
        const pre = (a.quotes || []).filter(ok), buy = (b.quotes || []).find(ok), tr = (c.trades || []).filter((x) => !(x.c || []).some((y) => bad_.has(y))).reverse(), F = [];
        let last = null, sg = 0; for (const x of tr) { if (last != null && x.p !== last) sg = x.p > last ? 1 : -1; last = x.p; x.m = Date.parse(x.t); x.g = sg; }
        for (const w of [1, 5, 15]) { let B = 0, V = 0, big = 0, bigB = 0, off = 0, n = 0; for (const x of tr) if (x.m >= T - w * 60000) { const $ = x.p * x.s; V += $; B += x.g * $; n++; if ($ >= 50000) { big += $; bigB += x.g * $; } if (x.x === 'D') off += $; } F.push(n, Math.round(V), Math.round(B), Math.round(big), Math.round(bigB), Math.round(off)); }
        const N = news.filter((x) => (x.symbols || []).includes(s) && Date.parse(x.created_at) < T), own = N.filter((x) => x.symbols.length <= 2);
        out.push([d, m, s, pre[0] ? +((pre[0].ap / pre[0].bp - 1) * 100).toFixed(4) : null, pre.length ? +med(pre.map((x) => (x.ap / x.bp - 1) * 100)).toFixed(4) : null, pre.length ? +(pre.reduce((z, x) => z + (x.bs - x.as) / (x.bs + x.as || 1), 0) / pre.length).toFixed(3) : null, buy ? buy.bp : null, buy ? buy.ap : null, qx[s], F, tr.length ? Math.round((T - tr[0].m) / 1000) : null, (c.trades || []).length >= 10000 ? 1 : 0, N.length, own.length, N.length ? Math.round((T - Math.max(...N.map((x) => Date.parse(x.created_at)))) / 60000) : null]);
      }
    } catch (e) { if (bad++ < 20) warn(`senses ${d}`, e); }
    if (q % 25 === 0) log(`senses ${q}/${req.length} rows ${out.length} bad ${bad} ${Math.round((Date.now() - t0) / 1000)}s`);
  } }));
  const P = Object.entries(path), files = { 'senses.json.gz': zlib.gzipSync(JSON.stringify(out)) }; for (let i = 0; i < 4; i++) files[`path-${i}.json.gz`] = zlib.gzipSync(JSON.stringify(Object.fromEntries(P.filter((_, j) => j % 4 === i))));
  return { files, n: out.length, bad };
}
