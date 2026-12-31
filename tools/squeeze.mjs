// node tools/squeeze.mjs : every finished session since the start of the record, results in out/paper.json
import fs from 'node:fs';
import { alpaca } from '../engine/alpaca.js';
import { fallbackSession, nyToUtc, addDays, now } from '../engine/clock.js';
import { impureOf } from '../engine/shariah.js';
import { squeezeDay, total } from '../engine/squeeze.js';
const from = process.env.FROM || '2026-12-31', today = new Date(now()).toISOString().slice(0, 10), [c0, c1] = (process.env.CHECK || '').split('..');
const days = (a, b) => { const o = []; for (let d = a; d <= b; d = addDays(d, 1)) { const x = fallbackSession(d); if (x && now() >= nyToUtc(d, x.close || '16:00') + 20 * 60000) o.push(d); } return o; };
const rec = days(from, today), chk = c0 ? days(c0, c1) : [], list = Object.entries(JSON.parse(fs.readFileSync('data/shariah.json', 'utf8'))).filter(([s, v]) => v.st === 'ok' && !impureOf(s)).map(([s]) => s);
const first = [...rec, ...chk].sort()[0], daily = first ? await alpaca.bars(list, { timeframe: '1Day', start: addDays(first, -380), end: addDays(today, -1), feed: 'sip', adjustment: 'split' }) : {};
const dailyOf = (s, d) => (daily[s] || []).filter((b) => b.t.slice(0, 10) < d);
const run = async (L, all) => { const o = []; for (const d of L) { const r = await squeezeDay(d, list, dailyOf, alpaca, { close: fallbackSession(d).close || '16:00', all }); o.push(r); console.log(d, r.recs.length, r.recs.filter((x) => x.plan).map((x) => `${x.sym} ${x.plan.usd}`).join(' ')); } return o; };
const sum = (R) => ({ plan: total(R), sell1: total(R, 'sell1'), hold: total(R, 'hold') }), D = await run(rec, false), K = await run(chk, true);
const o = { list: 'squeeze', name: 'VWAP squeeze', from, at: new Date().toISOString(), stocks: list.length, total: sum(D), days: D, ...(chk.length ? { check: { total: sum(K), days: K } } : {}) };
fs.mkdirSync('out', { recursive: true }); fs.writeFileSync('out/paper.json', JSON.stringify(o, null, 1)); console.log(JSON.stringify({ total: o.total, check: o.check && o.check.total }));
