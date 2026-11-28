import assert from 'node:assert/strict';
import { scaleSim, scaleArms } from '../engine/scaleout.js';
import { simulate } from '../engine/simulate.js';

let pass = 0;
const t = (name, fn) => { fn(); pass++; console.log('PASS', name); };
const t0 = Date.parse('2026-11-20T15:00:00Z');
const bar = (k, o, h, l, c) => ({ t: new Date(t0 + k * 60000).toISOString(), o, h, l, c, v: 1000 });
const flatMs = t0 + 300 * 60000;
const E = 10, R = 0.5, stop = 9.5;
const mkPlan = (T) => ({ entry: E, stop, R, exit: 'scale', targets: T.map((price) => ({ price })) });

t('same result as simulate() for the current plan on 300 random paths', () => {
  let seed = 7; const rnd = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
  for (let n = 0; n < 300; n++) {
    const bars = []; let p = E;
    for (let k = 0; k < 120; k++) { const o = p, d = (rnd() - 0.48) * 0.35, c = o + d, h = Math.max(o, c) + rnd() * 0.15, l = Math.min(o, c) - rnd() * 0.15; bars.push(bar(k, +o.toFixed(3), +h.toFixed(3), +l.toFixed(3), +c.toFixed(3))); p = c; }
    const T = [10.8, 11.2, 11.8], plan = { ...mkPlan(T), exit: 'scale' };
    const a = simulate(bars, t0, plan, { flatMs, timeStopMin: 60 }).r;
    const b = scaleSim(bars, t0, E, stop, R, T, [0.5, 0, 0.5], { flatMs, timeStopMin: 60 });
    assert.ok(Math.abs(a - b) < 0.006, `path ${n}: simulate ${a} vs scaleSim ${b}`);
  }
});
t('near target sells a third early and protects the rest: reversal after +1R ends above -1R', () => {
  const bars = [bar(0, 10, 10.1, 9.95, 10.05), bar(1, 10.05, 10.6, 10.0, 10.55), bar(2, 10.55, 10.6, 9.4, 9.5), bar(3, 9.5, 9.6, 9.4, 9.5)];
  const r = scaleArms(bars, t0, mkPlan([11, 11.5, 12]), flatMs, 60);
  assert.ok(r[0] === -1); // current plan: no target reached, stopped
  assert.ok(r[1] > -1 && r[1] < 0.5, `A1 ${r[1]}`); // third sold at 1R, stop to entry, rest out at entry
  assert.equal(r[1], +(1 / 3).toFixed(3));
});
t('strong run: far targets are kept for the runner', () => {
  const bars = [bar(0, 10, 10.1, 9.95, 10.05), bar(1, 10.05, 10.6, 10.0, 10.55), bar(2, 10.55, 11.1, 10.5, 11.05), bar(3, 11.05, 11.6, 11.0, 11.55), bar(4, 11.55, 12.1, 11.5, 12.0)];
  const r = scaleArms(bars, t0, mkPlan([11, 11.5, 12]), flatMs, 60);
  assert.equal(r[0], 3); // half at 2R, half at 4R
  assert.equal(r[1], +((1 / 3) * 1 + (1 / 3) * 2 + (1 / 3) * 4).toFixed(3));
});
t('near target not below old T1 falls back to the current plan; full plans return null', () => {
  const bars = [bar(0, 10, 10.1, 9.95, 10.05), bar(1, 10.05, 10.2, 9.5, 9.5)];
  const r = scaleArms(bars, t0, mkPlan([10.55, 11, 11.5]), flatMs, 60);
  assert.equal(r[1], r[0]); assert.equal(r[4], r[0]);
  assert.equal(scaleArms(bars, t0, { ...mkPlan([11, 11.5, 12]), exit: 'full' }, flatMs, 60), null);
});
t('time stop before the first target is the same as the current plan', () => {
  const bars = []; for (let k = 0; k < 70; k++) bars.push(bar(k, 10.05, 10.1, 10.0, 10.05));
  const r = scaleArms(bars, t0, mkPlan([11, 11.5, 12]), flatMs, 60);
  assert.ok(r.every((x) => x === r[0]));
});
console.log(pass, 'PASS');
