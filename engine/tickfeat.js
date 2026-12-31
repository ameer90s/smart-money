// Research (28 Dec): real order flow around each signal of the year, from SIP trades and quotes.
// t = start of the alert minute (the buy-stop is placed then). "pre" features use only data before t,
// "trg" features only data before the first trade at or above the entry price, "aft" the 30/60 s after it.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { ENV } from './config.js';
import { file } from './store.js';
import { log, warn } from './log.js';

const H = { 'APCA-API-KEY-ID': ENV.alpacaKey, 'APCA-API-SECRET-KEY': ENV.alpacaSecret, Accept: 'application/json' };
let perMin = 180, stamps = [], calls = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function slot() {
  for (;;) { const t = Date.now(); while (stamps.length && t - stamps[0] > 60000) stamps.shift();
    if (stamps.length < perMin) { stamps.push(t); calls++; return; } await sleep(100); }
}
export async function get(path, q) {
  for (let i = 0; i < 5; i++) {
    await slot();
    try {
      const r = await fetch(`${ENV.alpacaData}${path}?${new URLSearchParams(q)}`, { headers: H, signal: AbortSignal.timeout(30000) });
      const lim = +r.headers.get('x-ratelimit-limit'); if (lim) perMin = Math.max(150, Math.min(6000, Math.floor(lim * 0.15)));
      if (r.status === 429 || r.status >= 500) { await sleep(3000 * (i + 1)); continue; }
      if (!r.ok) throw new Error(`${r.status} ${(await r.text()).slice(0, 120)}`);
      return await r.json();
    } catch (e) { if (i === 4) throw e; await sleep(1500 * (i + 1)); }
  }
  throw new Error('retries');
}
async function all(kind, sym, from, to) {
  const out = []; let token, pages = 0;
  do {
    const r = await get(`/v2/stocks/${encodeURIComponent(sym)}/${kind}`, { start: new Date(from).toISOString(), end: new Date(to).toISOString(), feed: 'sip', limit: '10000', ...(token ? { page_token: token } : {}) });
    for (const x of r[kind] || []) { x.m = Date.parse(x.t); out.push(x); }
    token = r.next_page_token; pages++;
  } while (token && pages < 6);
  return { rows: out, cut: !!token };
}
const skip = new Set(['Z', 'U', '4', 'W', 'B', '7', 'V', 'C', 'N', 'R', 'H', 'P', 'G']);
const r4 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(4));

// buy share by the quote rule (tick rule inside the spread), share of large prints, dollar volume, count
function flow(tr, a, b) {
  let buy = 0, tot = 0, bb = 0, bt = 0, n = 0, usd = 0;
  for (const x of tr) { if (x.m < a) continue; if (x.m >= b) break; if (x.side == null) continue;
    const v = x.s; tot += v; if (x.side > 0) buy += v; n++; usd += v * x.p;
    if (v * x.p >= 20000) { bt += v; if (x.side > 0) bb += v; } }
  return { buy: tot ? buy / tot : null, big: bt ? bb / bt : null, bigShare: tot ? bt / tot : null, n, usd };
}
// time-weighted bid size share and spread (bps) over [a,b)
function book(qt, a, b) {
  let w = 0, imb = 0, spr = 0, first = null, last = null;
  for (let i = 0; i < qt.length; i++) {
    const q = qt[i]; if (q.m >= b) break;
    const from = Math.max(q.m, a), to = Math.min(i + 1 < qt.length ? qt[i + 1].m : b, b);
    if (to <= from || !(q.bp > 0 && q.ap >= q.bp) || !(q.bs + q.as > 0)) continue;
    const d = to - from, mid = (q.bp + q.ap) / 2;
    w += d; imb += d * (q.bs / (q.bs + q.as)); spr += d * ((q.ap - q.bp) / mid) * 1e4;
    if (first == null) first = mid; last = mid;
  }
  return { imb: w ? imb / w : null, spr: w ? spr / w : null, drift: first ? (last / first - 1) * 1e4 : null, mid: last };
}
export function features(tr, qt, t, e) {
  let j = -1, prev = null, side = 1;
  for (const x of tr) {
    while (j + 1 < qt.length && qt[j + 1].m <= x.m) j++;
    const q = j >= 0 ? qt[j] : null;
    if (prev != null && x.p !== prev) side = x.p > prev ? 1 : -1;
    prev = x.p;
    x.side = q && q.bp > 0 && q.ap > q.bp ? (x.p >= q.ap ? 1 : x.p <= q.bp ? -1 : side) : side;
    x.ok = !(x.c || []).some((c) => skip.has(c)) && !(x.c || []).includes('I');
  }
  const f = {};
  for (const [k, s] of [['60', 60000], ['10', 10000], ['300', 240000]]) {
    const a = flow(tr, t - s, t); f[`buy${k}`] = r4(a.buy); f[`big${k}`] = r4(a.big); f[`n${k}`] = a.n; f[`usd${k}`] = Math.round(a.usd);
  }
  f.bigShare = r4(flow(tr, t - 60000, t).bigShare);
  f.accel = f.n300 ? r4(f.n60 / (f.n300 / 4)) : null;
  for (const [k, s] of [['60', 60000], ['10', 10000]]) { const b = book(qt, t - s, t); f[`imb${k}`] = r4(b.imb); f[`spr${k}`] = r4(b.spr); f[`drift${k}`] = r4(b.drift); }
  const hit = tr.find((x) => x.ok && x.m >= t && x.m < t + 60000 && x.p >= e - 1e-9);
  if (hit) {
    const g = hit.m; f.tsec = r4((g - t) / 1000);
    const a = flow(tr, g - 30000, g), b = book(qt, g - 30000, g);
    f.gbuy = r4(a.buy); f.gbig = r4(a.big); f.gimb = r4(b.imb); f.gspr = r4(b.spr); f.gdrift = r4(b.drift); f.gn = a.n;
    for (const s of [15, 30, 60]) {
      const c = flow(tr, g, g + s * 1000), d = book(qt, g, g + s * 1000);
      f[`a${s}buy`] = r4(c.buy); f[`a${s}imb`] = r4(d.imb);
      let last = null; for (const x of tr) { if (x.m >= g + s * 1000) break; if (x.ok && x.m >= g) last = x.p; }
      f[`a${s}px`] = last == null ? null : r4((last / e - 1) * 1e4);
    }
  }
  return f;
}

export async function runTickFeatures() {
  const req = JSON.parse(fs.readFileSync(new URL('./tickreq.json', import.meta.url)));
  const out = {}, started = Date.now(); let k = 0, bad = 0;
  fs.mkdirSync(file('ps'), { recursive: true });
  const save = () => fs.writeFileSync(file('ps/tickfeat.json.gz'), zlib.gzipSync(JSON.stringify(out)));
  const worker = async () => {
    while (k < req.length && Date.now() - started < 270 * 60000) {
      const [i, sym, t, e] = req[k++];
      try {
        const [tr, qt] = await Promise.all([all('trades', sym, t - 240000, t + 125000), all('quotes', sym, t - 62000, t + 125000)]);
        out[i] = features(tr.rows, qt.rows, t, e); if (tr.cut || qt.cut) out[i].cut = 1;
      } catch (err) { if (bad++ < 20) warn(`tick ${sym}`, err); }
      if (Object.keys(out).length % 500 === 0) log(`tick ${Object.keys(out).length}/${req.length} calls ${calls} perMin ${perMin} bad ${bad}`);
    }
  };
  await Promise.all(Array.from({ length: Number(process.env.TICK_WORKERS || 10) }, worker));
  save(); log(`tick done ${Object.keys(out).length}/${req.length} bad ${bad} calls ${calls}`);
}
