// Exit arms and entry outcome, measured on every signal after the close (the live exit is not changed by them).
//   arms: what each way of exiting would have given on the same entry, in R before spread (stop first when a bar touches both):
//     f1 / f15 / f2 / f3 : sell everything at 1R / 1.5R / 2R / 3R      hold : stop only, out at the flat time
//     trail / trailWide / trailTight : stop follows the high once the trade is up `afterR` R, at a distance of atrK ATR clamped to [minR, maxR] R
//   entryOut: how the entry went. instant = stopped within 10 minutes without ever reaching +0.15R (a false break);
//             reversal = stopped after reaching +0.15R; ran = reached 1R; flat = neither.
import { ms } from './indicators.js';
import { trailDist } from './simulate.js';

const TRAILS = {
  trail: null, // taken from config.trail
  trailWide: { afterR: 1.5, atrK: 1.5, minR: 0.75, maxR: 2.5 },
  trailTight: { afterR: 0.75, atrK: 0.75, minR: 0.4, maxR: 1 },
};

export function exitArms(bars, fromMs, plan, { flatMs, trail } = {}) {
  const E = plan.entry, R = plan.R, stop0 = plan.stop;
  if (!(R > 0)) return null;
  const rows = bars.filter((b) => ms(b.t) >= fromMs);
  if (!rows.length) return null;
  const endR = () => (rows[rows.length - 1].c - E) / R;
  const fixed = (k) => {
    for (const b of rows) {
      if (flatMs && ms(b.t) >= flatMs) return (b.o - E) / R;
      if (b.l <= stop0) return -1;
      if (b.h >= E + k * R) return k;
    }
    return endR();
  };
  const trailArm = (tr) => {
    if (!tr) return null;
    const td = trailDist(plan, tr);
    let stop = stop0, hh = E;
    for (const b of rows) {
      if (flatMs && ms(b.t) >= flatMs) return (b.o - E) / R;
      if (b.l <= stop) return (stop - E) / R;
      hh = Math.max(hh, b.h);
      if (hh >= E + tr.afterR * R) stop = Math.max(stop, hh - td);
    }
    return endR();
  };
  const r3 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(3));
  return {
    f1: r3(fixed(1)), f15: r3(fixed(1.5)), f2: r3(fixed(2)), f3: r3(fixed(3)), hold: r3(fixed(Infinity)),
    trail: r3(trailArm(trail ? { ...trail } : null)), trailWide: r3(trailArm(TRAILS.trailWide)), trailTight: r3(trailArm(TRAILS.trailTight)),
  };
}

export function entryOutcome(sim, firedAt) {
  if (!sim) return null;
  const mins = sim.exitT ? (sim.exitT - firedAt) / 60000 : null;
  if (sim.reason === 'stop') return sim.mfe < 0.15 && mins != null && mins <= 10 ? 'instant' : sim.mfe >= 0.15 ? 'reversal' : 'flat';
  if (sim.mfe >= 1) return 'ran';
  return 'flat';
}
