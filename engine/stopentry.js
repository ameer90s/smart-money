// Paper only (28 Dec 2026, user): the same recommendation bought at its stop price instead of its entry, recorded next to the normal
// trade so both can be compared on the same stocks. No decision reads it.
//   order: a limit at the plan's stop, resting from the minute after the recommendation; no fill in the last 20 minutes.
//   sale:  at the recommendation's original entry price, else before the close.
//   two versions: a new stop one R under the fill (withStop), and no stop at all (noStop).
// Minute bars after the close. A resting buy needs the ask at the line and a resting sale the bid, so half the spread is asked for on both
// sides; a minute that touches both the stop and the target counts as the stop.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ms } from './indicators.js';
import { CAP, FEE } from './usd.js';
import { DEFAULTS, ENV } from './config.js';
import { isoNy, nyToUtc, now } from './clock.js';
import { readJSON, listDays, dayRel } from './store.js';
import { log, warn } from './log.js';
import { deepHistory } from './deepentry.js';

const LAST_FILL_MIN = 20;
const net = (px, buy) => +((CAP() * (px / buy - 1)) - FEE()).toFixed(2);

function exitOf(b, i, buy, target, stop, hs, flatMs) {
  // the fill minute can stop the trade out, but it cannot reach the target: the order inside a minute is unknown
  if (stop != null && b[i].l - hs <= stop) return { px: stop, t: ms(b[i].t), why: 'stop' };
  let last = b[i];
  for (let k = i + 1; k < b.length; k++) {
    const x = b[k], t = ms(x.t);
    if (t >= flatMs) return { px: x.o - hs, t, why: 'time' };
    if (stop != null && x.l - hs <= stop) return { px: Math.min(stop, x.o - hs), t, why: 'stop' };
    if (x.h - hs >= target) return { px: target, t, why: 'target' };
    last = x;
  }
  return { px: last.c - hs, t: ms(last.t), why: 'time' };
}

// → { filled: false } | { filled: true, at, buy, withStop: { px, t, why, usd }, noStop: { … } } | null when it cannot be judged
export function stopEntry(bars, firedAt, plan, flatMs) {
  if (!plan || !(plan.R > 0) || !(plan.stop > 0) || !(plan.entry > plan.stop)) return null;
  const b = (bars || []).filter((x) => ms(x.t) >= firedAt && ms(x.t) <= flatMs);
  if (b.length < 2) return null;
  const hs = (plan.spread || 0) / 2, line = plan.stop;
  const i = b.findIndex((x) => ms(x.t) < flatMs - LAST_FILL_MIN * 60000 && x.l + hs <= line);
  if (i < 0) return { filled: false };
  const buy = i > 0 ? Math.min(line, b[i].o + hs) : line; // opened under the line: filled at that lower ask
  const one = (stop) => { const e = exitOf(b, i, buy, plan.entry, stop, hs, flatMs); return { px: +e.px.toFixed(4), t: e.t, why: e.why, usd: net(e.px, buy) }; };
  return { filled: true, at: ms(b[i].t), buy: +buy.toFixed(4), withStop: one(buy - plan.R), noStop: one(null) };
}

// Totals of a list of closed recommendations, the three ways side by side. Only counted ones that were judged.
export function compareEntries(recs) {
  const L = recs.filter((r) => r.counted !== false && r.status === 'closed' && r.result && r.stopIn);
  const sum = (v) => ({ n: v.length, wins: v.filter((x) => x > 0).length, usd: +v.reduce((a, x) => a + x, 0).toFixed(2) });
  const f = L.filter((r) => r.stopIn.filled);
  return { recs: L.length, normal: sum(L.map((r) => r.result.net)), withStop: sum(f.map((r) => r.stopIn.withStop.usd)), noStop: sum(f.map((r) => r.stopIn.noStop.usd)) };
}

// MODE=stopin: judges every recorded recommendation so far and puts the table on the research-out branch. Reads the data, writes nothing to it.
export async function runStopEntry(alpaca) {
  const out = [], open = (day) => now() < nyToUtc(day, '16:00') + 16 * 60000;
  for (const day of listDays()) {
    if (open(day)) continue; // the session has to be over
    const recs = readJSON(dayRel(day, 'recs.json'), []).filter((r) => r.counted !== false && r.status === 'closed' && r.result && r.plan);
    if (!recs.length) continue;
    try {
      const bars = await alpaca.bars([...new Set(recs.map((r) => r.sym))], { timeframe: '1Min', start: isoNy(day, '09:30'), end: isoNy(day, '16:00'), feed: 'sip' });
      for (const r of recs) out.push({ id: r.id, day, sym: r.sym, setup: r.setup, firedNy: r.firedNy, entry: r.plan.entry, stop: r.plan.stop, spread: r.plan.spread, state: (r.snapshot && r.snapshot.market && r.snapshot.market.state) || null, counted: true, status: 'closed', exitReason: r.exitReason, result: { net: r.result.net }, stopIn: stopEntry(bars[r.sym], r.firedAt, r.plan, nyToUtc(day, DEFAULTS.flatAt)) });
    } catch (e) { warn(`stopin ${day}`, e); }
  }
  const total = compareEntries(out);
  const deep = await deepHistory(alpaca, DEFAULTS.flatAt, open);
  log(`stopin: ${JSON.stringify(total)} · deep: ${deep.reduce((a, d) => a + d.rows.length, 0)} at the line`);
  const url = execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: ENV.dataDir }).toString().trim(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'out-'));
  const g = (a) => execFileSync('git', ['-c', 'user.name=smart-money-bot', '-c', 'user.email=smart-money-bot@users.noreply.github.com', ...a], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
  g(['init', '-q', '-b', 'research-out']);
  fs.writeFileSync(path.join(dir, 'stopin.json'), JSON.stringify({ total, recs: out, deep }));
  g(['add', '-A']); g(['commit', '-q', '-m', 'research output [skip ci] [vercel skip]']); g(['push', '-q', '-f', url, 'research-out']);
  return total;
}
