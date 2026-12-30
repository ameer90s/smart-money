// 4-hour support distance used by the main scanner's gate (same rule as the lab and the shadow).
import assert from 'node:assert/strict';
import { support4h, supportDistPct } from '../engine/support.js';
import { DEFAULTS } from '../engine/config.js';
const hb = (lows, day = '2026-12-10') => lows.flatMap((l, i) => [0, 1, 2, 3].map((k) => ({ t: `${day}T${String(10 + k).padStart(2, '0')}:00:00Z`, l: k === 0 ? l : l + 1, c: l + 1 })));
const h = hb([50, 48, 45, 47, 49, 46, 44, 47, 50]);
assert.equal(support4h(h, '2026-12-18', 60), 45);
assert.equal(supportDistPct(h, '2026-12-18', 60), 25);
assert.equal(supportDistPct(h, '2026-12-18', 40), null);
assert.equal(support4h(hb([50, 48, 45, 47, 49], '2026-12-18'), '2026-12-18', 60), null); // the day itself is not used
assert.equal(DEFAULTS.minSupportDistPct, 6);
{
  const { fixedStop } = await import('../engine/support.js'); const P = (stop, R) => ({ entry: 21.43, stop, R, atr5: 1.262, near: { price: 22.56 }, targets: [{ price: 23 }], sizing: { shares: 46.66, fees: 2, riskUsd: 44 } });
  assert.equal(DEFAULTS.fixedStopPct, 1.5);
  const far = fixedStop(P(20.53, 0.901), 1.5), close = fixedStop(P(21.3, 0.13), 1.5); // ARQQ 30 Dec, and a stop closer than 1.5%
  assert.equal(far.stop, 21.11); assert.equal(close.stop, 21.11); assert.equal(far.R, 0.901); assert.equal(far.progStop, 20.53); assert.equal(far.near.price, 22.56); assert.equal(far.sizing.riskUsd, 16.93);
  const p = P(20.53, 0.901); fixedStop(p, 1.5); assert.equal(p.stop, 20.53); assert.equal(p.sizing.riskUsd, 44); // the signal's own plan is left alone
  assert.equal(fixedStop(p, 0), p);
}
console.log('support checks passed');
