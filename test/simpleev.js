import assert from 'node:assert/strict';
import { simpleEv } from '../engine/simpleev.js';
let n = 0; const t = (name, fn) => { fn(); n++; console.log('PASS', name); };
t('known setup gives a finite number', () => assert.ok(Number.isFinite(simpleEv({ setup: 'EMAX', minAfterOpen: 60, ext: 0.3, chg: 2 }))));
t('unknown setup gives null', () => assert.equal(simpleEv({ setup: 'NOPE' }), null));
t('same day change: later and farther from VWAP scores lower', () => assert.ok(simpleEv({ setup: 'EMAX', minAfterOpen: 200, ext: 1.5, chg: 2 }) < simpleEv({ setup: 'EMAX', minAfterOpen: 60, ext: 0.3, chg: 2 })));
t('missing features still give a value', () => assert.ok(Number.isFinite(simpleEv({ setup: 'VWAP' }))));
console.log(`${n} tests`);
