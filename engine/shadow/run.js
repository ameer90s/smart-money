// The shadow: a forward test of composite setup B (engine/shadow/rules.js), completely separate from the main program.
// It runs its own scan of the whole Shariah universe with the lab's scanner (the same 5-minute scan, setups, plan and
// exit management the 90-day lab used), so the main engine's watchlist, learned model, pauses, daily limits and
// one-at-a-time rule never touch it. The scanner settings are frozen on the first run (shadow-data/cfg.json) and the
// workflow runs a pinned copy of the code, so later changes to the main program do not change the shadow either.
//
//   MODE=live     during the session, as if real but in the background: every minute it replays the day so far on the
//                 real-time feed (IEX, what the free plan has live), and records each B trade the moment it appears,
//                 with the price at that moment. After the close it settles the day: outcomes on the consolidated
//                 (SIP) bars, both at the plan entry and at the price seen live (skipped if it was already chased).
//   MODE=catchup  after the close (fallback): settles any live day not settled yet, and records the SIP replay of
//                 every closed day since RULES.forwardFrom (the lab-equivalent view, for comparison).
//   MODE=settle   one day: DAY=YYYY-MM-DD (empty = the last closed day), replay redone and live day re-settled.
import fs from 'node:fs';
import { alpaca, detectFeed } from '../alpaca.js';
import { DEFAULTS } from '../config.js';
import { isoNy, nyToUtc, addDays, ny, now, sleep } from '../clock.js';
import { labDay } from '../lab.js';
import { simulate } from '../simulate.js';
import { tradable } from '../universe.js';
import { SECTOR_ETFS } from '../market.js';
import { notify as ntfy } from '../notify.js';
import * as store from './store.js';
import { RULES, supportDistPct, passB, trailExit, peakBeforeStop, usd, summarize, verdict, realisticEntry, planFrom, iexShares, scaleDaily } from './rules.js';

const MODE = process.env.MODE || 'catchup';
const START = now();
const MAX_MS = START + Number(process.env.MAX_MIN || 340) * 60000;
const log = (...a) => console.log('[shadow]', ...a);
const ms = (t) => (typeof t === 'number' ? t : Date.parse(t));
const hhmm = (t) => ny(t).hm;

// Scanner settings frozen on the first run: defaults plus the viewer's settings at that moment.
function frozenCfg() {
  const have = store.readJSON('cfg.json');
  if (have && have.cfg) return have.cfg;
  const settings = (store.readRef('state.json', {}) || {}).settings || {};
  const cfg = JSON.parse(JSON.stringify({ ...DEFAULTS, ...settings }));
  store.writeJSON('cfg.json', { frozenAt: new Date(now()).toISOString(), rules: RULES.version, cfg });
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
async function closedSessions(from) {
  const today = ny().ymd;
  const cal = await alpaca.calendar(from, today);
  const closedToday = ny().min >= 16 * 60 + 20;
  return (cal || []).filter((c) => c.date >= from && (c.date < today || (c.date === today && closedToday)));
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

async function notify(title, message) {
  const topic = process.env.SHADOW_NTFY_TOPIC; if (!topic) return;
  await ntfy({ title, message: message.slice(0, 1500), priority: 3, topic });
}

// Price at the moment the trade is seen: the latest IEX trade; under a simulated clock (tests) the last IEX minute close.
async function livePrices(syms, t0) {
  const out = {};
  if (!syms.length) return out;
  if (!process.env.SIM_START) {
    const sn = await alpaca.snapshots(syms, 'iex');
    for (const s of syms) { const x = sn[s] || {}; out[s] = (x.latestTrade && x.latestTrade.p) || (x.minuteBar && x.minuteBar.c) || null; }
    return out;
  }
  const b = await alpaca.bars(syms, { timeframe: '1Min', start: new Date(t0 - 5 * 60000).toISOString(), end: new Date(t0).toISOString(), feed: 'iex' });
  for (const s of syms) { const a = b[s] || []; out[s] = a.length ? a[a.length - 1].c : null; }
  return out;
}

// ---------- live ----------
async function live() {
  const day = ny().ymd;
  const sess = await sessionOf(day);
  if (!sess) { log('not a trading day'); return 'none'; }
  const cfg = frozenCfg();
  const openMs = nyToUtc(day, sess.open), closeMs = nyToUtc(day, sess.close);
  const lastRecMs = Math.min(nyToUtc(day, cfg.recTo), closeMs - 30 * 60000) + 5 * 60000; // a few minutes for the last fills
  const settleAt = closeMs + 20 * 60000; // SIP bars are open to the free plan 15 minutes after the fact
  const L = store.readJSON(`live/${day}.json`) || { day, rules: RULES.version, startedAt: new Date(now()).toISOString(), loops: 0, seen: {}, trades: [], signals: [], settled: false };
  if (L.settled) { log('live day already settled'); return 'done'; }

  if (now() < lastRecMs) {
    const { universe, syms, advOf } = universeInfo();
    if (!syms.length) { log('empty universe'); return 'none'; }
    const share = iexShares(universe);
    const dailyRaw = await alpaca.bars([...syms, 'SPY', ...SECTOR_ETFS], { timeframe: '1Day', start: isoNy(addDays(day, -330), '00:00'), end: isoNy(addDays(day, -1), '20:00'), feed: 'sip' });
    const daily = scaleDaily(dailyRaw, share.of, new Set(['SPY', ...SECTOR_ETFS]));
    log(`live ${day}: universe ${syms.length}, IEX volume share median ${(share.median * 100).toFixed(1)}%`);
    // the first opening-range setups need 15 minutes; start a little after the open
    while (now() < openMs + 6 * 60000 && now() < MAX_MS) await sleep(Math.min(60000, openMs + 6 * 60000 - now()));
    let lastSync = 0;
    while (now() < lastRecMs && now() < MAX_MS) {
      const t0 = now();
      let found = false;
      try {
        const rows = [];
        await labDay(sess, { syms, daily, hourlyBars: {}, cfg, record: () => {}, advOf, rows, ipRows: [], regRows: [], swRows: [], feed: 'iex', endIso: new Date(t0).toISOString(), keepPlan: true });
        const fresh = rows.filter((r) => RULES.types.includes(r.ty) && !L.seen[`${r.s}|${r.ty}`]);
        if (fresh.length) {
          const hourly = await hourlyFor([...new Set(fresh.map((r) => r.s))], day);
          const bSyms = [];
          const items = fresh.map((r) => { const dS = supportDistPct(hourly(r.s), day, r.e); const b = passB(r, dS); if (b.ok) bSyms.push(r.s); return { r, dS, b }; });
          const prices = await livePrices(bSyms, t0);
          for (const { r, dS, b } of items) {
            L.seen[`${r.s}|${r.ty}`] = r.fa;
            const base = { sym: r.s, ty: r.ty, fa: r.fa, seenAt: t0, lagMin: +((t0 - r.fa) / 60000).toFixed(1), e: r.e, R: r.R, stop: +(r.e - r.R).toFixed(4), sp: r.sp, a5: r.a5, atrPct: b.atrPct, dS, fails: r.fails };
            if (!b.ok) { L.signals.push({ ...base, why: b.why, pl: r.pl }); continue; }
            const livePrice = prices[r.s] ?? null;
            const re = realisticEntry(r.pl, livePrice);
            const t = { ...base, et: r.et, pl: r.pl, livePrice, real: re };
            L.trades.push(t);
            found = true;
            const msg = `${r.s} ${r.ty} · ${hhmm(r.fa)} · دخول الخطة ${r.e} · الوقف ${t.stop} · السعر لحظة الرصد ${livePrice ?? '?'} (${re.entered ? 'دخول' : re.why === 'chase' ? 'فات (أعلى من أقصى شراء)' : 'لا دخول'})`;
            log('B trade', msg);
            await notify('الشادو · صفقة افتراضية (لا تدخل)', msg);
          }
        }
        L.loops++; L.lastLoopAt = new Date(now()).toISOString(); L.lastLoopSec = Math.round((now() - t0) / 1000);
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

// Outcomes of the live trades on the consolidated (SIP) bars: at the plan entry (lab-style) and at the price seen live.
async function settleLive(day, sess, cfg) {
  const L = store.readJSON(`live/${day}.json`);
  if (!L) return null;
  const flatMs = flatOf(cfg, day, sess);
  const syms = [...new Set([...L.trades, ...L.signals].map((t) => t.sym))];
  const bars = syms.length ? await alpaca.bars(syms, { timeframe: '1Min', start: isoNy(day, sess.open), end: isoNy(day, sess.close), feed: 'sip' }) : {};
  const outcome = (t) => {
    const b = (bars[t.sym] || []).filter((x) => ms(x.t) >= nyToUtc(day, sess.open));
    const pk = peakBeforeStop(b, t.fa, t.e, t.stop, flatMs);
    const o = {
      r: { mgmt: +simulate(b, t.fa, t.pl, { flatMs, timeStopMin: cfg.timeStopMin }).r.toFixed(3), trail: +trailExit(b, t.fa, t.e, t.stop, flatMs).toFixed(3) },
      peakR: pk.peakR, stopped: pk.stopped, reach1R: pk.peakR >= 1, stopFirst1R: pk.peakR < 1 && pk.stopped,
    };
    o.usd = { mgmt1000: usd(t, o.r.mgmt), trail1000: usd(t, o.r.trail), mgmt10000: usd(t, o.r.mgmt, 10000), trail10000: usd(t, o.r.trail, 10000) };
    return o;
  };
  for (const t of L.trades) {
    Object.assign(t, outcome(t));
    if (t.real && t.real.entered) {
      const b = (bars[t.sym] || []).filter((x) => ms(x.t) >= nyToUtc(day, sess.open));
      const p2 = planFrom(t.pl, t.real.entry);
      const from = Math.max(t.seenAt, t.fa);
      const pk = peakBeforeStop(b, from, p2.entry, p2.stop, flatMs);
      const rr = { mgmt: +simulate(b, from, p2, { flatMs, timeStopMin: cfg.timeStopMin }).r.toFixed(3), trail: +trailExit(b, from, p2.entry, p2.stop, flatMs).toFixed(3) };
      const tr = { e: p2.entry, R: p2.R, sp: t.sp };
      t.real = { ...t.real, R: p2.R, r: rr, peakR: pk.peakR, stopped: pk.stopped, usd: { mgmt1000: usd(tr, rr.mgmt), trail1000: usd(tr, rr.trail), mgmt10000: usd(tr, rr.mgmt, 10000), trail10000: usd(tr, rr.trail, 10000) } };
    }
  }
  for (const s of L.signals) { if (s.fails && s.fails.length) continue; const o = outcome(s); s.r = o.r; s.usd1000 = o.usd.mgmt1000; }
  L.settled = true; L.settledAt = new Date(now()).toISOString();
  store.writeJSON(`live/${day}.json`, L);
  writeSummary(day);
  store.sync(`shadow settle ${day}`);
  return L;
}

// ---------- SIP replay (lab-equivalent view, after the close) ----------
async function replayDays(sessions, cfg) {
  if (!sessions.length) return;
  const { syms, advOf } = universeInfo();
  if (!syms.length) return;
  const daily = await alpaca.bars([...syms, 'SPY', ...SECTOR_ETFS], { timeframe: '1Day', start: isoNy(addDays(sessions[0].date, -330), '00:00'), end: isoNy(sessions[sessions.length - 1].date, '20:00'), feed: 'sip' });
  for (const sess of sessions) {
    try {
      const day = sess.date;
      const rows = [];
      const res = await labDay(sess, { syms, daily, hourlyBars: {}, cfg, record: () => {}, advOf, rows, ipRows: [], regRows: [], swRows: [] });
      const cands = rows.filter((r) => RULES.types.includes(r.ty));
      const hourly = await hourlyFor([...new Set(cands.map((r) => r.s))], day);
      const flatMs = flatOf(cfg, day, sess);
      const signals = cands.map((r) => { const dS = supportDistPct(hourly(r.s), day, r.e); return { r, dS, b: passB(r, dS) }; });
      const bList = signals.filter((x) => x.b.ok);
      const mins = bList.length ? await alpaca.bars([...new Set(bList.map((x) => x.r.s))], { timeframe: '1Min', start: isoNy(day, sess.open), end: isoNy(day, sess.close), feed: 'sip' }) : {};
      const trades = bList.map(({ r, dS, b }) => {
        const bars = (mins[r.s] || []).filter((x) => ms(x.t) >= nyToUtc(day, sess.open));
        const stop = +(r.e - r.R).toFixed(4);
        const pk = peakBeforeStop(bars, r.fa, r.e, stop, flatMs);
        const t = { day, sym: r.s, ty: r.ty, et: r.et, fa: r.fa, e: r.e, R: r.R, stop, sp: r.sp, a5: r.a5, atrPct: b.atrPct, dS, r: { mgmt: r.x.mgmt, trail: +trailExit(bars, r.fa, r.e, stop, flatMs).toFixed(3) }, xr: r.xr, peakR: pk.peakR, stopped: pk.stopped, reach1R: pk.peakR >= 1, stopFirst1R: pk.peakR < 1 && pk.stopped };
        t.usd = { mgmt1000: usd(t, t.r.mgmt), trail1000: usd(t, t.r.trail), mgmt10000: usd(t, t.r.mgmt, 10000), trail10000: usd(t, t.r.trail, 10000) };
        return t;
      });
      const others = signals.filter((x) => !x.b.ok && !(x.r.fails && x.r.fails.length));
      store.writeJSON(`days/${day}.json`, {
        day, rules: RULES.version, scanned: syms.length, inPlay: res.inPlay, at: new Date(now()).toISOString(),
        signals: signals.map(({ r, dS, b }) => ({ sym: r.s, ty: r.ty, et: r.et, e: r.e, R: r.R, sp: r.sp, atrPct: b.atrPct, dS, fails: r.fails, b: b.ok, why: b.why, rMgmt: r.x.mgmt, usd1000: usd(r, r.x.mgmt) })),
        trades, others: { n: others.length, net1000: +others.reduce((a, x) => a + usd(x.r, x.r.x.mgmt), 0).toFixed(2) },
      });
      writeSummary(day);
      store.sync(`shadow replay ${day}`);
      log(`replay ${day}: ${trades.length} B trades of ${signals.length} ORB15/EMAX signals`);
    } catch (e) { console.error('[shadow] replay failed', sess.date, e); }
  }
}

// ---------- summary ----------
function listDays(dir) { try { return fs.readdirSync(`${store.DIR}/${dir}`).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).map((f) => f.slice(0, 10)).sort(); } catch { return []; } }

function writeSummary(lastDay) {
  const liveDays = listDays('live').map((d) => store.readJSON(`live/${d}.json`)).filter((L) => L && L.settled);
  const liveTrades = liveDays.flatMap((L) => L.trades.map((t) => ({ ...t, day: L.day })));
  const realTrades = liveTrades.filter((t) => t.real && t.real.entered && t.real.r).map((t) => ({ day: t.day, et: t.et, e: t.real.entry, R: t.real.R, sp: t.sp, r: t.real.r, peakR: t.real.peakR, stopped: t.real.stopped }));
  const replayDays = listDays('days').map((d) => store.readJSON(`days/${d}.json`)).filter(Boolean);
  const replayTrades = replayDays.flatMap((d) => d.trades || []);
  const liveOthers = liveDays.flatMap((L) => L.signals.filter((s) => s.usd1000 != null));
  const sLive = summarize(liveTrades), sReal = summarize(realTrades), sReplay = summarize(replayTrades);
  const skipped = liveTrades.filter((t) => !(t.real && t.real.entered)).length;
  const v = verdict(sReal.n ? sReal : sLive);
  const pct = (x) => `${Math.round((x || 0) * 100)}%`;
  const lines = [`الشادو (التوليفة B) حتى ${lastDay}`];
  lines.push(`الحي كأنه حقيقي: ${sReal.n} صفقة دخلت (فاتت ${skipped}) · 1R أولًا ${pct(sReal.reach1R)} · الوقف أولًا ${pct(sReal.stopFirst1R)} · الصافي ${sReal.net1000.mgmt}$ لكل 1000$ (${sReal.net10000.mgmt}$ لكل 10,000$)`);
  lines.push(`الحي بسعر الخطة: ${sLive.n} صفقة · الصافي ${sLive.net1000.mgmt}$ · بالوقف المتحرك ${sLive.net1000.trail}$`);
  lines.push(`إعادة التشغيل بعد الإغلاق (مثل المختبر): ${sReplay.n} صفقة · الصافي ${sReplay.net1000.mgmt}$`);
  lines.push(v.state === 'collecting' ? `الحالة: نجمع (باقي ${v.need} صفقة للحكم)` : v.state === 'pass' ? 'الحالة: نجحت شروط الحكم' : 'الحالة: لم تنجح شروط الحكم');
  const text = lines.join('\n');
  store.writeJSON('summary.json', {
    at: new Date(now()).toISOString(), rules: RULES, lastDay,
    live: { asIfReal: sReal, atPlanEntry: sLive, skipped, otherSignals: { n: liveOthers.length, net1000: +liveOthers.reduce((a, s) => a + s.usd1000, 0).toFixed(2) } },
    replay: sReplay, verdict: v, text,
  });
  store.writeJSON('ledger.json', { rules: RULES, live: liveTrades.map(({ pl, ...t }) => t), replay: replayTrades });
  return text;
}

// ---------- main ----------
(async () => {
  await detectFeed();
  let end = 'done';
  if (MODE === 'live') {
    end = await live();
    if (end === 'done') { const s = store.readJSON('summary.json'); if (s && s.text) await notify(`الشادو · ${ny().ymd}`, s.text); }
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
    const replay = MODE === 'settle' ? days : days.filter((s) => !store.exists(`days/${s.date}.json`));
    await replayDays(replay, cfg);
    if (replay.length || MODE === 'settle') { const s = store.readJSON('summary.json'); if (s && s.text) await notify(`الشادو · ${s.lastDay}`, s.text); }
  }
  if (process.env.REASON_FILE) fs.writeFileSync(process.env.REASON_FILE, end);
  log('end', end);
})().catch((e) => { console.error('[shadow] failed', e); process.exit(1); });
