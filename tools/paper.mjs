// node tools/paper.mjs <list> : every recorded session since the start of the record, results in out/paper.json
import fs from 'node:fs';
import { alpaca } from '../engine/alpaca.js';
import { fallbackSession, nyToUtc, now } from '../engine/clock.js';
import { RULES, paperDay, total } from '../engine/paperlist.js';
const id = process.argv[2], from = process.env.FROM || '2026-12-30', check = (process.env.CHECK || '').split(',').filter(Boolean), rule = RULES[id];
const run = async (d) => { const x = fallbackSession(d); if (!x || now() < nyToUtc(d, x.close || '16:00') + 20 * 60000) return null; const f = `data/days/${d}/signals.json`; return paperDay(d, fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : [], alpaca, rule, { close: x.close || '16:00' }); };
const all = fs.readdirSync('data/days').sort(), days = [], tested = [];
for (const d of all.filter((x) => x >= from)) { const r = await run(d); if (r) days.push(r); }
for (const d of check) { const r = await run(d); if (r) tested.push(r); }
const o = { list: id, name: rule.name, from, at: new Date().toISOString(), total: total(days), days, ...(check.length ? { check: { total: total(tested), days: tested } } : {}) };
fs.mkdirSync('out', { recursive: true }); fs.writeFileSync('out/paper.json', JSON.stringify(o, null, 1)); console.log(JSON.stringify({ total: o.total, check: o.check && o.check.total }));
