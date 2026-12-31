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
      const r = await get('/v2/stocks/bars', { symbols: s, feed: 'sip', timeframe: '1Min', start: new Date(o - 330 * 60000).toISOString(), end: isoNy(d, '15:59'), limit: '10000' });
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

// five-minute bars of 300 liquid screened stocks, 2025-2026, packed: 16 floats a day (date, reference price, premarket summary) and 78 bars of o h l c in basis points of the reference and the log of the volume
export async function runFive() {
  const L = JSON.parse(fs.readFileSync(new URL('./five300.json', import.meta.url), 'utf8')), files = {}, per = 26; let k = 0;
  await pool(8, L, async (s, si) => {
    try {
      const day = {}; let token;
      do {
        const z = await get('/v2/stocks/bars', { symbols: s, feed: 'sip', timeframe: '5Min', adjustment: 'split', start: '2015-12-01T00:00:00Z', end: '2020-12-31T23:00:00Z', limit: '10000', ...(token ? { page_token: token } : {}) });
        for (const x of (z.bars || {})[s] || []) { const d = x.t.slice(0, 10); (day[d] = day[d] || []).push(x); }
        token = z.next_page_token;
      } while (token);
      const out = []; let pc = 0;
      for (const d of Object.keys(day).sort()) {
        const o = Date.parse(isoNy(d, '09:30')), B = day[d].map((x) => [Math.round((Date.parse(x.t) - o) / 60000), x]), S = B.filter((b) => b[0] >= 0 && b[0] < 390), P = B.filter((b) => b[0] >= -330 && b[0] < 0);
        if (S.length < 5) continue;
        const ref = S[0][1].o, h = new Float32Array(16), v = new Int16Array(78 * 5).fill(-32768), at = (m) => { const y = P.filter((b) => b[0] + 5 <= m); return y.length ? y[y.length - 1][1].c : 0; };
        h[0] = +d.replace(/-/g, '') - 20000000; h[1] = ref; h[2] = pc; h[3] = P.length ? Math.max(...P.map((b) => b[1].h)) : 0; h[4] = P.length ? Math.min(...P.map((b) => b[1].l)) : 0;
        h[5] = at(-90); h[6] = at(-60); h[7] = at(-30); h[8] = at(-15); h[9] = at(-5); h[10] = at(0); h[11] = P.reduce((a, b) => a + b[1].v * b[1].c, 0); h[12] = P.length;
        const bp = (p) => Math.max(-32000, Math.min(32000, Math.round((p / ref - 1) * 1e4)));
        for (const [m, x] of S) { const i = Math.floor(m / 5) * 5; v[i] = bp(x.o); v[i + 1] = bp(x.h); v[i + 2] = bp(x.l); v[i + 3] = bp(x.c); v[i + 4] = Math.round(Math.log2(x.v + 1) * 1000); }
        out.push(Buffer.from(h.buffer), Buffer.from(v.buffer)); pc = S[S.length - 1][1].c;
      }
      const f = Math.floor(si / per), body = Buffer.concat(out), head = Buffer.alloc(12); head.write(s.padEnd(8), 0, 'ascii'); head.writeInt32LE(body.length, 8); (files[f] = files[f] || []).push(head, body);
    } catch (e) { warn(`five ${s}`, e); }
    if (++k % 50 === 0) log(`five ${k}/${L.length}`);
  });
  publish(Object.fromEntries(Object.entries(files).map(([f, a]) => [`five-${f}.bin.gz`, zlib.gzipSync(Buffer.concat(a))]))); log(`five done ${k}`);
}

// every timed headline about the 300 stocks, 2025-2026 (creation time, how many stocks it names, headline)
export async function runNews() {
  const L = JSON.parse(fs.readFileSync(new URL('./five300.json', import.meta.url), 'utf8')).filter((s) => s !== 'SPY'), S = new Set(L), seen = new Map(), jobs = []; let k = 0, bad = 0;
  for (let i = 0; i < L.length; i += 15) for (let m = 0; m < 25; m++) { const a = new Date(Date.UTC(2024, 11 + m, m ? 1 : 28)), b = new Date(Date.UTC(2024, 12 + m, 1)); jobs.push([L.slice(i, i + 15), a, new Date(Math.min(b, Date.now() - 60000))]); }
  await pool(8, jobs, async ([sy, a, b]) => {
    try {
      let token;
      do {
        const z = await get('/v1beta1/news', { symbols: sy.join(','), start: a.toISOString(), end: b.toISOString(), limit: '50', sort: 'asc', include_content: 'false', ...(token ? { page_token: token } : {}) });
        for (const x of z.news || []) if (!seen.has(x.id)) seen.set(x.id, [Math.round(Date.parse(x.created_at) / 1000), Math.round(Date.parse(x.updated_at) / 1000), (x.symbols || []).length, (x.symbols || []).filter((s) => S.has(s)).join(' '), x.source, x.headline]);
        token = z.next_page_token;
      } while (token);
    } catch (e) { bad++; warn(`news ${sy[0]} ${a.toISOString()}`, e); }
    if (++k % 25 === 0) log(`news ${k}/${jobs.length} ${seen.size}`);
  });
  publish({ 'news.json.gz': zlib.gzipSync(JSON.stringify([...seen.values()])) }); log(`news done ${seen.size} bad ${bad}`);
}

// official company filings with their acceptance time, 2024-12 to now (8-K and 6-K, with the 8-K items), from SEC
export async function runFilings() {
  const L = JSON.parse(fs.readFileSync(new URL('./five300.json', import.meta.url), 'utf8')).filter((s) => s !== 'SPY'), H = { 'User-Agent': 'smart-money research smart-money-bot@users.noreply.github.com', Accept: 'application/json' };
  const j = async (u) => { for (let i = 0; i < 4; i++) { const r = await fetch(u, { headers: H }); if (r.ok) return r.json(); if (i === 3) throw new Error(`${r.status} ${u}`); await new Promise((q) => setTimeout(q, 2000 * (i + 1))); } };
  const T = await j('https://www.sec.gov/files/company_tickers.json'), cik = {}; for (const x of Object.values(T)) cik[x.ticker] = x.cik_str;
  const out = []; const miss = []; let k = 0;
  await pool(2, L, async (s) => {
    const id = cik[s] || cik[s.replace('.', '-')]; if (!id) { miss.push(s); return; }
    try {
      const add = (f) => { let old = '9999'; for (let i = 0; i < f.form.length; i++) { old = f.filingDate[i]; if (/^(8-K|6-K)$/.test(f.form[i]) && f.filingDate[i] >= '2024-12-28') out.push([s, f.form[i], f.acceptanceDateTime[i], f.items[i] || '', f.primaryDocDescription[i] || '']); } return old; };
      const z = await j(`https://data.sec.gov/submissions/CIK${String(id).padStart(10, '0')}.json`); let old = add(z.filings.recent);
      if (old > '2024-12-28') for (const f of z.filings.files || []) if (f.filingTo >= '2024-12-28') add(await j(`https://data.sec.gov/submissions/${f.name}`));
    } catch (e) { warn(`sec ${s}`, e); }
    await new Promise((q) => setTimeout(q, 250)); k++;
  });
  publish({ 'sec.json.gz': zlib.gzipSync(JSON.stringify(out)) }); log(`sec done ${k} rows ${out.length} missing ${miss.join(' ')}`);
}

// minute bars of the days with a 7-9 pm signal
export async function runSigMin() {
  const ev = JSON.parse(fs.readFileSync(new URL('./sigmin.json', import.meta.url), 'utf8')), out = {}; let bad = 0;
  await pool(6, ev, async ([d, s]) => {
    try {
      const o = Date.parse(isoNy(d, '09:30')), r = await get('/v2/stocks/bars', { symbols: s, feed: 'sip', timeframe: '1Min', adjustment: 'split', start: new Date(o).toISOString(), end: isoNy(d, '15:59'), limit: '10000' });
      out[d + ' ' + s] = ((r.bars || {})[s] || []).map((x) => [Math.round((Date.parse(x.t) - o) / 60000), x.o, x.h, x.l, x.c, x.v]);
    } catch (e) { bad++; warn(`min ${s} ${d}`, e); }
  });
  publish({ 'sigmin.json.gz': zlib.gzipSync(JSON.stringify(out)) }); log(`sigmin done ${Object.keys(out).length} bad ${bad}`);
}

// the days of a few real trades: minute bars from 4:00 to 20:00 and quotes at some moments
export async function runMyTrades() {
  const ev = JSON.parse(fs.readFileSync(new URL('./mytr.json', import.meta.url), 'utf8')), bars = {}, qs = {};
  for (const [d, s] of ev) {
    const o = Date.parse(isoNy(d, '09:30')), r = await get('/v2/stocks/bars', { symbols: s, feed: 'sip', timeframe: '1Min', start: new Date(o - 330 * 60000).toISOString(), end: new Date(o + 630 * 60000).toISOString(), limit: '10000' });
    bars[d + ' ' + s] = ((r.bars || {})[s] || []).map((x) => [x.t.slice(11, 16), x.o, x.h, x.l, x.c, x.v]);
    for (const hm of d === '2026-09-11' ? ['11:42', '12:30', '15:42', '16:30'] : ['14:00', '15:00', '16:00']) {
      const t = Date.parse(`${d}T${hm}:00Z`), z = await get('/v2/stocks/quotes', { symbols: s, feed: 'sip', start: new Date(t).toISOString(), end: new Date(t + 60000).toISOString(), limit: '10000' });
      const sec = {}; for (const y of (z.quotes || {})[s] || []) if (y.bp > 0 && y.ap > y.bp) sec[y.t.slice(17, 19)] = [y.bp, y.ap];
      qs[d + ' ' + s + ' ' + hm] = sec;
    }
  }
  publish({ 'mytr.json.gz': zlib.gzipSync(JSON.stringify({ bars, qs })) }); log(`mytr done ${Object.keys(bars).length}`);
}

export async function runFlow(cfg) { const { runSenses } = await import('./senses.js'); const r = await runSenses(cfg); publish(r.files || { [r.name]: r.data }); log(`flow done ${r.n} bad ${r.bad}`); }
