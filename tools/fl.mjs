import fs from 'node:fs'; import { get } from '../engine/tickfeat.js'; import { isoNy } from '../engine/clock.js';
const skip = new Set(['Z', 'U', '4', 'W', 'B', '7', 'V', 'C', 'N', 'R', 'H', 'P', 'G']), o = {};
async function all(kind, s, a, b) { const out = []; let token, p = 0; do { const r = await get(`/v2/stocks/${s}/${kind}`, { start: new Date(a).toISOString(), end: new Date(b).toISOString(), feed: 'sip', limit: '10000', ...(token ? { page_token: token } : {}) }); for (const x of r[kind] || []) out.push(x); token = r.next_page_token; } while (token && ++p < 150); return out; }
for (const [d, s, m] of [['2026-12-28', 'DRTS', 19], ['2026-12-29', 'CRML', 24], ['2026-12-30', 'ARQQ', 15], ['2026-12-30', 'AVPT', 31]]) {
  const a = Date.parse(isoNy(d, '09:30')), N = m + 16, b = a + N * 60000; const T = await all('trades', s, a, b), Q = (await all('quotes', s, a - 60000, b)).map((x) => ({ m: Date.parse(x.t), bp: x.bp, ap: x.ap }));
  const R = Array.from({ length: N }, () => [0, 0, 0, 0, 0, 0, 0]); let j = -1, prev = null, side = 0;
  for (const x of T) { if ((x.c || []).some((c) => skip.has(c))) continue; const t = Date.parse(x.t); while (j + 1 < Q.length && Q[j + 1].m <= t) j++; const q = j >= 0 ? Q[j] : null; if (prev != null && x.p !== prev) side = x.p > prev ? 1 : -1; prev = x.p;
    let sd = side, sure = 0; if (q && q.bp > 0 && q.ap > q.bp) { if (x.p >= q.ap) { sd = 1; sure = 1; } else if (x.p <= q.bp) { sd = -1; sure = 1; } } const k = Math.floor((t - a) / 60000), r = R[k]; if (!r) continue; const u = x.p * x.s; r[1] += u; r[2]++; if (sd > 0) r[0] += u; if (sure) { r[4] += u; if (sd > 0) r[3] += u; } if (u >= 20000) { r[6] += u; if (sd > 0) r[5] += u; } }
  o[s] = { m, trades: T.length, quotes: Q.length, R: R.map((r) => r.map(Math.round)) };
}
fs.writeFileSync('look.json', JSON.stringify(o));
