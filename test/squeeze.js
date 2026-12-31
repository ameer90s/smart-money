import assert from 'node:assert/strict';
import fs from 'node:fs';
import { shape, before, liquid, wanted, entry, follow, squeezeDay, usdOf, total } from '../engine/squeeze.js';
import { nyToUtc } from '../engine/clock.js';
const day = '2026-12-28', iso = (t) => new Date(t).toISOString(), O = nyToUtc(day, '09:30'), P = nyToUtc(day, '04:00'), flat = nyToUtc(day, '15:55');
const five = (n, f) => Array.from({ length: n }, (_, i) => { const [h, l] = f(i); return { t: iso(P + i * 300000), o: 100, h, l, c: 100, v: 1000 }; });
const B = five(65, (i) => (i % 2 ? [100.2, 99.9] : [100.1, 99.8])), z = shape(B, day, 0.05);
assert.ok(z && z.lo < 100 && z.hi > 100 && z.width < 0.5);
assert.equal(shape(B, day, 0.005), null); // not tight for a calm stock
assert.equal(shape(B.slice(0, 5), day, 0.05), null); assert.equal(shape(five(65, () => [100, 100]), day, 0.05)?.lo ?? 100, 100);
assert.equal(shape([...B.slice(0, 60), ...five(65, () => [108, 100]).slice(60)], day, 0.05), null); // the band opened again before 9:25
assert.deepEqual(shape([...B, { t: iso(P + 65 * 300000), o: 100, h: 150, l: 100, c: 150, v: 1e6 }], day, 0.05), z); // the candle still forming at 9:25 is not looked at
const d = Array.from({ length: 200 }, (_, i) => ({ t: '', o: 100, h: i < 100 ? 200 : 103, l: 98, c: i === 199 ? 102 : 100, v: 1e6 })), k = before(d);
assert.equal(+k.move.toFixed(4), 0.02); assert.equal(+k.far.toFixed(2), -0.49); assert.equal(+k.range.toFixed(3), 0.05); assert.ok(liquid(k) && wanted(k)); assert.equal(before(d.slice(0, 100)), null);
assert.ok(!wanted({ move: 0.05, far: -0.5 }) && !wanted({ move: -0.01, far: -0.5 }) && !wanted({ move: 0.02, far: -0.2 }));
const Z = { lo: 99, hi: 101 }, m = (i, h, l) => ({ t: iso(O + i * 60000), h, l }), qs = (L) => async (s, a, b) => L.map(([t, bp, ap]) => ({ t: iso(O + t * 1000), bp, ap })).filter((q) => Date.parse(q.t) >= a && Date.parse(q.t) < b);
assert.equal((await entry('A', day, Z, [m(0, 100.5, 98.9), m(1, 102, 100)], qs([]))).skip, 'lower first');
assert.equal((await entry('A', day, Z, [m(0, 100.5, 99.5)], qs([]))).skip, 'no break');
assert.equal((await entry('A', day, Z, [m(5, 102, 100)], qs([[301, 101.2, 103]]))).skip, 'wide spread');
let e = await entry('A', day, Z, [m(0, 100.9, 100), m(1, 101.5, 100)], qs([[61, 100.5, 100.6], [70, 101.1, 101.2], [81, 101.4, 101.5]])); assert.equal(e.buy, 101.5); assert.equal(e.boughtAt, O + 81000);
assert.equal((await entry('A', day, Z, [m(0, 101.5, 98.5)], qs([[5, 98.8, 98.9], [20, 101.1, 101.2]]))).skip, 'lower first');
const x = { buy: 100, boughtAt: O + 1000 }, go = (bars, L) => follow('A', x, Z, bars, flat, qs(L)), end = (flat - O) / 1000 - 30;
let f = await go([m(1, 100.2, 97.9)], [[70, 97.95, 98]]); assert.deepEqual([f.plan.exit, f.plan.sell, f.hold.exit], ['stop', 97.95, 'stop']);
f = await go([m(1, 101.2, 100), m(5, 100.5, 100)], [[70, 101.05, 101.1], [310, 100.15, 100.2], [end, 104, 104.1]]); assert.deepEqual([f.plan.exit, f.plan.usd, f.sell1.exit, f.sell1.usd, f.hold.exit, f.hold.usd], ['even', usdOf(100, 100.15), 'target1', 8.5, 'close', 38]);
f = await go([m(1, 101.2, 100), m(5, 105.5, 104)], [[70, 101.05, 101.1], [310, 105.1, 105.2], [end, 103, 103.1]]); assert.deepEqual([f.plan.exit, f.plan.usd, f.hold.usd], ['target5', 49, 28]);
const api = { bars: async (s, o) => (o.timeframe === '5Min' ? { AAA: B } : { AAA: [m(0, 102, 100)] }), quotes: async (s, a, b) => qs([[5, 100.5, 100.6], [20, 100.55, 100.65], [end, 103, 103.1]])(s, Date.parse(a), Date.parse(b)) };
const r = await squeezeDay(day, ['AAA'], () => d, api); assert.equal(r.recs.length, 1); assert.equal(r.recs[0].plan.exit, 'close'); assert.equal(r.recs[0].plan.usd, usdOf(100.65, 103)); assert.equal(total([r]).n, 1);
assert.ok(!/notify/.test(['engine/squeeze.js', 'tools/squeeze.mjs'].map((p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8')).join(''))); // never alerts
console.log('squeeze checks passed');
