// Evening report: each stock once, and why a signal that passed did not become a recommendation.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { oncePerStock, notIssuedWhy, usdOf } from '../engine/analyst.js';
const S = (sym, setup, firedAt, accepted, r = -1, notIssued) => ({ day: '2026-12-29', sym, setup, firedAt, accepted, sim: { r }, plan: { entry: 100, R: 1, spread: 0 }, ...(notIssued ? { notIssued } : {}) });
const L = [S('MP', 'VWAP', 1, false), S('MP', 'EMAX', 2, true), S('AMSC', 'FLAG', 3, false), S('AMSC', 'EMA', 3, false), S('CYPH', 'EMAX', 4, true, 2, { why: 'busy', by: 'CRML' })];
const o = oncePerStock(L);
assert.deepEqual(o.map((s) => `${s.sym} ${s.setup}`).sort(), ['AMSC FLAG', 'CYPH EMAX', 'MP EMAX']);
assert.equal(usdOf(o).usd, -12 - 12 + 18);
assert.equal(notIssuedWhy(L[4]), 'كانت صفقة CRML مفتوحة');
assert.equal(notIssuedWhy(L[1]), null); assert.equal(notIssuedWhy(L[0]), null);
const main = fs.readFileSync(new URL('../engine/main.js', import.meta.url), 'utf8');
assert.equal((main.match(/notIssued/g) || []).length, 1); // written once, never read by the engine
console.log('report checks passed');
