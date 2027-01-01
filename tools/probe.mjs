// Research probe (2 Jan): which kinds of information beyond candles can be had for past years, free, with the time they became public?
import fs from 'node:fs';
const UA = { 'User-Agent': 'smart-money research smart-money-bot@users.noreply.github.com', 'Accept-Encoding': 'gzip, deflate' }, out = {};
async function t(name, url, f, h = UA) { try { const r = await fetch(url, { headers: h }); const b = await r.text(); out[name] = { status: r.status, bytes: b.length, ...(r.ok ? f(b) : { head: b.slice(0, 200) }) }; } catch (e) { out[name] = { error: String(e).slice(0, 200) }; } console.log(name, JSON.stringify(out[name]).slice(0, 700)); }
await t('sec tickers', 'https://www.sec.gov/files/company_tickers.json', (b) => ({ companies: Object.keys(JSON.parse(b)).length }));
await t('sec filings AMD', 'https://data.sec.gov/submissions/CIK0000002488.json', (b) => { const j = JSON.parse(b), r = j.filings.recent, k = r.form.map((x, i) => [x, r.acceptanceDateTime[i], r.items[i]]).filter((x) => x[0] === '8-K'); return { sic: j.sicDescription, filings: r.form.length, oldest: r.filingDate.at(-1), older: j.filings.files.length, eightK: k.slice(0, 4) }; });
await t('sec full index 2025 Q1', 'https://www.sec.gov/Archives/edgar/full-index/2025/QTR1/form.idx', (b) => ({ lines: b.split('\n').length }));
await t('finra short volume 2025-02-03', 'https://cdn.finra.org/equity/regsho/daily/CNMSshvol20250203.txt', (b) => ({ rows: b.split('\n').length, sample: b.split('\n').slice(0, 2) }));
await t('finra short volume 2019-02-04', 'https://cdn.finra.org/equity/regsho/daily/CNMSshvol20190204.txt', (b) => ({ rows: b.split('\n').length }));
await t('finra short interest 2025-01-31', 'https://cdn.finra.org/equity/otcmarket/biweekly/shrt20250131.csv', (b) => ({ rows: b.split('\n').length, sample: b.split('\n').slice(0, 2) }));
await t('nasdaq halts', 'https://www.nasdaqtrader.com/rss.aspx?feed=tradehalts&haltdate=02032025', (b) => ({ items: (b.match(/<item>/g) || []).length }));
const K = { 'APCA-API-KEY-ID': process.env.ALPACA_KEY, 'APCA-API-SECRET-KEY': process.env.ALPACA_SECRET };
await t('alpaca news feb 2025', 'https://data.alpaca.markets/v1beta1/news?start=2025-02-03T00:00:00Z&end=2025-02-05T00:00:00Z&limit=50&symbols=AMD,NVDA,PLTR', (b) => { const n = JSON.parse(b).news || []; return { n: n.length, one: n[0] && [n[0].created_at, n[0].headline, n[0].source] }; }, K);
await t('alpaca corporate actions', 'https://data.alpaca.markets/v1/corporate-actions?start=2025-02-03&end=2025-02-14&limit=5', (b) => ({ keys: Object.keys(JSON.parse(b).corporate_actions || {}) }), K);
fs.writeFileSync('look.json', JSON.stringify(out, null, 1));
