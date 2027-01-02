// Research (2 Jan): the child's paper trades of 4-17 March 2025 priced again at the real bid and ask of the moment (ask to buy, bid to sell, 3 seconds after the decision, $2 commission)
import fs from 'node:fs';
const T = JSON.parse(fs.readFileSync(new URL('./l4.json', import.meta.url))), H = { 'APCA-API-KEY-ID': process.env.ALPACA_KEY, 'APCA-API-SECRET-KEY': process.env.ALPACA_SECRET }, C = new Map();
const at = (d, m) => Date.parse(`${d}T${d < '2025-03-09' ? '14' : '13'}:35:00Z`) + m * 60000 + 3000;
async function q(s, ms) { const k = s + ms; if (C.has(k)) return C.get(k); const p = (async () => { const u = `https://data.alpaca.markets/v2/stocks/quotes?symbols=${s}&start=${new Date(ms - 300000).toISOString()}&end=${new Date(ms).toISOString()}&limit=50&sort=desc&feed=sip`; for (let i = 0; i < 6; i++) { const r = await fetch(u, { headers: H }); if (r.ok) { const a = (await r.json()).quotes?.[s] || [], g = a.find((x) => x.ap > 0 && x.bp > 0 && x.ap >= x.bp); return g ? [g.bp, g.ap, (ms - Date.parse(g.t)) / 1000] : null; } await new Promise((z) => setTimeout(z, 1500 * (i + 1))); } return null; })(); C.set(k, p); return p; }
const out = new Array(T.length); let i = 0;
await Promise.all(Array.from({ length: 10 }, async () => { while (i < T.length) { const j = i++, t = T[j], a = await q(t[3], at(t[2], t[4])), b = await q(t[3], at(t[2], t[5])); out[j] = [...t, a, b, a && b ? 1000 * (b[0] / a[1] - 1) - 2 : null]; } }));
fs.writeFileSync('look.json', JSON.stringify(out)); console.log(out.length, out.filter((x) => x[10] === null).length);
