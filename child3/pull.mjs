// Research (1 Jan): candles for the child's own memory. 2018-2025 only; 2026 stays closed.
import fs from 'node:fs'; import zlib from 'node:zlib'; import { get } from '../engine/tickfeat.js'; import { isoNy, fallbackSession } from '../engine/clock.js';
const out = process.env.DATA || 'data'; fs.mkdirSync(out, { recursive: true });
const V = JSON.parse(zlib.gunzipSync(fs.readFileSync(new URL('./vreq.json.gz', import.meta.url)))), S = V.s, req = V.r.filter((r) => r[0] < '2026');
const t0 = Date.now(), B = 144, W = 4 + B * 5, parts = {}; let k = 0, bad = 0, n = 0;
async function bars(p) { const o = {}; let tk; do { const r = await get('/v2/stocks/bars', { feed: 'sip', limit: '10000', ...p, ...(tk ? { page_token: tk } : {}) }); for (const s in r.bars || {}) (o[s] = o[s] || []).push(...r.bars[s]); tk = r.next_page_token; } while (tk); return o; }
await Promise.all(Array.from({ length: 12 }, async () => { while (k < req.length) {
  const q = k++, [d, ix] = req[q], T = Date.parse(isoNy(d, '04:00')), got = {};
  try {
    for (let j = 0; j < ix.length; j += 80) Object.assign(got, await bars({ symbols: ix.slice(j, j + 80).map((i) => S[i]).join(','), timeframe: '5Min', adjustment: 'raw', start: new Date(T).toISOString(), end: new Date(T + 719 * 60000).toISOString() }));
    const bufs = [];
    for (const i of ix) { const a = got[S[i]]; if (!a) continue; let pre = 0, ref = 0; for (const x of a) if (Date.parse(x.t) < T + 330 * 60000) { pre++; ref = x.c; } if (pre < 6) continue;
      const f = new Int16Array(W).fill(-32768); f[0] = q; f[1] = i; new Float32Array(f.buffer, 4, 1)[0] = ref;
      for (const x of a) { const b = Math.round((Date.parse(x.t) - T) / 300000); if (b < 0 || b >= B) continue; [x.o, x.h, x.l, x.c].forEach((p, z) => { f[4 + b * 5 + z] = Math.max(-32000, Math.min(32000, Math.round((p / ref - 1) * 20000))); }); f[8 + b * 5] = Math.round(1500 * Math.log(x.v + 1)); }
      bufs.push(Buffer.from(f.buffer)); n++; }
    const y = d.slice(0, 4) + (d.slice(5, 7) > '06' ? 'b' : 'a'); (parts[y] = parts[y] || []).push(zlib.gzipSync(Buffer.concat(bufs)));
  } catch (e) { if (bad++ < 20) console.error(d, e.message); }
  if (q % 200 === 0) console.log(q, req.length, n, bad, Math.round((Date.now() - t0) / 1000), 's');
} }));
for (const y in parts) fs.writeFileSync(`${out}/vw-${y}.gz`, Buffer.concat(parts[y]));
fs.writeFileSync(`${out}/days.json`, JSON.stringify({ s: S, d: req.map((r) => r[0]) }));
const g = zlib.createGzip(), w = fs.createWriteStream(`${out}/daily.csv.gz`); g.pipe(w); let z = 0;
await Promise.all(Array.from({ length: 8 }, async () => { while (z < S.length) { const c = S.slice(z, z += 20), b = await bars({ symbols: c.join(','), timeframe: '1Day', adjustment: 'split', start: '2017-01-03T00:00:00Z', end: '2025-12-31T23:59:00Z' }); for (const s in b) g.write(b[s].map((x) => [s, x.t.slice(0, 10), x.o, x.h, x.l, x.c, x.v].join(',')).join('\n') + '\n'); } }));
g.end(); await new Promise((r) => w.on('finish', r));
for (const s of ['SPY', 'QQQ']) { const L = []; for (let y = 2017; y < 2026; y++) { const b = (await bars({ symbols: s, timeframe: '5Min', adjustment: 'split', start: `${y}-01-01T00:00:00Z`, end: `${y}-12-31T23:59:00Z` }))[s] || []; for (const x of b) { const t = Date.parse(x.t), ny = new Date(t).toLocaleString('sv-SE', { timeZone: 'America/New_York' }), q = (+ny.slice(11, 13) - 4) * 12 + Math.floor(+ny.slice(14, 16) / 5); if (q >= 0 && q < 144) L.push([ny.slice(0, 10), q, x.o, x.h, x.l, x.c, x.v].join(',')); } } fs.writeFileSync(`${out}/${s}.csv.gz`, zlib.gzipSync(L.join('\n') + '\n')); console.log(s, L.length); }
console.log('done', n, 'bad', bad, Math.round((Date.now() - t0) / 1000), 's');
