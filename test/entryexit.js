// Exit arms, entry outcome, entry card and the two weekly audits (entry quality, exit methods).
import assert from 'node:assert/strict';
import { exitArms, entryOutcome } from '../engine/arms.js';
import { entryCard } from '../engine/entrycard.js';
import { entryAudit, exitArmsAudit } from '../engine/analyst.js';
let pass = 0; const t = (n, f) => { f(); pass++; console.log('PASS', n); };
const t0 = Date.parse('2026-12-04T15:00:00Z');
const bar = (i, o, h, l, c) => ({ t: new Date(t0 + i * 60000).toISOString(), o, h, l, c, v: 1000 });
const plan = { entry: 10, stop: 9, R: 1, atr5: 0.5, spread: 0.01 };
const trail = { on: true, afterR: 1, atrK: 1, minR: 0.5, maxR: 1.5 };

t('arms: a run to 3R pays every fixed target and the stop-only hold', () => {
  const b = [bar(0, 10, 10.4, 9.9, 10.3), bar(1, 10.3, 13.2, 10.2, 13.0), bar(2, 13, 13.1, 12.9, 13.0)];
  const a = exitArms(b, t0, plan, { flatMs: t0 + 99 * 60000, trail });
  assert.equal(a.f1, 1); assert.equal(a.f15, 1.5); assert.equal(a.f2, 2); assert.equal(a.f3, 3); assert.ok(a.hold > 2.9);
});
t('arms: a bar touching the stop and the target counts as the stop', () => {
  const b = [bar(0, 10, 11.2, 8.9, 10)];
  const a = exitArms(b, t0, plan, { flatMs: t0 + 99 * 60000, trail });
  assert.equal(a.f1, -1); assert.equal(a.hold, -1);
});
t('arms: trailing stop locks part of a move that then fades', () => {
  const b = [bar(0, 10, 10.3, 9.95, 10.2), bar(1, 10.2, 11.6, 10.1, 11.5), bar(2, 11.5, 11.55, 10.7, 10.8), bar(3, 10.8, 10.9, 10.6, 10.7)];
  const a = exitArms(b, t0, plan, { flatMs: t0 + 99 * 60000, trail });
  assert.ok(a.trail > 0.4 && a.trail < 1.6, `trail ${a.trail}`); assert.ok(a.trail > a.hold - 0.01 || a.hold > 0);
});
t('arms: the flat time exits at the bar open', () => {
  const b = [bar(0, 10, 10.2, 9.9, 10.1), bar(1, 10.1, 10.3, 10.0, 10.2), bar(2, 10.4, 10.5, 10.3, 10.5)];
  const a = exitArms(b, t0, plan, { flatMs: t0 + 2 * 60000, trail });
  assert.equal(a.hold, 0.4);
});
t('entry outcome classes', () => {
  assert.equal(entryOutcome({ reason: 'stop', mfe: 0.05, exitT: t0 + 4 * 60000 }, t0), 'instant');
  assert.equal(entryOutcome({ reason: 'stop', mfe: 0.6, exitT: t0 + 4 * 60000 }, t0), 'reversal');
  assert.equal(entryOutcome({ reason: 'stop', mfe: 0.05, exitT: t0 + 30 * 60000 }, t0), 'flat');
  assert.equal(entryOutcome({ reason: 'trail', mfe: 2.5, exitT: t0 + 30 * 60000 }, t0), 'ran');
  assert.equal(entryOutcome({ reason: 'time', mfe: 0.4, exitT: t0 + 90 * 60000 }, t0), 'flat');
});
t('entry card describes the signal bar', () => {
  const rth = Array.from({ length: 12 }, (_, i) => bar(i, 10 + i * 0.01, 10.05 + i * 0.01, 9.98 + i * 0.01, 10.02 + i * 0.01));
  rth.push({ ...bar(12, 10.1, 10.5, 10.08, 10.48), v: 4000 });
  const c = entryCard({ rth, a5: 0.4 }, { trigger: 10.51, stopStruct: 10.0 }, { price: 10.52, armedAt: 1000, now: 61000 });
  assert.ok(c.body >= 0.9 && c.closePos > 0.9); assert.ok(c.volX > 3.5); assert.equal(c.waitSec, 60); assert.ok(c.gapR > 0 && c.gapR < 0.1);
  assert.equal(entryCard({ rth: [], a5: 1 }, { trigger: 1, stopStruct: 0.5 }), null);
});

const days = Array.from({ length: 12 }, (_, i) => `2026-11-${String(10 + i).padStart(2, '0')}`);
const mk = (day, i, hi, out, r, arms) => ({ day, sym: `S${day}${i}`, firedAt: i, accepted: true, plan: { R: 1, entry: 100, spread: 0.01 }, entry: { body: hi ? 0.9 : 0.3, closePos: 0.5 }, entryOut: out, sim: { r, mfe: 1, arms } });
t('entry audit: a feature that cuts instant reversals in both halves protects', () => {
  const s = []; days.forEach((d) => { for (let i = 0; i < 4; i++) { s.push(mk(d, i, true, i === 0 ? 'instant' : 'ran', 0.5)); s.push(mk(d, i + 10, false, i < 3 ? 'instant' : 'ran', -0.5)); } });
  const a = entryAudit(s); const f = a.feats.find((x) => x.k === 'body');
  assert.equal(f.verdict, 'protects'); assert.ok(f.instantHi < f.instantLo); assert.equal(a.kinds.instant + a.kinds.ran, a.n);
});
t('entry audit: a flat feature is unclear and a tiny sample is not judged', () => {
  const s = []; days.forEach((d) => { for (let i = 0; i < 4; i++) { s.push(mk(d, i, true, i % 2 ? 'instant' : 'ran', 0)); s.push(mk(d, i + 10, false, i % 2 ? 'instant' : 'ran', 0)); } });
  assert.equal(entryAudit(s).feats.find((x) => x.k === 'body').verdict, 'unclear');
  assert.equal(entryAudit([]), null);
});
t('exit audit: an arm that beats the live exit in both halves is flagged, net of spread', () => {
  const s = []; days.forEach((d) => { for (let i = 0; i < 4; i++) s.push(mk(d, i, true, 'ran', 0.2, { f1: 0.05, f15: 0.1, f2: 0.1, f3: 0.1, hold: 0.9, trail: 0.2, trailWide: 0.3, trailTight: 0.1 })); });
  const x = exitArmsAudit(s); const by = Object.fromEntries(x.map((r) => [r.arm, r]));
  assert.equal(by.hold.better, true); assert.equal(by.f1.better, false); assert.equal(x[0].arm, 'hold');
  assert.ok(Math.abs(by.hold.avgR - 0.89) < 0.011, `${by.hold.avgR}`); assert.ok(Math.abs(by.live.avgR - 0.19) < 0.011);
  // dollars at 1000$: 10 shares, 1R = 10$, spread 0.1$ and fee 2$ → hold 0.9R = 6.90$, live 0.2R = −0.10$
  assert.ok(Math.abs(by.hold.avgUsd - 6.9) < 0.011, `${by.hold.avgUsd}`); assert.ok(Math.abs(by.live.avgUsd + 0.1) < 0.011, `${by.live.avgUsd}`);
});
console.log(`${pass} entry/exit checks passed`);

// ---- Pullback entry arms
import { pullbackArms } from '../engine/arms.js';
import { entryTimingAudit } from '../engine/analyst.js';
const P = { entry: 10, stop: 9, R: 1, atr5: 0.5, spread: 0.01 };
const fl = t0 + 99 * 60000;
t('pullback: price never comes back = not filled', () => {
  const b = [bar(0, 10, 10.6, 9.9 + 0.05, 10.5), bar(1, 10.5, 11.5, 10.4, 11.4)];
  const a = pullbackArms(b, t0, P, { flatMs: fl, trail });
  assert.equal(a[0.25].filled, false); assert.equal(a[0.75].filled, false);
});
t('pullback: fills at the limit, risk shrinks, a later run pays more R than the breakout entry', () => {
  const b = [bar(0, 10, 10.1, 9.74, 9.9), bar(1, 9.9, 11.2, 9.85, 11.1), bar(2, 11.1, 11.2, 11.0, 11.1)];
  const a = pullbackArms(b, t0, P, { flatMs: fl, trail });
  assert.equal(a[0.25].filled, true); assert.equal(a[0.25].R, 0.75); assert.ok(a[0.25].f15 === 1.5); assert.ok(a[0.25].r > 1);
  assert.equal(a[0.75].filled, false); // the dip only reached 9.74 (limit 9.25)
});
t('pullback: a bar reaching the limit and the stop counts as a fill then a stop', () => {
  const b = [bar(0, 10, 10.0, 8.9, 9.5)];
  const a = pullbackArms(b, t0, P, { flatMs: fl, trail });
  assert.equal(a[0.5].filled, true); assert.equal(a[0.5].r, -1);
});
t('pullback: the order expires after the window', () => {
  const b = [bar(0, 10, 10.2, 9.95, 10.1), bar(45, 10.1, 10.2, 9.5, 9.6)];
  const a = pullbackArms(b, t0, P, { flatMs: fl, trail, windowMin: 30 });
  assert.equal(a[0.5].filled, false);
});
t('timing audit: unfilled counts as 0R; better only when both halves beat the live entry', () => {
  const mk3 = (day, i, live, pb) => ({ day, sym: `Q${day}${i}`, firedAt: i, accepted: true, plan: { R: 1, entry: 100, stop: 99, spread: 0.01 }, sim: { r: live, mfe: 1, arms: { trail: live }, pb } });
  const s = [];
  // live winner 3R so the live entry still makes money in dollars after the 2$ fee (an unfilled order is 0$, a fee-paying loser is not)
  days.forEach((d) => { for (let i = 0; i < 4; i++) s.push(mk3(d, i, i === 0 ? 3 : -0.5, { 0.25: { filled: i !== 0, R: 0.75, r: i === 0 ? 0 : 0.3 }, 0.5: { filled: false }, 0.75: { filled: false } })); });
  const x = entryTimingAudit(s); const by = Object.fromEntries(x.map((r) => [r.depth, r]));
  assert.equal(by[0.5].perSignal, 0); assert.equal(by[0.5].better, false);
  assert.equal(by[0.25].missedWinners, days.length); assert.ok(by[0.25].filledPct === 0.75);
  assert.ok(by[0.25].perSignal > by[0.5].perSignal && by[0.25].perSignal < by[0.25].live + 2);
  assert.equal(entryTimingAudit([]), null);
});
console.log(`${pass} entry/exit checks passed (with pullback)`);
