// Paper only (29 Dec 2026, user): the 15 EMA crossing above the 30 EMA (five-minute bars) after the day's low, by market state. No decision reads it.
//
//   signal   EMA15 crosses above EMA30 at the close of a five-minute bar; both averages run on from the days before.
//            The low of the day was made after 10:00, and the fall from the day's high to it was more than 4%. Usual daily range above 2%.
//   choppy   from 9:45 to 15:00; stop under the low (0.4 to 3% away), sold before the close.
//   up       from 12:00; volume 1.5 times the usual of the same five minutes, range above 3%, stronger than the group; stop 1.5%, sold before the close.
//   side     from 12:00; volume 1.5 times, 2% stronger than the group; stop under the low, target 3%.
//   down     no trade: no pattern held there.
//   Every signal is recorded; the first two of a day in each state are the trades (`taken`).
//
// Judged after the close: bought at the real ask five seconds after the bar, sold at the bid (half the spread of that moment under the trade price),
// minute by minute, the stop before the target. `flow` is the real buying and selling of the ten minutes before the signal: a trade at the ask is a
// buyer, at the bid a seller, inside the spread the tick rule decides.
// Study, 2016-2026, 300 stocks, 1000$ a trade: choppy 788 trades 43% -249$, up 285 41% +402$, side 332 47% +140$. About break-even: not for real money.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ms } from './indicators.js';
import { CAP, FEE } from './usd.js';
import { ENV, DEFAULTS } from './config.js';
import { addDays, isoNy, nyToUtc, now, ny } from './clock.js';
import { marketState } from './regime.js';
import { loadUniverse, tradable } from './universe.js';
import { readJSON, writeJSON, dayRel, listDays } from './store.js';
import { log, warn } from './log.js';

export const REL = 'emalow.json';
export const RULE = {
  fast: 15, slow: 30, lowBar: 6, fall: 0.04, range: 0.02, minPrice: 5, stocks: 300, back: 33, first: 2, last: 65, perState: 2, delaySec: 5, flowMin: 10,
  states: {
    choppy: { label: 'متذبذب', from: 2, stop: 'low' },
    trendUp: { label: 'صاعد', from: 29, vol: 1.5, range: 0.03, rel: 0, stop: 0.015 },
    range: { label: 'جانبي', from: 29, vol: 1.5, rel: 0.02, stop: 'low', target: 0.03 },
  },
};
const NB = 78, median = (a) => { const b = [...a].sort((x, y) => x - y), k = b.length >> 1; return b.length % 2 ? b[k] : (b[k - 1] + b[k]) / 2; };

// Five-minute bars of one stock → its sessions: { day: { o, h, l, c, v } }, 78 slots each, an empty slot holding the last price.
export function sessions(bars, openOf) {
  const D = {};
  for (const b of bars || []) {
    const day = b.t.slice(0, 10), i = Math.floor((ms(b.t) - openOf(day)) / 300000); // a session never crosses midnight UTC
    if (i < 0 || i >= NB) continue;
    const x = (D[day] ??= { o: [], h: [], l: [], c: [], v: new Array(NB).fill(0), n: 0 });
    x.o[i] = b.o; x.h[i] = b.h; x.l[i] = b.l; x.c[i] = b.c; x.v[i] = b.v; x.n++;
  }
  for (const [d, x] of Object.entries(D)) {
    if (x.n < 5 || x.c[0] == null) { delete D[d]; continue; }
    for (let i = 1; i < NB; i++) if (x.c[i] == null) x.o[i] = x.h[i] = x.l[i] = x.c[i] = x.c[i - 1];
  }
  return D;
}

// The signals of `day`: S { sym: sessions() }, stateAt(bar) the market state when that bar has closed (null: unknown). upTo: the last closed bar.
export function signals(S, day, stateAt, rule = RULE, upTo = NB - 1) {
  const L = [];
  for (const [sym, D] of Object.entries(S)) {
    const x = D[day], past = Object.keys(D).filter((d) => d < day).sort(); if (!x || past.length < 15) continue;
    const p20 = past.slice(-20).map((d) => D[d]), pc = D[past[past.length - 1]].c[NB - 1], range = median(p20.map((q) => (Math.max(...q.h) - Math.min(...q.l)) / q.o[0]));
    if (!(range > rule.range) || !(x.o[0] >= rule.minPrice) || Math.abs(x.o[0] / pc - 1) >= 0.4) continue;
    L.push({ sym, x, p20, pc, range, past: past.map((d) => D[d]) });
  }
  const group = Array.from({ length: NB }, (_, b) => (b > upTo || !L.length ? null : L.reduce((a, q) => a + q.x.c[b] / q.pc - 1, 0) / L.length)), out = [];
  for (const q of L) {
    const { x } = q, kf = 2 / (rule.fast + 1), ks = 2 / (rule.slow + 1); let f = null, s = null;
    for (const d of q.past) for (const c of d.c) { f = f == null ? c : f + kf * (c - f); s = s == null ? c : s + ks * (c - s); }
    let hi = 0, lo = Infinity, lb = 0, fall = 0; const seen = new Set();
    for (let b = 0; b <= Math.min(upTo, rule.last); b++) {
      const f0 = f, s0 = s; f += kf * (x.c[b] - f); s += ks * (x.c[b] - s);
      hi = Math.max(hi, x.h[b]); if (x.l[b] <= lo) { lo = x.l[b]; lb = b; } fall = lo / hi - 1;
      if (b < rule.first || !(f > s && f0 <= s0) || lb < rule.lowBar || !(fall < -rule.fall)) continue;
      const state = stateAt(b), R = rule.states[state]; if (!R || seen.has(state) || b < R.from) continue;
      const u = q.p20.reduce((a, d) => a + d.v[b], 0) / q.p20.length, vol = x.v[b] / Math.max(u, 1), rel = x.c[b] / q.pc - 1 - group[b];
      if ((R.vol && !(vol > R.vol)) || (R.range && !(q.range > R.range)) || (R.rel != null && !(rel > R.rel))) continue;
      seen.add(state);
      out.push({ sym: q.sym, bar: b, state, price: x.c[b], low: lo, lowBar: lb, fall: +(fall * 100).toFixed(2), vol: +vol.toFixed(2), rel: +(rel * 100).toFixed(2), range: +(q.range * 100).toFixed(2) });
    }
  }
  out.sort((a, b) => a.bar - b.bar || b.rel - a.rel);
  const n = {}, had = new Set();
  for (const s of out) { n[s.state] = n[s.state] || 0; s.taken = n[s.state] < rule.perState; if (s.taken) { n[s.state]++; had.add(s.sym); } }
  return out;
}

export function plan(sig, buy, rule = RULE) {
  const R = rule.states[sig.state], d = R.stop === 'low' ? Math.min(0.03, Math.max(0.004, 1 - (sig.low / buy) * 0.999)) : R.stop;
  return { buy: +buy.toFixed(4), stop: +(buy * (1 - d)).toFixed(4), target: R.target ? +(buy * (1 + R.target)).toFixed(4) : null };
}

// Minute bars from the purchase on. hs: half the spread in dollars. up / down: how far it went before the sale, in %; later: the best it reached after a stop.
export function follow(bars, from, p, hs, flatMs) {
  const B = (bars || []).filter((x) => ms(x.t) >= from && ms(x.t) <= flatMs); if (!B.length) return null;
  let up = 0, down = 0, r = null, k = 0; const pct = (x) => +((x / p.buy - 1) * 100).toFixed(2);
  for (; k < B.length && !r; k++) {
    const b = B[k], t = ms(b.t);
    if (t >= flatMs) r = { why: 'time', px: b.o - hs, t };
    else if (b.l - hs <= p.stop) r = { why: 'stop', px: k ? Math.min(p.stop, b.o - hs) : p.stop, t };
    else if (p.target && k && b.h - hs >= p.target) r = { why: 'target', px: p.target, t };
    else { up = Math.max(up, b.h); down = down ? Math.min(down, b.l) : b.l; }
  }
  if (!r) { const b = B[B.length - 1]; r = { why: 'time', px: b.c - hs, t: ms(b.t) }; }
  const rest = r.why === 'stop' ? B.slice(k) : [];
  return { why: r.why, sell: +r.px.toFixed(4), soldAt: r.t, min: Math.round((r.t - from) / 60000), usd: +(CAP() * (r.px / p.buy - 1) - FEE()).toFixed(2), up: up ? Math.max(0, pct(up)) : 0, down: down ? Math.min(0, pct(down)) : 0, later: rest.length ? pct(Math.max(...rest.map((b) => b.h))) : null };
}

const SKIP = new Set(['Z', 'U', '4', 'W', 'B', '7', 'V', 'C', 'N', 'R', 'H', 'P', 'G']); // late, averaged or off-price prints
// Real buying share (in dollars) of a stretch of trades against the quotes standing at each one; big: only trades of 20,000$ and more.
export function flowOf(trades, quotes) {
  const Q = (quotes || []).filter((q) => q.bp > 0 && q.ap > q.bp); let j = -1, prev = null, side = 1, buy = 0, all = 0, bb = 0, ba = 0, n = 0;
  for (const x of trades || []) {
    if ((x.c || []).some((c) => SKIP.has(c))) continue;
    while (j + 1 < Q.length && ms(Q[j + 1].t) <= ms(x.t)) j++;
    if (prev != null && x.p !== prev) side = x.p > prev ? 1 : -1;
    prev = x.p;
    const q = j >= 0 ? Q[j] : null, s = q ? (x.p >= q.ap ? 1 : x.p <= q.bp ? -1 : side) : side, u = x.p * x.s;
    all += u; n++; if (s > 0) buy += u; if (u >= 20000) { ba += u; if (s > 0) bb += u; }
  }
  return { n, usd: Math.round(all), buy: all ? +((100 * buy) / all).toFixed(1) : null, big: ba ? +((100 * bb) / ba).toFixed(1) : null };
}

// { sym: sessions() } from `rule.back` calendar days before the first day to the last one, fifty stocks at a time.
export async function loadSessions(api, symbols, first, last, rule = RULE) {
  const S = {}, opens = {}, openOf = (d) => (opens[d] ??= nyToUtc(d, '09:30'));
  for (let i = 0; i < symbols.length; i += 50) {
    const raw = await api.bars(symbols.slice(i, i + 50), { timeframe: '5Min', start: isoNy(addDays(first, -rule.back), '09:30'), end: isoNy(last, '15:59'), feed: 'sip', adjustment: 'split' });
    for (const [s, b] of Object.entries(raw)) S[s] = sessions(b, openOf);
  }
  return S;
}

// One finished session → { day, stocks, states, rows }.
export async function emaLowDay(day, S, api, { flatAt = DEFAULTS.flatAt, rule = RULE } = {}) {
  const openMs = nyToUtc(day, '09:30'), flatMs = nyToUtc(day, flatAt), at = (t) => new Date(t).toISOString();
  const spy = (await api.bars(['SPY'], { timeframe: '1Min', start: isoNy(day, '09:30'), end: isoNy(day, '15:59'), feed: 'sip', adjustment: 'split' })).SPY || [];
  const before = ((await api.bars(['SPY'], { timeframe: '1Day', start: isoNy(addDays(day, -8), '00:00'), end: isoNy(addDays(day, -1), '20:00'), feed: 'sip', adjustment: 'split' })).SPY || []).filter((b) => b.t.slice(0, 10) < day).pop();
  const memo = [], stateAt = (b) => (memo[b] === undefined ? (memo[b] = marketState(spy, before && before.c, openMs + (b + 1) * 300000, openMs)?.state || null) : memo[b]);
  const lastBar = spy.length ? Math.floor((ms(spy[spy.length - 1].t) - openMs) / 300000) : -1; // a half day ends early
  const rows = signals(S, day, stateAt, rule, lastBar), one = rows.length ? await api.bars([...new Set(rows.map((r) => r.sym))], { timeframe: '1Min', start: isoNy(day, '09:30'), end: isoNy(day, '15:59'), feed: 'sip', adjustment: 'split' }) : {};
  for (const r of rows) {
    const t = openMs + (r.bar + 1) * 300000; r.t = t; r.ny = ny(t).hm;
    try {
      const [qt, tr] = await Promise.all([api.quotes(r.sym, at(t - 60000 * rule.flowMin), at(t + 15000), 'sip'), api.trades(r.sym, at(t - 60000 * rule.flowMin), at(t), 'sip')]);
      const q = qt.filter((x) => x.bp > 0 && x.ap > x.bp && ms(x.t) <= t + rule.delaySec * 1000).pop();
      if (!q) { r.status = 'no quotes'; continue; }
      const p = plan(r, q.ap, rule); Object.assign(r, p, { spread: +(((q.ap - q.bp) / q.ap) * 100).toFixed(3), flow: flowOf(tr, qt.filter((x) => ms(x.t) <= t)) }, follow(one[r.sym], t, p, (q.ap - q.bp) / 2, flatMs) || { status: 'no bars' });
      if (!r.status) r.status = 'closed';
    } catch (e) { warn(`emalow ${r.sym}`, e); r.status = 'error'; }
  }
  const states = {}; for (let b = 2; b < 66; b++) { const s = stateAt(b) || 'none'; states[s] = (states[s] || 0) + 1; }
  return { day, stocks: Object.values(S).filter((D) => D[day]).length, states, rows };
}

export const pickStocks = (u, rule = RULE) => tradable(u, false).filter((x) => x.pdc >= rule.minPrice).sort((a, b) => b.adv - a.adv).slice(0, rule.stocks).map((x) => x.s);

// After the close: kept in days/<day>/emalow.json.
export async function auditEmaLow(day, api, flatAt) {
  const u = loadUniverse(); if (!u) return null;
  const r = await emaLowDay(day, await loadSessions(api, pickStocks(u), day, day), api, { flatAt }); writeJSON(dayRel(day, REL), r);
  log(`emalow ${day}: ${r.stocks} stocks, ${r.rows.length} signals, ${r.rows.filter((x) => x.taken).length} taken`); return r;
}

const group = (v) => ({ n: v.length, wins: v.filter((x) => x.usd > 0).length, usd: +v.reduce((a, x) => a + x.usd, 0).toFixed(2) });
// Totals of the trades taken: all, by market state, by the real buying pressure, and how the losers lost.
export function summary(days) {
  const all = days.flatMap((d) => d.rows.map((r) => ({ day: d.day, ...r }))), T = all.filter((r) => r.taken && r.status === 'closed'), st = {};
  for (const [k, R] of Object.entries(RULE.states)) st[k] = { label: R.label, ...group(T.filter((r) => r.state === k)) };
  const lost = T.filter((r) => r.why === 'stop');
  return {
    days: days.length, signals: all.length, total: group(T), states: st, buyers: group(T.filter((r) => r.flow && r.flow.buy >= 55)), sellers: group(T.filter((r) => r.flow && r.flow.buy != null && r.flow.buy < 50)),
    stops: { n: lost.length, straight: lost.filter((r) => r.up < 0.25).length, rose: lost.filter((r) => r.up >= 0.25).length, came: lost.filter((r) => r.later != null && r.later >= 1.5).length },
    rows: T.slice(-8).map(({ day, sym, ny: hm, state, buy, stop, target, why, usd, up, flow }) => ({ day, sym, ny: hm, state, buy, stop, target, why, usd, up, flow: flow ? flow.buy : null })),
  };
}
export const emaLowView = (read = readJSON, days = listDays()) => summary(days.map((d) => read(dayRel(d, REL), null)).filter(Boolean));

// MODE=emalow: the same record for past sessions (REPORT_DAY = the first one), put on its own branch. Reads the data branch, writes nothing to it.
export async function runEmaLow(api, from) {
  const u = loadUniverse(), end = now(), out = []; if (!u) throw new Error('no universe');
  const list = pickStocks(u), cal = ((await api.bars(['SPY'], { timeframe: '1Day', start: isoNy(from, '00:00'), end: new Date(end - 16 * 60000).toISOString(), feed: 'sip' })).SPY || []).map((b) => b.t.slice(0, 10));
  const done = cal.filter((d) => end > nyToUtc(d, '16:00') + 16 * 60000); if (!done.length) throw new Error(`no finished session since ${from}`);
  const S = await loadSessions(api, list, done[0], done[done.length - 1]);
  for (const day of done) {
    try { const r = await emaLowDay(day, S, api); out.push(r); log(`emalow ${day}: ${r.rows.length} signals ${r.rows.filter((x) => x.taken).map((x) => `${x.sym} ${x.state} ${x.usd}`).join(', ')}`); } catch (e) { warn(`emalow ${day}`, e); }
  }
  const total = summary(out); log(`emalow total ${JSON.stringify({ ...total, rows: undefined })}`);
  const url = execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: ENV.dataDir }).toString().trim(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ema-'));
  const g = (a) => execFileSync('git', ['-c', 'user.name=smart-money-bot', '-c', 'user.email=smart-money-bot@users.noreply.github.com', ...a], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
  g(['init', '-q', '-b', 'paper-emalow']); fs.writeFileSync(path.join(dir, 'emalow.json'), JSON.stringify({ at: end, from, total, days: out }));
  g(['add', '-A']); g(['commit', '-q', '-m', 'paper record of EMA15/30 from the low [skip ci] [vercel skip]']); g(['push', '-q', '-f', url, 'paper-emalow']);
  return total;
}
