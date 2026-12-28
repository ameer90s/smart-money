// Research (28 Dec): how does the market itself behave, year by year, 2018-2026? Facts to build a rule on.
// Only aggregates are written. Universe: every US stock (active and delisted) liquid at that time; shariah list kept apart.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { get } from './tickfeat.js';
import { loadUniverse, tradable } from './universe.js';
import { isoNy } from './clock.js';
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

function publish(files) {
  const url = execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: ENV.dataDir }).toString().trim();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'out-'));
  const g = (args) => execFileSync('git', ['-c', 'user.name=smart-money-bot', '-c', 'user.email=smart-money-bot@users.noreply.github.com', ...args], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
  g(['init', '-q', '-b', 'research-out']);
  for (const [name, buf] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), buf);
  g(['add', '-A']); g(['commit', '-q', '-m', 'research output [skip ci] [vercel skip]']);
  g(['push', '-q', '-f', url, 'research-out']);
}
const med = (a) => { const b = [...a].sort((x, y) => x - y), k = b.length >> 1; return b.length % 2 ? b[k] : (b[k - 1] + b[k]) / 2; };
// every oversold, volatile stock-day among all US stocks (active and delisted), with what came next
export async function runWash() {
  const sh = new Set(tradable(loadUniverse(), false).map((x) => x.s));
  const bad = /ETF|ETN| Fund|ProShares|Direxion|GraniteShares|iShares|SPDR|Vanguard|Invesco|Warrant| Units?$| Rights?$|Preferred|\b[23]X\b|Acquisition Corp/i;
  const act = await assets('active'), ina = await assets('inactive'), dead = new Set(ina.map((x) => x.symbol)); for (const x of act) dead.delete(x.symbol);
  const syms = [...new Set([...act, ...ina].filter((x) => /^[A-Z]{1,5}$/.test(x.symbol) && !bad.test(x.name || '') && x.exchange !== 'OTC').map((x) => x.symbol))];
  log(`wash symbols ${syms.length}, dead ${dead.size}`);
  const groups = []; for (let i = 0; i < syms.length; i += 50) groups.push(syms.slice(i, i + 50));
  const rows = [], days = {}; let done = 0;
  await pool(6, groups, async (g) => {
    const by = await bars(g, { timeframe: '1Day', start: '2017-10-01T00:00:00Z', end: '2026-12-25T00:00:00Z', adjustment: 'all' });
    for (const [s, a] of Object.entries(by)) {
      let up = 0, dn = 0; const n = a.length;
      for (let i = 1; i < n; i++) {
        const ch = a[i].c - a[i - 1].c; up = up * 13 / 14 + Math.max(ch, 0) / 14; dn = dn * 13 / 14 + Math.max(-ch, 0) / 14;
        if (i < 30 || a[i].c < 10) continue;
        const w = a.slice(i - 19, i + 1), adv = med(w.map((x) => x.c * x.v)); if (adv < 5e7) continue;
        const d = a[i].t.slice(0, 10), q = days[d] || (days[d] = [0, 0, 0, 0]); q[0]++; if (sh.has(s)) q[2]++;
        const rsi = up + dn ? 100 * up / (up + dn) : 50, adr = med(w.map((x) => (x.h - x.l) / x.o));
        if (rsi < 35 && adr > 0.04) { q[1]++; if (sh.has(s)) q[3]++; }
        if (rsi >= 38 || adr <= 0.03) continue;
        const f = (k) => a[Math.min(n - 1, i + k)], nx = a[i + 1]; if (!nx) continue;
        // five-session hold from the next open with a 15% stop, gaps filled at the open; a delisted stock ends at its last price
        const st = (h, sl) => { const e = nx.o; for (let k = i + 1; k <= Math.min(n - 1, i + h); k++) { if (k > i + 1 && a[k].o <= e * (1 - sl)) return a[k].o / e - 1; if (a[k].l <= e * (1 - sl)) return -sl; } return f(h).c / e - 1; };
        const avg200 = i >= 199 ? a.slice(i - 199, i + 1).reduce((t, x) => t + x.c, 0) / 200 : NaN;
        const gapDays = (Date.parse(nx.t) - Date.parse(a[i].t)) / 864e5;
        rows.push([s, d, sh.has(s) ? 1 : 0, dead.has(s) ? 1 : 0, a[i].c, (adv / 1e6).toFixed(0), rsi.toFixed(1), adr.toFixed(4), (a[i].c / a[i - 5].c - 1).toFixed(4), (a[i].c / a[i - 20].c - 1).toFixed(4), (a[i].c / avg200 - 1).toFixed(3), (nx.o / a[i].c - 1).toFixed(5), (nx.c / a[i].c - 1).toFixed(5), (nx.c / nx.o - 1).toFixed(5), (f(5).c / nx.o - 1).toFixed(5), st(5, 0.15).toFixed(5), st(5, 0.08).toFixed(5), (f(3).c / nx.o - 1).toFixed(5), (f(10).c / nx.o - 1).toFixed(5), gapDays, i + 5 < n ? 1 : 0].join(','));
      }
    }
    if (++done % 30 === 0) log(`wash ${done}/${groups.length} rows ${rows.length}`);
  });
  publish({ 'wash.csv.gz': zlib.gzipSync(rows.join('\n')), 'days.json': Buffer.from(JSON.stringify(days)) }); log('wash done');
}

// real extended-hours prices and spreads of the stocks the rule would have picked: from the signal day's close to the next session's end
export async function runWashExt() {
  const pairs = JSON.parse(fs.readFileSync(new URL('./washpairs.json', import.meta.url), 'utf8')), rows = [], q = [];
  let k = 0;
  await pool(8, pairs, async ([s, d]) => {
    try {
      const a = Date.parse(isoNy(d, '15:30')), r = await get('/v2/stocks/bars', { symbols: s, feed: 'sip', timeframe: '15Min', start: new Date(a).toISOString(), end: new Date(a + 5.2 * 864e5).toISOString(), adjustment: 'split', limit: '10000' });
      for (const x of (r.bars || {})[s] || []) rows.push([s, d, x.t.slice(0, 16), x.o, x.h, x.l, x.c, x.v].join(','));
      if (d >= '2024') {
        const ds = [...new Set(((r.bars || {})[s] || []).map((x) => x.t.slice(0, 10)))].filter((y) => y > d && (r.bars[s].some((x) => x.t.slice(0, 10) === y && x.t.slice(11, 13) >= '15'))), nx = ds[0];
        for (const [dd, t] of [[d, '16:10'], [d, '17:00'], [d, '18:30'], [nx, '04:30'], [nx, '08:00'], [nx, '09:15'], [nx, '09:35'], [nx, '15:50']]) {
          if (!dd) continue;
          const b = Date.parse(isoNy(dd, t)), z = await get('/v2/stocks/quotes', { symbols: s, feed: 'sip', start: new Date(b).toISOString(), end: new Date(b + 120000).toISOString(), limit: '1000' });
          const v = ((z.quotes || {})[s] || []).filter((y) => y.bp > 0 && y.ap > y.bp).map((y) => (y.ap - y.bp) / y.ap * 1e4).sort((m, n) => m - n);
          if (v.length) q.push([s, d, t, v[v.length >> 1].toFixed(1), v.length].join(','));
        }
      }
    } catch (e) { warn(`ext ${s} ${d}`, e); }
    if (++k % 200 === 0) log(`ext ${k}/${pairs.length}`);
  });
  publish({ 'ext.csv.gz': zlib.gzipSync(rows.join('\n')), 'extq.csv.gz': zlib.gzipSync(q.join('\n')) }); log(`ext done ${rows.length} ${q.length}`);
}
