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
// the 12% touches second by second: trades of the touch minute, best bid and ask from a minute before to five minutes after
export async function runDip12q() {
  const ev = JSON.parse(fs.readFileSync(new URL('./ev12q.json', import.meta.url), 'utf8')), out = {};
  const all = async (kind, s, a, b) => { const r = []; let token, n = 0; do { const x = await get(`/v2/stocks/${kind}`, { symbols: s, feed: 'sip', start: new Date(a).toISOString(), end: new Date(b).toISOString(), limit: '10000', ...(token ? { page_token: token } : {}) }); r.push(...((x[kind] || {})[s] || [])); token = x.next_page_token; } while (token && ++n < 8); return r; };
  await pool(6, ev, async ([d, s, [et, e]]) => {
    try {
      const o = Date.parse(isoNy(d, '09:30')), m = o + Math.round((et - 9.5) * 60) * 60000;
      const tr = await all('trades', s, m - 60000, m + 120000), q = await all('quotes', s, m - 60000, m + 300000);
      const sec = {}; for (const y of q) { if (!(y.bp > 0 && y.ap > y.bp)) continue; const k = Math.floor((Date.parse(y.t) - m) / 1000); sec[k] = [y.bp, y.ap, y.bs, y.as]; } // the last quote of each second
      const ts = {}; for (const y of tr) { const k = Math.floor((Date.parse(y.t) - m) / 1000), z = ts[k] || (ts[k] = [Infinity, -Infinity, 0]); z[0] = Math.min(z[0], y.p); z[1] = Math.max(z[1], y.p); z[2] += y.s; }
      out[d + ' ' + s] = { m: Math.round((m - o) / 60000), e, q: Object.entries(sec).map(([k, v]) => [+k, ...v]), t: Object.entries(ts).map(([k, v]) => [+k, ...v]) };
    } catch (x) { warn(`dip12q ${s} ${d}`, x); }
  });
  publish({ 'q12.json.gz': zlib.gzipSync(JSON.stringify(out)) }); log(`dip12q done ${Object.keys(out).length}`);
}
// gap-down mornings: minute bars of the day and the bid and ask of the first quarter of an hour (light: two at a time)
export async function runGapDay() {
  const ev = JSON.parse(fs.readFileSync(new URL('./gappairs.json', import.meta.url), 'utf8')), bars = {}, qs = {};
  await pool(2, ev, async ([d, s]) => {
    try {
      const o = Date.parse(isoNy(d, '09:30')), k = d + ' ' + s;
      const r = await get('/v2/stocks/bars', { symbols: s, feed: 'sip', timeframe: '1Min', start: new Date(o - 30 * 60000).toISOString(), end: isoNy(d, '15:59'), limit: '10000' });
      bars[k] = ((r.bars || {})[s] || []).map((x) => [Math.round((Date.parse(x.t) - o) / 60000), x.o, x.h, x.l, x.c, x.v]);
      const sec = {};
      for (const [a, b] of [[-10, 5], [30, 40], [60, 70], [120, 130], [300, 310], [600, 610], [900, 910]]) { // the quote standing at these moments after the open
        const z = await get('/v2/stocks/quotes', { symbols: s, feed: 'sip', start: new Date(o + a * 1000).toISOString(), end: new Date(o + b * 1000).toISOString(), limit: '3000' });
        for (const y of (z.quotes || {})[s] || []) if (y.bp > 0 && y.ap > y.bp) sec[Math.floor((Date.parse(y.t) - o) / 1000)] = [y.bp, y.ap];
      }
      qs[k] = Object.entries(sec).map(([t, v]) => [+t, ...v]);
    } catch (e) { warn(`gap ${s} ${d}`, e); }
  });
  publish({ 'gap.json.gz': zlib.gzipSync(JSON.stringify({ bars, qs })) }); log(`gap done ${Object.keys(bars).length}`);
}

// deep limits under a recommendation: the bid and ask of every second from half a minute before the first touch to four minutes after (light: two at a time)
export async function runDeep() {
  const ev = JSON.parse(fs.readFileSync(new URL('./deepev.json', import.meta.url), 'utf8')), qs = {};
  await pool(2, ev, async ([d, s, m, L, k]) => {
    try {
      const o = Date.parse(isoNy(d, '09:30')) + m * 60000, sec = {}; let token, n = 0;
      do {
        const z = await get('/v2/stocks/quotes', { symbols: s, feed: 'sip', start: new Date(o - 30000).toISOString(), end: new Date(o + 240000).toISOString(), limit: '10000', ...(token ? { page_token: token } : {}) });
        for (const y of (z.quotes || {})[s] || []) if (y.bp > 0 && y.ap > y.bp) { const q = Math.floor((Date.parse(y.t) - o) / 1000), w = sec[q]; sec[q] = [y.bp, y.ap, Math.min(w ? w[2] : Infinity, y.ap)]; }
        token = z.next_page_token;
      } while (token && ++n < 4);
      qs[[d, s, k].join(' ')] = Object.entries(sec).map(([t, v]) => [+t, ...v]);
    } catch (e) { warn(`deep ${s} ${d}`, e); }
  });
  publish({ 'deep.json.gz': zlib.gzipSync(JSON.stringify(qs)) }); log(`deep done ${Object.keys(qs).length}`);
}
