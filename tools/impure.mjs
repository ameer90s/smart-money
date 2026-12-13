// Impure-income screen (13 Dec 2026): interest income as a share of total revenue, from Finnhub's as-reported financials
// (the latest 10-K income statement). AAOIFI-style limit: non-permissible income under 5% of revenue.
// A measurement for review: it changes no status and nothing live reads it.
// Usage (runs in the GitHub workflow with FINNHUB_KEY): node tools/impure.mjs <shariah.json> <out.json>
import fs from 'node:fs';

const REV = ['us-gaap_Revenues', 'us-gaap_RevenueFromContractWithCustomerExcludingAssessedTax', 'us-gaap_RevenueFromContractWithCustomerIncludingAssessedTax', 'us-gaap_SalesRevenueNet', 'us-gaap_SalesRevenueGoodsNet'];
const INT = ['us-gaap_InvestmentIncomeInterest', 'us-gaap_InterestIncomeOther', 'us-gaap_InvestmentIncomeInterestAndDividend', 'us-gaap_InterestAndDividendIncomeOperating', 'us-gaap_InterestAndOtherIncome', 'us-gaap_InterestIncomeOperating'];

const pick = (ic, names) => { for (const n of names) { const x = ic.find((r) => r.concept === n && typeof r.value === 'number'); if (x) return { concept: n, val: x.value }; } return null; };

// data: the `data` array of /stock/financials-reported (freq=annual). Uses the latest 10-K.
export function impureFromReported(data) {
  const ks = (data || []).filter((d) => /^10-K/.test(d.form || '') && d.report && Array.isArray(d.report.ic)).sort((a, b) => String(b.endDate).localeCompare(String(a.endDate)));
  if (!ks.length) return { st: 'nodata' };
  const d = ks[0], ic = d.report.ic, end = String(d.endDate).slice(0, 10);
  const rev = pick(ic, REV);
  if (!rev || !(rev.val > 0)) return { st: 'norev', end };
  const int = pick(ic, INT);
  if (!int) return { st: 'notag', end, rev: rev.val };
  const ratio = Math.max(0, int.val) / rev.val;
  return { st: ratio >= 0.05 ? 'over' : 'ok', end, rev: rev.val, int: int.val, intTag: int.concept.replace('us-gaap_', ''), ratio: +ratio.toFixed(4) };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const [inFile, outFile] = process.argv.slice(2);
  const key = process.env.FINNHUB_KEY;
  if (!key) throw new Error('FINNHUB_KEY missing');
  const shariah = JSON.parse(fs.readFileSync(inFile, 'utf8'));
  const syms = Object.entries(shariah).filter(([, r]) => r.st !== 'no').map(([s]) => s).sort();
  const out = fs.existsSync(outFile) ? JSON.parse(fs.readFileSync(outFile, 'utf8')) : { results: {} };
  let n = 0;
  for (const s of syms) {
    if (out.results[s] && out.results[s].st !== 'error') continue;
    try {
      const r = await fetch(`https://finnhub.io/api/v1/stock/financials-reported?symbol=${encodeURIComponent(s)}&freq=annual&token=${key}`);
      if (r.status === 429) { await sleep(20000); continue; }
      if (!r.ok) throw new Error(`${r.status}`);
      out.results[s] = impureFromReported((await r.json()).data);
    } catch (e) { out.results[s] = { st: 'error', why: String(e.message).slice(0, 80) }; }
    await sleep(1100); // 55 calls a minute, under the free limit of 60
    if (++n % 100 === 0) { out.at = Date.now(); fs.writeFileSync(outFile, JSON.stringify(out)); console.log('done', n, 'of', syms.length); }
  }
  out.at = Date.now();
  fs.writeFileSync(outFile, JSON.stringify(out));
  const by = {}; for (const r of Object.values(out.results)) by[r.st] = (by[r.st] || 0) + 1;
  console.log('finished', by);
}
if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e); process.exit(1); });
