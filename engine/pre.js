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
export async function runPre() {
  const top = ["NVDA","TSLA","AAPL","AMZN","AMD","PLTR","AVGO","MSTR","TSM","UNH","INTC","CRM","XOM","ADBE","UBER","WMT","QCOM","CRWD","JNJ","HD","NOW","AMAT","CVX","PG","TXN","MRVL","CSCO","PANW","MRK","LRCX","GE","INTU","ABBV","ACN","SNOW","NKE","IBM","ANET","DELL","SHOP","VRT","ISRG","KLAC","DHR","ETN","CEG","ADI","AMGN","CVNA","ABT","RTX","LULU","GILD","SNPS","UNP","COP","TJX","BSX","LOW","TGT","NVO","FCX","MDT","SHW","NXPI","APH","DDOG","NEM","WDAY","UPS","CDNS","SLB","IONQ","MCHP","OXY","FSLR","MDLZ","SYK","ON","HUM","TT","DAL","MDB","HCA","ADP","ZTS","MMM","CL","CSX","DHI","TEM","FTNT","VLO","TEAM","MPC","ZS","B","ADSK","EOG","ALAB","JCI","NET","AZN","HON","ROST","WM","HUBS","COR","APD","KVUE","FDX","WDC","RKLB","MRNA","PSX","DLTR","DECK","GD","EQT","LEN","DXCM","EW","MSI","EMR","EBAY","HWM","DG","ROP","EL","STX","NSC","AXON","RGTI","CTAS","CARR","RIOT","DVN","TER","FANG","ODFL","HSY","SOUN","ECL","CLS","FERG","TEL","LUV","CTSH","KMB","TSCO"];
  const probe = {};
  for (const feed of ['boats', 'overnight', 'sip']) for (const [a, b] of [['2026-12-22T01:00:00Z', '2026-12-22T09:00:00Z'], ['2025-12-16T01:00:00Z', '2025-12-16T09:00:00Z']]) {
    const k = `${feed} ${a.slice(0, 10)}`;
    try { const r = await get('/v2/stocks/bars', { symbols: 'TSLA,NVDA,UPS', timeframe: '30Min', feed, start: a, end: b, limit: '1000' }); probe[k] = Object.fromEntries(Object.entries(r.bars || {}).map(([s, x]) => [s, [x.length, x.reduce((t, y) => t + y.v, 0), x[0], x[x.length - 1]]])); } catch (e) { probe[k] = String(e.message || e).slice(0, 200); }
  }
  try { probe.live = await get('/v2/stocks/snapshots', { symbols: 'TSLA,NVDA', feed: 'sip' }); } catch (e) { probe.live = String(e.message || e).slice(0, 200); }
  log(`pre probe ${JSON.stringify(probe).slice(0, 1500)}`);
  const files = { 'probe.json': Buffer.from(JSON.stringify(probe)) }; publish(files);
  const base = new Map(); let k = 0; const rows = Array.from({ length: 5 }, () => []);
  await Promise.all(Array.from({ length: 5 }, async () => {
    while (k < top.length) {
      const i = k++, s = top[i], by = await bars([s], { timeframe: '15Min', start: '2018-10-01T00:00:00Z', end: '2023-12-31T00:00:00Z' });
      for (const x of by[s] || []) {
        const d = new Date(Date.parse(x.t) - 5 * 36e5).toISOString().slice(0, 10);
        let b = base.get(d); if (b === undefined) { b = Date.parse(isoNy(d, '04:00')); base.set(d, b); }
        const q = (Date.parse(x.t) - b) / 9e5;
        if (q >= 0 && q < 64) rows[i % 5].push([s, d, q, x.o, x.h, x.l, x.c, x.v].join(','));
      }
      if (i % 25 === 0) log(`pre ${i}`);
    }
  }));
  rows.forEach((r, i) => { files[`x15-${i}.csv.gz`] = zlib.gzipSync(r.join('\n')); });
  publish(files); log('pre done');
}
