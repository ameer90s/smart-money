// The child's "DNA": every number it uses to pick a stock, enter, place the stop, take profit and trail.
// It starts random (inside these fixed limits) and changes only by mutation after being judged on real outcomes.
export const ENTRIES = ['breakout', 'pullback', 'reclaim'];
// [min, max, 'f' float | 'i' integer]
export const SPEC = {
  minChg: [0.5, 12, 'f'],     // % change since the previous close, lower limit
  maxChg: [10, 80, 'f'],      // upper limit
  priceMin: [2, 20, 'f'],
  priceMax: [30, 400, 'f'],
  from: [5, 120, 'i'],        // earliest entry, minutes after the open
  to: [90, 330, 'i'],         // latest entry
  lookback: [5, 40, 'i'],     // bars looked at for the breakout high / the run-up
  volX: [0.8, 3, 'f'],        // signal-bar volume against the average of the lookback bars
  pbDepth: [0.3, 1.5, 'f'],   // pullback depth in ATRs (pullback entry)
  stopAtr: [0.5, 3, 'f'],     // stop distance in ATRs (1-minute)
  targetR: [0.5, 3, 'f'],     // full exit at this many R
  trailAfterR: [0.5, 2, 'f'], // the trailing stop starts after this many R
  trailAtr: [0.5, 2.5, 'f'],  // trailing distance in ATRs
  maxHold: [15, 240, 'i'],    // minutes
  maxTrades: [1, 4, 'i'],     // trades per day (one position at a time, full capital)
};
const r2 = (v, k) => (SPEC[k][2] === 'i' ? Math.round(v) : +v.toFixed(3));

export function clampGenome(g) {
  const o = { ...g };
  for (const [k, [lo, hi]] of Object.entries(SPEC)) o[k] = r2(Math.min(hi, Math.max(lo, o[k])), k);
  if (!ENTRIES.includes(o.entry)) o.entry = ENTRIES[0];
  if (o.to < o.from + 30) o.to = Math.min(SPEC.to[1], o.from + 30);
  if (o.priceMax < o.priceMin + 5) o.priceMax = o.priceMin + 5;
  if (o.maxChg < o.minChg + 3) o.maxChg = o.minChg + 3;
  return o;
}
export function randomGenome(r) {
  const g = { entry: ENTRIES[Math.floor(r() * ENTRIES.length)] };
  for (const [k, [lo, hi]] of Object.entries(SPEC)) g[k] = lo + r() * (hi - lo);
  return clampGenome(g);
}
// Each number changes with probability `rate` by up to ±step of its range; the entry type flips rarely.
export function mutate(g, r, rate = 0.3, step = 0.15) {
  const o = { ...g };
  for (const [k, [lo, hi]] of Object.entries(SPEC)) if (r() < rate) o[k] = g[k] + (r() * 2 - 1) * step * (hi - lo);
  if (r() < 0.08) o.entry = ENTRIES[Math.floor(r() * ENTRIES.length)];
  return clampGenome(o);
}
