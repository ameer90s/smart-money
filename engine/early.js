// Research (28 Dec): "buy before the signal" without hindsight. Every stock that comes near its 15-minute
// opening high is bought (whether or not it later breaks it), next to the usual buy-stop at the breakout.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { get } from './tickfeat.js';
import { alpaca } from './alpaca.js';
import { loadUniverse, tradable } from './universe.js';
import { isoNy, addDays } from './clock.js';
import { file } from './store.js';
import { log, warn } from './log.js';

const round = (v) => +v.toFixed(2);
// rows: [minute, o, h, l, c, v]. Returns net $ on 1000$ for a $5 target and dollar stops 10/20/40/none.
export function outcomes(b, i, p, viaStop) {
  const c = (1000 / p) * 0.02 + 2.5, tp = p * (1 + (5 + c) / 1000);
  return [10, 20, 40, 0].map((S) => {
    const sl = S ? p * (1 - (S - c) / 1000) : 0;
    for (let j = i; j < b.length; j++) {
      const [m, o, h, l, cl] = b[j];
      if (m >= 385) return round((o / p - 1) * 1000 - c);
      if (S) { if (j > i && o <= sl) return round((o / p - 1) * 1000 - c);
        if ((j === i && viaStop ? cl : l) <= sl) return -S; }
      if (h >= tp) return 5;
    }
    return round((b[b.length - 1][4] / p - 1) * 1000 - c);
  });
}
export function scanDay(b, pdc) {
  let H = 0, pv = 0, vol = 0, usd = 0, i = 0;
  const add = (x) => { pv += ((x[2] + x[3] + x[4]) / 3) * x[5]; vol += x[5]; usd += x[4] * x[5]; };
  for (; i < b.length && b[i][0] < 15; i++) { H = Math.max(H, b[i][2]); add(b[i]); }
  if (!H || i === 0) return [];
  const out = [], seen = {};
  for (; i < b.length && b[i][0] <= 120; i++) {
    const prev = b[i - 1], [m, o, h] = b[i];
    const vwap = vol ? pv / vol : 0;
    const good = m >= 15 && vol && usd >= 3e6 && prev[4] >= 5 && prev[4] > vwap && prev[4] >= pdc * 1.02;
    if (good) {
      for (const [k, near] of [['n5', 0.005], ['n10', 0.01]]) {
        if (!seen[k] && prev[4] >= H * (1 - near) && prev[4] < H) { seen[k] = 1; out.push([k, m, o, ...outcomes(b, i, o, false)]); }
      }
    }
    if (h >= H) { // first break of the opening high ends the day for both ways
      if (good) { const p = Math.max(H, o); out.push(['brk', m, round(p), ...outcomes(b, i, p, o < H)]); }
      for (const r of out) r.push(1);
      return out;
    }
    add(b[i]);
  }
  for (const r of out) r.push(0);
  return out;
}

export async function runEarly() {
  const days = JSON.parse(fs.readFileSync(new URL('./earlydays.json', import.meta.url)));
  const syms = tradable(loadUniverse(), false).map((x) => x.s);
  log(`early: ${syms.length} symbols, ${days.length} days`);
  const daily = await alpaca.bars(syms, { timeframe: '1Day', start: isoNy(addDays(days[0], -10), '00:00'), end: isoNy(days[days.length - 1], '20:00'), feed: 'sip' });
  const rows = []; let k = 0, bad = 0, done = 0; const started = Date.now();
  const save = () => fs.writeFileSync(file('ps/early.json.gz'), zlib.gzipSync(JSON.stringify(rows)));
  fs.mkdirSync(file('ps'), { recursive: true });
  const worker = async () => {
    while (k < days.length && Date.now() - started < 150 * 60000) {
      const day = days[k++], base = Date.parse(isoNy(day, '09:30'));
      try {
        for (let j = 0; j < syms.length; j += 50) {
          const part = syms.slice(j, j + 50), by = {}; let token;
          do {
            const r = await get('/v2/stocks/bars', { symbols: part.join(','), timeframe: '1Min', start: isoNy(day, '09:30'), end: isoNy(day, '15:59'), feed: 'sip', limit: '10000', adjustment: 'raw', sort: 'asc', ...(token ? { page_token: token } : {}) });
            for (const [s, a] of Object.entries(r.bars || {})) (by[s] = by[s] || []).push(...a);
            token = r.next_page_token;
          } while (token);
          for (const [s, a] of Object.entries(by)) {
            const prior = (daily[s] || []).filter((x) => x.t.slice(0, 10) < day).pop();
            if (!prior) continue;
            // daily bars are split-adjusted, minute bars raw: skip a day whose open is far from the adjusted close
            if (Math.abs(a[0].o / prior.c - 1) > 0.4) continue;
            const b = a.map((x) => [Math.round((Date.parse(x.t) - base) / 60000), x.o, x.h, x.l, x.c, x.v]);
            for (const r of scanDay(b, prior.c)) rows.push([day, s, ...r]);
          }
        }
        if (++done % 25 === 0) { log(`early ${done}/${days.length} rows ${rows.length}`); save(); }
      } catch (e) { if (bad++ < 20) warn(`early ${day}`, e); }
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  save(); log(`early done ${done}/${days.length} rows ${rows.length} bad ${bad}`);
}
