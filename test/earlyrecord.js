// Early entry monitoring record: earlyEntry picks the first guarded close above VWAP below the trigger, and the stop distance must be wide enough.
import { earlyEntry } from '../engine/arms.js';
let fail = 0;
const t = (cond, msg) => { if (cond) console.log('PASS', msg); else { fail++; console.log('FAIL', msg); } };
const base = Date.parse('2026-12-10T14:30:00Z');
const mk = (closes) => closes.map((c, i) => ({ t: new Date(base + i * 60000).toISOString(), o: c - 0.02, h: c + 0.05, l: c - 0.1, c, v: 1000 }));
const bars = mk([9.9, 9.95, 10.02, 10.05, 10.2, 10.3, 10.6]);
const vwap = bars.map(() => 10.0);
const r = earlyEntry(bars, 6, 10.5, 9.5, 1.0, { vwap, confirm: 2 });
t(r && r.k === 3 && r.e === 10.05, 'guarded: first bar of two closes above VWAP is picked');
t(earlyEntry(bars, 6, 10.04, 9.5, 1.0, { vwap, confirm: 2 }) === null, 'no early entry once the trigger is at or below the price');
t(earlyEntry(bars, 6, 10.5, 10.0, 1.0, { vwap, confirm: 2 }).k === 4, 'stop too tight at k=3 (0.05 < 0.15 ATR) is skipped, the next bar is taken');
t(earlyEntry(bars, 6, 10.5, 9.5, 1.0, { vwap, confirm: 1 }).k === 2, 'unguarded version takes the first single close above VWAP');
// earlyRecord on a signal: needs the plan fields the audit has, and returns the early entry with its outcome
import { earlyRecord } from '../engine/audit.js';
{
  const bs = mk([9.9, 9.95, 10.02, 10.05, 10.2, 10.3, 10.6, 10.7, 10.8]);
  const s = { firedAt: base + 6 * 60000, plan: { entry: 10.5, stop: 9.5, R: 1.0, atr5: 1.0, spread: 0.01, targets: [{ price: 11.5 }, { price: 12.5 }], fails: [] } };
  const cfg = { timeStopMin: 60, trail: { afterR: 1, atrK: 1, minR: 0.5, maxR: 2, on: true } };
  const er = earlyRecord(bs, s, base + 60 * 60000, cfg);
  t(er && er.e < 10.5 && er.R > 0 && Number.isFinite(er.r) && er.minBefore >= 3 && er.t < base + 6 * 60000, 'earlyRecord returns an earlier entry before the signal, with its risk and an outcome');
  t(earlyRecord(bs, { ...s, firedAt: base }, base + 60 * 60000, cfg) === null, 'no early record when the signal is at the first bar (nothing before it)');
}
console.log(fail ? `${fail} FAILED` : 'early record + audit helper passed');
process.exit(fail ? 1 : 0);
