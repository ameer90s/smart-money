// The shadow's frozen rules: composite setup B (approved for a forward test on 19 Dec 2026).
// Found in the 90-day lab (10 Aug - 15 Dec 2026) on ORB15 and EMAX signals that pass the structural plan checks.
// The thresholds are FROZEN: the shadow exists to see whether they hold on days nobody has looked at.
// Changing a number here starts a new forward test (bump RULES.version), it does not continue this one.

export const RULES = Object.freeze({
  version: 'B-2026-12-19',
  types: ['ORB15', 'EMAX'],
  minPrice: 40,           // share price, USD
  minSupportDistPct: 10,  // price at least 10% above the nearest 4-hour swing-low support
  minAtrPct: 2,           // 5-minute ATR at least 2% of the price
  forwardFrom: '2026-12-18', // first day the lab never saw (the last lab run covered up to 17 Dec)
});

// Pass criteria of the forward test (agreed with the user): after at least 20 shadow trades,
// 1R reached before the stop in >= 55% of them and a non-negative net result.
export const VERDICT = Object.freeze({ minTrades: 20, minReach1R: 0.55, minNet: 0 });

const ms = (t) => (typeof t === 'number' ? t : Date.parse(t));

// Nearest 4H support below a price: swing lows (lower than the two 4H bars on each side) of 4H bars built from prior
// sessions' hourly bars (four consecutive hourly bars, the same approximation as frames.js). Same code as the lab arm.
export function support4h(hourly, day, price) {
  const hr = (hourly || []).filter((b) => String(b.t).slice(0, 10) < day && b.l != null);
  const g = [];
  for (let i = 0; i < hr.length; i += 4) { const c = hr.slice(i, i + 4); g.push(Math.min(...c.map((b) => b.l))); }
  const w = g.slice(-60);
  let best = null;
  for (let i = 2; i < w.length - 2; i++) {
    if (w[i] < w[i - 1] && w[i] < w[i - 2] && w[i] <= w[i + 1] && w[i] <= w[i + 2] && w[i] <= price && (best == null || w[i] > best)) best = w[i];
  }
  return best;
}

// Distance of the price above that support in % of the price (null when there is no support below).
export function supportDistPct(hourly, day, price) {
  const sup = support4h(hourly, day, price);
  return sup == null ? null : +(((price - sup) / price) * 100).toFixed(2);
}

// Does a lab row pass setup B? Returns { ok, why } where why lists the conditions that failed.
export function passB(row, dS) {
  const why = [];
  if (!RULES.types.includes(row.ty)) why.push('type');
  if (row.fails && row.fails.length) why.push('fails');
  if (!(row.e >= RULES.minPrice)) why.push('price');
  if (dS == null || !(dS >= RULES.minSupportDistPct)) why.push('support');
  const atrPct = row.a5 / row.e * 100;
  if (!(atrPct >= RULES.minAtrPct)) why.push('atr');
  return { ok: why.length === 0, why, atrPct: +atrPct.toFixed(2) };
}

// Trailing exit measured next to the current management: plan stop until +A·R, then a stop that keeps k of the best
// gain so far (updated after each bar, so no look-ahead inside a bar). Result in R. Same code as the lab arm (2, 0.8).
export function trailExit(bars, fillAt, entry, stop, flatMs, A = 2, k = 0.8) {
  const R = entry - stop;
  let hh = entry, st = stop, last = entry;
  for (const b of bars) {
    const t = ms(b.t);
    if (t < fillAt) continue;
    if (t >= flatMs) return (b.o - entry) / R;
    if (b.l <= st) return (Math.min(b.o, st) - entry) / R;
    hh = Math.max(hh, b.h); last = b.c;
    if (hh >= entry + A * R) st = Math.max(st, entry + k * (hh - entry));
  }
  return (last - entry) / R;
}

// Best high (in R) reached before the plan stop traded or the flat time; and whether the stop traded.
// The bar that touches the stop counts nothing above the entry (order inside a bar is unknown).
export function peakBeforeStop(bars, fillAt, entry, stop, flatMs) {
  const R = entry - stop;
  let hh = entry, stopped = false;
  for (const b of bars) {
    const t = ms(b.t);
    if (t < fillAt) continue;
    if (t >= flatMs) break;
    if (b.l <= stop) { stopped = true; hh = Math.max(hh, Math.min(b.h, entry)); break; }
    hh = Math.max(hh, b.h);
  }
  return { peakR: +((hh - entry) / R).toFixed(3), stopped };
}

// Net dollars of a result in R for a position of `size` USD: shares × R × r − shares × spread − 2 USD fees.
export function usd(t, r, size = 1000) {
  const sh = size / t.e;
  return +(sh * t.R * r - sh * (t.sp || 0) - 2).toFixed(2);
}

// Summary of a list of shadow trades (each with e, R, sp, r.mgmt, r.trail, peakR, stopped, day, et).
export function summarize(trades) {
  const n = trades.length;
  const avg = (f) => (n ? trades.reduce((a, t) => a + f(t), 0) / n : null);
  const reach1 = trades.filter((t) => t.peakR >= 1).length;
  const stopFirst = trades.filter((t) => t.peakR < 1 && t.stopped).length;
  const net = (k, size) => trades.reduce((a, t) => a + usd(t, t.r[k], size), 0);
  const wins = trades.filter((t) => usd(t, t.r.mgmt) > 0);
  const losses = trades.filter((t) => usd(t, t.r.mgmt) <= 0);
  const mean = (l, f) => (l.length ? l.reduce((a, t) => a + f(t), 0) / l.length : null);
  // the realistic one-at-a-time version: only the first B trade of each day
  const firstOfDay = Object.values(trades.reduce((o, t) => { if (!o[t.day] || t.et < o[t.day].et) o[t.day] = t; return o; }, {}));
  const r2 = (x) => (x == null ? null : +x.toFixed(2));
  return {
    n, days: new Set(trades.map((t) => t.day)).size,
    reach1R: n ? r2(reach1 / n) : null, stopFirst1R: n ? r2(stopFirst / n) : null,
    net1000: { mgmt: r2(net('mgmt', 1000)), trail: r2(net('trail', 1000)) },
    net10000: { mgmt: r2(net('mgmt', 10000)), trail: r2(net('trail', 10000)) },
    perTrade1000: { mgmt: r2(avg((t) => usd(t, t.r.mgmt))), trail: r2(avg((t) => usd(t, t.r.trail))) },
    win: n ? r2(wins.length / n) : null, avgWin: r2(mean(wins, (t) => usd(t, t.r.mgmt))), avgLoss: r2(mean(losses, (t) => usd(t, t.r.mgmt))),
    firstOfDay: { n: firstOfDay.length, net1000: r2(firstOfDay.reduce((a, t) => a + usd(t, t.r.mgmt), 0)) },
  };
}

// Verdict of the forward test so far.
export function verdict(sum) {
  if (!sum || sum.n < VERDICT.minTrades) return { state: 'collecting', need: VERDICT.minTrades - (sum ? sum.n : 0) };
  const pass = sum.reach1R >= VERDICT.minReach1R && sum.net1000.mgmt >= VERDICT.minNet;
  return { state: pass ? 'pass' : 'fail' };
}

// "As if real": the alert is seen a minute or two after the fill. A person enters at the price at that moment if it is
// still at or under the plan's max buy (entry + 0.2R) and above the stop; otherwise the trade is skipped (chased / stopped).
export function realisticEntry(plan, livePrice) {
  if (!(livePrice > 0)) return { entered: false, why: 'noprice' };
  const maxBuy = plan.entry + 0.2 * plan.R;
  if (livePrice <= plan.stop) return { entered: false, why: 'stopped', maxBuy };
  if (livePrice > maxBuy) return { entered: false, why: 'chase', maxBuy };
  return { entered: true, entry: +Math.max(livePrice, 0).toFixed(4), maxBuy };
}

// The plan with a different entry price: same stop and target prices, R measured from the new entry.
export function planFrom(plan, entry) {
  return { ...plan, entry, R: +(entry - plan.stop).toFixed(4) };
}

// The 20-day average volume on the free real-time feed (IEX) is a small share of the consolidated (SIP) volume.
// Scaling the daily bars by that share keeps the lab's relative-volume and in-play score on the same footing live.
export function iexShares(universe) {
  const out = {};
  const ratios = [];
  for (const x of (universe && universe.symbols) || []) {
    if (!x || !x.s) continue;
    const r = x.avgIexVol > 0 && x.avgVol > 0 ? x.avgIexVol / x.avgVol : null;
    if (r != null) { out[x.s] = Math.min(1, Math.max(0.001, r)); ratios.push(out[x.s]); }
  }
  ratios.sort((a, b) => a - b);
  const med = ratios.length ? ratios[Math.floor(ratios.length / 2)] : 0.03;
  return { of: (s) => out[s] ?? med, median: med };
}
export function scaleDaily(daily, shareOf, skip = new Set()) {
  const out = {};
  for (const [s, arr] of Object.entries(daily || {})) out[s] = skip.has(s) ? arr : arr.map((b) => ({ ...b, v: b.v * shareOf(s) }));
  return out;
}
