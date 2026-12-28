// Research (28 Dec): after +2% from the open, how far do stocks go, and does the shape of the rest
// (depth, volume, length, market) tell strong momentum from weak? One row per event, features known at entry.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { get } from './tickfeat.js';
import { loadUniverse, tradable } from './universe.js';
import { isoNy } from './clock.js';
import { ENV } from './config.js';
import { log, warn } from './log.js';

async function bars(symbols, q) {
  const by = {}; let token;
  do {
    const r = await get('/v2/stocks/bars', { symbols: symbols.join(','), feed: 'sip', limit: '10000', adjustment: 'raw', sort: 'asc', ...q, ...(token ? { page_token: token } : {}) });
    for (const [s, a] of Object.entries(r.bars || {})) (by[s] = by[s] || []).push(...a);
    token = r.next_page_token;
  } while (token);
  return by;
}
const med = (a) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };
const UP = [0.5, 1, 1.5, 2, 3], DN = [0.5, 1, 1.5, 2, 3];
export const HEAD = 'day,sym,type,min,move,gap,adr,rvol,price,spy,spygap,abovevwap,depth,pvol,rest,hmove,pulllow,t35,t4,b1,b0,tstop,u05,u1,u15,u2,u3,d05,d1,d15,d2,d3,close,mx,mn';
const r2 = (x) => Math.round(x * 100) / 100;

// b: {t,o,h,l,c,v}. Everything after entry at price p in bar k (stop: bar k counts only its close as a low).
function outcome(b, k, p, open, stop, isStop) {
  const res = { t35: -1, t4: -1, b1: -1, b0: -1, ts: -1, u: UP.map(() => -1), d: DN.map(() => -1), cl: 0, mx: 0, mn: 0 };
  let last = p;
  for (let j = k; j < b.length && b[j].t < 385; j++) {
    const h = b[j].h, l = j === k && isStop ? b[j].c : b[j].l, t = b[j].t;
    if (res.t35 < 0 && h >= open * 1.035) res.t35 = t;
    if (res.t4 < 0 && h >= open * 1.04) res.t4 = t;
    if (res.b1 < 0 && l <= open * 1.01) res.b1 = t;
    if (res.b0 < 0 && l <= open) res.b0 = t;
    if (res.ts < 0 && stop && l <= stop) res.ts = t;
    UP.forEach((x, i) => { if (res.u[i] < 0 && h >= p * (1 + x / 100)) res.u[i] = t; });
    DN.forEach((x, i) => { if (res.d[i] < 0 && l <= p * (1 - x / 100)) res.d[i] = t; });
    res.mx = Math.max(res.mx, h / p - 1); res.mn = Math.max(res.mn, 1 - l / p);
    last = b[j].c;
  }
  res.cl = (last / p - 1) * 100;
  return res;
}

function events(rows, di, si, b, info, spy, spyPdc) {
  if (b.length < 150 || b[0].t > 2) return;
  const [adr, pdc, avgVol] = info, open = b[0].o;
  const cum = [], vw = []; let v = 0, pv = 0;
  for (const x of b) { v += x.v; pv += ((x.h + x.l + x.c) / 3) * x.v; cum.push(v); vw.push(pv / Math.max(1, v)); }
  const spyAt = (t) => { let s = spy[0].o; for (const x of spy) { if (x.t >= t) break; s = x.c; } return (s / spy[0].o - 1) * 100; };
  const push = (type, k, p, extra, stop, isStop) => {
    const o = outcome(b, k, p, open, stop, isStop), t = b[k].t;
    rows.push([di, si, type, t, r2((p / open - 1) * 100), r2((open / pdc - 1) * 100), r2(adr), r2(cum[k - 1] / avgVol), r2(p),
      r2(spyAt(t)), r2((spy[0].o / spyPdc - 1) * 100), +(p > vw[k - 1]), extra.depth ?? -1, extra.pvol ?? -1, extra.rest ?? -1, extra.hmove ?? -1, extra.low ?? -1,
      o.t35, o.t4, o.b1, o.b0, o.ts, ...o.u, ...o.d, r2(o.cl), r2(o.mx * 100), r2(o.mn * 100)].join(','));
  };
  // 1) first touch of +2% from the open: buy the next bar
  for (let i = 1; i < b.length - 1 && b[i].t <= 330; i++) if (b[i].h >= open * 1.02) {
    const k = i + 1, p = b[k].o;
    push(1, k, p, {}, null, false); break;
  }
  // impulse: the first half hour reached +2%
  let H = 0, hi = 0, n30 = 0;
  while (n30 < b.length && b[n30].t < 30) { if (b[n30].h > H) { H = b[n30].h; hi = n30; } n30++; }
  if (H < open * 1.02 || n30 < 20) return;
  let low = Infinity, brk = false, turn = false;
  const shape = (j, ref) => {
    let pvs = 0; for (let q = hi + 1; q < j; q++) pvs += b[q].v;
    const before = (cum[hi] - (cum[0] - b[0].v)) / (hi + 1), during = pvs / Math.max(1, j - hi - 1);
    return { depth: r2((H - ref) / (H - open)), pvol: r2(during / Math.max(1, before)), rest: b[j].t - b[hi].t, hmove: r2((H / open - 1) * 100), low: r2((ref / open - 1) * 100) };
  };
  for (let j = hi + 1; j < b.length - 1 && b[j].t <= 240; j++) {
    // 2) break of the high after a rest of at least 5 minutes
    if (!brk && b[j].t >= 35 && b[j].h > H && j - hi - 1 >= 1 && b[j].t - b[hi].t >= 5 && low <= H * 0.9975) {
      const p = Math.max(H * 1.0005, b[j].o);
      if (b[j].h >= p) { push(2, j, p, shape(j, low), low, true); brk = true; }
    }
    // 3) the turn: after a pullback of 0.5%+, a finished 5-minute candle closes above the previous one's high
    if (!turn && b[j].t >= 39 && b[j].t % 5 === 4 && low <= H * 0.995) {
      let h1 = 0, c2 = 0; for (let q = j; q >= 0 && b[q].t > b[j].t - 10; q--) { if (b[q].t > b[j].t - 5) { if (!c2) c2 = b[q].c; } else h1 = Math.max(h1, b[q].h); }
      const k = j + 1, p = b[k].o;
      if (h1 && c2 > h1 && p < H && p > low) { push(3, k, p, shape(k, low), low, false); turn = true; }
    }
    if (b[j].h > H) { if (brk && turn) break; H = b[j].h; hi = j; low = Infinity; } else low = Math.min(low, b[j].l);
  }
}

function publish(files) {
  const url = execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: ENV.dataDir }).toString().trim();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'out-'));
  const g = (args) => execFileSync('git', ['-c', 'user.name=smart-money-bot', '-c', 'user.email=smart-money-bot@users.noreply.github.com', ...args], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
  g(['init', '-q', '-b', 'research-out']);
  for (const [name, buf] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), buf);
  g(['add', '-A']); g(['commit', '-q', '-m', 'research output [skip ci] [vercel skip]']);
  g(['push', '-q', '-f', url, 'research-out']);
}

export async function runMom() {
  const syms = tradable(loadUniverse(), false).map((x) => x.s);
  const daily = {};
  for (let i = 0; i < syms.length; i += 100) Object.assign(daily, await bars(syms.slice(i, i + 100), { timeframe: '1Day', start: '2022-10-01T00:00:00Z', end: '2026-12-25T00:00:00Z' }));
  const spyD = (await bars(['SPY'], { timeframe: '1Day', start: '2022-10-01T00:00:00Z', end: '2026-12-25T00:00:00Z' })).SPY;
  const spyPrev = {}; for (let i = 1; i < spyD.length; i++) spyPrev[spyD[i].t.slice(0, 10)] = spyD[i - 1].c;
  const info = {};
  for (const [s, a] of Object.entries(daily)) for (let i = 20; i < a.length; i++) {
    const p = a.slice(i - 20, i), d = a[i].t.slice(0, 10);
    if (d < '2023-01-01' || p[19].c < 5 || p.reduce((t, x) => t + x.c * x.v, 0) / 20 < 1e7) continue;
    const adr = med(p.map((x) => ((x.h - x.l) / x.o) * 100));
    if (adr < 2) continue; // the stock's own habit, known before the day
    (info[d] = info[d] || []).push([s, adr, p[19].c, p.reduce((t, x) => t + x.v, 0) / 20]);
  }
  const days = Object.keys(info).sort(), idx = new Map(syms.map((s, i) => [s, i])), rows = [];
  let k = 0, done = 0;
  const worker = async () => {
    while (k < days.length) {
      const di = k++, d = days[di], list = info[d], base = Date.parse(isoNy(d, '09:30'));
      const win = { timeframe: '1Min', start: isoNy(d, '09:30'), end: isoNy(d, '15:59') };
      const slim = (a) => a.map((x) => ({ t: Math.round((Date.parse(x.t) - base) / 60000), o: x.o, h: x.h, l: x.l, c: x.c, v: x.v }));
      try {
        const spy = slim((await bars(['SPY'], win)).SPY || []);
        if (spy.length < 100 || !spyPrev[d]) continue;
        for (let j = 0; j < list.length; j += 40) {
          const part = list.slice(j, j + 40), by = await bars(part.map((x) => x[0]), win);
          for (const [s, adr, pdc, av] of part) {
            const a = by[s]; if (!a || Math.abs(a[0].o / pdc - 1) > 0.4) continue;
            events(rows, di, idx.get(s), slim(a), [adr, pdc, av], spy, spyPrev[d]);
          }
        }
        if (++done % 100 === 0) log(`mom ${done}/${days.length} rows ${rows.length}`);
      } catch (e) { warn(`mom ${d}`, e); }
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));
  publish({ 'mom.csv.gz': zlib.gzipSync([HEAD, ...rows].join('\n')), 'mom-meta.json': JSON.stringify({ days, syms, done }) });
  log(`mom done ${done}/${days.length} rows ${rows.length}`);
}
