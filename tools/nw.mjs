import fs from 'node:fs'; import { alpaca as A } from '../engine/alpaca.js'; const o = {};
for (const [d, s, f, u] of [['28', 'DRTS', '2026-12-24', '2026-12-28T14:50'], ['29', 'CRML', '2026-12-26', '2026-12-29T14:55'], ['30', 'ARQQ', '2026-12-28', '2026-12-30T14:46'], ['30', 'AVPT', '2026-12-28', '2026-12-30T15:02']]) { const r = await A.news([s], f + 'T00:00:00Z', 50); o[s] = (r.news || r).filter((n) => n.created_at < u + '|').map((n) => [n.created_at, n.headline, n.symbols.length]); }
fs.writeFileSync('look.json', JSON.stringify(o));
