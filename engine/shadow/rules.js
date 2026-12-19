// The shadow's frozen rules: composite setup B (approved for a forward test on 19 Dec 2026).
// Found in the 90-day lab (10 Aug - 15 Dec 2026) on ORB15 and EMAX signals that pass the structural plan checks.
// The thresholds are FROZEN: the shadow exists to see whether they hold on days nobody has looked at.
// Changing a number here starts a new forward test (bump RULES.version), it does not continue this one.

export const RULES = Object.freeze({
  version: 'B-2026-12-19-live',
  types: ['ORB15', 'EMAX'],
  minPrice: 40,           // share price, USD
  minSupportDistPct: 10,  // price at least 10% above the nearest 4-hour swing-low support
  minAtrPct: 2,           // 5-minute ATR at least 2% of the price
  forwardFrom: '2026-12-21', // first live day of this version
  // Primary exit (user, 19 Dec): the live program's own management on the plan: a third at the near target (1.25R) with
  // the stop to break-even, more at target 1 with the stop to the near target, stop to target 1 at target 2, trailing stop,
  // time stop. The steadiest exit in the 90-day backtest of these trades. 1000 USD a trade, 2 USD fees.
  primary: 'live',
  // Recorded next to it for comparison: the user's thirds at +0.5/+1/+1.5% with a 1.5% stop, one +1.5% exit with the
  // plan stop, and a 1.5% stop with a +3% target.
  exit: Object.freeze({ targetsPct: [0.5, 1, 1.5], stopPct: 1.5, size: 1000 }),
});

// Pass criteria of the forward test: after at least 20 shadow trades, 1R reached before the stop in >= 55% of them and a
// non-negative net result in dollars.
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

// The user's exit: thirds at the targets, fixed stop, rest at the flat time. A bar that touches the stop counts as stopped
// before any target in the same bar (conservative). Returns the average % result of the three thirds, the exit of each
// third, how many targets were hit and the number of separate closing orders (for the fees).
export function pctExit(bars, fromMs, entry, flatMs, ex = RULES.exit) {
  return exitPlan(bars, fromMs, entry, entry * (1 - ex.stopPct / 100), ex.targetsPct, flatMs);
}

// Equal parts sold at each target (% above the entry), everything left at the stop price or the flat time.
export function exitPlan(bars, fromMs, entry, stop, targetsPct, flatMs) {
  const tps = targetsPct.map((p) => entry * (1 + p / 100));
  const legs = [];
  let k = 0, last = entry, closes = 0;
  const rest = (pct, why) => { if (k < tps.length) closes++; while (k < tps.length) { legs.push({ pct, why }); k++; } };
  for (const b of bars) {
    const t = ms(b.t);
    if (t < fromMs) continue;
    if (t >= flatMs) { rest((b.o / entry - 1) * 100, 'time'); break; }
    if (b.l <= stop) { rest((Math.min(b.o, stop) / entry - 1) * 100, 'stop'); break; }
    while (k < tps.length && b.h >= tps[k]) { legs.push({ pct: targetsPct[k], why: `t${k + 1}` }); k++; closes++; }
    if (k >= tps.length) break;
    last = b.c;
  }
  rest((last / entry - 1) * 100, 'end');
  const pct = legs.reduce((a, l) => a + l.pct, 0) / legs.length;
  return { pct: +pct.toFixed(3), legs: legs.map((l) => l.why), hit: legs.filter((l) => /^t\d$/.test(l.why)).length, closes, stopped: legs.some((l) => l.why === 'stop') };
}

// The user's stepped exit on target prices: thirds, stop to entry after target 1, to target 1 after target 2. A bar that
// touches the stop counts as stopped before any target in the same bar; a moved stop applies from the next bar.
export function stepExit(bars, fromMs, entry, stop0, targets, flatMs) {
  const legs = [];
  let stop = stop0, k = 0, last = entry, closes = 0;
  const rest = (px, why) => { if (k < targets.length) closes++; while (k < targets.length) { legs.push({ pct: (px / entry - 1) * 100, why }); k++; } };
  for (const b of bars) {
    const t = ms(b.t);
    if (t < fromMs) continue;
    if (t >= flatMs) { rest(b.o, 'time'); break; }
    if (b.l <= stop) { rest(Math.min(b.o, stop), stop >= entry ? (stop > entry ? 'lock' : 'be') : 'stop'); break; }
    let moved = null;
    while (k < targets.length && b.h >= targets[k]) { legs.push({ pct: (targets[k] / entry - 1) * 100, why: `t${k + 1}` }); k++; closes++; moved = k; }
    if (k >= targets.length) break;
    if (moved === 1) stop = Math.max(stop, entry);
    if (moved >= 2) stop = Math.max(stop, targets[moved - 2]);
    last = b.c;
  }
  rest(last, 'end');
  const pct = legs.reduce((a, l) => a + l.pct, 0) / legs.length;
  return { pct: +pct.toFixed(3), legs: legs.map((l) => l.why), hit: legs.filter((l) => /^t\d$/.test(l.why)).length, closes, stopped: legs.some((l) => l.why === 'stop') };
}

// The program's managed exit (a simulate() result on the plan) in the same shape as a percent exit, plus whether 1R came
// before the stop. Fees as the program counts them: 1 USD to open, 1 USD to close.
export function mgmtX(sim, plan, pk) {
  return {
    pct: +((sim.r * plan.R) / plan.entry * 100).toFixed(3), hit: [sim.t1, sim.t2, sim.t3].filter(Boolean).length,
    stopped: sim.reason === 'stop', closes: 1, reason: sim.reason,
    ...(pk ? { r1: pk.peakR >= 1, stop1: pk.peakR < 1 && pk.stopped } : {}),
  };
}

// Net dollars of a % result on a position of `size`: gross − shares × spread − 1 USD to open − 1 USD per closing order.
export function usdPct(e, sp, x, size = RULES.exit.size) {
  const sh = size / e;
  return +(size * x.pct / 100 - sh * (sp || 0) - 1 - x.closes).toFixed(2);
}

// Summary of shadow trades, each with day, et, e, sp and x (a pctExit result).
export function summarize(trades) {
  const n = trades.length;
  const $ = (t) => usdPct(t.e, t.sp, t.x);
  const r2 = (v) => (v == null ? null : +v.toFixed(2));
  const wins = trades.filter((t) => $(t) > 0), losses = trades.filter((t) => $(t) <= 0);
  const mean = (l, f) => (l.length ? l.reduce((a, t) => a + f(t), 0) / l.length : null);
  const firstOfDay = Object.values(trades.reduce((o, t) => { if (!o[t.day] || t.et < o[t.day].et) o[t.day] = t; return o; }, {}));
  const share = (f) => (n ? r2(trades.filter(f).length / n) : null);
  return {
    n, days: new Set(trades.map((t) => t.day)).size,
    t1First: share((t) => t.x.hit >= 1), t2: share((t) => t.x.hit >= 2), t3: share((t) => t.x.hit >= 3),
    stopBeforeT1: share((t) => t.x.hit === 0 && t.x.stopped),
    reach1R: share((t) => t.x.r1), stopFirst1R: share((t) => t.x.stop1),
    net: r2(trades.reduce((a, t) => a + $(t), 0)), perTrade: r2(mean(trades, $)),
    win: share((t) => $(t) > 0), avgWin: r2(mean(wins, $)), avgLoss: r2(mean(losses, $)),
    firstOfDay: { n: firstOfDay.length, net: r2(firstOfDay.reduce((a, t) => a + $(t), 0)) },
  };
}

// Verdict of the forward test so far.
export function verdict(sum) {
  if (!sum || sum.n < VERDICT.minTrades) return { state: 'collecting', need: VERDICT.minTrades - (sum ? sum.n : 0) };
  const pass = sum.reach1R >= VERDICT.minReach1R && sum.net >= VERDICT.minNet;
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
