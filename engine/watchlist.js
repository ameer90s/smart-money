// Focused watchlist (≤ watchMax names) on the real-time stream. Holds today's 1-minute bars,
// re-detects setups on every closed bar and fires a signal once price holds above a trigger.
import { alpaca, liveFeed } from './alpaca.js';
import { buildCtx, detect } from './setups.js';
import { isoNy, ny, now } from './clock.js';
import { ms } from './indicators.js';
import * as model from './model.js';
import { warn } from './log.js';

// The free plan serves consolidated (SIP) bars only when they are over 15 minutes old;
// newer minutes come from IEX alone, whose volume is scaled up to the whole market.
const sipLag = () => liveFeed.lag; // 16 minutes on the free plan, one minute with real-time SIP
const SIP_REFRESH = 5 * 60000;

function mergeBars(base, better) {
  const m = new Map(base.map((b) => [b.t, b]));
  for (const b of better) m.set(b.t, b);
  return [...m.values()].sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : 0));
}
const scaleVol = (bars, k) => (k === 1 ? bars : bars.map((b) => ({ ...b, v: b.v * k })));

// Today's 1-minute bars: SIP up to the SIP lag ago (16 minutes on the free plan, one minute with real-time SIP), then the live feed (volume scaled when it is IEX).
export async function todayBars(syms, today, volK = {}) {
  const startMs = Date.parse(isoNy(today, '04:00'));
  const cut = now() - sipLag();
  const out = {};
  let sip = {};
  if (cut > startMs + 60000) {
    try { sip = await alpaca.bars(syms, { timeframe: '1Min', start: new Date(startMs).toISOString(), end: new Date(cut).toISOString(), feed: 'sip' }); }
    catch (e) { warn('sip bars', e); sip = null; } // fall back to IEX for the whole day; refreshSip retries
  }
  const iexFrom = sip ? Math.max(startMs, cut - 60000) : startMs;
  let iex = {};
  try { iex = await alpaca.bars(syms, { timeframe: '1Min', start: new Date(iexFrom).toISOString(), end: new Date(now()).toISOString(), feed: liveFeed.name }); }
  catch (e) { warn('iex bars', e); }
  for (const s of syms) {
    const tail = scaleVol(iex[s] || [], volK[s] || 1);
    out[s] = mergeBars(tail, (sip && sip[s]) || []);
  }
  return { bars: out, sipUntil: sip ? Math.max(startMs, cut) : startMs };
}

export class Watchlist {
  constructor({ cfg, stream, today, openMs, onSignal, onEvent }) {
    this.cfg = cfg; this.stream = stream; this.today = today; this.openMs = openMs;
    this.onSignal = onSignal; this.onEvent = onEvent;
    this.items = new Map();
    // Names that left the watchlist stay on the stream for the rest of the day (up to inplayMax),
    // watched only for the recommendable setups — the lab's dip edge came mostly from these.
    this.inplay = new Map();
    this.exited = [];
  }

  get(sym) { return this.items.get(sym) || this.inplay.get(sym); }
  all() { return [...this.items.values(), ...this.inplay.values()]; }

  symbols() { return [...this.items.keys()]; }

  async add(c, { direct = false } = {}) {
    if (this.items.has(c.sym)) return;
    const back = this.inplay.get(c.sym);
    if (back) { // back on the list: keep its bars and what it already fired today
      this.inplay.delete(c.sym);
      Object.assign(back, { inplay: false, addedAt: now(), priceAtAdd: c.price, scoreAtAdd: c.score, score: c.score, trend: [c.score], feats: pickFeats(c), why: c.flags || [], direct, spread: c.spread ?? back.spread });
      this.items.set(c.sym, back);
      this.recompute(back);
      this.stream.set(this.streamSymbols());
      this.onEvent('watch_add', { sym: c.sym, score: c.score, direct, why: back.why, feats: back.feats, t: now() });
      return;
    }
    const volK = c.volK || 1;
    const r = await todayBars([c.sym], this.today, { [c.sym]: volK });
    const it = {
      sym: c.sym, name: c.name, sector: c.sector, addedAt: now(), priceAtAdd: c.price, scoreAtAdd: c.score, score: c.score, trend: [c.score],
      feats: pickFeats(c), why: c.flags || [], direct,
      bars: r.bars[c.sym] || [], sipUntil: r.sipUntil, volK, ctx: null, armed: [], cross: {}, fired: new Set(), last: c.price, spread: c.spread,
      pdh: c.pdh, atrD: c.atrD, hasRec: false,
    };
    this.items.set(c.sym, it);
    this.recompute(it);
    this.stream.set(this.streamSymbols());
    this.onEvent('watch_add', { sym: c.sym, score: c.score, direct, why: it.why, feats: it.feats, t: now() });
  }

  drop(sym, reason) {
    const it = this.items.get(sym);
    if (!it || it.hasRec) return;
    this.items.delete(sym);
    this.exited.push({ sym, at: now(), reason, scoreAtAdd: it.scoreAtAdd, score: it.score });
    if ((this.cfg.inplayMax || 0) > 0) {
      it.inplay = true; it.droppedAt = now();
      this.inplay.set(sym, it);
      if (this.inplay.size > this.cfg.inplayMax) {
        const oldest = [...this.inplay.values()].filter((x) => !x.hasRec).sort((a, b) => a.droppedAt - b.droppedAt)[0];
        if (oldest) this.inplay.delete(oldest.sym);
      }
      this.recompute(it);
    }
    this.stream.set(this.streamSymbols());
    this.onEvent('watch_drop', { sym, reason, score: it.score, t: now() });
  }

  streamSymbols() { return [...new Set([...this.items.keys(), ...this.inplay.keys()])].slice(0, 30); }

  // Called each scan cycle with the ranked candidates.
  // Every few minutes, swap the IEX minutes that are now old enough for consolidated ones.
  async refreshSip() {
    const items = this.all();
    if (!items.length || now() - (this.sipAt || 0) < SIP_REFRESH) return;
    this.sipAt = now();
    const cut = now() - sipLag();
    const from = Math.min(...items.map((it) => it.sipUntil || cut));
    if (cut - from < 60000) return;
    let r;
    try { r = await alpaca.bars(items.map((it) => it.sym), { timeframe: '1Min', start: new Date(from).toISOString(), end: new Date(cut).toISOString(), feed: 'sip' }); }
    catch (e) { warn('sip refresh', e); return; }
    for (const it of items) {
      const sb = (r[it.sym] || []).filter((b) => Date.parse(b.t) >= (it.sipUntil || 0));
      if (sb.length) { it.bars = mergeBars(it.bars, sb); this.recompute(it); }
      it.sipUntil = cut;
    }
  }

  async update(cands) {
    const cfg = this.cfg;
    await this.refreshSip();
    for (const it of this.all()) this.checkTouch(it, null, now()); // expire stale arms on quiet names too
    const byS = Object.fromEntries(cands.map((c) => [c.sym, c]));
    for (const it of this.items.values()) {
      const c = byS[it.sym];
      if (c) { it.score = c.score; it.why = c.flags; it.feats = pickFeats(c); it.spread = c.spread ?? it.spread; this.onPrice(it.sym, c.price, now()); }
      it.trend.push(it.score); if (it.trend.length > 30) it.trend.shift();
      const dwell = (now() - it.addedAt) / 60000;
      if (!it.hasRec && dwell >= cfg.watchMinDwellMin && it.score < cfg.watchExit) this.drop(it.sym, `ضعف الزخم (الدرجة ${it.scoreAtAdd} ← ${it.score})`);
    }
    for (const c of cands) {
      if (this.items.has(c.sym) || c.score < cfg.watchEnter) continue;
      if (this.items.size >= cfg.watchMax) {
        const weakest = [...this.items.values()].filter((x) => !x.hasRec).sort((a, b) => a.score - b.score)[0];
        if (!weakest || weakest.score >= c.score - 5) continue;
        this.drop(weakest.sym, `استُبدل بسهم أقوى (${c.sym})`);
      }
      await this.add(c, { direct: c.score >= 85 });
    }
  }

  onBar(sym, raw, updated) {
    const it = this.get(sym);
    if (!it) return;
    if (Date.parse(raw.t) < (it.sipUntil || 0)) return; // already have the consolidated minute
    const bar = it.volK === 1 ? raw : { ...raw, v: raw.v * it.volK };
    const i = it.bars.findIndex((b) => b.t === bar.t);
    if (i >= 0) it.bars[i] = bar; else it.bars.push(bar);
    if (!updated) this.recompute(it);
  }

  recompute(it) {
    it.ctx = buildCtx(it.bars, this.openMs, { pdh: it.pdh, atrD: it.atrD });
    if (!it.ctx) { it.armed = []; return; }
    const only = it.inplay ? new Set(this.cfg.recSetups || []) : null; // in-play names: recommendable setups only
    const det = detect(it.ctx).filter((s) => !it.fired.has(s.type) && (!only || only.has(s.type)));
    const touch = new Set(this.cfg.touchFire || []);
    it.armed = det.filter((s) => !touch.has(s.type));
    for (const k of Object.keys(it.cross)) if (!it.armed.find((s) => s.type === k)) delete it.cross[k];
    // Touch setups (the dip): as in the lab, the signal bar arms a trigger that stays valid for
    // touchWindowMin even if later bars no longer show the pattern. Every arm is logged.
    it.pend = it.pend || [];
    const t0 = now(), win = (this.cfg.touchWindowMin || 3) * 60000;
    for (const s of det.filter((x) => touch.has(x.type))) {
      if (it.pend.some((x) => x.s.type === s.type && Math.abs(x.s.trigger - s.trigger) < 1e-9)) continue;
      it.pend.push({ s, at: t0, until: t0 + win });
      this.onEvent('armed', { sym: it.sym, type: s.type, trigger: s.trigger, stop: s.stopStruct, inplay: !!it.inplay, t: t0, until: t0 + win });
    }
  }

  // Touch setups: fire on the first touch within the window (not above trigger + 0.25R); log why not otherwise.
  checkTouch(it, p, t) {
    if (!it.pend || !it.pend.length) return;
    const keep = [];
    for (const x of it.pend) {
      const s = x.s;
      const end = (outcome) => this.onEvent('armed_end', { sym: it.sym, type: s.type, trigger: s.trigger, outcome, price: p, t });
      if (it.fired.has(s.type)) { end('already'); continue; }
      if (t > x.until) { end('expired'); continue; }
      if (p != null && p >= s.trigger) {
        const R = s.trigger - s.stopStruct;
        if (p <= s.trigger + 0.25 * R) { it.fired.add(s.type); end('fired'); this.onSignal(it, s, x.at); }
        else end('gapped');
        continue;
      }
      keep.push(x);
    }
    it.pend = keep;
  }

  onPrice(sym, p, t) {
    const it = this.get(sym);
    if (!it || !p) return;
    it.last = p;
    const cfg = this.cfg;
    this.checkTouch(it, p, t);
    for (const s of it.armed) {
      if (it.fired.has(s.type)) continue;
      const R = s.trigger - s.stopStruct;
      if (p >= s.trigger && p <= s.trigger + 0.25 * R) {
        if (!it.cross[s.type]) it.cross[s.type] = t;
        else if (t - it.cross[s.type] >= ((this.confirmFor && this.confirmFor(s.type)) ?? cfg.confirmSec) * 1000) {
          it.fired.add(s.type);
          delete it.cross[s.type];
          this.onSignal(it, s);
        }
      } else if (p < s.trigger) delete it.cross[s.type];
    }
  }

  view(regime, activeSyms = null) {
    return [...this.items.values()].map((it) => {
      const a = it.armed[0];
      let stage = 'watch', next = 'ينتظر نمط دخول', prob = null;
      const isActive = activeSyms ? activeSyms.has(it.sym) : it.hasRec;
      if (isActive) { stage = 'active'; next = 'توصية نشطة'; }
      else if (a) {
        stage = 'near';
        next = `الشرط الناقص: ${a.label} فوق ${a.trigger.toFixed(2)}`;
        prob = model.prob(a.type, 1.5, { score: model.scoreBucket(it.score), tod: model.todBucket(it.ctx ? it.ctx.minAfterOpen : 0), regime }).p;
      } else if (it.trend.length >= 3 && it.score > it.trend[it.trend.length - 3]) stage = 'early';
      const c = it.ctx;
      return {
        sym: it.sym, name: it.name, sector: it.sector, score: it.score, scoreAtAdd: it.scoreAtAdd,
        since: ny(it.addedAt).hm, price: it.last, chg: it.feats.chg, rvol: it.feats.rvol,
        vwapAtr: c ? +((it.last - c.vwap) / c.a5).toFixed(2) : null, atr5: c ? +c.a5.toFixed(3) : null,
        spread: it.spread, why: it.why, stage, next, prob, direct: it.direct,
        armed: it.armed.map((s) => ({ type: s.type, label: s.label, trigger: s.trigger })),
      };
    });
  }
}

function pickFeats(c) {
  return { price: c.price, chg: +c.chg.toFixed(2), gap: +c.gap.toFixed(2), rvol: c.rvol == null ? null : +c.rvol.toFixed(2), rangeAtr: +c.rangeAtr.toFixed(2), aboveVw: c.aboveVw, posInRange: +c.posInRange.toFixed(2), accel: c.accel == null ? null : +c.accel.toFixed(2), spread: c.spread, score: c.score, sector: c.sector };
}

export { ms };
