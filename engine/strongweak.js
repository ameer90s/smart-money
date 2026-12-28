// STRONGWEAK (28 Dec 2026, user): strong stocks bought while the market is weak, held ten sessions.
//   market weak : the liquid Shariah stocks fell more than 2% on average over the last 20 sessions
//   strong      : close above its 200-day average
//   pulled back : close at least 15% under its highest close of 60 sessions
//   liquid      : median of close x volume over 20 sessions at least $50M, price at least $10
//   choice      : the two most traded of those; half of the account in each
//   buy at the next open, stop 15% under the entry, sell at the close of the tenth session (the entry day is the first).
// One round at a time: nothing new until the ten sessions are over, also when both stocks were stopped earlier (as tested).
// Paper record only. Test 2019-2026: engine/strongweak.js is checked against it in test/strongweak.js.
import { ms } from './indicators.js';
import { ny, nyToUtc, now, sleep, isoNy, addDays } from './clock.js';
import { readJSON, writeJSON } from './store.js';
import { log, warn } from './log.js';

export const LABEL = 'سهم قوي في سوق ضعيف';
export const REL = 'strongweak.json';
export const RULE = {
  market: -0.02, back: 20, high: 60, off: -0.15, avg: 200, advDays: 20, minAdv: 5e7, minPrice: 10,
  picks: 2, hold: 10, stop: 15, spreadPct: 0.07, lateMs: 10 * 60000, pollMs: 20000, sellMin: 10,
};

const median = (a) => { const b = [...a].sort((x, y) => x - y), k = b.length >> 1; return b.length % 2 ? b[k] : (b[k - 1] + b[k]) / 2; };

// daily: { SYM: [{ t, o, h, l, c, v }] } in date order; dates: the exchange's sessions, the last one is the signal day.
// A stock with a missing session inside a window does not count for that window.
export function signal(daily, dates, rule = RULE) {
  const D = dates.slice(-rule.avg), n = D.length, need = Math.max(rule.back + 1, rule.high, rule.advDays);
  if (n < need) return { ok: false, day: dates[dates.length - 1] || null, mk: null, n: 0, weak: false, picks: [], cands: 0 };
  const ix = new Map(D.map((d, i) => [d, i]));
  let sum = 0, cnt = 0; const cands = [];
  for (const [s, bars] of Object.entries(daily)) {
    const c = new Array(n).fill(NaN), dv = new Array(n).fill(NaN);
    for (const b of bars) { const i = ix.get(b.t.slice(0, 10)); if (i != null) { c[i] = b.c; dv[i] = b.c * b.v; } }
    const last = c[n - 1], old = c[n - 1 - rule.back];
    if (!(last >= rule.minPrice)) continue;
    const w = dv.slice(-rule.advDays); if (w.some(Number.isNaN)) continue;
    const adv = median(w); if (adv < rule.minAdv) continue;
    if (old > 0) { sum += last / old - 1; cnt++; }
    const hw = c.slice(-rule.high); if (hw.some(Number.isNaN)) continue;
    const off = last / Math.max(...hw) - 1; if (!(off < rule.off)) continue;
    if (n < rule.avg || c.some(Number.isNaN)) continue;
    const above = last / (c.reduce((a, x) => a + x, 0) / n) - 1;
    if (above > 0) cands.push({ s, close: last, off, above, adv });
  }
  cands.sort((a, b) => b.adv - a.adv);
  const mk = cnt ? sum / cnt : null, weak = mk != null && mk < rule.market;
  return { ok: true, day: D[n - 1], mk, n: cnt, weak, cands: cands.length, picks: weak ? cands.slice(0, rule.picks) : [] };
}

// Net dollars of one leg: commission on both sides and the usual spread.
export const legNet = (leg, exit, feePerSide = 1, rule = RULE) => +(leg.shares * (exit - leg.entry) - 2 * feePerSide - (leg.shares * leg.entry * rule.spreadPct) / 100).toFixed(2);

export function openLeg(p, entry, cash, rule = RULE) {
  const e = +entry.toFixed(entry < 5 ? 4 : 2), shares = Math.floor((cash / e) * 1000) / 1000;
  return { sym: p.s, name: p.name || p.s, status: 'open', entry: e, stop: +(e * (1 - rule.stop / 100)).toFixed(2), shares, cost: +(shares * e).toFixed(2), last: e, off: +(p.off * 100).toFixed(1), above: +(p.above * 100).toFixed(1), adv: Math.round(p.adv) };
}

// The price a leg leaves at when a bar reaches its stop: the open when the session opened under it, otherwise the stop.
export const stopFill = (leg, bar, isOpen) => (bar.l > leg.stop ? null : isOpen && bar.o <= leg.stop ? bar.o : leg.stop);

export const netOf = (rounds) => +rounds.flatMap((r) => r.legs).filter((l) => l.status === 'closed').reduce((a, l) => a + l.net, 0).toFixed(2);

export function load() { return readJSON(REL, { rounds: [], check: null }); }

// What the app shows.
export function view(st = load(), capital = 1000) {
  const cur = st.rounds.find((r) => r.status !== 'done') || null, done = st.rounds.filter((r) => r.status === 'done');
  const legs = done.flatMap((r) => r.legs).filter((l) => l.status === 'closed');
  return { label: LABEL, rule: RULE, check: st.check, round: cur, last: done.slice(-3), equity: +(capital + netOf(st.rounds)).toFixed(2), trades: legs.length, wins: legs.filter((l) => l.net > 0).length };
}

const f2 = (x) => Number(x).toFixed(2), pc = (x) => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(1)}%`, usd = (x) => `${x >= 0 ? '+' : '-'}${Math.abs(x).toFixed(0)}$`;

export class StrongWeak {
  constructor({ api, day, openMs, flatMs, cfg, symbols, nameOf = () => null, alert = () => {}, onChange = () => {}, feed = 'sip', rule = RULE }) {
    Object.assign(this, { api, day, openMs, flatMs, cfg, symbols, nameOf, alert, onChange, feed, rule });
    this.st = load(); this.fed = {}; this.stopped = false;
  }
  save() { writeJSON(REL, this.st); this.onChange(); }
  get cur() { return this.st.rounds.find((r) => r.status !== 'done') || null; }
  daily(syms, back, adjustment = 'all') {
    return this.api.bars(syms, { timeframe: '1Day', start: isoNy(addDays(this.day, -back), '00:00'), end: isoNy(addDays(this.day, -1), '20:00'), feed: 'sip', adjustment, per: 100 });
  }
  // Before the open: count the sessions of the open round, or look for a new one. Once a day.
  async morning() {
    const r = this.cur;
    if (r && r.status === 'open') return this.countSession(r);
    if (r && r.status === 'pending' && r.day !== this.day) { r.status = 'done'; r.why = 'missed'; this.save(); } // the engine was not running at that open
    if (this.cur || (this.st.check && this.st.check.day === this.day)) return;
    const spy = (await this.daily(['SPY'], 420)).SPY || [], dates = spy.map((b) => b.t.slice(0, 10));
    const bars = await this.daily(this.symbols(), 420), s = signal(bars, dates, this.rule);
    if (!s.ok) throw new Error('strongweak: not enough daily history');
    this.st.check = { day: this.day, signalDay: s.day, mk: +s.mk.toFixed(4), weak: s.weak, stocks: s.n, cands: s.cands };
    log(`STRONGWEAK ${this.day}: market 20 sessions ${pc(s.mk)} (${s.n} stocks), ${s.weak ? 'weak' : 'not weak'}, candidates ${s.cands}, picks ${s.picks.map((p) => p.s).join(' ') || '-'}`);
    if (s.picks.length) {
      this.st.rounds.push({ id: `${this.day}-SW`, day: this.day, signalDay: s.day, mk: +s.mk.toFixed(4), status: 'pending', session: 0, picks: s.picks.map((p) => ({ ...p, name: this.nameOf(p.s) || p.s })), legs: [] });
      const cash = this.equity() / this.rule.picks;
      this.alert({ title: `جهّز للافتتاح: ${s.picks.map((p) => p.s).join(' و ')}`, message: `${LABEL}\nالسوق ${pc(s.mk)} في 20 يوم\n${s.picks.map((p) => `${p.s}: آخر سعر ${f2(p.close)} · المبلغ ${cash.toFixed(0)}$`).join('\n')}\nالشراء مع الافتتاح. الوقف يوصلك بعد الدخول.`, priority: 5, tags: ['alarm_clock'] });
    }
    this.save();
  }
  equity() { return Math.max(0, this.cfg.capital + netOf(this.st.rounds)); }
  async countSession(r) {
    if (r.counted === this.day) return;
    const spy = (await this.daily(['SPY'], 60)).SPY || [];
    r.session = spy.filter((b) => b.t.slice(0, 10) >= r.day).length + 1; r.counted = this.day;
    await this.rebase(r);
    this.save();
    const open = r.legs.filter((l) => l.status === 'open');
    if (r.session >= this.rule.hold && open.length) this.alert({ title: `اليوم آخر يوم: ${open.map((l) => l.sym).join(' و ')}`, message: `${LABEL}\nالبيع قبل الإغلاق بـ${this.rule.sellMin} دقائق. بيوصلك تنبيه.`, priority: 4, tags: ['hourglass'] });
  }
  // A split while the stock is held: the split-adjusted open of the entry day moves, and entry, stop and shares move with it.
  async rebase(r) {
    const open = r.legs.filter((l) => l.status === 'open'); if (!open.length) return;
    const b = await this.daily(open.map((l) => l.sym), 60, 'split');
    for (const l of open) {
      const e = (b[l.sym] || []).find((x) => x.t.slice(0, 10) === r.day); if (!e) continue;
      const k = e.o / l.open0; if (Math.abs(k - 1) < 0.1) continue;
      log(`STRONGWEAK ${l.sym}: split, prices x${k.toFixed(4)}`);
      l.entry = +(l.entry * k).toFixed(4); l.stop = +(l.stop * k).toFixed(4); l.last = +(l.last * k).toFixed(4); l.shares = +(l.shares / k).toFixed(4); l.open0 = e.o;
      this.alert({ title: `${l.sym}: تقسيم أسهم`, message: `الوقف الجديد ${f2(l.stop)} · الدخول ${f2(l.entry)}. عدّل الوقف في منصتك.`, priority: 4, tags: ['warning'] });
    }
  }
  // At the open: the entry is the session's opening price.
  async enter(r) {
    const t = now();
    if (t - this.openMs > this.rule.lateMs) { r.status = 'done'; r.why = 'late'; this.save(); warn('strongweak', new Error('started too long after the open; round skipped')); return; }
    const b = await this.minutes(r.picks.map((p) => p.s), this.openMs, t), cash = this.equity() / this.rule.picks;
    if (r.picks.some((p) => !(b[p.s] || []).length) && t - this.openMs < 5 * 60000) return; // no trade yet: look again
    for (const p of r.picks) { const x = (b[p.s] || [])[0]; if (x) r.legs.push({ ...openLeg(p, x.o, cash, this.rule), open0: x.o }); }
    if (!r.legs.length) { r.status = 'done'; r.why = 'no open'; this.save(); return; }
    r.status = 'open'; r.session = 1; r.counted = this.day; r.firedAt = t; this.save();
    const risk = r.legs.reduce((a, l) => a - legNet(l, l.stop, this.cfg.feePerSide, this.rule), 0);
    this.alert({ title: `توصية شراء ${r.legs.map((l) => l.sym).join(' و ')}`, message: `${LABEL}\n${r.legs.map((l) => `${l.sym}: دخول ${f2(l.entry)} · وقف ${f2(l.stop)} · ${l.shares} سهم (${l.cost.toFixed(0)}$)`).join('\n')}\nالبيع آخر اليوم العاشر. لو ضرب الوقفين: -${risk.toFixed(0)}$ تقريبًا.`, priority: 5, tags: ['chart_with_upwards_trend'] });
  }
  async minutes(syms, from, t) {
    const out = await this.api.bars(syms, { timeframe: '1Min', start: new Date(from).toISOString(), end: new Date(t).toISOString(), feed: this.feed });
    for (const s of Object.keys(out)) out[s] = out[s].filter((x) => ms(x.t) >= this.openMs && ms(x.t) < this.flatMs + 5 * 60000);
    return out;
  }
  close(r, l, price, why, t) {
    Object.assign(l, { status: 'closed', exit: +price.toFixed(2), exitDay: this.day, exitAt: t, why, last: price, net: legNet(l, price, this.cfg.feePerSide, this.rule) });
    this.alert({ title: `بيع ${l.sym} الآن · ${usd(l.net)}`, message: `${why === 'stop' ? 'ضرب الوقف' : 'انتهى اليوم العاشر'}\nالخروج ${f2(l.exit)} · الدخول ${f2(l.entry)} · الصافي ${l.net >= 0 ? '+' : ''}${l.net}$`, priority: 5, tags: [l.net >= 0 ? 'white_check_mark' : 'octagonal_sign'] });
  }
  async follow(r) {
    const open = r.legs.filter((l) => l.status === 'open'), t = now(); if (!open.length) return;
    const from = Math.min(...open.map((l) => this.fed[l.sym] || this.openMs)), b = await this.minutes(open.map((l) => l.sym), from, t);
    let ch = false;
    for (const l of open) {
      const bars = b[l.sym] || [];
      for (const x of bars) {
        const first = r.session > 1 && !this.fed[l.sym] && x === bars[0];
        const p = stopFill(l, x, first);
        if (p != null) { this.close(r, l, p, 'stop', t); ch = true; break; }
        this.fed[l.sym] = ms(x.t); // the last minute may still be forming: it is read again next time
        l.last = x.c;
      }
      if (l.status === 'open' && r.session >= this.rule.hold && t >= this.flatMs - (this.rule.sellMin - 5) * 60000 && bars.length) { this.close(r, l, l.last, 'time', t); ch = true; }
    }
    if (ch) this.save();
  }
  async run() {
    if (this.feed !== 'sip') { warn('strongweak', new Error('needs the real-time SIP feed; off today')); return; }
    let ready = false;
    while (!this.stopped) {
      const t0 = now();
      try {
        if (!ready) { await this.morning(); ready = true; }
        const r = this.cur;
        if (!r) break;
        if (t0 >= this.openMs + 65000) { if (r.status === 'pending') await this.enter(r); else if (t0 < this.flatMs + 60000) await this.follow(r); }
        if (t0 >= this.flatMs + 60000) break;
      } catch (e) { warn('strongweak', e); }
      await sleep(Math.max(1000, this.rule.pollMs - (now() - t0)));
    }
    const r = this.cur;
    if (r && r.status === 'open' && r.session >= this.rule.hold && now() >= this.flatMs && r.legs.every((l) => l.status === 'closed')) { r.status = 'done'; r.net = +r.legs.reduce((a, l) => a + l.net, 0).toFixed(2); this.save(); }
    else if (r) this.save();
  }
  stop() { this.stopped = true; }
}
