// The child scanner: a secondary scanner that is completely separate from the main program (own folder, own branch,
// own workflow, own virtual 1000$). It reads the main program's universe list read-only and never writes to its data.
//   MODE=observe  all session: note which universe stocks show up in the movers / most-active lists and when (first seen)
//   MODE=settle   after the close: fetch the day's 1-minute bars for what it saw, trade it with every genome, learn, report
//   MODE=history  catch-up learning on past days (stocks the main program watched), then continue as above
import { alpaca, detectFeed } from '../alpaca.js';
import { nyToUtc, ny, sleep, now, addDays, dowOf } from '../clock.js';
import * as store from './store.js';
import { newPop, evaluate, reproduce } from './evolve.js';
import { buildReport } from './report.js';
import { notify as ntfy } from '../notify.js';

const MODE = process.env.MODE || 'observe';
const POLL_MS = 120000;
const log = (...a) => console.log('[child]', ...a);
const spreadOf = (price) => Math.max(0.01, +(price * 0.0008).toFixed(3)); // no live quote history: a flat 0.08% of price, never under a cent

async function session(day) {
  try {
    const c = await alpaca.calendar(day, day);
    if (c && c[0] && c[0].date === day) return { openMs: nyToUtc(day, c[0].open), flatMs: nyToUtc(day, c[0].close) };
    return null; // not a trading day
  } catch { return dowOf(day) >= 1 && dowOf(day) <= 5 ? { openMs: nyToUtc(day, '09:30'), flatMs: nyToUtc(day, '16:00') } : null; }
}

async function observe() {
  const day = ny().ymd, s = await session(day);
  if (!s) { log('not a trading day'); return 'none'; }
  const universe = store.universeSyms(store.readRef('universe.json', { symbols: [] }));
  const rel = `obs/${day}.json`; const obs = store.readJSON(rel, {});
  const stopMs = Math.min(s.flatMs - 60 * 60000, nyToUtc(day, '15:00'));
  const maxMs = now() + Number(process.env.MAX_MIN || 340) * 60000;
  let last = 0;
  while (now() < stopMs && now() < maxMs) {
    if (now() >= s.openMs) {
      try {
        const [mv, ac] = await Promise.all([alpaca.movers(50), alpaca.mostActives(50)]);
        const seen = [...(mv.gainers || []), ...(mv.losers || [])].map((x) => ({ sym: x.symbol, price: x.price })).concat((ac.most_actives || []).map((x) => ({ sym: x.symbol, price: null })));
        for (const x of seen) if (universe.has(x.sym) && !obs[x.sym]) obs[x.sym] = { firstSeenMs: now(), price: x.price };
        store.writeJSON(rel, obs);
        if (now() - last > 30 * 60000) { store.sync(`child obs ${day}`); last = now(); }
      } catch (e) { log('poll failed', e.message); }
    }
    await sleep(POLL_MS);
  }
  store.sync(`child obs ${day}`);
  log(`observed ${Object.keys(obs).length} symbols`);
  return now() >= stopMs ? 'done' : 'max';
}

// Builds the day object: 1-minute bars for the stocks, previous close, first-seen time and a spread guess.
async function buildDay(day, seen) {
  const s = await session(day); if (!s) return null;
  const syms = Object.keys(seen); if (!syms.length) return null;
  const feed = 'sip'; // after the close the SIP history is open to the free plan
  const iso = (t) => new Date(t).toISOString();
  const bars = await alpaca.bars(syms, { timeframe: '1Min', start: iso(s.openMs - 60000), end: iso(s.flatMs), feed });
  const daily = await alpaca.bars(syms, { timeframe: '1Day', start: iso(Date.parse(`${addDays(day, -12)}T00:00:00Z`)), end: iso(Date.parse(`${day}T00:00:00Z`)), feed });
  const symbols = [];
  for (const sym of syms) {
    const b = (bars[sym] || []).filter((x) => Date.parse(x.t) >= s.openMs && Date.parse(x.t) < s.flatMs);
    const d = (daily[sym] || []).filter((x) => x.t.slice(0, 10) < day), prevClose = d.length ? d[d.length - 1].c : null;
    if (b.length < 25 || !prevClose) continue;
    symbols.push({ sym, bars: b, prevClose, firstSeenMs: seen[sym].firstSeenMs || s.openMs, spread: seen[sym].spread || spreadOf(b[0].o) });
  }
  return { day, openMs: s.openMs, flatMs: s.flatMs, symbols };
}

function learn(pop, day) {
  const results = evaluate(pop, day);
  const stored = store.storedDays().map((d) => store.loadDay(d)).filter(Boolean);
  const born = reproduce(pop, stored, Number(day.day.replace(/-/g, '')));
  return { results, born };
}

async function settle(day) {
  let pop = store.readJSON('pop.json') || newPop(Number(day.replace(/-/g, '')));
  if (pop.days.includes(day)) { log('already settled', day); return; }
  const d = await buildDay(day, store.readJSON(`obs/${day}.json`, {}));
  if (!d) { log('nothing to settle for', day); return; }
  store.saveDay(d);
  const { results, born } = learn(pop, d);
  const rep = buildReport(d, pop, results, born);
  store.writeJSON('pop.json', pop); store.writeJSON(`reports/${day}.json`, rep); store.writeJSON('latest.json', rep);
  store.prune(60); store.sync(`child ${day}`);
  log(rep.text);
  await notify(rep);
}

// Catch-up learning: the days the main program watched (read-only list of stocks and when it first saw them).
async function history() {
  const days = store.listRef('days').filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort().slice(-Number(process.env.HISTORY_DAYS || 25));
  let pop = store.readJSON('pop.json') || newPop(1);
  for (const day of days) {
    if (pop.days.includes(day) || day >= ny().ymd) continue;
    const w = store.readRef(`days/${day}/watch.json`, []); const seen = {};
    for (const x of w) if (!seen[x.sym]) seen[x.sym] = { firstSeenMs: x.t, spread: x.feats && x.feats.spread };
    const d = await buildDay(day, seen); if (!d) continue;
    store.saveDay(d); learn(pop, d);
    log('history', day, 'symbols', d.symbols.length, 'gen', pop.gen);
  }
  store.writeJSON('pop.json', pop); store.prune(60); store.sync('child history');
}

// JSON body: an Arabic title in an HTTP header throws in Node's fetch, so the old header version never reached the phone.
async function notify(rep) {
  const topic = process.env.CHILD_NTFY_TOPIC || process.env.NTFY_TOPIC; if (!topic) return;
  await ntfy({ title: `الطفل · ${rep.day}`, message: rep.text.slice(0, 900), priority: 3, topic });
}

(async () => {
  await detectFeed();
  if (MODE === 'history') return history();
  if (MODE === 'settle') { const day = process.env.SETTLE_DAY || (ny().min >= 16 * 60 + 10 ? ny().ymd : addDays(ny().ymd, -1)); return settle(day); }
  const end = await observe();
  if (process.env.REASON_FILE) { const fs = await import('node:fs'); fs.writeFileSync(process.env.REASON_FILE, end); }
})().catch((e) => { console.error('[child] failed', e); process.exit(1); });
