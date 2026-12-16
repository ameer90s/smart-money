// The app state must keep `counted`, so monitoring-only recommendations (counted: false) are not counted as recommendations in the app.
import { compactRec } from '../engine/compactrec.js';
let fail = 0;
const t = (cond, msg) => { if (cond) console.log('PASS', msg); else { fail++; console.log('FAIL', msg); } };
const base = { id: 'd-TLS-ORB15', day: '2026-12-14', sym: 'TLS', status: 'closed', result: { net: -33.04, r: -1.01 }, snapshot: { a: 1 } };
t(compactRec({ ...base, counted: false }).counted === false, 'a monitoring-only recommendation stays counted: false');
t(compactRec({ ...base, counted: true }).counted === true, 'a counted recommendation stays counted: true');
t(compactRec(base).counted === true, 'an old record without the flag counts (same rule as the engine)');
t(compactRec({ ...base, counted: false }).result.net === -33.04, 'the result is kept');
console.log(fail ? `${fail} FAILED` : 'compactrec checks passed');
process.exit(fail ? 1 : 0);
