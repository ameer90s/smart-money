// Research (28 Dec): every sharp drop and the ten days after it. Was: how does the market itself behave, year by year, 2018-2026? Facts to build a rule on.
// Only aggregates are written. Universe: every US stock (active and delisted) liquid at that time; shariah list kept apart.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { get } from './tickfeat.js';
import { loadUniverse, tradable } from './universe.js';
import { ENV } from './config.js';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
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


const r4 = (v) => Math.round(v * 1e4) / 1e4;
export const HEAD = ['date', 'sym', 'sh', 'price', 'r1', 'r3', 'r5', 'adr', 'rvol', 'dvol', 'clv', 'gap', 'up200', 'spy50', 'spy1', 'spy5', 'n',
  ...Array.from({ length: 10 }, (_, i) => [`o${i + 1}`, `h${i + 1}`, `l${i + 1}`, `c${i + 1}`]).flat()].join(',');
const base = {};
function scan(a, raw, spy, sym, sh, rows) {
  const n = a.length; if (n < 30) return;
  const c = a.map((x) => x.c);
  let s200 = 0;
  for (let i = 0; i < n; i++) {
    s200 += c[i]; if (i >= 200) s200 -= c[i - 200];
    if (i < 21) continue;
    const x = a[i], d = x.t.slice(0, 10), m = spy[d], p = raw.get(d), pp = raw.get(a[i - 1].t.slice(0, 10));
    if (!m || d < '2018-01-01' || !p || !pp) continue;
    let dv = 0, vv = 0; const rg = [];
    for (let j = i - 20; j < i; j++) { dv += a[j].c * a[j].v; vv += a[j].v; rg.push((a[j].h - a[j].l) / a[j].o); }
    if (pp < 5 || dv / 20 < 2e7 || Date.parse(x.t) - Date.parse(a[i - 20].t) > 45 * 864e5) continue;
    const fwd = (h) => Math.max(-0.6, Math.min(0.6, a[Math.min(n - 1, i + h)].c / x.c - 1));
    if (i + 1 < n) { const b = base[d] || (base[d] = [0, 0, 0, 0]); b[0]++; b[1] += fwd(1); b[2] += fwd(5); b[3] += fwd(10); }
    const r1 = c[i] / c[i - 1] - 1, r3 = c[i] / c[i - 3] - 1;
    if (!(r1 <= -0.07 || r3 <= -0.12)) continue;
    rg.sort((u, v) => u - v);
    const path_ = [];
    for (let h = 1; h <= 10; h++) { const y = a[i + h]; if (y) path_.push(r4(y.o / x.c - 1), r4(y.h / x.c - 1), r4(y.l / x.c - 1), r4(y.c / x.c - 1)); else path_.push('', '', '', ''); }
    rows.push([d, sym, +sh, Math.round(p * 100) / 100, r4(r1), r4(r3), r4(c[i] / c[i - 5] - 1), r4(rg[10]), r4(x.v / (vv / 20 || 1)), Math.round(dv / 20 / 1e6),
      x.h > x.l ? r4((x.c - x.l) / (x.h - x.l)) : 0.5, r4(x.o / c[i - 1] - 1), i >= 200 ? +(c[i] > s200 / 200) : -1, +m.above50, r4(m.ret), r4(m.ret5), Math.min(10, n - 1 - i), ...path_].join(','));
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


export async function runDip() {
  const shList = tradable(loadUniverse(), false).map((x) => x.s), sh = new Set(shList);
  const bad = /ETF|ETN| Fund|ProShares|Direxion|GraniteShares|iShares|SPDR|Vanguard|Invesco|Warrant| Units?$| Rights?$|Preferred|\b[23]X\b|Acquisition Corp/i;
  const all = [...(await assets('active')), ...(await assets('inactive'))];
  const syms = [...new Set([...all.filter((x) => /^[A-Z]{1,5}$/.test(x.symbol) && !bad.test(x.name || '') && x.exchange !== 'OTC').map((x) => x.symbol), ...shList])];
  const dq = { timeframe: '1Day', start: '2017-07-01T00:00:00Z', end: '2026-12-25T00:00:00Z' };
  const spyBars = (await bars(['SPY'], { ...dq, adjustment: 'all' })).SPY, spy = {};
  for (let i = 50; i < spyBars.length; i++) {
    const avg = spyBars.slice(i - 49, i + 1).reduce((t, x) => t + x.c, 0) / 50;
    spy[spyBars[i].t.slice(0, 10)] = { above50: spyBars[i].c > avg, ret: spyBars[i].c / spyBars[i - 1].c - 1, ret5: spyBars[i].c / spyBars[i - 5].c - 1 };
  }
  const groups = []; for (let i = 0; i < syms.length; i += 50) groups.push(syms.slice(i, i + 50));
  const rows = []; let done = 0;
  await pool(5, groups, async (g) => {
    const [by, rawBy] = await Promise.all([bars(g, { ...dq, adjustment: 'all' }), bars(g, { ...dq, adjustment: 'raw' })]);
    for (const [s, a] of Object.entries(by)) scan(a, new Map((rawBy[s] || []).map((x) => [x.t.slice(0, 10), x.c])), spy, s, sh.has(s), rows);
    if (++done % 50 === 0) log(`dip ${done}/${groups.length} rows ${rows.length}`);
  });
  publish({ 'dip.csv.gz': zlib.gzipSync([HEAD, ...rows].join('\n')), 'base.json': JSON.stringify({ base, spy }) });
  log(`dip done rows ${rows.length}`);
}
