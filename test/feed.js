import assert from 'node:assert/strict';
import http from 'node:http';
import { ENV } from '../engine/config.js';
import { detectFeed, liveFeed } from '../engine/alpaca.js';
import { features } from '../engine/scanner.js';

let pass = 0;
const t = async (name, fn) => { await fn(); pass++; console.log('PASS', name); };
let allow = false, hits = [];
const srv = http.createServer((req, res) => {
  hits.push(req.url);
  if (req.url.includes('feed=sip') && !allow) { res.writeHead(403, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ message: 'subscription does not permit querying recent SIP data' })); }
  res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ bars: { SPY: [] } }));
}).listen(0);
await new Promise((r) => srv.on('listening', r));
ENV.alpacaData = `http://localhost:${srv.address().port}`; ENV.alpacaKey = 'k'; ENV.alpacaSecret = 's';

await t('free plan (SIP refused): auto falls back to IEX with the 15-minute SIP lag', async () => {
  ENV.alpacaFeed = 'auto'; allow = false;
  const f = await detectFeed();
  assert.equal(f.name, 'iex'); assert.equal(f.lag, 16 * 60000);
});
await t('paid plan: auto uses real-time SIP with a one-minute lag', async () => {
  ENV.alpacaFeed = 'auto'; allow = true;
  const f = await detectFeed();
  assert.equal(f.name, 'sip'); assert.equal(f.lag, 60000); assert.equal(liveFeed.name, 'sip');
});
await t('forced iex does not even ask', async () => {
  ENV.alpacaFeed = 'iex'; allow = true; hits = [];
  const f = await detectFeed();
  assert.equal(f.name, 'iex'); assert.equal(hits.length, 0);
});
await t('forced sip on an account without SIP fails loudly', async () => {
  ENV.alpacaFeed = 'sip'; allow = false;
  await assert.rejects(() => detectFeed(), /not available/);
});
await t('with real-time SIP relative volume uses market-wide volume and no IEX scaling', async () => {
  ENV.alpacaFeed = 'auto'; allow = true; await detectFeed();
  const snap = { latestTrade: { p: 10 }, dailyBar: { t: '2026-11-20T14:30:00Z', o: 9.8, h: 10.1, l: 9.7, c: 10, v: 1000000, vw: 9.9 }, prevDailyBar: { c: 9.5, t: '2026-11-19T21:00:00Z' } };
  const u = { avgVol: 2000000, avgIexVol: 50000, adv: 2e7, atrD: 0.5, pdc: 9.5 };
  const sip = features('X', snap, u, 60, '2026-11-20');
  assert.equal(sip.volK, 1);
  ENV.alpacaFeed = 'iex'; await detectFeed();
  const iex = features('X', snap, u, 60, '2026-11-20');
  assert.equal(iex.volK, 40);
  assert.ok(sip.rvol != null && iex.rvol != null && sip.rvol < iex.rvol);
});
srv.close();
console.log(pass, 'PASS');
process.exit(0);
