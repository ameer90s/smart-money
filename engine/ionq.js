// Research (29 Dec): one stock, IONQ, minute by minute round the clock, and the same clock for the other stocks in quarter hours.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { get } from './tickfeat.js';
import { isoNy } from './clock.js';
import { log, warn } from './log.js';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let next = 0; async function slow(p, q) { const t = Math.max(Date.now(), next); next = t + 110; await sleep(t - Date.now()); return get(p, q); } // about 540 a minute: the live engine shares the key
async function bars(sym, tf, feed, start, end) {
  const out = []; let token;
  do { const r = await slow(`/v2/stocks/${encodeURIComponent(sym)}/bars`, { timeframe: tf, feed, start, end, adjustment: 'split', limit: '10000', ...(token ? { page_token: token } : {}) }); for (const x of r.bars || []) out.push([Math.round(Date.parse(x.t) / 60000), x.o, x.h, x.l, x.c, x.v]); token = r.next_page_token; } while (token);
  return out;
}
const pack = (rows) => { const f = new Float64Array(rows.length * 6); rows.forEach((r, i) => f.set(r, i * 6)); return zlib.gzipSync(Buffer.from(f.buffer)); };
const pack32 = (rows) => { const b = Buffer.alloc(rows.length * 24); rows.forEach((r, i) => { b.writeInt32LE(r[0], i * 24); for (let k = 1; k < 6; k++) b.writeFloatLE(r[k], i * 24 + 4 * k); }); return b; };
export async function runIonq() {
  const files = {}; let bad = 0, n = 0;
  const end = '2026-12-29T01:00:00Z';
  files['ionq_sip.bin.gz'] = pack(await bars('IONQ', '1Min', 'sip', '2021-10-01T00:00:00Z', end));
  try { files['ionq_boats.bin.gz'] = pack(await bars('IONQ', '1Min', 'boats', '2025-01-01T00:00:00Z', end)); } catch (e) { warn('boats', e); }
  log('ionq bars done');
  // the quoted spread through the clock, every tenth session of 2026: [day, minute after midnight NY, feed, bid, ask, bid size, ask size]
  const spy = await bars('SPY', '1Day', 'sip', '2026-01-01T00:00:00Z', end), sp = []; const days = spy.map((x) => new Date(x[0] * 60000).toISOString().slice(0, 10)).filter((_, i) => i % 8 === 0);
  for (const d of days) for (const [hm, feed] of [['04:05', 'sip'], ['06:00', 'sip'], ['07:00', 'sip'], ['08:00', 'sip'], ['09:00', 'sip'], ['09:35', 'sip'], ['10:00', 'sip'], ['11:00', 'sip'], ['13:00', 'sip'], ['15:30', 'sip'], ['16:10', 'sip'], ['18:00', 'sip'], ['19:00', 'sip'], ['20:30', 'boats'], ['23:00', 'boats'], ['02:00', 'boats']]) {
    try { const o = Date.parse(isoNy(d, hm)); for (const s of ['IONQ', 'NVDA']) { const r = await slow(`/v2/stocks/${s}/quotes`, { feed, start: new Date(o).toISOString(), end: new Date(o + 600000).toISOString(), limit: '300' }); const q = (r.quotes || []).filter((x) => x.bp > 0 && x.ap > x.bp).map((x) => (1e4 * (x.ap - x.bp)) / x.ap).sort((a, b) => a - b); sp.push([s, d, hm, q.length, q.length ? +q[q.length >> 1].toFixed(1) : null]); } } catch (e) { if (bad++ < 5) warn('q', e); }
  }
  files['spread.json.gz'] = zlib.gzipSync(JSON.stringify(sp)); log(`spread ${sp.length}`);
  const list = JSON.parse(fs.readFileSync(new URL('./five300.json', import.meta.url), 'utf8')); const parts = [[], [], [], [], [], []]; let k = 0;
  await Promise.all(Array.from({ length: 5 }, async () => { while (k < list.length) { const i = k++, s = list[i]; for (const [feed, a] of [['sip', '2025-01-01T00:00:00Z'], ['boats', '2025-12-01T00:00:00Z']]) try { const r = await bars(s, '15Min', feed, a, end); const h = Buffer.alloc(16); h.write(s.padEnd(8), 0); h.writeInt32LE(r.length, 8); h.writeInt32LE(feed === 'sip' ? 0 : 1, 12); parts[i % 6].push(h, pack32(r)); n += r.length; } catch (e) { if (bad++ < 20) warn(`ionq ${s} ${feed}`, e); } if (i % 50 === 0) log(`ionq ${i}/${list.length} ${n}`); } }));
  parts.forEach((p, i) => { files[`q15-${i}.bin.gz`] = zlib.gzipSync(Buffer.concat(p)); });
  return { files, n, bad };
}

export async function runLively() {
  const list = JSON.parse(fs.readFileSync(new URL('./lively.json', import.meta.url), 'utf8')), parts = [[], [], [], [], [], []], files = {}; let k = 0, n = 0, bad = 0; const t0 = Date.now();
  await Promise.all(Array.from({ length: 6 }, async () => { while (k < list.length && Date.now() - t0 < 34 * 60000) { const i = k++, s = list[i]; try { const r = await bars(s, '15Min', 'sip', '2023-06-01T00:00:00Z', '2026-12-29T01:00:00Z'); const h = Buffer.alloc(16); h.write(s.padEnd(8), 0); h.writeInt32LE(r.length, 8); parts[i % 6].push(h, pack32(r)); n += r.length; } catch (e) { if (bad++ < 20) warn(`lively ${s}`, e); } if (i % 25 === 0) log(`lively ${i}/${list.length} ${n}`); } }));
  parts.forEach((p, i) => { files[`o15-${i}.bin.gz`] = zlib.gzipSync(Buffer.concat(p)); });
  return { files, n, bad };
}
export async function runSpreads() {
  const req = JSON.parse(fs.readFileSync(new URL('./sprq.json', import.meta.url), 'utf8')), out = []; let k = 0, bad = 0;
  await Promise.all(Array.from({ length: 6 }, async () => { while (k < req.length) { const [s, d, day, hm] = req[k++]; try { const o = Date.parse(isoNy(day, hm)); const r = await slow(`/v2/stocks/${encodeURIComponent(s)}/quotes`, { feed: 'sip', start: new Date(o).toISOString(), end: new Date(o + 900000).toISOString(), limit: '400' }); const q = (r.quotes || []).filter((x) => x.bp > 0 && x.ap > x.bp), b = q.map((x) => (1e4 * (x.ap - x.bp)) / x.ap).sort((a, c) => a - c); out.push([s, d, hm, q.length, b.length ? +b[b.length >> 1].toFixed(1) : null, q.length ? q[0].ap : null, q.length ? Math.round(q.reduce((a, x) => a + x.as, 0) / q.length) : null]); } catch (e) { if (bad++ < 5) warn('spr', e); } } }));
  return { name: 'spr.json.gz', data: zlib.gzipSync(JSON.stringify(out)), n: out.length, bad };
}
// the real price at 8:00 and at 10:00 of the pre-market movers: only quotes standing before each purchase decide
export async function runAsk8() {
  const req = JSON.parse(fs.readFileSync(new URL('./ask8.json', import.meta.url), 'utf8')), out = [], t0 = Date.now(); let k = 0, bad = 0;
  const pull = async (s, a, b) => { const r = await get(`/v2/stocks/${encodeURIComponent(s)}/quotes`, { feed: 'sip', start: new Date(a).toISOString(), end: new Date(b).toISOString(), limit: '2000' }); return (r.quotes || []).filter((x) => x.bp > 0 && x.ap > x.bp).map((x) => [Date.parse(x.t), x.bp, x.ap, x.as]); };
  await Promise.all(Array.from({ length: 5 }, async () => { while (k < req.length && Date.now() - t0 < 40 * 60000) { const [s, d] = req[k++]; try {
    await sleep(400); const o = Date.parse(isoNy(d, '08:00')), c = Date.parse(isoNy(d, '10:00'));
    let q = await pull(s, o - 20000, o + 10000), pre = q.filter((x) => x[0] < o); if (!pre.length) { const w = await pull(s, o - 600000, o); pre = w.slice(-50); if (pre.length && !q.length) q = [pre[pre.length - 1]]; }
    const med = (a) => (a.length ? a.slice().sort((x, y) => x - y)[a.length >> 1] : null), sp = pre.map((x) => (1e4 * (x[2] - x[1])) / x[2]), at5 = q.filter((x) => x[0] <= o + 5000).pop() || pre[pre.length - 1];
    const e = (await pull(s, c - 3000, c)).pop() || (await pull(s, c - 60000, c)).pop();
    out.push([s, d, pre.length, sp.length ? +med(sp).toFixed(1) : null, at5 ? at5[2] : null, at5 ? at5[1] : null, at5 ? at5[3] : null, e ? e[1] : null, e ? e[2] : null]);
  } catch (x) { if (bad++ < 10) warn('ask8', x); } if (out.length % 500 === 0) log(`ask8 ${out.length}/${req.length}`); } }));
  return { name: 'ask8.json.gz', data: zlib.gzipSync(JSON.stringify(out)), n: out.length, bad };
}
export async function runAskOpen() {
  const req = JSON.parse(fs.readFileSync(new URL('./askopen.json', import.meta.url), 'utf8')), out = [], t0 = Date.now(); let k = 0, bad = 0;
  const pull = async (s, a, b, limit = '1500') => { const r = await get(`/v2/stocks/${encodeURIComponent(s)}/quotes`, { feed: 'sip', start: new Date(a).toISOString(), end: new Date(b).toISOString(), limit }); return (r.quotes || []).filter((x) => x.bp > 0 && x.ap > x.bp).map((x) => [Date.parse(x.t), x.bp, x.ap]); };
  await Promise.all(Array.from({ length: 5 }, async () => { while (k < req.length && Date.now() - t0 < 40 * 60000) { const [s, d] = req[k++]; try {
    await sleep(700); const o = Date.parse(isoNy(d, '09:30')), row = [s, d];
    for (const sec of [5, 60, 300]) { const q = (await pull(s, o + sec * 1000, o + sec * 1000 + 20000, '30')).slice(0, 5); row.push(q.length ? Math.min(...q.map((x) => x[2])) : null, q.length ? q[0][1] : null); }
    let e = []; for (const hm of ['15:59', '12:59']) { const c = Date.parse(isoNy(d, hm)) + 55000; e = await pull(s, c - 10000, c); if (e.length) break; } const z = e.pop(); row.push(z ? z[1] : null, z ? z[2] : null); out.push(row);
  } catch (x) { if (bad++ < 10) warn('askopen', x); } if (out.length % 300 === 0) log(`askopen ${out.length}/${req.length}`); } }));
  return { name: 'askopen.json.gz', data: zlib.gzipSync(JSON.stringify(out)), n: out.length, bad };
}
// five-minute session bars of every stock the published setups fired on: for the resistance above each signal
export async function runRes5() {
  const list = JSON.parse(fs.readFileSync(new URL('./res5.json', import.meta.url), 'utf8')), parts = Array.from({ length: 8 }, () => []), files = {}, op = {}; let k = 0, n = 0, bad = 0;
  const open = (d) => (op[d] ??= Date.parse(isoNy(d, '09:30')) / 60000);
  await Promise.all(Array.from({ length: 5 }, async () => { while (k < list.length) { const i = k++, s = list[i]; try {
    const r = (await bars(s, '5Min', 'sip', '2025-08-25T00:00:00Z', '2026-12-29T01:00:00Z')).filter((x) => { const o = open(new Date(x[0] * 60000).toISOString().slice(0, 10)); return x[0] >= o && x[0] < o + 390; });
    const b = Buffer.alloc(16 + r.length * 16); b.write(s.padEnd(8), 0); b.writeInt32LE(r.length, 8); r.forEach((x, j) => { const p = 16 + j * 16; b.writeInt32LE(x[0], p); b.writeFloatLE(x[2], p + 4); b.writeFloatLE(x[3], p + 8); b.writeFloatLE(x[4], p + 12); }); parts[i % 8].push(b); n += r.length;
  } catch (e) { if (bad++ < 20) warn(`res5 ${s}`, e); } if (i % 50 === 0) log(`res5 ${i}/${list.length} ${n}`); } }));
  parts.forEach((p, i) => { files[`res5-${i}.bin.gz`] = zlib.gzipSync(Buffer.concat(p)); });
  return { files, n, bad };
}
// every published signal, 5-second steps from one minute before to 20 minutes after: is there a moment to leave when break-even was not reached?
export async function runPub10(given) {
  const list = given || JSON.parse(fs.readFileSync(new URL('./pub10.json', import.meta.url), 'utf8')), N = 252, W = 6, parts = [], t0 = Date.now(); let k = 0, bad = 0;
  const skip = new Set(['Z', 'U', '4', 'W', 'B', '7', 'V', 'C', 'N', 'R', 'H', 'P', 'G', 'I']);
  const all = async (kind, s, a, b, max) => { const o = []; let token, p = 0; do { const r = await slow(`/v2/stocks/${encodeURIComponent(s)}/${kind}`, { start: new Date(a).toISOString(), end: new Date(b).toISOString(), feed: 'sip', limit: '10000', ...(token ? { page_token: token } : {}) }); o.push(...(r[kind] || [])); token = r.next_page_token; } while (token && ++p < max); return [o, !!token]; };
  await Promise.all(Array.from({ length: 12 }, async () => { while (k < list.length && Date.now() - t0 < 75 * 60000) { const [i, d, s, m] = list[k++]; try {
    const T = Date.parse(isoNy(d, '09:30')) + m * 60000, a = T - 60000, b = T + 1200000, [[tr, c1], [q1, c2], [q2, c3]] = await Promise.all([all('trades', s, a, b, 15), all('quotes', s, a, T + 300000, 15), all('quotes', s, T + 300000, b, 12)]);
    const f = new Float32Array(2 + N * W).fill(NaN); f[0] = i; f[1] = (c1 ? 1 : 0) + (c2 ? 2 : 0) + (c3 ? 4 : 0);
    for (const x of tr) { if ((x.c || []).some((c) => skip.has(c))) continue; const j = Math.floor((Date.parse(x.t) - a) / 5000); if (j < 0 || j >= N) continue; const p = 2 + j * W; f[p] = x.p; f[p + 1] = f[p + 1] >= x.p ? f[p + 1] : x.p; f[p + 2] = f[p + 2] <= x.p ? f[p + 2] : x.p; }
    for (const x of q1.concat(q2)) { if (!(x.bp > 0 && x.ap > x.bp)) continue; const j = Math.floor((Date.parse(x.t) - a) / 5000); if (j < 0 || j >= N) continue; const p = 2 + j * W; f[p + 3] = x.bp; f[p + 4] = x.ap; f[p + 5] = f[p + 5] >= x.bp ? f[p + 5] : x.bp; }
    parts.push(Buffer.from(f.buffer));
  } catch (e) { if (bad++ < 20) warn(`pub10 ${s} ${d}`, e); } if (parts.length % 100 === 0) log(`pub10 ${parts.length}/${list.length} bad ${bad} ${Math.round((Date.now() - t0) / 1000)}s`); } }));
  const files = {}; for (let j = 0; j * 600 < parts.length; j++) files[`pub10-${j}.bin.gz`] = zlib.gzipSync(Buffer.concat(parts.slice(j * 600, (j + 1) * 600)));
  return { files, n: parts.length, bad };
}
// the quotes at the buy (first 30 s) and at the close of the near-the-low EMAX mix
export async function runNear() {
  const list = JSON.parse(fs.readFileSync(new URL('./near.json', import.meta.url), 'utf8')), out = []; let k = 0, bad = 0;
  await Promise.all(Array.from({ length: 8 }, async () => { while (k < list.length) { const [i, d, s, m] = list[k++]; try {
    const o = Date.parse(isoNy(d, '09:30')), T = o + m * 60000, C = o + 385 * 60000;
    const f = async (a, b, sort) => { const r = await slow(`/v2/stocks/${encodeURIComponent(s)}/quotes`, { start: new Date(a).toISOString(), end: new Date(b).toISOString(), feed: 'sip', limit: '2000', sort }); return (r.quotes || []).filter((x) => x.bp > 0 && x.ap > x.bp); };
    const x = await f(T - 60000, T + 5000, 'desc'), y = await f(T + 5000, T + 120000, 'asc'), z = await f(C, C + 60000, 'asc'), med = (v) => { const w = v.map((q) => q.ap / q.bp - 1).sort((a, b) => a - b); return w.length ? w[w.length >> 1] : null; };
    out.push([i, x[0] ? [x[0].bp, x[0].ap] : null, med(x), med(y), z[0] ? [z[0].bp, z[0].ap] : null, med(z)]);
  } catch (e) { if (bad++ < 20) warn(`near ${s} ${d}`, e); } if (out.length % 200 === 0) log(`near ${out.length}/${list.length} bad ${bad}`); } }));
  return { name: 'near.json.gz', data: zlib.gzipSync(JSON.stringify(out)), n: out.length, bad };
}
// 30 Dec: the program's own signals of Jan-Nov 2025 (the lab on those sessions), then the 5-second path and minute bars of every published signal of the two years
export async function runTwo(cfg, days = 229) {
  const { runLab } = await import('./labold.js'), { loadUniverse } = await import('./universe.js');
  const files = {}, T0 = Date.now(); let bad = 0;
  const r = await runLab(loadUniverse(), cfg, { days, budgetMs: 200 * 60000 });
  const keep = r.rows.filter((x) => x.ty === 'ORB15' || x.ty === 'EMAX').map((x) => ({ d: x.d, s: x.s, ty: x.ty, e: x.e, R: x.R, sp: x.sp, a5: x.a5, ext: x.ext, chg: x.chg, rv: x.rv, st: x.st, et: x.et, fa: x.fa, fails: x.fails, f1h: (x.fr || {}).f1h, dS: (x.s4 || {}).dS, liveRun: x.liveRun }));
  files['rows25.json.gz'] = zlib.gzipSync(JSON.stringify({ rows: keep, perDay: r.perDay })); log(`two: ${r.rows.length} rows, ${keep.length} kept, ${r.perDay.length} sessions, ${Math.round((Date.now() - T0) / 60000)} min`);
  const L = []; keep.forEach((x, i) => { if (!x.fails.length && x.f1h === '11' && (x.dS || 0) >= 6) L.push([200000 + i, x.d, x.s, Math.round(x.et * 60) - 570]); });
  const old = JSON.parse(fs.readFileSync(new URL('./pub10.json', import.meta.url), 'utf8')), all2 = L; log(`two: published 2025 ${L.length}, 2026 ${old.length}`);
  const mb = []; let k = 0;
  await Promise.all(Array.from({ length: 6 }, async () => { while (k < all2.length) { const [i, d, s] = all2[k++]; try {
    const o = Date.parse(isoNy(d, '09:30')), q = await slow('/v2/stocks/bars', { symbols: s, feed: 'sip', timeframe: '1Min', start: new Date(o).toISOString(), end: new Date(o + 389 * 60000).toISOString(), limit: '10000' }), f = new Float32Array(1 + 390 * 4).fill(NaN); f[0] = i;
    for (const x of (q.bars || {})[s] || []) { const j = Math.round((Date.parse(x.t) - o) / 60000); if (j >= 0 && j < 390) f.set([x.o, x.h, x.l, x.c], 1 + j * 4); } mb.push(Buffer.from(f.buffer));
  } catch (e) { if (bad++ < 20) warn(`two bars ${s} ${d}`, e); } } }));
  for (let j = 0; j * 1000 < mb.length; j++) files[`min-${j}.bin.gz`] = zlib.gzipSync(Buffer.concat(mb.slice(j * 1000, (j + 1) * 1000))); log(`two: minute bars ${mb.length}`);
  const p = await runPub10(L); for (const [n, b] of Object.entries(p.files)) files['y25-' + n] = b;
  return { files, n: mb.length, bad: bad + p.bad };
}
// 30 Dec: the funds that carry no commission at eToro: minute bars from 2018 and the quoted spread through the day
export async function runEtf() {
  const L = ['SPUS', 'HLAL', 'SPTE', 'UMMA', 'GLD', 'GLDM', 'IAU', 'SLV', 'SIVR', 'PPLT', 'PALL', 'IBIT', 'ETHA', 'SPY', 'QQQ'], files = {}; let k = 0, n = 0, bad = 0;
  const end = '2026-12-30T02:00:00Z';
  await Promise.all(Array.from({ length: 5 }, async () => { while (k < L.length) { const s = L[k++]; try { const r = await bars(s, '1Min', 'sip', '2018-01-01T00:00:00Z', end); files[`etf-${s}.bin.gz`] = zlib.gzipSync(pack32(r)); n += r.length; log(`etf ${s} ${r.length}`); } catch (e) { bad++; warn(`etf ${s}`, e); } } }));
  const days = (await bars('SPY', '1Day', 'sip', '2024-01-01T00:00:00Z', end)).map((x) => new Date(x[0] * 60000).toISOString().slice(0, 10)).filter((_, i) => i % 6 === 0), req = [], sp = []; k = 0;
  for (const d of days) for (const hm of ['09:31', '09:35', '09:45', '10:00', '11:00', '13:00', '15:00', '15:55']) for (const s of L) req.push([s, d, hm]);
  await Promise.all(Array.from({ length: 8 }, async () => { while (k < req.length) { const [s, d, hm] = req[k++]; try { const o = Date.parse(isoNy(d, hm)); const r = await slow(`/v2/stocks/${s}/quotes`, { feed: 'sip', start: new Date(o).toISOString(), end: new Date(o + 60000).toISOString(), limit: '200' }); const q = (r.quotes || []).filter((x) => x.bp > 0 && x.ap > x.bp).map((x) => (1e4 * (x.ap - x.bp)) / x.ap).sort((a, b) => a - b); if (q.length) sp.push([s, d, hm, q.length, +q[q.length >> 1].toFixed(2)]); } catch (e) { if (bad++ < 10) warn('etf spread', e); } if (k % 1000 === 0) log(`etf spread ${k}/${req.length}`); } }));
  files['etfsp.json.gz'] = zlib.gzipSync(JSON.stringify(sp)); return { files, n, bad };
}
