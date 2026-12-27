import assert from 'node:assert/strict';
import { simulate } from '../engine/simulate.js';
import { scaleSim } from '../engine/scaleout.js';
import { Recs } from '../engine/recs.js';
import { DEFAULTS } from '../engine/config.js';

let pass = 0;
const t = (name, fn) => { fn(); pass++; console.log('PASS', name); };
const t0 = Date.parse('2026-11-20T15:00:00Z');
const bar = (k, o, h, l, c) => ({ t: new Date(t0 + k * 60000).toISOString(), o, h, l, c, v: 1000 });
const flatMs = t0 + 300 * 60000;
const E = 10, R = 0.5, stop = 9.5, T = [11, 11.5, 12], NEAR = E + 1.25 * R;
const plan = (near) => ({ entry: E, stop, R, exit: 'scale', targets: T.map((price) => ({ price })), ...(near ? { near: { price: NEAR } } : {}) });

t('simulate with a near target equals the lab ladder A3 on 300 random paths', () => {
  let seed = 11; const rnd = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
  for (let n = 0; n < 300; n++) {
    const bars = []; let p = E;
    for (let k = 0; k < 120; k++) { const o = p, d = (rnd() - 0.48) * 0.35, c = o + d, h = Math.max(o, c) + rnd() * 0.15, l = Math.min(o, c) - rnd() * 0.15; bars.push(bar(k, +o.toFixed(3), +h.toFixed(3), +l.toFixed(3), +c.toFixed(3))); p = c; }
    const a = simulate(bars, t0, plan(true), { flatMs, timeStopMin: 60 }).r;
    const b = scaleSim(bars, t0, E, stop, R, [NEAR, T[0], T[1], T[2]], [1 / 3, 1 / 3, 0, 1 / 3], { flatMs, timeStopMin: 60 });
    assert.ok(Math.abs(a - b) < 0.006, `path ${n}: simulate ${a} vs ladder ${b}`);
  }
});
t('plans without a near target behave as before', () => {
  const bars = [bar(0, 10, 10.1, 9.95, 10.05), bar(1, 10.05, 11.05, 10.0, 11.0), bar(2, 11.0, 11.1, 9.9, 10.0)];
  const r = simulate(bars, t0, plan(false), { flatMs, timeStopMin: 60 });
  assert.equal(r.t1, true); assert.equal(r.tn, undefined === r.tn ? undefined : false);
  assert.equal(r.r, 1); // half at 2R, stopped at break-even for the other half
});
t('near target hit then reversal: a third is banked, the rest leaves at break-even', () => {
  const bars = [bar(0, 10, 10.1, 9.95, 10.05), bar(1, 10.05, 10.7, 10.0, 10.65), bar(2, 10.65, 10.7, 9.9, 10.0)];
  const r = simulate(bars, t0, plan(true), { flatMs, timeStopMin: 60 });
  assert.equal(r.reason, 'be'); assert.equal(r.r, +((1 / 3) * 1.25).toFixed(2));
});

// Recs: guard rules and the live ladder
const mkRecs = (cfg = {}) => { const r = new Recs({ cfg: { ...DEFAULTS, ...cfg }, day: '2026-11-20', onEvent: () => {} }); r.col.flush = () => {}; return r; };
const mkRec = (id, sector, status, exitReason, closedAt, setup = 'VWAP') => ({ id, sym: id, sector, status, exitReason, closedAt, setup, counted: true, ...(status === 'closed' ? { result: { net: /الوقف/.test(exitReason) ? -5 : 5, r: 0 } } : {}) });
t('guard: paused setups are blocked', () => {
  const r = mkRecs(); for (const s of ['ORB5', 'PDH', 'FLAG']) assert.ok(r.guard('AAA', {}, s, 'XLK').includes('paused'), s);
  assert.ok(r.guard('AAA', {}, 'ORB15', 'XLK').includes('paused')); assert.ok(!r.guard('AAA', {}, 'DROP12', 'XLK').includes('paused'));
});
t('guard: at most 3 recommendations per sector per day', () => {
  const r = mkRecs(); for (let i = 0; i < 3; i++) r.col.upsert(mkRec('S' + i, 'XLK', 'active'));
  assert.ok(r.guard('NEW', {}, 'VWAP', 'XLK').includes('sector'));
  assert.ok(!r.guard('NEW', {}, 'VWAP', 'XLF').includes('sector'));
});
t('guard: three stop-outs in a row stop new recommendations; a different exit resets the count', () => {
  const r = mkRecs();
  [1, 2, 3].forEach((i) => r.col.upsert(mkRec('A' + i, 'S' + i, 'closed', 'ضرب الوقف', i)));
  assert.ok(r.guard('NEW', {}, 'VWAP', 'XLE').includes('brake'));
  const r2 = mkRecs(); r2.col.upsert(mkRec('A1', 'S1', 'closed', 'ضرب الوقف', 1)); r2.col.upsert(mkRec('A2', 'S2', 'closed', 'وصل الهدف 3', 2)); r2.col.upsert(mkRec('A3', 'S3', 'closed', 'ضرب الوقف', 3)); r2.col.upsert(mkRec('A4', 'S4', 'closed', 'ضرب الوقف', 4));
  assert.ok(!r2.guard('NEW', {}, 'VWAP', 'XLE').includes('brake'));
});
t('live ladder: near target sells a third, stop to entry; target 1 moves the stop to the near price; accounting in thirds', () => {
  const r = mkRecs({ trail: { on: false } }); const p = { ...plan(true), sizing: { shares: 30, fees: 0 }, near: { price: NEAR } };
  const rec = { id: 'X', sym: 'X', plan: p, status: 'active', stopNow: stop, tn: false, t1: false, t2: false, t3: false, maxP: E, minP: E, last: E, firedAt: t0, timeline: [], counted: true };
  r.col.upsert(rec);
  r.onPrice('X', NEAR, t0 + 60000); assert.equal(rec.tn, true); assert.equal(rec.stopNow, E);
  r.onPrice('X', 11, t0 + 120000); assert.equal(rec.t1, true); assert.equal(rec.stopNow, NEAR);
  r.onPrice('X', NEAR - 0.01, t0 + 180000);
  assert.equal(rec.status, 'closed');
  // 10 shares at +0.625, 10 at +1.0, 10 at +0.625 (exit at the stop price)
  assert.equal(rec.result.net, +(10 * 0.625 + 10 * 1 + 10 * 0.625).toFixed(2));
});
t('live ladder: reversal after the near target ends at break-even, labelled as such', () => {
  const r = mkRecs({ trail: { on: false } }); const p = { ...plan(true), sizing: { shares: 30, fees: 0 } };
  const rec = { id: 'Y', sym: 'Y', plan: p, status: 'active', stopNow: stop, tn: false, t1: false, t2: false, t3: false, maxP: E, minP: E, last: E, firedAt: t0, timeline: [], counted: true };
  r.col.upsert(rec);
  r.onPrice('Y', NEAR + 0.01, t0 + 60000); r.onPrice('Y', E, t0 + 120000);
  assert.equal(rec.exitReason, 'وقف على التعادل'); assert.equal(rec.result.net, +(10 * 0.625).toFixed(2));
});
console.log(pass, 'PASS');
