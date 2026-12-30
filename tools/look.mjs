import { alpaca } from '../engine/alpaca.js';
import { Dip12, Book, dipView } from '../engine/dip12.js';
import { DEFAULTS } from '../engine/config.js';
import { loadUniverse, tradable } from '../engine/universe.js';
import { recordOf } from '../engine/shariah.js';
import { nyToUtc, now } from '../engine/clock.js';
const day = process.argv[2], T = process.argv[3], openMs = nyToUtc(day, '09:30'), flatMs = nyToUtc(day, '15:55');
// the past as it looked at that second: unfinished minutes are hidden and the last trade of the stock followed stands for its price
const api = {
  bars: async (s, o) => { const r = await alpaca.bars(s, o), n = now(); if (o.timeframe === '1Min') for (const k of Object.keys(r)) r[k] = r[k].filter((x) => Date.parse(x.t) + 60000 <= n); return r; },
  quotes: (s, a, b, f) => alpaca.quotes(s, a, b, f),
  snapshots: async () => { const n = now(), t = await alpaca.trades(T, new Date(n - 20000).toISOString(), new Date(n).toISOString(), 'sip'), l = t[t.length - 1]; return l ? { [T]: { latestTrade: { p: l.p } } } : {}; },
};
const list = tradable(loadUniverse(), false), sent = [], book = new Book({ day, flatMs, send: (m) => sent.push(m) });
const d = new Dip12({ api, recs: book, list, day, openMs, flatMs, cfg: DEFAULTS, feed: 'sip', equity: () => 1000, alert: (m) => sent.push(m), sh: recordOf });
await d.run(); await d.finish();
console.log(day, T, 'pool', d.pool && d.pool.length); console.log(JSON.stringify(d.log.touches)); console.log(JSON.stringify(sent, null, 1)); console.log(JSON.stringify(dipView(day).today), JSON.stringify(book.all().map((r) => r.reasons))); process.exit(0);
