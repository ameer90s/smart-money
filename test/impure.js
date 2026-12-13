// Impure-income screen: interest income / revenue from the latest 10-K as-reported income statement.
import { impureFromReported } from '../tools/impure.mjs';
let fail = 0;
const t = (cond, msg) => { if (cond) console.log('PASS', msg); else { fail++; console.log('FAIL', msg); } };
const rep = (end, ic, form = '10-K') => ({ form, endDate: `${end} 00:00:00`, report: { ic } });
const row = (concept, value) => ({ concept, value, label: concept });

let r = impureFromReported([rep('2026-01-25', [row('us-gaap_Revenues', 215938e6), row('us-gaap_InvestmentIncomeInterest', 2300e6)])]);
t(r.st === 'ok' && r.ratio === 0.0107, 'NVDA-like case: 2.3B of 215.9B is 1.07% and ok');
r = impureFromReported([rep('2025-12-31', [row('us-gaap_Revenues', 1000), row('us-gaap_InvestmentIncomeInterest', 60)])]);
t(r.st === 'over' && r.ratio === 0.06, '6% interest income is over the limit');
r = impureFromReported([rep('2024-12-31', [row('us-gaap_Revenues', 900), row('us-gaap_InvestmentIncomeInterest', 90)]), rep('2025-12-31', [row('us-gaap_Revenues', 1000), row('us-gaap_InvestmentIncomeInterest', 10)])]);
t(r.ratio === 0.01 && r.end === '2025-12-31', 'latest fiscal year wins regardless of order');
r = impureFromReported([rep('2025-12-31', [row('us-gaap_Revenues', 1000), row('us-gaap_InvestmentIncomeInterest', 500)], '10-Q')]);
t(r.st === 'nodata', 'a 10-Q is ignored');
r = impureFromReported([rep('2025-09-27', [row('us-gaap_RevenueFromContractWithCustomerExcludingAssessedTax', 1000)])]);
t(r.st === 'notag' && r.rev === 1000, 'no interest line (interest income reported in other income) is notag, not zero');
r = impureFromReported([rep('2025-12-31', [row('us-gaap_CostOfRevenue', 5)])]);
t(r.st === 'norev', 'no revenue line gives norev');
r = impureFromReported(undefined);
t(r.st === 'nodata', 'missing data gives nodata');
r = impureFromReported([rep('2025-12-31', [row('us-gaap_Revenues', 1000), row('us-gaap_InvestmentIncomeInterest', -5)])]);
t(r.st === 'ok' && r.ratio === 0, 'a negative interest value counts as zero');
console.log(fail ? `${fail} FAILED` : 'impure screen checks passed');
process.exit(fail ? 1 : 0);
