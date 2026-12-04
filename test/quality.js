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

let q = qualityOf({ regime: 'up', price: 70, closes: up, newsTimes: stories(3), t });
assert.equal(q.score, 3); assert.ok(q.ok(3)); console.log('PASS full score');
q = qualityOf({ regime: 'down', price: 70, closes: up, newsTimes: stories(5), t });
assert.equal(q.score, 2); assert.ok(!q.ok(3)); console.log('PASS down market blocks');
q = qualityOf({ regime: 'up', price: 40, closes: dn, newsTimes: stories(5), t });
assert.equal(q.score, 2); assert.ok(!q.ok(3)); console.log('PASS below daily EMA50 blocks');
q = qualityOf({ regime: 'up', price: 70, closes: up, newsTimes: stories(2), t });
assert.equal(q.score, 2); assert.ok(!q.ok(3)); console.log('PASS fewer than 3 stories blocks');
q = qualityOf({ regime: 'flat', price: 70, closes: up, newsTimes: null, t });
assert.equal(q.score, 2); assert.equal(q.unknown, 1); assert.ok(q.ok(3)); console.log('PASS unknown news does not block alone');
q = qualityOf({ regime: 'up', price: 70, closes: up, newsTimes: [t + hr, t - 30 * hr, t - hr, t - 2 * hr], t });
assert.equal(q.parts.news, 2); console.log('PASS stories counted only in the 24h before the signal');
q = qualityOf({ regime: 'up', price: 70, closes: up.slice(0, 20), newsTimes: stories(3), t });
assert.equal(q.parts.daily, null); assert.ok(q.ok(3)); console.log('PASS short history is unknown');

assert.equal(DEFAULTS.onePerStockDay, true); assert.equal(DEFAULTS.minQuality, 3); console.log('PASS config');

// Filter audit: dedup per stock/day, verdicts need n and both halves.
const mk = (day, sym, r, why, at = 1) => ({ day, sym, firedAt: at, accepted: !why, why: why ? [why] : undefined, sim: { r, mfe: r > 0 ? 1.2 : 0.3 } });
const days = Array.from({ length: 12 }, (_, i) => `2026-11-${String(10 + i).padStart(2, '0')}`);
const sig = [];
days.forEach((d, i) => { sig.push(mk(d, 'AAA', -0.4)); sig.push(mk(d, 'BBB', 0.5, 'prob')); sig.push(mk(d, 'CCC', -0.6, 'ev')); sig.push(mk(d, 'BBB', -5, 'prob', 2)); });
assert.equal(firstPerStockDay(sig).length, days.length * 3); console.log('PASS dedup keeps the first signal per stock/day');
const fa = Object.fromEntries(filterAudit(sig).map((x) => [x.rule, x]));
assert.equal(fa.prob.verdict, 'rejects'); assert.equal(fa.prob.n, 12); assert.equal(fa.ev.verdict, 'protects'); console.log('PASS verdicts');
const one = filterAudit([mk(days[0], 'ZZZ', 0.9, 'prob')]);
assert.equal(one[0].verdict, 'few'); console.log('PASS small sample is not judged');
const flip = []; days.forEach((d, i) => flip.push(mk(d, 'QQQ' + i, i < 6 ? 1 : -0.5, 'prob')));
assert.notEqual(filterAudit(flip)[0].verdict, 'rejects'); console.log('PASS winners in one half only do not count');
const sp = []; days.forEach((d) => sp.push(mk(d, 'S' + d, 0.5, 'spread')));
assert.notEqual(filterAudit(sp)[0].verdict, 'rejects'); console.log('PASS cost filters are never judged from sim R');
