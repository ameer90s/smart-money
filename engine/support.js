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
// The stop and the round-trip commission together cost more than maxUsd dollars on a trade of `cap` dollars (0 or unset: never).
// A plan without a usable entry or stop distance is refused.
export function farStop(plan, maxUsd, { cap = 1000, fee = 2 } = {}) {
  if (!(maxUsd > 0)) return false;
  if (!plan || !(plan.entry > 0) || !(plan.R > 0)) return true;
  return (plan.R / plan.entry) * cap + fee > maxUsd + 1e-6;
}
