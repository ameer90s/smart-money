// Research (28 Dec): daily bars (with volume) of the whole Shariah universe for the last year.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { get } from './tickfeat.js';
import { loadUniverse, tradable } from './universe.js';
import { file } from './store.js';
import { log } from './log.js';

export async function runDayStats() {
  const syms = tradable(loadUniverse(), false).map((x) => x.s), out = {};
  for (let i = 0; i < syms.length; i += 100) {
    let token;
    do {
      const r = await get('/v2/stocks/bars', { symbols: syms.slice(i, i + 100).join(','), timeframe: '1Day', start: '2025-11-01T00:00:00Z', end: '2026-12-25T00:00:00Z', feed: 'sip', limit: '10000', adjustment: 'split', sort: 'asc', ...(token ? { page_token: token } : {}) });
      for (const [s, a] of Object.entries(r.bars || {})) (out[s] = out[s] || []).push(...a.map((x) => [x.t.slice(0, 10), x.o, x.h, x.l, x.c, x.v]));
      token = r.next_page_token;
    } while (token);
  }
  fs.mkdirSync(file('ps'), { recursive: true });
  fs.writeFileSync(file('ps/daystats.json.gz'), zlib.gzipSync(JSON.stringify({ universe: syms.length, bars: out })));
  log(`daystats ${Object.keys(out).length}/${syms.length}`);
}
