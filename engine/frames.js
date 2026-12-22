// Higher-timeframe card for a signal (recorded, not used as a rule yet): 5m, 15m, 1H, 4H trend flags.
// Each frame is a 2-character string, one char per link: '1' yes, '0' no, '-' not enough bars.
//   5m / 15m: price > EMA9, EMA9 > EMA20 (today's regular-session bars, grouped from 1-minute bars)
//   1H / 4H : price > EMA20, EMA20 > EMA50 (prior sessions' hourly bars plus today's, 4H = four consecutive hourly bars, an approximation)
import { alpaca } from './alpaca.js';
import { isoNy, addDays, ny } from './clock.js';
import { warn } from './log.js';

const ms = (t) => (typeof t === 'number' ? t : Date.parse(t));
function emaLast(vals, n) { if (vals.length < n) return null; let e = vals[0]; const k = 2 / (n + 1); for (let i = 1; i < vals.length; i++) e = vals[i] * k + e * (1 - k); return e; }
const link = (a, b) => (a == null || b == null ? '-' : a > b ? '1' : '0');

// Group bars into fixed buckets of `k` consecutive bars counted from the first one; the last bucket may be partial. Returns bucket closes.
function groupClose(closes, k) {
  const out = [];
  for (let i = 0; i < closes.length; i += k) out.push(closes[Math.min(i + k, closes.length) - 1]);
  return out;
}
const flags = (closes, price, a, b) => link(price, emaLast(closes, a)) + link(emaLast(closes, a), emaLast(closes, b));

// rth: today's regular-session 1-minute bars up to now (last one = signal bar); hourly: earlier sessions' hourly bars [{t,c}] (oldest first).
// prev5 / prev15: today's pre-market 5- and 15-minute closes (oldest first). Without them the 5m and 15m EMAs need 100 and 300
// minutes of the session, so every opening signal showed '--' (22 Dec 2026). The lab passes none and keeps its old reading.
export function frameAlign({ rth, hourly = [], day, prev5 = [], prev15 = [] }) {
  const price = rth.length ? rth[rth.length - 1].c : null;
  if (price == null) return null;
  const m1 = rth.map((b) => b.c);
  const hr = hourly.filter((b) => (day ? b.t.slice(0, 10) < day : true)).map((b) => b.c);
  // today's partial hours are built from the 1-minute bars (60 per hour from the open) and appended to the earlier hourly closes
  const todayHr = groupClose(m1, 60);
  const h = [...hr, ...todayHr];
  return { f5: flags([...prev5, ...groupClose(m1, 5)], price, 9, 20), f15: flags([...prev15, ...groupClose(m1, 15)], price, 9, 20), f1h: flags(h, price, 20, 50), f4h: flags(groupClose(h, 4), price, 20, 50) };
}

const cache = new Map();
export async function hourlyBefore(sym, day) {
  const k = `${sym}|${day}`;
  if (cache.has(k)) return cache.get(k);
  let out = [];
  try {
    const r = await alpaca.bars([sym], { timeframe: '1Hour', start: isoNy(addDays(day, -45), '00:00'), end: isoNy(day, '00:00') });
    out = (r[sym] || []).map((b) => ({ t: b.t, c: b.c, h: b.h, l: b.l })); // h/l also feed the 4H support distance
  } catch (e) { warn(`frames hourly ${sym}`, e); }
  cache.set(k, out);
  return out;
}
// Today's pre-market 5- and 15-minute closes (04:00-09:30 New York), cached per stock and day. They carry the overnight move
// into the opening 5m/15m EMAs; yesterday's session is not used, so a gap does not leave the EMAs on yesterday's level.
// A stock with a thin pre-market simply stays '--' until today's own bars are enough.
const cacheM = new Map();
export async function minutesBefore(sym, day) {
  const k = `${sym}|${day}`;
  if (cacheM.has(k)) return cacheM.get(k);
  const out = { m5: [], m15: [] };
  const pre = (b) => { const t = ny(Date.parse(b.t)); return t.ymd === day && t.min >= 240 && t.min < 570; };
  try {
    const start = isoNy(day, '04:00'), end = isoNy(day, '09:30');
    const [a, b] = await Promise.all([alpaca.bars([sym], { timeframe: '5Min', start, end }), alpaca.bars([sym], { timeframe: '15Min', start, end })]);
    out.m5 = (a[sym] || []).filter(pre).map((x) => x.c);
    out.m15 = (b[sym] || []).filter(pre).map((x) => x.c);
  } catch (e) { warn(`frames pre-market ${sym}`, e); }
  cacheM.set(k, out);
  return out;
}
export async function framesFor({ sym, day, rth }) {
  const [hourly, mins] = await Promise.all([hourlyBefore(sym, day), minutesBefore(sym, day)]);
  return frameAlign({ rth, hourly, day, prev5: mins.m5, prev15: mins.m15 });
}
