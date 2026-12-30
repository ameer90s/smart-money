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
// The same plan with its stop at pct percent under the entry, closer or farther. R stays the program's own distance (the targets and the trailing stop go by it);
// riskR is what a full stop costs now, and progStop keeps the stop that was worked out.
export function fixedStop(plan, pct) {
  if (!(pct > 0) || !plan || !(plan.entry > 0)) return plan;
  const stop = +(plan.entry * (1 - pct / 100)).toFixed(plan.entry < 1 ? 4 : 2), riskR = +(plan.entry - stop).toFixed(4), z = plan.sizing;
  return { ...plan, stop, riskR, progStop: plan.stop, rPct: +((riskR / plan.entry) * 100).toFixed(2), ...(plan.atr5 > 0 ? { stopAtr: +(riskR / plan.atr5).toFixed(2) } : {}), ...(z ? { sizing: { ...z, riskUsd: +(z.shares * riskR + z.fees).toFixed(2) } } : {}) };
}
