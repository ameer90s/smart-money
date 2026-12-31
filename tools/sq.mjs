import fs from 'node:fs';
import { alpaca } from '../engine/alpaca.js';
import { fallbackSession, nyToUtc, isoNy } from '../engine/clock.js';
import { ms } from '../engine/indicators.js';
import { entry, follow } from '../engine/squeeze.js';
const EV = JSON.parse(fs.readFileSync(new URL('./sqev.json', import.meta.url))), at = (t) => new Date(t).toISOString(), out = [];
const quote = (s, a, b) => (b <= a ? [] : alpaca.quotes(s, at(a), at(b), 'sip')), half = new Set(['2022-11-25', '2023-07-03', '2023-11-24', '2024-07-03', '2024-11-29', '2024-12-24', '2025-07-03', '2025-11-28', '2025-12-24', '2026-11-27', '2026-12-24']);
const one = async ([d, s, hi, lo]) => { const z = { hi, lo }, flat = nyToUtc(d, half.has(d) ? '13:00' : '16:00') - 300000, min = (await alpaca.bars([s], { timeframe: '1Min', start: isoNy(d, '09:30'), end: at(flat), feed: 'sip' }))[s] || [], r = { d, s, hi, lo }, x = await entry(s, d, z, min, quote);
  if (x.skip) r.skip = x.skip; else { r.x = x; r.f = await follow(s, x, z, min, flat, quote); }
  const T = nyToUtc(d, '09:31'), b = min.find((m) => ms(m.t) === T - 60000);
  if (b && b.h >= hi * 1.0005 && b.l > lo * 0.9995) { const q = (await quote(s, T, T + 20000)).find((q) => q.bp > 0 && q.ap > q.bp); if (q) { r.sp31 = +((q.ap / q.bp - 1) * 100).toFixed(3); if (q.bp >= hi && r.sp31 <= 0.5) { r.x31 = { buy: q.ap, boughtAt: ms(q.t) }; r.f31 = await follow(s, r.x31, z, min, flat, quote); } } }
  out.push(r); if (out.length % 50 === 0) console.log(out.length); };
let i = 0; const save = () => fs.writeFileSync('look.json', JSON.stringify(out)), stop = Date.now() + 34 * 60000; await Promise.all(Array.from({ length: 12 }, async () => { while (i < EV.length && Date.now() < stop) { const e = EV[i++]; try { await one(e); } catch (x) { out.push({ d: e[0], s: e[1], err: String(x.message).slice(0, 80) }); } } })); save(); console.log('done', out.length, 'of', EV.length); process.exit(0);
