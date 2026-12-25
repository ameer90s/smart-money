// Quality score, one-per-stock-per-day guard, and the deduped filter audit.
import assert from 'node:assert/strict';
import { qualityOf } from '../engine/quality.js';
import { filterAudit, firstPerStockDay } from '../engine/analyst.js';
import { Recs } from '../engine/recs.js';
import { DEFAULTS } from '../engine/config.js';

const t = Date.UTC(2026, 11, 4, 15, 0);
const up = Array.from({ length: 80 }, (_, i) => 50 + i * 0.1); // rising closes
const dn = Array.from({ length: 80 }, (_, i) => 60 - i * 0.1);
const hr = 3600e3;
const stories = (k) => Array.from({ length: k }, (_, i) => t - (i + 1) * hr);

let q = qualityOf({ regime: 'up', price: 70, closes: up, newsTimes: stories(0), t });
assert.equal(q.score, 2); assert.ok(q.ok(2)); console.log('PASS market ok + above EMA50 passes without news');
q = qualityOf({ regime: 'down', price: 70, closes: up, newsTimes: stories(5), t });
assert.equal(q.score, 1); assert.ok(!q.ok(2)); console.log('PASS down market fails the score');
q = qualityOf({ regime: 'up', price: 40, closes: dn, newsTimes: stories(5), t });
assert.equal(q.score, 1); assert.ok(!q.ok(2)); console.log('PASS below daily EMA50 blocks');
q = qualityOf({ regime: 'flat', price: 70, closes: up, newsTimes: null, t });
assert.equal(q.score, 2); assert.equal(q.unknown, 0); console.log('PASS missing news is irrelevant to the score');
q = qualityOf({ regime: 'up', price: 70, closes: up, newsTimes: [t + hr, t - 30 * hr, t - hr, t - 2 * hr], t });
assert.equal(q.parts.news, 2); console.log('PASS stories still recorded, only in the 24h before the signal');
q = qualityOf({ regime: 'up', price: 70, closes: up.slice(0, 20), newsTimes: stories(3), t });
assert.equal(q.parts.daily, null); assert.ok(q.ok(2)); console.log('PASS short history is unknown');

assert.equal(DEFAULTS.onePerStockDay, true); assert.equal(DEFAULTS.minQuality, 2); console.log('PASS config');

// Filter audit: dedup per stock/day, verdicts need n and both halves.
const mk = (day, sym, r, why, at = 1) => ({ day, sym, firedAt: at, accepted: !why, why: why ? [why] : undefined, plan: { entry: 100, R: 1, spread: 0 }, sim: { r, mfe: r > 0 ? 1.2 : 0.3 } }); // 1000$: 10 shares, 1R = 10$, fee 2$
const days = Array.from({ length: 12 }, (_, i) => `2026-11-${String(10 + i).padStart(2, '0')}`);
const sig = [];
days.forEach((d, i) => { sig.push(mk(d, 'AAA', -0.4)); sig.push(mk(d, 'BBB', 0.5, 'prob')); sig.push(mk(d, 'CCC', -0.6, 'ev')); sig.push(mk(d, 'BBB', -5, 'prob', 2)); });
assert.equal(firstPerStockDay(sig).length, days.length * 3); console.log('PASS dedup keeps the first signal per stock/day');
const fa = Object.fromEntries(filterAudit(sig).map((x) => [x.rule, x]));
assert.equal(fa.prob.verdict, 'rejects'); assert.equal(fa.prob.n, 12); assert.equal(fa.ev.verdict, 'protects'); console.log('PASS verdicts');
assert.equal(fa.prob.avgUsd, 3); assert.equal(fa.ev.avgUsd, -8); console.log('PASS filter audit is in net dollars at 1000$ (0.5R → +3$, −0.6R → −8$)');
const one = filterAudit([mk(days[0], 'ZZZ', 0.9, 'prob')]);
assert.equal(one[0].verdict, 'few'); console.log('PASS small sample is not judged');
const flip = []; days.forEach((d, i) => flip.push(mk(d, 'QQQ' + i, i < 6 ? 1 : -0.5, 'prob')));
assert.notEqual(filterAudit(flip)[0].verdict, 'rejects'); console.log('PASS winners in one half only do not count');
const sp = []; days.forEach((d) => sp.push(mk(d, 'S' + d, 0.5, 'spread')));
assert.notEqual(filterAudit(sp)[0].verdict, 'rejects'); console.log('PASS cost filters are never judged from sim R');
assert.deepEqual(DEFAULTS.downMarketOk, ['EMAX', 'ORB15']); console.log('PASS down-market allowance is limited to EMAX and ORB15');

// Frames card
import { frameAlign } from '../engine/frames.js';
import { factorAudit } from '../engine/analyst.js';
const open0 = Date.parse('2026-12-04T14:30:00Z');
const m1 = Array.from({ length: 400 }, (_, i) => ({ t: new Date(open0 + i * 60000).toISOString(), c: 20 + i * 0.01 }));
const hours = Array.from({ length: 260 }, (_, i) => ({ t: new Date(Date.UTC(2026, 9, 10) + i * 3600e3).toISOString(), c: 5 + i * 0.05 }));
let f = frameAlign({ rth: m1, hourly: hours, day: '2026-12-04' });
assert.deepEqual(f, { f5: '11', f15: '11', f1h: '11', f4h: '11' }); console.log('PASS rising series: every frame up');
f = frameAlign({ rth: m1.slice(0, 12), hourly: [], day: '2026-12-04' });
assert.equal(f.f5, '--'); assert.equal(f.f1h, '--'); console.log('PASS too few bars are marked unknown');
const fall = hours.map((h, i) => ({ ...h, c: 40 - i * 0.05 }));
f = frameAlign({ rth: m1, hourly: fall, day: '2026-12-04' });
assert.equal(f.f1h[1], '0'); console.log('PASS falling hourly history gives EMA20 below EMA50');
f = frameAlign({ rth: m1, hourly: [...hours, { t: '2026-12-04T09:00:00Z', c: 999 }], day: '2026-12-04' });
assert.deepEqual(f.f4h, '11'); console.log('PASS hourly bars of the signal day are ignored');
// 22 Dec: with today's pre-market 5m/15m closes the opening frames are known
f = frameAlign({ rth: m1.slice(0, 12), hourly: [], day: '2026-12-04', prev5: Array.from({ length: 30 }, (_, i) => 1 + i * 0.01), prev15: Array.from({ length: 30 }, (_, i) => 1 + i * 0.02) });
assert.notEqual(f.f5, '--'); assert.notEqual(f.f15, '--'); console.log('PASS opening 5m/15m frames use the pre-market');

// Factor audit
const mk2 = (day, sym, r, fl) => ({ day, sym, firedAt: 1, accepted: false, why: ['prob'], plan: { entry: 100, R: 1, spread: 0 }, sim: { r, mfe: 1 }, frames: { f5: fl, f15: '11', f1h: '11', f4h: '11' }, quality: { mkt: true, daily: true, news: 0 } });
const sg = []; days.forEach((d, i) => { sg.push(mk2(d, 'Y' + i, 0.4, '11')); sg.push(mk2(d, 'N' + i, -0.3, '01')); });
const fa2 = Object.fromEntries(factorAudit(sg).map((x) => [x.name, x]));
assert.equal(fa2['5د: السعر فوق EMA9'].verdict, 'helps'); assert.equal(fa2['5د: EMA9 فوق EMA20'], undefined); console.log('PASS factor audit: helps in both halves; constant factors skipped');

// 25 Dec 2026: the ATR condition defaults to 1.5% and can be switched off
{
  const { DEFAULTS } = await import('../engine/config.js');
  assert.equal(DEFAULTS.minAtrPct, process.env.MIN_ATR_PCT ? Number(process.env.MIN_ATR_PCT) : 1.5);
  console.log('PASS ATR condition: 5-minute ATR under 1.5% of the price is not recommended (MIN_ATR_PCT=0 turns it off)');
}
