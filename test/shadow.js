// Shadow (composite setup B) rules: support distance, the B filter, trailing exit, peak before the stop, summary, verdict.
import assert from 'node:assert/strict';
import { RULES, support4h, supportDistPct, passB, trailExit, peakBeforeStop, usd, summarize, verdict, realisticEntry, planFrom, iexShares, scaleDaily, pctExit, usdPct, exitPlan } from '../engine/shadow/rules.js';

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('PASS', name); };

// hourly bars of earlier sessions: 4H lows built from groups of four
const hb = (lows, day = '2026-12-10') => lows.flatMap((l, i) => [0, 1, 2, 3].map((k) => ({ t: `${day}T${String(10 + k).padStart(2, '0')}:00:00Z`, l: k === 0 ? l : l + 1, c: l + 1 })));

ok('rules are frozen', () => {
  assert.equal(RULES.minPrice, 40); assert.equal(RULES.minSupportDistPct, 10); assert.equal(RULES.minAtrPct, 2);
  assert.equal(RULES.primary, 'step'); assert.deepEqual(RULES.exit.targetsPct, [0.5, 1, 1.5]); assert.equal(RULES.exit.stopPct, 1.5); assert.equal(RULES.exit.size, 1000);
  assert.throws(() => { 'use strict'; RULES.minPrice = 1; });
});

ok('support is the highest 4H swing low below the price', () => {
  // 4H lows: 50 48 45 47 49 46 44 47 50 -> swing lows 45 and 44; both below 60, highest is 45
  const h = hb([50, 48, 45, 47, 49, 46, 44, 47, 50]);
  assert.equal(support4h(h, '2026-12-18', 60), 45);
  assert.equal(supportDistPct(h, '2026-12-18', 60), 25);
  // bars on or after the day are ignored
  assert.equal(support4h(hb([50, 48, 45, 47, 49], '2026-12-18'), '2026-12-18', 60), null);
  // no swing low below the price
  assert.equal(supportDistPct(h, '2026-12-18', 40), null);
});

ok('B needs type, no structural fail, price, support distance and ATR', () => {
  const row = { ty: 'EMAX', fails: [], e: 50, a5: 1.2 };
  assert.deepEqual(passB(row, 12).why, []);
  assert.equal(passB(row, 12).ok, true);
  assert.deepEqual(passB({ ...row, ty: 'VWAP' }, 12).why, ['type']);
  assert.deepEqual(passB({ ...row, fails: ['spread'] }, 12).why, ['fails']);
  assert.deepEqual(passB({ ...row, e: 39.9, a5: 1 }, 12).why, ['price']);
  assert.deepEqual(passB(row, 9.9).why, ['support']);
  assert.deepEqual(passB(row, null).why, ['support']);
  assert.deepEqual(passB({ ...row, a5: 0.9 }, 12).why, ['atr']);
});

const T0 = Date.parse('2026-12-18T15:00:00Z');
const bar = (k, o, h, l, c) => ({ t: new Date(T0 + k * 60000).toISOString(), o, h, l, c });
const FLAT = T0 + 100 * 60000;

ok('trailing exit: plan stop until +2R, then keeps 80% of the best gain', () => {
  // entry 100, stop 99 (R=1). Rises to 103 (+3R) -> stop 102.4, then falls through it
  const bars = [bar(0, 100, 100.5, 99.8, 100.4), bar(1, 100.4, 103, 100.3, 102.9), bar(2, 102.9, 102.95, 102.0, 102.1)];
  assert.equal(+trailExit(bars, T0, 100, 99, FLAT).toFixed(2), 2.4);
  // never reaches +2R and hits the plan stop
  assert.equal(trailExit([bar(0, 100, 101, 99.5, 100), bar(1, 100, 100.2, 98.5, 99)], T0, 100, 99, FLAT), -1);
  // flat time: exit at the open of the flat bar
  assert.equal(trailExit([bar(0, 100, 100.6, 99.9, 100.5), { ...bar(100, 100.7, 101, 100.5, 100.8) }], T0, 100, 99, FLAT).toFixed(1), '0.7');
});

ok('peak before the stop ignores the high of the bar that touches the stop', () => {
  const bars = [bar(0, 100, 100.8, 99.6, 100.5), bar(1, 100.5, 102, 98.9, 99)];
  assert.deepEqual(peakBeforeStop(bars, T0, 100, 99, FLAT), { peakR: 0.8, stopped: true });
  assert.deepEqual(peakBeforeStop([bar(0, 100, 101.2, 99.6, 101)], T0, 100, 99, FLAT), { peakR: 1.2, stopped: false });
});

ok('dollars: shares x R x r - shares x spread - 2', () => {
  const t = { e: 50, R: 1, sp: 0.02 };
  assert.equal(usd(t, 1), 20 - 0.4 - 2);
  assert.equal(usd(t, -1, 10000), -200 - 4 - 2);
});

ok('percent exit: thirds at +0.5/+1/+1.5%, stop -1.5%, rest at the flat time', () => {
  // entry 100: targets 100.5 / 101 / 101.5, stop 98.5
  const all3 = [bar(0, 100, 100.6, 99.9, 100.5), bar(1, 100.5, 101.2, 100.4, 101.1), bar(2, 101.1, 101.6, 101, 101.5)];
  assert.deepEqual(pctExit(all3, T0, 100, FLAT), { pct: 1, legs: ['t1', 't2', 't3'], hit: 3, closes: 3, stopped: false });
  // first target, then the stop takes the other two thirds
  const x = pctExit([bar(0, 100, 100.6, 99.9, 100.2), bar(1, 100.2, 100.3, 98.4, 98.6)], T0, 100, FLAT);
  assert.deepEqual(x.legs, ['t1', 'stop', 'stop']); assert.equal(x.hit, 1); assert.equal(x.closes, 2); assert.equal(x.pct, +((0.5 - 1.5 - 1.5) / 3).toFixed(3));
  // a bar touching the stop and a target counts as stopped first
  assert.deepEqual(pctExit([bar(0, 100, 100.7, 98.4, 99)], T0, 100, FLAT).legs, ['stop', 'stop', 'stop']);
  // gap under the stop: filled at the open
  assert.equal(pctExit([bar(0, 100, 100.2, 99.8, 100), bar(1, 98, 98.2, 97.9, 98)], T0, 100, FLAT).pct, -2);
  // nothing hit: all at the flat bar's open
  assert.deepEqual(pctExit([bar(0, 100, 100.3, 99.5, 100.1), bar(100, 100.2, 100.3, 100.1, 100.2)], T0, 100, FLAT), { pct: 0.2, legs: ['time', 'time', 'time'], hit: 0, closes: 1, stopped: false });
});

ok('percent exit dollars: 1000 USD, spread once, 1 USD to open and 1 USD per closing order', () => {
  assert.equal(usdPct(100, 0.02, { pct: 1, closes: 3 }), 5.8);
  assert.equal(usdPct(50, 0, { pct: -1.5, closes: 1 }), -15 - 2);
});

ok('summary and verdict', () => {
  const mk = (day, et, pct, hit, stopped, closes = 1) => ({ day, et, e: 100, sp: 0, x: { pct, hit, stopped, closes, r1: hit >= 1, stop1: hit === 0 && stopped } });
  const tr = [mk('d1', 10, 1, 3, false, 3), mk('d1', 11, -1.5, 0, true), mk('d2', 10, -0.833, 1, true, 2)];
  const s = summarize(tr);
  assert.equal(s.n, 3); assert.equal(s.days, 2);
  assert.equal(s.t1First, 0.67); assert.equal(s.t3, 0.33); assert.equal(s.stopBeforeT1, 0.33);
  assert.equal(s.net, +((10 - 4) + (-15 - 2) + (-8.33 - 3)).toFixed(2));
  assert.equal(s.firstOfDay.n, 2);
  assert.equal(verdict(s).state, 'collecting'); assert.equal(verdict(s).need, 17);
  const many = Array.from({ length: 20 }, (_, i) => mk(`d${i}`, 10, i < 16 ? 1 : -1.5, i < 16 ? 3 : 0, i >= 16, i < 16 ? 3 : 1));
  assert.equal(verdict(summarize(many)).state, 'pass');
  const bad = Array.from({ length: 20 }, (_, i) => mk(`d${i}`, 10, i < 8 ? 1 : -1.5, i < 8 ? 3 : 0, i >= 8, i < 8 ? 3 : 1));
  assert.equal(verdict(summarize(bad)).state, 'fail');
});

ok('as if real: enter at the seen price up to max buy, skip when chased or under the stop', () => {
  const plan = { entry: 50, stop: 49, R: 1, targets: [{ price: 51.6 }] };
  assert.deepEqual(realisticEntry(plan, 50.1), { entered: true, entry: 50.1, maxBuy: 50.2 });
  assert.equal(realisticEntry(plan, 50.3).why, 'chase');
  assert.equal(realisticEntry(plan, 48.9).why, 'stopped');
  assert.equal(realisticEntry(plan, null).why, 'noprice');
  const p2 = planFrom(plan, 50.1);
  assert.equal(p2.R, 1.1); assert.equal(p2.stop, 49); assert.equal(p2.targets[0].price, 51.6);
});

ok('IEX volume share scales the daily volume (index ETFs untouched)', () => {
  const u = { symbols: [{ s: 'A', avgVol: 1000, avgIexVol: 30 }, { s: 'B', avgVol: 1000, avgIexVol: 50 }, { s: 'C', avgVol: 1000 }] };
  const sh = iexShares(u);
  assert.equal(sh.of('A'), 0.03); assert.equal(sh.of('C'), sh.median);
  const d = scaleDaily({ A: [{ v: 1000, c: 1 }], SPY: [{ v: 1000, c: 1 }] }, sh.of, new Set(['SPY']));
  assert.equal(d.A[0].v, 30); assert.equal(d.SPY[0].v, 1000); assert.equal(d.A[0].c, 1);
});

ok('one full exit at +1.5% with a given stop price', () => {
  assert.deepEqual(exitPlan([bar(0, 100, 101.6, 99, 101.5)], T0, 100, 97.5, [1.5], FLAT), { pct: 1.5, legs: ['t1'], hit: 1, closes: 1, stopped: false });
  assert.equal(exitPlan([bar(0, 100, 101, 97.4, 98)], T0, 100, 97.5, [1.5], FLAT).pct, -2.5);
});

ok('managed exit in percent and 1R before the stop', async () => {
  const { mgmtX } = await import('../engine/shadow/rules.js');
  const x = mgmtX({ r: 1.5, t1: true, t2: false, t3: false, reason: 'trail' }, { entry: 50, R: 1 }, { peakR: 1.8, stopped: false });
  assert.deepEqual(x, { pct: 3, hit: 1, stopped: false, closes: 1, reason: 'trail', r1: true, stop1: false });
});

ok('stepped exit: thirds, break-even after target 1, stop to target 1 after target 2', async () => {
  const { stepExit } = await import('../engine/shadow/rules.js');
  // entry 100, stop 98, targets 102 / 104 / 106
  const T = [102, 104, 106];
  // T1 then back to entry: 1/3 at +2%, 2/3 at break-even
  let x = stepExit([bar(0, 100, 102.2, 99.5, 101.5), bar(1, 101.5, 101.6, 99.9, 100.2)], T0, 100, 98, T, FLAT);
  assert.deepEqual(x.legs, ['t1', 'be', 'be']); assert.equal(x.pct, +(2 / 3).toFixed(3)); assert.equal(x.closes, 2); assert.equal(x.stopped, false);
  // T1, T2, then down to T1: 2% + 4% + 2%
  x = stepExit([bar(0, 100, 102.5, 99.8, 102.2), bar(1, 102.2, 104.3, 102.1, 104), bar(2, 104, 104.1, 101.9, 102)], T0, 100, 98, T, FLAT);
  assert.deepEqual(x.legs, ['t1', 't2', 'lock']); assert.equal(x.pct, 2.667);
  // straight to the stop
  x = stepExit([bar(0, 100, 101, 97.5, 98)], T0, 100, 98, T, FLAT);
  assert.deepEqual(x.legs, ['stop', 'stop', 'stop']); assert.equal(x.pct, -2); assert.equal(x.stopped, true);
});

console.log(`${n} shadow tests`);
