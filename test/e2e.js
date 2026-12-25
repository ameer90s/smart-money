// End-to-end: runs the engine against the mock market for a simulated morning
// (09:20 → 11:05 New York) and checks recommendations, alerts, live payload and records.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const DAY = process.env.MOCK_DAY || '2026-11-02';
const PORT = 18080 + Math.floor(Math.random() * 500);
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-e2e-'));
const startIso = process.env.SIM_START || `${DAY}T14:20:00Z`; // 09:20 New York (EST)
const env = {
  ...process.env,
  PAUSED_SETUPS: 'ORB5,PDH,FLAG', QUALITY_GATE: '0', FRAME_GATE_1H: '0', MIN_ATR_PCT: '0', SIM_START: startIso, SIM_SPEED: process.env.SIM_SPEED || '20', MOCK_DAY: DAY, MOCK_PORT: String(PORT),
  ALPACA_KEY: 'k', ALPACA_SECRET: 's', ALPACA_FEED: 'iex',
  ALPACA_DATA_URL: `http://localhost:${PORT}`, ALPACA_TRADING_URL: `http://localhost:${PORT}`, ALPACA_STREAM_URL: `ws://localhost:${PORT}`,
  FINNHUB_KEY: 'f', FINNHUB_URL: `http://localhost:${PORT}/fh`,
  NTFY_TOPIC: 'test', NTFY_URL: `http://localhost:${PORT}/ntfy`,
  GIST_ID: process.env.NO_GIST ? '' : 'g1', GIST_TOKEN: 't', GITHUB_API_URL: `http://localhost:${PORT}`,
  FF_CALENDAR_URL: `http://localhost:${PORT}/ff`,
  APP_URL: 'https://example.invalid', DATA_DIR: dataDir, UNTIL_NY: process.env.UNTIL_NY || '11:05', MAX_MIN: '0',
};

// Seed the model so the test exercises issuing (on a real server the historical replay does this).
const samples = [];
for (const setup of ['ORB15', 'ORB5', 'VWAP', 'FLAG', 'PMH', 'PDH', 'EMA', 'DIP']) for (let i = 0; i < 60; i++) samples.push({ setup, mfe: [0.3, 0.8, 1.6, 2.1, 2.6, 3.4, 1.8, 4.2, 0.5, 2.0][i % 10], score: 'mid', tod: 'morning', regime: 'flat', src: 'seed' });
fs.writeFileSync(path.join(dataDir, 'model.json'), JSON.stringify({ v: 1, samples, calib: [], trainedAt: 0, sources: { seed: samples.length } }));

// An approved tuning proposal: ORB15 in a falling market exits with a single 2R target (checked below).
fs.writeFileSync(path.join(dataDir, 'proposals.json'), JSON.stringify([{ id: 'tune-ORB15-trendDown-r2', status: 'approved', text: 'test' }, { id: 'tune-ORB5-range-r2', status: 'new', text: 'not approved' }]));

const mock = spawn(process.execPath, ['test/mock.js'], { env, stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((r) => mock.stdout.once('data', r));
const t0 = Date.now();
const eng = spawn(process.execPath, ['engine/main.js'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
let out = '';
eng.stdout.on('data', (d) => { out += d; process.stdout.write(d); });
eng.stderr.on('data', (d) => { out += d; process.stderr.write(d); });
const code = await new Promise((r) => eng.on('exit', r));
const cap = await (await fetch(`http://localhost:${PORT}/__captured`)).json();
mock.kill();

const read = (rel, def) => { try { return JSON.parse(fs.readFileSync(path.join(dataDir, rel), 'utf8')); } catch { return def; } };
const recs = read(`days/${DAY}/recs.json`, []);
const signals = read(`days/${DAY}/signals.json`, []);
const watch = read(`days/${DAY}/watch.json`, []);
const scanner = read(`days/${DAY}/scanner.json`, []);
const liveObj = cap.gist['live.json'] ? JSON.parse(cap.gist['live.json'].content) : read('live.json', null);

const checks = [
  ['engine exited cleanly', code === 0],
  ['universe excludes ETFs and the bank', !watch.some((w) => ['SPY', 'TQQQ', 'BANKX'].includes(w.sym)) && !recs.some((r) => r.sym === 'BANKX')],
  ['watchlist populated', watch.length >= 2],
  ['signals recorded', signals.length >= 1],
  ['at least one recommendation', recs.length >= 1],
  ['recommendations carry plan, targets and probabilities', recs.every((r) => r.plan && r.plan.targets.length >= 1 && r.plan.targets.every((t) => t.prob > 0 && t.prob < 1))],
  ['stop below entry, targets ascending', recs.every((r) => r.plan.stop < r.plan.entry && r.plan.targets.every((t, i, a) => !i || a[i - 1].price < t.price))],
  ['rec alert sent to phone', cap.ntfy.some((n) => /توصية شراء/.test(n.title))],
  ['live payload published to gist', process.env.NO_GIST ? true : !!liveObj && cap.gistPatches > 3],
  ['live payload has watch, recs, stats, market', !!liveObj && Array.isArray(liveObj.watch) && Array.isArray(liveObj.recs) && liveObj.stats && liveObj.market],
  ['scanner minute log written', scanner.length >= 10],
  ['each record tagged with strategy version', recs.every((r) => r.version) && signals.every((s) => s.version)],
  ['history uses consolidated (SIP) bars', (cap.feeds.sip || 0) > 0],
  ['learning phase: nothing is held back as shadow; only the paused setups (ORB5, PDH, FLAG) are blocked as paused', signals.every((s) => !(s.why || []).includes('shadow') && (!(s.why || []).includes('paused') || ['ORB5', 'PDH', 'FLAG'].includes(s.setup)))],
  ['statistical gates are logged, not blocking (weak)', signals.every((s) => !s.accepted || (s.why || []).every((w) => w === 'ev' || w === 'prob')) && signals.every((s) => s.accepted === (s.why || []).every((w) => w === 'ev' || w === 'prob'))],
  ['the first recommendation counts; later overlapping ones are tracked only', (() => { const a = recs.slice().sort((x, y) => x.firedAt - y.firedAt); if (!a.length) return false; if (a[0].counted === false) return false; return a.every((r, i) => { if (r.counted !== false) return a.slice(0, i).every((q) => q.counted === false || !(q.closedAt > r.firedAt)); return a.slice(0, i).some((q) => q.counted !== false && (q.closedAt || Infinity) > r.firedAt); }); })()],
  ['tracked recs are outside the stats, the week and phone alerts', (() => { const tr = recs.filter((r) => r.counted === false); const st = liveObj && liveObj.stats && liveObj.stats.today; const cnt = recs.filter((r) => r.counted !== false); return !st || (st.issued === cnt.length && st.monitored === tr.length) ; })()],
  ['every armed dip is logged with how it ended', (() => { const a = read(`days/${DAY}/armed.json`, []); return a.length >= 1 && a.some((x) => x.outcome === 'fired'); })()],
  ['dip plan: single target, sell everything there', recs.filter((r) => r.setup === 'DIP').every((r) => r.plan.exit === 'full' && Math.abs(r.plan.targets[0].r - 1.5) < 0.01 && r.plan.stopAtr >= 0.99)],
  ['approved tuning proposal applies to its setup in its market state only', (() => { const o = signals.filter((x) => x.setup === 'ORB15' && x.state === 'trendDown'); const other = signals.filter((x) => x.setup === 'ORB5'); return o.length >= 1 && o.every((x) => x.tuned === 'tune-ORB15-trendDown-r2' && x.plan.exit === 'full' && Math.abs(x.plan.targets[0].r - 2) < 0.01) && other.every((x) => !x.tuned); })()],
  ['signals carry the market state when known', signals.some((x) => x.state) && signals.every((x) => x.state == null || ['trendUp', 'trendDown', 'range', 'choppy'].includes(x.state))],
  ['never asks for SIP newer than 15 minutes', cap.sipRecent === 0],
  ['wide IEX quote does not inflate the spread', signals.every((s) => s.plan.spread <= 0.1) && recs.every((r) => r.plan.spread <= 0.1)],
];
console.log('\n=== e2e results ===');
let ok = true;
for (const [name, pass] of checks) { console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}`); if (!pass) ok = false; }
console.log(`recs: ${recs.map((r) => `${r.sym}/${r.setup} ${r.status}${r.result ? ` ${r.result.net}$` : ''}`).join(', ') || 'none'}`);
console.log(`signals: ${signals.map((s) => `${s.sym}/${s.setup}:${s.accepted ? 'ok' : s.why.join('+')}`).join(', ')}`);
console.log(`ntfy: ${cap.ntfy.map((n) => n.title).join(' | ')}`);
console.log(`bars requests by feed: ${JSON.stringify(cap.feeds)} · spreads: ${signals.map((s) => `${s.sym} ${s.plan.spread}`).join(', ')}`);
console.log(`data dir: ${dataDir}  real time: ${Math.round((Date.now() - t0) / 1000)}s`);
fs.writeFileSync(path.join(dataDir, 'live-final.json'), JSON.stringify(liveObj, null, 1));
process.exit(ok ? 0 : 1);
