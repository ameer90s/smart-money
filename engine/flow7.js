// Research (29 Dec): real buying and selling in the minutes before each 7-9 pm signal, from every SIP trade and quote.
// Uses only data before the signal time. A trade at the ask is a buyer, at the bid a seller; inside the spread the tick rule decides.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { get } from './tickfeat.js';
import { isoNy } from './clock.js';
import { file } from './store.js';
import { log, warn } from './log.js';

const skip = new Set(['Z', 'U', '4', 'W', 'B', '7', 'V', 'C', 'N', 'R', 'H', 'P', 'G']);
async function all(kind, sym, from, to, max) {
  const out = []; let token, p = 0;
  do {
    const r = await get(`/v2/stocks/${encodeURIComponent(sym)}/${kind}`, { start: new Date(from).toISOString(), end: new Date(to).toISOString(), feed: 'sip', limit: '10000', ...(token ? { page_token: token } : {}) });
    for (const x of r[kind] || []) out.push(kind === 'trades' ? { m: Date.parse(x.t), p: x.p, s: x.s, x: x.x, bad: (x.c || []).some((c) => skip.has(c)) } : { m: Date.parse(x.t), bp: x.bp, ap: x.ap, bs: x.bs, as: x.as });
    token = r.next_page_token; p++;
  } while (token && p < max);
  return { rows: out, cut: !!token };
}
const r4 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(4));
function sign(tr, qt) {
  let j = -1, prev = null, side = 1;
  for (const x of tr) {
    if (x.bad) { x.side = 0; continue; }
    while (j + 1 < qt.length && qt[j + 1].m <= x.m) j++;
    const q = j >= 0 ? qt[j] : null;
    if (prev != null && x.p !== prev) side = x.p > prev ? 1 : -1; prev = x.p;
    x.side = q && q.bp > 0 && q.ap > q.bp ? (x.p >= q.ap ? 1 : x.p <= q.bp ? -1 : side) : side;
  }
}
// [buy share, dollars, trades, large buy share, large share, on-exchange buy share]
function flow(tr, a, b) {
  let buy = 0, tot = 0, bb = 0, bt = 0, n = 0, lb = 0, lt = 0;
  for (const x of tr) { if (x.m < a || x.m >= b || !x.side) continue; const u = x.p * x.s; tot += u; n++; if (x.side > 0) buy += u; if (u >= 20000) { bt += u; if (x.side > 0) bb += u; } if (x.x !== 'D') { lt += u; if (x.side > 0) lb += u; } }
  return [r4(tot ? buy / tot : null), Math.round(tot), n, r4(bt ? bb / bt : null), r4(tot ? bt / tot : null), r4(lt ? lb / lt : null)];
}
function book(qt, a, b) {
  let w = 0, im = 0, sp = 0;
  for (let i = 0; i < qt.length; i++) { const q = qt[i]; if (q.m >= b) break; const f = Math.max(q.m, a), t = Math.min(i + 1 < qt.length ? qt[i + 1].m : b, b); if (t <= f || !(q.bp > 0 && q.ap > q.bp) || !(q.bs + q.as > 0)) continue; const d = t - f; w += d; im += (d * q.bs) / (q.bs + q.as); sp += (d * (q.ap - q.bp)) / q.ap; }
  return [r4(w ? im / w : null), r4(w ? (100 * sp) / w : null)];
}
export async function runFlow7() {
  const req = JSON.parse(fs.readFileSync(new URL('./flowreq.json', import.meta.url), 'utf8')), out = [], t0 = Date.now(); let k = 0, bad = 0;
  const one = async () => {
    while (k < req.length && Date.now() - t0 < 150 * 60000) {
      const [i, q, d, s, sig, lo] = req[k++];
      try {
        const o = Date.parse(isoNy(d, '09:30')), T = o + sig * 60000, L = o + lo * 60000;
        const [tr, qt, tl] = await Promise.all([all('trades', s, T - 600000, T, 8), all('quotes', s, T - 600000, T, 12), L + 600000 > T - 600000 && L >= T - 600000 ? null : all('trades', s, L, Math.min(L + 600000, T), 6)]);
        sign(tr.rows, qt.rows); if (tl) sign(tl.rows, []);
        const lowTr = tl ? tl.rows : tr.rows;
        out.push([i, q, [1, 2, 5, 10].map((m) => flow(tr.rows, T - m * 60000, T)), [flow(lowTr, L, L + 300000), flow(lowTr, L + 300000, Math.min(L + 600000, T))], book(qt.rows, T - 60000, T), book(qt.rows, T - 300000, T), tr.cut || qt.cut ? 1 : 0]);
      } catch (e) { if (bad++ < 20) warn(`flow ${s} ${d}`, e); }
      if (out.length % 500 === 0) log(`flow ${out.length}/${req.length} bad ${bad} ${Math.round((Date.now() - t0) / 1000)}s`);
    }
  };
  await Promise.all(Array.from({ length: 10 }, one));
  return { name: 'flow7.json.gz', data: zlib.gzipSync(JSON.stringify(out)), n: out.length, bad };
}
