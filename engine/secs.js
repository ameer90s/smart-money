// Research (1 Jan): every trade of a few stocks squeezed into one-second candles with signed dollars. One file per stock and month: for each day 25200 seconds from 9:00 NY, 10 floats.
import zlib from 'node:zlib'; import { get } from './tickfeat.js'; import { isoNy, addDays, fallbackSession } from './clock.js'; import { log, warn } from './log.js';
const SEC = 25200, W = 10, bad_ = new Set(['Z', 'U', '4', 'W', 'B', '7', 'V', 'C', 'N', 'R', 'H', 'P', 'G']), at = (t) => new Date(t).toISOString(), days = (a, b) => { const o = []; for (let d = a; d <= b; d = addDays(d, 1)) if (fallbackSession(d)) o.push(d); return o; };
export async function runSecs() {
  const M = [['2026-12', '2026-12-01', '2026-12-31'], ['2025-06', '2025-06-01', '2025-06-30'], ['2025-10', '2025-10-01', '2025-10-31']], S = ['NVDA', 'AMD', 'TSLA', 'SPCX', 'BE', 'CRWD', 'SPY'], J = [], files = {}, t0 = Date.now(), keep = {}; let bad = 0, n = 0, pages = 0;
  for (const [m, a, b] of M) for (const s of S) { if (s === 'SPCX' && m < '2026') continue; const D = days(a, b); keep[`${s}_${m}`] = { D, B: D.map(() => null) }; D.forEach((d, i) => J.push([s, m, d, i])); }
  J.sort((x, y) => x[3] - y[3]); let k = 0;
  await Promise.all(Array.from({ length: 14 }, async () => { while (k < J.length) {
    const [s, m, d, i] = J[k++], O = Date.parse(isoNy(d, '09:00')), A = new Float32Array(SEC * W);
    // seven one-hour pieces at the same time, each put in order on its own
    try { await Promise.all(Array.from({ length: 14 }, async (_, h) => { let tk, last = null, sg = 0; do { const r = await get(`/v2/stocks/${s}/trades`, { start: at(O + h * 1800000), end: at(O + (h + 1) * 1800000 - 1), feed: 'sip', limit: '10000', ...(tk ? { page_token: tk } : {}) }); pages++;
      for (const x of r.trades || []) { if ((x.c || []).some((y) => bad_.has(y))) continue; if (last != null && x.p !== last) sg = x.p > last ? 1 : -1; last = x.p; const q = (Math.floor((Date.parse(x.t) - O) / 1000)) * W, $ = x.p * x.s; if (q < 0 || q >= A.length) continue;
        if (!A[q]) { A[q] = x.p; A[q + 1] = x.p; A[q + 2] = x.p; } A[q + 1] = Math.max(A[q + 1], x.p); A[q + 2] = Math.min(A[q + 2], x.p); A[q + 3] = x.p; A[q + 4]++; if (sg > 0) A[q + 5] += $; else if (sg < 0) A[q + 6] += $; if ($ >= 100000) { if (sg > 0) A[q + 7] += $; else if (sg < 0) A[q + 8] += $; } if (x.x === 'D') A[q + 9] += $; }
      tk = r.next_page_token; } while (tk); })); keep[`${s}_${m}`].B[i] = Buffer.from(A.buffer); } catch (e) { if (bad++ < 20) warn(`secs ${s} ${d}`, e); }
    if (n++ % 20 === 0) log(`secs ${n}/${J.length} pages ${pages} bad ${bad} ${Math.round((Date.now() - t0) / 1000)}s`);
  } }));
  for (const [f, { D, B }] of Object.entries(keep)) { files[`sec-${f}.gz`] = zlib.gzipSync(Buffer.concat(B.map((b) => b || Buffer.alloc(SEC * W * 4)))); files[`sec-${f}.json`] = Buffer.from(JSON.stringify(D)); }
  return { files, n, bad, pages };
}
