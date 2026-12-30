// DROP12 (27 Dec 2026, the user's choice after a three-year test): buy the first fall of 12% from the day's running high
// during the first hour, only while the market state is an up trend; sell everything at +2%, or before the close.
// The stop sits 15% under the entry (an emergency stop: every closer one removed the profit in the test).
// One trade a day, two a week. Measured Dec 2023 – 24 Dec 2026.
// The rule was picked after seeing those years, so the live record is its real test.
// 28 Dec 2026 (user): only when the stock trades with a tight spread. With the bid and ask of those days the rule as first built turned
// $1000 into about $900 (102 trades); with a spread of at most 0.40% in the 30 seconds before the touch it made 48 trades, 42 winners, $1713.
// On the Shariah list as cut on 19 Dec (16 of the stocks it traded are out): 41 trades, 34 winners, $1000 to $1375 (2024 +81, 2025 +227, 2026 +11).
// The entry is the ask.
// 30 Dec 2026 (user: publish it on its own): a third, separate list of recommendations. Its trades live in days/<day>/dip12recs.json, on their own account
// of 1000$ that profits and losses stay in. The program's recommendations, limits, results and learning do not see it, nor does the 0.4% list, and it does not see them.
//
// Same definitions as the lab (engine/lab.js ipCollect, engine/regimes.js downEvents): the 100 Shariah stocks with the
// highest first-5-minute volume against their usual volume, the high of the minutes before the touch, state from SPY.
import { ms, volumeShare } from './indicators.js';
import { dailyContext } from './backtest.js';
import { marketState } from './regime.js';
import { ny, nyToUtc, now, sleep, isoNy, addDays, dowOf } from './clock.js';
import { DayCollection, readJSON, writeJSON, dayRel, listDays } from './store.js';
import { DEFAULTS } from './config.js';
import { notify } from './notify.js';
import { log, warn } from './log.js';

export const FILE = 'dip12recs';

export const SETUP = 'DROP12';
export const LABEL = 'هبوط 12% أول ساعة';
export const RULE = {
  drop: 12, near: 9, target: 2, stop: 15, pool: 100, from: '09:45', until: '10:30', perDay: 1, perWeek: 2,
  chasePct: 0.5,       // seen more than this above the 12% line: missed, no recommendation
  lateMs: 150000,      // a touch found later than this (e.g. after a restart) is only logged
  minCash: 60, maxSpread: 0.40, spreadSec: 30, // median bid-ask spread (% of the ask) of the seconds before the touch
  pollMs: 5000, maxNear: 4,
  hist: { n: 41, wins: 34, avgUsd: 7.8, avgWin: 18, avgLoss: -41.9, stops: 0 }, // on today's Shariah list (19 Dec)
};

// The pool: opening volume (first five minutes) against the usual, as in the lab.
export function pickPool(bars, daily, day, openMs, max = RULE.pool) {
  const out = [];
  for (const [s, b] of Object.entries(bars)) {
    const o5 = b.filter((x) => ms(x.t) >= openMs).slice(0, 5), dc = dailyContext(daily[s], day);
    if (o5.length < 5 || !dc || !(dc.pc > 5) || !(dc.atrD > 0.5) || !(dc.avgVol > 0)) continue;
    const r5 = o5.reduce((a, x) => a + x.v, 0) / (dc.avgVol * volumeShare(5));
    if (r5 > 1) out.push({ s, r5: +r5.toFixed(2), pc: dc.pc });
  }
  return out.sort((a, b) => b.r5 - a.r5).slice(0, max);
}

// Follows one stock. scan() takes the session's minute bars so far (the last one may still be forming) and the latest
// price; returns the first touch of the 12% line ({ level, t }) or null. Each touch is reported once.
export class DropTracker {
  constructor(drop = RULE.drop) { this.k = 1 - drop / 100; this.hi = -Infinity; this.i = 0; this.done = null; }
  scan(bars, price = null, t = now()) {
    if (this.done) return null;
    for (; this.i < bars.length; this.i++) {
      const b = bars[this.i], bt = ms(b.t), level = this.hi * this.k;
      if (this.i >= 5 && b.l <= level) return (this.done = { level: Math.min(level, b.o), t: bt, hi: this.hi });
      if (bt + 60000 > t) break; // still forming: its high does not count yet, and it is read again next time
      this.hi = Math.max(this.hi, b.h);
    }
    if (price > 0 && this.i >= 5 && price <= this.hi * this.k) return (this.done = { level: this.hi * this.k, t, hi: this.hi });
    return null;
  }
  get level() { return this.hi * this.k; }
  dropNow(price) { return this.hi > 0 && price > 0 ? (1 - price / this.hi) * 100 : 0; }
}

// Median spread, in % of the ask, over the seconds [t - sec, t]; the last quote of each second stands until the next one.
export function spreadBefore(quotes, t, sec = RULE.spreadSec) {
  const last = new Map();
  for (const q of quotes) if (q.bp > 0 && q.ap > q.bp) last.set(Math.floor(ms(q.t) / 1000), ((q.ap - q.bp) / q.ap) * 100);
  const end = Math.floor(t / 1000), keys = [...last.keys()].sort((a, b) => a - b), v = [];
  let i = 0, cur = null;
  for (let k = end - sec; k <= end; k++) { while (i < keys.length && keys[i] <= k) cur = last.get(keys[i++]); if (cur != null) v.push(cur); }
  if (!v.length) return null;
  v.sort((a, b) => a - b); const h = v.length >> 1;
  return v.length % 2 ? v[h] : (v[h - 1] + v[h]) / 2;
}

export function dropPlan({ sym, entry, level, spread, equity, feePerSide = 1, rule = RULE }) {
  const r2 = (x) => +x.toFixed(entry < 5 ? 4 : 2);
  const e = r2(entry), stop = r2(entry * (1 - rule.stop / 100)), R = +(e - stop).toFixed(4);
  const shares = Math.floor((equity / e) * 100) / 100, fees = 2 * feePerSide, H = rule.hist, p = H.wins / H.n;
  const price = r2(entry * (1 + rule.target / 100));
  const t = { price, r: +((price - e) / R).toFixed(2), pct: +((price / e - 1) * 100).toFixed(2), prob: +p.toFixed(2), n: H.n, netUsd: +(shares * (price - e) - fees).toFixed(2), why: `بيع كامل · وصل أو ربح في ${H.wins} من ${H.n} حالة في التجربة` };
  return {
    setup: SETUP, label: LABEL, entry: e, stop, R, rPct: rule.stop, stopAtr: 0, atr5: R, ext: 0, level: r2(level), maxBuy: r2(level * (1 + rule.chasePct / 100)), spread,
    exit: 'full', hold: true, targets: [t], stopProb: +((H.stops + 1) / (H.n + 2)).toFixed(2), expected: 1,
    ev: +((H.avgUsd / 1000) * e / R).toFixed(3), win: +p.toFixed(2), nExp: H.n, costR: +(fees / (shares * R)).toFixed(3), fails: [],
    sizing: { shares, cost: +(shares * e).toFixed(2), fees, riskUsd: +(shares * R + fees).toFixed(2) },
  };
}

const fmt = (x) => (x == null ? '—' : Number(x).toFixed(2)), money = (x) => `${x >= 0 ? '+' : ''}${x.toFixed(2)}$`;
const uae = (t) => { const m = Math.floor(t / 60000 + 240) % 1440, h = Math.floor(m / 60); return `${h % 12 || 12}:${String(m % 60).padStart(2, '0')} ${h < 5 ? 'بعد منتصف الليل' : h < 12 ? 'الصبح' : h < 16 ? 'الظهر' : 'المسا'}`; };

// The list itself: issues, follows and closes the trades of this rule only.
export class Book {
  constructor({ day, flatMs, send = notify }) { Object.assign(this, { day, flatMs, send }); this.col = new DayCollection(day, FILE); }
  all() { return this.col.all(); }
  active() { return this.all().filter((r) => r.status === 'active'); }
  flush() { this.col.flush(); }
  issueHeld({ sym, name, sector, setup, label, plan, sh, reasons, snapshot }) {
    const t = now();
    if (this.active().length || this.all().some((r) => r.sym === sym)) return null;
    const rec = {
      id: `${this.day}-${sym}-${setup}`, day: this.day, sym, name, firedAt: t, firedNy: ny(t).hm, validUntil: t + 3 * 60000, setup, label, sector, plan, status: 'active', maxP: plan.entry, minP: plan.entry, last: plan.entry,
      sh: sh ? { st: sh.st, why: sh.why } : null, reasons, snapshot, timeline: [{ t, what: 'صدرت التوصية', note: label }],
    };
    this.col.upsert(rec); this.flush();
    this.send({ title: `🟧 هبوط 12% · اشترِ ${sym}`, message: `قائمة منفصلة عن توصيات البرنامج\nدخول ${fmt(plan.entry)} (لا تشترِ فوق ${fmt(plan.maxBuy)})\nالهدف ${fmt(plan.targets[0].price)} بيع كامل (+${RULE.target}%)\nوقف الطوارئ ${fmt(plan.stop)} (−${RULE.stop}%)\nإذا ما وصل: البيع ${uae(this.flatMs)}`, priority: 5, tags: ['large_orange_square'] });
    return rec;
  }
  closeRec(r, p, why, t, what) {
    const S = r.plan.sizing, net = +(S.shares * (p - r.plan.entry) - S.fees).toFixed(2);
    Object.assign(r, { status: 'closed', closedAt: t, exit: +p.toFixed(4), exitReason: why, result: { net } });
    r.timeline.push({ t, what: why, note: `الصافي ${money(net)}` }); this.col.upsert(r); this.flush();
    this.send({ title: `🟧 ${r.sym}: ${why}، ${what}`, message: `بيع ${fmt(p)} · الصافي ${money(net)}`, priority: 5, tags: [net >= 0 ? 'white_check_mark' : 'x'] });
  }
  onPrice(sym, p, t) {
    for (const r of this.active().filter((x) => x.sym === sym)) {
      r.last = p; r.maxP = Math.max(r.maxP, p); r.minP = Math.min(r.minP, p); this.col.dirty = true;
      if (p <= r.plan.stop) this.closeRec(r, r.plan.stop, 'ضرب وقف الطوارئ', t, 'اطلع');
      else if (p >= r.plan.targets[0].price) this.closeRec(r, r.plan.targets[0].price, 'وصل الهدف', t, 'بِع الكل');
    }
  }
  flatten(t = now()) { for (const r of this.active()) this.closeRec(r, r.last, 'آخر الجلسة', t, 'بِع الحين'); }
}

// How many DROP12 recommendations this NY week already has (from the saved day files plus today's).
export function usedThisWeek(day, todays, daysList = listDays(), read = (d) => readJSON(dayRel(d, `${FILE}.json`), [])) {
  const mon = addDays(day, -((dowOf(day) + 6) % 7));
  let n = todays.filter((r) => r.setup === SETUP).length;
  for (const d of daysList) if (d >= mon && d < day) n += read(d).filter((r) => r.setup === SETUP).length;
  return n;
}

// Closed DROP12 trades of all saved days: the account is one continuous $1000 (profits and losses stay in it).
export function netSoFar(todays, day, daysList = listDays(), read = (d) => readJSON(dayRel(d, `${FILE}.json`), [])) {
  const sum = (rs) => rs.filter((r) => r.setup === SETUP && r.status === 'closed' && r.result && r.counted !== false).reduce((a, r) => a + r.result.net, 0);
  return +(sum(todays) + daysList.filter((d) => d < day).reduce((a, d) => a + sum(read(d)), 0)).toFixed(2);
}

export class Dip12 {
  // api: the data client; recs: the day's recommendations; list: tradable names; onIssue: publish hook; alert: phone alert.
  constructor({ api, recs, list, day, openMs, flatMs, cfg, equity, alert, onIssue = () => {}, sh = () => null, feed = 'sip', rule = RULE }) {
    Object.assign(this, { api, recs, list, day, openMs, flatMs, cfg, equity, alert, onIssue, sh, feed, rule });
    this.by = Object.fromEntries(list.map((x) => [x.s, x]));
    this.log = readJSON(dayRel(day, 'dip12.json'), { day, rule: { ...rule }, pool: [], near: [], touches: [] });
    this.tr = {}; this.fed = {}; this.state = null; this.stopped = false;
  }
  save() { writeJSON(dayRel(this.day, 'dip12.json'), this.log); }
  active() { return this.recs.active().filter((r) => r.setup === SETUP); }
  room() {
    const today = this.recs.all().filter((r) => r.setup === SETUP).length;
    if (today >= this.rule.perDay) return 'day';
    if (usedThisWeek(this.day, this.recs.all()) >= this.rule.perWeek) return 'week';
    return null;
  }
  async bars(syms, from, t) {
    const out = await this.api.bars(syms, { timeframe: '1Min', start: new Date(from).toISOString(), end: new Date(t).toISOString(), feed: this.feed });
    for (const s of Object.keys(out)) out[s] = out[s].filter((x) => ms(x.t) >= this.openMs);
    return out;
  }
  async prepare() {
    const syms = this.list.map((x) => x.s);
    this.daily = await this.api.bars([...syms, 'SPY'], { timeframe: '1Day', start: isoNy(addDays(this.day, -45), '00:00'), end: isoNy(addDays(this.day, -1), '20:00'), feed: 'sip' });
    this.spyPc = (dailyContext(this.daily.SPY, this.day) || {}).pc || null;
  }
  async choosePool() {
    const b = await this.bars(this.list.map((x) => x.s), this.openMs, this.openMs + 5 * 60000 - 1000);
    this.pool = pickPool(b, this.daily, this.day, this.openMs, this.rule.pool);
    for (const p of this.pool) this.tr[p.s] = new DropTracker(this.rule.drop);
    this.log.pool = this.pool.map((p) => [p.s, p.r5]); this.log.poolAt = now(); this.save();
    log(`DROP12 pool: ${this.pool.length} stocks`);
  }
  // The spread before the touch and the price to pay now.
  async quote(sym, t) {
    try {
      const to = t - this.rule.pollMs, q = await this.api.quotes(sym, new Date(to - (this.rule.spreadSec + 30) * 1000).toISOString(), new Date(t).toISOString(), this.feed);
      const l = q.filter((x) => x.bp > 0 && x.ap > x.bp).pop();
      return { spread: spreadBefore(q, to, this.rule.spreadSec), ask: l ? l.ap : null, bid: l ? l.bp : null };
    } catch (e) { warn('dip12 quote', e); return { spread: null, ask: null, bid: null }; }
  }
  // One look at the pool. Returns the recommendation when one is issued.
  async look() {
    const t = now(), syms = this.pool.map((p) => p.s);
    const [b, sn] = await Promise.all([this.bars([...syms, 'SPY'], this.openMs, t), this.api.snapshots(syms, this.feed)]);
    const st = marketState(b.SPY || [], this.spyPc, t, this.openMs); this.state = st ? st.state : null;
    const inWindow = t >= nyToUtc(this.day, this.rule.from) && t < nyToUtc(this.day, this.rule.until);
    const hits = [];
    for (const p of this.pool) {
      const s = p.s, tk = this.tr[s], px = sn[s] && sn[s].latestTrade ? sn[s].latestTrade.p : null;
      const hit = tk.scan(b[s] || [], px, t);
      if (hit) hits.push({ s, px, ...hit });
      else if (!tk.done && px && inWindow && this.state === 'trendUp' && tk.dropNow(px) >= this.rule.near && !this.log.near.some((x) => x.s === s) && this.log.near.length < this.rule.maxNear && !this.room()) {
        const lv = tk.level; this.log.near.push({ s, t, px, level: +lv.toFixed(4) }); this.save();
        this.alert({ title: `🟧 استعد: ${s} نازل ${tk.dropNow(px).toFixed(1)}%`, message: `خط الشراء ${lv.toFixed(2)} · الهدف ${(lv * (1 + this.rule.target / 100)).toFixed(2)} · الوقف ${(lv * (1 - this.rule.stop / 100)).toFixed(2)}\nلا تشترِ قبل تنبيه التوصية.`, priority: 4, tags: ['eyes'] });
      }
    }
    hits.sort((x, y) => x.t - y.t || (x.s < y.s ? -1 : 1));
    let issued = null;
    for (const h of hits) {
      const px = h.px || h.level, why = [];
      if (this.state !== 'trendUp') why.push('state');
      if (!(h.t >= nyToUtc(this.day, this.rule.from) && h.t < nyToUtc(this.day, this.rule.until))) why.push('window');
      const full = this.room(); if (full) why.push(full);
      if (t - h.t > this.rule.lateMs) why.push('late');
      if (!(h.level > 3)) why.push('price');
      const q = why.length ? { spread: null, ask: null } : await this.quote(h.s, t), pay = Math.max(px, q.ask || 0);
      if (!why.length) {
        if (q.spread == null) why.push('no quotes'); else if (q.spread > this.rule.maxSpread) why.push('spread');
        if (pay > h.level * (1 + this.rule.chasePct / 100)) why.push('missed');
        if (this.equity() < this.rule.minCash) why.push('cash');
      }
      this.log.touches.push({ s: h.s, t: h.t, seenAt: t, level: +h.level.toFixed(4), hi: h.hi, price: px, ask: q.ask, spread: q.spread == null ? null : +q.spread.toFixed(3), state: this.state, why });
      if (!why.length) issued = this.issue({ ...h, spread: q.spread }, pay, t) || issued;
      else log(`DROP12 ${h.s} touch at ${h.level.toFixed(2)} not used (${why.join(',')})`);
    }
    if (hits.length) this.save();
    return issued;
  }
  issue(h, px, t) {
    const u = this.by[h.s] || {}, entry = Math.max(h.level, px); // a buy at the line, or at the price seen when it is already a little above
    const p = dropPlan({ sym: h.s, entry, level: h.level, spread: +((entry * h.spread) / 100).toFixed(4), equity: this.equity(), feePerSide: this.cfg.feePerSide, rule: this.rule });
    const drop = (1 - h.level / h.hi) * 100;
    const rec = this.recs.issueHeld({
      sym: h.s, name: u.name || h.s, sector: (this.sh(h.s) || {}).sector || null, setup: SETUP, label: LABEL, plan: p, sh: this.sh(h.s),
      reasons: [
        { k: 'نزل من قمة اليوم', v: `${drop.toFixed(1)}% (القمة ${h.hi.toFixed(2)})`, good: true },
        { k: 'حالة السوق', v: 'اتجاه صاعد', good: true },
        { k: 'السبريد', v: `${h.spread.toFixed(2)}% (المسموح ${this.rule.maxSpread.toFixed(2)}%)`, good: true },
        { k: 'الوقت', v: `${ny(t).hm} نيويورك (أول ساعة)`, good: true },
        { k: 'التجربة', v: `${this.rule.hist.wins} رابحة من ${this.rule.hist.n}`, good: true },
        { k: 'الوقف', v: `${this.rule.stop}% · وقف طوارئ واسع`, good: false },
      ],
      snapshot: { level: h.level, hi: h.hi, touchAt: h.t, seenAt: t, price: px, spread: +h.spread.toFixed(3), state: this.state, pool: (this.pool.find((x) => x.s === h.s) || {}).r5 || null },
    });
    if (rec) this.onIssue(rec);
    return rec;
  }
  // Price of the open trade: closed minutes since the entry (stop checked before the target), then the latest trade.
  async follow() {
    const open = this.active(); if (!open.length) return;
    const t = now(), syms = open.map((r) => r.sym), from = Math.min(...open.map((r) => r.firedAt)) - 60000;
    const [b, sn] = await Promise.all([this.bars(syms, from, t), this.api.snapshots(syms, this.feed)]);
    for (const r of open) {
      const k = 1 - ((r.snapshot && r.snapshot.spread) || 0) / 200;
      for (const x of b[r.sym] || []) {
        const bt = ms(x.t);
        if (bt <= r.firedAt || bt + 60000 > t || bt <= (this.fed[r.id] || 0)) continue;
        this.fed[r.id] = bt;
        this.recs.onPrice(r.sym, x.l * k, bt); this.recs.onPrice(r.sym, x.h * k, bt); // a sale gets the bid, half a spread under the trade
      }
      const px = sn[r.sym] && sn[r.sym].latestTrade ? sn[r.sym].latestTrade.p : null;
      if (px) this.recs.onPrice(r.sym, px * k, t);
    }
    this.recs.flush();
  }
  // Runs next to the main session loop until the flat time.
  async run() {
    if (this.feed !== 'sip') { warn('dip12', 'needs the real-time SIP feed; off today'); return; }
    const until = nyToUtc(this.day, this.rule.until);
    while (!this.stopped && now() < this.flatMs) {
      const t0 = now();
      try {
        if (t0 < until && t0 >= this.openMs + 5 * 60000 + 10000) {
          if (!this.daily) await this.prepare();
          if (!this.pool) await this.choosePool();
          if (this.pool.length) await this.look();
        } else if (!this.daily && t0 < until) await this.prepare();
        await this.follow();
      } catch (e) { warn('dip12', e); }
      if (now() >= until && !this.active().length) break;
      await sleep(Math.max(500, this.rule.pollMs - (now() - t0)));
    }
  }
  stop() { this.stopped = true; }
  // At the flat time: one last look at the price, then whatever is still held is sold.
  async finish() { this.stop(); if (!this.active().length) return; try { await this.follow(); } catch (e) { warn('dip12', e); } this.recs.flatten(Math.min(now(), this.flatMs)); }
}

// For the app: the rule, today's trade and near misses, and the totals since the start.
export function dipView(day, todays = null, daysList = listDays(), read = (d) => readJSON(dayRel(d, `${FILE}.json`), [])) {
  const T = todays || read(day), old = daysList.filter((d) => d < day).flatMap(read), C = [...old, ...T].filter((r) => r.status === 'closed' && r.result), l = readJSON(dayRel(day, 'dip12.json'), null);
  const brief = (r) => ({ id: r.id, day: r.day, sym: r.sym, firedAt: r.firedAt, entry: r.plan.entry, stop: r.plan.stop, target: r.plan.targets[0].price, last: r.last, status: r.status, exit: r.exit ?? null, why: r.exitReason || null, usd: r.result ? r.result.net : null });
  return { day, rule: { drop: RULE.drop, target: RULE.target, stop: RULE.stop, from: RULE.from, until: RULE.until, maxSpread: RULE.maxSpread, perWeek: RULE.perWeek }, week: usedThisWeek(day, T, daysList, read), n: C.length, wins: C.filter((r) => r.result.net > 0).length, usd: +C.reduce((a, r) => a + r.result.net, 0).toFixed(2), equity: +((DEFAULTS.capital || 1000) + C.reduce((a, r) => a + r.result.net, 0)).toFixed(2), today: T.map(brief), last: C.filter((r) => r.day !== day).slice(-6).map(brief), touches: l ? l.touches.filter((x) => !x.why.includes('window') && !x.why.includes('late')).slice(-3).map((x) => ({ s: x.s, spread: x.spread, why: x.why })) : [] };
}
