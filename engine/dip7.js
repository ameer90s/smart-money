// Research (28 Dec): minute bars and real spreads of every morning drop of 5% and more in an up market.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { get } from './tickfeat.js';
import { isoNy } from './clock.js';
import { ENV } from './config.js';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { log, warn } from './log.js';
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
export async function runDip7() {
  const ev = JSON.parse(fs.readFileSync(new URL('./ev7.json', import.meta.url), 'utf8')), out = {}, sp = []; let k = 0;
  await pool(8, ev, async ([d, s, v]) => {
    try {
      const o = Date.parse(isoNy(d, '09:30')), r = await get('/v2/stocks/bars', { symbols: s, feed: 'sip', timeframe: '1Min', start: new Date(o).toISOString(), end: isoNy(d, '15:59'), limit: '10000' });
      out[d + ' ' + s] = ((r.bars || {})[s] || []).map((x) => [Math.round((Date.parse(x.t) - o) / 60000), x.o, x.h, x.l, x.c, x.v]);
      for (const p of ['7', '12']) if (v[p]) {
        const b = o + Math.round((v[p][0] - 9.5) * 60) * 60000, z = await get('/v2/stocks/quotes', { symbols: s, feed: 'sip', start: new Date(b).toISOString(), end: new Date(b + 120000).toISOString(), limit: '3000' });
        const q = ((z.quotes || {})[s] || []).filter((y) => y.bp > 0 && y.ap > y.bp).map((y) => (y.ap - y.bp) / y.ap * 1e4).sort((m, n) => m - n);
        if (q.length) sp.push([d, s, p, q[q.length >> 1].toFixed(1), q[Math.floor(q.length * .8)].toFixed(1), q.length].join(','));
      }
    } catch (e) { warn(`dip7 ${s} ${d}`, e); }
    if (++k % 300 === 0) log(`dip7 ${k}/${ev.length}`);
  });
  publish({ 'm1.json.gz': zlib.gzipSync(JSON.stringify(out)), 'sp.csv.gz': zlib.gzipSync(sp.join('\n')) }); log(`dip7 done ${Object.keys(out).length} ${sp.length}`);
}
