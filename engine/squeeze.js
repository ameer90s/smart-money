// Silent list of the user's VWAP squeeze (31 Dec 2026, user: on its own branch, no effect on main, recommendations recorded, exit plan starting at +1%).
// Before the open: the VWAP band (from 4:00, one deviation) tightened, the stock touched both sides after that and the band is still tight at 9:25.
// The stock rose less than 4% yesterday and closed at least 30% under its year high. Buy after the open only if the upper side breaks first, spread 0.5% at most.
import { ms } from './indicators.js';
import { nyToUtc, isoNy } from './clock.js';

export const R = { tight: 0.12, still: 1.3, up: 0.04, far: -0.3, spread: 0.5, under: 0.01, arm: 0.01, lock: 0.002, target: 0.05, size: 1000, fee: 2, until: '11:30', delay: 10000 };
const at = (t) => new Date(t).toISOString(), med = (a) => { const s = [...a].sort((x, y) => x - y), n = s.length; return n ? (s[(n - 1) >> 1] + s[n >> 1]) / 2 : null; };
export const usdOf = (buy, sell) => +(R.size * (sell / buy - 1) - R.fee).toFixed(2);

// 5-minute candles of the day from 4:00 that ended by 9:25 -> the band, or null when the shape is not there. range = the usual daily range (0.05 = 5%).
export function shape(bars, day, range) {
  const T0 = nyToUtc(day, '04:00'), end = nyToUtc(day, '09:25'), B = bars.filter((b) => ms(b.t) >= T0 && ms(b.t) + 300000 <= end); if (B.length < 6 || !(range > 0)) return null;
  let V = 0, PV = 0, P2 = 0; const X = B.map((b, i) => { const p = (b.h + b.l + b.c) / 3, v = b.v || 0; V += v; PV += p * v; P2 += p * p * v; const m = PV / V, s = Math.sqrt(Math.max(P2 / V - m * m, 0)); return { lo: m - s, hi: m + s, vwap: m, w: i >= 3 ? (2 * s) / m : null, low: i >= 3 && b.l <= m - s, high: i >= 3 && b.h >= m + s }; });
  const W = X.filter((x) => x.w != null); if (W.length < 3) return null;
  const min = Math.min(...W.map((x) => x.w)), k = X.findIndex((x) => x.w === min), z = X[X.length - 1], A = X.slice(k);
  if (!(min / range <= R.tight) || !(z.w < R.still * min) || !A.some((x) => x.low) || !A.some((x) => x.high)) return null;
  return { lo: z.lo, hi: z.hi, vwap: z.vwap, width: +(z.w * 100).toFixed(3), min: +(min * 100).toFixed(3) };
}
// What is known from the daily candles before today.
export function before(daily) {
  const D = daily, n = D.length; if (n < 120) return null; const c = D[n - 1].c, y = D.slice(-252), l = D.slice(-20);
  return { close: c, move: c / D[n - 2].c - 1, far: c / Math.max(...y.map((b) => b.h)) - 1, range: med(l.map((b) => (b.h - b.l) / b.o)), money: med(l.map((b) => b.c * b.v)) };
}
export const liquid = (b) => !!b && b.money >= 15e6 && b.close >= 5;
export const wanted = (b) => b.move > 0 && b.move < R.up && b.far <= R.far;

const fine = (q) => q.bp > 0 && q.ap > q.bp, pct = (q) => (q.ap / q.bp - 1) * 100;
// The first moment after the open when the bid stands on the upper side with a fair spread, unless the lower side broke before it. Bought at the ask ten seconds later.
export async function entry(sym, day, z, min, quote) {
  const open = nyToUtc(day, '09:30'), stopAt = nyToUtc(day, R.until);
  for (const b of min) {
    const t = ms(b.t); if (t < open || t >= stopAt) continue; const up = b.h >= z.hi * 1.0005, dn = b.l <= z.lo * 0.9995; if (!up && !dn) continue;
    if (!up) return { skip: 'lower first' };
    let wide = false;
    for (const q of (await quote(sym, t, t + 60000)).filter(fine)) {
      if (dn && q.ap <= z.lo && pct(q) <= R.spread) return { skip: 'lower first' };
      if (q.bp < z.hi) continue; if (pct(q) > R.spread) { wide = true; continue; }
      const T = ms(q.t), f = (await quote(sym, T + R.delay, T + R.delay + 60000)).find((x) => fine(x) && pct(x) <= 1); if (!f) return { skip: 'no quote' };
      return { firedAt: T, spread: +pct(q).toFixed(3), ask: q.ap, boughtAt: ms(f.t), buy: f.ap };
    }
    if (dn) return { skip: 'lower first' }; if (wide && t >= open + 4 * 60000) return { skip: 'wide spread' };
  }
  return { skip: 'no break' };
}
// The plan: stop 1% under the lower side. At +1% the stop goes up to the buy price plus the fees. Sold at +5% or five minutes before the close.
// Two others are kept beside it for the comparison: sold whole at +1%, and never moved.
export async function follow(sym, x, z, min, flat, quote) {
  const buy = x.buy, S0 = z.lo * (1 - R.under), L = { plan: { stop: S0 }, sell1: { stop: S0 }, hold: { stop: S0 } }, up1 = buy * (1 + R.arm), up5 = buy * (1 + R.target); let best = 0;
  const live = () => Object.values(L).some((p) => !p.sell), out = (p, sell, t, exit) => Object.assign(p, { sell, soldAt: t, exit, usd: usdOf(buy, sell) });
  for (const b of min) {
    const t = ms(b.t); if (t + 60000 <= x.boughtAt || t >= flat || !live()) continue;
    if (t >= x.boughtAt) best = Math.max(best, b.h / buy - 1);
    const hs = Math.max(...Object.values(L).filter((p) => !p.sell).map((p) => p.stop)), next = L.plan.armed || L.plan.sell ? up5 : up1; // quotes are read only in the minutes where something can happen
    if (b.l > hs * 1.003 && b.h < next * 0.998) continue;
    for (const q of (await quote(sym, Math.max(t, x.boughtAt), Math.min(t + 60000, flat))).filter((q) => fine(q) && pct(q) <= 1)) {
      for (const [k, p] of Object.entries(L)) { if (p.sell) continue; const T = ms(q.t);
        if (q.bp <= p.stop) { out(p, q.bp, T, p.armed ? 'even' : 'stop'); continue; }
        if (q.bp >= up1 && k === 'sell1') { out(p, q.bp, T, 'target1'); continue; }
        if (k === 'plan') { if (q.bp >= up5) { out(p, q.bp, T, 'target5'); continue; } if (q.bp >= up1 && !p.armed) { p.armed = T; p.stop = Math.max(p.stop, buy * (1 + R.lock)); } } }
      if (!live()) break;
    }
  }
  if (live()) { const e = (await quote(sym, flat - 120000, flat)).filter(fine).pop(); if (!e) return null; for (const p of Object.values(L)) if (!p.sell) out(p, e.bp, flat, 'close'); }
  return { ...L, best: +(best * 100).toFixed(2) };
}

export async function squeezeDay(day, symbols, dailyOf, api, { close = '16:00', all = false } = {}) {
  const flat = nyToUtc(day, close) - 5 * 60000, know = {}; for (const s of symbols) { const b = before(dailyOf(s, day)); if (liquid(b) && (all || wanted(b))) know[s] = b; }
  const five = await api.bars(Object.keys(know), { timeframe: '5Min', start: isoNy(day, '04:00'), end: isoNy(day, '09:24'), feed: 'sip' }), recs = [], quote = (s, a, b) => (b <= a ? [] : api.quotes(s, at(a), at(b), 'sip'));
  for (const s of Object.keys(know).sort()) {
    const k = know[s], z = shape(five[s] || [], day, k.range); if (!z) continue; const r = { sym: s, wanted: wanted(k), upper: +z.hi.toFixed(4), lower: +z.lo.toFixed(4), stop: +(z.lo * (1 - R.under)).toFixed(4), width: z.width, yesterday: +(k.move * 100).toFixed(2), far: +(k.far * 100).toFixed(1) }; recs.push(r);
    r.ref = (five[s] || []).slice(-1)[0].c; if (!r.wanted) { r.skip = 'day condition'; continue; } const min = (await api.bars([s], { timeframe: '1Min', start: isoNy(day, '09:30'), end: at(flat), feed: 'sip' }))[s] || [], x = await entry(s, day, z, min, quote);
    if (x.skip) { r.skip = x.skip; continue; } const f = await follow(s, x, z, min, flat, quote); if (!f) { r.skip = 'no close quote'; continue; } Object.assign(r, x, f);
  }
  return { day, recs };
}
export function total(days, k = 'plan', want = true) {
  const T = days.flatMap((d) => d.recs.filter((r) => r[k] && r.wanted === want).map((r) => ({ day: d.day, sym: r.sym, usd: r[k].usd, exit: r[k].exit }))), sum = (a) => +a.reduce((x, t) => x + t.usd, 0).toFixed(2);
  return { n: T.length, wins: T.filter((t) => t.usd > 1).length, even: T.filter((t) => Math.abs(t.usd) <= 1).length, losses: T.filter((t) => t.usd < -1).length, usd: sum(T), perTrade: T.length ? +(sum(T) / T.length).toFixed(2) : null, worst: T.length ? Math.min(...T.map((t) => t.usd)) : null };
}
