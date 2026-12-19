// The shadow: a forward test of composite setup B (engine/shadow/rules.js), completely separate from the main program.
// It runs its own scan of the whole Shariah universe with the lab's scanner (the same 5-minute scan, setups, plan and
// exit management the 90-day lab used), on SIP bars after the close, so the main engine's live state, watchlist,
// learned model, pauses, daily limits and one-at-a-time rule never touch it. The scanner settings are frozen on the
// first run (shadow-data/cfg.json) and the workflow runs a pinned copy of the code, so later changes to the main
// program do not change the shadow either.
//   MODE=catchup  every closed trading day from RULES.forwardFrom that has no record yet (default; the schedule uses it)
//   MODE=settle   one day: DAY=YYYY-MM-DD (empty = the last closed day), redone even if recorded
import { alpaca, detectFeed } from '../alpaca.js';
import { DEFAULTS } from '../config.js';
import { isoNy, nyToUtc, addDays, ny } from '../clock.js';
import { labDay } from '../lab.js';
import { tradable } from '../universe.js';
import { SECTOR_ETFS } from '../market.js';
import { notify as ntfy } from '../notify.js';
import * as store from './store.js';
import { RULES, supportDistPct, passB, trailExit, peakBeforeStop, usd, summarize, verdict } from './rules.js';

const MODE = process.env.MODE || 'catchup';
const log = (...a) => console.log('[shadow]', ...a);
const ms = (t) => (typeof t === 'number' ? t : Date.parse(t));

// Scanner settings frozen on the first run: defaults plus the viewer's settings at that moment.
function frozenCfg() {
  const have = store.readJSON('cfg.json');
  if (have && have.cfg) return have.cfg;
  const settings = (store.readRef('state.json', {}) || {}).settings || {};
  const cfg = JSON.parse(JSON.stringify({ ...DEFAULTS, ...settings }));
  store.writeJSON('cfg.json', { frozenAt: new Date().toISOString(), rules: RULES.version, cfg });
  return cfg;
}

async function closedSessions(from) {
  const today = ny().ymd;
  const cal = await alpaca.calendar(from, today);
  const closedToday = ny().min >= 16 * 60 + 20;
  return (cal || []).filter((c) => c.date >= from && (c.date < today || (c.date === today && closedToday)));
}

async function runDay(sess, ctx) {
  const day = sess.date;
  const { cfg, syms, daily, advOf } = ctx;
  const rows = [];
  const res = await labDay(sess, { syms, daily, hourlyBars: {}, cfg, record: () => {}, advOf, rows, ipRows: [], regRows: [], swRows: [] });
  const cands = rows.filter((r) => RULES.types.includes(r.ty));
  const csyms = [...new Set(cands.map((r) => r.s))];
  let hourly = {};
  if (csyms.length) {
    hourly = await alpaca.bars(csyms, { timeframe: '1Hour', start: isoNy(addDays(day, -45), '00:00'), end: isoNy(day, '00:00'), feed: 'sip' });
  }
  const flatMs = Math.min(nyToUtc(day, cfg.flatAt), nyToUtc(day, sess.close) - 5 * 60000);
  const signals = cands.map((r) => {
    const dS = supportDistPct(hourly[r.s] || [], day, r.e);
    const b = passB(r, dS);
    return { r, dS, b };
  });
  const bList = signals.filter((x) => x.b.ok);
  let mins = {};
  if (bList.length) {
    mins = await alpaca.bars([...new Set(bList.map((x) => x.r.s))], { timeframe: '1Min', start: isoNy(day, sess.open), end: isoNy(day, sess.close), feed: 'sip' });
  }
  const trades = bList.map(({ r, dS, b }) => {
    const bars = (mins[r.s] || []).filter((x) => ms(x.t) >= nyToUtc(day, sess.open));
    const stop = +(r.e - r.R).toFixed(4);
    const pk = peakBeforeStop(bars, r.fa, r.e, stop, flatMs);
    const t = {
      day, sym: r.s, ty: r.ty, et: r.et, fa: r.fa, e: r.e, R: r.R, stop, sp: r.sp, a5: r.a5, atrPct: b.atrPct, dS,
      r: { mgmt: r.x.mgmt, trail: +trailExit(bars, r.fa, r.e, stop, flatMs).toFixed(3) }, xr: r.xr,
      peakR: pk.peakR, stopped: pk.stopped, reach1R: pk.peakR >= 1, stopFirst1R: pk.peakR < 1 && pk.stopped,
    };
    t.usd = { mgmt1000: usd(t, t.r.mgmt), trail1000: usd(t, t.r.trail), mgmt10000: usd(t, t.r.mgmt, 10000), trail10000: usd(t, t.r.trail, 10000) };
    return t;
  });
  const others = signals.filter((x) => !x.b.ok && !(x.r.fails && x.r.fails.length));
  const rec = {
    day, rules: RULES.version, scanned: syms.length, inPlay: res.inPlay, at: new Date().toISOString(),
    signals: signals.map(({ r, dS, b }) => ({ sym: r.s, ty: r.ty, et: r.et, e: r.e, R: r.R, sp: r.sp, atrPct: b.atrPct, dS, fails: r.fails, b: b.ok, why: b.why, rMgmt: r.x.mgmt, usd1000: usd(r, r.x.mgmt) })),
    trades,
    others: { n: others.length, net1000: +others.reduce((a, x) => a + usd(x.r, x.r.x.mgmt), 0).toFixed(2) },
  };
  store.writeJSON(`days/${day}.json`, rec);
  return rec;
}

function textReport(rec, sum, v) {
  const lines = [`الشادو (التوليفة B) · ${rec.day}`];
  if (!rec.trades.length) lines.push(`لا صفقات B اليوم (إشارات ORB15/EMAX: ${rec.signals.length}).`);
  for (const t of rec.trades) {
    const h = String(Math.floor(t.et)).padStart(2, '0') + ':' + String(Math.round((t.et % 1) * 60)).padStart(2, '0');
    lines.push(`${t.sym} ${t.ty} ${h} دخول ${t.e} وقف ${t.stop} → ${t.usd.mgmt1000 >= 0 ? '+' : ''}${t.usd.mgmt1000}$ (${t.reach1R ? '1R قبل الوقف' : t.stopFirst1R ? 'الوقف قبل 1R' : 'لا هذا ولا ذاك'})`);
  }
  lines.push(`التراكمي: ${sum.n} صفقة في ${sum.days} يوم · 1R أولًا ${Math.round((sum.reach1R || 0) * 100)}% · الوقف أولًا ${Math.round((sum.stopFirst1R || 0) * 100)}% · الصافي ${sum.net1000.mgmt}$ لكل 1000$ (${sum.net10000.mgmt}$ لكل 10,000$)`);
  lines.push(v.state === 'collecting' ? `الحالة: نجمع (باقي ${v.need} صفقة للحكم)` : v.state === 'pass' ? 'الحالة: نجحت شروط الحكم' : 'الحالة: لم تنجح شروط الحكم');
  return lines.join('\n');
}

// Phone summary only when SHADOW_NTFY_TOPIC is set (a topic of its own, so it never mixes with the real recommendations).
async function notify(title, message) {
  const topic = process.env.SHADOW_NTFY_TOPIC; if (!topic) return;
  await ntfy({ title, message: message.slice(0, 1500), priority: 3, topic });
}

(async () => {
  await detectFeed();
  const cfg = frozenCfg();
  const universe = store.readRef('universe.json', { symbols: [] });
  const list = tradable(universe, false);
  const syms = list.map((x) => x.s);
  const advOf = Object.fromEntries(list.map((x) => [x.s, x.adv]));
  if (!syms.length) { log('empty universe, nothing to do'); return; }

  let todo;
  if (MODE === 'settle') {
    const all = await closedSessions(addDays(ny().ymd, -10));
    const want = process.env.DAY || (all.length ? all[all.length - 1].date : null);
    todo = all.filter((s) => s.date === want);
    if (!todo.length && want) { const c = await alpaca.calendar(want, want); todo = (c || []).filter((s) => s.date === want); }
  } else {
    todo = (await closedSessions(RULES.forwardFrom)).filter((s) => !store.exists(`days/${s.date}.json`));
  }
  if (!todo.length) { log('nothing to do'); return; }
  log(`days: ${todo.map((s) => s.date).join(', ')} · universe ${syms.length}`);

  const daily = await alpaca.bars([...syms, 'SPY', ...SECTOR_ETFS], { timeframe: '1Day', start: isoNy(addDays(todo[0].date, -330), '00:00'), end: isoNy(todo[todo.length - 1].date, '20:00'), feed: 'sip' });
  const index = store.readJSON('index.json', { rules: RULES.version, days: [] });
  for (const sess of todo) {
    try {
      const rec = await runDay(sess, { cfg, syms, daily, advOf });
      if (!index.days.includes(rec.day)) index.days.push(rec.day);
      index.days.sort();
      // the ledger is rebuilt from the day files, so a redone day replaces its own trades
      const trades = index.days.flatMap((d) => (store.readJSON(`days/${d}.json`, { trades: [] }).trades || []));
      const sum = summarize(trades);
      const v = verdict(sum);
      const othersAll = index.days.map((d) => (store.readJSON(`days/${d}.json`, {}).others) || { n: 0, net1000: 0 });
      const baseline = { n: othersAll.reduce((a, o) => a + o.n, 0), net1000: +othersAll.reduce((a, o) => a + o.net1000, 0).toFixed(2) };
      const text = textReport(rec, sum, v);
      store.writeJSON('index.json', index);
      store.writeJSON('ledger.json', { rules: RULES, trades });
      store.writeJSON('summary.json', { at: new Date().toISOString(), rules: RULES, lastDay: rec.day, b: sum, verdict: v, baselineOtherSignals: baseline, text });
      store.sync(`shadow ${rec.day}`);
      log(text);
      await notify(`الشادو · ${rec.day}`, text);
    } catch (e) { console.error('[shadow] day failed', sess.date, e); }
  }
})().catch((e) => { console.error('[shadow] failed', e); process.exit(1); });
