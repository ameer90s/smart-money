// Paper only (28 Dec 2026, user): a buy order 8% under the price of an ORB15 or EMAX signal, sold before the close the same day.
// Every fired signal counts, accepted or not; one trade per stock a day, from the signal whose line is reached first. Bought only while the stock trades tight
// (median spread of the 30 seconds before the fill at most 0.40%, the limit of the 12% rule). No decision reads it.
// Judged after the close from minute bars (the first minute at the line) and the bid and ask of every second around it:
//   buy    the ask once it reaches the line (what an order would pay)
//   late   the ask 30 seconds later, if still within 0.5% above the line (what a person who follows an alert would pay)
// 2026 with real quotes: 49 trades, 33 winners, 1000$ → 2314$ for `late`, nearly all of it before July; not confirmed on other years.
import { ms } from './indicators.js';
import { CAP, FEE } from './usd.js';
import { isoNy, nyToUtc } from './clock.js';
import { DayCollection, readJSON, writeJSON, dayRel, listDays } from './store.js';
import { log, warn } from './log.js';

export const DEEP = { drop: 8, maxSpread: 0.40, spreadSec: 30, lateSec: 30, chasePct: 0.5, watchSec: 240, lastMin: 40, setups: ['ORB15', 'EMAX'] };

// The first minute at or under the line after the signal, early enough to be worth a trade.
export function firstTouch(bars, firedAt, line, flatMs, rule = DEEP) {
  const b = (bars || []).find((x) => ms(x.t) >= firedAt && ms(x.t) < flatMs - rule.lastMin * 60000 && x.l <= line);
  return b ? ms(b.t) : null;
}

const seconds = (quotes) => {
  const m = new Map();
  for (const q of quotes || []) {
    if (!(q.bp > 0 && q.ap > q.bp)) continue;
    const k = Math.floor(ms(q.t) / 1000), w = m.get(k);
    m.set(k, { k, bid: q.bp, ask: q.ap, low: Math.min(w ? w.low : Infinity, q.ap) });
  }
  return [...m.values()].sort((a, b) => a.k - b.k);
};
const median = (a) => { const s = [...a].sort((x, y) => x - y), n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };

// → { status: 'missed' | 'wide' | 'bought', spread, … }. missed: trades printed at the line but no one sold there at the ask.
export function deepFill(quotes, touch, line, rule = DEEP) {
  const S = seconds(quotes), t0 = Math.floor(touch / 1000), hit = S.find((x) => x.k >= t0 && x.low <= line);
  if (!hit) return { status: 'missed', spread: null };
  const pre = S.filter((x) => x.k <= hit.k).slice(-rule.spreadSec), spread = +median(pre.map((x) => ((x.ask - x.bid) / x.ask) * 100)).toFixed(3);
  if (spread > rule.maxSpread) return { status: 'wide', spread };
  const at = S.filter((x) => x.k <= hit.k + rule.lateSec).pop();
  return { status: 'bought', spread, at: hit.k * 1000, buy: +line.toFixed(4), late: at.ask <= line * (1 + rule.chasePct / 100) ? +at.ask.toFixed(4) : null };
}

// The sale: the bid of the first price at the flat time, or of the last one before it.
export function deepSale(bars, from, flatMs, spread) {
  const b = (bars || []).filter((x) => ms(x.t) > from), f = b.find((x) => ms(x.t) >= flatMs), l = b.filter((x) => ms(x.t) < flatMs).pop(), p = f ? f.o : l ? l.c : null;
  return p == null ? null : +(p * (1 - spread / 200)).toFixed(4);
}
export const deepUsd = (sell, buy) => (sell > 0 && buy > 0 ? +(CAP() * (sell / buy - 1) - FEE()).toFixed(2) : null);

export async function deepDay(day, signals, bars, flatMs, api, rule = DEEP) {
  const by = new Map(), out = [];
  for (const s of signals) if (rule.setups.includes(s.setup) && s.plan && s.plan.entry > 0) by.set(s.sym, [...(by.get(s.sym) || []), s]);
  for (const list of by.values()) {
    // of the stock's signals, the one whose line is reached first
    const c = list.map((s) => { const line = +(s.plan.entry * (1 - rule.drop / 100)).toFixed(4); return { s, line, touch: firstTouch(bars[s.sym], s.firedAt, line, flatMs, rule) }; })
      .filter((x) => x.touch != null).sort((a, b) => a.touch - b.touch || b.line - a.line)[0];
    if (!c) continue;
    const { s, line, touch } = c;
    const row = { day, sym: s.sym, setup: s.setup, firedNy: s.firedNy, signal: s.plan.entry, line, touch };
    try {
      const f = deepFill(await api.quotes(s.sym, new Date(touch - rule.spreadSec * 1000).toISOString(), new Date(touch + rule.watchSec * 1000).toISOString(), 'sip'), touch, line, rule);
      Object.assign(row, f);
      if (f.status === 'bought') { row.sell = deepSale(bars[s.sym], f.at, flatMs, f.spread); row.usd = deepUsd(row.sell, f.buy); row.usdLate = f.late ? deepUsd(row.sell, f.late) : null; }
    } catch (e) { warn(`deep ${s.sym}`, e); row.status = 'error'; }
    out.push(row);
  }
  return { day, signals: by.size, rows: out };
}

// After the close: today's signals. Kept in days/<day>/deep.json.
export async function auditDeep(day, bars, flatMs, api) {
  const r = await deepDay(day, new DayCollection(day, 'signals').all(), bars, flatMs, api);
  writeJSON(dayRel(day, 'deep.json'), r);
  log(`deep ${day}: ${r.signals} stocks, ${r.rows.length} at the line, ${r.rows.filter((x) => x.status === 'bought').length} bought`);
  return r;
}

// For the app: totals since the record began and the latest rows.
export function deepView(read = readJSON, days = listDays()) {
  const rows = [], D = days.map((d) => read(dayRel(d, 'deep.json'), null)).filter(Boolean);
  let signals = 0;
  for (const d of D) { signals += d.signals; rows.push(...d.rows); }
  const sum = (k) => { const v = rows.map((x) => x[k]).filter((x) => typeof x === 'number'); return { n: v.length, wins: v.filter((x) => x > 0).length, usd: +v.reduce((a, x) => a + x, 0).toFixed(2) }; };
  return { rule: { drop: DEEP.drop, maxSpread: DEEP.maxSpread }, days: D.length, signals, wide: rows.filter((x) => x.status === 'wide').length, missed: rows.filter((x) => x.status === 'missed').length, order: sum('usd'), late: sum('usdLate'), rows: rows.slice(-8) };
}

// MODE=stopin: the same over the recorded days, without writing to the data branch.
export async function deepHistory(alpaca, flatAt, upTo) {
  const out = [];
  for (const day of listDays()) {
    if (upTo(day)) continue;
    const sig = readJSON(dayRel(day, 'signals.json'), []).filter((s) => DEEP.setups.includes(s.setup));
    if (!sig.length) continue;
    try { out.push(await deepDay(day, sig, await alpaca.bars([...new Set(sig.map((s) => s.sym))], { timeframe: '1Min', start: isoNy(day, '09:30'), end: isoNy(day, '16:00'), feed: 'sip' }), nyToUtc(day, flatAt), alpaca)); } catch (e) { warn(`deep ${day}`, e); }
  }
  return out;
}
