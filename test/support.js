// 4-hour support distance used by the main scanner's gate (same rule as the lab and the shadow).
import assert from 'node:assert/strict';
import { support4h, supportDistPct, farStop } from '../engine/support.js';
import { DEFAULTS } from '../engine/config.js';
const hb = (lows, day = '2026-12-10') => lows.flatMap((l, i) => [0, 1, 2, 3].map((k) => ({ t: `${day}T${String(10 + k).padStart(2, '0')}:00:00Z`, l: k === 0 ? l : l + 1, c: l + 1 })));
const h = hb([50, 48, 45, 47, 49, 46, 44, 47, 50]);
assert.equal(support4h(h, '2026-12-18', 60), 45);
assert.equal(supportDistPct(h, '2026-12-18', 60), 25);
assert.equal(supportDistPct(h, '2026-12-18', 40), null);
assert.equal(support4h(hb([50, 48, 45, 47, 49], '2026-12-18'), '2026-12-18', 60), null); // the day itself is not used
assert.equal(DEFAULTS.minSupportDistPct, 6);
assert.equal(farStop({ entry: 100, R: 3 }, 3), false);
assert.equal(farStop({ entry: 100, R: 3.01 }, 3), true);
assert.equal(farStop({ entry: 20, R: 0.4 }, 3), false);
assert.equal(farStop({ entry: 100, R: 9 }, 0), false);
assert.equal(farStop(null, 3), false);
{
  const { wideSpread } = await import('../engine/support.js'); const P = (spread) => ({ entry: 50, spread });
  assert.equal(DEFAULTS.tightSpreadPct, 0.15); assert.equal(wideSpread('ORB15', P(0.08), 0.15), true); assert.equal(wideSpread('EMAX', P(0.075), 0.15), false);
  assert.equal(wideSpread('DIP', P(0.5), 0.15), false); assert.equal(wideSpread('ORB15', P(null), 0.15), false); assert.equal(wideSpread('ORB15', P(1), 0), false);
  assert.equal(wideSpread('ORB15', P(0.01), 0.15, 0.36), true); assert.equal(wideSpread('ORB15', P(0.08), 0.15, 0.05), false); // what is really quoted decides
  assert.equal(wideSpread('EMAX', { entry: 100, spread: 0.01, R: 0.5 }, 0.15, 0.1), true); assert.equal(wideSpread('EMAX', { entry: 100, spread: 0.01, R: 1 }, 0.15, 0.1), false);
}
console.log('support checks passed');
