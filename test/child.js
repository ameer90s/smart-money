// The child scanner: genome limits, causal replay with costs, one-position-at-a-time rule, learning and storage.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
process.env.CHILD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'child-'));
const { rng } = await import('../engine/child/rng.js');
const { SPEC, ENTRIES, randomGenome, mutate, clampGenome } = await import('../engine/child/genome.js');
const { tradesFor, runDay, FEE } = await import('../engine/child/replay.js');
const { newPop, evaluate, reproduce, score, POP, KEEP } = await import('../engine/child/evolve.js');
const { buildReport } = await import('../engine/child/report.js');
const store = await import('../engine/child/store.js');
let n = 0; const t = (name, fn) => { fn(); n++; console.log('PASS', name); };

const inRange = (g) => Object.entries(SPEC).every(([k, [lo, hi]]) => g[k] >= lo && g[k] <= hi) && ENTRIES.includes(g.entry) && g.to >= g.from + 30 && g.maxChg >= g.minChg + 3 && g.priceMax >= g.priceMin + 5;
t('random and mutated genomes stay inside the limits', () => { const r = rng(7); let g = randomGenome(r); for (let i = 0; i < 300; i++) { assert.ok(inRange(g)); g = mutate(g, r, 0.9, 0.6); } });
t('the same seed gives the same genome', () => assert.deepEqual(randomGenome(rng(5)), randomGenome(rng(5))));
t('clamp repairs out-of-range numbers', () => assert.ok(inRange(clampGenome({ ...randomGenome(rng(1)), stopAtr: 99, from: -4, to: 3, entry: 'x' }))));

const OPEN = Date.parse('2026-12-10T14:30:00Z'), FLAT = OPEN + 390 * 60000;
const G = clampGenome({ entry: 'breakout', minChg: 1, maxChg: 50, priceMin: 2, priceMax: 400, from: 5, to: 300, lookback: 10, volX: 1.5, pbDepth: 0.5, stopAtr: 1, targetR: 2, trailAfterR: 1.5, trailAtr: 1, maxHold: 120, maxTrades: 3 });
const flat = (i) => ({ t: OPEN + i * 60000, o: 10, h: 10.02, l: 9.98, c: 10, v: 1000 });
const mk = (after) => { const b = Array.from({ length: 60 }, (_, i) => flat(i)); b.push({ t: OPEN + 60 * 60000, o: 10, h: 10.3, l: 10, c: 10.25, v: 5000 }); after.forEach((x, k) => b.push({ t: OPEN + (61 + k) * 60000, ...x })); return b; };
const ctx = { openMs: OPEN, flatMs: FLAT, prevClose: 9.5, firstSeenMs: OPEN, spread: 0.01, sym: 'UP' };
t('a breakout that keeps going is taken, hits the target, and pays the fee and spread', () => {
  const tr = tradesFor(G, mk([{ o: 10.26, h: 10.5, l: 10.25, c: 10.45, v: 3000 }, { o: 10.45, h: 10.5, l: 10.4, c: 10.45, v: 1000 }]), ctx);
  assert.equal(tr.length, 1); assert.equal(tr[0].why, 'target'); assert.ok(tr[0].r > 1.5 && tr[0].r < 2);
  const gross = tr[0].shares * (tr[0].exit - tr[0].entry); assert.ok(Math.abs(tr[0].net - (gross - FEE)) < 0.011); assert.ok(tr[0].entry > 10.26, 'bought above the next open (half spread)');
});
t('a breakout that fails stops out near -1R', () => {
  const tr = tradesFor(G, mk([{ o: 10.26, h: 10.27, l: 10.0, c: 10.05, v: 3000 }, { o: 10.05, h: 10.06, l: 10.0, c: 10.0, v: 1000 }]), ctx);
  assert.equal(tr.length, 1); assert.equal(tr[0].why, 'stop'); assert.ok(tr[0].r < -0.9 && tr[0].r > -1.3); assert.ok(tr[0].net < -FEE);
});
t('stop is checked before the target inside one bar', () => {
  const tr = tradesFor(G, mk([{ o: 10.26, h: 10.6, l: 10.0, c: 10.3, v: 3000 }]), ctx); assert.equal(tr[0].why, 'stop');
});
t('nothing is taken before the stock was first seen, outside the change limits, or outside the time window', () => {
  const b = mk([{ o: 10.26, h: 10.5, l: 10.25, c: 10.45, v: 3000 }, { o: 10.45, h: 10.5, l: 10.4, c: 10.45, v: 1000 }]);
  assert.equal(tradesFor(G, b, { ...ctx, firstSeenMs: OPEN + 90 * 60000 }).length, 0, 'not yet seen');
  assert.equal(tradesFor(G, b, { ...ctx, prevClose: 5 }).length, 0, 'up 105% is above maxChg 50');
  assert.equal(tradesFor(clampGenome({ ...G, from: 70, to: 200 }), b, ctx).length, 0, 'signal at minute 61 is before the window opens');
});
t('a flat day takes no trade', () => assert.equal(tradesFor(G, Array.from({ length: 100 }, (_, i) => flat(i)), ctx).length, 0));

const sym = (name, k, spreadV = 0.01) => ({ sym: name, bars: mk([{ o: 10.26, h: 10.5, l: 10.25, c: 10.45, v: 3000 }, { o: 10.45, h: 10.5, l: 10.4, c: 10.45, v: 1000 }]).map((b) => ({ ...b, t: new Date(b.t + k * 0).toISOString() })), prevClose: 9.5, firstSeenMs: OPEN, spread: spreadV });
const day = (names, dayName = '2026-12-10') => ({ day: dayName, openMs: OPEN, flatMs: FLAT, symbols: names.map((s) => sym(s, 0)) });
t('one position at a time, one trade per symbol, at most maxTrades', () => {
  const r = runDay(G, day(['AAA', 'BBB', 'CCC'])); assert.equal(r.trades.length, 1, 'all three signal in the same minute: only one is taken while it is open');
  assert.equal(new Set(r.trades.map((x) => x.sym)).size, r.trades.length);
  assert.equal(runDay({ ...G, maxTrades: 1 }, day(['AAA'])).trades.length, 1);
  assert.ok(Math.abs(r.net - r.trades.reduce((a, x) => a + x.net, 0)) < 0.011);
});

const days = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-07'].map((d) => day(['AAA'], d));
t('a new population is deterministic and has the full size', () => { const a = newPop(3), b = newPop(3); assert.deepEqual(a, b); assert.equal(a.genomes.length, POP); });
t('judging a day fills every genome history once and never twice', () => { const p = newPop(3); evaluate(p, days[0]); evaluate(p, days[0]); assert.ok(p.genomes.every((g) => g.hist.length === 1)); assert.deepEqual(p.days, [days[0].day]); });
t('no reproduction before 3 judged days', () => { const p = newPop(3); evaluate(p, days[0]); evaluate(p, days[1]); assert.deepEqual(reproduce(p, days.slice(0, 2), 1), []); assert.equal(p.gen, 0); });
t('reproduction keeps the best, replaces the rest, and newcomers arrive with a history', () => {
  const p = newPop(3); for (const d of days.slice(0, 4)) evaluate(p, d);
  const before = [...p.genomes].sort((a, b) => score(b) - score(a)).slice(0, KEEP).map((g) => g.id);
  const born = reproduce(p, days.slice(0, 4), 9);
  assert.equal(p.genomes.length, POP); assert.equal(born.length, POP - KEEP); assert.equal(p.gen, 1);
  for (const id of before) assert.ok(p.genomes.some((g) => g.id === id), 'elite kept');
  for (const g of p.genomes.filter((x) => born.includes(x.id))) { assert.equal(g.hist.length, 4); assert.ok(inRange(g.g)); }
});
t('storage round-trips a day through gzip', () => {
  const d = { ...day(['AAA']), symbols: day(['AAA']).symbols.map((s) => ({ ...s, bars: s.bars.map((b) => ({ ...b, t: new Date(Date.parse(b.t)).toISOString() })) })) };
  store.saveDay(d); const back = store.loadDay(d.day); assert.equal(back.symbols[0].bars.length, d.symbols[0].bars.length); assert.equal(back.symbols[0].bars[60].c, d.symbols[0].bars[60].c); assert.deepEqual(store.storedDays(), [d.day]);
  assert.equal(store.loadDay('2000-01-01'), null);
});
t('the report names the leader and the totals', () => {
  const p = newPop(3), d = days[0], res = evaluate(p, d), rep = buildReport(d, p, res, []);
  assert.ok(rep.text.includes('الطفل') && rep.text.includes(rep.leader.id)); assert.equal(rep.population.length, POP);
});
t('the universe file lists objects with the symbol in .s; both that and plain strings are read (a Monday run saw 0 symbols without this)', () => {
  const real = store.universeSyms({ symbols: [{ s: 'NVDA', pdc: 1 }, { s: 'ANT' }] });
  assert.ok(real.has('NVDA') && real.has('ANT') && real.size === 2);
  assert.ok(store.universeSyms({ symbols: ['AAA', 'BBB'] }).has('BBB'));
  assert.equal(store.universeSyms(null).size, 0);
  assert.equal(store.universeSyms({ symbols: [null, {}] }).size, 0);
});
console.log(`${n} tests`);
