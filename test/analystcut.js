// A cut or unreadable Claude answer (what happened on 7 Dec: "Unexpected end of JSON input") is retried once at medium effort,
// and when both fail the report says why (stop reason, output tokens) instead of a bare parse error.
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
const calls = [];
let mode = 'cut-then-ok';
const cutBody = JSON.stringify({ content: [{ type: 'thinking', thinking: 'x' }, { type: 'text', text: '{"bullets":["a long answer that never' }], stop_reason: 'max_tokens', usage: { output_tokens: 32000 } });
const okBody = JSON.stringify({ content: [{ type: 'text', text: '{"bullets":["ok"],"proposals":[{"aspect":"x","text":"t","why":"w","effect":"e"}]}' }], stop_reason: 'end_turn', usage: { output_tokens: 900 } });
const srv = http.createServer((req, res) => {
  let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
    const q = JSON.parse(b); calls.push({ effort: q.output_config.effort, max: q.max_tokens });
    const body = mode === 'always-cut' ? cutBody : calls.length === 1 ? cutBody : okBody;
    res.writeHead(200, { 'content-type': 'application/json' }); res.end(body);
  });
});
await new Promise((r) => srv.listen(0, r));
const dir = fs.mkdtempSync(os.tmpdir() + '/ac-');
process.env.DATA_DIR = dir; process.env.ANTHROPIC_API_KEY = 'sk-ant-api03-' + 'k'.repeat(90); process.env.ANTHROPIC_URL = `http://localhost:${srv.address().port}`;
fs.mkdirSync(dir + '/days/2026-12-01', { recursive: true });
const { runAnalyst } = await import('../engine/analyst.js');
let { report } = await runAnalyst('2026-12-01');
assert.equal(report.source, 'claude'); assert.equal(calls.length, 2);
assert.equal(calls[0].effort, 'high'); assert.equal(calls[1].effort, 'medium'); assert.equal(calls[0].max, 32000);
console.log('PASS a cut first answer is retried once at medium effort and the report is Claude\'s');
calls.length = 0; mode = 'always-cut';
({ report } = await runAnalyst('2026-12-01'));
assert.equal(report.source, 'rules'); assert.equal(calls.length, 2);
assert.match(report.claudeError, /stop=max_tokens/); assert.match(report.claudeError, /out=32000/);
console.log('PASS when both answers are cut the report falls back to rules and says why');
srv.close(); process.exit(0);
