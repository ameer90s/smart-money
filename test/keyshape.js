import assert from 'node:assert/strict';
import { keyShape } from '../engine/analyst.js';
let n = 0; const t = (name, fn) => { fn(); n++; console.log('PASS', name); };
t('empty key says it did not arrive', () => assert.match(keyShape(''), /فاضي/));
t('good shape never prints the key', () => { const k = 'sk-ant-api03-' + 'x'.repeat(80); const s = keyShape(k); assert.ok(!s.includes('xxxx')); assert.match(s, /طول 93/); assert.match(s, /صحيحة/); });
t('key id pasted instead of the key', () => assert.match(keyShape('apikey_01WdZwy9ijduTyFTRturP5Ac'), /apikey_/));
t('wrong prefix, whitespace and quotes are flagged', () => { const s = keyShape('"abc def"'); assert.match(s, /مب sk-ant-/); assert.match(s, /مسافات/); assert.match(s, /اقتباس/); });
console.log(`${n} tests`);
