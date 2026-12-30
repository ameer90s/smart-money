import { alpaca } from '../engine/alpaca.js';
import { Dip12, Book, dipView } from '../engine/dip12.js';
import { DEFAULTS } from '../engine/config.js';
import { loadUniverse, tradable } from '../engine/universe.js';
import { recordOf } from '../engine/shariah.js';
const day = process.argv[2], openMs = Date.parse(`${day}T14:30:00Z`), flatMs = Date.parse(`${day}T20:55:00Z`);
const api = { bars: (s, o) => alpaca.bars(s, o), quotes: (s, a, b, f) => alpaca.quotes(s, a, b, f), snapshots: async () => ({}) }; // history has no snapshots
const list = tradable(loadUniverse(), false), sent = [], book = new Book({ day, flatMs, send: (m) => sent.push(m) });
const d = new Dip12({ api, recs: book, list, day, openMs, flatMs, cfg: DEFAULTS, feed: 'sip', equity: () => 1000, alert: (m) => sent.push(m), sh: recordOf });
await d.prepare(); const { dailyContext } = await import('../engine/backtest.js'); const { volumeShare } = await import('../engine/indicators.js');
{ const b = await d.bars(list.map((x) => x.s), openMs, openMs + 5 * 60000 - 1000); let n5 = 0, r1 = 0; const got = Object.keys(b).length; for (const s of Object.keys(b)) { if (b[s].length >= 5) n5++; } console.log('daily', Object.keys(d.daily).length, 'first5 got', got, 'five bars', n5);
for (const s of ['NUAI', 'MUX', 'AGLT', 'MCHP', 'AAPL']) { const dc = dailyContext(d.daily[s], day), v = (b[s] || []).reduce((a, x) => a + x.v, 0); console.log(s, 'listed', list.some((x) => x.s === s), 'bars', (b[s] || []).length, 'daily', (d.daily[s] || []).length, JSON.stringify(dc), 'v5', v, 'share', volumeShare(5), 'r5', dc && v / (dc.avgVol * volumeShare(5))); } }
await d.run(); await d.finish(); console.log('pool', JSON.stringify(d.log.pool));
console.log(day, 'stocks', list.length, 'pool', d.pool && d.pool.length, 'state', d.state); console.log(JSON.stringify(d.log.near)); console.log(JSON.stringify(d.log.touches)); console.log(JSON.stringify(sent, null, 1)); console.log(JSON.stringify(dipView(day).today)); process.exit(0);
