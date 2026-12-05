// How the breakout bar and the trigger looked at the moment a signal fired. Recorded with every signal and recommendation,
// then compared with how the entry went (instant reversal or not) in the daily report.
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);

export function entryCard(ctx, setup, { price = null, armedAt = null, now = Date.now() } = {}) {
  const rth = ctx.rth || [];
  if (rth.length < 3) return null;
  const last = rth[rth.length - 1];
  const rng = last.h - last.l || 1e-9;
  const atr = ctx.a5 || setup.trigger - setup.stopStruct || 1e-9;
  const R = setup.trigger - setup.stopStruct;
  const prev = rth.slice(-11, -1), last5 = rth.slice(-6, -1);
  const vAvg = mean(prev.map((b) => b.v));
  const comp = last5.length ? (Math.max(...last5.map((b) => b.h)) - Math.min(...last5.map((b) => b.l))) / atr : null;
  const r2 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(2));
  return {
    body: r2((last.c - last.o) / rng),            // body of the signal bar relative to its range (1 = full green bar)
    closePos: r2((last.c - last.l) / rng),         // where the bar closed inside its range (1 = on the high)
    volX: vAvg > 0 ? r2(last.v / vAvg) : null,     // volume of the signal bar against the previous 10 bars
    rngAtr: r2(rng / atr),                         // range of the signal bar in 5m ATRs
    comp: r2(comp),                                // range of the 5 bars before it in ATRs (small = tight base)
    gapR: price != null && R > 0 ? r2((price - setup.trigger) / R) : null, // how far past the trigger the price already was at the fill
    waitSec: armedAt ? Math.round((now - armedAt) / 1000) : null, // seconds between arming and the trigger touch
    riskAtr: R > 0 ? r2(R / atr) : null,           // stop distance in ATRs
  };
}
