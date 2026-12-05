// Quality score of a signal from three factors that held up in the 90-day lab (6751 trades, three time blocks):
//   market   - SPY regime is not "down"                      (down: -0.13R vs -0.01R)
//   daily    - price above the daily EMA50                   (below: -0.11R vs -0.01R)
//   news     - 3 or more company stories in the last 24 hours (recorded only since 5 Dec: most days have none, so it left no signals)
// Score 0..3 goes 0: -0.22R, 1: -0.13R, 2: -0.06R, 3: +0.08R (net of spread, before commission). Unknown parts (data missing) are not counted
// against the signal. Every signal and recommendation carries the parts, so the daily report can keep checking each of them.
import { alpaca } from './alpaca.js';
import { finnhub } from './finnhub.js';
import { emaSeries } from './indicators.js';
import { isoNy, addDays } from './clock.js';
import { warn } from './log.js';

const dailyCache = new Map(); // sym|day -> closes before the day
const newsCache = new Map(); // sym -> { at, times }

export function qualityOf({ regime, price, closes, newsTimes, t, minNews = 3 }) {
  const mkt = regime ? regime !== 'down' : null;
  const daily = closes && closes.length >= 50 && price != null ? price > emaSeries(closes, 50)[closes.length - 1] : null; // null = no history
  const news = newsTimes ? newsTimes.filter((x) => x >= t - 24 * 3600e3 && x < t).length : null;
  const parts = { mkt, daily, news }; // news is recorded, not scored
  const pass = [mkt === true, daily === true];
  const unknown = [mkt === null, daily === null].filter(Boolean).length;
  // score counts the parts that pass; the gate adds the unknown ones so missing data never blocks by itself
  const score = pass.filter(Boolean).length;
  return { score, unknown, parts, ok: (min) => score + unknown >= min };
}

export async function dailyCloses(sym, day) {
  const k = `${sym}|${day}`;
  if (dailyCache.has(k)) return dailyCache.get(k);
  let out = null;
  try {
    const r = await alpaca.bars([sym], { timeframe: '1Day', start: isoNy(addDays(day, -110), '00:00'), end: isoNy(day, '00:00') });
    out = (r[sym] || []).filter((b) => b.t.slice(0, 10) < day).map((b) => b.c);
  } catch (e) { warn(`quality daily ${sym}`, e); }
  dailyCache.set(k, out);
  return out;
}

export async function newsTimesOf(sym, day, t, ttlMs = 10 * 60000) {
  const c = newsCache.get(sym);
  if (c && t - c.at < ttlMs) return c.times;
  let times = null;
  try {
    if (finnhub.enabled()) {
      const list = await finnhub.news(sym, addDays(day, -1), day);
      times = (Array.isArray(list) ? list : []).filter((n) => n && n.datetime).map((n) => n.datetime * 1000);
    }
  } catch (e) { warn(`quality news ${sym}`, e); }
  newsCache.set(sym, { at: t, times });
  return times;
}

export async function qualitySnapshot({ sym, day, t, regime, price, cfg }) {
  const [closes, newsTimes] = await Promise.all([dailyCloses(sym, day), newsTimesOf(sym, day, t)]);
  return qualityOf({ regime, price, closes, newsTimes, t, minNews: cfg.qualityMinNews || 3 });
}

export const briefQuality = (q) => ({ score: q.score, unknown: q.unknown, ...q.parts });
