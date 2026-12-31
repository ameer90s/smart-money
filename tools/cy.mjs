import fs from 'node:fs'; import { get } from '../engine/tickfeat.js'; import { isoNy } from '../engine/clock.js';
const T = Date.parse(isoNy('2026-12-29', '09:30')), r = await get('/v2/stocks/CYPH/bars', { timeframe: '5Min', start: new Date(T - 4 * 86400000).toISOString(), end: new Date(T + 90 * 60000).toISOString(), feed: 'sip', adjustment: 'raw', limit: '10000' });
fs.writeFileSync('look.json', JSON.stringify((r.bars || []).map((x) => [Math.round((Date.parse(x.t) - T) / 60000), x.o, x.h, x.l, x.c, x.v])));
