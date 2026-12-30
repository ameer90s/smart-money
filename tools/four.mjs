import fs from 'node:fs'; import { alpaca as A } from '../engine/alpaca.js'; import { isoNy, addDays } from '../engine/clock.js';
const C = [['2026-12-28', 'DRTS'], ['2026-12-29', 'CRML'], ['2026-12-30', 'ARQQ'], ['2026-12-30', 'AVPT']], ETF = ['SPY', 'QQQ', 'IWM', 'XLV', 'XLB', 'XLK'], o = {};
const sl = (b) => b.map((x) => [x.t, x.o, x.h, x.l, x.c, x.v, x.vw, x.n]);
for (const [d, s] of C) {
  const recs = JSON.parse(fs.readFileSync(`data/days/${d}/recs.json`)), r = recs.find((x) => x.sym === s), e = { day: d, firedAt: r.firedAt, closedAt: r.closedAt, plan: { entry: r.plan.entry, stop: r.plan.stop, near: r.plan.near, T: r.plan.targets.map((t) => t.price), atr5: r.plan.atr5 }, addedAt: r.timeline[0].t };
  const b = await A.bars([s, ...ETF], { timeframe: '1Min', start: isoNy(d, '04:00'), end: isoNy(d, '16:00'), feed: 'sip' }); e.min = sl(b[s]); e.etf = Object.fromEntries(ETF.map((k) => [k, sl(b[k] || []).filter((x) => x[0] >= isoNy(d, '09:30').slice(0, 0) + new Date(isoNy(d, '09:30')).toISOString().slice(0, 19))]));
  e.daily = sl((await A.bars([s], { timeframe: '1Day', start: isoNy(addDays(d, -400), '00:00'), end: isoNy(d, '20:00'), feed: 'sip', adjustment: 'split' }))[s]);
  e.h1 = sl((await A.bars([s], { timeframe: '1Hour', start: isoNy(addDays(d, -30), '00:00'), end: isoNy(d, '09:00'), feed: 'sip', adjustment: 'split' }))[s]);
  e.flow = []; const from = Date.parse(isoNy(d, '09:30')), to = Math.min(r.closedAt + 10 * 60000, r.firedAt + 75 * 60000);
  for (let t = from; t < to; t += 30000) { const a = new Date(t).toISOString(), z = new Date(t + 30000).toISOString();
    const q = (await A.quotes(s, a, z, 'sip')).filter((x) => x.bp > 0 && x.ap > x.bp), sp = q.map((x) => 100 * (x.ap / x.bp - 1)).sort((x, y) => x - y);
    e.flow.push([t, q.length, sp.length ? +sp[sp.length >> 1].toFixed(3) : null, q.length ? q[q.length - 1].bp : null, q.length ? q[q.length - 1].ap : null, q.length ? +(q.reduce((x, y) => x + (y.bs - y.as) / (y.bs + y.as), 0) / q.length).toFixed(3) : null, q.length ? Math.min(...q.map((x) => x.bp)) : null, q.length ? Math.max(...q.map((x) => x.bp)) : null]); }
  try { e.news = (await (A.news ? A.news([s], { start: isoNy(addDays(d, -2), '00:00'), end: isoNy(d, '16:00') }) : [])); } catch (x) { e.news = String(x); }
  o[`${s}`] = e;
}
fs.writeFileSync('look.json', JSON.stringify(o));
