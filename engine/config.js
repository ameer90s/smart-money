// Strategy defaults (version S1.0) and environment. Everything a viewer can change
// in the app's settings is merged on top of these at runtime (see live.js).
import path from 'node:path';

// Exit families the lab compares: 'mgmt' is the three-target management, the others sell everything at k·R.
export const EXIT_FAMILIES = { mgmt: null, r1: 1, r15: 1.5, r2: 2 };
export const EXIT_FAMILY_AR = { mgmt: 'إدارة بثلاثة أهداف', r1: 'هدف 1R (بيع كامل)', r15: 'هدف 1.5R (بيع كامل)', r2: 'هدف 2R (بيع كامل)' };
export const STATE_NAMES_AR = { trendUp: 'اتجاه صاعد', trendDown: 'اتجاه هابط', range: 'جانبي', choppy: 'متذبذب بشدة' };

export const VERSION = 'S1.3';
export const APP_VERSION = '1.3.3';

export const DEFAULTS = {
  capital: 1000,          // virtual account, USD
  feePerSide: 1,          // eToro commission per open/close, USD
  minPrice: 3,
  maxPrice: 200,
  minDollarVol: 5e6,      // SIP 20-day average dollar volume
  scanEverySec: 20,
  preScanEverySec: 60,
  watchMax: 10,
  watchEnter: 62,         // potential score to enter the watchlist
  watchExit: 45,          // score below which a name may leave
  watchMinDwellMin: 5,
  recFrom: '09:35',
  recTo: '15:30',
  flatAt: '15:55',
  maxRecsDay: 3,
  dailyLossStop: 15,      // USD; stops new recommendations for the day (used only when dailyLossStopR is 0)
  // 3 Dec 2026: the day stops after this many R lost (sum of counted results, in R). One stop-out costs 1R however wide the stop is,
  // while the dollar limit blocked the whole day after a single normal loss (avg loss $18 > $15). 0 returns to the dollar limit.
  dailyLossStopR: 2,
  cooldownLosses: 2,      // consecutive losses that pause recommendations for 30 min
  probMinT1: 0.45,        // minimum probability of reaching target 1 before the stop
  evMin: 0.15,            // minimum expected value (in R, after costs) of the chosen target
  rrMinNet: 1.5,          // target 1 reward:risk after costs
  costMult: 3,            // target 1 distance must cover round-trip costs this many times
  extMaxAtr5: 2.0,        // max distance above VWAP, in 5-minute ATRs
  stopAtrMin: 0.5,
  stopAtrMax: 1.5,
  spreadMaxPct: 0.2,        // 1 Dec 2026: tightened from 0.5 (Pro Scalper rule)
  spreadMaxR: 0.15,        // the live check: spread cost against the stop distance (= against the dollar risk, whatever the position size)
  // 10 Dec 2026: the spread gate no longer rejects on a percent of price (spreadMaxPct stays for the Pro Scalper shadow rule only).
  // A penny spread on a low-priced stock is a big percent but a tiny part of the risk; of 14 live signals the gate rejected, the 4 that
  // failed only the percent rule all ran (+0.29 to +2.74R) while those that failed the R rule were mostly losers. Percent keeps only an extreme guard.
  spreadGuardPct: 0.5,
  // 30 Dec 2026: ORB15 and EMAX also need a spread of at most 0.15% of the price. Their signals of Feb 2024 - Dec 2026 at the quoted prices, with the
  // live exit plan, 1000$ a trade after commission: one open trade at a time: -7899$ (1516 trades) as it was, -6114$ (1453) with the 3% stop limit, -1433$ (791) with both. 0 turns it off.
  tightSpreadPct: Number(process.env.TIGHT_SPREAD_PCT ?? 0.15),
  // 1 Dec 2026: Pro Scalper rule set, recorded on every signal as sig.pro ({ pass, fails }) and sig.chase (move since the
  // name entered the watchlist). Shadow only (proScalperGate false): it never blocks; set true to make it a hard gate.
  proScalperGate: false,
  // 2 Dec 2026: the chase rule alone is a hard gate (the other Pro Scalper rules stay shadow). A signal whose planned entry is more
  // than proChasePct above the price when the name entered the watchlist, or more than proChaseAtr 5-minute ATRs, is rejected with
  // reason 'chase' (still audited with its simulated outcome, so the rule keeps being measured). 1 Dec live: 3 chasers -2.99R, 2 others +2.22R.
  chaseGate: true,
  proMinNetUsd: 2,        // net profit of target 1 after fees, USD
  proMinNetRR: 0.75,      // net target-1 profit / net loss at the stop
  // 25 Dec 2026 (user: soften, don't cancel, and keep measuring): the % limit is off and the ATR limit goes from 0.5 to 2.
  // Dec live, ORB15/EMAX under «11» + support 6%: the 0.8% / 0.5 ATR rule cut the flow to 0.8 trades a session (zero from
  // 21 Dec) and its rejected signals were not losers on balance; the moves beyond ~2 ATR are the only ones it still stops.
  // Env: CHASE_PCT (a number turns the % limit back on), CHASE_ATR.
  proChasePct: process.env.CHASE_PCT ? Number(process.env.CHASE_PCT) : null, // entry price more than this % above the price when the name entered the watchlist (null = off)
  proChaseAtr: Number(process.env.CHASE_ATR ?? 2),       // ...or more than this many 5-minute ATRs above it
  confirmSec: 20,         // price must hold above the trigger this long
  buy04: process.env.BUY04 !== '0', // 30 Dec 2026: the separate 0.4% orders (engine/buy04.js); BUY04=0 turns them off
  timeStopMin: 60,
  // S1.3 — from the walk-forward lab (31 Oct): only the dip setup showed an edge before costs.
  // Learning phase (12 Nov): every setup may become a recommendation. The statistical gates (probability, expected
  // value) are still computed and logged but no longer block, because they did not separate winners from losers and
  // kept almost every signal out. The structural gates stay (stop, spread, extension, cost, window, market, earnings,
  // daily limits). A pause approved on an analyst proposal is recorded but not enforced. While a counted
  // recommendation is open, new ones are issued too, but only tracked (counted: false): they never enter the
  // weekly target, the balance or the daily limits, and send no phone alert.
  learnPhase: true,
  // 19 Dec 2026 (user): no monitoring-only recommendations. While a counted one is open, other accepted signals are
  // still recorded as signals (and audited) but no recommendation is issued for them.
  trackExtra: false,
  // 19 Dec 2026 (user): a signal needs the full 1-hour uptrend (price above the 1H EMA20 and EMA20 above EMA50, frame '11').
  // 90-day lab, ORB15+EMAX: '11' -0.14$/trade vs '10' -4.29$ and '00' -7.48$; last two weeks live: '11' +4.08$ vs others -3.49$.
  frameGate1h: process.env.FRAME_GATE_1H !== '0', // FRAME_GATE_1H=0 turns it off (the end-to-end test's mock day has no hourly bars)
  // 19 Dec 2026 (user): added one at a time. Step 1 (from 21 Dec): the entry must sit at least 6% above the nearest 4-hour
  // support (90-day lab on '11' trades: under 6% -3.41$/trade, -1.93 / -6.05 by half; 6%+ +0.97$, +0.85 / +1.20).
  // Next: ATR >= 1.4% of price (Tue 22 Dec), relative volume >= 1.3 (Wed 23 Dec).
  minSupportDistPct: Number(process.env.MIN_SUPPORT_DIST ?? 6),
  // 30 Dec 2026 (user: no far stop): no recommendation when the stop is more than 3% under the entry. Lab year to 24 Dec at the
  // quoted spreads, signals that pass the live spread check: over 3% 311 trades -2432$, 3% or less 800 trades -1325$.
  maxStopPct: Number(process.env.MAX_STOP_PCT ?? 3), // 0 turns it off
  learnProbFloor: 0.06,        // sanity floors for the learning phase: only the extreme tail is blocked (about the lowest 5%
  learnEvFloor: -1.2,          // of signals by probability and by expected value); the normal gates only log
  stateMinN: 30,               // a setup with at least this many cases in the current market state...
  stateBadEv: -0.15,           // ...and a shrunk mean below this takes no primary slot there: it is tracked only
  // 3 Dec 2026: recSetups is the set of setups that are looked for everywhere (also on names outside the watchlist) and audited;
  // who may actually recommend is decided by pausedSetups below (everything except EMAX and ORB15 is paused).
  recSetups: ['ORB5', 'ORB15', 'VWAP', 'FLAG', 'EMA', 'EMA20', 'EMA50', 'EMAX', 'DIP', 'PMH', 'PDH'],
  recMinN: 30,                 // other setups qualify once the model has this many trades for them...
  recMinEv: 0.10,              // ...and their expected value (R, shrunk, adjusted for the market state) reaches this
  // 28 Nov 2026 (lab: scale-out comparison, 6038 trades): a near first target at nearR·R sells a third and moves the stop to
  // break-even; the old targets stay for the rest. Same average result, more wins and smaller losses (plan A3).
  nearR: 1.25,
  // 4 Dec 2026: quality gate. A signal needs all three factors (market not down, price above the daily EMA50, 3+ stories in 24h).
  // Lab, 6751 trades: score 3 = +0.08R, 2 = -0.06R, 1 = -0.13R, 0 = -0.22R; EMAX and ORB15 at score 3: +0.15R, positive in three time blocks.
  // Unknown parts (data missing) do not block. QUALITY_GATE=0 turns the gate off (the end-to-end test); the score is recorded either way.
  qualityGate: process.env.QUALITY_GATE !== '0', minQuality: 2, qualityMinNews: 3,
  // One recommendation per stock per day, whatever the setup (the same stock fired up to five times a day and inflated the averages).
  onePerStockDay: true,
  // 5 Dec 2026 (approved): in a down market these setups may still recommend when the other two quality factors both hold
  // (price above the daily EMA50; news was dropped from the score on 5 Dec because 3+ stories a day left almost no signals).
  // Lab: down market + above EMA50 = -0.12R, n=234, negative in all three blocks. Allowed by the user's decision, judged live.
  downMarketOk: ['EMAX', 'ORB15'],
  // 3 Dec 2026: trailing stop for scale-out plans. Once price has reached afterR·R above entry the stop follows the high at a distance
  // of atrK 5-minute ATRs (clamped between minR and maxR times R, so it adapts to how volatile the name is), never below the existing
  // stop. Aim: stop profit leaking after the move has shown itself (KNTK 3.2R -> 1.8R, AEHR 1.7R -> 0.4R on 1 Dec).
  trail: { on: true, afterR: 1.0, atrK: 1.0, minR: 0.5, maxR: 1.5 },
  // 28 Nov 2026 (one week of live recs, 8 learning days): ORB5, PDH and FLAG are not recommended (tracked as shadow only);
  // at most sectorCapDay recommendations per sector per day; after stopStreakBrake stop-outs in a row no new ones that day.
  // 3 Dec 2026: only EMAX and ORB15 may recommend. The 90-day lab (with the trailing stop) put them closest to break-even net of spread:
  // EMAX -0.04/+0.04/+0.06R and ORB15 +0.01/+0.02/-0.05R in three blocks; EMA, EMA20, EMA50, VWAP and the rest were negative.
  // Paused setups are still detected, simulated and audited, so the lab and the live audit keep measuring them.
  // PAUSED_SETUPS (comma list) overrides it, used by the end-to-end test whose mock day was built around the older setups.
  pausedSetups: process.env.PAUSED_SETUPS != null ? process.env.PAUSED_SETUPS.split(',').filter(Boolean) : ['ORB5', 'VWAP', 'FLAG', 'DIP', 'PMH', 'PDH', 'EMA', 'EMA20', 'EMA50'],
  sectorCapDay: 3,
  stopStreakBrake: 3,
  fixedR: { DIP: 1.5 },        // single target at k·R, sell everything there (as tested in the lab)
  stopAtrMinBy: { DIP: 1.0 },  // per-setup minimum stop distance in 5-minute ATRs
  trialGross: true,            // trial week: probability/value gates before fees (fees still shown and charged)
  inplayMax: 20,               // names kept on the stream after leaving the watchlist (for the dip setup)
  touchFire: ['DIP'],          // these fire as in the lab: price touches the trigger within touchWindowMin of the
  touchWindowMin: 3,           // signal bar (no 20-second hold), and not more than 0.25R above it
  // Best setting per pattern found in the lab (31 Oct; chosen on the older 60 of 90 sessions, before
  // fees). Tracked as shadow only: matching live signals are tagged and their results recorded.
  profiles: [
    { id: 'ORB5-a', setup: 'ORB5', tod: [0, 30], minRvol: 2, minChg: 5, exit: 'r15', desc: 'أول 30 دقيقة · حجم ×2 وفوق · مرتفع 5% وفوق · هدف 1.5R', lab: { train: 0.09, test: -0.11 } },
    { id: 'ORB15-a', setup: 'ORB15', tod: [0, 30], maxExt: 0.5, minChg: 5, exit: 'mgmt', desc: 'أول 30 دقيقة · قريب من VWAP (أقل من 0.5 ATR) · مرتفع 5% وفوق', lab: { train: 0.40, test: 0.12 } },
    { id: 'VWAP-a', setup: 'VWAP', tod: [30, 120], regime: ['up'], maxExt: 1.0, maxRvol: 2, exit: 'mgmt', desc: '10:00–11:30 · السوق صاعد · قريب من VWAP (أقل من 1 ATR) · حجم أقل من ×2', lab: { train: 0.28, test: 0.59 } },
    { id: 'FLAG-a', setup: 'FLAG', regimeNot: ['down'], minChg: 5, exit: 'mgmt', desc: 'السوق مو هابط · مرتفع 5% وفوق', lab: { train: 0.07, test: 0.06 } },
    { id: 'EMA-a', setup: 'EMA', tod: [30, 1e9], maxRvol: 2, stopAtr: 1.0, exit: 'r2', desc: 'بعد 10:00 · حجم أقل من ×2 · وقف 1 ATR وفوق · هدف 2R', lab: { train: 0.04, test: 0.11 } },
    // ORB-Plus (shadow only, 22 Nov 2026): ORB15/ORB30, day change 8%+, stop at least 1% of price. Lab net R: about -0.07 in the test period; tracked live to compare with the recommendations.
    { id: 'ORBPLUS-15', setup: 'ORB15', minChg: 8, minStopPct: 1, exit: 'mgmt', desc: 'ORB15 · مرتفع 8% وفوق · وقف 1% من السعر وفوق', lab: { train: 0.0, test: -0.09 } },
    { id: 'ORBPLUS-30', setup: 'ORB30', minChg: 8, minStopPct: 1, exit: 'mgmt', desc: 'ORB30 · مرتفع 8% وفوق · وقف 1% من السعر وفوق', lab: { train: 0.0, test: -0.09 } },
  ],
  allowDoubtful: false,
  useNews: true,
  notifyRec: true,
  notifyMgmt: true,
  notifyBrief: true,
};

const env = process.env;
export const ENV = {
  alpacaFeed: (env.ALPACA_FEED || 'auto').toLowerCase(), // auto: real-time SIP if the plan allows it, else IEX; or force 'iex' / 'sip'
  alpacaKey: env.ALPACA_KEY || '',
  alpacaSecret: env.ALPACA_SECRET || '',
  alpacaData: env.ALPACA_DATA_URL || 'https://data.alpaca.markets',
  alpacaTrading: env.ALPACA_TRADING_URL || 'https://paper-api.alpaca.markets',
  alpacaStream: env.ALPACA_STREAM_URL || 'wss://stream.data.alpaca.markets',
  finnhubKey: env.FINNHUB_KEY || '',
  finnhubUrl: env.FINNHUB_URL || 'https://finnhub.io/api/v1',
  ntfyTopic: env.NTFY_TOPIC || '',
  ntfyUrl: env.NTFY_URL || 'https://ntfy.sh',
  gistId: env.GIST_ID || '',
  gistToken: env.GIST_TOKEN || '',
  githubApi: env.GITHUB_API_URL || 'https://api.github.com',
  anthropicKey: (env.ANTHROPIC_API_KEY || '').trim(),   // trimmed: a stray space or newline from pasting makes the key invalid
  anthropicModel: env.ANTHROPIC_MODEL || 'claude-sonnet-5-5',   // 1 Dec 2026: from haiku to the latest Sonnet
  anthropicEffort: env.ANTHROPIC_EFFORT || 'high',               // adaptive thinking effort: low, medium, high, xhigh, max
  anthropicUrl: env.ANTHROPIC_URL || 'https://api.anthropic.com',
  ffUrl: env.FF_CALENDAR_URL || 'https://nfs.faireconomy.media/ff_calendar_thisweek.json',
  appUrl: env.APP_URL || '',
  dataDir: path.resolve(env.DATA_DIR || 'data'),
  gitSync: env.GIT_SYNC === '1',
  runner: env.RUNNER_NAME || (env.GITHUB_ACTIONS ? 'github-actions' : 'server'),
  maxMin: Number(env.MAX_MIN || 0),          // 0 = run forever (VM); GitHub Actions sets ~350
  untilNy: env.UNTIL_NY || '',               // stop at this NY time (HH:MM), empty = never
  reasonFile: env.REASON_FILE || '',
};

// Grid searched for the dynamic stop (5-minute ATRs) and target (R multiples); also the bounds of any proposal.
export const DYN_STOPS = [0.5, 0.75, 1, 1.5, 2];
export const DYN_TARGETS = [1, 1.5, 2];
// Confirmation delays (minutes the price must hold above the trigger) searched by the lab; also the bounds of any proposal.
export const DYN_CONFIRM = [0, 1, 2, 3, 5];
