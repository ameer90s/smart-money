// The child's learning: a small population of genomes that all trade the same stored days in virtual money. After each
// day every genome is scored on its recent net dollars; the worst are replaced by mutated copies of the best and a few
// random newcomers, and each newcomer is first judged on the days already stored (so it is never unproven blind).
import { rng } from './rng.js';
import { randomGenome, mutate } from './genome.js';
import { runDay } from './replay.js';

export const POP = 12, KEEP = 6, WINDOW = 10, MIN_TRADES = 3;

export function newPop(seed = Date.now()) {
  const r = rng(seed);
  return { v: 1, seed, gen: 0, nextId: POP + 1, days: [], genomes: Array.from({ length: POP }, (_, i) => ({ id: `g${i + 1}`, born: 0, g: randomGenome(r), hist: [] })) };
}

// Mean net dollars per day over the last WINDOW days; a genome that barely trades does not win by staying out.
export function score(ge) {
  const h = ge.hist.slice(-WINDOW);
  if (!h.length) return -0.5;
  const trades = h.reduce((a, x) => a + x.trades, 0);
  if (trades < MIN_TRADES) return -0.5;
  return h.reduce((a, x) => a + x.net, 0) / h.length;
}

function judge(ge, day) {
  if (ge.hist.some((h) => h.day === day.day)) return null;
  const res = runDay(ge.g, day);
  ge.hist.push({ day: day.day, net: res.net, trades: res.trades.length, wins: res.trades.filter((t) => t.net > 0).length });
  return res;
}

// Judges every genome on the day. Returns { id: runDay result } for the report.
export function evaluate(pop, day) {
  const out = {};
  for (const ge of pop.genomes) { const r = judge(ge, day); if (r) out[ge.id] = r; }
  if (!pop.days.includes(day.day)) pop.days.push(day.day);
  return out;
}

export function ranked(pop) { return [...pop.genomes].sort((a, b) => score(b) - score(a)); }

// Replace the bottom of the population. `stored` = recent day objects used to give each newcomer a history.
export function reproduce(pop, stored, seed) {
  if (pop.days.length < 3) return [];
  const r = rng(seed), order = ranked(pop), top = order.slice(0, KEEP), born = [];
  const next = [...top];
  while (next.length < POP) {
    const fresh = next.length >= POP - 2;
    const g = fresh ? randomGenome(r) : mutate(top[Math.floor(r() * Math.min(3, top.length))].g, r);
    const ge = { id: `g${pop.nextId++}`, born: pop.gen + 1, g, hist: [], parent: fresh ? null : undefined };
    for (const d of stored.slice(-WINDOW)) judge(ge, d);
    next.push(ge); born.push(ge.id);
  }
  pop.genomes = next; pop.gen++;
  return born;
}
