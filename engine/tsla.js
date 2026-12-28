// Research (28 Dec): TSLA against the market, 5-minute (2018-2026) and 1-minute (2026) bars.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { get } from './tickfeat.js';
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

async function pull(sym, timeframe, start, end) {
  const out = []; let token; const cache = new Map();
  do {
    const r = await get(`/v2/stocks/${sym}/bars`, { timeframe, start, end, adjustment: 'split', feed: 'sip', limit: '10000', ...(token ? { page_token: token } : {}) });
    for (const x of r.bars || []) {
      if (timeframe === '1Day') { out.push([x.t.slice(0, 10), x.o, x.h, x.l, x.c, x.v].join(',')); continue; }
      const d = x.t.slice(0, 10);
      let base = cache.get(d); if (base === undefined) { base = Date.parse(isoNy(d, '09:30')); cache.set(d, base); }
      const m = Math.round((Date.parse(x.t) - base) / 60000);
      if (m >= 0 && m < 390) out.push([d, m, x.o, x.h, x.l, x.c, x.v].join(','));
    }
    token = r.next_page_token;
  } while (token);
  return out.join('\n');
}
export async function runTsla() {
  const files = {};
  for (const s of ['TSLA', 'SPY', 'QQQ']) {
    files[`${s}-d.csv.gz`] = zlib.gzipSync(await pull(s, '1Day', '2017-07-01T00:00:00Z', '2026-12-25T00:00:00Z'));
    files[`${s}-5.csv.gz`] = zlib.gzipSync(await pull(s, '5Min', '2018-01-01T00:00:00Z', '2026-12-25T00:00:00Z'));
    files[`${s}-1.csv.gz`] = zlib.gzipSync(await pull(s, '1Min', '2026-01-01T00:00:00Z', '2026-12-25T00:00:00Z'));
    log(`tsla ${s}`);
  }
  publish(files);
}
