// EMA family only: config and the new EMA20 / EMA50 / EMAX detectors.
import assert from 'node:assert/strict';
import { DEFAULTS } from '../engine/config.js';
import { buildCtx, detect } from '../engine/setups.js';
import { Recs } from '../engine/recs.js';
let pass = 0; const t = (n, f) => { f(); pass++; console.log('PASS', n); };
const open = Date.parse('2026-12-02T14:30:00Z');
const mk = (closes, k0 = 0) => closes.map((c, i) => { const o = i ? closes[i - 1] : c; return { t: new Date(open + (k0 + i) * 60000).toISOString(), o, h: Math.max(o, c) + 0.02, l: Math.min(o, c) - 0.02, c, v: 10000 }; });
t('only EMAX, ORB15 and EMA recommend (EMA since 19 Dec); every other setup is paused; the 1-hour trend gate is on', () => {
  assert.ok(DEFAULTS.recSetups.includes('EMA') && DEFAULTS.recSetups.includes('EMAX')); // still looked for and audited
  for (const s of ['ORB5', 'VWAP', 'FLAG', 'DIP', 'PMH', 'PDH', 'EMA20', 'EMA50']) assert.ok(DEFAULTS.pausedSetups.includes(s), s);
  for (const s of ['EMAX', 'ORB15', 'EMA']) assert.ok(!DEFAULTS.pausedSetups.includes(s), s);
  assert.equal(DEFAULTS.frameGate1h, true);
  assert.equal(DEFAULTS.fixedR.EMA, undefined); assert.equal(DEFAULTS.trail.on, true);
});
t('guard blocks paused setups and lets EMAX, ORB15 and EMA through', () => {
  const r = new Recs({ cfg: { ...DEFAULTS }, day: '2026-12-02', onEvent: () => {} }); r.col.flush = () => {};
  const g = (ty) => r.guard('ZZ', { recFrom: '00:00', recTo: '23:59' }, ty, null);
  assert.ok(g('VWAP').includes('paused')); assert.ok(!g('EMA').includes('paused')); assert.ok(!g('EMAX').includes('paused')); assert.ok(!g('ORB15').includes('paused'));
});
t('EMA family detectors run on a rising series and produce valid plans', () => {
  // steady up-trend with a sharp push, then a shallow pullback toward the averages and a green bar
  const c = []; let p = 20;
  for (let i = 0; i < 60; i++) { p += i < 40 ? 0.05 : i < 50 ? 0.25 : -0.12; c.push(+p.toFixed(3)); }
  c.push(+(p + 0.2).toFixed(3));
  const ctx = buildCtx(mk(c), open, { atrD: 1 });
  const out = detect(ctx);
  for (const s of out) { assert.ok(s.trigger > s.stopStruct); assert.ok(s.label); }
  assert.ok(Array.isArray(ctx.e50) && ctx.e50.length === ctx.rth.length);
});
t('EMAX fires on a fresh 9/20 cross above VWAP, not on a flat series', () => {
  const flat = mk(Array(60).fill(20)); assert.ok(!detect(buildCtx(flat, open, { atrD: 1 })).some((s) => s.type === 'EMAX'));
  const c = []; let p = 20;
  for (let i = 0; i < 60; i++) { p += i < 35 ? -0.04 : 0.09; c.push(+p.toFixed(3)); }
  const types = [];
  for (let n = 40; n <= 60; n++) for (const s of detect(buildCtx(mk(c.slice(0, n)), open, { atrD: 1 }))) types.push(s.type);
  assert.ok(types.includes('EMAX'), `types: ${[...new Set(types)].join()}`);
});
t('EMAX is not offered when the trigger is more than 1 ATR above VWAP', () => {
  const c = []; let p = 20;
  for (let i = 0; i < 60; i++) { p += i < 35 ? -0.04 : 0.09; c.push(+p.toFixed(3)); }
  let near = 0, far = 0;
  for (let n = 40; n <= 60; n++) for (const s of detect(buildCtx(mk(c.slice(0, n)), open, { atrD: 1 }))) if (s.type === 'EMAX') { s.ext <= 1 ? near++ : far++; }
  assert.equal(far, 0, 'every offered EMAX is within 1 ATR of VWAP'); assert.ok(near > 0);
});
console.log(`${pass} tests`);
