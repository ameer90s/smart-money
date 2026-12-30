// Silent paper record of one extra list (30 Dec 2026, user: on its own branch, own recommendations and results, never shown and never alerted, only a report).
// It runs on this branch alone, after the close, from the signals the program recorded that day and the prices really quoted. main does not know it.
import { ms } from './indicators.js';
import { nyToUtc, isoNy, addDays } from './clock.js';

export const PASS = new Set(['prob', 'ev', 'farStop', 'wideSpread']); // logged only, or limits of the main list alone
export const MAX_DAY = 3, FEE = 2, SIZE = 1000;
const at = (t) => new Date(t).toISOString(), good = (q) => q.bp > 0 && q.ap > q.bp;

// The facts of a signal, all known before the buy.
export function facts(s, { spread, bars, spy, qqq }) {
  const T = s.firedAt, done = (b) => ms(b.t) + 60000 <= T, B = (bars || []).filter(done), S = (spy || []).filter(done), Q = (qqq || []).filter((b) => String(b.t).slice(0, 10) < s.day).map((b) => b.c);
  const hi = B.length ? Math.max(...B.map((b) => b.h)) : null, p = s.plan;
  return {
    spread: spread != null && spread <= 0.15,
    market: s.state === 'trendUp' || s.state === 'range',
    candle: p.atr5 > 0 && p.R / p.atr5 <= 1,
    support: s.sup4h != null && s.sup4h <= 15,
    spy: S.length > 0 && S[S.length - 1].c > S[0].o,
    qqq: Q.length >= 6 && Q[Q.length - 1] > Q[Q.length - 6],
    high: hi != null && (hi / p.entry - 1) * 100 <= 1,
  };
}
const SIX = ['market', 'candle', 'support', 'spy', 'qqq', 'high'];
export const RULES = {
  three: { name: 'شروطك الثلاثة', ok: (f) => f.spread && f.market && f.candle },
  klossi: { name: 'كلوسي', ok: (f) => f.spread && SIX.filter((k) => f[k]).length >= 5 },
};
export const usdOf = (buy, sell) => +(SIZE * (sell / buy - 1) - FEE).toFixed(2);

// One open trade at a time, three a day, a stock once a day, a 30 minute pause after two losses in a row, the day ends at -2R (as in the study).
export function mayOpen(done, T, sym) {
  if (done.length >= MAX_DAY) return 'max'; if (done.some((x) => x.sym === sym)) return 'dup'; if (done.some((x) => x.soldAt > T)) return 'busy';
  if (done.reduce((a, x) => a + (x.usd + FEE) / (10 * x.stopPct), 0) <= -2) return 'dayLoss';
  const l = done.slice(-2); return l.length === 2 && l.every((x) => x.usd < 0) && T < l[1].soldAt + 30 * 60000 ? 'cooldown' : null;
}

export async function paperDay(day, signals, api, rule, { close = '16:00' } = {}) {
  const flat = nyToUtc(day, close) - 5 * 60000, open = isoNy(day, '09:30'), rows = [], trades = [];
  const S = signals.filter((s) => (s.setup === 'ORB15' || s.setup === 'EMAX') && s.plan && (s.why || []).every((w) => PASS.has(w))).sort((a, b) => a.firedAt - b.firedAt);
  if (!S.length) return { day, signals: 0, rows, trades };
  const min = await api.bars([...new Set([...S.map((s) => s.sym), 'SPY'])], { timeframe: '1Min', start: open, end: at(flat), feed: 'sip' });
  const qqq = (await api.bars(['QQQ'], { timeframe: '1Day', start: addDays(day, -16), end: day, feed: 'sip', adjustment: 'split' })).QQQ || [];
  const quote = async (sym, a, b) => (await api.quotes(sym, at(a), at(b), 'sip')).filter(good);
  for (const s of S) {
    const before = (await quote(s.sym, s.firedAt - 60000, s.firedAt)).pop(), spread = before ? +((before.ap / before.bp - 1) * 100).toFixed(3) : null;
    const f = facts(s, { spread, bars: min[s.sym], spy: min.SPY, qqq }), row = { sym: s.sym, setup: s.setup, ny: s.firedNy, spread, state: s.state, facts: f, points: SIX.filter((k) => f[k]).length };
    rows.push(row);
    if (!rule.ok(f)) { row.skip = 'rule'; continue; }
    const no = mayOpen(trades, s.firedAt, s.sym); if (no) { row.skip = no; continue; }
    const q = (await quote(s.sym, s.firedAt + 10000, s.firedAt + 130000))[0]; // bought at the ask ten seconds after the signal
    if (!q || ms(q.t) >= flat) { row.skip = 'no quote'; continue; }
    const t = { sym: s.sym, setup: s.setup, ny: s.firedNy, boughtAt: ms(q.t), buy: q.ap, stop: s.plan.stop, stopPct: +((s.plan.R / s.plan.entry) * 100).toFixed(2) }, B = (min[s.sym] || []).filter((b) => ms(b.t) + 60000 > t.boughtAt);
    for (const b of B) {
      if (b.l > t.stop + (q.ap - q.bp) * 2) continue; // the bid may be under the stop while the last trade is not
      const hit = (await quote(s.sym, Math.max(ms(b.t), t.boughtAt), Math.min(ms(b.t) + 60000, flat))).find((x) => x.bp <= t.stop);
      if (hit) { Object.assign(t, { sell: hit.bp, soldAt: ms(hit.t), exit: 'stop' }); break; }
    }
    if (!t.sell) { const e = (await quote(s.sym, flat - 120000, flat)).pop(); if (!e) { row.skip = 'no close quote'; continue; } Object.assign(t, { sell: e.bp, soldAt: flat, exit: 'close' }); }
    t.usd = usdOf(t.buy, t.sell); row.taken = true; trades.push(t);
  }
  return { day, signals: S.length, rows, trades };
}

export function total(days) {
  const T = days.flatMap((d) => d.trades.map((t) => ({ day: d.day, ...t }))), w = T.filter((t) => t.usd > 0), sum = (a) => +a.reduce((x, t) => x + t.usd, 0).toFixed(2);
  return { sessions: days.length, signals: days.reduce((a, d) => a + d.signals, 0), n: T.length, wins: w.length, usd: sum(T), worst: T.length ? Math.min(...T.map((t) => t.usd)) : null, trades: T };
}
