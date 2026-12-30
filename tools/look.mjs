import { alpaca } from '../engine/alpaca.js';
import { Dip12, Book, dipView } from '../engine/dip12.js';
import { DEFAULTS } from '../engine/config.js';
import { loadUniverse, tradable } from '../engine/universe.js';
import { recordOf } from '../engine/shariah.js';
const day = process.argv[2], openMs = Date.parse(`${day}T14:30:00Z`), flatMs = Date.parse(`${day}T20:55:00Z`);
const api = { bars: (s, o) => alpaca.bars(s, o), quotes: (s, a, b, f) => alpaca.quotes(s, a, b, f), snapshots: async () => ({}) }; // history has no snapshots
const list = tradable(loadUniverse(), false), sent = [], book = new Book({ day, flatMs, send: (m) => sent.push(m) });
const d = new Dip12({ api, recs: book, list, day, openMs, flatMs, cfg: DEFAULTS, feed: 'sip', equity: () => 1000, alert: (m) => sent.push(m), sh: recordOf });
await d.run(); await d.finish();
console.log(day, 'stocks', list.length, 'pool', d.pool && d.pool.length, 'state', d.state); console.log(JSON.stringify(d.log.near)); console.log(JSON.stringify(d.log.touches)); console.log(JSON.stringify(sent, null, 1)); console.log(JSON.stringify(dipView(day).today)); process.exit(0);
