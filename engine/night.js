// Research (28 Dec): extended-hours 15-minute bars (04:00-20:00) plus a check of the overnight feeds.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { get } from './tickfeat.js';
import { loadCache } from './shariah.js';
import { ENV } from './config.js';
import { isoNy } from './clock.js';
import { log } from './log.js';
function publish(files) {
  const url = execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: ENV.dataDir }).toString().trim();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'out-'));
  const g = (args) => execFileSync('git', ['-c', 'user.name=smart-money-bot', '-c', 'user.email=smart-money-bot@users.noreply.github.com', ...args], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
  g(['init', '-q', '-b', 'research-out']);
  for (const [name, buf] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), buf);
  g(['add', '-A']); g(['commit', '-q', '-m', 'research output [skip ci] [vercel skip]']);
  g(['push', '-q', '-f', url, 'research-out']);
}
async function bars(symbols, q) {
  const by = {}; let token;
  try {
    do {
      const r = await get('/v2/stocks/bars', { symbols: symbols.join(','), feed: 'sip', limit: '10000', sort: 'asc', adjustment: 'all', ...q, ...(token ? { page_token: token } : {}) });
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
export async function runNight() {
  const top = ["NVDA","TSLA","AAPL","AMZN","AMD","PLTR","AVGO","MSTR","TSM","UNH","INTC","CRM","XOM","ADBE","UBER","WMT","QCOM","CRWD","JNJ","HD","NOW","AMAT","CVX","PG","TXN","MRVL","CSCO","PANW","MRK","LRCX","GE","INTU","ABBV","ACN","SNOW","NKE","IBM","ANET","DELL","SHOP","VRT","ISRG","KLAC","DHR","ETN","CEG","ADI","AMGN","CVNA","ABT","RTX","LULU","GILD","SNPS","UNP","COP","TJX","BSX","LOW","TGT","NVO","FCX","MDT","SHW","NXPI","APH","DDOG","NEM","WDAY","UPS","CDNS","SLB","IONQ","MCHP","OXY","FSLR","MDLZ","SYK","ON","HUM","TT","DAL","MDB","HCA","ADP","ZTS","MMM","CL","CSX","DHI","TEM","FTNT","VLO","TEAM","MPC","ZS","B","ADSK","EOG","ALAB","JCI","NET","AZN","HON","ROST","WM","HUBS","COR","APD","KVUE","FDX","WDC","RKLB","MRNA","PSX","DLTR","DECK","GD","EQT","LEN","DXCM","EW","MSI","EMR","EBAY","HWM","DG","ROP","EL","STX","NSC","AXON","RGTI","CTAS","CARR","RIOT","DVN","TER","FANG","ODFL","HSY","SOUN","ECL","CLS","FERG","TEL","LUV","CTSH","KMB","TSCO"];
  const files = {};
  // real spreads: best bid/ask at fixed New York times on two days of every month of 2026
  const days = []; for (let m = 1; m <= 12; m++) for (const d of ['08', '21']) days.push(`2026-${String(m).padStart(2, '0')}-${d}`);
  const times = { sip: ['04:30', '06:00', '08:00', '09:15', '10:00', '13:00', '16:15', '18:00', '19:30'], boats: ['20:30', '23:00', '02:00'] };
  const q = [];
  const jobs = []; for (const d of days) for (const [feed, l] of Object.entries(times)) for (const t of l) jobs.push([d, feed, t]);
  let k = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (k < jobs.length) {
      const [d, feed, t] = jobs[k++], a = Date.parse(isoNy(d, t));
      for (let i = 0; i < top.length; i += 50) {
        const best = {}; let token, n = 0;
        try {
          do {
            const r = await get('/v2/stocks/quotes', { symbols: top.slice(i, i + 50).join(','), feed, start: new Date(a).toISOString(), end: new Date(a + 20000).toISOString(), limit: '10000', ...(token ? { page_token: token } : {}) });
            for (const [s, x] of Object.entries(r.quotes || {})) for (const y of x) if (y.bp > 0 && y.ap > y.bp) (best[s] = best[s] || []).push((y.ap - y.bp) / y.ap * 1e4);
            token = r.next_page_token;
          } while (token && ++n < 12);
        } catch (e) { log(`quotes ${d} ${t} ${feed} ${String(e.message || e).slice(0, 80)}`); }
        for (const [s, x] of Object.entries(best)) { x.sort((p, r) => p - r); q.push([d, feed, t, s, x[x.length >> 1].toFixed(2), x.length].join(',')); }
      }
    }
  }));
  files['quotes.csv.gz'] = zlib.gzipSync(q.join('\n')); publish(files); log(`night quotes ${q.length}`);
  const rows = []; k = 0;
  await Promise.all(Array.from({ length: 5 }, async () => {
    while (k < top.length) {
      const s = top[k++]; let token;
      try {
        do {
          const r = await get('/v2/stocks/bars', { symbols: s, feed: 'boats', timeframe: '15Min', start: '2025-01-01T00:00:00Z', end: '2026-12-25T00:00:00Z', adjustment: 'all', limit: '10000', ...(token ? { page_token: token } : {}) });
          for (const x of (r.bars || {})[s] || []) rows.push([s, x.t.slice(0, 16), x.o, x.h, x.l, x.c, x.v].join(','));
          token = r.next_page_token;
        } while (token);
      } catch (e) { log(`boats ${s} ${String(e.message || e).slice(0, 80)}`); }
    }
  }));
  files['night.csv.gz'] = zlib.gzipSync(rows.join('\n')); publish(files); log(`night bars ${rows.length}`);
}
