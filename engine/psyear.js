// 27 Dec 2026 research: every ProScalper BUY on the most active Shariah stocks, three years, with its exits. Offline only; nothing live reads it.
import { alpaca } from './alpaca.js';
import { nyToUtc, addDays, isoNy, ny } from './clock.js';
import { dailyContext, stateAt } from './backtest.js';
import { volumeShare } from './indicators.js';
import { tradable } from './universe.js';
import { estSpread } from './market.js';
import { proScalperSeries } from './proscalper.js';
import { writeJSON } from './store.js';
import { log, warn } from './log.js';
const T5 = 300000, T30 = 1800000, KEEP = 30, MINV = 1500;
export async function runPsYears(universe, years) {
  const list = tradable(universe, false), syms = list.map((x) => x.s), adv = Object.fromEntries(list.map((x) => [x.s, x.adv]));
  for (const [name, from, to] of years) {
    const t0 = Date.now(), sessions = (await alpaca.calendar(from, to)).map((c) => ({ d: c.date, o: nyToUtc(c.date, c.open), f: nyToUtc(c.date, c.close) - 5 * 60000 }));
    const days = {}; let nBars = 0;
    const spyDaily = (await alpaca.bars(['SPY'], { timeframe: '1Day', start: isoNy(addDays(from, -40), '00:00'), end: isoNy(to, '20:00'), feed: 'sip' })).SPY;
    const spyBy = {}; for (const b of (await alpaca.bars(['SPY'], { timeframe: '1Min', start: isoNy(from, '04:00'), end: isoNy(to, '20:00'), feed: 'sip' })).SPY) (spyBy[b.t.slice(0, 10)] ||= []).push(b);
    for (let i = 0; i < syms.length; i += 40) {
      const part = syms.slice(i, i + 40);
      try {
        const daily = await alpaca.bars(part, { timeframe: '1Day', start: isoNy(addDays(from, -60), '00:00'), end: isoNy(to, '20:00'), feed: 'sip' });
        const all = await alpaca.bars(part, { timeframe: '5Min', start: isoNy(addDays(from, -10), '04:00'), end: isoNy(to, '20:00'), feed: 'sip', per: 40 });
        for (const s of part) {
          const raw = all[s]; if (!raw || raw.length < 500) continue; nBars += raw.length;
          for (const x of raw) x.m = Date.parse(x.t);
          const b = raw.filter((x) => x.v >= MINV); if (b.length < 300) continue;
          const b30 = []; for (const x of b) { const k = Math.floor(x.m / T30) * T30, l = b30[b30.length - 1]; if (l && l.m === k) { l.h = Math.max(l.h, x.h); l.l = Math.min(l.l, x.l); l.c = x.c; l.v += x.v; } else b30.push({ m: k, o: x.o, h: x.h, l: x.l, c: x.c, v: x.v }); }
          const S = { a: proScalperSeries(b, 'sqm'), b: proScalperSeries(b, 'vel') }, S30 = { a: proScalperSeries(b30, 'sqm'), b: proScalperSeries(b30, 'vel') };
          let p = 0, q = 0, q30 = 0;
          for (const ss of sessions) {
            while (p < raw.length && raw[p].m < ss.o) p++;
            const f = raw[p]; if (!f || f.m >= ss.o + T5 * 3) continue;
            const dc = dailyContext(daily[s], ss.d); if (!dc || !(dc.pc > 5) || !(dc.atrD > 0.5) || !(dc.avgVol > 0)) continue;
            const r5 = f.v / (dc.avgVol * volumeShare(5)); if (!(r5 > 1)) continue;
            const R = []; for (let j = p; j < raw.length && raw[j].m <= ss.f + T5; j++) R.push(raw[j]);
            // fill = open of the first real bar starting at or after t; every position is closed at the flat time
            const fill = (t) => { for (const x of R) if (x.m >= t) return x.m >= ss.f ? [ss.f, x.o] : [x.m, x.o]; const z = R[R.length - 1]; return [z.m + T5, z.c]; };
            while (q < b.length && b[q].m < ss.o) q++; while (q30 < b30.length && b30[q30].m < ss.o) q30++;
            const ev = [];
            for (const k of ['a', 'b']) {
              for (const [tf, B, Z, i0, step] of [[5, b, S[k], q, T5], [30, b30, S30[k], q30, T30]]) for (let j = i0; j < B.length && B[j].m + step <= ss.f - 25 * 60000; j++) {
                if (Z.sig[j] !== 1) continue;
                const te = B[j].m + step, en = fill(te); if (en[0] >= ss.f) continue;
                let ex = null, xx = null;
                for (let u = j + 1; u < B.length && B[u].m + step <= ss.f; u++) { if (!xx && B[u].h > B[j].h && B[u].h >= Z.up20[u - 1]) xx = fill(B[u].m + step); if (Z.sig[u] === -1) { ex = fill(B[u].m + step); break; } }
                const fl = fill(ss.f); ex ||= fl; xx = xx && xx[0] <= ex[0] ? xx : ex;
                let tr = 0; if (tf === 5) for (let u = b30.length - 1, lo = 0, hi = u; ;) { while (lo < hi) { const md = (lo + hi + 1) >> 1; if (b30[md].m + T30 <= te) lo = md; else hi = md - 1; } tr = S30[k].dir[lo]; break; }
                let mn = Infinity, mx = 0; for (const x of R) if (x.m >= en[0] && x.m < ex[0]) { mn = Math.min(mn, x.l); mx = Math.max(mx, x.h); }
                ev.push([k, tf, Math.round((en[0] - ss.o) / 60000), +en[1].toFixed(4), Math.round((ex[0] - ss.o) / 60000), +((ex[1] / en[1] - 1) * 100).toFixed(3), Math.round((xx[0] - ss.o) / 60000), +((xx[1] / en[1] - 1) * 100).toFixed(3), +((fl[1] / en[1] - 1) * 100).toFixed(3), tr, stateAt(spyBy[ss.d] || [], dailyContext(spyDaily, ss.d)?.pc, en[0], ss.o), +(estSpread(en[1], adv[s]) / en[1] * 100).toFixed(3), +((mn / en[1] - 1) * 100).toFixed(2), +((mx / en[1] - 1) * 100).toFixed(2), +((en[1] / dc.pc - 1) * 100).toFixed(2)]);
              }
            }
            (days[ss.d] ||= []).push({ s, r5: +r5.toFixed(2), g: f.c > f.o ? 1 : 0, ev });
          }
          all[s] = null;
        }
      } catch (e) { warn(`ps ${name} ${i}`, e); }
      if (i % 200 === 0) log(`ps ${name}: ${i + 40}/${syms.length}, ${nBars} bars, ${Math.round((Date.now() - t0) / 1000)}s`);
    }
    for (const d in days) { days[d].sort((a, b) => b.r5 - a.r5); days[d] = days[d].slice(0, KEEP).map((x, i) => ({ k: i + 1, ...x })); }
    writeJSON(`ps/${name}.json`, { from, to, sessions: sessions.length, bars: nBars, min: Math.round((Date.now() - t0) / 60000), cols: ['f', 'tf', 'in', 'e', 'out', 'sell', 'xOut', 'x', 'flat', 't30', 'st', 'sp', 'mn', 'mx', 'chg'], days });
    log(`ps ${name} done`);
  }
}
