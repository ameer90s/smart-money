// One-off probe: does the free Finnhub key return as-reported financials (income statement concepts with interest income)?
const key = process.env.FINNHUB_KEY;
for (const sym of ['NVDA', 'AAPL', 'TSLA']) {
  const r = await fetch(`https://finnhub.io/api/v1/stock/financials-reported?symbol=${sym}&freq=annual&token=${key}`);
  const txt = await r.text();
  console.log(sym, r.status, txt.length);
  if (!r.ok) { console.log(txt.slice(0, 200)); continue; }
  const j = JSON.parse(txt);
  const rep = (j.data || [])[0];
  console.log(' reports', (j.data || []).length, 'latest', rep && rep.endDate, rep && rep.form);
  const ic = (rep && rep.report && rep.report.ic) || [];
  for (const x of ic) if (/nterest|evenue|Sales/i.test(x.concept + x.label)) console.log('  ic', x.concept, '|', x.label, '|', x.value);
}
