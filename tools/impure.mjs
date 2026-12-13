// Impure-income screen (13 Dec 2026): interest income as a share of total revenue, from the SEC's XBRL company facts (10-K, latest fiscal year).
// AAOIFI-style limit: non-permissible income under 5% of revenue. This is a measurement for review: it changes no status and nothing live reads it.
// Usage (needs the SEC site, so it runs in the GitHub workflow): node tools/impure.mjs <shariah.json> <out.json>
import fs from 'node:fs';

const UA = process.env.SEC_UA || 'SmartMoney research (github.com/ameer90s/smart-money)';
const REV_TAGS = ['Revenues', 'RevenueFromContractWithCustomerExcludingAssessedTax', 'RevenueFromContractWithCustomerIncludingAssessedTax', 'SalesRevenueNet', 'SalesRevenueGoodsNet', 'SalesRevenueServicesNet'];
const INT_TAGS = ['InvestmentIncomeInterest', 'InterestIncomeOther', 'InvestmentIncomeInterestAndDividend', 'InterestAndDividendIncomeOperating', 'InterestAndOtherIncome', 'InterestIncomeOperating'];
const DAY = 864e5;

// Annual (10-K, 350-380 day) USD values of a tag, one per period end (the latest filing wins).
function annual(facts, tag) {
  const u = facts && facts['us-gaap'] && facts['us-gaap'][tag] && facts['us-gaap'][tag].units && facts['us-gaap'][tag].units.USD;
  if (!u) return [];
  const byEnd = new Map();
  for (const x of u) {
    if (!x.start || !x.end || !/^10-K/.test(x.form || '')) continue;
    const days = (Date.parse(x.end) - Date.parse(x.start)) / DAY;
    if (days < 350 || days > 380) continue;
    const prev = byEnd.get(x.end);
    if (!prev || (x.filed || '') > (prev.filed || '')) byEnd.set(x.end, x);
  }
  return [...byEnd.values()];
}

export function impureFromFacts(facts) {
  let rev = null;
  for (const tag of REV_TAGS) {
    for (const x of annual(facts, tag)) if (!rev || x.end > rev.end) rev = { tag, end: x.end, val: x.val };
  }
  if (!rev || !(rev.val > 0)) return { st: 'norev' };
  // the same fiscal year (period end within 5 days) for interest income
  let int = null;
  for (const tag of INT_TAGS) {
    const hit = annual(facts, tag).find((x) => Math.abs(Date.parse(x.end) - Date.parse(rev.end)) <= 5 * DAY);
    if (hit) { int = { tag, val: hit.val }; break; }
  }
  if (!int) return { st: 'notag', end: rev.end, rev: rev.val, revTag: rev.tag };
  const ratio = Math.max(0, int.val) / rev.val;
  return { st: ratio >= 0.05 ? 'over' : 'ok', end: rev.end, rev: rev.val, int: int.val, intTag: int.tag, revTag: rev.tag, ratio: +ratio.toFixed(4) };
}

async function getJson(url) {
  const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.json();
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const [inFile, outFile] = process.argv.slice(2);
  const shariah = JSON.parse(fs.readFileSync(inFile, 'utf8'));
  const syms = Object.entries(shariah).filter(([, r]) => r.st !== 'no').map(([s]) => s).sort();
  const tickers = await getJson('https://www.sec.gov/files/company_tickers.json');
  const cik = {};
  for (const v of Object.values(tickers)) cik[String(v.ticker).toUpperCase()] = String(v.cik_str).padStart(10, '0');
  const out = fs.existsSync(outFile) ? JSON.parse(fs.readFileSync(outFile, 'utf8')) : { results: {} };
  let n = 0;
  for (const s of syms) {
    if (out.results[s] && out.results[s].st !== 'error') continue;
    const c = cik[s.replace('.', '-')] || cik[s];
    if (!c) { out.results[s] = { st: 'nocik' }; continue; }
    try { out.results[s] = impureFromFacts((await getJson(`https://data.sec.gov/api/xbrl/companyfacts/CIK${c}.json`)).facts); }
    catch (e) { out.results[s] = { st: 'error', why: String(e.message).slice(0, 80) }; }
    await sleep(130); // under the SEC's 10 requests per second
    if (++n % 100 === 0) { out.at = Date.now(); fs.writeFileSync(outFile, JSON.stringify(out)); console.log('done', n, 'of', syms.length); }
  }
  out.at = Date.now();
  fs.writeFileSync(outFile, JSON.stringify(out));
  const by = {}; for (const r of Object.values(out.results)) by[r.st] = (by[r.st] || 0) + 1;
  console.log('finished', by);
}
if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e); process.exit(1); });
