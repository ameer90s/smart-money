// Spread gate: judged against the stop distance (R); percent of price is only an extreme guard.
import assert from 'node:assert/strict';
import { plan } from '../engine/planner.js';
import { DEFAULTS } from '../engine/config.js';
const cfg = { ...DEFAULTS };
let n = 0; const t = (name, fn) => { fn(); n++; console.log('PASS', name); };
const ctx = { a5: 0.3, vwap: 5.4, minAfterOpen: 30, hod: 6, last: { c: 5.5 }, rth: [], pm: [] };
const setup = (trigger, stop) => ({ type: 'ORB15', label: 'x', trigger, stopStruct: stop, ext: 0.3 });
const run = (trigger, stop, spread) => plan(setup(trigger, stop), ctx, { spread, price: trigger }, cfg, { score: 70, regime: 'up' }).fails;
t('config: percent is an extreme guard, R carries the check', () => { assert.equal(cfg.spreadGuardPct, 0.5); assert.equal(cfg.spreadMaxR, 0.15); assert.equal(cfg.spreadMaxPct, 0.2); });
t('penny spread on a 5.49 stock (0.36%, 0.07R) passes', () => assert.ok(!run(5.49, 5.205, 0.02).includes('spread')));
t('spread above 0.15R still fails', () => assert.ok(run(5.49, 5.37, 0.03).includes('spread')));
t('spread above 0.5% of price fails whatever the stop', () => assert.ok(run(5.49, 4.2, 0.03).includes('spread')));
console.log(`${n} tests`);
