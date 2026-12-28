// ROUNDS (28 Dec 2026, user): two rules that hold for days, one round at a time, in the account they share with DROP12.
// Looked at before every open while no stock is held. A wide sell-off is bought first; without one, strong stocks in a weak market.
//
//   WASHOUT  at least 5% of the liquid Shariah stocks are oversold (RSI 14 under 35, usual daily range above 4%):
//            buy the two of them that fell most in 20 sessions, five sessions.
//   STRONG   the liquid Shariah stocks fell more than 2% on average over 20 sessions: buy the two most traded of those
//            above their 200-day average and at least 15% under their 60-session high, ten sessions.
//   liquid   median of close x volume over 20 sessions at least $50M, price at least $10.
//   Both     bought at the next open, a quarter of the account in each, stop 15% under the entry, sold at the close of the last session.
// A round ends when both stocks are sold; the next one may start the morning after. Paper record only.
// Test 2019-2026 and the check of this file against it: test/rounds.js and the project notes of 28 Dec 2026.
import { ms } from './indicators.js';
import { ny, nyToUtc, now, sleep, isoNy, addDays } from './clock.js';
import { readJSON, writeJSON } from './store.js';
import { log, warn } from './log.js';

export const REL = 'rounds.json';
export const RULE = {
  advDays: 20, minAdv: 5e7, minPrice: 10, back: 20, picks: 2, stop: 15, share: 0.5, minLeg: 60,
  lateMs: 10 * 60000, pollMs: 20000, sellMin: 10,
  WASHOUT: { label: 'بيع جماعي', hold: 5, rsi: 35, range: 0.04, part: 0.05, spreadPct: 0.3 },
  STRONG: { label: 'سهم قوي في سوق ضعيف', hold: 10, market: -0.02, high: 60, off: -0.15, avg: 200, spreadPct: 0.07 },
};

const median = (a) => { const b = [...a].sort((x, y) => x - y), k = b.length >> 1; return b.length % 2 ? b[k] : (b[k - 1] + b[k]) / 2; };

// Wilder's RSI 14 at the last close, over the whole history given (as in the study).
export function rsi14(closes) {
  let up = 0, dn = 0;
  for (let i = 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1], k = i === 1 ? 1 : 1 / 14;
    up += k * (Math.max(d, 0) - up); dn += k * (Math.max(-d, 0) - dn);
  }
  return dn > 0 ? 100 - 100 / (1 + up / dn) : 100;
}

// daily: { SYM: [{ t, o, h, l, c, v }] } in date order; dates: the exchange's sessions, the last one is the signal day.
// A stock with a missing session inside a window does not count for that window.
export function signal(daily, dates, rule = RULE) {
  const W = rule.WASHOUT, S = rule.STRONG, D = dates.slice(-S.avg), n = D.length, need = Math.max(rule.back + 1, S.high, rule.advDays);
  const none = { on: false, cands: 0, picks: [] };
  if (n < need) return { ok: false, day: dates[dates.length - 1] || null, n: 0, kind: null, picks: [], washout: { ...none, part: null }, strong: { ...none, mk: null } };
  const ix = new Map(D.map((d, i) => [d, i])), lastDay = D[n - 1];
  let sum = 0, cnt = 0, liquid = 0; const strong = [], tired = [];
  for (const [s, bars] of Object.entries(daily)) {
    const c = new Array(n).fill(NaN), dv = new Array(n).fill(NaN), rg = new Array(n).fill(NaN);
    for (const b of bars) { const i = ix.get(b.t.slice(0, 10)); if (i != null) { c[i] = b.c; dv[i] = b.c * b.v; rg[i] = (b.h - b.l) / b.o; } }
    const last = c[n - 1], old = c[n - 1 - rule.back];
    if (!(last >= rule.minPrice)) continue;
    const w = dv.slice(-rule.advDays); if (w.some(Number.isNaN)) continue;
    const adv = median(w); if (adv < rule.minAdv) continue;
    liquid++;
    if (old > 0) { sum += last / old - 1; cnt++; }
    const range = median(rg.slice(-rule.advDays)), rsi = range > W.range ? rsi14(bars.filter((b) => b.t.slice(0, 10) <= lastDay).map((b) => b.c)) : null;
    if (rsi != null && rsi < W.rsi) tired.push({ s, close: last, adv, rsi, range, fall: old > 0 ? last / old - 1 : NaN });
    const hw = c.slice(-S.high); if (hw.some(Number.isNaN)) continue;
    const off = last / Math.max(...hw) - 1; if (!(off < S.off)) continue;
    if (n < S.avg || c.some(Number.isNaN)) continue;
    const above = last / (c.reduce((a, x) => a + x, 0) / n) - 1;
    if (above > 0) strong.push({ s, close: last, off, above, adv });
  }
  strong.sort((a, b) => b.adv - a.adv);
  const part = liquid ? tired.length / liquid : 0, mk = cnt ? sum / cnt : null;
  const fell = tired.filter((x) => Number.isFinite(x.fall)).sort((a, b) => a.fall - b.fall);
  const wash = { on: part >= W.part && fell.length > 0, part, cands: tired.length, picks: [] }, st = { on: mk != null && mk < S.market && strong.length > 0, mk, weak: mk != null && mk < S.market, cands: strong.length, picks: [] };
  if (wash.on) wash.picks = fell.slice(0, rule.picks);
  if (st.on) st.picks = strong.slice(0, rule.picks);
  const kind = wash.on ? 'WASHOUT' : st.on ? 'STRONG' : null;
  return { ok: true, day: lastDay, n: liquid, kind, picks: kind === 'WASHOUT' ? wash.picks : kind ? st.picks : [], washout: wash, strong: st };
}

// Net dollars of one leg: commission on both sides and the usual spread.
export const legNet = (leg, exit, feePerSide = 1) => +(leg.shares * (exit - leg.entry) - 2 * feePerSide - (leg.shares * leg.entry * (leg.spreadPct || 0)) / 100).toFixed(2);

export function openLeg(p, entry, cash, kind, rule = RULE) {
  const e = +entry.toFixed(entry < 5 ? 4 : 2), shares = Math.floor((cash / e) * 1000) / 1000;
  return { sym: p.s, name: p.name || p.s, status: 'open', entry: e, stop: +(e * (1 - rule.stop / 100)).toFixed(2), shares, cost: +(shares * e).toFixed(2), last: e, spreadPct: rule[kind].spreadPct, ...(kind === 'WASHOUT' ? { fall: +(p.fall * 100).toFixed(1), rsi: +p.rsi.toFixed(1) } : { off: +(p.off * 100).toFixed(1), above: +(p.above * 100).toFixed(1) }), adv: Math.round(p.adv) };
}

// The price a leg leaves at when a bar reaches its stop: the open when the session opened under it, otherwise the stop.
export const stopFill = (leg, bar, isOpen) => (bar.l > leg.stop ? null : isOpen && bar.o <= leg.stop ? bar.o : leg.stop);

export const netOf = (rounds) => +rounds.flatMap((r) => r.legs).filter((l) => l.status === 'closed').reduce((a, l) => a + l.net, 0).toFixed(2);

export function load() { return readJSON(REL, { rounds: [], check: null }); }

// What the app shows.
export function view(st = load(), rule = RULE) {
  const cur = st.rounds.find((r) => r.status !== 'done') || null, done = st.rounds.filter((r) => r.status === 'done');
  const legs = st.rounds.flatMap((r) => r.legs).filter((l) => l.status === 'closed');
  return { labels: { WASHOUT: rule.WASHOUT.label, STRONG: rule.STRONG.label }, need: { part: rule.WASHOUT.part, mk: rule.STRONG.market }, check: st.check, round: cur, last: done.slice(-3), trades: legs.length, wins: legs.filter((l) => l.net > 0).length };
}

const f2 = (x) => Number(x).toFixed(2), pc = (x) => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(1)}%`, usd = (x) => `${x >= 0 ? '+' : '-'}${Math.abs(x).toFixed(0)}$`;

export class Rounds {
  // equity(): the shared account; free(): its money that is not inside open trades.
  constructor({ api, day, openMs, flatMs, cfg, symbols, equity, free = equity, nameOf = () => null, alert = () => {}, onChange = () => {}, feed = 'sip', rule = RULE }) {
    Object.assign(this, { api, day, openMs, flatMs, cfg, symbols, equity, free, nameOf, alert, onChange, feed, rule });
    this.st = load(); this.fed = {}; this.stopped = false;
  }
  cash() { return Math.min((this.equity() * this.rule.share) / this.rule.picks, this.free() / this.rule.picks); }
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
    if (!s.ok) throw new Error('rounds: not enough daily history');
    this.st.check = { day: this.day, signalDay: s.day, stocks: s.n, kind: s.kind, mk: +s.strong.mk.toFixed(4), weak: s.strong.weak, strongCands: s.strong.cands, part: +s.washout.part.toFixed(4), washCands: s.washout.cands };
    log(`ROUNDS ${this.day}: ${s.n} liquid, oversold ${(s.washout.part * 100).toFixed(1)}%, market 20 sessions ${pc(s.strong.mk)}, ${s.kind || 'no signal'} ${s.picks.map((p) => p.s).join(' ')}`);
    if (s.kind) {
      const K = this.rule[s.kind], cash = this.cash();
      if (cash < this.rule.minLeg) { warn('rounds', new Error('too little money for a round')); this.save(); return; }
      this.st.rounds.push({ id: `${this.day}-${s.kind}`, kind: s.kind, label: K.label, hold: K.hold, day: this.day, signalDay: s.day, mk: this.st.check.mk, part: this.st.check.part, status: 'pending', session: 0, picks: s.picks.map((p) => ({ ...p, name: this.nameOf(p.s) || p.s })), legs: [] });
      const why = s.kind === 'WASHOUT' ? `${(s.washout.part * 100).toFixed(0)}% من الأسهم نازلة بقوة` : `السوق ${pc(s.strong.mk)} في 20 يوم`;
      this.alert({ title: `جهّز للافتتاح: ${s.picks.map((p) => p.s).join(' و ')}`, message: `${K.label} · ${K.hold} أيام\n${why}\n${s.picks.map((p) => `${p.s}: آخر سعر ${f2(p.close)} · المبلغ ${cash.toFixed(0)}$`).join('\n')}\nالشراء مع الافتتاح. الوقف يوصلك بعد الدخول.`, priority: 5, tags: ['alarm_clock'] });
    }
    this.save();
  }
  async countSession(r) {
    if (r.counted === this.day) return;
    const spy = (await this.daily(['SPY'], 60)).SPY || [];
    r.session = spy.filter((b) => b.t.slice(0, 10) >= r.day).length + 1; r.counted = this.day;
    await this.rebase(r);
    this.save();
    const open = r.legs.filter((l) => l.status === 'open');
    if (r.session >= r.hold && open.length) this.alert({ title: `اليوم آخر يوم: ${open.map((l) => l.sym).join(' و ')}`, message: `${r.label}\nالبيع قبل الإغلاق بـ${this.rule.sellMin} دقائق. بيوصلك تنبيه.`, priority: 4, tags: ['hourglass'] });
  }
  // A split while the stock is held: the split-adjusted open of the entry day moves, and entry, stop and shares move with it.
  async rebase(r) {
    const open = r.legs.filter((l) => l.status === 'open'); if (!open.length) return;
    const b = await this.daily(open.map((l) => l.sym), 60, 'split');
    for (const l of open) {
      const e = (b[l.sym] || []).find((x) => x.t.slice(0, 10) === r.day); if (!e) continue;
      const k = e.o / l.open0; if (Math.abs(k - 1) < 0.1) continue;
      log(`ROUNDS ${l.sym}: split, prices x${k.toFixed(4)}`);
      l.entry = +(l.entry * k).toFixed(4); l.stop = +(l.stop * k).toFixed(4); l.last = +(l.last * k).toFixed(4); l.shares = +(l.shares / k).toFixed(4); l.open0 = e.o;
      this.alert({ title: `${l.sym}: تقسيم أسهم`, message: `الوقف الجديد ${f2(l.stop)} · الدخول ${f2(l.entry)}. عدّل الوقف في منصتك.`, priority: 4, tags: ['warning'] });
    }
  }
  // At the open: the entry is the session's opening price.
  async enter(r) {
    const t = now();
    if (t - this.openMs > this.rule.lateMs) { r.status = 'done'; r.why = 'late'; this.save(); warn('rounds', new Error('started too long after the open; round skipped')); return; }
    const b = await this.minutes(r.picks.map((p) => p.s), this.openMs, t), cash = this.cash();
    if (r.picks.some((p) => !(b[p.s] || []).length) && t - this.openMs < 5 * 60000) return; // no trade yet: look again
    for (const p of r.picks) { const x = (b[p.s] || [])[0]; if (x) r.legs.push({ ...openLeg(p, x.o, cash, r.kind, this.rule), open0: x.o }); }
    if (!r.legs.length) { r.status = 'done'; r.why = 'no open'; this.save(); return; }
    r.status = 'open'; r.session = 1; r.counted = this.day; r.firedAt = t; this.save();
    const risk = r.legs.reduce((a, l) => a - legNet(l, l.stop, this.cfg.feePerSide), 0);
    this.alert({ title: `توصية شراء ${r.legs.map((l) => l.sym).join(' و ')}`, message: `${r.label}\n${r.legs.map((l) => `${l.sym}: دخول ${f2(l.entry)} · وقف ${f2(l.stop)} · ${l.shares} سهم (${l.cost.toFixed(0)}$)`).join('\n')}\nالبيع آخر اليوم ${r.hold}. لو ضرب الوقفين: -${risk.toFixed(0)}$ تقريبًا.`, priority: 5, tags: ['chart_with_upwards_trend'] });
  }
  async minutes(syms, from, t) {
    const out = await this.api.bars(syms, { timeframe: '1Min', start: new Date(from).toISOString(), end: new Date(t).toISOString(), feed: this.feed });
    for (const s of Object.keys(out)) out[s] = out[s].filter((x) => ms(x.t) >= this.openMs && ms(x.t) < this.flatMs + 5 * 60000);
    return out;
  }
  close(r, l, price, why, t) {
    Object.assign(l, { status: 'closed', exit: +price.toFixed(2), exitDay: this.day, exitAt: t, why, last: price, net: legNet(l, price, this.cfg.feePerSide) });
    this.alert({ title: `بيع ${l.sym} الآن · ${usd(l.net)}`, message: `${why === 'stop' ? 'ضرب الوقف' : `انتهى اليوم ${r.hold}`}\nالخروج ${f2(l.exit)} · الدخول ${f2(l.entry)} · الصافي ${l.net >= 0 ? '+' : ''}${l.net}$`, priority: 5, tags: [l.net >= 0 ? 'white_check_mark' : 'octagonal_sign'] });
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
      if (l.status === 'open' && r.session >= r.hold && t >= this.flatMs - (this.rule.sellMin - 5) * 60000 && bars.length) { this.close(r, l, l.last, 'time', t); ch = true; }
    }
    if (ch) this.save();
  }
  async run() {
    if (this.feed !== 'sip') { warn('rounds', new Error('needs the real-time SIP feed; off today')); return; }
    let ready = false;
    while (!this.stopped) {
      const t0 = now();
      try {
        if (!ready) { await this.morning(); ready = true; }
        const r = this.cur;
        if (!r) break;
        if (t0 >= this.openMs + 65000) { if (r.status === 'pending') await this.enter(r); else if (t0 < this.flatMs + 60000) await this.follow(r); }
        if (t0 >= this.flatMs + 60000) break;
      } catch (e) { warn('rounds', e); }
      await sleep(Math.max(1000, this.rule.pollMs - (now() - t0)));
    }
    const r = this.cur;
    if (r && r.status === 'open' && now() >= this.flatMs && r.legs.every((l) => l.status === 'closed')) { r.status = 'done'; r.net = +r.legs.reduce((a, l) => a + l.net, 0).toFixed(2); this.save(); }
    else if (r) this.save();
  }
  stop() { this.stopped = true; }
}
