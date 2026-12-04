// The live payload must not repeat a key: a second `strategy:` silently replaced the first and hid the per-setup tables from the app.
import assert from 'node:assert/strict';
import fs from 'node:fs';
const src = fs.readFileSync(new URL('../engine/main.js', import.meta.url), 'utf8');
const body = src.slice(src.indexOf('function buildLive()'), src.indexOf('\n}\n', src.indexOf('function buildLive()')));
const keys = [...body.matchAll(/^    ([a-zA-Z]+):/gm)].map((m) => m[1]);
const dup = keys.filter((k, i) => keys.indexOf(k) !== i);
assert.deepEqual(dup, [], `duplicate keys in the live payload: ${dup.join()}`);
assert.ok(keys.includes('strategy'));
assert.match(body, /strategy: \{ \.\.\.\(readJSON\('strategy\.json', null\) \|\| \{\}\), version: VERSION, params: strategyParams\(\) \}/);
console.log('PASS live payload has no duplicate keys; strategy carries the tables and the settings');
