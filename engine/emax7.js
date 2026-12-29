// Research (29 Dec): every EMAX of the program (1-minute bars, 9 over 20 EMA, same formula as setups.js) between 10:00 and 12:00 New York,
// two years, 300 stocks, and what the price did minute by minute after the entry.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { get } from './tickfeat.js';
import { isoNy } from './clock.js';
import { marketState } from './regime.js';
import { buildCtx, detect } from './setups.js';
import { log, warn } from './log.js';

const FROM = '2015-11-20', T = [0.005, 0.01, 0.015, 0.02, 0.03];
const tick = (p) => (p >= 1 ? 0.01 : 0.0001), r5 = (x) => (Number.isFinite(x) ? +x.toFixed(5) : null);
export async function load(sym, from, to) { // sessions of one stock: { day: [[minute, o, h, l, c, v, vw]] }
  const D = {}; let token; const open = {};
  do {
    const r = await get('/v2/stocks/bars', { symbols: sym, feed: 'sip', timeframe: '1Min', adjustment: 'split', start: from + 'T00:00:00Z', end: to, limit: '10000', ...(token ? { page_token: token } : {}) });
    for (const x of (r.bars || {})[sym] || []) { const d = x.t.slice(0, 10), o = (open[d] ??= Date.parse(isoNy(d, '09:30'))), m = Math.round((Date.parse(x.t) - o) / 60000); if (m >= 0 && m < 390) (D[d] ??= []).push([m, x.o, x.h, x.l, x.c, x.v, x.vw]); }
    token = r.next_page_token;
  } while (token);
  return D;
}
// first EMAX of the day while the clock (minutes after the open) is inside [a, b); same arithmetic as buildCtx/detect
export function scan(B, atrD, a, b) {
  let e9 = null, e20 = null, pv = 0, vv = 0, A = null, pc5 = null, cur = null, k5 = -1, n5 = 0, A1 = null, p1 = null; const x9 = [], x20 = [];
  for (let i = 0; i < B.length; i++) {
    const [m, o, h, l, c, v, w] = B[i];
    e9 = e9 == null ? c : c * 0.2 + e9 * 0.8; e20 = e20 == null ? c : (c * 2) / 21 + (e20 * 19) / 21; x9.push(e9); x20.push(e20); pv += (w || (h + l + c) / 3) * v; vv += v;
    const q = Math.floor(m / 5); if (q !== k5) { if (cur) { const p = pc5 == null ? cur[0] : pc5, tr = Math.max(cur[1] - cur[2], Math.abs(cur[1] - p), Math.abs(cur[2] - p)); A = A == null ? tr : (A * 13 + tr) / 14; pc5 = cur[3]; } k5 = q; n5++; cur = [o, h, l, c]; } else { cur[1] = Math.max(cur[1], h); cur[2] = Math.min(cur[2], l); cur[3] = c; }
    const p = p1 == null ? o : p1, t1 = Math.max(h - l, Math.abs(h - p), Math.abs(l - p)); A1 = A1 == null ? t1 : (A1 * 13 + t1) / 14; p1 = c;
    if (m + 1 < a || i < 24) continue; if (m + 1 >= b) return null;
    const P = pc5 == null ? cur[0] : pc5, tr = Math.max(cur[1] - cur[2], Math.abs(cur[1] - P), Math.abs(cur[2] - P)); let a5 = n5 >= 3 ? (A == null ? tr : (A * 13 + tr) / 14) : A1 * Math.sqrt(5); if (atrD) a5 = Math.max(a5, atrD / 40);
    const vw = vv > 0 ? pv / vv : c, X = (k) => x9[i - k] <= x20[i - k], trig = h + tick(h);
    if (e9 > e20 && (X(1) || X(2) || X(3)) && c > e9 && c >= vw && e20 >= x20[i - 3] && (trig - vw) / a5 <= 1) {
      return { i, m: m + 1, trig, stop: Math.min(l, B[i - 1][3], B[i - 2][3], B[i - 3][3], e20) - 0.05 * a5, a5, vw, ext: (trig - vw) / a5, e20 };
    }
  }
  return null;
}
function path(B, s) { // the entry within 15 minutes, then every stop and target to the minute
  let j = -1; for (let i = s.i + 1; i < B.length && B[i][0] < s.m + 15; i++) { if (B[i][2] >= s.trig) { j = i; break; } if (B[i][3] <= s.stop) break; }
  if (j < 0) return null;
  const e = Math.max(s.trig, B[j][1]), S = [1 - s.stop / e, 0.01, 0.015], last = B[B.length - 1], st = S.map(() => null), tt = T.map(() => null); let hi = Math.max(0, B[j][4] / e - 1), lo = Math.min(0, B[j][4] / e - 1); const mae = T.map(() => null);
  for (let i = j; i < B.length; i++) {
    const L = i === j ? B[i][4] : B[i][3], H = i === j ? B[i][4] : B[i][2];
    S.forEach((q, k) => { if (st[k] == null && L <= e * (1 - q)) st[k] = { t: B[i][0] - B[j][0], hi, x: i === j ? q : Math.max(q, 1 - B[i][1] / e), i }; });
    T.forEach((q, k) => { if (tt[k] == null && H >= e * (1 + q)) { tt[k] = B[i][0] - B[j][0]; mae[k] = lo; } });
    hi = Math.max(hi, H / e - 1); lo = Math.min(lo, L / e - 1);
  }
  const after = (i) => { let h = -9, l = 9; for (let k = i + 1; k < B.length; k++) { h = Math.max(h, B[k][2] / e - 1); l = Math.min(l, B[k][3] / e - 1); } return [r5(h), r5(l)]; };
  return { e, m: B[j][0], S: r5(S[0]), st: st.map((q) => (q ? [q.t, r5(q.hi), r5(q.x), ...after(q.i)] : null)), tt, mae: mae.map(r5), close: r5(last[4] / e - 1), hi: r5(hi), lo: r5(lo) };
}
// what is known at the signal (bar i) beyond the row itself; H: the daily past of the stock
const FN = ['r1', 'r3', 'r5', 'r10', 'r15', 'r30', 's1', 's5', 's15', 's30', 'sday', 'svw', 'v1', 'v5', 'v15', 'cp5', 'cp15', 'd20', 'gap920', 'sl20', 'pdh', 'pdl', 'd5', 'd20h', 'd20l', 'prev', 'abv', 'lodm', 'hodm', 'pos', 'nx', 'orh', 'px', 'dow', 'usd'];
function feats(B, g, H, spyB, spc) {
  const i = g.i, c = B[i][4], C = (k) => B[Math.max(0, i - k)][4], ret = (k) => c / C(k) - 1, m = B[i][0], sp = spyB.filter((x) => x[0] <= m), sc = (k) => { const j = sp.length - 1; return sp[j][4] / sp[Math.max(0, j - k)][4] - 1; };
  let sv = 0, spv = 0; for (const x of sp) { sv += x[5]; spv += (x[6] || x[4]) * x[5]; }
  let vol = 0, pv = 0, ab = 0, hi = 0, lo = 1e9, hm = 0, lm = 0, nx = 0, e9 = null, e20 = null, up = false, e20b = null; for (let k = 0; k <= i; k++) { const x = B[k]; vol += x[5]; pv += (x[6] || x[4]) * x[5]; if (k > i - 30 && x[4] > pv / vol) ab++; if (x[2] >= hi) { hi = x[2]; hm = x[0]; } if (x[3] <= lo) { lo = x[3]; lm = x[0]; } e9 = e9 == null ? x[4] : x[4] * 0.2 + e9 * 0.8; e20 = e20 == null ? x[4] : (x[4] * 2 + e20 * 19) / 21; if (k > 5 && (e9 > e20) && !up) nx++; up = e9 > e20; if (k === i - 5) e20b = e20; }
  const av = vol / (i + 1), V = (n) => { let a = 0, k = 0; for (let j = Math.max(0, i - n + 1); j <= i; j++) { a += B[j][5]; k++; } return a / k / av; }, cp = (n) => { let a = 0, b = 0; for (let j = Math.max(0, i - n + 1); j <= i; j++) { const x = B[j], w = x[2] - x[3]; a += w > 0 ? ((2 * x[4] - x[2] - x[3]) / w) * x[5] : 0; b += x[5]; } return b ? a / b : 0; };
  const L = H.slice(-20), y = L.at(-1), orh = Math.max(...B.filter((x) => x[0] < 15).map((x) => x[2]));
  return [ret(1), ret(3), ret(5), ret(10), ret(15), ret(30), sc(1), sc(5), sc(15), sc(30), sp.at(-1)[4] / spc - 1, sp.at(-1)[4] / (spv / sv) - 1, V(1), V(5), V(15), cp(5), cp(15), c / e20 - 1, e9 / e20 - 1, e20 / e20b - 1, c / y.h - 1, c / y.l - 1, y.c / L.at(-5).c - 1, c / Math.max(...L.map((q) => q.h)) - 1, c / Math.min(...L.map((q) => q.l)) - 1, L.length > 1 ? y.c / L.at(-2).c - 1 : 0, ab / 30, m - lm, m - hm, (c - lo) / (hi - lo || 1), nx, c / orh - 1, c, new Date(g.day).getUTCDay(), av * c].map(r5);
}
export async function runEmax7() {
  const paths = [], L = JSON.parse(fs.readFileSync(new URL('./five300.json', import.meta.url), 'utf8')).filter((s) => s !== 'SPY'), to = new Date(Date.now() - 3600000).toISOString(), out = [], chk = [0, 0]; let k = 0;
  const spy = await load('SPY', FROM, to), sd = Object.keys(spy).sort(), spc = {}; sd.forEach((d, i) => { spc[d] = i ? spy[sd[i - 1]].at(-1)[4] : null; });
  const st = {}; for (const d of sd) { const o = Date.parse(isoNy(d, '09:30')); st[d] = { o, b: spy[d].map((x) => ({ t: new Date(o + x[0] * 60000).toISOString(), o: x[1], h: x[2], l: x[3], c: x[4], v: x[5], vw: x[6] })) }; }
  const one = async () => { while (k < L.length) { const s = L[k++]; try {
    const D = await load(s, FROM, to), days = Object.keys(D).sort(); let at = null, pc = null; const rng = [], cum = [], H = [];
    for (const d of days) {
      const B = D[d], hi = Math.max(...B.map((x) => x[2])), lo = Math.min(...B.map((x) => x[3])), g = d >= '2016-01-01' && at && rng.length >= 15 && B[0][1] >= 5 && Math.abs(B[0][1] / pc - 1) < 0.4 ? scan(B, at, 30, 150) : null;
      if (g && spy[d] && spc[d]) {
        const p = path(B, g), M = marketState(st[d]?.b, spc[d], st[d]?.o + g.m * 60000, st[d]?.o); let v = 0; for (let i = 0; i <= g.i; i++) v += B[i][5]; const u = cum.slice(-20).map((q) => q[Math.min(g.m, 389)]), rv = v / (u.reduce((a, b) => a + b, 0) / u.length + 1), md = [...rng].slice(-20).sort((a, b) => a - b)[10] ?? rng.at(-1);
        if (Math.random() < 0.003) { const bars = B.slice(0, g.i + 1).map((x) => ({ t: new Date(st[d].o + x[0] * 60000).toISOString(), o: x[1], h: x[2], l: x[3], c: x[4], v: x[5], vw: x[6] })), z = detect(buildCtx(bars, st[d].o, { atrD: at })).find((q) => q.type === 'EMAX'); chk[0]++; if (z && Math.abs(z.trigger - g.trig) < 1e-3 && Math.abs(z.stopStruct - g.stop) < 1e-3) chk[1]++; else if (chk[0] - chk[1] < 4) log('differs ' + JSON.stringify([s, d, g, z])); }
        out.push([d, s, g.m, r5(g.ext), r5(g.a5 / g.trig), r5(g.trig / pc - 1), r5(rv), r5(md), r5(B[0][1] / pc - 1), M?.state || null, r5(g.trig / hiTo(B, g.i) - 1), p, feats(B, { ...g, day: d }, H, spy[d], spc[d])]);
        if (g.trig / pc - 1 > 0.01 && rv > 1.2 && md > 0.025) { const n = 390 - g.m, a = new Int16Array(3 * n), z = (x) => Math.max(-32700, Math.min(32700, Math.round((x / g.trig - 1) * 1e5))); let k = g.i + 1, q = [B[g.i][4], B[g.i][4], B[g.i][4]]; for (let m = g.m; m < 390; m++) { if (k < B.length && B[k][0] === m) { q = [B[k][2], B[k][3], B[k][4]]; k++; } else q = [q[2], q[2], q[2]]; a[3 * (m - g.m)] = z(q[0]); a[3 * (m - g.m) + 1] = z(q[1]); a[3 * (m - g.m) + 2] = z(q[2]); } out.at(-1).push(paths.length); paths.push(Buffer.from(a.buffer)); }
      }
      const tr = Math.max(hi - lo, pc ? Math.abs(hi - pc) : 0, pc ? Math.abs(lo - pc) : 0); at = at == null ? tr : (at * 13 + tr) / 14; rng.push((hi - lo) / B[0][1]); pc = B.at(-1)[4]; H.push({ h: hi, l: lo, c: pc }); if (H.length > 20) H.shift(); const q = new Float64Array(390); let a = 0, i = 0; for (let m = 0; m < 390; m++) { while (i < B.length && B[i][0] <= m) a += B[i++][5]; q[m] = a; } cum.push(q); if (cum.length > 20) cum.shift();
    }
  } catch (e) { warn(`emax ${s}`, e); } if (k % 30 === 0) log(`emax ${k}/${L.length} rows ${out.length}`); } };
  await Promise.all(Array.from({ length: 5 }, one)); log(`emax check against setups.js: ${chk[1]} of ${chk[0]} the same`);
  const F = {}, sz = 9000; for (let i = 0; i * sz < paths.length; i++) F[`empath-${i}.bin.gz`] = zlib.gzipSync(Buffer.concat(paths.slice(i * sz, (i + 1) * sz)));
  const row = 90000; for (let i = 0; i * row < out.length; i++) F[`emrow-${i}.json.gz`] = zlib.gzipSync(JSON.stringify(i ? out.slice(i * row, (i + 1) * row) : [FN, ...out.slice(0, row)]));
  log(`paths ${paths.length}`); return { files: F, n: out.length, bad: 0 };
}
const hiTo = (B, i) => { let h = 0; for (let k = 0; k <= i; k++) h = Math.max(h, B[k][2]); return h; };
