// Research (28 Dec): daily bars of the index funds, to test buying the whole market after a panic day.
import zlib from 'node:zlib';
import fs from 'node:fs';
import { get } from './tickfeat.js';
import { file } from './store.js';
export async function runEtf() {
  const out = {};
  for (const s of ['SPY', 'QQQ', 'SPUS', 'HLAL']) {
    const a = []; let token;
    do { const r = await get(`/v2/stocks/${s}/bars`, { timeframe: '1Day', start: '2017-10-01T00:00:00Z', end: '2026-12-25T00:00:00Z', adjustment: 'all', feed: 'sip', limit: '10000', ...(token ? { page_token: token } : {}) }); a.push(...(r.bars || [])); token = r.next_page_token; } while (token);
    out[s] = a.map((x) => [x.t.slice(0, 10), x.o, x.h, x.l, x.c, x.v]);
  }
  fs.mkdirSync(file('ps'), { recursive: true });
  fs.writeFileSync(file('ps/etf.json.gz'), zlib.gzipSync(JSON.stringify(out)));
}
