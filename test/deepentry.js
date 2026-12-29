import { firstTouch, deepFill, deepSale, deepUsd, deepDay, deepView, DEEP } from '../engine/deepentry.js';
let ok = 0;
const t = (c, m) => { if (!c) { console.error('FAIL', m); process.exit(1); } ok++; console.log('PASS', m); };
const T0 = Date.parse('2026-12-28T15:00:00Z'), iso = (s) => new Date(T0 + s * 1000).toISOString(), flat = T0 + 355 * 60000;
const bar = (m, o, h, l, c) => ({ t: iso(m * 60), o, h, l, c }), q = (s, bp, ap) => ({ t: iso(s), bp, ap });
const near = (a, b) => Math.abs(a - b) < 0.011;

t(firstTouch([bar(-1, 100, 100, 90, 95), bar(1, 100, 100, 93, 94), bar(2, 94, 94, 91.9, 92)], T0, 92, flat) === T0 + 120000, 'first minute at the line after the signal; earlier lows do not count');
t(firstTouch([bar(0, 100, 100, 92.5, 93)], T0, 92, flat) === null && firstTouch(null, T0, 92, flat) === null, 'never at the line');
t(firstTouch([bar(320, 93, 93, 91, 92)], T0, 92, flat) === null, 'too close to the end of the session');
const calm = Array.from({ length: 30 }, (_, i) => q(i - 30, 92.1, 92.3)); // 0.22%
let f = deepFill([...calm, q(5, 91.9, 92.1), q(9, 91.8, 91.95), q(38, 92.1, 92.25)], T0, 92);
t(f.status === 'bought' && f.buy === 92 && f.at === T0 + 9000, 'bought at the line in the second the ask gets there, not when a trade prints there');
t(f.late === 92.25, 'half a minute later: the ask of that moment');
f = deepFill([...calm, q(9, 91.8, 91.95), q(30, 92.6, 92.8)], T0, 92);
t(f.status === 'bought' && f.late === null, 'more than 0.5% above the line by then: the person skips it');
f = deepFill([...Array.from({ length: 30 }, (_, i) => q(i - 30, 91.5, 92.5)), q(9, 91, 91.9)], T0, 92);
t(f.status === 'wide' && f.spread > 1, 'a wide spread is not bought');
f = deepFill([...calm, q(9, 91.9, 92.05)], T0, 92);
t(f.status === 'missed', 'the ask never reaches the line');
t(deepFill([], T0, 92).status === 'missed' && deepFill([q(1, 0, 91), q(2, 92, 91)], T0, 92).status === 'missed', 'no usable quotes: no trade');
t(near(deepSale([bar(10, 92, 92, 92, 92), bar(354, 95, 95, 95, 95), bar(355, 96, 99, 96, 98)], T0, flat, 0.2), 96 * 0.999), 'sold at the bid of the first price at the flat time');
t(near(deepSale([bar(10, 92, 92, 92, 92), bar(300, 95, 95, 95, 94)], T0, flat, 0.2), 94 * 0.999) && deepSale([], T0, flat, 0.2) === null, 'no trade at the flat time: the last one before it');
t(near(deepUsd(96, 92), 1000 * (96 / 92 - 1) - 2) && deepUsd(null, 92) === null, 'net of the fee on 1000$');

const sig = (sym, setup, m, entry) => ({ sym, setup, firedAt: T0 + m * 60000, firedNy: '10:00', plan: { entry } });
const api = { asked: [], quotes: async (s) => { api.asked.push(s); if (s === 'ERR') throw new Error('x'); return [...calm, q(65, 91.8, 91.95), q(90, 91.9, 92.1)]; } };
const down = [bar(0, 100, 100, 99, 99), bar(1, 95, 95, 91.9, 92), bar(355, 96, 96, 96, 96)];
const d = await deepDay('2026-12-28', [sig('AAA', 'EMAX', 0, 100), sig('AAA', 'ORB15', 0.5, 99), sig('BBB', 'DIP', 0, 100), sig('CCC', 'ORB15', 0, 100), sig('ERR', 'ORB15', 0, 100)], { AAA: down, BBB: down, CCC: [bar(0, 100, 100, 99, 99)], ERR: down }, flat, api);
t(d.signals === 3 && d.rows.length === 2, 'ORB15 and EMAX only, one order per stock, rows only for those that reached the line');
t(api.asked.join() === 'AAA,ERR', 'quotes are read only for those');
t(d.rows[0].status === 'bought' && near(d.rows[0].usd, 1000 * (d.rows[0].sell / 92 - 1) - 2) && d.rows[0].usdLate < d.rows[0].usd, 'both results are recorded');
t(d.rows[1].status === 'error', 'a failed read is marked, not guessed');
const two = await deepDay('2026-12-28', [sig('AAA', 'ORB15', 0, 90), sig('AAA', 'EMAX', 0.2, 100)], { AAA: down }, flat, api);
t(two.signals === 1 && two.rows.length === 1 && two.rows[0].signal === 100, 'a later, higher signal can be the one that is reached');
const v = deepView((rel) => (rel.includes('12-28') ? d : null), ['2026-12-24', '2026-12-28']);
t(v.days === 1 && v.signals === 3 && v.order.n === 1 && v.late.n === 1 && v.rows.length === 2, 'totals for the app');
t(DEEP.drop === 8 && DEEP.maxSpread === 0.40, 'the measured rule');
console.log(`${ok} deep-entry checks passed`);
