// Replays a plan on 1-minute bars with the same management rules as live recommendations.
// When a bar touches both the stop and a target, the stop is assumed first (conservative).
import { ms } from './indicators.js';

// Trailing distance in price for a scale-out plan (see config.trail): atrK ATRs, clamped to [minR, maxR]·R.
export function trailDist(plan, trail) {
  const R = plan.R, a = plan.atr5 || R;
  return Math.max(trail.minR * R, Math.min(trail.maxR * R, trail.atrK * a));
}

export function simulate(bars, fromMs, plan, { flatMs, timeStopMin = 60, trail = null } = {}) {
  const T = plan.targets.map((t) => t.price);
  const E = plan.entry, R = plan.R;
  let stop = plan.stop, t1 = false, t2 = false, t3 = false, tn = false;
  let mfe = 0, mae = 0, stoppedOrig = false, minutesToT1 = null;
  let exit = null, reason = null, exitT = null;
  const tr = trail && trail.on && plan.exit !== 'full' ? trail : null;
  const td = tr ? trailDist(plan, tr) : 0;
  let hh = plan.entry, trailOn = false;
  const half = 0.5;
  const full = plan.exit === 'full'; // single target: sell everything at target 1; time stop is unconditional
  const near = plan.near && !full ? plan.near.price : null; // near first target: a third sold, stop to break-even
  for (const b of bars) {
    const t = ms(b.t);
    if (t < fromMs) continue;
    if (flatMs && t >= flatMs) { exit = b.o; reason = 'time'; exitT = t; break; }
    if (!stoppedOrig) {
      if (b.l <= plan.stop) stoppedOrig = true;
      else mfe = Math.max(mfe, (b.h - E) / R);
    }
    mae = Math.max(mae, (E - b.l) / R);
    if (full && (t - fromMs) / 60000 >= timeStopMin) { exit = b.o; reason = 'timestop'; exitT = t; break; }
    if (b.l <= stop) { exit = stop; reason = trailOn ? 'trail' : t1 || tn ? 'be' : 'stop'; exitT = t; break; }
    if (full && b.h >= T[0]) { t1 = true; exit = T[0]; reason = 't1'; exitT = t; minutesToT1 = Math.round((t - fromMs) / 60000); break; }
    if (near != null && !tn && b.h >= near) { tn = true; stop = Math.max(stop, E); }
    if (!t1 && b.h >= T[0] && (near == null || tn)) { t1 = true; stop = near != null ? Math.max(stop, near) : Math.max(stop, E); minutesToT1 = Math.round((t - fromMs) / 60000); }
    if (t1 && !t2 && b.h >= T[1]) { t2 = true; stop = Math.max(stop, T[0]); }
    if (t2 && b.h >= T[2]) { t3 = true; exit = T[2]; reason = 't3'; exitT = t; break; }
    if (tr) { hh = Math.max(hh, b.h); if (hh >= E + tr.afterR * R) { trailOn = true; stop = Math.max(stop, hh - td); } }
    if (!t1 && !tn && (t - fromMs) / 60000 >= timeStopMin && b.c < E + 0.3 * R) { exit = b.c; reason = 'timestop'; exitT = t; break; }
  }
  if (exit == null) { const lb = bars[bars.length - 1]; exit = lb ? lb.c : E; reason = 'eod'; exitT = lb ? ms(lb.t) : fromMs; }
  // After a stop: did price go on to reach target 1 before the close? (stop inside the noise)
  let afterStopT1 = false;
  if (reason === 'stop') {
    for (const b of bars) {
      const t = ms(b.t);
      if (t <= exitT) continue;
      if (flatMs && t >= flatMs) break;
      if (b.h >= T[0]) { afterStopT1 = true; break; }
    }
  }
  let rGross;
  if (near != null) {
    const third = 1 / 3, wn = tn ? third : 0, w1 = t1 ? third : 0;
    rGross = wn * ((near - E) / R) + w1 * ((T[0] - E) / R) + (1 - wn - w1) * ((exit - E) / R);
  } else rGross = t1 && !full ? half * ((T[0] - E) / R) + half * ((exit - E) / R) : (exit - E) / R;
  return {
    mfe: +Math.min(mfe, 10).toFixed(2), mae: +mae.toFixed(2), stoppedOrig,
    tn, t1, t2, t3, best: t3 ? 3 : t2 ? 2 : t1 ? 1 : 0, reason, exit: +exit.toFixed(4), exitT,
    minutesToT1, r: +rGross.toFixed(2), afterStopT1,
  };
}
