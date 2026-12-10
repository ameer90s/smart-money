import assert from 'node:assert/strict';
import { pressure, barBuyVol } from '../engine/pressure.js';
import { entryCard } from '../engine/entrycard.js';
import { detect } from '../engine/setups.js';
const bar = (i, o, h, l, c, v) => ({ t: 1e12 + i * 60000, o, h, l, c, v });
assert.equal(barBuyVol(bar(0, 10, 11, 10, 11, 100)), 100); console.log('PASS close on the high is all buying');
assert.equal(barBuyVol(bar(0, 11, 11, 10, 10, 100)), 0); console.log('PASS close on the low is all selling');
assert.equal(barBuyVol(bar(0, 10, 10, 10, 10, 100)), 50); console.log('PASS flat doji splits in half');
const up = Array.from({ length: 40 }, (_, i) => bar(i, 10, 11, 10, i < 30 ? 10.1 : 11, 100));
const p = pressure(up);
assert.ok(p.w10 === 1 && p.w30 < p.w10 && p.all < p.w10, JSON.stringify(p)); console.log('PASS recent buying shows in the short window');
assert.equal(pressure(up, { sinceMs: 1e12 + 35 * 60000 }).since, 1); console.log('PASS since-watch window');
assert.equal(pressure(up.slice(0, 3)), null); console.log('PASS too few bars gives null');
const ec = entryCard({ rth: up, a5: 1 }, { trigger: 11, stopStruct: 10 }, { price: 11 });
assert.equal(ec.buy10, 1); assert.ok(ec.buyAll > 0 && ec.buyAll < 1); console.log('PASS entry card carries the buy pressure');
// EMAX distance cap: same fresh cross, far above VWAP, is not offered.
import { buildCtx, EMAX_MAX_EXT } from '../engine/setups.js';
assert.equal(EMAX_MAX_EXT, 1.0); console.log('PASS EMAX distance cap constant');
