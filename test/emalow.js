import { RULE, sessions, signals, plan, follow, flowOf, summary } from '../engine/emalow.js';
let ok = 0;
const t = (c, m) => { if (!c) { console.error('FAIL', m); process.exit(1); } ok++; console.log('PASS', m); };
const near = (a, b, e = 0.011) => Math.abs(a - b) < e, T0 = Date.parse('2026-12-28T14:30:00Z'), iso = (m) => new Date(T0 + m * 60000).toISOString();

// five-minute bars → sessions
const S0 = sessions([{ t: iso(0), o: 10, h: 11, l: 9, c: 10.5, v: 5 }, ...[1, 2, 3, 6].map((k) => ({ t: iso(k * 5), o: 10, h: 10, l: 10, c: 10 + k, v: 1 })), { t: iso(-5), o: 1, h: 1, l: 1, c: 1, v: 9 }], () => T0);
t(S0['2026-12-28'].c.length === 78 && S0['2026-12-28'].c[5] === 13 && S0['2026-12-28'].v[5] === 0 && S0['2026-12-28'].o[0] === 10, 'pre-market is left out and an empty slot keeps the last price');

// a stock that sells off after 10:00 and turns; the others stay flat
const flat = (p, v = 100, w = 0.02) => ({ o: Array(78).fill(p), h: Array(78).fill(p * (1 + w)), l: Array(78).fill(p * (1 - w)), c: Array(78).fill(p), v: Array(78).fill(v) });
const shape = (turn, vol = 100, down = 0.06) => { const x = { o: [], h: [], l: [], c: [], v: [] }; let p = 100; for (let b = 0; b < 78; b++) { const o = p; if (b >= 8 && b < turn) p = 100 * (1 - (down * (b - 7)) / (turn - 8)); else if (b >= turn) p *= 1.004; x.o.push(o); x.c.push(p); x.h.push(Math.max(o, p)); x.l.push(Math.min(o, p)); x.v.push(vol); } return x; };
const days = Array.from({ length: 20 }, (_, i) => `2026-12-${String(i + 1).padStart(2, '0')}`), D = '2026-12-28', hist = (w) => Object.fromEntries(days.map((d) => [d, flat(100, 100, w)]));
const mk = (turn, vol, down) => ({ ...hist(0.02), [D]: shape(turn, vol, down) }), quiet = { ...hist(0.02), [D]: flat(100) };
let z = signals({ AAA: mk(20), QQQ: quiet }, D, () => 'choppy');
t(z.length === 1 && z[0].sym === 'AAA' && z[0].bar > 20 && z[0].taken && z[0].fall < -4 && z[0].lowBar === 20, 'choppy: the cross after a low made past 10:00 is one signal');
t(signals({ AAA: mk(20) }, D, () => 'trendDown').length === 0 && signals({ AAA: mk(20) }, D, () => null).length === 0, 'no trade in a down market or without a known state');
t(signals({ AAA: mk(20, 100, 0.03) }, D, () => 'choppy').length === 0, 'a fall under 4% is not enough');
t(signals({ AAA: { ...hist(0.005), [D]: shape(20) } }, D, () => 'choppy').length === 0, 'a stock that usually moves under 2% is left out');
t(signals({ AAA: mk(20) }, D, () => 'choppy', RULE, z[0].bar - 1).length === 0 && signals({ AAA: mk(20) }, D, () => 'choppy', RULE, z[0].bar).length === 1, 'nothing is known before the bar closes');
t(signals({ AAA: mk(20, 200) }, D, () => 'trendUp').length === 0, 'up market: not before noon');
const late = (v) => signals({ AAA: mk(40, v), QQQ: quiet }, D, () => 'trendUp');
t(late(200).length === 0, 'up market: a stock weaker than the group is left out');
const strong = { ...hist(0.02), [D]: (() => { const x = shape(40, 200); for (const k of ['o', 'h', 'l', 'c']) x[k] = x[k].map((p) => p * 1.12); return x; })() }, weak = { ...strong, [D]: { ...strong[D], v: Array(78).fill(120) } };
let u = signals({ AAA: strong, QQQ: quiet }, D, () => 'trendUp');
t(u.length === 1 && u[0].bar >= 29 && u[0].rel > 0 && u[0].vol === 2, 'up market: after noon, stronger than the group, twice the volume');
t(signals({ AAA: weak, QQQ: quiet }, D, () => 'trendUp').length === 0, 'up market: 1.2 times the volume is not enough');
z = signals({ A: mk(20), B: mk(20, 100, 0.07), C: mk(20, 100, 0.08) }, D, () => 'choppy');
t(z.length === 3 && z.filter((x) => x.taken).length === 2 && z.every((x, i) => !i || x.bar >= z[i - 1].bar), 'the first two of the day are the trades, the third is only recorded');

// stops and targets
let p = plan({ state: 'choppy', low: 99 }, 100);
t(near(p.stop, 98.901, 0.002) && p.target === null, 'choppy: just under the low, no target');
t(plan({ state: 'choppy', low: 90 }, 100).stop === 97 && plan({ state: 'choppy', low: 99.99 }, 100).stop === 99.6, 'never further than 3% or closer than 0.4%');
t(plan({ state: 'trendUp', low: 99 }, 100).stop === 98.5 && plan({ state: 'range', low: 99 }, 100).target === 103, 'up: 1.5%; side: target 3%');

// after the purchase
const bar = (m, o, h, l, c) => ({ t: iso(m), o, h, l, c }), end = T0 + 385 * 60000; p = { buy: 100, stop: 99, target: 103 };
let r = follow([bar(1, 100, 100.4, 99.9, 100.2), bar(2, 100.2, 101.2, 100, 101), bar(3, 101, 101, 98.5, 98.8), bar(4, 99, 102, 98, 101.8)], T0, p, 0.02, end);
t(r.why === 'stop' && r.sell === 99 && r.usd === -12 && r.up === 1.2 && r.later === 2 && r.min === 3, 'rose 1.2%, hit the stop, then came back 2%');
r = follow([bar(1, 100, 100, 99.8, 99.9), bar(2, 98.5, 98.7, 98, 98.2)], T0, p, 0.02, end);
t(r.why === 'stop' && near(r.sell, 98.48) && r.up === 0, 'opened under the stop: sold at that price');
r = follow([bar(1, 100, 103.5, 99.5, 103), bar(2, 103, 103.1, 102, 102.5)], T0, p, 0.02, end);
t(r.why === 'target' && r.min === 2 && r.usd === 28, 'the first minute cannot reach the target, the next one can');
r = follow([bar(1, 100, 104, 98.9, 103), bar(2, 103, 104, 102, 103)], T0, p, 0.02, end);
t(r.why === 'stop', 'a minute with both counts as the stop');
r = follow([bar(1, 100, 100.5, 99.5, 100.2), bar(385, 101, 101, 101, 101)], T0, { ...p, target: null }, 0.02, end);
t(r.why === 'time' && r.sell === 100.98 && near(r.usd, 7.8), 'sold before the close at the bid');
t(follow([], T0, p, 0, end) === null, 'no bars, no result');

// real pressure
const q = [{ t: iso(0), bp: 99.9, ap: 100.1 }], tr = (m, pr, s, c) => ({ t: iso(m), p: pr, s, c });
let f = flowOf([tr(1, 100.1, 300), tr(2, 99.9, 100), tr(3, 100, 100), tr(3.5, 100.1, 999, ['Z'])], q);
t(f.n === 3 && near(f.buy, 80, 0.1) && f.big === 100, 'at the ask a buyer, at the bid a seller, inside the spread by the last move; late prints are left out');
t(flowOf([], q).buy === null, 'no trades, no pressure');

const row = (x) => ({ taken: true, status: 'closed', ny: '10:30', state: 'choppy', flow: { buy: 60 }, up: 0, later: null, why: 'time', usd: 5, ...x });
const s = summary([{ day: D, rows: [row({}), row({ why: 'stop', usd: -12, up: 0.1, later: 2 }), row({ why: 'stop', usd: -12, up: 0.8, later: 0, flow: { buy: 40 }, state: 'range' }), row({ taken: false, usd: 99 }), row({ status: 'no quotes', usd: undefined })] }]);
t(s.total.n === 3 && s.total.wins === 1 && s.total.usd === -19 && s.states.choppy.n === 2 && s.states.range.usd === -12, 'only the trades taken and closed are counted, by state');
t(s.stops.n === 2 && s.stops.straight === 1 && s.stops.rose === 1 && s.stops.came === 1 && s.buyers.n === 2 && s.sellers.n === 1 && s.signals === 5, 'how the losers lost, and the real pressure');
console.log(`emalow ok (${ok})`);
