// Net dollars at the fixed position size (23 Dec 2026, user: report and judge in dollars, not R).
// With a fixed 1000$ position, 1R is ~2$ on a tight stop and ~50$ on a wide one, so an average in R can rank exits,
// filters and setups the wrong way (9–22 Dec: "hold to close" was best in R, +0.01R, and worst in dollars, −2.23$ a trade).
import { DEFAULTS } from './config.js';

export const CAP = () => DEFAULTS.capital || 1000;
export const FEE = () => 2 * (DEFAULTS.feePerSide == null ? 1 : DEFAULTS.feePerSide);

// A result of r R on a stop R from entry e, paying the spread sp once and the round-trip fee → net dollars at 1000$.
export function usdNet(r, R, e, sp = 0) {
  if (typeof r !== 'number' || !(R > 0) || !(e > 0)) return null;
  const sh = CAP() / e;
  return sh * R * r - sh * (sp || 0) - FEE();
}

// A recorded signal's (or recommendation's) net dollars for a result in R (its live exit by default).
export const sigUsd = (s, r = s && s.sim ? s.sim.r : null) => (s && s.plan ? usdNet(r, s.plan.R, s.plan.entry, s.plan.spread || 0) : null);
