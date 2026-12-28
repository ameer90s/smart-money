// Research (28 Dec): how does the market itself behave, year by year, 2018-2026? Facts to build a rule on.
// Only aggregates are written. Universe: every US stock (active and delisted) liquid at that time; shariah list kept apart.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { get } from './tickfeat.js';
import { loadUniverse, tradable } from './universe.js';
import { isoNy } from './clock.js';
import { ENV } from './config.js';
import { file } from './store.js';
import { log, warn } from './log.js';

const H = { 'APCA-API-KEY-ID': ENV.alpacaKey, 'APCA-API-SECRET-KEY': ENV.alpacaSecret };
async function assets(status) {
  for (const base of ['https://paper-api.alpaca.markets', 'https://api.alpaca.markets']) {
    const r = await fetch(`${base}/v2/assets?status=${status}&asset_class=us_equity`, { headers: H });
    if (r.ok) return r.json();
  }
  throw new Error('assets');
}
async function bars(symbols, q) {
  const by = {}; let token;
  try {
    do {
      const r = await get('/v2/stocks/bars', { symbols: symbols.join(','), feed: 'sip', limit: '10000', sort: 'asc', ...q, ...(token ? { page_token: token } : {}) });
      for (const [s, a] of Object.entries(r.bars || {})) (by[s] = by[s] || []).push(...a);
      token = r.next_page_token;
    } while (token);
  } catch (e) {
    if (symbols.length === 1) return {};
    const m = symbols.length >> 1;
    return { ...(await bars(symbols.slice(0, m), q)), ...(await bars(symbols.slice(m), q)) };
  }
  return by;
}
async function pool(n, items, fn) { let k = 0; await Promise.all(Array.from({ length: n }, async () => { while (k < items.length) { const i = k++; await fn(items[i], i); } })); }

const out = {};
function add(key, year, ret, price) {
  if (!Number.isFinite(ret)) return;
  const r = Math.max(-0.5, Math.min(0.5, ret));
  const g = out[key] || (out[key] = {}), y = g[year] || (g[year] = [0, 0, 0, 0]);
  y[0]++; y[1] += r * 100; y[2] += r > 0; y[3] += r * 1000 - (20 / price + 2.5);
}

function daily(a, spy, sh) {
  const n = a.length; if (n < 30) return;
  const c = a.map((x) => x.c), ret = c.map((v, i) => (i ? v / c[i - 1] - 1 : 0));
  let s200 = 0, s50 = 0, up = 0, dn = 0, streak = 0;
  for (let i = 0; i < n; i++) {
    s200 += c[i]; if (i >= 200) s200 -= c[i - 200];
    s50 += c[i]; if (i >= 50) s50 -= c[i - 50];
    streak = ret[i] < 0 ? streak + 1 : 0;
    if (i < 21) continue;
    const x = a[i], d = x.t.slice(0, 10), year = d.slice(0, 4), m = spy[d];
    if (!m || d < '2018-07-01') continue;
    let dv = 0, vv = 0; const rg = [];
    for (let j = i - 20; j < i; j++) { dv += a[j].c * a[j].v; vv += a[j].v; rg.push((a[j].h - a[j].l) / a[j].o); }
    // liquidity and price measured before the day; split-adjusted price is only used for the floor
    if (a[i - 1].c < 5 || dv / 20 < 2e7) continue;
    if ((Date.parse(x.t) - Date.parse(a[i - 20].t)) > 45 * 864e5) continue;
    rg.sort((p, q) => p - q);
    const adr = rg[10], r1 = ret[i], r3 = c[i] / c[i - 3] - 1, r5 = c[i] / c[i - 5] - 1, r126 = i >= 126 ? c[i] / c[i - 126] - 1 : 0;
    const gap = x.o / c[i - 1] - 1, rvol = x.v / (vv / 20 || 1), clv = x.h > x.l ? (x.c - x.l) / (x.h - x.l) : 0.5;
    const d1a = ret[i], d0 = ret[i - 1];
    up = (Math.max(d1a, 0) + Math.max(d0, 0)) / 2; dn = (Math.max(-d1a, 0) + Math.max(-d0, 0)) / 2;
    const rsi2 = up + dn ? (100 * up) / (up + dn) : 50;
    let hi = 0, lo = Infinity; if (i >= 252) for (let j = i - 252; j < i; j++) { hi = Math.max(hi, c[j]); lo = Math.min(lo, c[j]); }
    const fwd = (h) => a[Math.min(n - 1, i + h)].c;
    const nx = a[i + 1];
    const close = {
      on: nx ? nx.o / x.c - 1 : NaN, next_oc: nx ? nx.c / nx.o - 1 : NaN,
      d1: nx ? fwd(1) / x.c - 1 : NaN, d3: nx ? fwd(3) / x.c - 1 : NaN, d5: nx ? fwd(5) / x.c - 1 : NaN, d10: nx ? fwd(10) / x.c - 1 : NaN,
      od5: nx ? fwd(5) / nx.o - 1 : NaN,
    };
    const sig = {
      all: true,
      down5: r1 <= -0.05, down8: r1 <= -0.08, down12: r1 <= -0.12, down2adr: r1 <= -1.5 * adr,
      up5: r1 >= 0.05, up10: r1 >= 0.10, up2adr: r1 >= 1.5 * adr,
      d3_10: r3 <= -0.10, d3_15: r3 <= -0.15, d3_20: r3 <= -0.20,
      red3: streak >= 3, red5: streak >= 5, rsi2low: rsi2 < 5 && r3 < -0.05,
      gapdn_green: gap <= -0.03 && x.c > x.o, gapup_green: gap >= 0.03 && x.c > x.o, gapup_red: gap >= 0.03 && x.c < x.o,
      strongclose: clv >= 0.9 && rvol >= 2 && r1 > 0.03, weakclose: clv <= 0.1 && rvol >= 2 && r1 < -0.03,
      volup: rvol >= 3 && r1 >= 0.05, voldn: rvol >= 3 && r1 <= -0.05,
      high52: i >= 252 && c[i] > hi, low52: i >= 252 && c[i] < lo,
      mom6: r126 >= 0.5, momdip: r126 >= 0.3 && r5 <= -0.08,
    };
    const regimes = { '': true, up200: i >= 200 && c[i] > s200 / 200, dn200: i >= 200 && c[i] < s200 / 200, mktup: m.above50, mktdn: !m.above50, mktred: m.ret <= -0.01, mktgreen: m.ret >= 0.005 };
    const sets = sh ? ['all', 'sh'] : ['all'];
    for (const [s, on] of Object.entries(sig)) if (on) for (const [g, ok] of Object.entries(regimes)) if (ok) for (const set of sets) {
      for (const [h, v] of Object.entries(close)) add(`C|${set}|${s}|${g}|${h}`, year, v, x.c);
    }
    // signals already known at the open: buy the open
    const atOpen = { all: true, gapdn3: gap <= -0.03, gapdn6: gap <= -0.06, gapup3: gap >= 0.03, gapup6: gap >= 0.06, after_down5: ret[i - 1] <= -0.05, after_up5: ret[i - 1] >= 0.05, gapdn3_after_down: gap <= -0.03 && ret[i - 1] <= -0.03 };
    const pm = spy[d].prevAbove50;
    const oh = { same: x.c / x.o - 1, to_d3: fwd(2) / x.o - 1, to_d5: fwd(4) / x.o - 1 };
    for (const [s, on] of Object.entries(atOpen)) if (on) for (const [g, ok] of Object.entries({ '': true, mktup: pm, mktdn: !pm })) if (ok) for (const set of sets) {
      for (const [h, v] of Object.entries(oh)) add(`O|${set}|${s}|${g}|${h}`, year, v, x.o);
    }
  }
}

function halves(by, sym, spyDay) {
  const days = new Map();
  for (const x of by) {
    const t = new Date(x.t), d = x.t.slice(0, 10), base = Date.parse(isoNy(d, '09:30')), k = Math.round((t - base) / 18e5);
    if (k < 0 || k > 12) continue;
    (days.get(d) || days.set(d, []).get(d))[k] = x;
  }
  const list = [...days.entries()].sort();
  for (let i = 1; i < list.length; i++) {
    const [d, b] = list[i], year = d.slice(0, 4);
    if (!b[0] || !b[12] || !b[11]) continue;
    const prev = list[i - 1][1][12]; if (!prev || prev.c < 5) continue;
    const open = b[0].o, cl = b[12].c, p10 = b[0].c, p1530 = b[11].c, gap = open / prev.c - 1;
    if (Math.abs(gap) > 0.4) continue;
    const tag = sym === 'SPY' ? 'spy' : 'sh';
    for (let k = 0; k <= 12; k++) if (b[k]) add(`H|${tag}|half${k}`, year, b[k].c / b[k].o - 1, b[k].o);
    add(`H|${tag}|overnight`, year, gap, prev.c);
    add(`H|${tag}|intraday`, year, cl / open - 1, open);
    const r0 = p10 / open - 1, sofar = p1530 / prev.c - 1;
    const m = spyDay?.[d];
    const conds = { all: true, first_up2: r0 >= 0.02, first_dn2: r0 <= -0.02, first_up4: r0 >= 0.04, first_dn4: r0 <= -0.04 };
    if (tag === 'spy') Object.assign(conds, { first_up03: r0 >= 0.003, first_dn03: r0 <= -0.003 });
    for (const [s, on] of Object.entries(conds)) if (on) { add(`H|${tag}|${s}|rest`, year, cl / p10 - 1, p10); add(`H|${tag}|${s}|last`, year, cl / p1530 - 1, p1530); }
    const late = { day_up3: sofar >= 0.03, day_dn3: sofar <= -0.03, day_up6: sofar >= 0.06, day_dn6: sofar <= -0.06, spy_dn: m != null && m <= -0.01, spy_up: m != null && m >= 0.005 };
    const nxt = list[i + 1]?.[1];
    for (const [s, on] of Object.entries(late)) if (on) {
      add(`H|${tag}|${s}|lasthalf`, year, cl / p1530 - 1, p1530);
      if (nxt?.[0]) add(`H|${tag}|${s}|1530_nextopen`, year, nxt[0].o / p1530 - 1, p1530);
      if (nxt?.[12]) add(`H|${tag}|${s}|1530_nextclose`, year, nxt[12].c / p1530 - 1, p1530);
    }
  }
}

export async function runMkt() {
  const shList = tradable(loadUniverse(), false).map((x) => x.s), sh = new Set(shList);
  const bad = /ETF|ETN| Fund|ProShares|Direxion|GraniteShares|iShares|SPDR|Vanguard|Invesco|Warrant| Units?$| Rights?$|Preferred|\b[23]X\b|Acquisition Corp/i;
  const all = [...(await assets('active')), ...(await assets('inactive'))];
  const syms = [...new Set([...all.filter((x) => /^[A-Z]{1,5}$/.test(x.symbol) && !bad.test(x.name || '') && x.exchange !== 'OTC').map((x) => x.symbol), ...shList])];
  log(`mkt symbols ${syms.length}`);
  const dq = { timeframe: '1Day', start: '2017-07-01T00:00:00Z', end: '2026-12-25T00:00:00Z', adjustment: 'all' };
  const spyBars = (await bars(['SPY'], dq)).SPY, spy = {};
  for (let i = 50; i < spyBars.length; i++) {
    const avg = (j) => spyBars.slice(j - 49, j + 1).reduce((t, x) => t + x.c, 0) / 50;
    spy[spyBars[i].t.slice(0, 10)] = { above50: spyBars[i].c > avg(i), prevAbove50: spyBars[i - 1].c > avg(i - 1), ret: spyBars[i].c / spyBars[i - 1].c - 1 };
  }
  const groups = []; for (let i = 0; i < syms.length; i += 50) groups.push(syms.slice(i, i + 50));
  let done = 0, seen = 0;
  await pool(6, groups, async (g) => {
    const by = await bars(g, dq);
    for (const [s, a] of Object.entries(by)) { daily(a, spy, sh.has(s)); seen++; }
    if (++done % 50 === 0) log(`mkt daily ${done}/${groups.length} symbols with data ${seen}`);
  });
  fs.mkdirSync(file('ps'), { recursive: true });
  const save = () => fs.writeFileSync(file('ps/mkt.json.gz'), zlib.gzipSync(JSON.stringify({ symbols: seen, out }, (k, v) => (typeof v === 'number' ? Math.round(v * 1000) / 1000 : v))));
  save(); log(`mkt daily done, symbols ${seen}`);
  // half hours
  const spyHalf = {};
  const years = [2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026];
  const q = (y) => ({ timeframe: '30Min', start: `${y}-01-01T00:00:00Z`, end: y === 2026 ? '2026-12-25T00:00:00Z' : `${y}-12-31T23:59:00Z`, adjustment: 'split' });
  const spy30 = []; for (const y of years) spy30.push(...((await bars(['SPY'], q(y))).SPY || []));
  { const days = new Map(); for (const x of spy30) { const d = x.t.slice(0, 10), k = Math.round((Date.parse(x.t) - Date.parse(isoNy(d, '09:30'))) / 18e5); if (k < 0 || k > 12) continue; (days.get(d) || days.set(d, []).get(d))[k] = x; }
    const l = [...days.entries()].sort(); for (let i = 1; i < l.length; i++) if (l[i][1][11] && l[i - 1][1][12]) spyHalf[l[i][0]] = l[i][1][11].c / l[i - 1][1][12].c - 1; }
  halves(spy30, 'SPY', null);
  const hg = []; for (let i = 0; i < shList.length; i += 10) for (const y of years) hg.push([shList.slice(i, i + 10), y]);
  done = 0;
  await pool(8, hg, async ([g, y]) => {
    try { const by = await bars(g, q(y)); for (const [s, a] of Object.entries(by)) halves(a, s, spyHalf); } catch (e) { warn(`mkt half ${y}`, e); }
    if (++done % 100 === 0) log(`mkt half ${done}/${hg.length}`);
  });
  save(); log('mkt done');
}
