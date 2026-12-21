// The shadow: a forward test of composite setup B (engine/shadow/rules.js), completely separate from the main program.
// It runs its own scan of the whole Shariah universe with the lab's scanner (the same 5-minute scan, setups and plan
// the 90-day lab used), so the main engine's watchlist, learned model, pauses, daily limits and one-at-a-time rule never
// touch it. The scanner settings are frozen on the first run of a rules version (shadow-data/cfg.json) and the workflow
// runs a pinned copy of the code, so later changes to the main program do not change the shadow either.
// Exit (rules.js RULES.exit): a third at +0.5%, +1% and +1.5% of the entry, stop 1.5% under the entry, 1000 USD a trade.
//
//   MODE=live      during the session, as if real but in the background: every minute it replays the day so far on the
//                  real-time consolidated feed (SIP, the same feed the main engine uses) and records each B trade the
//                  moment it appears, with the price at that moment. After the close it settles the day.
//   MODE=catchup   after the close (fallback): settles any live day not settled yet, and records the after-close replay
//                  of every closed day since RULES.forwardFrom (the lab-equivalent view, for comparison).
//   MODE=settle    one day: DAY=YYYY-MM-DD (empty = the last closed day), replay redone and live day re-settled.
//   MODE=backtest  replay of FROM..TO (YYYY-MM-DD) with the same rules, for a first estimate. Run it on a data branch of
//                  its own (SHADOW_BRANCH), never on the forward-test branch.
import fs from 'node:fs';
import path from 'node:path';
import { alpaca, detectFeed, liveFeed } from '../alpaca.js';
import { DEFAULTS } from '../config.js';
import { isoNy, nyToUtc, addDays, ny, now, sleep } from '../clock.js';
import { labDay } from '../lab.js';
import { simulate } from '../simulate.js';
import { tradable } from '../universe.js';
import { SECTOR_ETFS } from '../market.js';
import { notify as ntfy } from '../notify.js';
import * as store from './store.js';
import { RULES, supportDistPct, passB, pctExit, exitPlan, stepExit, mgmtX, peakBeforeStop, usdPct, summarize, verdict, realisticEntry, planFrom, iexShares, scaleDaily } from './rules.js';

const MODE = process.env.MODE || 'catchup';
// Monitoring only (user, 21 Dec 2026): after a 12% drop from the day's high, buy the first touch (limit at the level),
// stop 2% under the entry, target the whole drop back, rest at the flat time. Followed in down and sideways markets.
// Lab retest (90 days, down market): +5.94$/trade (+10.82 / +3.67 by half), 63 events. Not a recommendation.
const BOUNCE = { drop: '12', key: 'f_2', states: ['trendDown', 'range'] };
const bounceUsd = (v) => +(((v.g[BOUNCE.key] - v.c) * 10) - 2).toFixed(2);
const START = now();
const MAX_MS = START + Number(process.env.MAX_MIN || 340) * 60000;
const log = (...a) => console.log('[shadow]', ...a);
const ms = (t) => (typeof t === 'number' ? t : Date.parse(t));
const hhmm = (t) => ny(t).hm;
const iso = (t) => new Date(t).toISOString();

// Scanner settings frozen on the first run of a rules version: defaults plus the viewer's settings at that moment.
// A new rules version starts a new forward test; the files of the old one move to archive/<old version>/.
function frozenCfg() {
  const have = store.readJSON('cfg.json');
  if (have && have.cfg && have.rules === RULES.version) return have.cfg;
  if (have && have.rules && have.rules !== RULES.version) {
    const dest = path.join(store.DIR, 'archive', have.rules);
    fs.mkdirSync(dest, { recursive: true });
    for (const f of ['cfg.json', 'summary.json', 'ledger.json', 'index.json', 'days', 'live']) {
      const src = path.join(store.DIR, f);
      if (fs.existsSync(src)) fs.renameSync(src, path.join(dest, f));
    }
    log(`rules ${have.rules} archived, starting ${RULES.version}`);
  }
  const settings = (store.readRef('state.json', {}) || {}).settings || {};
  const cfg = JSON.parse(JSON.stringify({ ...DEFAULTS, ...settings }));
  store.writeJSON('cfg.json', { frozenAt: iso(now()), rules: RULES.version, cfg });
  return cfg;
}

function universeInfo() {
  const universe = store.readRef('universe.json', { symbols: [] });
  const list = tradable(universe, false);
  return { universe, syms: list.map((x) => x.s), advOf: Object.fromEntries(list.map((x) => [x.s, x.adv])) };
}

async function sessionOf(day) {
  const c = await alpaca.calendar(day, day);
  return c && c[0] && c[0].date === day ? c[0] : null;
}
async function sessionsBetween(from, to) {
  if (!from || !to || from > to) return [];
  const cal = await alpaca.calendar(from, to);
  return (cal || []).filter((c) => c.date >= from && c.date <= to);
}
async function closedSessions(from) {
  const today = ny().ymd;
  const closedToday = ny().min >= 16 * 60 + 15;
  return (await sessionsBetween(from, today)).filter((c) => c.date < today || closedToday);
}
const flatOf = (cfg, day, sess) => Math.min(nyToUtc(day, cfg.flatAt), nyToUtc(day, sess.close) - 5 * 60000);

const hourlyCache = {};
async function hourlyFor(syms, day) {
  const need = syms.filter((s) => !hourlyCache[`${s}|${day}`]);
  if (need.length) {
    const hb = await alpaca.bars(need, { timeframe: '1Hour', start: isoNy(addDays(day, -45), '00:00'), end: isoNy(day, '00:00'), feed: 'sip' });
    for (const s of need) hourlyCache[`${s}|${day}`] = hb[s] || [];
  }
  return (s) => hourlyCache[`${s}|${day}`] || [];
}

async function dayBars(syms, day, sess, feed = 'sip', endMs = null) {
  if (!syms.length) return {};
  const b = await alpaca.bars(syms, { timeframe: '1Min', start: isoNy(day, sess.open), end: endMs ? iso(endMs) : isoNy(day, sess.close), feed });
  const open = nyToUtc(day, sess.open);
  for (const s of Object.keys(b)) b[s] = b[s].filter((x) => ms(x.t) >= open);
  return b;
}

async function notify(title, message) {
  const topic = process.env.SHADOW_NTFY_TOPIC; if (!topic) return;
  await ntfy({ title, message: message.slice(0, 1500), priority: 3, topic });
}

// Price at the moment the trade is seen: the latest trade on the live feed; under a simulated clock (tests) the last
// minute close before that moment.
async function livePrices(syms, t0, feed) {
  const out = {};
  if (!syms.length) return out;
  if (!process.env.SIM_START) {
    const sn = await alpaca.snapshots(syms, feed);
    for (const s of syms) { const x = sn[s] || {}; out[s] = (x.latestTrade && x.latestTrade.p) || (x.minuteBar && x.minuteBar.c) || null; }
    return out;
  }
  const b = await alpaca.bars(syms, { timeframe: '1Min', start: iso(t0 - 5 * 60000), end: iso(t0), feed });
  for (const s of syms) { const a = b[s] || []; out[s] = a.length ? a[a.length - 1].c : null; }
  return out;
}

// The primary exit (the user's stepped exit on the plan's targets) and, for comparison: the live program's own
// management (near target at nearR·R, break-even, trailing stop, time stop), the lab version of it, the user's earlier
// thirds at +0.5/+1/+1.5% with a 1.5% stop, one +1.5% exit with the plan stop, and a 1.5% stop with a +3% target.
function exits(bars, fromMs, plan, entry, sp, flatMs, cfg) {
  const p2 = entry === plan.entry ? plan : planFrom(plan, entry);
  const pk = peakBeforeStop(bars, fromMs, p2.entry, p2.stop, flatMs);
  const st = stepExit(bars, fromMs, entry, p2.stop, p2.targets.map((t) => t.price), flatMs);
  const livePlan = { ...p2, near: { price: p2.entry + (cfg.nearR || 1.25) * p2.R } };
  const liveM = mgmtX(simulate(bars, fromMs, livePlan, { flatMs, timeStopMin: cfg.timeStopMin, trail: { ...cfg.trail, on: true } }), p2, pk);
  const x = liveM;
  const labM = mgmtX(simulate(bars, fromMs, p2, { flatMs, timeStopMin: cfg.timeStopMin }), p2);
  const user = pctExit(bars, fromMs, entry, flatMs);
  const full15 = exitPlan(bars, fromMs, entry, plan.stop, [1.5], flatMs);
  const t3s15 = exitPlan(bars, fromMs, entry, entry * 0.985, [3], flatMs);
  return { x, usd: usdPct(entry, sp, x), cmp: { step: usdPct(entry, sp, st), labProgram: usdPct(entry, sp, labM), user: usdPct(entry, sp, user), full15: usdPct(entry, sp, full15), stop15t3: usdPct(entry, sp, t3s15) } };
}

// ---------- live ----------
async function live() {
  const day = ny().ymd;
  const sess = await sessionOf(day);
  if (!sess) { log('not a trading day'); return 'none'; }
  const cfg = frozenCfg();
  const feed = liveFeed.name; // 'sip' on this account (real-time consolidated); 'iex' only if the plan changes
  const openMs = nyToUtc(day, sess.open), closeMs = nyToUtc(day, sess.close);
  const lastRecMs = Math.min(nyToUtc(day, cfg.recTo), closeMs - 30 * 60000) + 5 * 60000; // a few minutes for the last fills
  const settleAt = closeMs + (feed === 'sip' ? 10 : 20) * 60000;
  const L = store.readJSON(`live/${day}.json`) || { day, rules: RULES.version, feed, startedAt: iso(now()), loops: 0, seen: {}, trades: [], signals: [], settled: false };
  if (L.settled) { log('live day already settled'); return 'done'; }

  if (now() < lastRecMs) {
    const { universe, syms, advOf } = universeInfo();
    if (!syms.length) { log('empty universe'); return 'none'; }
    const dailyRaw = await alpaca.bars([...syms, 'SPY', ...SECTOR_ETFS], { timeframe: '1Day', start: isoNy(addDays(day, -330), '00:00'), end: isoNy(addDays(day, -1), '20:00'), feed: 'sip' });
    // On IEX the in-play score needs the daily volume on the same (smaller) scale; on SIP nothing changes.
    const daily = feed === 'sip' ? dailyRaw : scaleDaily(dailyRaw, iexShares(universe).of, new Set(['SPY', ...SECTOR_ETFS]));
    log(`live ${day}: feed ${feed}, universe ${syms.length}`);
    // the first opening-range setups need 15 minutes; start a little after the open
    while (now() < openMs + 6 * 60000 && now() < MAX_MS) await sleep(Math.min(60000, openMs + 6 * 60000 - now()));
    let lastSync = 0;
    while (now() < lastRecMs && now() < MAX_MS) {
      const t0 = now();
      let found = false;
      try {
        const rows = [];
        const regRows = [];
        await labDay(sess, { syms, daily, hourlyBars: {}, cfg, record: () => {}, advOf, rows, ipRows: [], regRows, swRows: [], feed, endIso: iso(t0), keepPlan: true });
        // Monitoring only (user, 21 Dec): the bounce after a 12% drop from the day's high, recorded the moment it appears.
        L.bounce = L.bounce || [];
        for (const v of regRows) {
          if (v.k !== 'down' || v.p !== BOUNCE.drop || L.bounce.some((x) => x.sym === v.s)) continue;
          L.bounce.push({ sym: v.s, st: v.st, et: v.et, e: v.e, c: v.c, seenAt: t0 });
          found = true;
          log('bounce', v.s, v.st, v.e);
        }
        const fresh = rows.filter((r) => RULES.types.includes(r.ty) && !L.seen[`${r.s}|${r.ty}`]);
        if (fresh.length) {
          const hourly = await hourlyFor([...new Set(fresh.map((r) => r.s))], day);
          const items = fresh.map((r) => { const dS = supportDistPct(hourly(r.s), day, r.e); return { r, dS, b: passB(r, dS) }; });
          const prices = await livePrices(items.filter((x) => x.b.ok).map((x) => x.r.s), t0, feed);
          for (const { r, dS, b } of items) {
            L.seen[`${r.s}|${r.ty}`] = r.fa;
            const base = { sym: r.s, ty: r.ty, et: r.et, fa: r.fa, seenAt: t0, lagMin: +((t0 - r.fa) / 60000).toFixed(1), e: r.e, R: r.R, sp: r.sp, a5: r.a5, atrPct: b.atrPct, dS, fails: r.fails };
            if (!b.ok) { L.signals.push({ ...base, why: b.why }); continue; }
            const livePrice = prices[r.s] ?? null;
            const re = realisticEntry(r.pl, livePrice);
            L.trades.push({ ...base, pl: r.pl, livePrice, real: re, stopPrice: r.pl.stop, targets: r.pl.targets.map((t) => t.price) });
            found = true;
            const t = L.trades[L.trades.length - 1];
            const msg = `${r.s} ${r.ty} · ${hhmm(r.fa)} · السعر لحظة الرصد ${livePrice ?? '?'} · ${re.entered ? `دخول ${re.entry} · أهداف ${t.targets.join(' / ')} · وقف ${t.stopPrice}` : re.why === 'chase' ? 'فاتت (أعلى من أقصى شراء)' : 'لا دخول'}`;
            log('B trade', msg);
            await notify('الشادو · صفقة افتراضية (لا تدخل)', msg);
          }
        }
        L.loops++; L.lastLoopAt = iso(now()); L.lastLoopSec = Math.round((now() - t0) / 1000);
        store.writeJSON(`live/${day}.json`, L);
        if (found || now() - lastSync > 5 * 60000) { store.sync(`shadow live ${day} ${hhmm(now())}`); lastSync = now(); }
      } catch (e) { console.error('[shadow] live loop', e.message || e); }
      await sleep(Math.max(5000, 60000 - (now() - t0)));
    }
    store.writeJSON(`live/${day}.json`, L);
    store.sync(`shadow live ${day} end of scan`);
  }
  while (now() < settleAt && now() < MAX_MS) await sleep(Math.min(60000, settleAt - now()));
  if (now() < settleAt) return 'max';
  await settleLive(day, sess, cfg);
  await replayDays([sess], cfg);
  return 'done';
}

// Outcomes of the live trades on the day's consolidated bars: at the price seen live (as if real; skipped when it was
// already past the max buy) and at the plan entry. The current program's managed exit is kept next to it for reference.
async function settleLive(day, sess, cfg) {
  const L = store.readJSON(`live/${day}.json`);
  if (!L) return null;
  const flatMs = flatOf(cfg, day, sess);
  const bars = await dayBars([...new Set([...L.trades, ...L.signals].map((t) => t.sym))], day, sess);
  for (const t of L.trades) {
    const b = bars[t.sym] || [];
    Object.assign(t, exits(b, t.fa, t.pl, t.e, t.sp, flatMs, cfg));
    if (t.real && t.real.entered) Object.assign(t.real, exits(b, Math.max(t.seenAt, t.fa), t.pl, t.real.entry, t.sp, flatMs, cfg));
  }
  for (const s of L.signals) { if (s.fails && s.fails.length) continue; s.usd = usdPct(s.e, s.sp, pctExit(bars[s.sym] || [], s.fa, s.e, flatMs)); }
  L.settled = true; L.settledAt = iso(now());
  store.writeJSON(`live/${day}.json`, L);
  writeSummary(day);
  store.sync(`shadow settle ${day}`);
  return L;
}

// ---------- after-close replay (lab-equivalent view) ----------
async function replayDays(sessions, cfg) {
  if (!sessions.length) return;
  const { syms, advOf } = universeInfo();
  if (!syms.length) return;
  const daily = await alpaca.bars([...syms, 'SPY', ...SECTOR_ETFS], { timeframe: '1Day', start: isoNy(addDays(sessions[0].date, -330), '00:00'), end: isoNy(sessions[sessions.length - 1].date, '20:00'), feed: 'sip' });
  for (const sess of sessions) {
    try {
      const day = sess.date;
      const rows = [];
      const regRows = [];
      const res = await labDay(sess, { syms, daily, hourlyBars: {}, cfg, record: () => {}, advOf, rows, ipRows: [], regRows, swRows: [], keepPlan: true });
      const bounce = regRows.filter((v) => v.k === 'down' && v.p === BOUNCE.drop).map((v) => ({ sym: v.s, st: v.st, et: v.et, e: v.e, c: v.c, g: { [BOUNCE.key]: v.g[BOUNCE.key], h_2: v.g.h_2, f_n: v.g.f_n }, usd: bounceUsd(v) }));
      const cands = rows.filter((r) => RULES.types.includes(r.ty));
      const hourly = await hourlyFor([...new Set(cands.map((r) => r.s))], day);
      const flatMs = flatOf(cfg, day, sess);
      const mins = await dayBars([...new Set(cands.map((r) => r.s))], day, sess);
      const signals = cands.map((r) => {
        const dS = supportDistPct(hourly(r.s), day, r.e);
        const b = passB(r, dS);
        return { day, sym: r.s, ty: r.ty, et: r.et, fa: r.fa, e: r.e, R: r.R, sp: r.sp, a5: r.a5, atrPct: b.atrPct, dS, fails: r.fails, b: b.ok, why: b.why, ...exits(mins[r.s] || [], r.fa, r.pl, r.e, r.sp, flatMs, cfg) };
      });
      const trades = signals.filter((s) => s.b);
      store.writeJSON(`days/${day}.json`, { day, rules: RULES.version, scanned: syms.length, inPlay: res.inPlay, at: iso(now()), signals, trades: trades.map((t) => t.sym), bounce });
      writeSummary(day);
      store.sync(`shadow replay ${day}`);
      log(`replay ${day}: ${trades.length} B trades of ${signals.length} ORB15/EMAX signals`);
    } catch (e) { console.error('[shadow] replay failed', sess.date, e); }
  }
}

// ---------- summary ----------
function listDays(dir) { try { return fs.readdirSync(path.join(store.DIR, dir)).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).map((f) => f.slice(0, 10)).sort(); } catch { return []; } }

function line(name, s) {
  const p = (x) => `${Math.round((x || 0) * 100)}%`;
  return `${name}: ${s.n} صفقة · 1R قبل الوقف ${p(s.reach1R)} · الوقف أولًا ${p(s.stopFirst1R)} · الهدف 1 ${p(s.t1First)} · الرابحة ${p(s.win)} · الصافي ${s.net}$ (${s.perTrade ?? 0}$ للصفقة)`;
}

function writeSummary(lastDay) {
  const liveDays = listDays('live').map((d) => store.readJSON(`live/${d}.json`)).filter((L) => L && L.settled);
  const liveTrades = liveDays.flatMap((L) => L.trades.map((t) => ({ ...t, day: L.day })));
  const real = liveTrades.filter((t) => t.real && t.real.entered && t.real.x).map((t) => ({ day: t.day, et: t.et, e: t.real.entry, sp: t.sp, x: t.real.x }));
  const atPlan = liveTrades.filter((t) => t.x);
  const skipped = liveTrades.filter((t) => !(t.real && t.real.entered)).length;
  const liveOthers = liveDays.flatMap((L) => L.signals.filter((s) => s.x).map((s) => ({ ...s, day: L.day })));
  const replaySignals = listDays('days').flatMap((d) => ((store.readJSON(`days/${d}.json`) || {}).signals || []));
  const replayB = replaySignals.filter((s) => s.b), replayOthers = replaySignals.filter((s) => !s.b && !(s.fails && s.fails.length));
  const sReal = summarize(real), sPlan = summarize(atPlan), sReplay = summarize(replayB);
  const avg$ = (l, f) => { const v = l.map(f).filter((x) => x != null); return v.length ? { n: v.length, perTrade: +(v.reduce((a, x) => a + x, 0) / v.length).toFixed(2), net: +v.reduce((a, x) => a + x, 0).toFixed(2) } : null; };
  const liveReal = liveTrades.filter((t) => t.real && t.real.cmp);
  const cmpOf = (l, g) => ({ liveProgram: avg$(l, (t) => g(t).usd), step: avg$(l, (t) => g(t).cmp.step), labProgram: avg$(l, (t) => g(t).cmp.labProgram), user: avg$(l, (t) => g(t).cmp.user), full15: avg$(l, (t) => g(t).cmp.full15), stop15t3: avg$(l, (t) => g(t).cmp.stop15t3) });
  const compare = { liveAsIfReal: cmpOf(liveReal, (t) => t.real), replay: cmpOf(replayB.filter((t) => t.cmp), (t) => t) };
  const cmpLine = (n, c) => (c && c.liveProgram ? `${n} للصفقة: إدارة البرنامج الحي ${c.liveProgram.perTrade}$ · الخروج المتدرج ${c.step.perTrade}$ · نسخة المختبر ${c.labProgram.perTrade}$ · أهداف 0.5/1/1.5% ${c.user.perTrade}$ · وقف 1.5% وهدف 3% ${c.stop15t3.perTrade}$` : null);
  const bAll = listDays('days').flatMap((d) => (((store.readJSON(`days/${d}.json`) || {}).bounce) || []).map((x) => ({ ...x, day: d })));
  const bState = {};
  for (const x of bAll) { const k = BOUNCE.states.includes(x.st) ? 'target' : 'other'; (bState[k] = bState[k] || []).push(x); }
  const bSum = (l) => (l && l.length ? { n: l.length, net: +l.reduce((a, x) => a + x.usd, 0).toFixed(2), perTrade: +(l.reduce((a, x) => a + x.usd, 0) / l.length).toFixed(2), win: +(l.filter((x) => x.usd > 0).length / l.length).toFixed(2) } : { n: 0 });
  const bounce = { inDownOrRange: bSum(bState.target), otherStates: bSum(bState.other) };
  const v = verdict(sReal);
  const lines = [`الشادو (التوليفة B بإدارة البرنامج الحي) حتى ${lastDay}`];
  lines.push(line('الحي كأنه حقيقي', sReal) + (skipped ? ` · فاتت ${skipped}` : ''));
  if (atPlan.length) lines.push(line('الحي بسعر الخطة', sPlan));
  lines.push(line('إعادة بعد الإغلاق', sReplay));
  for (const l of [cmpLine('مقارنة الحي', compare.liveAsIfReal), cmpLine('مقارنة الإعادة', compare.replay)]) if (l) lines.push(l);
  if (bounce.inDownOrRange.n || bounce.otherStates.n) lines.push(`مراقبة الارتداد بعد هبوط 12% (السوق الهابط والجانبي): ${bounce.inDownOrRange.n} حالة · الصافي ${bounce.inDownOrRange.net ?? 0}$ (${bounce.inDownOrRange.perTrade ?? 0}$ للحالة) · باقي الحالات ${bounce.otherStates.n} بصافي ${bounce.otherStates.net ?? 0}$`);
  lines.push(v.state === 'collecting' ? `الحالة: نجمع (باقي ${v.need} صفقة للحكم)` : v.state === 'pass' ? 'الحالة: نجحت شروط الحكم' : 'الحالة: لم تنجح شروط الحكم');
  const text = lines.join('\n');
  store.writeJSON('summary.json', {
    at: iso(now()), rules: RULES, lastDay, verdict: v, text, compare, bounce,
    live: { asIfReal: sReal, atPlanEntry: sPlan, skipped, otherSignals: summarize(liveOthers) },
    replay: { b: sReplay, otherSignals: summarize(replayOthers) },
  });
  store.writeJSON('ledger.json', { rules: RULES, live: liveTrades.map(({ pl, ...t }) => t), replay: replayB });
  return text;
}

// ---------- main ----------
(async () => {
  await detectFeed();
  let end = 'done';
  if (MODE === 'live') {
    end = await live();
    if (end === 'done') { const s = store.readJSON('summary.json'); if (s && s.text) await notify(`الشادو · ${ny().ymd}`, s.text); }
  } else if (MODE === 'backtest') {
    const cfg = frozenCfg();
    const days = (await sessionsBetween(process.env.FROM, process.env.TO)).filter((s) => !store.exists(`days/${s.date}.json`));
    log(`backtest ${process.env.FROM}..${process.env.TO}: ${days.length} days`);
    for (let i = 0; i < days.length && now() < MAX_MS; i += 10) await replayDays(days.slice(i, i + 10), cfg);
    const s = store.readJSON('summary.json'); if (s) log(s.text);
  } else {
    const cfg = frozenCfg();
    let days;
    if (MODE === 'settle') {
      const all = await closedSessions(addDays(ny().ymd, -10));
      const want = process.env.DAY || (all.length ? all[all.length - 1].date : null);
      days = all.filter((s) => s.date === want);
      if (!days.length && want) { const s = await sessionOf(want); if (s) days = [s]; }
    } else {
      days = await closedSessions(RULES.forwardFrom);
    }
    for (const sess of days) {
      const L = store.readJSON(`live/${sess.date}.json`);
      if (L && (!L.settled || MODE === 'settle')) await settleLive(sess.date, sess, cfg);
    }
    const replay = MODE === 'settle' ? days : days.filter((s) => !store.exists(`days/${s.date}.json`) || !('bounce' in (store.readJSON(`days/${s.date}.json`) || {})));
    await replayDays(replay, cfg);
    if (replay.length || MODE === 'settle') { const s = store.readJSON('summary.json'); if (s && s.text) await notify(`الشادو · ${s.lastDay}`, s.text); }
  }
  if (process.env.REASON_FILE) fs.writeFileSync(process.env.REASON_FILE, end);
  log('end', end);
})().catch((e) => { console.error('[shadow] failed', e); process.exit(1); });
