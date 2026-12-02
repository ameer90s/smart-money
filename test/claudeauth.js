// The analyst tries Bearer first, then x-api-key, then Bearer with the newer version; the way that worked is reported.
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
const seen = [];
const okBody = JSON.stringify({ content: [{ type: 'text', text: '{"bullets":["ok"],"proposals":[]}' }], stop_reason: 'end_turn' });
const srv = http.createServer((req, res) => {
  let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
    const way = req.headers.authorization ? 'bearer' : req.headers['x-api-key'] ? 'x-api-key' : 'none';
    seen.push(`${way}:${req.headers['anthropic-version']}`);
    const accept = process.env.ACCEPT; // which way the fake server accepts
    if (`${way}:${req.headers['anthropic-version']}` === accept) { res.writeHead(200, { 'content-type': 'application/json' }); res.end(okBody); }
    else { res.writeHead(401, { 'content-type': 'application/json' }); res.end('{"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}'); }
  });
});
await new Promise((r) => srv.listen(0, r));
const port = srv.address().port;
const dir = fs.mkdtempSync(os.tmpdir() + '/ca-');
process.env.DATA_DIR = dir; process.env.ANTHROPIC_API_KEY = 'sk-ant-usr-' + 'k'.repeat(90); process.env.ANTHROPIC_URL = `http://localhost:${port}`;
fs.mkdirSync(dir + '/days/2026-12-01', { recursive: true });
const { runAnalyst } = await import('../engine/analyst.js');
let n = 0; const t = async (name, accept, expectAuth, expectSeen) => { seen.length = 0; process.env.ACCEPT = accept; const { report } = await runAnalyst('2026-12-01'); assert.equal(report.claudeAuth, expectAuth, name); assert.deepEqual(seen, expectSeen, name); n++; console.log('PASS', name); };
await t('accepts bearer: first try works', 'bearer:2023-06-01', 'bearer', ['bearer:2023-06-01']);
await t('only legacy header accepted: falls back to x-api-key', 'x-api-key:2023-06-01', 'x-api-key', ['bearer:2023-06-01', 'x-api-key:2023-06-01']);
await t('only newer version accepted: third way', 'bearer:2026-10-21', 'bearer+version-2026-10-21', ['bearer:2023-06-01', 'x-api-key:2023-06-01', 'bearer:2026-10-21']);
await t('nothing accepted: report keeps the 401 and the key shape', 'none', undefined, ['bearer:2023-06-01', 'x-api-key:2023-06-01', 'bearer:2026-10-21']);
srv.close(); console.log(`${n} tests`); process.exit(0);
