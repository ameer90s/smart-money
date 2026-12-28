// Research (28 Dec): parameter search over entry types on 4 years. Fetches universe minute bars to disk,
// then psearch/search.c does the work. Selection on 2023-2025, 2026 is only used to judge.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { get } from './tickfeat.js';
import { loadUniverse, tradable } from './universe.js';
import { isoNy } from './clock.js';
import { file } from './store.js';
import { log, warn } from './log.js';

const DIR = '/tmp/psdays';
async function bars(symbols, q) {
  const by = {}; let token;
  do {
    const r = await get('/v2/stocks/bars', { symbols: symbols.join(','), feed: 'sip', limit: '10000', adjustment: 'raw', sort: 'asc', ...q, ...(token ? { page_token: token } : {}) });
    for (const [s, a] of Object.entries(r.bars || {})) (by[s] = by[s] || []).push(...a);
    token = r.next_page_token;
  } while (token);
  return by;
}
const stop = () => Date.now() > Date.parse('2026-12-28T13:00:00Z'); // never compete with the live session

export async function runSearch() {
  const syms = tradable(loadUniverse(), false).map((x) => x.s);
  const daily = {};
  for (let i = 0; i < syms.length; i += 100) Object.assign(daily, await bars([...syms.slice(i, i + 100)], { timeframe: '1Day', start: '2022-10-01T00:00:00Z', end: '2026-12-25T00:00:00Z' }));
  const spy = (await bars(['SPY'], { timeframe: '1Day', start: '2022-10-01T00:00:00Z', end: '2026-12-25T00:00:00Z' })).SPY;
  const days = spy.map((x) => x.t.slice(0, 10)).filter((d) => d >= '2023-01-03');
  const spyPrev = Object.fromEntries(spy.map((x, i) => [x.t.slice(0, 10), i ? spy[i - 1].c : x.o]));
  log(`psearch: ${syms.length} symbols, ${days.length} days, daily for ${Object.keys(daily).length}`);
  // prior-day facts per symbol and day (nothing from the day itself)
  const info = {};
  for (const [s, a] of Object.entries(daily)) {
    for (let i = 21; i < a.length; i++) {
      const p = a.slice(i - 20, i), y = a[i - 1], d = a[i].t.slice(0, 10);
      let usd = 0, sh = 0, tr = 0, cl = 0;
      for (let k = 0; k < 20; k++) { usd += p[k].c * p[k].v; sh += p[k].v; cl += p[k].c; }
      for (let k = i - 14; k < i; k++) tr += Math.max(a[k].h - a[k].l, Math.abs(a[k].h - a[k - 1].c), Math.abs(a[k].l - a[k - 1].c));
      if (y.c < 5 || usd / 20 < 1e7) continue;
      (info[d] = info[d] || []).push([syms.indexOf(s), s, y.c, y.h, y.l, sh / 20, (tr / 14 / y.c) * 100, cl / 20, (y.c / a[i - 6].c - 1) * 100]);
    }
  }
  fs.mkdirSync(DIR, { recursive: true });
  let k = 0, done = 0, bad = 0;
  const worker = async () => {
    while (k < days.length && !stop()) {
      const d = days[k++], list = info[d] || [], base = Date.parse(isoNy(d, '09:30'));
      try {
        const q = { timeframe: '1Min', start: isoNy(d, '09:30'), end: isoNy(d, '15:59') };
        const by = await bars(['SPY'], q);
        for (let j = 0; j < list.length; j += 40) Object.assign(by, await bars(list.slice(j, j + 40).map((x) => x[1]), q));
        const rows = (a) => {
          const f = new Float32Array(a.length * 6); let n = 0;
          for (const x of a) { const m = Math.round((Date.parse(x.t) - base) / 60000); if (m < 0 || m > 389) continue; f.set([m, x.o, x.h, x.l, x.c, x.v], n * 6); n++; }
          return [n, Buffer.from(f.buffer, 0, n * 24)];
        };
        const parts = [null]; let ns = 0;
        const [sn, sb] = rows(by.SPY || []);
        const h = Buffer.alloc(8); h.writeInt32LE(sn, 0); h.writeFloatLE(spyPrev[d], 4); parts.push(h, sb);
        for (const [idx, s, pdc, pdh, pdl, adv, atr, sma, chg5] of list) {
          const a = by[s]; if (!a || a.length < 30 || Math.abs(a[0].o / pdc - 1) > 0.4) continue;
          const [n, buf] = rows(a); if (n < 30) continue;
          const hh = Buffer.alloc(36); hh.writeInt32LE(idx, 0); hh.writeInt32LE(n, 4);
          [pdc, pdh, pdl, adv, atr, sma, chg5].forEach((v, i) => hh.writeFloatLE(v, 8 + i * 4));
          parts.push(hh, buf); ns++;
        }
        const top = Buffer.alloc(8); top.writeInt32LE(1, 0); top.writeInt32LE(ns, 4); parts[0] = top;
        fs.writeFileSync(`${DIR}/${d}.bin`, Buffer.concat(parts));
        if (++done % 100 === 0) log(`psearch fetched ${done}/${days.length}`);
      } catch (e) { if (bad++ < 20) warn(`psearch ${d}`, e); }
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));
  log(`psearch fetched ${done}/${days.length} bad ${bad}`);
  const src = new URL('./psearch/search.c', import.meta.url).pathname;
  execFileSync('gcc', ['-O3', '-march=native', '-fopenmp', '-o', '/tmp/search', src, '-lm'], { stdio: 'inherit' });
  execFileSync('/tmp/search', [DIR, '/tmp/psearch.json'], { stdio: 'inherit', timeout: 200 * 60000 });
  fs.mkdirSync(file('ps'), { recursive: true });
  fs.writeFileSync(file('ps/psearch.json.gz'), zlib.gzipSync(fs.readFileSync('/tmp/psearch.json')));
  log('psearch done');
}
