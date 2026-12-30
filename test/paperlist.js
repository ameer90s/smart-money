import assert from 'node:assert/strict';
import fs from 'node:fs';
import { facts, RULES, mayOpen, paperDay, usdOf, total } from '../engine/paperlist.js';
import { nyToUtc } from '../engine/clock.js';
const day = '2026-12-28', T = nyToUtc(day, '10:00'), iso = (t) => new Date(t).toISOString();
const sig = (o = {}) => ({ day, sym: 'AAA', setup: 'EMAX', firedAt: T, firedNy: '10:00', state: 'range', sup4h: 9, why: ['prob', 'ev'], plan: { entry: 100, stop: 99, R: 1, atr5: 1.2 }, ...o });
const bar = (t, h, l, c = l) => ({ t: iso(t), o: c, h, l, c });
const spy = [bar(T - 1800000, 101, 100, 100), bar(T - 120000, 102, 101, 101.5), bar(T, 90, 80, 80)], qqq = [1, 2, 3, 4, 5, 6].map((c, i) => ({ t: `2026-12-${18 + i}T05:00:00Z`, c })).concat({ t: `${day}T05:00:00Z`, c: 0 });
const F = facts(sig(), { spread: 0.05, bars: [bar(T - 120000, 100.5, 99), bar(T, 150, 99)], spy, qqq });
assert.deepEqual(Object.values(F), [true, true, true, true, true, true, true]); // the minute still forming and today's daily bar are not looked at
assert.equal(RULES.three.ok({ ...F, support: false, spy: false, qqq: false }), true); assert.equal(RULES.klossi.ok({ ...F, support: false }), true); assert.equal(RULES.klossi.ok({ ...F, support: false, spy: false }), false);
for (const k of ['spread', 'market', 'candle']) assert.equal(RULES.three.ok({ ...F, [k]: false }), false);
assert.equal(RULES.klossi.ok({ ...F, spread: false }), false);
assert.equal(facts(sig(), { spread: null, bars: [], spy: [], qqq: [] }).spread, false);
assert.equal(mayOpen([{ sym: 'B', soldAt: T + 1, usd: 5, stopPct: 1 }], T, 'A'), 'busy'); assert.equal(mayOpen([{ sym: 'A', soldAt: T - 1, usd: 5, stopPct: 1 }], T, 'A'), 'dup');
assert.equal(mayOpen([{ sym: 'B', soldAt: T - 9e6, usd: -5, stopPct: 2 }, { sym: 'C', soldAt: T - 60000, usd: -5, stopPct: 2 }], T, 'A'), 'cooldown');
assert.equal(usdOf(100, 101), 8);
const flat = nyToUtc(day, '15:55');
const api = (stopAt) => ({ bars: async (s, o) => (o.timeframe === '1Day' ? { QQQ: qqq } : { AAA: [bar(T - 120000, 100.4, 99.5), bar(T + 600000, 100, stopAt ? 98.9 : 99.6)], SPY: spy }),
  quotes: async (s, a) => { const t = Date.parse(a); return t < T ? [{ t: iso(T - 5000), bp: 99.98, ap: 100 }] : t >= flat - 120000 ? [{ t: iso(flat - 1000), bp: 103, ap: 103.1 }] : t >= T + 600000 ? [{ t: iso(T + 620000), bp: 98.95, ap: 99 }] : [{ t: iso(T + 11000), bp: 100, ap: 100.02 }]; } });
let r = await paperDay(day, [sig(), sig({ sym: 'AAA', firedAt: T + 60000 }), sig({ why: ['support4h'] }), sig({ setup: 'DIP' })], api(false), RULES.three);
assert.equal(r.signals, 2); assert.equal(r.trades.length, 1); assert.equal(r.trades[0].exit, 'close'); assert.equal(r.trades[0].usd, usdOf(100.02, 103)); assert.equal(r.rows[1].skip, 'dup');
r = await paperDay(day, [sig()], api(true), RULES.three); assert.equal(r.trades[0].exit, 'stop'); assert.equal(r.trades[0].sell, 98.95);
assert.deepEqual([total([r]).n, total([r]).wins], [1, 0]);
assert.ok(!/notify/.test(fs.readFileSync(new URL('../engine/paperlist.js', import.meta.url), 'utf8') + fs.readFileSync(new URL('../tools/paper.mjs', import.meta.url), 'utf8'))); // never alerts
console.log('paper list checks passed');
