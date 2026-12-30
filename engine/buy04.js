// A second, separate list of recommendations (30 Dec 2026, user: publish the 0.4% entry, apart from the program's own so that neither takes trades from the other).
//   signal  ORB15 or EMAX that passed the program's conditions. The program's own limits (one open trade, trades a day, pauses) do not apply here.
//   spread  median of the bid and ask of the two minutes before it, at most 0.05% of the price: real quotes, not the planner's estimate.
//   order   a limit 0.4% under the signal price, good until 15:40 New York; one a stock, two bought a day.
//   sale    10$ stop (1% under the buy), else before the close.
// Study, Feb 2024 - Dec 2026, real quotes, 1000$ after commission: about 200 trades, 38% winners, +117$ (-17 / +84 / +49). Near break-even, not proven.
// Followed live from the quotes themselves, second by second, so a touch between two scans is not lost. Nothing here feeds the program's results, limits or learning.
import { ms } from './indicators.js';
import { CAP, FEE } from './usd.js';
import { DEFAULTS } from './config.js';
import { nyToUtc, now, ny, sleep } from './clock.js';
import { DayCollection, readJSON, dayRel, listDays } from './store.js';
import { notify } from './notify.js';
import { log, warn } from './log.js';

export const FILE = 'buy04';
export const RULE = { drop: 0.4, stop: 1, maxSpread: 0.05, maxSpreadR: 0.15, spreadSec: 120, maxBuys: 2, lastMin: 15, setups: ['ORB15', 'EMAX'] };
// Reasons that are the program's own limits, not a fault in the signal.
export const LIMITS = new Set(['max', 'dailyLoss', 'cooldown', 'sector', 'brake', 'busy']);
export const eligible = (setup, why, soft = new Set()) => RULE.setups.includes(setup) && why.every((w) => LIMITS.has(w) || soft.has(w));

const p2 = (x) => Number(x).toFixed(2);
export const uae = (t) => { const m = Math.floor(t / 60000 + 240) % 1440, h = Math.floor(m / 60); return `${h % 12 || 12}:${String(m % 60).padStart(2, '0')} ${h < 5 ? 'بعد منتصف الليل' : h < 12 ? 'الصبح' : h < 16 ? 'الظهر' : 'المسا'}`; };
export const usdOf = (sell, buy) => +(CAP() * (sell / buy - 1) - FEE()).toFixed(2);

// The last bid and ask of every second, oldest first.
export function seconds(quotes) {
  const m = new Map();
  for (const q of quotes || []) if (q.bp > 0 && q.ap > q.bp) m.set(Math.floor(ms(q.t) / 1000), { bid: q.bp, ask: q.ap });
  return [...m].sort((a, b) => a[0] - b[0]).map(([k, v]) => ({ t: k * 1000, ...v }));
}
export function medianSpread(quotes) {
  const s = seconds(quotes).map((x) => ((x.ask - x.bid) / x.bid) * 100).sort((a, b) => a - b), n = s.length;
  return n ? +(n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2).toFixed(4) : null;
}

export function newOrder({ day, sym, name, setup, entry, firedAt, spread, rPct }) {
  const buy = +(entry * (1 - RULE.drop / 100)).toFixed(entry < 1 ? 4 : 2);
  return { id: `${day}-${sym}-04`, day, sym, name: name || sym, setup, signal: entry, firedAt, firedNy: ny(firedAt).hm, spread, ...(rPct ? { rPct } : {}), limit: buy, stop: +(buy * (1 - RULE.stop / 100)).toFixed(entry < 1 ? 4 : 2), status: 'waiting', seen: firedAt };
}

// Moves an order through the quotes after the last one it saw. Returns what happened, in order: 'bought', 'stop', 'time', 'expired'.
export function walk(o, quotes, flatMs) {
  const out = [];
  for (const q of seconds(quotes)) {
    if (q.t <= o.seen) continue;
    if (o.status !== 'waiting' && o.status !== 'open') break;
    if (o.status === 'waiting') {
      if (q.t >= flatMs - RULE.lastMin * 60000) { o.status = 'expired'; out.push('expired'); break; }
      if (q.ask <= o.limit) { Object.assign(o, { status: 'open', buy: Math.min(o.limit, q.ask), boughtAt: q.t, last: q.bid, hi: q.bid, lo: q.bid }); out.push('bought'); }
    } else {
      o.last = q.bid; o.hi = Math.max(o.hi, q.bid); o.lo = Math.min(o.lo, q.bid);
      if (q.t >= flatMs) { close(o, q.bid, q.t, 'time'); out.push('time'); break; }
      if (q.bid <= o.stop) { close(o, q.bid, q.t, 'stop'); out.push('stop'); break; }
    }
    o.seen = q.t;
  }
  return out;
}
function close(o, sell, t, why) { Object.assign(o, { status: 'closed', sell, closedAt: t, exit: why, usd: usdOf(sell, o.buy) }); }

export const TEXT = {
  order: (o, flatMs) => ({ title: `🟦 أمر 0.4% · ${o.sym}`, message: `قائمة منفصلة عن توصيات البرنامج\nأمر شراء محدد ${p2(o.limit)} (السعر الحين ${p2(o.signal)})\nالوقف ${p2(o.stop)} = خسارة 10$ لكل 1000$\nالبيع ${uae(flatMs)} إذا ما ضرب الوقف`, priority: 5, tags: ['large_blue_square'] }),
  bought: (o, flatMs) => ({ title: `🟦 ${o.sym}: الأمر تنفذ`, message: `شراء ${p2(o.buy)} · الوقف ${p2(o.stop)} · البيع ${uae(flatMs)}`, priority: 4, tags: ['large_blue_square'] }),
  stop: (o) => ({ title: `🟦 ${o.sym}: ضرب الوقف`, message: `بيع ${p2(o.sell)} · الصافي ${o.usd}$`, priority: 4, tags: ['x'] }),
  time: (o) => ({ title: `🟦 ${o.sym}: بِع الحين`, message: `آخر الجلسة · السعر ${p2(o.sell)} · الصافي ${o.usd >= 0 ? '+' : ''}${o.usd}$`, priority: 5, tags: [o.usd >= 0 ? 'white_check_mark' : 'x'] }),
  expired: (o) => ({ title: `🟦 ${o.sym}: ألغِ الأمر`, message: 'ما نزل السعر للأمر اليوم', priority: 3, tags: ['wastebasket'] }),
  dropped: (o) => ({ title: `🟦 ${o.sym}: ألغِ الأمر`, message: 'وصلنا صفقتين اليوم في هالقائمة', priority: 4, tags: ['wastebasket'] }),
};

export class Buy04 {
  constructor({ day, flatMs, api, send = notify, on = () => true, every = 15000 }) { Object.assign(this, { day, flatMs, api, send, on, every }); this.col = new DayCollection(day, FILE); this.busy = false; this.lastAt = 0; this.asked = new Set(); }
  all() { return this.col.all(); }
  open() { return this.all().filter((o) => o.status === 'waiting' || o.status === 'open'); }
  buys() { return this.all().filter((o) => o.buy).length; }
  save(o) { this.col.upsert(o); this.col.flush(); }
  say(k, o) { return this.send(TEXT[k](o, this.flatMs)); }

  // A signal of the program. Never throws: whatever goes wrong here stays here.
  async signal({ sym, name, setup, plan, why, soft, t = now() }) {
    try {
      if (!this.on() || !eligible(setup, why, soft) || !(plan && plan.entry > 0)) return null;
      if (this.buys() >= RULE.maxBuys || t >= this.flatMs - RULE.lastMin * 60000 || this.asked.has(sym) || this.all().some((o) => o.sym === sym)) return null;
      this.asked.add(sym); // one look at a time for a stock
      let spread = null;
      try { spread = medianSpread(await this.api.quotes(sym, new Date(t - RULE.spreadSec * 1000).toISOString(), new Date(t).toISOString())); } finally { this.asked.delete(sym); }
      const rPct = plan.R > 0 ? (100 * plan.R) / plan.entry : null;
      if (spread == null || spread > RULE.maxSpread || (rPct && spread / rPct > RULE.maxSpreadR)) { log(`buy04 ${sym} ${setup}: spread ${spread}% · no order`); return null; }
      const o = newOrder({ day: this.day, sym, name, setup, entry: plan.entry, firedAt: t, spread, rPct: rPct ? +rPct.toFixed(2) : null });
      this.save(o); log(`buy04 ${sym} ${setup}: order ${o.limit}, spread ${spread}%`); await this.say('order', o);
      return o;
    } catch (e) { warn(`buy04 ${sym}`, e); return null; }
  }

  // Reads the quotes since the last look of every open order. Called from the scan loop; quick to return when there is nothing open.
  async tick(t = now(), force = false) {
    if (this.busy || (!force && t - this.lastAt < this.every)) return;
    const L = this.open(); if (!L.length) return;
    this.busy = true; this.lastAt = t;
    try {
      for (const o of L) {
        if (o.status === 'waiting' && this.buys() >= RULE.maxBuys) { o.status = 'dropped'; this.save(o); await this.say('dropped', o); continue; }
        try {
          const ev = walk(o, await this.api.quotes(o.sym, new Date(o.seen + 1000).toISOString(), new Date(t).toISOString()), this.flatMs);
          this.save(o); for (const k of ev) { log(`buy04 ${o.sym}: ${k}${o.usd != null ? ` ${o.usd}$` : ''}`); await this.say(k, o); }
        } catch (e) { warn(`buy04 ${o.sym}`, e); }
      }
    } finally { this.busy = false; }
  }

  // At the flat time: what is still held is sold at the last bid, what was never bought is withdrawn.
  async flatten(t = now()) {
    for (let i = 0; this.busy && i < 150; i++) await sleep(200);
    await this.tick(t, true);
    for (const o of this.open()) {
      if (o.status === 'open') { close(o, o.last, Math.min(t, this.flatMs), 'time'); this.save(o); await this.say('time', o); } else { o.status = 'expired'; this.save(o); await this.say('expired', o); }
    }
  }
}

// For the app: today's orders and the totals since the start. Only bought and closed ones count.
export function buy04View(day, read = readJSON, days = listDays()) {
  const D = days.map((d) => read(dayRel(d, `${FILE}.json`), null)).filter(Boolean), A = D.flat(), C = A.filter((o) => o.status === 'closed'), wins = C.filter((o) => o.usd > 0).length;
  const brief = (o) => ({ id: o.id, day: o.day, sym: o.sym, setup: o.setup, firedNy: o.firedNy, firedAt: o.firedAt, signal: o.signal, limit: o.limit, stop: o.stop, status: o.status, buy: o.buy ?? null, last: o.last ?? null, sell: o.sell ?? null, exit: o.exit ?? null, usd: o.usd ?? null, spread: o.spread });
  return { day, rule: { drop: RULE.drop, maxSpread: RULE.maxSpread, stopUsd: +((CAP() * RULE.stop) / 100).toFixed(0) }, orders: A.length, n: C.length, wins, usd: +C.reduce((a, o) => a + o.usd, 0).toFixed(2), today: A.filter((o) => o.day === day).map(brief), last: C.filter((o) => o.day !== day).slice(-6).map(brief) };
}

// The same rule over recorded signals: used to check the module against past sessions. Writes nothing.
export async function replay(day, signals, api, flatAt = DEFAULTS.flatAt, soft = new Set(['ev', 'prob'])) {
  const flatMs = nyToUtc(day, flatAt), out = [];
  for (const s of signals.filter((x) => eligible(x.setup, x.why || [], soft)).sort((a, b) => a.firedAt - b.firedAt)) {
    if (out.some((o) => o.sym === s.sym && o.status !== 'wide')) continue;
    const spread = medianSpread(await api.quotes(s.sym, new Date(s.firedAt - RULE.spreadSec * 1000).toISOString(), new Date(s.firedAt).toISOString(), 'sip'));
    const o = newOrder({ day, sym: s.sym, setup: s.setup, entry: s.plan.entry, firedAt: s.firedAt, spread, rPct: +((100 * s.plan.R) / s.plan.entry).toFixed(2) }); out.push(o);
    if (spread == null || spread > RULE.maxSpread) { o.status = 'wide'; continue; }
    for (let t = s.firedAt; t < flatMs + 60000 && (o.status === 'waiting' || o.status === 'open'); t += 10 * 60000) walk(o, await api.quotes(s.sym, new Date(Math.max(t, o.seen + 1000)).toISOString(), new Date(t + 10 * 60000).toISOString(), 'sip'), flatMs);
  }
  return out;
}
