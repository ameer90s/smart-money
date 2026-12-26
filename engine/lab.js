// Strategy lab. Replays past sessions without hindsight (the same 5-minute scan and watchlist
// rules as live) and measures several entry and exit variants side by side, net of fees and
// spread, separately on older sessions (train) and the most recent ones (test). A variant is
// only worth adopting if it holds up on both. Writes lab/latest.json; never touches the model.
import { entryCard } from './entrycard.js';
import { frameAlign } from './frames.js';
import { alpaca } from './alpaca.js';
import { swingStudy } from './swing.js';
import { downEvents, upEvents, rangeEvents } from './regimes.js';
import { sweepArms } from './sweepentry.js';
import { postStopArms, stopBarIndex } from './poststop.js';
import { proScalper } from './profiles.js';
import { scaleArms } from './scaleout.js';
import { breakevenArm, pctArm, earlyEntry } from './arms.js';
import { vwapSeries } from './indicators.js';
import { fetchNewsHistory, newsCounts } from './newshist.js';
import { DYN_STOPS, DYN_TARGETS, DYN_CONFIRM } from './config.js';
import { isoNy, nyToUtc, addDays, ny, hmToMin, minToHm } from './clock.js';
import { buildCtx, detect } from './setups.js';
import { plan as makePlan } from './planner.js';
import { simulate } from './simulate.js';
import { ms, volumeShare } from './indicators.js';
import { recordOf, loadCache } from './shariah.js';
import { tradable } from './universe.js';
import { estSpread, SECTOR_ETFS } from './market.js';
import { dailyContext, scoreSeries, simulateWatch, regimeAt, stateAt } from './backtest.js';
import { scoreBucket, todBucket } from './model.js';
import { writeJSON } from './store.js';
import { log, warn } from './log.js';

const STRUCTURAL = new Set(['stop', 'spread', 'ext']);
const SCAN_STEP_MIN = 5;
const CHUNK = 100;
const IN_PLAY = 50; // a stock is kept for the day once its live score reaches this
const EXITS = { mgmt: null, r1: 1, r15: 1.5, r2: 2 };
// Grid for the dynamic stop/target search: stop distance in 5-minute ATRs x target in R multiples.

export const FAMILIES = {
  base: 'الأنماط الحالية كما هي',
  base10: 'الأنماط الحالية بعد 10:00',
  base10x: 'الأنماط الحالية بعد 10:00 وقريب من VWAP (≤ 1 ATR)',
  orb30: 'اختراق نطاق أول 30 دقيقة',
  vwappb: 'ارتداد من VWAP في سهم صاعد',
  dip: 'شراء الهبوط الحاد تحت VWAP بعد شمعة انعكاس',
  late: 'اختراق أعلى اليوم بعد 14:00',
  sweep: 'سحب السيولة ثم استرداد المستوى (أدنى أمس أو قاع أول 15/30 دقيقة)',
};
export const EXIT_AR = { mgmt: 'الإدارة الحالية (نصف عند الهدف 1 ووقف على الدخول)', r1: 'هدف 1R', r15: 'هدف 1.5R', r2: 'هدف 2R' };
export const FUNNEL_AR = { watch: 'وهو في قائمة المراقبة', inplay: 'من أول ما دخل القائمة لنهاية اليوم' };

// ---------- extra entry families (buy only) ----------
const S = (type, trigger, stopStruct, ctx) => ({ type, label: FAMILIES[type.toLowerCase()] || type, trigger: +trigger.toFixed(4), stopStruct: +stopStruct.toFixed(4), ext: (trigger - ctx.vwap) / ctx.a5 });

export function orb30(ctx) {
  if (ctx.minAfterOpen < 31) return null;
  const r = ctx.rth.slice(0, 30);
  if (r.length < 28) return null;
  const h = Math.max(...r.map((b) => b.h)), l = Math.min(...r.map((b) => b.l));
  if (ctx.rth.slice(30).some((b) => b.c > h)) return null; // first breakout only
  if (ctx.last.c < h - 0.6 * ctx.a5) return null;
  return S('ORB30', h + 0.01, Math.max((h + l) / 2, h - 1.5 * ctx.a5), ctx);
}

export function vwapPullback(ctx, dc) {
  if (ctx.minAfterOpen < 30 || !dc) return null;
  const { rth, vw, a5, last } = ctx;
  const n = rth.length;
  if (rth.filter((b, k) => b.c > vw[k]).length / n < 0.7) return null; // has held above VWAP
  if (last.c / dc.pc - 1 < 0.02) return null;
  const lows = rth.slice(-3).map((b) => b.l);
  if (Math.min(...lows) > vw[n - 1] + 0.3 * a5 || last.c <= vw[n - 1]) return null;
  if (!(last.c > last.o && last.c >= rth[n - 2].h)) return null; // turning back up
  return S('VWAPPB', last.h + 0.01, Math.min(...lows) - 0.1 * a5, ctx);
}

export function dipBuy(ctx) {
  const { rth, vw, a5, last } = ctx;
  const n = rth.length;
  if (n < 20 || last.c > vw[n - 1] - 1.5 * a5) return null;
  if (!(last.c > last.o && last.c > rth[n - 2].h)) return null; // reversal bar
  return S('DIP', last.h + 0.01, Math.min(...rth.slice(-5).map((b) => b.l)) - 0.1 * a5, ctx);
}

export function lateHod(ctx, rvol) {
  if (ctx.minAfterOpen < 270 || !(rvol >= 1.5)) return null;
  if (ctx.last.c <= ctx.vwap || ctx.hod - ctx.last.c > 0.3 * ctx.a5) return null;
  return S('LATE', ctx.hod + 0.01, ctx.hod + 0.01 - ctx.a5, ctx);
}


// Liquidity levels a stop-hunt would target: yesterday's low and the low of the first 15 / 30 minutes.
function levelsOf(ctx, dc) {
  const out = [];
  if (dc && dc.pdl > 0) out.push(['pdl', dc.pdl]);
  if (ctx.rth.length >= 20) out.push(['or15', Math.min(...ctx.rth.slice(0, 15).map((b) => b.l))]);
  if (ctx.rth.length >= 35) out.push(['or30', Math.min(...ctx.rth.slice(0, 30).map((b) => b.l))]);
  return out;
}

// Buy the first close back above a level that was just swept (price pushed below it, then reclaimed).
// Stop sits under the sweep low; the trigger is the high of the reclaim bar.
export function sweepReclaim(ctx, dc) {
  const { rth, a5, last } = ctx;
  const n = rth.length;
  if (n < 20 || !(last.c > last.o)) return null;
  for (const [name, lvl] of levelsOf(ctx, dc)) {
    if (name !== 'pdl' && n < (name === 'or15' ? 20 : 35)) continue;
    const from = Math.max(name === 'pdl' ? 0 : (name === 'or15' ? 15 : 30), n - 9);
    let k = -1;
    for (let j = from; j < n - 1; j++) if (rth[j].l < lvl - 0.1 * a5) { k = j; break; }
    if (k < 0 || !(last.c > lvl)) continue;
    if (rth.slice(k, n - 1).some((b) => b.c > lvl)) continue; // not the first reclaim
    const lowK = Math.min(...rth.slice(k).map((b) => b.l));
    const st = S('SWEEP', last.h + 0.01, lowK - 0.1 * a5, ctx);
    st.lvl = name;
    return st;
  }
  return null;
}

// How recently each level was swept and reclaimed before this signal (bars ago), else null.
function sweepFeat(ctx, dc) {
  const { rth, a5, last } = ctx;
  const n = rth.length, out = {};
  for (const [name, lvl] of levelsOf(ctx, dc)) {
    const start = name === 'pdl' ? 0 : (name === 'or15' ? 15 : 30);
    let k = -1;
    for (let j = n - 2; j >= Math.max(start, n - 60); j--) if (rth[j].l < lvl - 0.1 * a5) { k = j; break; }
    out[name] = k >= 0 && last.c > lvl ? n - 1 - k : null;
  }
  return out;
}

// What the price did after the plan stop was hit: [minutes to stop, best high in R vs entry within 30 min, within 60 min].
function afterStop(bars, fillAt, p, flatMs) {
  let j = -1;
  for (let x = 0; x < bars.length; x++) if (ms(bars[x].t) >= fillAt && bars[x].l <= p.stop) { j = x; break; }
  if (j < 0) return null;
  const tj = ms(bars[j].t);
  let h30 = null, h60 = null;
  for (let x = j + 1; x < bars.length; x++) {
    const t = ms(bars[x].t);
    if (t >= flatMs || t - tj > 60 * 60000) break;
    if (t - tj <= 30 * 60000) h30 = h30 == null ? bars[x].h : Math.max(h30, bars[x].h);
    h60 = h60 == null ? bars[x].h : Math.max(h60, bars[x].h);
  }
  const r = (h) => (h == null ? null : +((h - p.entry) / p.R).toFixed(2));
  return [Math.round((tj - fillAt) / 60000), r(h30), r(h60)];
}


// After the plan stop was hit: [minutes from the stop to the lowest low within 90 minutes, how far that low is below the stop in %,
// the rebound from that low to the highest high within the next 60 minutes in %, the close 60 minutes after the stop versus the stop in %].
export function stopDip(bars, fillAt, p, flatMs) {
  let j = -1;
  for (let x = 0; x < bars.length; x++) if (ms(bars[x].t) >= fillAt && bars[x].l <= p.stop) { j = x; break; }
  if (j < 0) return null;
  const tj = ms(bars[j].t);
  let lowI = j, low = bars[j].l;
  for (let x = j + 1; x < bars.length; x++) {
    const t = ms(bars[x].t);
    if (t >= flatMs || t - tj > 90 * 60000) break;
    if (bars[x].l < low) { low = bars[x].l; lowI = x; }
  }
  const tl = ms(bars[lowI].t);
  let hi = low, c60 = null;
  for (let x = lowI; x < bars.length; x++) {
    const t = ms(bars[x].t);
    if (t >= flatMs || t - tl > 60 * 60000) break;
    hi = Math.max(hi, bars[x].h);
  }
  for (let x = j; x < bars.length; x++) {
    const t = ms(bars[x].t);
    if (t >= flatMs) break;
    if (t - tj <= 60 * 60000) c60 = bars[x].c; else break;
  }
  const pc = (a, b) => +((a / b - 1) * 100).toFixed(2);
  return [Math.round((tl - tj) / 60000), pc(low, p.stop), pc(hi, low), c60 == null ? null : pc(c60, p.stop)];
}


// Hindsight ceiling: best high (in R) reached before the plan stop is hit or flat time. Not attainable live.
function peakSim(bars, fillAt, p, flatMs) {
  const R = p.entry - p.stop; let hh = p.entry, stopped = false;
  for (const b of bars) {
    const t = ms(b.t);
    if (t < fillAt) continue;
    if (t >= flatMs) break;
    if (b.l <= p.stop) { stopped = true; hh = Math.max(hh, Math.min(b.h, p.entry)); break; } // same-bar order unknown: count nothing above entry
    hh = Math.max(hh, b.h);
  }
  return [+((hh - p.entry) / R).toFixed(3), stopped ? 1 : 0];
}

// 25 Dec experiment (user): targets set by the measured chance of reaching them before the stop, not by fixed R multiples.
// pa = best high before the stop, in 5-minute ATRs: [within the first 60 minutes, until the flat time]. Offline, the share of
// similar signals (setup x market state) whose pa reaches a level is that level's confidence.
function peakAtr(bars, fillAt, p, a5, flatMs, mins = 60) {
  let hh = p.entry, h60 = p.entry;
  for (const b of bars) {
    const t = ms(b.t);
    if (t < fillAt) continue;
    if (t >= flatMs) break;
    if (b.l <= p.stop) { const top = Math.min(b.h, p.entry); hh = Math.max(hh, top); if ((t - fillAt) / 60000 < mins) h60 = Math.max(h60, top); break; }
    hh = Math.max(hh, b.h); if ((t - fillAt) / 60000 < mins) h60 = Math.max(h60, b.h);
  }
  return [+((h60 - p.entry) / a5).toFixed(3), +((hh - p.entry) / a5).toFixed(3)];
}
// tc = the live management (near target: a third out and stop to entry; target 1: a third out; target 2; trailing stop; 60-minute time stop),
// result in R of the plan stop, with the near target and target 1 placed at ATR levels instead of R multiples (targets 2 and 3 at
// 1.6x and 2.4x target 1). Keys "near_t1" in ATRs; "0_t1" = no near target. The plan stop is unchanged.
const TC_NEAR = [0, 0.3, 0.4, 0.5, 0.65, 0.8, 1], TC_T1 = [0.6, 0.8, 1, 1.3, 1.7, 2.2];
function confTargets(bars, fillAt, p, a5, flatMs, timeStopMin, trail) {
  const out = {}, E = p.entry;
  for (const an of TC_NEAR) for (const a1 of TC_T1) {
    if (an && a1 < an + 0.15) continue;
    const q = { ...p, exit: undefined, near: an ? { price: E + an * a5 } : null, targets: [1, 1.6, 2.4].map((m) => ({ price: E + m * a1 * a5 })) };
    out[`${an}_${a1}`] = +simulate(bars, fillAt, q, { flatMs, timeStopMin, trail: { ...trail, on: true } }).r.toFixed(3);
  }
  return out;
}

// 25 Dec experiment 2 (user): stop fixed 1.5% under the entry, everything sold at the first target, and that target never nets
// less than +5$ on a 1000$ trade after the 2$ fee and the spread. fx[key] = [result in % of entry, 1 if the target was hit];
// key = which first target (min = the +5$ floor itself, near = plan near target, t1 = plan target 1, aX = X five-minute ATRs,
// pX = +X%), "|d" = held to the flat time instead of the 60-minute time stop.
function fixedStopArms(bars, fillAt, p, a5, flatMs, timeStopMin) {
  const E = p.entry, stop = E * (1 - 0.015), sh = 1000 / E, floor = E + (7 + sh * (p.spread || 0.01)) / sh;
  const T = { min: floor, near: p.near ? p.near.price : E + 1.25 * p.R, t1: p.targets[0].price, a0_5: E + 0.5 * a5, a0_8: E + 0.8 * a5, a1: E + a5, a1_3: E + 1.3 * a5, p1: E * 1.01, p1_5: E * 1.015, p2: E * 1.02, p3: E * 1.03 };
  const out = {};
  for (const [k, t0] of Object.entries(T)) {
    const tg = Math.max(t0, floor);
    for (const [suf, tsm] of [['', timeStopMin], ['|d', 1e6]]) {
      const r = simFixed(bars, fillAt, E, stop, tg, tsm, flatMs);
      out[k + suf] = [+(r * 1.5).toFixed(3), r >= (tg - E) / (E - stop) - 1e-9 ? 1 : 0];
    }
  }
  // 25 Dec (user): the same with a +10$ net floor; keys end in "@10"
  const floor10 = E + (12 + sh * (p.spread || 0.01)) / sh;
  for (const k of ['min', 'near', 't1', 'a0_8', 'a1', 'a1_3', 'p2', 'p3']) {
    const tg = Math.max(k === 'min' ? floor10 : T[k], floor10);
    for (const [suf, tsm] of [['', timeStopMin], ['|d', 1e6]]) {
      const r = simFixed(bars, fillAt, E, stop, tg, tsm, flatMs);
      out[k + '@10' + suf] = [+(r * 1.5).toFixed(3), r >= (tg - E) / (E - stop) - 1e-9 ? 1 : 0];
    }
  }
  out.fp10 = +((floor10 / E - 1) * 100).toFixed(2);
  out.tp = +((Math.max(T.t1, floor) / E - 1) * 100).toFixed(2); out.np = +((Math.max(T.near, floor) / E - 1) * 100).toFixed(2); out.fp = +((floor / E - 1) * 100).toFixed(2);
  return out;
}

// Realistic exit: plan stop until +A R is reached, then a stop that keeps fraction k of the best gain so far (updated after each bar, so no same-bar look-ahead).
function trailGrid(bars, fillAt, p, flatMs) {
  const R = p.entry - p.stop; const out = {};
  for (const A of [0.5, 1, 1.5, 2]) for (const k of [0.5, 0.67, 0.8]) {
    let hh = p.entry, stop = p.stop, res = null, last = p.entry;
    for (const b of bars) {
      const t = ms(b.t);
      if (t < fillAt) continue;
      if (t >= flatMs) { res = (b.o - p.entry) / R; break; }
      if (b.l <= stop) { res = (Math.min(b.o, stop) - p.entry) / R; break; }
      hh = Math.max(hh, b.h); last = b.c;
      if (hh >= p.entry + A * R) stop = Math.max(stop, p.entry + k * (hh - p.entry));
    }
    if (res == null) res = (last - p.entry) / R;
    out[A + '_' + k] = +res.toFixed(3);
  }
  return out;
}

// Bracket grid: fixed-percent stop and target from the entry price (stop checked first inside a bar, conservative). Result in % of entry.
function bracketGrid(bars, fillAt, p, flatMs) {
  const out = {};
  for (const t of [0.3, 0.4, 0.5, 0.75, 1]) for (const st of [0.2, 0.3, 0.4, 0.5, 0.75, 1]) {
    const tp = p.entry * (1 + t / 100), sp = p.entry * (1 - st / 100); let res = null, last = p.entry;
    for (const b of bars) {
      const tm = ms(b.t);
      if (tm < fillAt) continue;
      if (tm >= flatMs) { res = (b.o / p.entry - 1) * 100; break; }
      if (b.l <= sp) { res = -st; break; }
      if (b.h >= tp) { res = t; break; }
      last = b.c;
    }
    if (res == null) res = (last / p.entry - 1) * 100;
    out[t + '_' + st] = +res.toFixed(3);
  }
  return out;
}

// Entry-timing grid: enter at the close of the bar N bars BEFORE the signal bar (N=0 is the signal bar itself) with a fixed-percent bracket. Result in % of that entry price.
function offsetGrid(bars, sigIdx, flatMs) {
  const out = {};
  for (const N of [0, 1, 2, 3, 5, 8, 12]) {
    const k = sigIdx - N; if (k < 1 || !bars[k]) continue;
    const e0 = bars[k].c;
    for (const t of [0.4, 0.5, 0.75]) for (const st of [0.3, 0.4, 0.5]) {
      const tp = e0 * (1 + t / 100), sp = e0 * (1 - st / 100); let res = null, last = e0;
      for (let j = k + 1; j < bars.length; j++) {
        const b = bars[j], tm = ms(b.t);
        if (tm >= flatMs) { res = (b.o / e0 - 1) * 100; break; }
        if (b.l <= sp) { res = -st; break; }
        if (b.h >= tp) { res = t; break; }
        last = b.c;
      }
      if (res == null) res = (last / e0 - 1) * 100;
      out[N + '_' + t + '_' + st] = +res.toFixed(3);
    }
    out[N + '_e'] = +e0.toFixed(4);
  }
  return out;
}

// Guarded early entry (first close above VWAP before the breakout) with a fixed-percent bracket. Result in % of the early entry price; null when no early entry exists.
function earlyBracket(bars, sigIdx, s0, a5, flatMs, confirm) {
  const hit = earlyEntry(bars, sigIdx, s0.trigger, s0.stopStruct, a5, { confirm, vwap: vwapSeries(bars) });
  if (!hit) return null;
  const e0 = hit.e, out = { e: e0, back: sigIdx - hit.k };
  for (const t of [0.4, 0.5, 0.75, 1]) for (const st of [0.3, 0.4, 0.5, 0.75]) {
    const tp = e0 * (1 + t / 100), sp = e0 * (1 - st / 100); let res = null, last = e0;
    for (let j = hit.k + 1; j < bars.length; j++) {
      const b = bars[j], tm = ms(b.t);
      if (tm >= flatMs) { res = (b.o / e0 - 1) * 100; break; }
      if (b.l <= sp) { res = -st; break; }
      if (b.h >= tp) { res = t; break; }
      last = b.c;
    }
    if (res == null) res = (last / e0 - 1) * 100;
    out[t + '_' + st] = +res.toFixed(3);
  }
  return out;
}

// Nearest 4H support below a price: swing lows (lower than 2 neighbours on each side) of 4H bars built from prior sessions' hourly bars (4 consecutive hourly bars, same approximation as frames.js).
function support4h(hourly, day, price) {
  const hr = (hourly || []).filter((b) => b.t.slice(0, 10) < day && b.l != null);
  const g = [];
  for (let i = 0; i < hr.length; i += 4) { const c = hr.slice(i, i + 4); g.push(Math.min(...c.map((b) => b.l))); }
  const w = g.slice(-60); let best = null;
  for (let i = 2; i < w.length - 2; i++) if (w[i] < w[i - 1] && w[i] < w[i - 2] && w[i] <= w[i + 1] && w[i] <= w[i + 2] && w[i] <= price && (best == null || w[i] > best)) best = w[i];
  return best;
}
function supportCard(hourly, day, sigPrice, earlyPrice) {
  const d = (p) => { const sup = support4h(hourly, day, p); return sup == null ? null : +((p - sup) / p * 100).toFixed(2); };
  return { dS: d(sigPrice), dE: earlyPrice ? d(earlyPrice) : null };
}

// Pullback entry: instead of buying at the plan entry, a limit at entry - k*R (waits up to waitMin minutes, cancelled if the plan stop trades first). After the fill the plan stop stays; target = fixed % above the fill price. k=0 is the plan entry itself.
// Returns {k: {f: filled?, [tgt%]: result % of the fill price}} so stop distance shrinks while the target stays the same size.
function pullbackGrid(bars, fillAt, p, flatMs, waitMin = 30) {
  const R = p.entry - p.stop, out = {};
  for (const k of [0, 0.25, 0.5]) {
    const L = p.entry - k * R; let fillT = null, fi = -1;
    for (let j = 0; j < bars.length; j++) {
      const b = bars[j], t = ms(b.t);
      if (t < fillAt) continue;
      if (t >= flatMs || t > fillAt + waitMin * 60000) break;
      if (k === 0) { fillT = t; fi = j; break; }
      if (b.l <= p.stop) break; // plan stop traded first: no entry
      if (b.l <= L) { fillT = t; fi = j; break; }
    }
    const o = { f: fi >= 0 ? 1 : 0 }; if (fi >= 0) o.e = +L.toFixed(4);
    if (fi >= 0) for (const tg of [0.4, 0.75, 1, 1.5]) {
      const tp = L * (1 + tg / 100); let res = null, last = L;
      for (let j = k === 0 ? fi : fi; j < bars.length; j++) {
        const b = bars[j], t = ms(b.t);
        if (t >= flatMs) { res = (b.o / L - 1) * 100; break; }
        if (b.l <= p.stop && !(j === fi && k > 0 && b.l > p.stop)) { res = (p.stop / L - 1) * 100; break; }
        if (j > fi || k === 0) { if (b.h >= tp) { res = tg; break; } }
        else if (b.c >= tp) { res = tg; break; }
        last = b.c;
      }
      if (res == null) res = (last / L - 1) * 100;
      o[tg] = +res.toFixed(3);
    }
    out[k] = o;
  }
  return out;
}

// Longer holds: stop only (no target) until the flat time. 'close' keeps the plan stop; 'trail' trails the high by 1R once +1R was reached.
// Returns [R held to close, R with trailing stop, best excursion in R, worst excursion in R].
function holdSim(bars, fillAt, p, flatMs) {
  const R = p.entry - p.stop; // same definition as simFixed
  let hh = p.entry, lo = p.entry, lastC = p.entry, closeR = null, trailR = null, trailStop = p.stop, trailOn = false;
  for (const b of bars) {
    const t = ms(b.t);
    if (t < fillAt) continue;
    if (t >= flatMs) { if (closeR == null) closeR = (b.o - p.entry) / R; if (trailR == null) trailR = (b.o - p.entry) / R; break; }
    if (closeR == null && b.l <= p.stop) closeR = -1;
    if (trailR == null && b.l <= trailStop) trailR = (trailStop - p.entry) / R;
    hh = Math.max(hh, b.h); lo = Math.min(lo, b.l); lastC = b.c;
    if (trailR == null) { if (hh >= p.entry + R) trailOn = true; if (trailOn) trailStop = Math.max(trailStop, hh - R); }
    if (closeR != null && trailR != null) break;
  }
  if (closeR == null) closeR = (lastC - p.entry) / R;
  if (trailR == null) trailR = (lastC - p.entry) / R;
  return [+closeR.toFixed(3), +trailR.toFixed(3), +((hh - p.entry) / R).toFixed(2), +((lo - p.entry) / R).toFixed(2)];
}


function emaLast(vals, n) { let e = vals[0]; const k = 2 / (n + 1); for (let i = 1; i < vals.length; i++) e = vals[i] * k + e * (1 - k); return e; }
// Moving-average stack as a string, one char per link: price>EMA9, EMA9>EMA20, EMA20>EMA50, EMA50>EMA100, EMA100>EMA200
// on today's 1-minute closes ('1' up, '0' not, '-' not enough bars yet).
export function emaAlign(closes) {
  const n = closes.length, P = [9, 20, 50, 100, 200];
  const e = P.map((x) => (n >= x ? emaLast(closes, x) : null));
  const c = closes[n - 1];
  const link = (a, b) => (a == null || b == null ? '-' : a > b ? '1' : '0');
  return link(c, e[0]) + link(e[0], e[1]) + link(e[1], e[2]) + link(e[2], e[3]) + link(e[3], e[4]);
}
// Same stack on daily closes before this day (EMA 20/50/100/200): '1' = price above that EMA, '-' = history too short.
export function dailyAlign(dailyBars, day, price) {
  const cl = (dailyBars || []).filter((b) => b.t.slice(0, 10) < day).map((b) => b.c);
  return [20, 50, 100, 200].map((x) => (cl.length >= x ? (price > emaLast(cl, x) ? '1' : '0') : '-')).join('');
}
const IP_STOPS = [0.1, 0.2, 0.5, 1];

// Fixed-target exit: stop first when one bar touches both; time stop and flat at the bar open.
export function simFixed(bars, fromMs, entry, stop, target, timeStopMin, flatMs) {
  const R = entry - stop;
  let last = entry;
  for (const b of bars) {
    const t = ms(b.t);
    if (t < fromMs) continue;
    if (t >= flatMs || t - fromMs >= timeStopMin * 60000) return (b.o - entry) / R;
    if (b.l <= stop) return -1;
    if (b.h >= target) return (target - entry) / R;
    last = b.c;
  }
  return (last - entry) / R;
}

// ---------- statistics ----------
const blank = () => ({ n: 0, wins: 0, gross: 0, net: 0, pos: 0, neg: 0 });
function add(st, gross, net) {
  st.n++; st.gross += gross; st.net += net;
  if (net > 0) { st.wins++; st.pos += net; } else st.neg -= net;
}
const fin = (st) => ({ n: st.n, win: st.n ? +(st.wins / st.n).toFixed(3) : null, avgR: st.n ? +(st.gross / st.n).toFixed(3) : null, avgNet: st.n ? +(st.net / st.n).toFixed(3) : null, pf: st.neg > 0 ? +(st.pos / st.neg).toFixed(2) : null, totalNet: +st.net.toFixed(1) });

// ---------- one session ----------
// 12 Dec experiment A: early entry (see earlyEntry in arms.js), managed with the same plan rules and the trailing stop.
// Returns { bars before the breakout, entry, R, r (R before spread), why } or null.
function earlyArm(bars, sigIdx, s0, a5, { flatMs, trail, timeStopMin, confirm, replan }) {
  const hit = earlyEntry(bars, sigIdx, s0.trigger, s0.stopStruct, a5, { confirm, vwap: vwapSeries(bars) });
  if (!hit) return null;
  const p1 = replan({ ...s0, trigger: hit.e });
  if (!(p1.R > 0)) return null;
  const sm = simulate(bars, hit.t + 60000, p1, { flatMs, timeStopMin, trail });
  // Path around the early entry (percent of the entry price): the run-up before it, how far it was from the breakout level, and after it the best high and worst low
  // within 3 / 10 / 30 minutes and to the flat time (h3 / h10 / h30 / hd = [best %, worst %]).
  const e = hit.e, i0 = hit.k, pct = (v) => +((v / e - 1) * 100).toFixed(2);
  const pre = bars.slice(Math.max(0, i0 - 30), i0 + 1);
  const post = [];
  for (let j = i0 + 1; j < bars.length; j++) { if (ms(bars[j].t) >= flatMs) break; post.push(bars[j]); }
  const hz = (n) => { const w = post.slice(0, n); return w.length ? [pct(Math.max(...w.map((b) => b.h))), pct(Math.min(...w.map((b) => b.l)))] : null; };
  const pa = { up30: +((e / Math.min(...pre.map((b) => b.l)) - 1) * 100).toFixed(2), tr: pct(s0.trigger), h3: hz(3), h10: hz(10), h30: hz(30), hd: hz(1e9), stopP: pct(s0.stopStruct) };
  return { k: sigIdx - hit.k, e: +p1.entry.toFixed(4), R: +p1.R.toFixed(4), r: +sm.r.toFixed(3), why: sm.reason, pa };
}

async function labDay(sess, env) {
  const { syms, daily, cfg, record, hourlyBars = {} } = env;
  const day = sess.date;
  const openMs = nyToUtc(day, sess.open);
  const lastRecMin = Math.min(hmToMin(cfg.recTo), hmToMin(sess.close) - 30);
  const toMs = nyToUtc(day, minToHm(lastRecMin));
  const fromMs = nyToUtc(day, cfg.recFrom);
  const flatMs = Math.min(nyToUtc(day, cfg.flatAt), nyToUtc(day, sess.close) - 5 * 60000);
  const tenMs = nyToUtc(day, '10:00');
  const scanTimes = [];
  for (let T = fromMs; T <= toMs; T += SCAN_STEP_MIN * 60000) scanTimes.push(T);
  const rthStart = isoNy(day, sess.open), rthEnd = isoNy(day, sess.close);

  const mk = await alpaca.bars(['SPY', ...SECTOR_ETFS], { timeframe: '1Min', start: rthStart, end: rthEnd, feed: 'sip' });
  const spy = mk.SPY || [];
  const pcOf = (s) => { const d = dailyContext(daily[s], day); return d ? d.pc : null; };
  const spyPc = pcOf('SPY');
  const chgAt = (bars, pc, T) => { let p = null; for (const b of bars) { if (ms(b.t) + 60000 > T) break; p = b.c; } return p && pc ? (p / pc - 1) * 100 : 0; };
  const rel = {};
  const sectorRelAt = (etf) => (T) => { const k = `${etf}|${T}`; if (!(k in rel)) rel[k] = etf && mk[etf] ? chgAt(mk[etf], pcOf(etf), T) - chgAt(spy, spyPc, T) : 0; return rel[k]; };

  const series = {}, keep = {}, dcs = {};
  // Opening-range breakout on the most active stocks (published stocks-in-play variant, long only): rank by the first 5 minutes'
  // volume against the usual volume at that time, then buy a break of the 5-minute high when it closed green, hold to the flat time.
  const ipPool = [];
  const ipCollect = (s, bs, dc, om) => {
    const f = bs.findIndex((b) => ms(b.t) >= om);
    if (f < 0 || bs.length < f + 6 || !(dc.pc > 5) || !(dc.atrD > 0.5) || !(dc.avgVol > 0)) return;
    const o5 = bs.slice(f, f + 5);
    const v5 = o5.reduce((a, b) => a + b.v, 0);
    const r5 = v5 / (dc.avgVol * volumeShare(5));
    if (r5 > 1) ipPool.push({ s, r5, f, bars: bs, orh: Math.max(...o5.map((b) => b.h)), green: o5[4].c > o5[0].o, dc });
  };
  for (let i = 0; i < syms.length; i += CHUNK) {
    const part = syms.slice(i, i + CHUNK);
    const bars = await alpaca.bars(part, { timeframe: '1Min', start: rthStart, end: rthEnd, feed: 'sip' });
    for (const s of part) {
      const dc = dailyContext(daily[s], day);
      if (!dc || !bars[s] || !bars[s].length) continue;
      const rec = recordOf(s);
      const ser = scoreSeries(bars[s], dc, openMs, scanTimes, sectorRelAt(rec && rec.sector !== 'SPY' ? rec.sector : null));
      series[s] = ser; dcs[s] = dc;
      ipCollect(s, bars[s], dc, openMs);
      if (ser.some((f) => f && f.score >= IN_PLAY)) keep[s] = bars[s];
    }
  }
  ipPool.sort((a, b) => b.r5 - a.r5);
  ipPool.slice(0, 20).forEach((c, rank) => {
    if (!c.green) return;
    const trig = c.orh + 0.01;
    let fillIdx = -1;
    for (let j = c.f + 5; j < c.bars.length; j++) { if (ms(c.bars[j].t) >= flatMs) break; if (c.bars[j].h >= trig) { fillIdx = j; break; } }
    if (fillIdx < 0) return;
    const entry = Math.max(trig, c.bars[fillIdx].o), fillAt = ms(c.bars[fillIdx].t);
    const g = {};
    for (const m of IP_STOPS) {
      const Rm = m * c.dc.atrD;
      if (!(Rm > 0 && entry - Rm > 0)) continue;
      g[m] = [+simFixed(c.bars, fillAt, entry, entry - Rm, entry + 1000 * Rm, 100000, flatMs).toFixed(3), +Rm.toFixed(4)];
    }
    env.ipRows.push({ d: day, s: c.s, rank: rank + 1, r5: +c.r5.toFixed(2), e: +entry.toFixed(4), atrD: +c.dc.atrD.toFixed(4), sp: estSpread(entry, env.advOf[c.s]), et: +(ny(fillAt).min / 60).toFixed(2), chg: +((entry / c.dc.pc - 1) * 100).toFixed(2), g });
  });
  // Regime ideas (see regimes.js): scanned on the 100 stocks with the highest opening volume, each event tagged with the market state at entry.
  for (const c of ipPool.slice(0, 100)) {
    const evs = [...downEvents(c.bars, c.f, flatMs), ...upEvents(c.bars, c.f, flatMs, c.dc.pc), ...rangeEvents(c.bars, c.f, flatMs, c.dc.pc)];
    for (const v of evs) {
      const T = ms(c.bars[v.i].t);
      env.regRows.push({ d: day, s: c.s, k: v.k, p: v.p, st: stateAt(spy, spyPc, T, openMs), et: +(ny(T).min / 60).toFixed(2), e: +v.e.toFixed(4), c: +((estSpread(v.e, env.advOf[c.s]) / v.e) * 100).toFixed(3), g: v.g });
    }
  }
  const windows = simulateWatch(series, scanTimes, cfg, flatMs);
  let trades = 0;
  for (const s of Object.keys(windows)) {
    const bars = keep[s];
    if (!bars) continue;
    const dc = dcs[s], ser = series[s], wins = windows[s];
    const inplayFrom = wins[0][0];
    const adv = env.advOf[s];
    const spread = (px) => estSpread(px, adv);
    const used = new Set();
    const first = bars.findIndex((b) => ms(b.t) >= openMs);
    if (first < 0) continue;
    let cumV = 0;
    for (let i = first; i < bars.length - 1; i++) {
      cumV += bars[i].v;
      if (i < first + 2) continue;
      const t = ms(bars[i].t), tc = t + 60000;
      if (t >= toMs) break;
      if (tc < fromMs || tc < inplayFrom) continue;
      const inWatch = wins.some(([a, b]) => tc >= a && tc < b);
      const ctx = buildCtx(bars.slice(0, i + 1), openMs, { pdh: dc.pdh, atrD: dc.atrD });
      if (!ctx) continue;
      const rvol = dc.avgVol > 0 ? cumV / (dc.avgVol * volumeShare(Math.max(1, ctx.minAfterOpen))) : null;
      // Sweep entry arms (measurement only): reclaim entry vs resting buys under the sweep low, one event per stock, day and level.
      const swSt = sweepReclaim(ctx, dc);
      if (swSt && !used.has(`sw|${swSt.lvl}`)) {
        used.add(`sw|${swSt.lvl}`);
        env.swRows.push({ d: day, s, lv: swSt.lvl, e: +swSt.trigger.toFixed(4), a5: +ctx.a5.toFixed(4), sp: spread(swSt.trigger), st: stateAt(spy, spyPc, tc, openMs), et: +(ny(tc).min / 60).toFixed(2), arms: sweepArms(bars, i, swSt, ctx.a5, { timeStopMin: cfg.timeStopMin, flatMs, simFixed }) });
      }
      const cands = [];
      for (const st of detect(ctx)) {
        if (st.type === 'DIP') continue; // measured as its own family below
        const fams = ['base'];
        if (tc >= tenMs) { fams.push('base10'); if (st.ext <= 1.0) fams.push('base10x'); }
        cands.push({ setup: st, fams });
      }
      for (const [fam, st] of [['orb30', orb30(ctx)], ['vwappb', vwapPullback(ctx, dc)], ['dip', dipBuy(ctx)], ['late', lateHod(ctx, rvol)], ['sweep', sweepReclaim(ctx, dc)]]) if (st) cands.push({ setup: st, fams: [fam] });
      if (!cands.length) continue;
      let sc = 0;
      scanTimes.forEach((T, k) => { if (T <= tc && ser[k]) sc = ser[k].score; });
      for (const c of cands) {
        const s0 = c.setup;
        const R0 = s0.trigger - s0.stopStruct;
        let fillAt = null;
        for (let j = i + 1; j <= Math.min(i + 3, bars.length - 1); j++) {
          const b = bars[j];
          if (b.h < s0.trigger) continue;
          if (b.o > s0.trigger + 0.25 * R0) break;
          fillAt = ms(b.t); break;
        }
        if (fillAt == null) continue;
        const funnels = inWatch ? ['watch', 'inplay'] : ['inplay'];
        const todo = [];
        for (const fam of c.fams) for (const fu of funnels) { const k = `${fam}|${fu}|${s0.type}`; if (!used.has(k)) { used.add(k); todo.push([fam, fu]); } }
        const firstOfType = !used.has(`row|${s0.type}`);
        if (!todo.length && !firstOfType) continue;
        const regime = regimeAt(spy, spyPc, fillAt, openMs);
        const mstate = stateAt(spy, spyPc, fillAt, openMs);
        const p = makePlan(s0, ctx, { spread: spread(s0.trigger) }, { ...cfg, nearR: 0 }, { score: sc, regime }); // lab baseline: no near target
        const fails = p.fails.filter((f) => STRUCTURAL.has(f));
        const out = {};
        let mgReason = null;
        for (const [ex, k] of Object.entries(EXITS)) {
          if (k == null) { const sm = simulate(bars, fillAt, p, { flatMs, timeStopMin: cfg.timeStopMin }); out[ex] = sm.r; mgReason = sm.reason; }
          else out[ex] = simFixed(bars, fillAt, p.entry, p.stop, p.entry + k * p.R, cfg.timeStopMin, flatMs);
        }
        out.trail = simulate(bars, fillAt, p, { flatMs, timeStopMin: cfg.timeStopMin, trail: { ...cfg.trail, on: true } }).r; // same management plus the trailing stop (measured next to mgmt)
        // 26 Dec (user: a realistic run of the account): the live plan exactly as the program makes it (its near target included) with the
        // trailing stop, plus when the trade was filled and closed, so trades can be replayed in order, one at a time, on a real balance.
        const pLive = makePlan(s0, ctx, { spread: spread(s0.trigger) }, cfg, { score: sc, regime });
        const smLive = pLive.R > 0 ? simulate(bars, fillAt, pLive, { flatMs, timeStopMin: cfg.timeStopMin, trail: { ...cfg.trail, on: true } }) : null;
        const liveRun = smLive ? [+smLive.r.toFixed(3), +pLive.R.toFixed(4), +pLive.entry.toFixed(4), fillAt, smLive.exitT || null, smLive.reason] : null;
        if (firstOfType) {
          // One row per stock, day and setup (first fill), with everything needed to re-cost and
          // re-filter offline: plan stop and two wider stops, each with fixed 1R/1.5R/2R exits.
          used.add(`row|${s0.type}`);
          const wide = (Rw) => ({ R: +Rw.toFixed(4), r1: +simFixed(bars, fillAt, p.entry, p.entry - Rw, p.entry + Rw, cfg.timeStopMin, flatMs).toFixed(3), r15: +simFixed(bars, fillAt, p.entry, p.entry - Rw, p.entry + 1.5 * Rw, cfg.timeStopMin, flatMs).toFixed(3), r2: +simFixed(bars, fillAt, p.entry, p.entry - Rw, p.entry + 2 * Rw, cfg.timeStopMin, flatMs).toFixed(3) });
          // Gross R of every (stop, target) pair, fixed stop distance s*ATR, single target k*R, same time stop.
          const grid = () => DYN_STOPS.map((sa) => DYN_TARGETS.map((k) => { const Rg = sa * ctx.a5; return +simFixed(bars, fillAt, p.entry, p.entry - Rg, p.entry + k * Rg, cfg.timeStopMin, flatMs).toFixed(3); }));
          // Delayed entry: the price must close at or above the trigger on every bar for d minutes after the fill, then
          // we enter at the next open (if not already too extended). Fixed 1.5R target, same structural stop.
          const confirm = () => DYN_CONFIRM.map((dm) => {
            const t0 = fillAt + dm * 60000;
            let held = true, entry2 = null;
            for (const b of bars) {
              const bt = ms(b.t);
              if (bt < fillAt) continue;
              if (bt < t0) { if (b.c < s0.trigger || b.l <= p.stop) { held = false; break; } continue; }
              entry2 = b.o; break;
            }
            if (!held || entry2 == null || entry2 > s0.trigger + 0.25 * R0 || entry2 <= p.stop) return null;
            const R2 = entry2 - p.stop;
            return [+simFixed(bars, t0, entry2, p.stop, entry2 + 1.5 * R2, cfg.timeStopMin, flatMs).toFixed(3), +R2.toFixed(4), +entry2.toFixed(4)];
          });
          env.rows.push({
            d: day, s, ty: s0.type, fams: c.fams, w: inWatch ? 1 : 0, e: p.entry, R: +p.R.toFixed(4), sp: p.spread, a5: +ctx.a5.toFixed(4),
            ext: +s0.ext.toFixed(2), chg: +((ctx.last.c / dc.pc - 1) * 100).toFixed(2), rv: rvol == null ? null : +rvol.toFixed(2), sc, ma: Math.round(ctx.minAfterOpen), rg: regime, st: mstate,
            dv: +((ctx.vwap - ctx.last.c) / ctx.a5).toFixed(2), fails, pro: proScalper(cfg, { plan: p, it: null, now: 0 }).fails, // Pro Scalper rules without the chase part (no watchlist in the lab)
            et: +(ny(fillAt).min / 60).toFixed(2), xr: mgReason, // entry time (NY hour) and how the managed exit ended
            x: Object.fromEntries(Object.entries(out).map(([k, v]) => [k, +v.toFixed(3)])),
            w1: wide(Math.max(p.R, ctx.a5)), w2: wide(Math.max(p.R, 0.01 * p.entry)),
            g: grid(),
            cf: confirm(),
            n2: pctArm(bars, fillAt, p, { flatMs, tgt: 0.004 + (p.spread || 0) / p.entry }), // 16 Dec experiment: full exit at the price that nets +2$ on a 1000$ trade (0.4% + spread covers the 2$ fee), stop at the plan stop
            pc: { t1: pctArm(bars, fillAt, p, { flatMs, tgt: 0.01 }), t2be1: pctArm(bars, fillAt, p, { flatMs, tgt: 0.02, be: 0.01 }), t2: pctArm(bars, fillAt, p, { flatMs, tgt: 0.02 }) }, // 12 Dec: target +1% / +2% (+2% with stop to entry at +1%)
            eg: earlyArm(bars, i, s0, ctx.a5, { flatMs, trail: { ...cfg.trail, on: true }, timeStopMin: cfg.timeStopMin, confirm: 2, replan: (s1) => makePlan(s1, ctx, { spread: spread(s1.trigger) }, { ...cfg, nearR: 0 }, { score: sc, regime }) }), // 12 Dec experiment A: entry at first close above VWAP (guarded)
            ea1: earlyArm(bars, i, s0, ctx.a5, { flatMs, trail: { ...cfg.trail, on: true }, timeStopMin: cfg.timeStopMin, confirm: 1, replan: (s1) => makePlan(s1, ctx, { spread: spread(s1.trigger) }, { ...cfg, nearR: 0 }, { score: sc, regime }) }), // same without the guard (to see the false-entry share)
            be: breakevenArm(bars, fillAt, p, { flatMs }), // 12 Dec experiment: -1R until +1R, half out at +1R, rest at entry
            s4: supportCard(hourlyBars[s], day, p.entry, (() => { const h = earlyEntry(bars, i, s0.trigger, s0.stopStruct, ctx.a5, { confirm: 2, vwap: vwapSeries(bars) }); return h ? h.e : null; })()),
            pb: pullbackGrid(bars, fillAt, p, flatMs),
            eb: earlyBracket(bars, i, s0, ctx.a5, flatMs, 2),
            eb1: earlyBracket(bars, i, s0, ctx.a5, flatMs, 1),
            bo: offsetGrid(bars, i, flatMs),
            bg: bracketGrid(bars, fillAt, p, flatMs),
            tg: trailGrid(bars, fillAt, p, flatMs),
            pk: peakSim(bars, fillAt, p, flatMs),
            liveRun,
            pa: peakAtr(bars, fillAt, p, ctx.a5, flatMs), tc: confTargets(bars, fillAt, p, ctx.a5, flatMs, cfg.timeStopMin, cfg.trail),
            fx: fixedStopArms(bars, fillAt, p, ctx.a5, flatMs, cfg.timeStopMin),
            hd: holdSim(bars, fillAt, p, flatMs), gap: +((bars[first].o / dc.pc - 1) * 100).toFixed(2), rs: +(((ctx.last.c / dc.pc - 1) * 100) - chgAt(spy, spyPc, fillAt)).toFixed(2),
            ag: s0.age != null ? s0.age : null, ea: emaAlign(bars.slice(first, i + 1).map((b) => b.c)), ed: dailyAlign(daily[s], day, ctx.last.c), fr: frameAlign({ rth: bars.slice(first, i + 1), hourly: hourlyBars[s] || [], day }), en: entryCard(ctx, s0, { price: p.entry }),
            ss: +sectorRelAt((recordOf(s) || {}).sector && recordOf(s).sector !== 'SPY' ? recordOf(s).sector : null)(fillAt).toFixed(2), // sector ETF change minus SPY change at entry
            fa: fillAt, sw: sweepFeat(ctx, dc), aft: afterStop(bars, fillAt, p, flatMs), sd: stopDip(bars, fillAt, p, flatMs), pd: postStopArms(bars, stopBarIndex(bars, fillAt, p.stop), p.stop, ctx.a5, flatMs), lv: s0.lvl || null,
            so: scaleArms(bars, fillAt, p, flatMs, cfg.timeStopMin),
          });
        }
        if (!todo.length || fails.length) continue;
        const costR = ((2 * cfg.feePerSide) / (cfg.capital / p.entry) + p.spread) / p.R;
        const meta = { day, regime, state: mstate || 'none', tod: todBucket(ctx.minAfterOpen), score: scoreBucket(sc), type: s0.type };
        for (const [fam, fu] of todo) for (const ex of Object.keys(EXITS)) record(`${fam}|${ex}|${fu}`, meta, out[ex], out[ex] - costR);
        trades++;
      }
    }
  }
  return { inPlay: Object.keys(keep).length, watched: Object.keys(windows).length, trades };
}

export async function runLab(universe, cfg, { days = 90, testDays = 30, budgetMs = 300 * 60000 } = {}) {
  const t0 = Date.now();
  loadCache();
  const list = tradable(universe, false);
  const syms = list.map((x) => x.s);
  const advOf = Object.fromEntries(list.map((x) => [x.s, x.adv]));
  const today = addDays('2026-08-18', 1); // 26 Dec: older sessions never used before, as an unseen test (ends 2026-08-18)
  const cal = await alpaca.calendar(addDays(today, -Math.ceil(days * 1.6) - 7), addDays(today, -1));
  const sessions = cal.filter((c) => c.date < today).slice(-days);
  const testSet = new Set(sessions.slice(-testDays).map((c) => c.date));
  const daily = await alpaca.bars([...syms, 'SPY', ...SECTOR_ETFS], { timeframe: '1Day', start: isoNy(addDays(sessions[0].date, -330), '00:00'), end: isoNy(sessions[sessions.length - 1].date, '20:00'), feed: 'sip' });

  // Hourly bars for the 5m/15m/1H/4H card (the 4H frame is built from them), fetched once for the whole window.
  let hourlyBars = {};
  try {
    const hb = await alpaca.bars(syms, { timeframe: '1Hour', start: isoNy(addDays(sessions[0].date, -45), '00:00'), end: isoNy(sessions[sessions.length - 1].date, '20:00'), feed: 'sip' });
    for (const [k, v] of Object.entries(hb)) hourlyBars[k] = v.map((b) => ({ t: b.t, c: b.c, h: b.h, l: b.l }));
  } catch (e) { warn('lab hourly', e); }

  const stats = {};
  const get = (key) => (stats[key] = stats[key] || { train: blank(), test: blank(), all: blank(), regime: {}, state: {}, tod: {}, score: {}, type: {}, month: {} });
  const record = (key, m, gross, net) => {
    const s = get(key);
    add(s[testSet.has(m.day) ? 'test' : 'train'], gross, net); add(s.all, gross, net);
    for (const [dim, v] of [['regime', m.regime], ['state', m.state], ['tod', m.tod], ['score', m.score], ['type', m.type], ['month', m.day.slice(0, 7)]]) add((s[dim][v] = s[dim][v] || blank()), gross, net);
  };
  const perDay = [];
  const rows = [];
  const ipRows = [];
  const regRows = [];
  const swRows = [];
  for (const sess of sessions.slice().reverse()) { // newest first, so a cut-off still covers the test set
    if (Date.now() - t0 > budgetMs) { warn('lab', 'time budget reached'); break; }
    try {
      const r = await labDay(sess, { syms, daily, hourlyBars, cfg, record, advOf, rows, ipRows, regRows, swRows });
      perDay.push({ day: sess.date, ...r });
      log(`lab ${sess.date}: ${r.inPlay} in play, ${r.watched} watched, ${r.trades} trades`);
    } catch (e) { warn(`lab ${sess.date}`, e); }
  }
  const variants = Object.entries(stats).map(([key, s]) => {
    const [fam, exit, funnel] = key.split('|');
    const dimFin = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, fin(v)]));
    return { key, fam, exit, funnel, label: FAMILIES[fam], exitLabel: EXIT_AR[exit], funnelLabel: FUNNEL_AR[funnel], train: fin(s.train), test: fin(s.test), all: fin(s.all), regime: dimFin(s.regime), state: dimFin(s.state), tod: dimFin(s.tod), score: dimFin(s.score), type: dimFin(s.type), month: dimFin(s.month) };
  }).sort((a, b) => (b.test.avgNet ?? -9) - (a.test.avgNet ?? -9));
  const out = {
    at: Date.now(), version: 1, sessions: sessions.length, done: perDay.length, from: sessions[0] && sessions[0].date, to: sessions[sessions.length - 1] && sessions[sessions.length - 1].date,
    testFrom: [...testSet].sort()[0], symbols: syms.length, costs: { feePerSide: cfg.feePerSide, capital: cfg.capital }, minutes: Math.round((Date.now() - t0) / 60000),
    perDay, variants,
  };
  // News catalyst measurement: Finnhub story timestamps for the symbols seen, rows get nw = [24h, pre-open, 60min] story counts.
  let newsMap = {};
  try {
    const last = sessions[sessions.length - 1].date;
    const order = [...new Set(rows.map((r) => r.s)), ...syms];
    const nh = await fetchNewsHistory([...new Set(order)], addDays(last, -180), last);
    newsMap = nh.map;
    for (const r of rows) r.nw = newsCounts(newsMap[r.s], r.fa, nyToUtc(r.d, '09:30'));
    writeJSON('lab-old1/news-meta.json', { at: Date.now(), ...nh.stats, rowsCovered: rows.filter((r) => r.nw).length, rows: rows.length });
  } catch (e) { warn('news history', e); }
  writeJSON('lab-old1/latest.json', out);
  writeJSON('lab-old1/trades-latest.json', { at: out.at, testFrom: out.testFrom, costs: out.costs, rows });
  try { writeJSON('lab-old1/swing-latest.json', { at: out.at, ...swingStudy(Object.fromEntries(syms.map((x) => [x, daily[x] || []])), { feePerSide: cfg.feePerSide, capital: cfg.capital, spy: daily.SPY, newsAt: (sym, day) => (newsMap[sym] ? newsCounts(newsMap[sym], nyToUtc(day, '09:30'), nyToUtc(day, '09:30'))[0] : null) }) }); } catch (e) { warn('swing', e); }
  writeJSON('lab-old1/regimes-latest.json', { at: out.at, testFrom: out.testFrom, rows: regRows });
  writeJSON('lab-old1/sweepentry-latest.json', { at: out.at, testFrom: out.testFrom, rows: swRows });
  try { writeJSON('lab-old1/poststop-latest.json', { at: out.at, testFrom: out.testFrom, k: [0.25, 0.5, 1, 1.5], rows: rows.filter((r) => r.pd).map((r) => ({ d: r.d, s: r.s, ty: r.ty, et: r.et, fa: r.fa, a5: r.a5, e: r.e, R: r.R, sp: r.sp, st: r.st, rg: r.rg, sd: r.sd, pd: r.pd })) }); } catch (e) { warn('poststop', e); }
  writeJSON('lab-old1/orbip-latest.json', { at: out.at, testFrom: out.testFrom, costs: out.costs, stops: IP_STOPS, rows: ipRows });
  writeJSON(`lab-old1/${today}-${ny().hm.replace(':', '')}.json`, out);
  log(`lab: ${perDay.length} sessions, ${variants.length} variants in ${out.minutes} min`);
  return out;
}
