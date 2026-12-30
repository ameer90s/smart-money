// DROP12: touch detection, the plan, the caps, and a whole morning with a fake data client on a simulated clock.
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'dip-'));
process.env.SIM_START = '2026-12-28T14:29:00Z'; process.env.SIM_SPEED = '600'; // 09:29 New York, 10 minutes a second
const { DropTracker, spreadBefore, dipView, dropPlan, pickPool, usedThisWeek, netSoFar, Dip12, Book, FILE, RULE, SETUP } = await import('../engine/dip12.js');
const { DEFAULTS } = await import('../engine/config.js');
const { simulate } = await import('../engine/simulate.js');
const { now, sleep } = await import('../engine/clock.js');

let pass = 0; const t = async (name, fn) => { await fn(); pass++; console.log('PASS', name); };
const DAY = '2026-12-28', open = Date.parse(`${DAY}T14:30:00Z`), flat = Date.parse(`${DAY}T20:55:00Z`);
const bar = (k, o, h, l, c, v = 1000) => ({ t: new Date(open + k * 60000).toISOString(), o, h, l, c, v });
const flatBars = (n, p = 100) => Array.from({ length: n }, (_, k) => bar(k, p, p, p, p));

await t('the line uses the high of earlier minutes and the touch is reported once', () => {
  const b = [...flatBars(6), bar(6, 100, 110, 100, 109), bar(7, 109, 109, 96, 97)], tk = new DropTracker();
  const h = tk.scan(b, 97, open + 8 * 60000);
  assert.equal(+h.level.toFixed(4), 96.8); assert.equal(h.t, open + 7 * 60000);
  assert.equal(tk.scan(b, 90, open + 9 * 60000), null);
});
await t('a gap below the line fills at the open; nothing before the sixth minute', () => {
  assert.equal(new DropTracker().scan([...flatBars(6), bar(6, 80, 81, 79, 80)], 80, open + 7 * 60000).level, 80);
  assert.equal(new DropTracker().scan([...flatBars(3), bar(3, 80, 81, 79, 80)], 80, open + 4 * 60000), null);
});
await t('a forming minute: its new high does not move the line, a touch in it counts', () => {
  const tk = new DropTracker(), b = [...flatBars(6), bar(6, 100, 120, 100, 119)];
  assert.equal(tk.scan(b, 119, open + 6.5 * 60000), null); assert.equal(+tk.level.toFixed(2), 88);
  assert.equal(tk.scan(b, 119, open + 7 * 60000), null); assert.equal(+tk.level.toFixed(2), 105.6);
  assert.ok(tk.scan(b, 105, open + 7.2 * 60000));
});
await t('plan: +2% full exit, 15% stop, the whole account, held past an hour', () => {
  const p = dropPlan({ entry: 50, level: 50, spread: 0.05, equity: 1000 });
  assert.deepEqual([p.stop, p.targets[0].price, p.sizing.shares, p.targets[0].netUsd, p.maxBuy], [42.5, 51, 20, 18, 50.25]);
  const bars = [bar(20, 50, 50, 49, 49), bar(120, 49, 49, 45, 46), bar(200, 46, 51.2, 46, 51)];
  assert.equal(simulate(bars, open + 20 * 60000, p, { flatMs: flat, timeStopMin: Infinity }).reason, 't1');
});
await t('the spread before the touch: one value a second, the last quote stands, broken quotes ignored', () => {
  const T0 = open + 30 * 60000, q = (sec, bp, ap) => ({ t: new Date(T0 + sec * 1000).toISOString(), bp, ap });
  assert.equal(spreadBefore([], T0), null);
  assert.equal(+spreadBefore([q(-50, 99.8, 100)], T0).toFixed(3), 0.2);                                       // an old quote still stands
  assert.equal(+spreadBefore([q(-50, 99.8, 100), q(-10, 99, 100), q(-5, 0, 100), q(3, 90, 100)], T0).toFixed(3), 0.2); // 20 seconds at 0.2, 11 at 1; the later one is after the touch
  assert.equal(+spreadBefore([q(-50, 99.8, 100), q(-20, 99, 100)], T0).toFixed(3), 1);
});
await t('the pool: most unusual opening volume first, price and range limits', () => {
  const daily = {}, bars = {};
  for (const [s, v, pc] of [['A', 5e5, 50], ['B', 9e5, 50], ['C', 9e5, 4], ['D', 10, 50]]) {
    daily[s] = Array.from({ length: 21 }, (_, i) => ({ t: `2026-12-${String(i + 1).padStart(2, '0')}T05:00:00Z`, o: pc, h: pc + 1, l: pc - 1, c: pc, v: 1e6 }));
    bars[s] = Array.from({ length: 5 }, (_, k) => bar(k, pc, pc, pc, pc, v / 5));
  }
  assert.deepEqual(pickPool(bars, daily, DAY, open).map((x) => x.s), ['B', 'A']);
});
await t('two a week, one continuous account', () => {
  const r = (net) => ({ setup: SETUP, status: 'closed', result: { net } }), days = { '2026-12-25': [r(10)], '2026-12-28': [r(18)], '2026-12-29': [r(-150), { setup: 'ORB15', status: 'closed', result: { net: 99 } }] };
  assert.equal(usedThisWeek('2026-12-30', [], Object.keys(days), (d) => days[d]), 2);
  assert.equal(usedThisWeek('2027-01-04', [], Object.keys(days), (d) => days[d]), 0);
  assert.equal(netSoFar([], '2026-12-30', Object.keys(days), (d) => days[d]), -122);
});

// A morning: SPY climbs steadily; AAA falls 12% at 10:00 and recovers at 11:40; BBB falls at 9:38 (too early); CCC falls at 10:10 (second of the day).
const SP = {};
const path1 = (k) => (k < 30 ? 100 : k < 130 ? 87.9 : 90.5), early = (k) => (k < 8 ? 100 : 87), late = (k) => (k < 40 ? 100 : 87.8);
const P = { AAA: path1, BBB: early, CCC: late, SPY: (k) => 600 + k * 0.08 };
const mk = (s) => Array.from({ length: 385 }, (_, k) => { const p = P[s](k), q = k ? P[s](k - 1) : p; return bar(k, q, Math.max(p, q), Math.min(p, q), p, 1e6); });
const all = Object.fromEntries(Object.keys(P).map((s) => [s, mk(s)]));
const api = {
  async bars(syms, o) {
    if (o.timeframe === '1Day') return Object.fromEntries(syms.map((s) => [s, Array.from({ length: 20 }, (_, i) => ({ t: `2026-12-${String(i + 5).padStart(2, '0')}T05:00:00Z`, o: 100, h: 102, l: 98, c: s === 'SPY' ? 598 : 100, v: 1e6 }))]));
    const a = Date.parse(o.start), b = Date.parse(o.end), n = now();
    return Object.fromEntries(syms.map((s) => [s, all[s].filter((x) => Date.parse(x.t) >= a && Date.parse(x.t) <= b && Date.parse(x.t) + 60000 <= n)]));
  },
  async quotes(s, a, b) { const f = SP[s] || 0.002, o = []; for (let x = Date.parse(a); x <= Date.parse(b); x += 1000) { const p = P[s](Math.max(0, Math.floor((x - open) / 60000))); o.push({ t: new Date(x).toISOString(), bp: p * (1 - f), ap: p }); } return o; },
  async snapshots(syms) { const k = Math.max(0, Math.floor((now() - open) / 60000)); return Object.fromEntries(syms.map((s) => [s, { latestTrade: { p: P[s](k) } }])); },
};
await t('a whole morning: one recommendation at the line, sold at +2% after more than an hour', async () => {
  const alerts = [], sent = [], cfg = { ...DEFAULTS }, recs = new Book({ day: DAY, flatMs: flat, send: (m) => sent.push(m) });
  const d = new Dip12({ api, recs, list: ['AAA', 'BBB', 'CCC'].map((s) => ({ s, n: s, adv: 1e8 })), day: DAY, openMs: open, flatMs: flat, cfg, equity: () => 1000, alert: (m) => alerts.push(m) });
  const run = d.run();
  const guard = setTimeout(() => d.stop(), 25000); await run; clearTimeout(guard);
  const all1 = recs.all(); assert.equal(all1.length, 1, JSON.stringify(d.log.touches));
  const r = all1[0]; assert.equal(r.sym, 'AAA'); assert.equal(r.plan.entry, 88); assert.equal(r.status, 'closed'); assert.match(r.exitReason, /وصل الهدف/);
  assert.ok(r.closedAt - r.firedAt > 60 * 60000); assert.ok(r.result.net > 17 && r.result.net < 18.1, `${r.result.net}`);
  const why = Object.fromEntries(d.log.touches.map((x) => [x.s, x.why])); assert.ok(why.BBB.includes('window')); assert.ok(why.CCC.includes('day'));
  assert.equal(sent.length, 2); assert.match(sent[0].title, /🟧 هبوط 12% · اشترِ AAA/); assert.match(sent[0].message, /منفصلة/); assert.match(sent[0].message, /12:55 بعد منتصف الليل/); assert.match(sent[1].message, /\+17\./);
  assert.ok(alerts.every((m) => /🟧/.test(m.title)));
  assert.ok(fs.existsSync(path.join(process.env.DATA_DIR, 'days', DAY, `${FILE}.json`)) && !fs.existsSync(path.join(process.env.DATA_DIR, 'days', DAY, 'recs.json')), 'its own file, not the program\'s');
  const v = dipView(DAY); assert.equal(v.n, 1); assert.equal(v.wins, 1); assert.equal(v.week, 1); assert.equal(v.equity, +(1000 + r.result.net).toFixed(2)); assert.equal(v.today[0].sym, 'AAA');
});
await t('the same morning with a wide spread: the touch is written down, no recommendation', async () => {
  assert.equal(dipView('2026-12-20').n, 0);
  const d = new Dip12({ api, recs: { all: () => [], active: () => [] }, list: [], day: '2026-12-29', openMs: open, flatMs: flat, cfg: {}, equity: () => 1000, alert: () => {} });
  d.api = { ...api, quotes: async () => [{ t: new Date(open).toISOString(), bp: 99, ap: 100 }] };
  assert.deepEqual(await d.quote('AAA', open + 60000), { spread: 1, ask: 100, bid: 99 });
  d.api = { quotes: async () => { throw new Error('down'); } }; assert.equal((await d.quote('AAA', open)).spread, null);
});
await t('not at the target by the end: sold at the last bid; the emergency stop; one open trade; a restart finds it', async () => {
  const sent = [], D2 = '2026-12-30', B = new Book({ day: D2, flatMs: flat, send: (m) => sent.push(m) }), is = (sym) => B.issueHeld({ sym, setup: SETUP, label: 'x', plan: dropPlan({ entry: 50, level: 50, spread: 0.05, equity: 1000 }), reasons: [], snapshot: { spread: 0.2 } });
  assert.ok(is('AAA')); assert.equal(is('BBB'), null); B.onPrice('AAA', 49, open); B.flush();
  const again = new Book({ day: D2, flatMs: flat, send: (m) => sent.push(m) }); assert.equal(again.active().length, 1);
  const d = new Dip12({ api: { bars: async () => ({}), snapshots: async () => ({ AAA: { latestTrade: { p: 50.5 } } }) }, recs: again, list: [], day: D2, openMs: open, flatMs: flat, cfg: {}, equity: () => 1000, alert: () => {} });
  await d.finish(); const r = again.all()[0]; assert.equal(r.status, 'closed'); assert.match(r.exitReason, /آخر الجلسة/); assert.equal(r.result.net, +(20 * (50.5 * 0.999 - 50) - 2).toFixed(2)); assert.equal(sent.length, 2);
  const C = new Book({ day: '2026-12-31', flatMs: flat, send: () => {} }); C.issueHeld({ sym: 'S', setup: SETUP, label: 'x', plan: dropPlan({ entry: 50, level: 50, spread: 0.05, equity: 1000 }), reasons: [], snapshot: {} }); C.onPrice('S', 42, open); assert.equal(C.all()[0].result.net, -152);
});
await t('three lists that do not know each other', () => {
  const src = (f) => fs.readFileSync(new URL(`../engine/${f}.js`, import.meta.url), 'utf8');
  assert.ok(!/dip12/i.test(src('recs')) && !/dip12/i.test(src('buy04')) && !/dip12/i.test(src('audit')) && !/from '.\/(recs|buy04)\.js'/.test(src('dip12')));
  assert.ok(!/await rt\.dip\.run/.test(src('main')));
});
await t('IEX feed: the rule stays off', async () => {
  const d = new Dip12({ api, recs: null, list: [], day: DAY, openMs: open, flatMs: flat, cfg: {}, equity: () => 1000, alert: () => {}, feed: 'iex' }); await d.run(); assert.equal(d.pool, undefined);
});
await sleep(1); console.log(`${pass} tests`); process.exit(0);
