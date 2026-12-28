// ROUNDS: the two daily signals and their order, the money, and whole rounds with a fake data client on a simulated clock.
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-'));
process.env.SIM_START = '2027-01-04T14:20:00Z'; process.env.SIM_SPEED = '6000'; // 09:20 New York, 100 minutes a second
const { signal, rsi14, openLeg, legNet, stopFill, Rounds, load, view, netOf, RULE, REL } = await import('../engine/rounds.js');
const { accountOf } = await import('../engine/account.js');
const { readJSON, writeJSON } = await import('../engine/store.js');
const { now, sleep, addDays, dowOf, fallbackSession } = await import('../engine/clock.js');

let pass = 0; const t = async (name, fn) => { await fn(); pass++; console.log('PASS', name); };
const sessionsTo = (end, n) => { const o = []; for (let d = end; o.length < n; d = addDays(d, -1)) if (dowOf(d) % 6 && fallbackSession(d)) o.unshift(d); return o; };
const DAY = '2027-01-04', DATES = sessionsTo('2026-12-31', 230);
// price path: base, then the last closes given from the end
const mk = (fn, v = 1e6) => DATES.map((d, i) => { const c = fn(DATES.length - 1 - i); return { t: `${d}T05:00:00Z`, o: c, h: c, l: c, c, v }; });
const strong = (k = 1) => (b) => k * (b > 80 ? 60 : b > 25 ? 130 : b === 0 ? 100 : 118);  // up, high 130, now 100: -23%, above the 200-day average (about 85)
const falling = (b) => (b >= 20 ? 100 : 100 - (20 - b) * 0.3);                           // -6% in 20 sessions
const world = () => ({ AAA: mk(strong(), 3e6), BBB: mk(strong(2), 5e6), CCC: mk(strong(), 1e6), WEAKA: mk(falling, 2e6), WEAKB: mk(falling, 2e6), PENNY: mk((b) => strong(0.08)(b), 9e7), THIN: mk(strong(), 1e5) });

await t('weak market: the two most traded strong, pulled-back stocks; cheap and thin ones never', () => {
  const s = signal(world(), DATES);
  assert.equal(s.kind, 'STRONG'); assert.equal(s.strong.weak, true); assert.equal(s.n, 5); assert.equal(s.strong.cands, 3); assert.deepEqual(s.picks.map((p) => p.s), ['BBB', 'AAA']);
  assert.equal(+s.picks[1].off.toFixed(4), +(100 / 130 - 1).toFixed(4));
});
await t('market not weak: no picks even with candidates', () => {
  const w = world(); for (let i = 0; i < 40; i++) w[`UP${i}`] = mk((b) => (b >= 20 ? 100 : 104), 2e6);
  const s = signal(w, DATES); assert.equal(s.strong.weak, false); assert.ok(s.strong.cands >= 3); assert.equal(s.kind, null); assert.deepEqual(s.picks, []);
});
await t('below the 200-day average, too small a fall, or a missing session: not a candidate', () => {
  const w = { ...world(), LOW: mk((b) => (b > 80 ? 200 : b > 25 ? 130 : 100), 9e6), NEAR: mk((b) => (b > 80 ? 60 : b > 25 ? 110 : 100), 9e6), GAP: mk(strong(), 9e6).filter((_, i) => i !== 200) };
  assert.deepEqual(signal(w, DATES).picks.map((p) => p.s), ['BBB', 'AAA']);
});
await t('too little history: says so instead of guessing', () => { assert.equal(signal(world(), DATES.slice(-40)).ok, false); });
await t('the money: 15% stop on half of 1000 dollars costs about 78 dollars', () => {
  const l = openLeg({ s: 'X', off: -0.2, above: 0.1, adv: 1e8 }, 50, 500, 'STRONG');
  assert.deepEqual([l.stop, l.shares, l.cost], [42.5, 10, 500]); assert.equal(legNet(l, 42.5), -77.35); assert.equal(legNet(l, 60), 97.65);
  assert.equal(stopFill(l, { o: 50, l: 43 }, false), null); assert.equal(stopFill(l, { o: 45, l: 42 }, false), 42.5); assert.equal(stopFill(l, { o: 40, l: 39 }, true), 40);
});

// Oversold and volatile: falls every session, a 6% range each day.
const wild = (fall, v) => DATES.map((d, i) => { const b = DATES.length - 1 - i, c = b >= 25 ? 100 : 100 * (1 - (fall * (25 - b)) / 25); return { t: `${d}T05:00:00Z`, o: c, h: c * 1.03, l: c * 0.97, c, v }; });
await t('RSI 14: Wilder, all falls is 0, all rises is 100, a mix by hand', () => {
  assert.equal(rsi14([5, 4, 3, 2]), 0); assert.equal(rsi14([1, 2, 3]), 100);
  assert.equal(+rsi14([10, 11, 10]).toFixed(4), +(100 - 100 / (1 + (13 / 14) / (1 / 14))).toFixed(4));
});
await t('a wide sell-off comes first: the two that fell most, five sessions', () => {
  const w = { ...world(), W1: wild(0.3, 2e6), W2: wild(0.5, 2e6), W3: wild(0.4, 2e6), W4: wild(0.6, 1e3) }, s = signal(w, DATES);
  assert.equal(s.strong.weak, true); assert.equal(s.kind, 'WASHOUT'); assert.deepEqual(s.picks.map((p) => p.s), ['W2', 'W3']); assert.equal(+s.washout.part.toFixed(4), 0.375); // the thin one never counts
});
await t('few oversold stocks among many are not a sell-off', () => {
  const w = { ...world(), W1: wild(0.3, 2e6) }; for (let i = 0; i < 30; i++) w[`OK${i}`] = mk(falling, 2e6);
  const s = signal(w, DATES); assert.equal(s.washout.on, false); assert.equal(s.kind, 'STRONG');
});

// One session on the simulated clock. minutes(sym, k) gives the price of minute k.
async function session(day, minutes, { start = '09:20' } = {}) {
  const base = Date.parse(`${day}T14:30:00Z`), shift = now() - Date.parse(`${day}T14:${start.slice(3)}:00Z`);
  const openMs = base + shift, flatMs = openMs + 385 * 60000, alerts = [], calls = [];
  const api = { async bars(syms, q) {
    calls.push(q); const o = {};
    if (q.timeframe === '1Day') { const all = { ...universe(), SPY: [...mk(() => 600), ...extra.map((d) => ({ t: `${d}T05:00:00Z`, o: 600, h: 600, l: 600, c: 600, v: 1e6 }))] }; for (const s of syms) if (all[s]) o[s] = q.adjustment === 'split' ? (splits[s] || []) : all[s].filter((b) => b.t.slice(0, 10) < day); return o; }
    const n = Math.floor((now() - openMs) / 60000);
    for (const s of syms) { o[s] = []; for (let k = 0; k <= Math.min(n, 389); k++) { const x = minutes(s, k), bt = openMs + k * 60000; if (bt >= Date.parse(q.start) - 59999) o[s].push({ t: new Date(bt).toISOString(), ...x }); } }
    return o; } };
  const sw = new Rounds({ api, day, openMs, flatMs, cfg: { capital: 1000, feePerSide: 1 }, equity: () => accountOf({ capital: 1000, rounds: load().rounds }).equity, free: () => accountOf({ capital: 1000, rounds: load().rounds }).free, symbols: () => Object.keys(universe()), alert: (m) => alerts.push(m), rule: { ...RULE, pollMs: 60000 } });
  await sw.run(); return { alerts, calls };
}
const px = (p) => ({ o: p, h: p, l: p, c: p }); const extra = [], splits = {}; let universe = world;

await t('the morning alert, the entry at the opening price, and nothing is bought twice', async () => {
  const { alerts, calls } = await session(DAY, (s) => px(s === 'BBB' ? 200 : 101));
  assert.match(alerts[0].title, /جهّز للافتتاح: BBB و AAA/); assert.match(alerts[1].title, /توصية شراء BBB و AAA/); assert.equal(alerts.length, 2);
  const r = load().rounds; assert.equal(r.length, 1); assert.equal(r[0].status, 'open'); assert.deepEqual(r[0].legs.map((l) => [l.sym, l.entry, l.stop]), [['BBB', 200, 170], ['AAA', 101, 85.85]]);
  assert.ok(calls.filter((q) => q.timeframe === '1Day').every((q) => q.feed === 'sip'));
});
await t('a later session: a gap under the stop leaves at the open; the other stock stays; no new round', async () => {
  extra.push(DAY);
  const { alerts } = await session('2027-01-05', (s, k) => px(s === 'BBB' ? 160 : 105));
  assert.equal(alerts.length, 1); assert.match(alerts[0].title, /بيع BBB/);
  const r = load().rounds; assert.equal(r.length, 1); assert.equal(r[0].session, 2); assert.equal(r[0].legs[0].exit, 160); assert.equal(r[0].legs[0].why, 'stop'); assert.equal(r[0].legs[1].status, 'open');
});
await t('a split while holding moves entry, stop and shares, not the money', async () => {
  extra.push('2027-01-05'); splits.AAA = [{ t: `${DAY}T05:00:00Z`, o: 50.5 }];
  const before = load().rounds[0].legs[1], { alerts } = await session('2027-01-06', () => px(52));
  const l = load().rounds[0].legs[1]; assert.equal(alerts.length, 1); assert.match(alerts[0].title, /تقسيم/);
  assert.deepEqual([l.entry, l.stop], [50.5, 42.925]); assert.ok(Math.abs(l.shares * l.entry - before.shares * before.entry) < 0.01); assert.equal(l.status, 'open');
});
await t('the tenth session sells before the close and the round ends; the account carries the result', async () => {
  extra.push('2027-01-06', '2027-01-07', '2027-01-08', '2027-01-11', '2027-01-12', '2027-01-13', '2027-01-14');
  const { alerts } = await session('2027-01-15', () => px(60));
  assert.match(alerts[0].title, /اليوم آخر يوم: AAA/); assert.match(alerts[1].title, /بيع AAA/);
  const r = load().rounds[0]; assert.equal(r.session, 10); assert.equal(r.status, 'done'); assert.equal(r.legs[1].why, 'time');
  const v = view(); assert.equal(v.round, null); assert.equal(v.trades, 2); assert.equal(v.wins, 1);
  assert.deepEqual(accountOf({ capital: 1000, rounds: load().rounds, dipNet: 18 }), { capital: 1000, equity: +(1018 + r.legs[0].net + r.legs[1].net).toFixed(2), open: 0, free: +(1018 + r.legs[0].net + r.legs[1].net).toFixed(2) });
});
await t('a sell-off round: a quarter of the account in each, sold on the fifth session; stopped out twice it ends that day', async () => {
  writeJSON(REL, { rounds: [], check: null }); extra.length = 0; universe = () => ({ ...world(), W1: wild(0.3, 2e6), W2: wild(0.5, 2e6), W3: wild(0.4, 2e6) });
  await session(DAY, () => px(50)); const r = load().rounds[0];
  assert.equal(r.kind, 'WASHOUT'); assert.equal(r.hold, 5); assert.deepEqual(r.legs.map((l) => [l.sym, l.cost]), [['W2', 250], ['W3', 250]]);
  assert.equal(accountOf({ capital: 1000, rounds: load().rounds }).free, 500);
  extra.push(DAY, '2027-01-05', '2027-01-06', '2027-01-07'); const { alerts } = await session('2027-01-08', () => px(55));
  assert.equal(load().rounds[0].status, 'done'); assert.equal(netOf(load().rounds), +(2 * (25 - 2 - 0.75)).toFixed(2)); assert.match(alerts[1].message, /انتهى اليوم 5/);
  writeJSON(REL, { rounds: [], check: null }); extra.length = 0; await session(DAY, (s, k) => px(k < 100 ? 50 : 40));
  assert.equal(load().rounds[0].status, 'done'); assert.ok(load().rounds[0].legs.every((l) => l.why === 'stop')); universe = world;
});
await t('an engine that starts long after the open skips the round and does not pretend it bought', async () => {
  writeJSON(REL, { rounds: [], check: null });
  const { alerts } = await session(DAY, () => px(100), { start: '09:50' });
  const r = load().rounds; assert.equal(r[0].status, 'done'); assert.equal(r[0].why, 'late'); assert.equal(r[0].legs.length, 0); assert.ok(!alerts.some((a) => /توصية شراء/.test(a.title)));
});
await t('without the real-time feed it does nothing', async () => {
  const s = new Rounds({ api: {}, day: DAY, openMs: now(), flatMs: now() + 1e6, cfg: { capital: 1000 }, equity: () => 1000, symbols: () => [], feed: 'iex' }); await s.run();
});
console.log(`rounds: ${pass} passed`);
