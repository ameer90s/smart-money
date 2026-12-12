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

// Pullback entry: instead of the breakout fill, a buy limit placed `d` R below the entry (d = 0.25, 0.5, 0.75: closer to the stop), valid for `windowMin`
// minutes from the signal. The stop stays where it is, so the risk R shrinks to (limit - stop), and the same trailing rule manages the trade.
// Not filled (the price never came back) = 0R and no trade. A bar that reaches both the limit and the stop counts as a fill then a stop (-1R).
// Spread is charged against the smaller R by the audit. r is in R of the NEW risk, before spread.
export function pullbackArms(bars, fromMs, plan, { flatMs, trail, windowMin = 30, depths = [0.25, 0.5, 0.75] } = {}) {
  const E = plan.entry, stop0 = plan.stop, R0 = plan.R;
  if (!(R0 > 0)) return null;
  const rows = bars.filter((b) => ms(b.t) >= fromMs);
  if (!rows.length) return null;
  const out = {};
  for (const d of depths) {
    const lim = E - d * R0, Rn = lim - stop0;
    if (!(Rn > 0)) { out[d] = null; continue; }
    let fillI = -1;
    for (let i = 0; i < rows.length; i++) {
      const t = ms(rows[i].t);
      if (flatMs && t >= flatMs) break;
      if (t - fromMs > windowMin * 60000) break;
      if (rows[i].l <= lim) { fillI = i; break; }
    }
    if (fillI < 0) { out[d] = { filled: false }; continue; }
    const fb = rows[fillI];
    const minutes = Math.round((ms(fb.t) - fromMs) / 60000);
    if (fb.l <= stop0) { out[d] = { filled: true, min: minutes, R: +Rn.toFixed(4), r: -1, f15: -1 }; continue; }
    const run = (tr, k) => {
      let stop = stop0, hh = lim;
      for (let i = fillI + 1; i < rows.length; i++) {
        const b = rows[i];
        if (flatMs && ms(b.t) >= flatMs) return (b.o - lim) / Rn;
        if (b.l <= stop) return (stop - lim) / Rn;
        if (k && b.h >= lim + k * Rn) return k;
        hh = Math.max(hh, b.h);
        if (tr && hh >= lim + tr.afterR * Rn) { const td = trailDist({ R: Rn, atr5: plan.atr5, entry: lim }, tr); stop = Math.max(stop, hh - td); }
      }
      return (rows[rows.length - 1].c - lim) / Rn;
    };
    const f = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(3));
    out[d] = { filled: true, min: minutes, R: +Rn.toFixed(4), r: f(run(trail, 0)), f15: f(run(null, 1.5)) };
  }
  return out;
}

// Break-even experiment (12 Dec 2026): a full stop at -1R until the price reaches +1R; then half is taken at +1R and the
// stop for the rest moves to entry (0R). A bar that touches the stop and the +1R level is counted as the stop first (conservative).
// Returns gross R (before spread and fee), or null.
export function breakevenArm(bars, fromMs, plan, { flatMs } = {}) {
  const E = plan.entry, R = plan.R, stop0 = plan.stop;
  if (!(R > 0)) return null;
  const rows = bars.filter((b) => ms(b.t) >= fromMs);
  if (!rows.length) return null;
  let armed = false;
  for (const b of rows) {
    if (flatMs && ms(b.t) >= flatMs) { const v = (b.o - E) / R; return armed ? 0.5 + 0.5 * v : v; }
    if (!armed) {
      if (b.l <= stop0) return -1;
      if (b.h >= E + R) armed = true;
    } else if (b.l <= E) {
      return 0.5; // half banked at +1R, the rest stopped at entry
    }
  }
  const v = (rows[rows.length - 1].c - E) / R;
  return armed ? 0.5 + 0.5 * v : v;
}

// Percent-target experiment (12 Dec 2026). Target = entry * (1 + tgt), stop = the plan stop (-1R) until the price reaches
// `be` (a percent above entry), then the stop moves to entry. Full exit at the target; no partials. A bar touching the stop and
// the target in the same bar counts as the stop first (conservative). Returns gross R, or null.
export function pctArm(bars, fromMs, plan, { flatMs, tgt, be = null } = {}) {
  const E = plan.entry, R = plan.R, stop0 = plan.stop;
  if (!(R > 0) || !(tgt > 0)) return null;
  const rows = bars.filter((b) => ms(b.t) >= fromMs);
  if (!rows.length) return null;
  const T = E * (1 + tgt), B = be != null ? E * (1 + be) : null;
  let stop = stop0, armed = false;
  for (const b of rows) {
    if (flatMs && ms(b.t) >= flatMs) return (b.o - E) / R;
    if (b.l <= stop) return (stop - E) / R;
    if (b.h >= T) return (T - E) / R;
    if (B != null && !armed && b.h >= B) { armed = true; stop = E; }
  }
  return (rows[rows.length - 1].c - E) / R;
}

// Early entry experiment (12 Dec 2026, option A): instead of the breakout fill, buy at the close of the first bar (within `lookBack`
// minutes before the signal bar) that closes above session VWAP, while the trigger is still above the price.
// False-bounce guard (confirm = 2): the bar before must also close above VWAP, and the entry bar must close in the upper part of its range
// (not a wick rejection), and the stop must leave at least `minStopAtr` ATR (a stop too tight is just noise).
// confirm = 1 is the unguarded version, measured next to it so we see how many early entries were false.
// Returns { k, t: entry-bar time (ms), e: entry price } or null.
export function earlyEntry(bars, sigIdx, trigger, stop, a5, { lookBack = 30, confirm = 2, posMin = 0.5, minStopAtr = 0.15, vwap } = {}) {
  if (!(a5 > 0) || !vwap) return null;
  const lo = Math.max(1, sigIdx - lookBack);
  for (let k = lo; k <= sigIdx; k++) {
    const b = bars[k];
    if (!b || !(b.c > vwap[k])) continue;
    if (b.c >= trigger) return null; // breakout already happened: no earlier entry
    if (confirm >= 2) {
      const p = bars[k - 1];
      if (!p || !(p.c > vwap[k - 1])) continue;
      const range = b.h - b.l;
      if (range > 0 && (b.c - b.l) / range < posMin) continue;
    }
    if (b.c - stop < minStopAtr * a5) continue;
    return { k, t: ms(b.t), e: +b.c.toFixed(4) };
  }
  return null;
}
