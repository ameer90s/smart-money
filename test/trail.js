// Trailing stop for scale-out plans, daily loss limit in R, calibration bins, live weight in the probability model.
import assert from 'node:assert/strict';
import { simulate, trailDist } from '../engine/simulate.js';
import { Recs } from '../engine/recs.js';
import { DEFAULTS } from '../engine/config.js';
import * as model from '../engine/model.js';

let pass = 0;
const t = (name, fn) => { fn(); pass++; console.log('PASS', name); };
const t0 = Date.parse('2026-11-20T15:00:00Z');
const bar = (k, o, h, l, c) => ({ t: new Date(t0 + k * 60000).toISOString(), o, h, l, c, v: 1000 });
const flatMs = t0 + 300 * 60000;
const E = 10, R = 0.5, T = [11, 11.5, 12];
const plan = { entry: E, stop: 9.5, R, atr5: 0.5, exit: 'scale', targets: T.map((price) => ({ price })), near: { price: E + 1.25 * R } };
const TR = { on: true, afterR: 1, atrK: 1, minR: 0.5, maxR: 1.5 };

t('trailDist follows the ATR and is clamped to 0.5R..1.5R', () => {
  assert.equal(trailDist({ R: 0.5, atr5: 0.5 }, TR), 0.5);
  assert.equal(trailDist({ R: 0.5, atr5: 0.1 }, TR), 0.25);
  assert.equal(trailDist({ R: 0.5, atr5: 2 }, TR), 0.75);
});
t('a move to 1.6R then a fall: the trailing stop banks more than break-even', () => {
  const bars = [bar(0, 10, 10.1, 9.95, 10.05), bar(1, 10.05, 10.8, 10.0, 10.75), bar(2, 10.75, 10.8, 9.9, 10.0)];
  const off = simulate(bars, t0, plan, { flatMs, timeStopMin: 60 });
  const on = simulate(bars, t0, plan, { flatMs, timeStopMin: 60, trail: TR });
  assert.equal(off.reason, 'be');
  assert.equal(on.reason, 'trail');
  assert.ok(on.r > off.r, `${on.r} > ${off.r}`);
  // stop = high 10.8 - 0.5 = 10.3 -> a third at 1.25R plus two thirds at 0.6R
  assert.equal(on.r, +((1 / 3) * 1.25 + (2 / 3) * 0.6).toFixed(2));
});
t('price that never reaches 1R is not affected by the trail', () => {
  const bars = [bar(0, 10, 10.4, 9.95, 10.3), bar(1, 10.3, 10.4, 9.4, 9.5)];
  const a = simulate(bars, t0, plan, { flatMs, timeStopMin: 60 }), b = simulate(bars, t0, plan, { flatMs, timeStopMin: 60, trail: TR });
  assert.deepEqual([a.r, a.reason], [b.r, b.reason]); assert.equal(b.reason, 'stop');
});
t('single-target (full) plans ignore the trail', () => {
  const full = { ...plan, exit: 'full', near: undefined };
  const bars = [bar(0, 10, 10.9, 9.95, 10.8), bar(1, 10.8, 10.85, 9.4, 9.5)];
  const a = simulate(bars, t0, full, { flatMs, timeStopMin: 60 }), b = simulate(bars, t0, full, { flatMs, timeStopMin: 60, trail: TR });
  assert.deepEqual([a.r, a.reason], [b.r, b.reason]);
});
t('config: trail on, daily loss in R', () => { assert.equal(DEFAULTS.trail.on, true); assert.equal(DEFAULTS.dailyLossStopR, 2); });

const mkRecs = (cfg = {}) => { const r = new Recs({ cfg: { ...DEFAULTS, ...cfg }, day: '2026-11-20', onEvent: () => {} }); r.col.flush = () => {}; return r; };
const closed = (id, net, r) => ({ id, sym: id, sector: 'X', status: 'closed', exitReason: 'ضرب الوقف', closedAt: 1, setup: 'VWAP', counted: true, result: { net, r } });
t('guard: one normal loss of $24 (-1R) no longer stops the day', () => {
  const recs = mkRecs(); recs.col.upsert(closed('A', -24, -1));
  assert.ok(!recs.guard('Z').includes('dailyLoss'));
});
t('guard: -2R stops the day, whatever the dollars', () => {
  const recs = mkRecs(); recs.col.upsert(closed('A', -10, -1)); recs.col.upsert(closed('B', -10, -1));
  assert.ok(recs.guard('Z').includes('dailyLoss'));
});
t('guard: dailyLossStopR 0 returns to the dollar limit', () => {
  const recs = mkRecs({ dailyLossStopR: 0 }); recs.col.upsert(closed('A', -24, -1));
  assert.ok(recs.guard('Z').includes('dailyLoss'));
});
t('live trade: stop follows the high after 1R and exits as a trailing stop', () => {
  const recs = mkRecs(); const rec = { id: 'T', sym: 'T', sector: 'X', status: 'active', counted: true, setup: 'VWAP', plan: { ...plan, sizing: { shares: 100, fees: 2 } }, stopNow: 9.5, maxP: 10, minP: 10, last: 10, firedAt: t0, timeline: [] };
  recs.col.upsert(rec);
  recs.onPrice('T', 10.8, t0 + 60000);
  assert.equal(rec.trailOn, true); assert.ok(rec.stopNow >= 10.3 - 1e-9, `${rec.stopNow}`);
  recs.onPrice('T', 10.2, t0 + 120000);
  assert.equal(rec.status, 'closed'); assert.equal(rec.exitReason, 'وقف متحرك');
  assert.ok(rec.result.net > 0);
});
t('calibration shows low-probability bins', () => {
  model.load().calib.length = 0; model.addCalib(0.25, true); model.addCalib(0.25, false); model.addCalib(0.05, false);
  const c = model.calibration(); assert.ok(c.find((b) => b.range === '20–30%' && b.n === 2 && b.hit === 0.5)); assert.ok(c.find((b) => b.range === '0–20%'));
});
t('live samples weigh more than replay samples', () => {
  const m = model.load(); m.samples.length = 0;
  for (let i = 0; i < 20; i++) model.addSample({ setup: 'ZZ', mfe: 0, src: 'replay', day: 'd' + i, sym: 'S' });
  const base = model.prob('ZZ', 1, {}).p;
  for (let i = 0; i < 5; i++) model.addSample({ setup: 'ZZ', mfe: 5, src: 'live', day: 'l' + i, sym: 'S' });
  const mixed = model.prob('ZZ', 1, {}).p;
  assert.ok(mixed > base + 0.1, `${mixed} vs ${base}`);
  m.samples.length = 0;
});
console.log(`${pass} tests`);
