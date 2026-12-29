// Paper only (29 Dec 2026, user): IONQ bought outside the session after a fall, sold inside it. No decision reads it, nothing is recommended.
//
//   noon   4:30 New York, 2% or more under the last price of the session before → sold at 10:30.
//   dawn   18:00 New York the evening before, 0.5% or more under it → sold at the end of the session.
//
// Study, 2022-2026, 1000$ a trade, the spread really quoted: noon 161 trades 63% +2576$, dawn 275 trades 53% +2675$; picked out of about 160,000
// combinations on this one stock, and it did not hold on the others. Judged after 20 paper trades.
// The record is made after the close from the quotes of those moments, so it does not depend on the alert having arrived.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ms } from './indicators.js';
import { CAP, FEE } from './usd.js';
import { ENV } from './config.js';
import { addDays, fallbackSession, isoNy, nyToUtc, now, ny, sleep } from './clock.js';
import { liveFeed } from './alpaca.js';
import { readJSON, writeJSON, dayRel, listDays } from './store.js';
import { notify } from './notify.js';
import { log, warn } from './log.js';

export const REL = 'ionq.json', SYM = 'IONQ', GOAL = 20;
export const RULES = {
  dawn: { label: '3 فجرًا', eve: true, at: '18:00', fall: 0.005, sell: null },
  noon: { label: '1:30 ظهرًا', eve: false, at: '04:30', fall: 0.02, sell: '10:30' },
};
const WAIT = 15 * 60000, good = (q) => q.bp > 0 && q.ap > q.bp, at = (t) => new Date(t).toISOString();

// The trading day an evening or a morning belongs to, and the one before it.
export const nextSession = (d) => { let x = addDays(d, 1); while (!fallbackSession(x)) x = addDays(x, 1); return x; };
export const prevSession = (d) => { let x = addDays(d, -1); while (!fallbackSession(x)) x = addDays(x, -1); return x; };
export const times = (day, r) => { const prev = prevSession(day), close = fallbackSession(day)?.close || '16:00'; return { prev, base: nyToUtc(prev, '16:00'), buy: nyToUtc(r.eve ? prev : day, r.at), sell: nyToUtc(day, r.sell && r.sell < close ? r.sell : close) }; };

// How far under the session before it stands at the moment t: minute bars, oldest first, only those finished by then.
export function fallAt(bars, baseMs, t) {
  const B = (bars || []).filter((b) => ms(b.t) + 60000 <= t), b0 = B.filter((b) => ms(b.t) < baseMs).pop(), last = B[B.length - 1];
  return b0 && last ? { base: b0.c, last: last.c, fall: last.c / b0.c - 1 } : null;
}
export const wants = (f, r) => !!f && f.fall < -r.fall;

export function settle(buy, sell, bars, from, to) {
  const B = (bars || []).filter((b) => ms(b.t) >= from && ms(b.t) < to), pct = (p) => +((p / buy - 1) * 100).toFixed(2);
  return { usd: +(CAP() * (sell / buy - 1) - FEE()).toFixed(2), up: B.length ? Math.max(0, pct(Math.max(...B.map((b) => b.h)))) : 0, down: B.length ? Math.min(0, pct(Math.min(...B.map((b) => b.l)))) : 0 };
}

export async function ionqDay(day, api) {
  const rows = [], prev = prevSession(day), bars = (await api.bars([SYM], { timeframe: '1Min', start: isoNy(prev, '15:30'), end: isoNy(day, '16:00'), feed: 'sip', adjustment: 'split' }))[SYM] || [];
  for (const [id, r] of Object.entries(RULES)) {
    const T = times(day, r), f = fallAt(bars, T.base, T.buy), row = { id, day, t: T.buy, ...(f ? { base: f.base, last: f.last, fall: +(100 * f.fall).toFixed(2) } : {}) }; rows.push(row);
    if (!f) { row.status = 'no bars'; continue; }
    if (!wants(f, r)) { row.status = 'none'; continue; }
    const q = (await api.quotes(SYM, at(T.buy), at(T.buy + WAIT), 'sip')).find(good), s = (await api.quotes(SYM, at(T.sell - 60000), at(T.sell - 1), 'sip')).filter(good).pop();
    if (!q || !s) { row.status = 'no quotes'; continue; }
    Object.assign(row, { status: 'closed', buy: q.ap, spread: +((100 * (q.ap - q.bp)) / q.ap).toFixed(3), sell: s.bp, soldAt: T.sell }, settle(q.ap, s.bp, bars, ms(q.t), T.sell));
  }
  return { day, rows };
}
export async function auditIonq(day, api) { const r = await ionqDay(day, api); writeJSON(dayRel(day, REL), r); log(`ionq ${day}: ${r.rows.map((x) => `${x.id} ${x.fall}% ${x.usd ?? x.status}`).join(', ')}`); return r; }

const group = (v) => ({ n: v.length, wins: v.filter((x) => x.usd > 0).length, usd: +v.reduce((a, x) => a + x.usd, 0).toFixed(2) });
export function summary(days) {
  const T = days.flatMap((d) => d.rows).filter((r) => r.status === 'closed');
  return { days: days.length, goal: GOAL, total: group(T), rules: Object.fromEntries(Object.entries(RULES).map(([k, r]) => [k, { label: r.label, ...group(T.filter((x) => x.id === k)) }])), worst: T.length ? Math.min(...T.map((x) => x.usd)) : null, rows: T.slice(-8) };
}
export const ionqView = (read = readJSON, days = listDays()) => summary(days.map((d) => read(dayRel(d, REL), null)).filter(Boolean));

// ---------- the alert ----------
// The next moment to look at, at or after t (one that passed less than `late` ago still counts).
export function nextCheck(t, late = 0) {
  const today = ny(t).ymd, out = [];
  for (const day of [fallbackSession(today) ? today : null, nextSession(today), nextSession(nextSession(today))].filter(Boolean)) for (const [id, r] of Object.entries(RULES)) { const x = times(day, r); if (x.buy + late >= t) out.push({ id, day, ...x }); }
  return out.sort((a, b) => a.buy - b.buy)[0];
}
const uae = (t) => { const m = Math.floor(t / 60000 + 240) % 1440, h = Math.floor(m / 60); return `${h % 12 || 12}:${String(m % 60).padStart(2, '0')} ${h < 12 ? 'الصبح' : h < 16 ? 'الظهر' : 'المسا'}`; };
export function alertText(c, f, ask) {
  return { title: `🧪 IONQ نزل ${Math.abs(100 * f.fall).toFixed(1)}% · تجربة ورقية`, message: `شراء على الورق: ${(ask || f.last).toFixed(2)}$ (الإغلاق ${f.base.toFixed(2)}$)\nالبيع الساعة ${uae(c.sell)} بتوقيت الإمارات\nقاعدة ${RULES[c.id].label} · للمتابعة فقط، مب توصية`, priority: 3, tags: ['test_tube'] };
}
// MODE=ionq: waits for the next moment inside this run, looks once, sends the alert when the rule holds. Writes nothing.
export async function watchIonq(api, { endMs, send = notify, wait = sleep } = {}) {
  const lag = liveFeed.lag || 60000, late = lag + 6 * 60000, c = nextCheck(now(), late), due = c.buy + lag + 60000;
  log(`ionq next look: ${c.id} for ${c.day} at ${at(due)} (${liveFeed.name})`);
  if (due - now() > 9.5 * 3600000) return 'done'; // another start is nearer to it
  while (now() < due) { if (now() > endMs) return 'ionq-max'; await wait(Math.min(30000, Math.max(1000, due - now()))); }
  const bars = (await api.bars([SYM], { timeframe: '1Min', start: isoNy(c.prev, '15:30'), end: at(c.buy), feed: 'sip', adjustment: 'split' }))[SYM] || [], f = fallAt(bars, c.base, c.buy);
  log(`ionq ${c.id} ${c.day}: ${f ? `${(100 * f.fall).toFixed(2)}%` : 'no bars'}`);
  if (wants(f, RULES[c.id])) { let q = null; try { q = (await api.quotes(SYM, at(c.buy), at(now() - (liveFeed.lag > 60000 ? liveFeed.lag : 0)), 'sip')).filter(good).pop(); } catch (e) { warn('ionq quote', e); } await send(alertText(c, f, q && q.ap)); }
  while (now() <= c.buy + late) await wait(30000); // a second start waiting behind this one must not send it again
  return wants(f, RULES[c.id]) ? 'sent' : 'none';
}

// MODE=ionq with REPORT_DAY: the same record for past sessions, on its own branch.
export async function runIonq(api, from) {
  const out = [], end = now(); let d = fallbackSession(from) ? from : nextSession(from);
  for (; end > nyToUtc(d, '16:00') + 16 * 60000; d = nextSession(d)) { try { const r = await ionqDay(d, api); out.push(r); log(`ionq ${d}: ${r.rows.map((x) => `${x.id} ${x.fall}% ${x.usd ?? x.status}`).join(', ')}`); } catch (e) { warn(`ionq ${d}`, e); } }
  const total = summary(out); log(`ionq total ${JSON.stringify({ ...total, rows: undefined })}`);
  const url = execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: ENV.dataDir }).toString().trim(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ionq-'));
  const g = (a) => execFileSync('git', ['-c', 'user.name=smart-money-bot', '-c', 'user.email=smart-money-bot@users.noreply.github.com', ...a], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
  g(['init', '-q', '-b', 'paper-ionq']); fs.writeFileSync(path.join(dir, 'ionq.json'), JSON.stringify({ at: end, from, total, days: out })); g(['add', '-A']); g(['commit', '-q', '-m', 'paper record of IONQ [skip ci] [vercel skip]']); g(['push', '-q', '-f', url, 'paper-ionq']);
  return total;
}
