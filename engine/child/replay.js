// Replays one day of 1-minute bars for the child. Causal: a signal on a bar uses only that bar and the ones before it,
// the order is filled at the next bar's open, stop is checked before target inside one bar, and every trade pays the
// round-trip spread plus the fixed fee. One position at a time with the full capital (same sizing as the main program).
import { ms } from '../indicators.js';

export const CAPITAL = 1000, FEE = 2;

function series(bars) {
  const n = bars.length, atr = new Array(n).fill(null), vw = new Array(n);
  let pv = 0, vv = 0;
  const tr = bars.map((b, i) => (i ? Math.max(b.h - b.l, Math.abs(b.h - bars[i - 1].c), Math.abs(b.l - bars[i - 1].c)) : b.h - b.l));
  for (let i = 0; i < n; i++) {
    pv += ((bars[i].h + bars[i].l + bars[i].c) / 3) * bars[i].v; vv += bars[i].v;
    vw[i] = vv > 0 ? pv / vv : bars[i].c;
    if (i >= 13) atr[i] = tr.slice(i - 13, i + 1).reduce((a, x) => a + x, 0) / 14;
  }
  return { atr, vw };
}

const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);

// Does the genome's entry rule fire on bar i? (signal time = the close of bar i)
function fires(g, bars, i, S) {
  const b = bars[i], L = g.lookback, prev = bars.slice(Math.max(0, i - L), i);
  if (prev.length < Math.min(L, 5)) return false;
  const avgV = mean(prev.map((x) => x.v)), hiPrev = Math.max(...prev.map((x) => x.h));
  const volOk = avgV > 0 && b.v >= g.volX * avgV;
  if (g.entry === 'breakout') return b.c > hiPrev && volOk && b.c > S.vw[i];
  if (g.entry === 'reclaim') return i > 0 && bars[i - 1].c < S.vw[i - 1] && b.c > S.vw[i] && volOk;
  // pullback: a run-up in the lookback, then a retrace of pbDepth ATRs from its high and a green bar back above VWAP
  const lo = Math.min(...prev.map((x) => x.l)), a = S.atr[i];
  if (!a) return false;
  const ranUp = hiPrev - lo >= 1.5 * a, retraced = hiPrev - b.l >= g.pbDepth * a;
  return ranUp && retraced && b.c > b.o && b.c > S.vw[i];
}

// One symbol, all non-overlapping trades the genome would take.
export function tradesFor(g, bars, ctx) {
  const { openMs, flatMs, prevClose, firstSeenMs = 0, spread = 0.01, sym = '?' } = ctx;
  if (!bars || bars.length < 25 || !prevClose) return [];
  const S = series(bars), out = [];
  let i = 20;
  while (i < bars.length - 1) {
    const b = bars[i], sig = ms(b.t) + 60000, minAfter = (sig - openMs) / 60000, chg = (b.c / prevClose - 1) * 100;
    if (sig < firstSeenMs || minAfter < g.from || minAfter > g.to || sig >= flatMs - 5 * 60000 || !S.atr[i]
      || chg < g.minChg || chg > g.maxChg || b.c < g.priceMin || b.c > g.priceMax || !fires(g, bars, i, S)) { i++; continue; }
    const nb = bars[i + 1], entry = nb.o + spread / 2, entryMs = ms(nb.t);
    const R = Math.max(g.stopAtr * S.atr[i], entry * 0.0025, 2 * spread);
    let stop = entry - R; const target = entry + g.targetR * R;
    let hi = entry, trailing = false, exit = null, why = 'flat', j = i + 1;
    for (; j < bars.length; j++) {
      const x = bars[j], t = ms(x.t);
      if (t >= flatMs - 60000) { exit = x.o; why = 'flat'; break; }
      if ((t - entryMs) / 60000 >= g.maxHold) { exit = x.o; why = 'time'; break; }
      if (x.l <= stop) { exit = Math.min(stop, x.o); why = trailing ? 'trail' : 'stop'; break; }
      if (x.h >= target) { exit = Math.max(target, x.o); why = 'target'; break; }
      hi = Math.max(hi, x.h);
      if (hi >= entry + g.trailAfterR * R) { trailing = true; if (S.atr[j]) stop = Math.max(stop, hi - g.trailAtr * S.atr[j]); }
    }
    if (exit == null) { const x = bars[bars.length - 1]; exit = x.c; why = 'flat'; j = bars.length - 1; }
    const exitFill = exit - spread / 2, shares = Math.floor((CAPITAL / entry) * 100) / 100;
    const gross = shares * (exitFill - entry), net = gross - FEE;
    out.push({ sym, entryMs, exitMs: ms(bars[Math.min(j, bars.length - 1)].t), entry: +entry.toFixed(4), exit: +exitFill.toFixed(4), R: +R.toFixed(4), r: +((exitFill - entry) / R).toFixed(2), net: +net.toFixed(2), why, shares });
    i = Math.max(j + 1, i + 1); // the next signal can only come from the bar after the exit bar
  }
  return out;
}

// All symbols of the day: take trades in entry order, one position at a time, at most maxTrades, one per symbol.
export function runDay(g, day) {
  const { openMs, flatMs, symbols } = day, all = [];
  for (const s of symbols) all.push(...tradesFor(g, s.bars, { openMs, flatMs, prevClose: s.prevClose, firstSeenMs: s.firstSeenMs, spread: s.spread, sym: s.sym }));
  all.sort((a, b) => a.entryMs - b.entryMs);
  const taken = []; let free = 0; const used = new Set();
  for (const t of all) {
    if (taken.length >= g.maxTrades) break;
    if (t.entryMs < free || used.has(t.sym)) continue;
    taken.push(t); used.add(t.sym); free = t.exitMs + 60000;
  }
  return { trades: taken, net: +taken.reduce((a, t) => a + t.net, 0).toFixed(2) };
}
