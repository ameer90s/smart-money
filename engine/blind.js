// Research (31 Dec): blind test for the auction model. Stocks it never saw (active and delisted) 2020-2026, and the known list in 2016-2018.
import fs from 'node:fs'; import zlib from 'node:zlib'; import { get } from './tickfeat.js'; import { isoNy } from './clock.js'; import { ENV } from './config.js'; import { log, warn } from './log.js'; import { isCommonStock } from './universe.js';
const H = { 'APCA-API-KEY-ID': ENV.alpacaKey, 'APCA-API-SECRET-KEY': ENV.alpacaSecret };
async function assets(status) { for (const base of ['https://paper-api.alpaca.markets', 'https://api.alpaca.markets']) { const r = await fetch(`${base}/v2/assets?status=${status}&asset_class=us_equity`, { headers: H }); if (r.ok) return r.json(); } throw new Error('assets'); }
async function many(path, syms, q, key, on) {
  const got = []; let token;
  try { do { const r = await get(path, { ...q, symbols: syms.join(','), limit: '10000', ...(token ? { page_token: token } : {}) }); for (const s in r[key] || {}) got.push([s, r[key][s]]); token = r.next_page_token; } while (token); } catch (e) { if (syms.length === 1) return; const m = syms.length >> 1; await many(path, syms.slice(0, m), q, key, on); await many(path, syms.slice(m), q, key, on); return; }
  for (const [s, a] of got) on(s, a);
}
async function pool(n, items, fn) { let k = 0; await Promise.all(Array.from({ length: n }, async () => { while (k < items.length) { const i = k++; try { await fn(items[i], i); } catch (e) { warn('blind', e); } } })); }
const best = (a, cs) => { let b = null; for (const x of a || []) if (cs.includes(x.c) && x.p > 0 && (!b || (x.s || 0) > (b.s || 0))) b = x; return b; };
export async function runBlind() {
  const t0 = Date.now(), known = new Set(JSON.parse(fs.readFileSync(new URL('./known.json', import.meta.url), 'utf8')));
  const act = await assets('active'), ina = await assets('inactive'), meta = {}; const fund = /\b(ETF|ETN|FUND|TRUST|PROSHARES|DIREXION|ISHARES|SPDR|INDEX|BULL|BEAR|2X|3X|LEVERAGED|WARRANT|UNITS?|PREFERRED|NOTES?)\b/i;
  for (const a of [...ina, ...act]) if (/^[A-Z]{1,5}$/.test(a.symbol) && a.exchange !== 'OTC' && (known.has(a.symbol) || !fund.test(a.name || ''))) meta[a.symbol] = a.status === 'active' ? 1 : 0;
  const S = Object.keys(meta).sort(), G = []; for (let i = 0; i < S.length; i += 60) G.push(S.slice(i, i + 60)); log(`blind symbols ${S.length}`);
  const cal = {}, KEEP = {}; let done = 0;
  await pool(14, G, async (g) => {
    await many('/v2/stocks/bars', g, { timeframe: '1Day', start: '2016-01-04', end: '2026-12-25', feed: 'sip', adjustment: 'split' }, 'bars', (s, a) => {
      const f = (KEEP[s] = KEEP[s] || []); for (const x of a) f.push([x.t.slice(0, 10), x.o, x.h, x.l, x.c, x.v]); });
    for (const s of g) { const a = KEEP[s]; if (!a) continue; a.sort((x, y) => (x[0] < y[0] ? -1 : 1)); let ok = known.has(s); const w = [];
      for (let i = 0; i < a.length; i++) { w.push(a[i][4] * a[i][5]); if (w.length > 20) w.shift(); a[i].e = 0; if (w.length === 20) { const m = [...w].sort((x, y) => x - y), md = (m[9] + m[10]) / 2; if (md >= 1e8 && a[i][4] >= 10) { a[i].e = 1; if (!known.has(s)) ok = true; } } }
      if (!ok) delete KEEP[s]; else for (const x of a) cal[x[0]] = 1; }
    if (++done % 40 === 0) log(`blind daily ${done}/${G.length} kept ${Object.keys(KEEP).length} ${Math.round((Date.now() - t0) / 1000)}s`);
  });
  const days = Object.keys(cal).sort(), di = Object.fromEntries(days.map((d, i) => [d, i])), KS = Object.keys(KEEP).sort(), need = {}; const buf = [];
  KS.forEach((s, j) => { const kn = known.has(s), a = KEEP[s]; const f = new Float32Array(a.length * 7); let n = 0;
    a.forEach((x, i) => { if (kn && x[0] > '2018-06-30') return; f.set([j, di[x[0]], x[1], x[2], x[3], x[4], x[5]], n * 7); n++; if (x.e && i + 1 < a.length) { const d = a[i + 1][0]; if (kn ? d >= '2016-04-01' && d < '2018-04-01' : d >= '2019-12-27') (need[d] = need[d] || []).push(j); } });
    buf.push(Buffer.from(f.buffer, 0, n * 28)); });
  const req = Object.entries(need).sort((a, b) => (a[0] < b[0] ? -1 : 1)); log(`blind kept ${KS.length} days ${req.length} rows ${req.reduce((q, r) => q + r[1].length, 0)}`);
  const out = []; let c2 = 0;
  await pool(12, req, async ([d, ix]) => {
    const T = Date.parse(isoNy(d, '09:30')), F = {}; for (const j of ix) { const f = (F[KS[j]] = new Float32Array(12).fill(NaN)); f[0] = di[d]; f[1] = j; }
    const sy = ix.map((j) => KS[j]);
    for (let j = 0; j < sy.length; j += 150) { const g = sy.slice(j, j + 150);
      await Promise.all([
        many('/v2/stocks/auctions', g, { start: d, end: d, feed: 'sip' }, 'auctions', (s, a) => { for (const x of a) { const o = best(x.o, ['O']) || best(x.o, ['Q']), q = best(x.o, ['Q']), c = best(x.c, ['6']) || best(x.c, ['M']), m = best(x.c, ['M']), f = F[s]; if (!f) continue; if (o) { f[2] = o.p; f[3] = o.s || 0; } if (q) f[4] = q.p; if (c) { f[5] = c.p; f[6] = c.s || 0; } if (m) f[7] = m.p; } }),
        many('/v2/stocks/bars', g, { timeframe: '5Min', start: new Date(T - 5400000).toISOString(), end: new Date(T - 301000).toISOString(), feed: 'sip', adjustment: 'raw' }, 'bars', (s, a) => { const f = F[s]; if (!f) return; if (Number.isNaN(f[9])) f[9] = 0; for (const x of a) { f[8] = x.c; f[9] += x.v; f[10] = Math.round((Date.parse(x.t) - T) / 60000); } }),
        many('/v2/stocks/bars', g, { timeframe: '5Min', start: new Date(T + 370 * 60000).toISOString(), end: new Date(T + 374 * 60000).toISOString(), feed: 'sip', adjustment: 'raw' }, 'bars', (s, a) => { if (F[s] && a.length) F[s][11] = a[a.length - 1].c; }),
      ]); }
    for (const s of sy) out.push(Buffer.from(F[s].buffer)); if (++c2 % 300 === 0) log(`blind auctions ${c2}/${req.length} ${Math.round((Date.now() - t0) / 1000)}s`);
  });
  const files = { 'bmeta.json': Buffer.from(JSON.stringify({ days, KS, act: KS.map((s) => meta[s]), kn: KS.map((s) => (known.has(s) ? 1 : 0)) })) };
  const per = 400; for (let i = 0; i * per < buf.length; i++) files[`bday-${i}.bin.gz`] = zlib.gzipSync(Buffer.concat(buf.slice(i * per, (i + 1) * per)));
  for (let j = 0; j * 200000 < out.length; j++) files[`bauc-${j}.bin.gz`] = zlib.gzipSync(Buffer.concat(out.slice(j * 200000, (j + 1) * 200000)));
  return { files, n: out.length, bad: 0 };
}
