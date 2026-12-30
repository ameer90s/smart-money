// Nearest 4-hour support under a price: the highest swing low (lower than the two 4H bars on each side) of 4H bars built
// from earlier sessions' hourly bars (four consecutive hourly bars, the same approximation as frames.js and the lab).
// The distance is in % of the price; null when there is no swing low under the price.
export function support4h(hourly, day, price) {
  const hr = (hourly || []).filter((b) => String(b.t).slice(0, 10) < day && b.l != null);
  const g = [];
  for (let i = 0; i < hr.length; i += 4) g.push(Math.min(...hr.slice(i, i + 4).map((b) => b.l)));
  const w = g.slice(-60);
  let best = null;
  for (let i = 2; i < w.length - 2; i++) {
    if (w[i] < w[i - 1] && w[i] < w[i - 2] && w[i] <= w[i + 1] && w[i] <= w[i + 2] && w[i] <= price && (best == null || w[i] > best)) best = w[i];
  }
  return best;
}
export function supportDistPct(hourly, day, price) {
  const s = support4h(hourly, day, price);
  return s == null ? null : +(((price - s) / price) * 100).toFixed(2);
}
// The stop sits more than maxPct percent under the entry (0 or unset: never).
export function farStop(plan, maxPct) {
  return !!(maxPct > 0 && plan && plan.entry > 0 && plan.R > 0 && (plan.R / plan.entry) * 100 > maxPct + 1e-9);
}

// ORB15 and EMAX: a spread of more than maxPct of the price, or of 15% of the stop distance (30 Dec). quoted: the median really quoted, in percent;
// without it the planner's estimate is used.
export function wideSpread(type, plan, maxPct, quoted = null) {
  if (!maxPct || (type !== 'ORB15' && type !== 'EMAX') || !plan || !(plan.entry > 0)) return false;
  const pct = quoted != null ? quoted : plan.spread > 0 ? (100 * plan.spread) / plan.entry : null;
  return pct != null && (pct > maxPct + 1e-9 || (plan.R > 0 && pct / ((100 * plan.R) / plan.entry) > 0.15 + 1e-9));
}
