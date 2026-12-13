// Impure-income screen: interest income / revenue from XBRL facts (annual 10-K values only, same fiscal year).
import { impureFromFacts } from '../tools/impure.mjs';
let fail = 0;
const t = (cond, msg) => { if (cond) console.log('PASS', msg); else { fail++; console.log('FAIL', msg); } };
const fy = (end, val, extra = {}) => ({ start: `${+end.slice(0, 4) - 1}-${end.slice(5)}`, end, val, form: '10-K', filed: `${+end.slice(0, 4)}-12-01`, ...extra });
const mk = (rev, int, tag = 'InvestmentIncomeInterest') => ({ 'us-gaap': { Revenues: { units: { USD: rev } }, ...(int ? { [tag]: { units: { USD: int } } } : {}) } });

let r = impureFromFacts(mk([fy('2025-12-31', 1000)], [fy('2025-12-31', 20)]));
t(r.st === 'ok' && r.ratio === 0.02, 'interest 2% of revenue is ok');
r = impureFromFacts(mk([fy('2025-12-31', 1000)], [fy('2025-12-31', 60)]));
t(r.st === 'over' && r.ratio === 0.06, 'interest 6% of revenue is over the 5% limit');
r = impureFromFacts(mk([fy('2024-12-31', 900), fy('2025-12-31', 1000)], [fy('2024-12-31', 90), fy('2025-12-31', 10)]));
t(r.ratio === 0.01 && r.end === '2025-12-31', 'uses the latest fiscal year, not an older one');
r = impureFromFacts(mk([fy('2025-12-31', 1000)], [{ ...fy('2025-12-31', 500), form: '10-Q' }]));
t(r.st === 'notag', 'a 10-Q value is ignored');
r = impureFromFacts(mk([fy('2025-12-31', 1000)], [{ start: '2025-09-30', end: '2025-12-31', val: 500, form: '10-K', filed: '2026-02-01' }]));
t(r.st === 'notag', 'a quarterly period (not 350-380 days) is ignored');
r = impureFromFacts(mk([fy('2025-12-31', 1000)], [fy('2024-12-31', 500)]));
t(r.st === 'notag', 'interest from a different year is not matched to this revenue');
r = impureFromFacts({ 'us-gaap': {} });
t(r.st === 'norev', 'no revenue tag gives norev');
r = impureFromFacts(mk([fy('2025-12-31', 1000)], [fy('2025-12-31', 20, { filed: '2026-02-01' }), fy('2025-12-31', 25, { filed: '2026-03-01' })]));
t(r.ratio === 0.025, 'a restated value (later filing) wins');
console.log(fail ? `${fail} FAILED` : 'impure screen checks passed');
process.exit(fail ? 1 : 0);
