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
assert.equal(DEFAULTS.maxStopUsd, 15);
assert.equal(farStop({ entry: 100, R: 1.3 }, 15), false); // 13$ + 2$ commission = 15$
assert.equal(farStop({ entry: 100, R: 1.31 }, 15), true);
assert.equal(farStop({ entry: 100, R: 1.5 }, 15), true);
assert.equal(farStop({ entry: 42.21, R: 0.48 }, 15), false); // MP 28 Dec
assert.equal(farStop({ entry: 13.89, R: 0.44 }, 15), true); // DRTS 28 Dec
assert.equal(farStop({ entry: 4.33, R: 0.25 }, 15), true); // CRML 29 Dec
assert.equal(farStop({ entry: 100, R: 9 }, 0), false);
assert.equal(farStop(null, 15), true);
console.log('support checks passed');
