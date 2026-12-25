// Pro Scalper rule set (shadow) and chase-from-watch measurement.
import assert from 'node:assert/strict';
import { proScalper } from '../engine/profiles.js';
import { DEFAULTS } from '../engine/config.js';
const cfg = { ...DEFAULTS };
let n = 0; const t = (name, fn) => { fn(); n++; console.log('PASS', name); };
const plan = (o = {}) => ({ entry: 10, spread: 0.01, atr5: 0.2, sizing: { riskUsd: 12 }, targets: [{ netUsd: 10 }], ...o });
const it = (o = {}) => ({ priceAtAdd: 10, addedAt: 0, ...o });
t('config: chase is measured but no longer blocks (25 Dec calibration), the full Pro Scalper set is shadow', () => { assert.equal(cfg.chaseGate, process.env.CHASE_GATE === '1'); assert.equal(cfg.proScalperGate, false); });
t('config: spread cap is 0.2%', () => assert.equal(cfg.spreadMaxPct, 0.2));
t('clean signal passes and reports no chase', () => { const r = proScalper(cfg, { plan: plan(), it: it(), now: 120000 }); assert.equal(r.pass, true); assert.equal(r.chase.pct, 0); assert.equal(r.chase.sinceMin, 2); });
t('spread above 0.2% fails', () => assert.ok(proScalper(cfg, { plan: plan({ spread: 0.03 }), it: it(), now: 0 }).fails.includes('spread')));
t('net target under 2$ fails', () => assert.ok(proScalper(cfg, { plan: plan({ targets: [{ netUsd: 1.5 }] }), it: it(), now: 0 }).fails.includes('netUsd')));
t('net reward/risk under 0.75 fails', () => assert.ok(proScalper(cfg, { plan: plan({ targets: [{ netUsd: 8 }] }), it: it(), now: 0 }).fails.includes('netRR')));
t('chase over 0.8% fails', () => { const r = proScalper(cfg, { plan: plan({ entry: 10.1, atr5: 2 }), it: it(), now: 0 }); assert.ok(r.fails.includes('chase')); assert.equal(r.chase.pct, 1); });
t('chase over half an ATR fails even under 0.8%', () => { const r = proScalper(cfg, { plan: plan({ entry: 10.07, atr5: 0.1 }), it: it(), now: 0 }); assert.ok(r.fails.includes('chase')); });
t('no watchlist price (lab) gives no chase and no chase failure', () => { const r = proScalper(cfg, { plan: plan(), it: null, now: 0 }); assert.equal(r.chase, null); assert.ok(!r.fails.includes('chase')); });
console.log(`${n} tests`);
