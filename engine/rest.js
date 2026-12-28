// Research (28 Dec): the user's two ideas. (1) After a stock has already moved, is there less room left?
// (2) First 30 minutes move, then a 20-40 minute rest against the move, then it carries on.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { get } from './tickfeat.js';
import { loadUniverse, tradable } from './universe.js';
import { isoNy } from './clock.js';
import { file } from './store.js';
import { log, warn } from './log.js';

async function bars(symbols, q) {
  const by = {}; let token;
  do {
    const r = await get('/v2/stocks/bars', { symbols: symbols.join(','), feed: 'sip', limit: '10000', adjustment: 'raw', sort: 'asc', ...q, ...(token ? { page_token: token } : {}) });
    for (const [s, a] of Object.entries(r.bars || {})) (by[s] = by[s] || []).push(...a);
    token = r.next_page_token;
  } while (token);
  return by;
}
const med = (a) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };

// b: [minute,o,h,l,c]. Outcome of buying at the open of bar i (1000$): races and what is left of the day.
function after(b, i, adr) {
  const p = b[i][1], c = 20 / p + 2.5;
  let up = 0, dn = 0, race = null, race1 = null, five = null;
  const T = adr * 0.25 / 100;
  for (let j = i; j < b.length && b[j][0] < 385; j++) {
    const [, , h, l] = b[j];
    up = Math.max(up, h / p - 1); dn = Math.max(dn, 1 - l / p);
    if (race === null) { if (l <= p * (1 - T)) race = 0; else if (h >= p * (1 + T)) race = 1; }
    if (race1 === null) { if (l <= p * 0.99) race1 = 0; else if (h >= p * 1.01) race1 = 1; }
    if (five === null) { if (l <= p * (1 - (20 - c) / 1000)) five = 0; else if (h >= p * (1 + (5 + c) / 1000)) five = 1; }
  }
  const last = b[b.length - 1][4];
  return { up: up * 100, dn: dn * 100, race: race ?? 0.5, race1: race1 ?? 0.5, five: five ?? 0.5, cl: (last / p - 1) * 100, net: (last / p - 1) * 1000 - c };
}
const agg = {};
function add(key, o) {
  const g = agg[key] || (agg[key] = { n: 0 });
  g.n++; for (const [k, v] of Object.entries(o)) if (v != null && Number.isFinite(v)) { g[k] = (g[k] || 0) + v; g[`_${k}`] = (g[`_${k}`] || 0) + 1; }
}

function study(y, b, adr) {
  if (b.length < 200 || b[0][0] > 2) return;
  const open = b[0][1];
  let lo = b[0][3], hi = b[0][2];
  for (const x of b) { lo = Math.min(lo, x[3]); hi = Math.max(hi, x[2]); }
  const dayRange = ((hi - lo) / open) * 100;
  add(`${y}|day`, { range: dayRange, rel: dayRange / adr, b24: +(dayRange >= 2 && dayRange < 4), lt2: +(dayRange < 2) });
  // (1) room: first time the rise from the running low reaches k x the stock's usual range
  for (const k of [0.25, 0.5, 0.75, 1, 1.5]) {
    let low = b[0][3];
    for (let i = 1; i < b.length - 1 && b[i][0] <= 330; i++) {
      if ((b[i][2] / low - 1) * 100 >= k * adr) { add(`${y}|used|${k}`, { ...after(b, i + 1, adr), range: dayRange / adr, min: b[i][0] }); break; }
      low = Math.min(low, b[i][3]);
    }
  }
  // the same from the open in plain percent
  for (const k of [0.5, 1, 2, 3, 4]) {
    for (let i = 1; i < b.length - 1 && b[i][0] <= 330; i++) if ((b[i][2] / open - 1) * 100 >= k) { add(`${y}|open|${k}`, after(b, i + 1, adr)); break; }
  }
  const at = b.findIndex((x) => x[0] >= 90); if (at > 0) add(`${y}|clock`, after(b, at, adr));
  // (2) first 30 minutes, then the rest
  const first = b.filter((x) => x[0] < 30); if (first.length < 20) return;
  const p30 = first[first.length - 1][4], r30 = (p30 / open - 1) * 100;
  const group = r30 >= 2 ? 'up2' : r30 >= 1 ? 'up1' : r30 <= -2 ? 'dn2' : r30 <= -1 ? 'dn1' : 'flat';
  const s = group.startsWith('dn') ? -1 : 1; // for fallers everything is mirrored
  const priceAt = (m) => { let v = p30; for (const x of b) { if (x[0] >= m) break; v = x[4]; } return v; };
  const o = {};
  for (const m of [40, 50, 60, 70, 90, 150, 390]) o[`r${m}`] = (priceAt(m) / p30 - 1) * 100;
  for (let m = 35; m <= 120; m += 5) o[`path${m}`] = (priceAt(m) / p30 - 1) * 100;
  if (group !== 'flat') {
    const ext = s > 0 ? Math.max(...first.map((x) => x[2])) : Math.min(...first.map((x) => x[3]));
    const win = b.filter((x) => x[0] >= 30 && x[0] < 70);
    let worst = p30, worstAt = 30;
    for (const x of win) { const v = s > 0 ? x[3] : x[2]; if (s * (v - worst) < 0) { worst = v; worstAt = x[0]; } }
    const pull = s * (1 - worst / p30) * 100;
    const rest = b.filter((x) => x[0] >= 70);
    const beyond = (x) => (s > 0 ? x[2] > ext : x[3] < ext);
    const later = rest.some(beyond);
    o.pull = pull; o.pulled = +(pull >= 0.5); o.later = +later; o.worstAt = worstAt;
    if (pull >= 0.5) { o.pullThenNew = +later; }
    o.final = s * ((s > 0 ? hi : lo) / open - 1) * 100 / adr;
    // trade it: after the rest (10:30 / 10:40) if the price is still against the move, buy (risers) or buy the bounced faller
    if (s > 0) for (const m of [50, 60, 70]) {
      const i = b.findIndex((x) => x[0] >= m); if (i < 0) continue;
      const p = b[i][1]; if (!(p <= p30 * 0.995)) continue;
      const c = 20 / p + 2.5; let toHigh = 0, toHighNet = null;
      for (let j = i; j < b.length && b[j][0] < 385; j++) {
        if (toHighNet === null && b[j][3] <= p * 0.98) toHighNet = -20 - c;
        if (b[j][2] >= ext) { toHigh = 1; if (toHighNet === null) toHighNet = (ext / p - 1) * 1000 - c; break; }
      }
      const a = after(b, i, adr);
      add(`${y}|buy|${group}|${m}`, { toHigh, netHigh: toHighNet ?? a.net, netClose: a.net, five: a.five, gap: (ext / p - 1) * 100 });
    }
  } else {
    // baseline for the trade: same clock times on quiet starters
    for (const m of [50, 60, 70]) { const i = b.findIndex((x) => x[0] >= m); if (i < 0) continue; const a = after(b, i, adr); add(`${y}|buy|flat|${m}`, { netClose: a.net, five: a.five }); }
  }
  add(`${y}|rest|${group}`, o);
}

export async function runRest() {
  const syms = tradable(loadUniverse(), false).map((x) => x.s);
  const daily = {};
  for (let i = 0; i < syms.length; i += 100) Object.assign(daily, await bars(syms.slice(i, i + 100), { timeframe: '1Day', start: '2024-10-01T00:00:00Z', end: '2026-12-25T00:00:00Z' }));
  const info = {};
  for (const [s, a] of Object.entries(daily)) for (let i = 20; i < a.length; i++) {
    const p = a.slice(i - 20, i), d = a[i].t.slice(0, 10);
    if (d < '2025-01-01' || p[19].c < 5 || p.reduce((t, x) => t + x.c * x.v, 0) / 20 < 1e7) continue;
    (info[d] = info[d] || []).push([s, med(p.map((x) => ((x.h - x.l) / x.o) * 100)), p[19].c]);
  }
  const days = Object.keys(info).sort(); let k = 0, done = 0;
  const worker = async () => {
    while (k < days.length) {
      const d = days[k++], list = info[d], base = Date.parse(isoNy(d, '09:30'));
      try {
        for (let j = 0; j < list.length; j += 40) {
          const part = list.slice(j, j + 40), by = await bars(part.map((x) => x[0]), { timeframe: '1Min', start: isoNy(d, '09:30'), end: isoNy(d, '15:59') });
          for (const [s, adr, pdc] of part) {
            const a = by[s]; if (!a || !(adr > 0.3) || Math.abs(a[0].o / pdc - 1) > 0.4) continue;
            study(d.slice(0, 4), a.map((x) => [Math.round((Date.parse(x.t) - base) / 60000), x.o, x.h, x.l, x.c]), adr);
          }
        }
        if (++done % 100 === 0) log(`rest ${done}/${days.length}`);
      } catch (e) { warn(`rest ${d}`, e); }
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));
  fs.mkdirSync(file('ps'), { recursive: true });
  fs.writeFileSync(file('ps/rest.json.gz'), zlib.gzipSync(JSON.stringify({ days: done, agg })));
  log(`rest done ${done}/${days.length}`);
}
