// Research (28 Dec): daily bars for every shariah-ok stock, 30-minute session bars for the 150 most traded.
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
export async function runSr4() {
  const ok = Object.entries(loadCache()).filter(([s, r]) => r.st === 'ok' && /^[A-Z]{1,5}$/.test(s)).map(([s]) => s);
  log(`sr4 halal ${ok.length}`);
  const daily = [], liq = [];
  for (let i = 0; i < ok.length; i += 50) {
    const by = await bars(ok.slice(i, i + 50), { timeframe: '1Day', start: '2018-01-01T00:00:00Z', end: '2026-12-25T00:00:00Z' });
    for (const [s, a] of Object.entries(by)) {
      for (const x of a) daily.push([s, x.t.slice(0, 10), x.o, x.h, x.l, x.c, x.v].join(','));
      // liquidity measured on 2024-2025 only, so the pick does not look at 2026
      const dv = a.filter((x) => x.t >= '2024' && x.t < '2026').map((x) => x.c * x.v).sort((p, q) => p - q);
      if (dv.length > 250) liq.push([s, dv[dv.length >> 1]]);
    }
  }
  const top = liq.sort((p, q) => q[1] - p[1]).slice(0, 150).map((x) => x[0]);
  if (!top.includes('TSLA')) top.push('TSLA');
  const files = { 'daily.csv.gz': zlib.gzipSync(daily.join('\n')), 'top.json': Buffer.from(JSON.stringify(top)) };
  const base = new Map();
  for (let i = 0, part = 0; i < top.length; i += 30, part++) {
    const rows = [];
    for (const s of top.slice(i, i + 30)) {
      const by = await bars([s], { timeframe: '30Min', start: '2019-01-01T00:00:00Z', end: '2026-12-25T00:00:00Z' });
      for (const x of by[s] || []) {
        const d = x.t.slice(0, 10);
        let b = base.get(d); if (b === undefined) { b = Date.parse(isoNy(d, '09:30')); base.set(d, b); }
        const k = (Date.parse(x.t) - b) / 18e5;
        if (k >= 0 && k < 13) rows.push([s, d, k, x.o, x.h, x.l, x.c].join(','));
      }
    }
    files[`m30-${part}.csv.gz`] = zlib.gzipSync(rows.join('\n'));
    log(`sr4 part ${part} rows ${rows.length}`);
  }
  publish(files);
}
