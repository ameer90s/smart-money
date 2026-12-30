// Research (29 Dec): real buying and selling in 10-second steps from 5 minutes before to 5 minutes after each EMAX recommendation.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { get } from './tickfeat.js';
import { isoNy } from './clock.js';
import { log, warn } from './log.js';
const skip = new Set(['Z', 'U', '4', 'W', 'B', '7', 'V', 'C', 'N', 'R', 'H', 'P', 'G']);
async function all(kind, sym, from, to, max) {
  const out = []; let token, p = 0;
  do {
    const r = await get(`/v2/stocks/${encodeURIComponent(sym)}/${kind}`, { start: new Date(from).toISOString(), end: new Date(to).toISOString(), feed: 'sip', limit: '10000', ...(token ? { page_token: token } : {}) });
    for (const x of r[kind] || []) { const m = Date.parse(x.t); if (m >= to) continue; out.push(kind === 'trades' ? { m, p: x.p, s: x.s, x: x.x, bad: (x.c || []).some((c) => skip.has(c)) } : { m, bp: x.bp, ap: x.ap, bs: x.bs, as: x.as }); }
    token = r.next_page_token; p++;
  } while (token && p < max);
  return { rows: out, cut: !!token };
}
const N = 90, STEP = 10000;
export function steps(tr, qt, a) {
  // per step: buy $, total $, trades, big buy $, big $, exchange buy $, exchange $, last, high, low, bid share, spread bp, certain $
  const o = Array.from({ length: N }, () => [0, 0, 0, 0, 0, 0, 0, null, null, null, null, null, 0]), w = Array.from({ length: N }, () => [0, 0, 0]);
  let j = -1, prev = null, side = 0;
  for (const x of tr) {
    if (x.bad) continue;
    while (j + 1 < qt.length && qt[j + 1].m <= x.m) j++;
    const q = j >= 0 ? qt[j] : null; let sd, sure = 0;
    if (prev != null && x.p !== prev) side = x.p > prev ? 1 : -1; prev = x.p;
    if (q && q.bp > 0 && q.ap > q.bp && x.p >= q.ap) { sd = 1; sure = 1; } else if (q && q.bp > 0 && q.ap > q.bp && x.p <= q.bp) { sd = -1; sure = 1; } else sd = side;
    const b = o[Math.floor((x.m - a) / STEP)]; if (!b) continue; const u = x.p * x.s;
    b[7] = x.p; b[8] = b[8] == null ? x.p : Math.max(b[8], x.p); b[9] = b[9] == null ? x.p : Math.min(b[9], x.p);
    if (!sd) continue;
    b[1] += u; b[2]++; if (sure) b[12] += u; if (sd > 0) b[0] += u; if (u >= 20000) { b[4] += u; if (sd > 0) b[3] += u; } if (x.x !== 'D') { b[6] += u; if (sd > 0) b[5] += u; }
  }
  for (let i = 0; i < qt.length; i++) {
    const q = qt[i]; if (!(q.bp > 0 && q.ap > q.bp && q.bs + q.as > 0)) continue; let f = q.m; const t = i + 1 < qt.length ? qt[i + 1].m : a + N * STEP;
    while (f < t) { const k = Math.floor((f - a) / STEP); if (k >= N) break; const e = Math.min(t, a + (k + 1) * STEP), d = e - f; w[k][0] += d; w[k][1] += (d * q.bs) / (q.bs + q.as); w[k][2] += (d * 1e4 * (q.ap - q.bp)) / q.ap; f = e; }
  }
  return o.map((b, k) => { for (const i of [0, 1, 3, 4, 5, 6, 12]) b[i] = Math.round(b[i]); if (w[k][0]) { b[10] = +(w[k][1] / w[k][0]).toFixed(3); b[11] = +(w[k][2] / w[k][0]).toFixed(2); } return b; });
}
export async function runAround() {
  const req = JSON.parse(fs.readFileSync(new URL('./preq.json', import.meta.url), 'utf8')), out = [], t0 = Date.now(), stop = Number(process.env.AROUND_MIN || 60); let k = 0, bad = 0;
  const lim = (n) => (process.env.AROUND_N ? Math.min(n, +process.env.AROUND_N) : n);
  await Promise.all(Array.from({ length: 24 }, async () => {
    while (k < lim(req.length) && Date.now() - t0 < stop * 60000) {
      const [i, d, s, m] = req[k++];
      try {
        const T = Date.parse(isoNy(d, '09:30')) + m * 60000, a = T - 300000, b = T + 600000;
        const [tr, q1, q2] = await Promise.all([all('trades', s, a, b, 20), all('quotes', s, a, T, 20), all('quotes', s, T, b, 20)]);
        const f = new Float32Array(2 + N * 13), o = steps(tr.rows, q1.rows.concat(q2.rows), a); f[0] = i; f[1] = (tr.cut ? 1 : 0) + (q1.cut ? 2 : 0) + (q2.cut ? 4 : 0);
        for (let x = 0; x < N; x++) for (let z = 0; z < 13; z++) f[2 + x * 13 + z] = o[x][z] == null ? NaN : o[x][z];
        out.push(Buffer.from(f.buffer));
      } catch (e) { if (bad++ < 20) warn(`around ${s} ${d}`, e); }
      if (out.length % 1000 === 0) log(`around ${out.length}/${req.length} bad ${bad} ${Math.round((Date.now() - t0) / 1000)}s`);
    }
  }));
  const files = {}, per = 4000; for (let j = 0; j * per < out.length; j++) files[`around-${j}.bin.gz`] = zlib.gzipSync(Buffer.concat(out.slice(j * per, (j + 1) * per)));
  return { files, n: out.length, bad };
}
