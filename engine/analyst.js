// Daily analyst: classifies why trades lost, finds missed opportunities, and proposes changes
// in any area (discovery, entry, stop, targets, timing, setups) with a what-if from recorded
// signals. Rule-based by default; adds a written report from Claude when a key is configured.
import { ENV, DEFAULTS, EXIT_FAMILIES, EXIT_FAMILY_AR, STATE_NAMES_AR, DYN_STOPS, DYN_TARGETS, DYN_CONFIRM } from './config.js';
import { request } from './http.js';
import { readJSON, writeJSON, dayRel, listDays } from './store.js';
import * as model from './model.js';
import { STATES } from './regime.js';
import { warn } from './log.js';
import { ny } from './clock.js';
import { CAP, usdNet, sigUsd } from './usd.js';
export { usdNet, sigUsd };

const CAUSE_AR = { noise: 'وقف داخل ضجيج السهم', ext: 'دخول ممتد بعد دفعة', market: 'السوق انعكس', late: 'اكتشاف متأخر', spread: 'سيولة أو سبريد', time: 'لم يتحرك (خروج بالوقت)', other: 'أخرى' };
const FAIL_AR = { support4h: 'قرب دعم 4 ساعات', frame1h: 'اتجاه الساعة', prob: 'الاحتمال', ev: 'القيمة المتوقعة', rr: 'العائد للمخاطرة', cost: 'التكلفة', stop: 'وقف بعيد', spread: 'السبريد', ext: 'الامتداد', window: 'خارج الوقت', max: 'الحد اليومي', dailyLoss: 'حد الخسارة', cooldown: 'التهدئة', dup: 'تكرار', earnings: 'يوم أرباح', market: 'السوق هابط', shadow: 'نمط للمراقبة فقط', paused: 'نمط موقوف بقرارك', chase: 'مطاردة (السعر ارتفع بعد دخول المراقبة)', busy: 'صفقة مفتوحة', quality: 'جودة الإشارة (السوق واليومي)', probFloor: 'احتمال شبه معدوم', evFloor: 'قيمة متوقعة سيئة جداً' };

// Arabic counted nouns: 3–10 take the plural, 11 and up the singular.
const cn = (k, plural, singular) => `${k} ${k >= 3 && k <= 10 ? plural : singular}`;

// 23 Dec 2026 (user): every figure the analyst reports AND judges on is net dollars at the fixed 1000$ size, not R
// (see usd.js). R is kept only as a reference in brackets.
// A lab row's net result in R (costs already taken off) → net dollars at 1000$.
const labUsd = (netR, R, e) => (typeof netR === 'number' && R > 0 && e > 0 ? netR * (CAP() / e) * R : 0);
const fu = (v, d = 2) => (v == null ? '—' : `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(d)}$`);
const fr2 = (v) => (v == null ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(2)}R`);
const meanOf = (v) => { const a = v.filter((x) => x != null); return a.length ? a.reduce((x, y) => x + y, 0) / a.length : null; };
const rnd = (v, d = 2) => (v == null ? null : +v.toFixed(d));

export function classifyLoss(x) {
  const sim = x.sim || x.sip || {};
  const p = x.plan || {};
  if (sim.reason === 'timestop' || (sim.reason === 'eod' && Math.abs(sim.r) < 0.3)) return 'time';
  if (sim.afterStopT1) return 'noise';
  if ((p.ext || 0) > 1.5 && (sim.mfe || 0) < 0.4) return 'ext';
  if (x.regime === 'down' || (x.snapshot && x.snapshot.market && x.snapshot.market.regime === 'down')) return 'market';
  const f = x.feats || (x.snapshot && x.snapshot.feats) || {};
  if ((f.chg || 0) > 15 || (f.rangeAtr || 0) > 1.6) return 'late';
  if (p.spread && p.R && p.spread / p.R > 0.12) return 'spread';
  return 'other';
}

// Signals from Monday up to this day (the week-to-date sample used for the Friday review).
function weekSig(day) {
  const monday = mondayOf(day);
  return listDays().filter((d) => d >= monday && d <= day).flatMap((d) => readJSON(dayRel(d, 'signals.json'), []));
}

function recent(nDays) {
  const days = listDays().slice(-nDays);
  const sig = [], recs = [];
  for (const d of days) {
    sig.push(...readJSON(dayRel(d, 'signals.json'), []));
    recs.push(...readJSON(dayRel(d, 'recs.json'), []));
  }
  return { days, sig, recs };
}

// Compare every filter on the same sample: how many signals it stopped, how many of those reached 1R,
// and what they would have earned. Accepted signals are the baseline. Sim data comes from the audit.
// First signal per stock per day only (the same stock fired up to five times a day and inflated the counts).
export function firstPerStockDay(sig) {
  const seen = new Set();
  return [...sig].sort((a, b) => (a.firedAt || 0) - (b.firedAt || 0)).filter((s) => { const k = `${s.day}|${s.sym}`; if (seen.has(k)) return false; seen.add(k); return true; });
}

// Each stock once a day for the evening report: the signal that passed the conditions if there is one, else the first.
export function oncePerStock(sig) {
  const by = new Map();
  for (const s of [...sig].sort((a, b) => (a.firedAt || 0) - (b.firedAt || 0))) { const k = `${s.day}|${s.sym}`, o = by.get(k); if (!o || (!o.accepted && s.accepted)) by.set(k, s); }
  return [...by.values()];
}
// Signals that passed the conditions without becoming a recommendation, with the reason in Arabic.
export function notIssuedWhy(s) {
  const x = s && s.accepted ? s.notIssued : null;
  return !x ? null : x.why === 'busy' ? `كانت صفقة ${x.by || ''} مفتوحة`.replace('  ', ' ') : x.why === 'state' ? 'النمط ضعيف في حالة السوق هذه' : 'سبب غير مسجل';
}

// Costs are not in sim.r (no spread, no commission), so these filters are never judged as "rejecting winners" from it.
const COST_FILTERS = new Set(['spread', 'cost', 'quality0']);

// Per filter, on the deduped sample: what the signals it stopped would have earned (net dollars at 1000$), in both halves of the window.
// Verdict: "protects" if they lose, "rejects winners" only if they win in BOTH halves with n >= 10 and beat the accepted baseline.
// Rules whose monitoring was stopped on 11 Dec 2026 (kept in the raw signal record only).
export const RETIRED_RULES = new Set(['prob', 'ev']);
export function filterAudit(sig, minN = 10) {
  const rows = firstPerStockDay(sig.filter((s) => s.sim && typeof s.sim.r === 'number' && sigUsd(s) != null));
  if (!rows.length) return [];
  const days = [...new Set(rows.map((s) => s.day))].sort();
  const cut = days[Math.floor(days.length / 2)];
  const avg = (xs) => meanOf(xs.map((s) => sigUsd(s)));
  const avgR = (xs) => meanOf(xs.map((s) => s.sim.r));
  const accepted = rows.filter((s) => s.accepted !== false);
  const base = avg(accepted);
  const by = {};
  for (const s of rows) if (s.accepted === false) for (const k of new Set(s.why && s.why.length ? s.why : ['other'])) (by[k] = by[k] || []).push(s);
  return Object.entries(by).map(([rule, a]) => {
    const h1 = a.filter((s) => s.day < cut), h2 = a.filter((s) => s.day >= cut);
    const r = avg(a), r1 = avg(h1), r2 = avg(h2);
    let verdict = 'few';
    if (a.length >= minN) verdict = r < 0 ? 'protects' : (r1 > 0 && r2 > 0 && (base == null || r > base) && !COST_FILTERS.has(rule)) ? 'rejects' : 'unclear';
    return { rule, n: a.length, avgUsd: rnd(r), avgR: rnd(avgR(a)), reached1R: a.filter((s) => s.sim.mfe >= 1).length, h1: rnd(r1), h2: rnd(r2), n1: h1.length, n2: h2.length, verdict };
  }).sort((x, y) => y.n - x.n);
}

// The factor card recorded with every signal: market, daily trend, news, and the 5m/15m/1H/4H flags.
export const FACTORS = [
  ['السوق ليس هابطاً', (s) => (s.quality ? s.quality.mkt : null)],
  ['فوق EMA50 اليومي', (s) => (s.quality ? s.quality.daily : null)],
  ['3 أخبار فأكثر (24س)', (s) => (s.quality && s.quality.news != null ? s.quality.news >= 3 : null)],
  ['5د: السعر فوق EMA9', (s) => fr(s, 'f5', 0)], ['5د: EMA9 فوق EMA20', (s) => fr(s, 'f5', 1)],
  ['15د: السعر فوق EMA9', (s) => fr(s, 'f15', 0)], ['15د: EMA9 فوق EMA20', (s) => fr(s, 'f15', 1)],
  ['1س: السعر فوق EMA20', (s) => fr(s, 'f1h', 0)], ['1س: EMA20 فوق EMA50', (s) => fr(s, 'f1h', 1)],
  ['4س: السعر فوق EMA20', (s) => fr(s, 'f4h', 0)], ['4س: EMA20 فوق EMA50', (s) => fr(s, 'f4h', 1)],
];
function fr(s, k, i) { const v = s.frames && s.frames[k] ? s.frames[k][i] : null; return v === '1' ? true : v === '0' ? false : null; }

// Per factor, on the deduped sample: average net dollars with the factor vs without, in both halves of the window.
// "helps" only when it is better in BOTH halves with at least 10 signals on each side; never applied by itself.
export function factorAudit(sig, minN = 10) {
  const rows = firstPerStockDay(sig.filter((s) => s.sim && typeof s.sim.r === 'number' && sigUsd(s) != null));
  if (!rows.length) return [];
  const days = [...new Set(rows.map((s) => s.day))].sort();
  const cut = days[Math.floor(days.length / 2)];
  const avg = (xs) => meanOf(xs.map((s) => sigUsd(s)));
  const avgR = (xs) => meanOf(xs.map((s) => s.sim.r));
  const out = [];
  for (const [name, f] of FACTORS) {
    const yes = rows.filter((s) => f(s) === true), no = rows.filter((s) => f(s) === false);
    if (!yes.length || !no.length || yes.length + no.length < 2 * minN) continue; // a constant factor has nothing to compare
    const d = (a, b) => (a.length >= minN / 2 && b.length >= minN / 2 ? avg(a) - avg(b) : null);
    const d1 = d(yes.filter((s) => s.day < cut), no.filter((s) => s.day < cut)), d2 = d(yes.filter((s) => s.day >= cut), no.filter((s) => s.day >= cut));
    const verdict = yes.length < minN || no.length < minN ? 'few' : d1 != null && d2 != null && d1 > 0 && d2 > 0 ? 'helps' : d1 != null && d2 != null && d1 < 0 && d2 < 0 ? 'hurts' : 'unclear';
    out.push({ name, nYes: yes.length, nNo: no.length, uYes: rnd(avg(yes)), uNo: rnd(avg(no)), rYes: rnd(avgR(yes)), rNo: rnd(avgR(no)), d1: rnd(d1), d2: rnd(d2), verdict });
  }
  return out;
}

// ---- This week's focus: entry timing / early detection, and targets / exits. Both are measured on live signals, deduped to the first per stock per day.
const ENTRY_FEATS = [
  ['body', 'جسم شمعة الاختراق'], ['closePos', 'إغلاق الشمعة قرب القمة'], ['volX', 'حجم شمعة الاختراق (×10 شموع)'], ['rngAtr', 'مدى الشمعة (ATR)'],
  ['comp', 'ضيق القاعدة قبلها (ATR، الأصغر أضيق)'], ['buyAll', 'ضغط الشراء منذ الافتتاح'], ['buy30', 'ضغط الشراء آخر 30 د'], ['buy10', 'ضغط الشراء آخر 10 د'], ['buySince', 'ضغط الشراء منذ دخول المراقبة'], ['gapR', 'تجاوز السعر للمشغّل (R)'], ['waitSec', 'ثواني الانتظار قبل اللمس'], ['riskAtr', 'مسافة الوقف (ATR)'],
];
const median = (v) => { const a = [...v].sort((x, y) => x - y); return a.length ? (a.length % 2 ? a[(a.length - 1) / 2] : (a[a.length / 2 - 1] + a[a.length / 2]) / 2) : null; };

// Share of entries that reversed at once (stopped inside 10 minutes without reaching +0.15R), overall and split by each entry feature at its median.
// A feature "protects" only when entries above the median reverse less (or more, "worsens") by at least 5 points in BOTH halves of the window, 8+ entries each side.
export function entryAudit(sig) {
  const rows = firstPerStockDay(sig.filter((s) => s.entryOut && s.sim && typeof s.sim.r === 'number'));
  if (!rows.length) return null;
  const days = [...new Set(rows.map((s) => s.day))].sort(), cut = days[Math.floor(days.length / 2)];
  const rate = (xs) => (xs.length ? xs.filter((s) => s.entryOut === 'instant').length / xs.length : null);
  const avg = (xs) => (xs.length ? xs.reduce((a, s) => a + s.sim.r, 0) / xs.length : null);
  const avgU = (xs) => meanOf(xs.map((s) => sigUsd(s)));
  const kinds = { instant: 0, reversal: 0, ran: 0, flat: 0 };
  for (const s of rows) kinds[s.entryOut] = (kinds[s.entryOut] || 0) + 1;
  const feats = [];
  for (const [k, name] of ENTRY_FEATS) {
    const have = rows.filter((s) => s.entry && typeof s.entry[k] === 'number');
    if (have.length < 20) continue;
    const med = median(have.map((s) => s.entry[k]));
    const hi = (xs) => xs.filter((s) => s.entry[k] > med), lo = (xs) => xs.filter((s) => s.entry[k] <= med);
    if (!hi(have).length || !lo(have).length) continue; // a constant feature has nothing to split
    const d = (xs) => (hi(xs).length >= 8 && lo(xs).length >= 8 ? rate(hi(xs)) - rate(lo(xs)) : null);
    const d1 = d(have.filter((s) => s.day < cut)), d2 = d(have.filter((s) => s.day >= cut));
    const verdict = d1 != null && d2 != null && d1 <= -0.05 && d2 <= -0.05 ? 'protects' : d1 != null && d2 != null && d1 >= 0.05 && d2 >= 0.05 ? 'worsens' : 'unclear';
    feats.push({ k, name, median: +med.toFixed(2), n: have.length, instantHi: +rate(hi(have)).toFixed(2), instantLo: +rate(lo(have)).toFixed(2), rHi: +avg(hi(have)).toFixed(2), rLo: +avg(lo(have)).toFixed(2), uHi: rnd(avgU(hi(have))), uLo: rnd(avgU(lo(have))), d1: d1 == null ? null : +d1.toFixed(2), d2: d2 == null ? null : +d2.toFixed(2), verdict });
  }
  return { n: rows.length, kinds, instantRate: +rate(rows).toFixed(2), feats };
}

// Every way of exiting on the same entries, in net dollars at 1000$ (spread and fees paid), against the live exit (sim.r).
// "better" = more dollars than the live exit in both halves, 10+ entries each. Sorted by dollars.
export const ARM_AR = { f1: 'خروج كامل عند 1R', f15: 'خروج كامل عند 1.5R', f2: 'خروج كامل عند 2R', f3: 'خروج كامل عند 3R', hold: 'إمساك حتى الإغلاق', trail: 'وقف متحرك (الحالي)', trailWide: 'وقف متحرك أوسع', trailTight: 'وقف متحرك أضيق', live: 'الإدارة الحالية (نصف عند الهدف 1)' };
export function exitArmsAudit(sig) {
  const rows = firstPerStockDay(sig.filter((s) => s.sim && s.sim.arms && s.plan && s.plan.R > 0));
  if (rows.length < 5) return null;
  const days = [...new Set(rows.map((s) => s.day))].sort(), cut = days[Math.floor(days.length / 2)];
  const cost = (s) => (s.plan.spread || 0) / s.plan.R;
  const rOf = (s, k) => (k === 'live' ? s.sim.r : typeof s.sim.arms[k] === 'number' ? s.sim.arms[k] : null);
  const valR = (s, k) => { const r = rOf(s, k); return r == null ? null : r - cost(s); };
  const val = (s, k) => sigUsd(s, rOf(s, k));
  const avg = (xs, k) => meanOf(xs.map((s) => val(s, k)));
  const avgR = (xs, k) => meanOf(xs.map((s) => valR(s, k)));
  const out = [];
  for (const k of ['live', 'f1', 'f15', 'f2', 'f3', 'hold', 'trail', 'trailWide', 'trailTight']) {
    const h1 = rows.filter((s) => s.day < cut), h2 = rows.filter((s) => s.day >= cut);
    const diff = (xs) => (xs.length >= 10 ? avg(xs, k) - avg(xs, 'live') : null);
    const d1 = diff(h1), d2 = diff(h2);
    out.push({ arm: k, name: ARM_AR[k], n: rows.length, avgUsd: rnd(avg(rows, k)), avgR: rnd(avgR(rows, k)), h1: rnd(avg(h1, k)), h2: rnd(avg(h2, k)), better: k !== 'live' && d1 != null && d2 != null && d1 > 0 && d2 > 0 });
  }
  return out.sort((a, b) => b.avgUsd - a.avgUsd);
}

// Pullback entry vs the breakout entry, same signals (first per stock per day), net of spread charged on each entry's own risk.
// "Per signal" counts an unfilled limit as 0$, so missed winners cost the pullback arms what they would have earned.
// Dollars at 1000$: a filled pullback buys more shares (lower price) on its own smaller stop.
export const PB_AR = { 0.25: 'حد شراء أدنى بـ0.25R', 0.5: 'حد شراء أدنى بـ0.5R (منتصف المسافة)', 0.75: 'حد شراء أدنى بـ0.75R (قرب الوقف)' };
export function entryTimingAudit(sig, minN = 10) {
  const rows = firstPerStockDay(sig.filter((s) => s.sim && s.sim.pb && s.sim.arms && s.plan && s.plan.R > 0));
  if (rows.length < minN) return null;
  const days = [...new Set(rows.map((s) => s.day))].sort(), cut = days[Math.floor(days.length / 2)];
  const liveR = (s) => (typeof s.sim.arms.trail === 'number' ? s.sim.arms.trail : s.sim.r);
  const live = (s) => sigUsd(s, liveR(s));
  const mean = (v) => meanOf(v);
  const out = [];
  for (const d of ['0.25', '0.5', '0.75']) {
    const pb = (s) => (s.sim.pb ? s.sim.pb[d] : null);
    const val = (s) => { const x = pb(s); return x && x.filled && typeof x.r === 'number' && x.R > 0 ? usdNet(x.r, x.R, s.plan.stop != null ? s.plan.stop + x.R : s.plan.entry, s.plan.spread || 0) : 0; };
    const filled = rows.filter((s) => pb(s) && pb(s).filled);
    const winners = rows.filter((s) => liveR(s) >= 1), missed = winners.filter((s) => !(pb(s) && pb(s).filled));
    const h1 = rows.filter((s) => s.day < cut), h2 = rows.filter((s) => s.day >= cut);
    const diff = (xs) => (xs.length >= minN ? mean(xs.map(val)) - mean(xs.map(live)) : null);
    const d1 = diff(h1), d2 = diff(h2);
    out.push({ depth: +d, name: PB_AR[d], n: rows.length, filledPct: +(filled.length / rows.length).toFixed(2), avgFilled: filled.length ? rnd(mean(filled.map(val))) : null, perSignal: rnd(mean(rows.map(val))), live: rnd(mean(rows.map(live))), winners: winners.length, missedWinners: missed.length, d1: d1 == null ? null : +d1.toFixed(2), d2: d2 == null ? null : +d2.toFixed(2), better: d1 != null && d2 != null && d1 > 0 && d2 > 0 });
  }
  return out;
}

// Simulated net dollars of a group of signals at 1000$ a trade: the spread is paid once and the round-trip fee (usd.js).
export function usdOf(list) {
  const v = list.filter((s) => s.sim && typeof s.sim.r === 'number').map((s) => sigUsd(s)).filter((x) => x != null);
  return v.length ? { usd: +v.reduce((a, b) => a + b, 0).toFixed(1), avgUsd: +(v.reduce((a, b) => a + b, 0) / v.length).toFixed(2) } : {};
}
export function filterCompare(sig) {
  const rows = firstPerStockDay(sig.filter((s) => s.sim && typeof s.sim.mfe === 'number'));
  const by = {};
  for (const s of rows) {
    const keys = s.accepted === false ? (s.why && s.why.length ? s.why : ['other']) : ['accepted', ...(s.weak || [])];
    for (const k of new Set(keys)) (by[k] = by[k] || []).push(s);
  }
  return Object.entries(by).map(([rule, a]) => ({
    rule, n: a.length,
    reached1R: a.filter((s) => s.sim.mfe >= 1).length,
    wins: a.filter((s) => typeof s.sim.r === 'number' && s.sim.r > 0).length,
    avgR: +(a.reduce((p, s) => p + (typeof s.sim.r === 'number' ? s.sim.r : 0), 0) / a.length).toFixed(2),
    ...usdOf(a),
  })).sort((x, y) => y.n - x.n);
}

// Monday of the week that contains this day (YYYY-MM-DD).
function mondayOf(day) {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

// Dollar view of closed recommendations (net after the fixed fee): average win vs average loss in dollars, and results by
// dollar risk per trade (risk at the stop without fees), because the R figure hides how different the trades are in size.
const USD_BANDS = [[0, 8], [8, 15], [15, 25], [25, 1e9]];
// want: 'counted' (default, the trades that count toward the account) or 'tracked' (issued while another trade was open: shown separately, never hidden).
export function usdStats(list, want = 'counted') {
  const c = (list || []).filter((r) => r.status === 'closed' && (want === 'tracked' ? r.counted === false : r.counted !== false) && r.result && typeof r.result.net === 'number');
  if (!c.length) return null;
  const w = c.filter((r) => r.result.net > 0), l = c.filter((r) => r.result.net <= 0);
  const avg = (a) => (a.length ? a.reduce((x, r) => x + r.result.net, 0) / a.length : 0);
  const aw = avg(w), al = avg(l), net = c.reduce((a, r) => a + r.result.net, 0);
  const bands = USD_BANDS.map(([lo, hi]) => {
    const b = c.filter((r) => { const u = r.plan && r.plan.sizing ? r.plan.sizing.riskUsd - (r.plan.sizing.fees || 0) : null; return u != null && u >= lo && u < hi; });
    return { lo, hi, n: b.length, net: b.reduce((a, r) => a + r.result.net, 0) };
  }).filter((b) => b.n);
  return { n: c.length, wins: w.length, net, avgWin: aw, avgLoss: al, ratio: al ? aw / Math.abs(al) : null, needWinRate: al && aw ? Math.abs(al) / (aw + Math.abs(al)) : null, bands };
}
const usdLine = (u, tag) => (u ? `${tag}: ${u.n} صفقات · الصافي ${u.net >= 0 ? '+' : '−'}${Math.abs(u.net).toFixed(2)}$ · متوسط الربح ${u.avgWin.toFixed(2)}$ مقابل متوسط الخسارة ${Math.abs(u.avgLoss).toFixed(2)}$${u.ratio != null ? ` (نسبة ${u.ratio.toFixed(2)}${u.ratio < 1 ? ' — الخسارة أكبر من الربح' : ''})` : ''}${u.needWinRate != null ? ` · نسبة الربح المطلوبة للتعادل ${Math.round(u.needWinRate * 100)}% وفعلية ${Math.round((u.wins / u.n) * 100)}%` : ''}.` : null);

export function rulesReport(day) {
  const { sig, recs } = recent(10);
  const today = { sig: sig.filter((s) => s.day === day), recs: recs.filter((r) => r.day === day) };
  const audited = sig.filter((s) => s.sim);
  const losers = audited.filter((s) => s.accepted !== false && s.sim.r < 0).slice(-40);
  const causes = {};
  for (const s of losers) { const c = classifyLoss(s); causes[c] = (causes[c] || 0) + 1; }
  const nL = losers.length || 1;
  const causeList = Object.entries(causes).sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ k, label: CAUSE_AR[k], pct: Math.round((v / nL) * 100), n: v }));

  const fa = filterAudit(sig).filter((x) => !RETIRED_RULES.has(x.rule));

  const bullets = [];
  const closed = today.recs.filter((r) => r.status === 'closed' && r.counted !== false);
  const tracked = today.recs.filter((r) => r.status === 'closed' && r.counted === false && r.result);
  const net = closed.reduce((a, r) => a + r.result.net, 0);
  const cnt = (k) => (k === 1 ? 'توصية واحدة' : k === 2 ? 'توصيتان' : `${k} توصيات`);
  bullets.push(closed.length ? `${cnt(closed.length)} اليوم: ${closed.filter((r) => r.result.net > 0).length} رابحة و${closed.filter((r) => r.result.net <= 0).length} خاسرة. الصافي ${net >= 0 ? '+' : ''}${net.toFixed(2)}$.` : 'ما صدرت توصيات اليوم.');
  { const u1 = usdLine(usdStats(today.recs), 'بالدولار اليوم'), u10 = usdStats(recs), u2 = usdLine(u10, 'بالدولار آخر 10 أيام');
    // Tracked-only trades (opened while a counted trade was open) are shown on their own line so they are not lost from view.
    const t1 = usdLine(usdStats(today.recs, 'tracked'), 'متتبعة فقط اليوم (لم تُحسب في الحساب)'), t10 = usdLine(usdStats(recs, 'tracked'), 'متتبعة فقط آخر 10 أيام');
    if (t1) bullets.push(t1);
    if (t10) bullets.push(t10);
    if (u1 && closed.length > 1) bullets.push(u1);
    if (u2) bullets.push(u2);
    if (u10 && u10.bands.length > 1) bullets.push(`حسب مخاطرة الصفقة بالدولار (آخر 10 أيام): ${u10.bands.map((b) => `${b.hi >= 1e9 ? `فوق ${b.lo}$` : `${b.lo}–${b.hi}$`}: ${b.n} صفقات ${b.net >= 0 ? '+' : '−'}${Math.abs(b.net).toFixed(1)}$`).join(' · ')}.`); }
  if (tracked.length) bullets.push(`توصيات للمراقبة فقط (ما دخلت الحساب): ${tracked.map((r) => `${r.sym} ${r.setup} ${typeof r.result.net === 'number' ? fu(r.result.net) : fr2(r.result.r)}`).join(' · ')}.`);
  for (const r of closed.filter((x) => x.result.net < 0)) bullets.push(`سبب خسارة ${r.sym}: ${CAUSE_AR[classifyLoss(r)]}.`);
  const tMissed = today.sig.filter((s) => !s.accepted && s.sim && s.sim.t1);
  if (tMissed.length) bullets.push(`فرص فاتت اليوم ووصلت الهدف 1: ${tMissed.slice(0, 4).map((s) => `${s.sym} ${fu(sigUsd(s))} (${(s.why || []).map((f) => FAIL_AR[f] || f).join('، ')})`).join(' · ')}.`);
  const tProf = today.sig.filter((s) => s.profile && s.profileSim);
  if (tProf.length) bullets.push(`إشارات طابقت أفضل إعداد لنمطها (للمراقبة): ${tProf.slice(0, 5).map((s) => `${s.sym} ${s.setup} ${fu(sigUsd(s, s.profileSim.r))}`).join(' · ')}.`);
  const tAll = today.sig.filter((s) => s.sim && sigUsd(s) != null);
  if (tAll.length) { const u = oncePerStock(tAll).map((s) => sigUsd(s)); bullets.push(`أسهم اليوم ${u.length} من ${tAll.length} إشارة (كل سهم مرة، بـ1000$، بالمحاكاة بعد السبريد والعمولة): المتوسط ${fu(meanOf(u))} والمجموع ${fu(u.reduce((a, b) => a + b, 0), 1)}.`); }
  const tHeld = today.sig.filter((s) => notIssuedWhy(s));
  if (tHeld.length) bullets.push(`مرّت من الشروط وما طلعت توصية: ${tHeld.slice(0, 6).map((s) => `${s.sym} ${s.setup}${s.sim && sigUsd(s) != null ? ` ${fu(sigUsd(s))}` : ''} (${notIssuedWhy(s)})`).join(' · ')}.`);

  // Daily filter audit: which filters protect and which reject winners (deduped, two halves, never auto-applied).
  const rej = fa.filter((x) => x.verdict === 'rejects'), prot = fa.filter((x) => x.verdict === 'protects');
  if (fa.length) {
    const fmt = (x) => `${FAIL_AR[x.rule] || x.rule} (${x.n}، ${fu(x.avgUsd)} للصفقة)`;
    bullets.push(`تدقيق الفلاتر (أول إشارة لكل سهم باليوم، آخر ${recent(10).days.length} أيام، لو دخلناها بـ1000$): ${prot.length ? `تحمي: ${prot.slice(0, 5).map(fmt).join('، ')}` : 'ما في فلتر ثبت إنه يحمي'}${rej.length ? `. ترفض رابحة بالنصفين: ${rej.slice(0, 4).map(fmt).join('، ')}` : '. ما في فلتر ثبت إنه يرفض رابحة بالنصفين'}.`);
  }
  const ea = entryAudit(sig), xa = exitArmsAudit(sig), pa = entryTimingAudit(sig);
  if (ea) {
    const k = ea.kinds, pct = (v) => Math.round((v / ea.n) * 100);
    bullets.push(`الدخول (أول إشارة لكل سهم، ${ea.n}): انعكاس فوري ${pct(k.instant)}% · انعكاس بعد ربح بسيط ${pct(k.reversal)}% · وصل 1R ${pct(k.ran)}% · بقي مكانه ${pct(k.flat)}%.`);
    const good = ea.feats.filter((f) => f.verdict === 'protects');
    if (good.length) bullets.push(`يقلل الانعكاس الفوري بالنصفين: ${good.slice(0, 3).map((f) => `${f.name} فوق ${f.median} (${Math.round(f.instantHi * 100)}% مقابل ${Math.round(f.instantLo * 100)}%)`).join('، ')}.`);
  }
  if (xa) {
    const best = xa[0], live = xa.find((x) => x.arm === 'live');
    bullets.push(`الخروج على نفس الدخولات (${best.n}، كل صفقة 1000$ بعد السبريد والعمولة): الأفضل ${best.name} ${fu(best.avgUsd)} للصفقة مقابل الحالي ${fu(live.avgUsd)}${xa.some((x) => x.better) ? `. تتفوق على الحالي بالنصفين: ${xa.filter((x) => x.better).map((x) => x.name).join('، ')}` : '. ما في طريقة تتفوق على الحالي بالنصفين'}.`);
  }
  if (pa) {
    const b = pa.reduce((x, y) => (y.perSignal > x.perSignal ? y : x));
    bullets.push(`الدخول عند تراجع قريب من الوقف (${pa[0].n} إشارة، 1000$ بعد السبريد والعمولة): ${pa.map((x) => `${x.depth}R: ملأ ${Math.round(x.filledPct * 100)}%، ${fu(x.perSignal)} لكل إشارة`).join(' · ')} مقابل الدخول الحالي ${fu(b.live)}. فات علينا ${b.missedWinners} من ${b.winners} رابحة (1R فأكثر) عند أفضلها${pa.some((x) => x.better) ? `. تتفوق بالنصفين: ${pa.filter((x) => x.better).map((x) => x.name).join('، ')}` : '. ما في عمق يتفوق بالنصفين'}.`);
  }
  const fct = factorAudit(sig);
  if (fct.length) {
    const fmt = (x) => `${x.name} (مع ${fu(x.uYes)}، بدون ${fu(x.uNo)} للصفقة)`;
    const h = fct.filter((x) => x.verdict === 'helps'), w = fct.filter((x) => x.verdict === 'hurts');
    bullets.push(`العوامل المسجلة: ${h.length ? `تفيد بالنصفين: ${h.slice(0, 4).map(fmt).join('، ')}` : 'ما في عامل ثبت إنه يفيد بالنصفين'}${w.length ? `. تضر بالنصفين: ${w.slice(0, 3).map(fmt).join('، ')}` : ''}.`);
  }
  const qs = firstPerStockDay(audited.filter((s) => s.quality));
  if (qs.length >= 10) {
    const g = (k) => qs.filter((s) => (s.quality.score || 0) + (s.quality.unknown || 0) >= k);
    const a3 = g(3), b = qs.filter((s) => (s.quality.score || 0) + (s.quality.unknown || 0) < 3);
    const m = (xs) => fu(meanOf(xs.map((s) => sigUsd(s))));
    bullets.push(`جودة الإشارة (1000$ للصفقة): الكاملة (3 من 3) ${a3.length} إشارة متوسطها ${m(a3)}، والأقل ${b.length} إشارة متوسطها ${m(b)}.`);
  }

  // Proposals with a what-if computed on recorded signals.
  const props = [];
  for (const x of fct.filter((y) => y.verdict === 'helps')) {
    props.push({ id: `factor-${x.name}`, aspect: 'العوامل', text: `فكّر بإضافة شرط «${x.name}»`, why: `الإشارات معه أفضل منها بدونه في نصفي الفترة (${fu(x.d1)} و${fu(x.d2)} للصفقة بـ1000$) على ${x.nYes} مقابل ${x.nNo} إشارة`, effect: 'يقلل التوصيات ويرفع جودتها. لا يُطبّق تلقائياً: يحتاج تعديلاً مني بعد موافقتك' });
  }
  // Entry and exit proposals from the live audits (never applied by themselves; the change is made by hand after approval).
  if (ea) for (const f of ea.feats.filter((x) => x.verdict === 'protects')) props.push({ id: `entry-${f.k}`, aspect: 'الدخول', text: `اشترط «${f.name}» فوق ${f.median} قبل الدخول`, why: `الدخولات فوق ${f.median} انعكست فوراً ${Math.round(f.instantHi * 100)}% مقابل ${Math.round(f.instantLo * 100)}% تحته، وبنفس الاتجاه في نصفي الفترة (${f.d1} و${f.d2})`, effect: 'يقلل الانعكاس الفوري ويقلل عدد التوصيات' });
  if (xa) for (const x of xa.filter((y) => y.better)) props.push({ id: `exit-${x.arm}`, aspect: 'الخروج', text: `جرّب «${x.name}» بدل الإدارة الحالية`, why: `على ${x.n} دخول، متوسطها ${fu(x.avgUsd)} للصفقة بـ1000$ بعد السبريد والعمولة، وتتفوق على الحالية في نصفي الفترة (${fu(x.h1)} و${fu(x.h2)})`, effect: 'يغيّر طريقة الخروج فقط. الدخول والفلاتر ما تتغير' });
  const avgU = (xs) => meanOf(xs.map((s) => sigUsd(s))) || 0;
  if ((causes.noise || 0) / nL >= 0.35 && losers.length >= 8) props.push({ id: 'stop-floor', aspect: 'الوقف', text: 'ارفع أقل مسافة للوقف من 0.5 إلى 0.7 ATR 5د مع تقليل الكمية', why: `${Math.round((causes.noise / nL) * 100)}% من آخر ${cn(losers.length, 'خسائر', 'خسارة')} كانت «${CAUSE_AR.noise}»: السهم ضرب الوقف ورجع وصل الهدف 1`, effect: 'وقف أبعد شوي يتحمل ضجيج السهم، والكمية تقل عشان تبقى المخاطرة نفسها بالدولار' });
  if ((causes.ext || 0) / nL >= 0.25 && losers.length >= 8) props.push({ id: 'ext-max', aspect: 'الدخول', text: 'خفّض أقصى امتداد عن VWAP من 2.0 إلى 1.5 ATR', why: `${Math.round((causes.ext / nL) * 100)}% من آخر ${cn(losers.length, 'خسائر', 'خسارة')} كانت «${CAUSE_AR.ext}»: الدخول جا بعد ما السهم ارتفع كثير عن متوسطه`, effect: 'يرفض الدخول لما يكون السهم ممتد، ويقل عدد التوصيات المتأخرة' });
  // A relax proposal only when the filter's rejected signals (one per stock per day) won in both halves of the window and beat the accepted ones.
  // 11 Dec 2026: prob and ev are no longer tracked as hypotheses (the predEv record replaces them): no relax proposals for them.
  for (const f of fa.filter((x) => x.verdict === 'rejects' && !RETIRED_RULES.has(x.rule))) {
    props.push({ id: `relax-${f.rule}`, aspect: f.rule === 'window' ? 'التوقيت' : f.rule === 'prob' || f.rule === 'ev' ? 'الاحتمال' : 'الاكتشاف', text: `راجع شرط «${FAIL_AR[f.rule] || f.rule}»: يرفض إشارات رابحة`, why: `${cn(f.n, 'إشارات', 'إشارة')} مرفوضة (أول إشارة لكل سهم باليوم) متوسطها ${fu(f.avgUsd)} للصفقة بـ1000$، ورابحة في نصفي الفترة (${fu(f.h1)} و${fu(f.h2)})`, effect: 'تخفيف هالشرط يزيد التوصيات. يُطبّق فقط بموافقتك، ونقيسه بعدها' });
  }
  // Pause proposals only for setups that can recommend. A one-target setup is judged on its
  // average result (time exits included), not on how often it reaches the target.
  const per = model.perSetup();
  for (const s of DEFAULTS.recSetups || []) {
    if ((DEFAULTS.fixedR || {})[s]) {
      const ex = model.expectancy(s);
      if (ex.n >= 30 && ex.ev < 0) props.push({ id: `pause-${s}`, aspect: 'النمط', text: `أوقف نمط ${s} مؤقتاً`, why: `متوسط النتيجة ${fr2(ex.ev)} قبل العمولة على ${cn(ex.n, 'حالات', 'حالة')} (يشمل الخروج بالوقت)، يعني خاسر`, effect: 'ما يطلع توصيات من هالنمط لين يرجع متوسطه موجب' });
    } else {
      const o = per[s];
      if (o && o.n >= 15 && o.t15 < 0.3) props.push({ id: `pause-${s}`, aspect: 'النمط', text: `أوقف نمط ${s} مؤقتاً`, why: `وصل 1.5R في ${Math.round(o.t15 * 100)}% بس من ${cn(o.n, 'حالات', 'حالة')}، والنمط اللي ما عنده أي ميزة يوصل تقريباً 40%`, effect: 'ما يطلع توصيات من هالنمط لين تتحسن أرقامه' });
    }
  }
  const byTod = {};
  for (const s of audited) (byTod[model.todBucket(s.minAfterOpen || 60)] = byTod[model.todBucket(s.minAfterOpen || 60)] || []).push(s);
  const TOD_AR = { open: 'أول 30 دقيقة', morning: 'الصباح', midday: 'منتصف اليوم', late: 'آخر الجلسة' };
  // -2$ a trade at 1000$ stands in for the old -0.2R (1R is about 10$ on the median stop).
  for (const [k, xs] of Object.entries(byTod)) if (xs.length >= 10 && avgU(xs) < -2) props.push({ id: `tod-${k}`, aspect: 'التوقيت', text: `شدّد الشروط في ${TOD_AR[k]}`, why: `إشارات ${TOD_AR[k]} متوسطها ${fu(avgU(xs))} للصفقة بـ1000$ على ${cn(xs.length, 'إشارات', 'إشارة')}، يعني خاسرة بالمتوسط`, effect: `توصيات أقل في ${TOD_AR[k]}، وتبقى بس الإشارات الأقوى` });

  props.push(...tuneProposals());
  props.push(...dynProposals());
  props.push(...extProposals());
  props.push(...confirmProposals());
  return { day, at: Date.now(), source: 'rules', bullets, causes: causeList, proposals: props, losers: losers.length, filters: filterCompare(sig), filterAudit: fa, factorAudit: fct, entryAudit: ea, exitArms: xa, entryTiming: pa, filtersWeek: filterCompare(weekSig(day)) };
}

const AUTH_WAYS = [
  { name: 'bearer', headers: (k) => ({ authorization: `Bearer ${k}`, 'anthropic-version': '2023-06-01' }) },
  { name: 'x-api-key', headers: (k) => ({ 'x-api-key': k, 'anthropic-version': '2023-06-01' }) },
  { name: 'bearer+version-2026-10-21', headers: (k) => ({ authorization: `Bearer ${k}`, 'anthropic-version': '2026-10-21' }) },
];

async function claudeReport(day, base) {
  if (!ENV.anthropicKey) return { error: 'ما فيه مفتاح ANTHROPIC_API_KEY' };
  const { recs, sig } = recent(5);
  const compact = {
    day, rules: base,
    recs: recs.filter((r) => r.day === day).map((r) => ({ sym: r.sym, setup: r.setup, at: r.firedNy || (r.firedAt && ny(r.firedAt).hm), sector: r.snapshot && r.snapshot.feats && r.snapshot.feats.sector, quality: r.quality, frames: r.frames, brk: r.entry, entryOut: r.entryOut, arms: r.sip && r.sip.arms, armsUsd: r.sip && r.sip.arms ? Object.fromEntries(Object.entries(r.sip.arms).filter(([, v]) => typeof v === 'number').map(([k, v]) => [k, +sigUsd(r, v).toFixed(2)])) : null, entry: r.plan.entry, stop: r.plan.stop, t: r.plan.targets.map((x) => [x.price, x.prob]), result: r.result, sip: r.sip && { r: r.sip.r, mfe: r.sip.mfe, reason: r.sip.reason }, feats: r.snapshot && r.snapshot.feats })),
    signals: sig.filter((s) => s.day === day && s.sim).slice(0, 40).map((s) => ({ sym: s.sym, setup: s.setup, at: s.firedNy, minAfterOpen: Math.round(s.minAfterOpen || 0), sector: s.feats && s.feats.sector, accepted: s.accepted, ...(notIssuedWhy(s) ? { notIssued: notIssuedWhy(s) } : {}), why: s.why, r: s.sim.r, mfe: s.sim.mfe, mae: s.sim.mae, ext: s.plan.ext, usd: sigUsd(s) == null ? null : +sigUsd(s).toFixed(2), usdPerR: s.plan.R && s.plan.entry ? +((CAP() / s.plan.entry) * s.plan.R).toFixed(2) : null, armsUsd: s.sim.arms ? Object.fromEntries(Object.entries(s.sim.arms).filter(([, v]) => typeof v === 'number').map(([k, v]) => [k, +sigUsd(s, v).toFixed(2)])) : null, spreadR: s.plan.R ? +((s.plan.spread || 0) / s.plan.R).toFixed(2) : null, riskPct: s.plan.entry ? +((s.plan.R / s.plan.entry) * 100).toFixed(2) : null, regime: s.regime, quality: s.quality, frames: s.frames, brk: s.entry, entryOut: s.entryOut, arms: s.sim.arms })),
    once: (() => { const o = oncePerStock(sig.filter((s) => s.day === day && s.sim && sigUsd(s) != null)); return { n: o.length, ...usdOf(o) }; })(),
    model: model.summary(),
  };
  const prompt = `أنت محلل تداول يومي لأسهم أمريكية شرعية (شراء فقط). هذه بيانات اليوم من برنامج Smart Money بصيغة JSON.\nحلّل أسباب الخسارة والفرص الضائعة واقترح تحسينات في أي جانب (الاكتشاف، التوقيت، نمط الدخول، الوقف، الأهداف، الإدارة، القطاعات)، وليس فقط تشديد أو تخفيف الشروط. كل صفقة بمبلغ ثابت 1000$. اكتب كل نتيجة ومتوسط ومقارنة بالدولار الصافي لكل صفقة 1000$ (بعد السبريد والعمولة)، واحكم على الأفضل والأسوأ بالدولار فقط. لا تكتب R إلا بين قوسين بعد الدولار عند الحاجة، لأن قيمة 1R بالدولار تختلف كثيراً بحسب بعد الوقف (usdPerR) فمتوسط R قد يعطي ترتيباً معاكساً للدولار. اعتمد على الأرقام فقط ولا تخترع ولا تحسب الدولار بنفسك: استخدم الحقول الجاهزة.\nمعنى الحقول: at = وقت الإشارة بتوقيت نيويورك، minAfterOpen = دقائق بعد الافتتاح، sector = القطاع، quality = عوامل الجودة (mkt السوق ليس هابطاً، daily فوق EMA50 اليومي، news عدد الأخبار في 24 ساعة وهو عدد وليس اتجاه الخبر)، frames = اتجاه الفريمات (كل فريم حرفان: الأول السعر فوق المتوسط السريع، الثاني السريع فوق البطيء، والشرطة = بيانات ناقصة)، brk = وصف شمعة الاختراق عند الإشارة، entryOut = كيف انتهى الدخول (instant انعكاس فوري، reversal انعكاس بعد ربح بسيط، ran وصل 1R، flat)، accepted = مرّت من الشروط فقط وليست توصية (التوصيات في recs وحدها)، notIssued = سبب عدم ظهورها كتوصية، once = كل سهم مرة واحدة (n وusd المجموع وavgUsd المتوسط) واستخدمه وحده لأي متوسط أو مجموع لإشارات اليوم، usd = صافي الإشارة بالدولار عند الخروج الحالي، usdPerR = قيمة 1R بالدولار لهذه الإشارة، armsUsd = صافي كل طريقة خروج بالدولار (f1 وf15 وf2 وf3 خروج كامل عند ذلك الهدف، hold حتى الإغلاق، trail* وقف متحرك)، arms = نفسها بالـR للمرجع فقط، result.net في التوصيات = الصافي الفعلي بالدولار، audits = تدقيقات جاهزة بنصفي الفترة وأرقامها بالدولار (avgUsd وh1 وh2 وd1 وd2 وperSignal وlive).\nتركيز هذا الأسبوع: (1) وقت الدخول والاكتشاف المبكر لتجنب الانعكاس الفوري قبل الهدف الأول، (2) حساب الأهداف وطرق الخروج. لا تقترح تأخير الدخول أو انتظار تثبيت السعر (جُرّب ونتيجته معروفة وسيئة). لكل مشكلة تذكرها اقترح حلاً محدداً قابلاً للقياس بالأرقام، وقل أي حقل أو نمط يتأثر.\nأرجع JSON فقط بالشكل: {"bullets":["..."],"proposals":[{"aspect":"...","text":"...","why":"السبب بالأرقام","effect":"شو بيتغير لو انطبق"}]} باللهجة الخليجية المختصرة.\n\n${JSON.stringify(compact)}`;
  try {
    // Sonnet 5.5: adaptive thinking at the configured effort (default high). 'disabled' and budget_tokens are rejected (400)
    // on this model. max_tokens covers thinking plus the answer, so it is generous.
    // max_tokens covers thinking plus the answer. 7 Dec: a bigger payload used the whole 16000 on thinking and the answer was cut,
    // which showed as "Unexpected end of JSON input". So: 32000 tokens, and one retry at a lower effort if the answer comes back cut or unreadable.
    const mkBody = (effort, maxTokens) => JSON.stringify({ model: ENV.anthropicModel, max_tokens: maxTokens, thinking: { type: 'adaptive' }, output_config: { effort }, messages: [{ role: 'user', content: prompt }] });
    const send = async (body) => {
      let rr, used = null, l401 = null;
      for (const a of AUTH_WAYS) {
        try {
          rr = await request(`${ENV.anthropicUrl}/v1/messages`, { method: 'POST', headers: { ...a.headers(ENV.anthropicKey), 'content-type': 'application/json' }, body, perMin: 5, tries: 2, timeout: 420000 });
          used = a.name; break;
        } catch (e) { if (e && e.status === 401) { l401 = e; continue; } throw e; }
      }
      if (!rr) throw l401;
      const bl = Array.isArray(rr.content) ? rr.content : [];
      const tx = bl.filter((c) => c.type === 'text').map((c) => c.text || '').join('');
      const a = tx.indexOf('{'), z = tx.lastIndexOf('}');
      let parsed = null;
      if (a >= 0 && z > a) { try { parsed = JSON.parse(tx.slice(a, z + 1)); } catch { parsed = null; } }
      const info = `stop=${rr.stop_reason || '-'}, blocks=${bl.map((c) => c.type).join(',') || '-'}, out=${(rr.usage && rr.usage.output_tokens) || '-'}${rr.error ? `, ${rr.error.type}: ${rr.error.message}` : ''}`;
      return { j: parsed, used, info };
    };
    let got = await send(mkBody(ENV.anthropicEffort, 32000));
    if (!got.j) {
      warn('claude analyst', `first answer unreadable (${got.info}); retrying at medium effort`);
      const second = await send(mkBody('medium', 32000));
      if (!second.j) throw new Error(`رد Claude غير مقروء (${got.info}) ثم (${second.info})`);
      got = second;
    }
    const authUsed = got.used, j = got.j;
    return { auth: authUsed, bullets: (j.bullets || []).slice(0, 8), proposals: (j.proposals || []).slice(0, 6).map((p, i) => ({ id: `ai-${day}-${i}`, aspect: p.aspect, text: p.text, why: p.why, effect: p.effect, by: 'claude' })) };
  } catch (e) {
    // Keep the reason in the report so a failed key, empty balance or bad model name is visible
    // (the HTTP error carries the status and the start of Anthropic's message, never the key).
    warn('claude analyst', e);
    return { error: (String((e && e.message) || e).slice(0, 200) + ' | ' + keyShape(ENV.anthropicKey)).slice(0, 300) };
  }
}

// Shape of the key only, never the key: length, prefix check and stray characters. Tells a wrong paste from a dead key.
export function keyShape(k) {
  if (!k) return 'مفتاح: فاضي (السر ما وصل للبرنامج)';
  const bits = [`طول ${k.length}`, k.startsWith('sk-ant-') ? 'بداية sk-ant- صحيحة' : 'البداية مب sk-ant-', `آخر 4 أحرف: ${k.slice(-4)}`];
  if (/^apikey_/.test(k)) bits.push('هذا رقم المفتاح (apikey_) مب المفتاح نفسه');
  if (/\s/.test(k)) bits.push('فيه مسافات');
  if (/["'`]/.test(k)) bits.push('فيه علامات اقتباس');
  return 'مفتاح: ' + bits.join('، ');
}

// Every audited signal, grouped by setup and market state. Only cells with enough signals can name a best setup.
export function strategyTable() {
  const sig = listDays().flatMap((d) => readJSON(dayRel(d, 'signals.json'), [])).filter((s) => s.sim && typeof s.sim.r === 'number' && s.regime);
  const cells = {};
  for (const s of sig) {
    const k = `${s.setup}|${s.regime}`;
    const c = (cells[k] = cells[k] || { setup: s.setup, regime: s.regime, n: 0, reached1R: 0, wins: 0, sumR: 0, sumU: 0, nU: 0 });
    c.n++; c.sumR += s.sim.r; if (s.sim.mfe >= 1) c.reached1R++; if (s.sim.r > 0) c.wins++;
    { const u = sigUsd(s); if (u != null) { c.sumU += u; c.nU++; } }
  }
  const MIN_N = 20;
  // Ranked by net dollars a trade at 1000$ (23 Dec 2026); avgR stays as a reference.
  const uOf = (c) => (c.nU ? +(c.sumU / c.nU).toFixed(2) : null);
  const rows = Object.values(cells).map((c) => ({ setup: c.setup, regime: c.regime, n: c.n, reached1R: Math.round((c.reached1R / c.n) * 100), win: Math.round((c.wins / c.n) * 100), avgUsd: uOf(c), avgR: +(c.sumR / c.n).toFixed(2) })).sort((a, b) => (b.avgUsd ?? -1e9) - (a.avgUsd ?? -1e9));
  const best = {};
  for (const g of ['up', 'flat', 'down']) {
    const cand = rows.filter((r) => r.regime === g && r.n >= MIN_N);
    best[g] = cand.length && cand[0].avgUsd > 0 ? { setup: cand[0].setup, n: cand[0].n, avgUsd: cand[0].avgUsd, avgR: cand[0].avgR } : null;
  }
  // The same table by the finer market state (trend up/down, sideways, choppy). Signals logged before the
  // state existed have none; they are only in the table above.
  const stCells = {};
  for (const s of sig) {
    if (!s.state) continue;
    const k = `${s.setup}|${s.state}`;
    const c = (stCells[k] = stCells[k] || { setup: s.setup, state: s.state, n: 0, reached1R: 0, wins: 0, sumR: 0, sumU: 0, nU: 0 });
    c.n++; c.sumR += s.sim.r; if (s.sim.mfe >= 1) c.reached1R++; if (s.sim.r > 0) c.wins++;
    { const u = sigUsd(s); if (u != null) { c.sumU += u; c.nU++; } }
  }
  const stRows = Object.values(stCells).map((c) => ({ setup: c.setup, state: c.state, n: c.n, reached1R: Math.round((c.reached1R / c.n) * 100), win: Math.round((c.wins / c.n) * 100), avgUsd: uOf(c), avgR: +(c.sumR / c.n).toFixed(2) })).sort((a, b) => (b.avgUsd ?? -1e9) - (a.avgUsd ?? -1e9));
  const bestState = {};
  for (const g of ['trendUp', 'trendDown', 'range', 'choppy']) {
    const cand = stRows.filter((r) => r.state === g && r.n >= MIN_N);
    bestState[g] = cand.length && cand[0].avgUsd > 0 ? { setup: cand[0].setup, n: cand[0].n, avgUsd: cand[0].avgUsd, avgR: cand[0].avgR } : null;
  }
  return { at: Date.now(), minN: MIN_N, rows, best, stateRows: stRows, bestState };
}

// Per (setup, market state): the exit that did best on the older sessions of the lab and still beats the
// current exit on the newer ones (out of sample), net of costs. Needs lab rows that carry the market state
// ('st'), which exist from the first lab run after the state was added. Proposals only; the user approves.
export function tuneProposals(opts = {}) {
  const { minTrain = 40, minTest = 20, margin = 0.5 } = opts; // margin in dollars a trade at 1000$
  const lab = readJSON('lab/trades-latest.json', null);
  if (!lab || !Array.isArray(lab.rows) || !lab.testFrom) return [];
  const cells = {};
  for (const r of lab.rows) {
    if (!r.st || !r.x || !r.ty) continue;
    (cells[`${r.ty}|${r.st}`] = cells[`${r.ty}|${r.st}`] || []).push(r);
  }
  // lab exit results are gross R; take off fees and spread (in R of this row's own stop) so every figure is net
  const costR = (r) => (r.R > 0 && r.e ? (2 * DEFAULTS.feePerSide / Math.max(1, DEFAULTS.capital / r.e) + (r.sp || 0.01)) / r.R : 0);
  const mean = (xs, f) => xs.reduce((a, r) => a + labUsd(r.x[f] - costR(r), r.R, r.e), 0) / xs.length; // net $ a trade at 1000$
  const out = [];
  for (const [key, xs] of Object.entries(cells)) {
    const [ty, st] = key.split('|');
    const tr = xs.filter((r) => r.d < lab.testFrom), te = xs.filter((r) => r.d >= lab.testFrom);
    if (tr.length < minTrain || te.length < minTest) continue;
    const cur = (DEFAULTS.fixedR || {})[ty] ? Object.keys(EXIT_FAMILIES).find((f) => EXIT_FAMILIES[f] === DEFAULTS.fixedR[ty]) || 'mgmt' : 'mgmt';
    const fams = Object.keys(EXIT_FAMILIES).filter((f) => tr.every((r) => typeof r.x[f] === 'number') && te.every((r) => typeof r.x[f] === 'number'));
    if (!fams.includes(cur)) continue;
    const best = fams.slice().sort((a, b) => mean(tr, b) - mean(tr, a))[0];
    if (best === cur) continue;
    const gain = mean(te, best) - mean(te, cur);
    if (gain < margin || mean(te, best) <= 0) continue; // must also make money net of costs, not just lose less
    out.push({
      id: `tune-${ty}-${st}-${best}`, aspect: 'النمط وشكل السوق',
      text: `في سوق «${STATE_NAMES_AR[st] || st}» غيّر خروج ${ty} من «${EXIT_FAMILY_AR[cur]}» إلى «${EXIT_FAMILY_AR[best]}»`,
      why: `الأفضل على الجلسات القديمة (${tr.length} صفقة): ${fu(mean(tr, best))} للصفقة بـ1000$ مقابل ${fu(mean(tr, cur))}. وعلى الجلسات الأحدث (${te.length} صفقة، خارج العينة): ${fu(mean(te, best))} مقابل ${fu(mean(te, cur))} بعد السبريد والعمولة`,
      effect: `إذا انطبق، ${ty} في هذا الشكل من السوق يخرج بـ«${EXIT_FAMILY_AR[best]}». غيره ما يتغير، وتقدر ترجعه برفض الاقتراح`,
      by: 'rules', unit: 'usd', gain: +gain.toFixed(3), expect: +mean(te, best).toFixed(3),
    });
  }
  return out.sort((a, b) => b.gain - a.gain).slice(0, 6);
}

// Dynamic stop and target per (setup, market state): the (stop in ATRs, target in R) pair from the lab grid that did
// best, net of costs, on the older sessions and still beats the current setting on the newer ones (out of sample).
// Shrinkage: a cell's mean is pulled toward the pooled mean of its setup (weight n/(n+k)) so small cells cannot
// win on noise. Bounds are the grid itself. Proposals only; the user approves each.
export function dynProposals(opts = {}) {
  const { minTrain = 40, minTest = 20, margin = 0.5, shrinkK = 30 } = opts; // margin in dollars a trade at 1000$
  const lab = readJSON('lab/trades-latest.json', null);
  if (!lab || !Array.isArray(lab.rows) || !lab.testFrom) return [];
  const cap = DEFAULTS.capital, fee = 2 * DEFAULTS.feePerSide;
  const net = (r, si, ki) => {
    const sa = DYN_STOPS[si], Rg = sa * r.a5;
    if (!(Rg > 0) || !r.e) return null;
    const cps = fee / Math.max(1, cap / r.e) + (r.sp || 0.01);
    return labUsd(r.g[si][ki] - cps / Rg, Rg, r.e); // net $ a trade at 1000$ on this grid stop
  };
  const ok = (r) => Array.isArray(r.g) && r.g.length === DYN_STOPS.length && r.a5 > 0;
  const rowsBy = {};
  for (const r of lab.rows) if (ok(r) && r.ty && r.st) (rowsBy[r.ty] = rowsBy[r.ty] || []).push(r);
  const out = [];
  for (const [ty, all] of Object.entries(rowsBy)) {
    const pooled = (si, ki, rs) => { const v = rs.map((r) => net(r, si, ki)).filter((x) => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0; };
    const trAll = all.filter((r) => r.d < lab.testFrom);
    for (const st of STATES) {
      const xs = all.filter((r) => r.st === st);
      const tr = xs.filter((r) => r.d < lab.testFrom), te = xs.filter((r) => r.d >= lab.testFrom);
      if (tr.length < minTrain || te.length < minTest) continue;
      const shr = (si, ki) => { const n = tr.length; return (n * pooled(si, ki, tr) + shrinkK * pooled(si, ki, trAll)) / (n + shrinkK); };
      const curS = DEFAULTS.stopFixedAtr && DEFAULTS.stopFixedAtr[ty] ? DYN_STOPS.indexOf(DEFAULTS.stopFixedAtr[ty]) : 2; // 1 ATR is the grid's reference
      const fk = (DEFAULTS.fixedR || {})[ty];
      const curK = fk ? DYN_TARGETS.indexOf(fk) : 1;
      if (curS < 0 || curK < 0) continue;
      let best = null;
      for (let si = 0; si < DYN_STOPS.length; si++) for (let ki = 0; ki < DYN_TARGETS.length; ki++) {
        const v = shr(si, ki);
        if (!best || v > best.v) best = { si, ki, v };
      }
      if (best.si === curS && best.ki === curK) continue;
      const gain = pooled(best.si, best.ki, te) - pooled(curS, curK, te);
      if (gain < margin || pooled(best.si, best.ki, te) <= 0) continue; // must make money net, not just lose less
      const S = DYN_STOPS[best.si], K = DYN_TARGETS[best.ki];
      out.push({
        id: `dyn-${ty}-${st}-s${String(S).replace('.', '_')}-k${String(K).replace('.', '_')}`, aspect: 'وقف وهدف ديناميكي',
        text: `في سوق «${STATE_NAMES_AR[st] || st}» خلّ وقف ${ty} ${S} ATR وهدفه ${K}R`,
        why: `الأفضل على الجلسات القديمة (${tr.length} صفقة): ${fu(pooled(best.si, best.ki, tr))} للصفقة بـ1000$. وعلى الأحدث (${te.length} صفقة، خارج العينة): ${fu(pooled(best.si, best.ki, te))} مقابل ${fu(pooled(curS, curK, te))} للإعداد الحالي، بعد السبريد والعمولة`,
        effect: `${ty} في هذا الشكل من السوق يستخدم وقف ${S} ATR وهدف ${K}R بدل الإعداد الحالي. غيره ما يتغير`,
        by: 'rules', unit: 'usd', gain: +gain.toFixed(3), expect: +pooled(best.si, best.ki, te).toFixed(3),
      });
    }
  }
  return out.sort((a, b) => b.gain - a.gain).slice(0, 6);
}

// The approved dynamic proposal (dyn-<SETUP>-<state>-s<stop>-k<target>) for this setup in this market state, if any.
export function dynFor(setupType, state) {
  if (!state) return null;
  for (const p of readJSON('proposals.json', [])) {
    if (p.status !== 'approved') continue;
    const m = /^dyn-([A-Z0-9]+)-(trendUp|trendDown|range|choppy)-s(\d+(?:_\d+)?)-k(\d+(?:_\d+)?)$/.exec(String(p.id));
    if (m && m[1] === setupType && m[2] === state) return { id: p.id, stopAtr: +m[3].replace('_', '.'), k: +m[4].replace('_', '.') };
  }
  return null;
}

// Dynamic extension cap per (setup, market state): the largest distance from VWAP (in 5-minute ATRs) a signal may
// have, chosen from the lab rows. A tighter cap is proposed only when dropping the more extended trades raises the
// net mean on the older sessions AND on the newer ones (out of sample), and keeps at least a third of the trades.
export function extProposals(opts = {}) {
  const { minTrain = 40, minTest = 20, margin = 0.5, caps = [0.5, 1, 1.5, 2, 3] } = opts; // margin in dollars a trade at 1000$
  const lab = readJSON('lab/trades-latest.json', null);
  if (!lab || !Array.isArray(lab.rows) || !lab.testFrom) return [];
  const cap0 = DEFAULTS.extMaxAtr5, cap = DEFAULTS.capital, fee = 2 * DEFAULTS.feePerSide;
  const net = (r) => { const R = r.R || 0; if (!(R > 0) || !r.e || typeof r.x?.mgmt !== 'number') return null; return labUsd(r.x.mgmt - (fee / Math.max(1, cap / r.e) + (r.sp || 0.01)) / R, R, r.e); };
  const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + net(b), 0) / xs.length : 0);
  const cells = {};
  for (const r of lab.rows) if (r.ty && r.st && typeof r.ext === 'number' && net(r) != null && r.ext <= cap0) (cells[`${r.ty}|${r.st}`] = cells[`${r.ty}|${r.st}`] || []).push(r);
  const out = [];
  for (const [key, xs] of Object.entries(cells)) {
    const [ty, st] = key.split('|');
    const tr = xs.filter((r) => r.d < lab.testFrom), te = xs.filter((r) => r.d >= lab.testFrom);
    if (tr.length < minTrain || te.length < minTest) continue;
    let best = null;
    for (const c of caps.filter((c) => c < cap0)) {
      const ktr = tr.filter((r) => r.ext <= c), kte = te.filter((r) => r.ext <= c);
      if (ktr.length < tr.length / 3 || kte.length < Math.max(8, te.length / 3)) continue;
      const gtr = mean(ktr) - mean(tr), gte = mean(kte) - mean(te);
      if (gtr < margin || gte < margin || mean(kte) <= 0) continue; // must make money net, not just lose less
      if (!best || gte > best.gte) best = { c, gtr, gte, ntr: ktr.length, nte: kte.length };
    }
    if (!best) continue;
    out.push({
      id: `ext-${ty}-${st}-c${String(best.c).replace('.', '_')}`, aspect: 'حد الامتداد الديناميكي',
      text: `في سوق «${STATE_NAMES_AR[st] || st}» لا تدخل ${ty} إذا ابتعد السعر أكثر من ${best.c} ATR عن VWAP`,
      why: `استبعاد الأبعد يرفع المتوسط ${fu(best.gtr)} للصفقة بـ1000$ على الجلسات القديمة (${best.ntr} من ${tr.length}) و${fu(best.gte)} على الأحدث خارج العينة (${best.nte} من ${te.length})، بعد السبريد والعمولة`,
      effect: `${ty} في هذا الشكل من السوق يرفض الإشارات الأبعد من ${best.c} ATR (الحد الحالي ${cap0}). غيره ما يتغير`,
      by: 'rules', unit: 'usd', gain: +best.gte.toFixed(3), expect: +(mean(te.filter((r) => r.ext <= best.c))).toFixed(3),
    });
  }
  return out.sort((a, b) => b.gain - a.gain).slice(0, 6);
}

// The approved extension cap (ext-<SETUP>-<state>-c<cap>) for this setup in this market state, if any.
export function extFor(setupType, state) {
  if (!state) return null;
  for (const p of readJSON('proposals.json', [])) {
    if (p.status !== 'approved') continue;
    const m = /^ext-([A-Z0-9]+)-(trendUp|trendDown|range|choppy)-c(\d+(?:_\d+)?)$/.exec(String(p.id));
    if (m && m[1] === setupType && m[2] === state) return { id: p.id, cap: +m[3].replace('_', '.') };
  }
  return null;
}

// Dynamic confirmation per (setup, market state): how many minutes the price must keep closing above the trigger before
// entering. Compared on every signal (a signal that fails the hold is skipped and counts as 0$), so a longer wait only
// wins when the trades it filters out were worse than the entry price it costs. Older sessions pick, newer ones verify.
export function confirmProposals(opts = {}) {
  const { minTrain = 40, minTest = 20, margin = 0.5 } = opts; // margin in dollars a trade at 1000$
  const lab = readJSON('lab/trades-latest.json', null);
  if (!lab || !Array.isArray(lab.rows) || !lab.testFrom) return [];
  const cap = DEFAULTS.capital, fee = 2 * DEFAULTS.feePerSide;
  const net = (r, di) => {
    const c = r.cf[di];
    if (!c) return 0;
    const [g, R, e] = c;
    return R > 0 ? labUsd(g - (fee / Math.max(1, cap / e) + (r.sp || 0.01)) / R, R, e) : 0;
  };
  const mean = (xs, di) => (xs.length ? xs.reduce((a, r) => a + net(r, di), 0) / xs.length : 0);
  const cells = {};
  for (const r of lab.rows) if (r.ty && r.st && Array.isArray(r.cf) && r.cf.length === DYN_CONFIRM.length && r.cf[0]) (cells[`${r.ty}|${r.st}`] = cells[`${r.ty}|${r.st}`] || []).push(r);
  const out = [];
  for (const [key, xs] of Object.entries(cells)) {
    const [ty, st] = key.split('|');
    const tr = xs.filter((r) => r.d < lab.testFrom), te = xs.filter((r) => r.d >= lab.testFrom);
    if (tr.length < minTrain || te.length < minTest) continue;
    let best = null;
    for (let di = 1; di < DYN_CONFIRM.length; di++) {
      const gtr = mean(tr, di) - mean(tr, 0), gte = mean(te, di) - mean(te, 0);
      const keptTr = tr.filter((r) => r.cf[di]).length, keptTe = te.filter((r) => r.cf[di]).length;
      // skipping almost everything is not an edge: keep at least a third of the signals and make money net
      if (keptTr < tr.length / 3 || keptTe < Math.max(8, te.length / 3)) continue;
      if (gtr < margin || gte < margin || mean(te, di) <= 0) continue;
      if (!best || gte > best.gte) best = { di, gtr, gte };
    }
    if (!best) continue;
    const m = DYN_CONFIRM[best.di];
    const kept = tr.filter((r) => r.cf[best.di]).length;
    out.push({
      id: `confirm-${ty}-${st}-m${m}`, aspect: 'تأكيد الدخول الديناميكي',
      text: `في سوق «${STATE_NAMES_AR[st] || st}» انتظر ${m} دقيقة فوق نقطة الدخول قبل توصية ${ty}`,
      why: `الانتظار يرفع المتوسط ${fu(best.gtr)} للصفقة بـ1000$ على الجلسات القديمة (يثبت ${kept} من ${tr.length}) و${fu(best.gte)} على الأحدث خارج العينة (${te.length} صفقة)، بعد السبريد والعمولة، مع احتساب الإشارات اللي سقطت كصفر`,
      effect: `${ty} في هذا الشكل من السوق ما يطلع توصية إلا بعد ما يثبت السعر ${m} دقيقة فوق الدخول. غيره ما يتغير`,
      by: 'rules', unit: 'usd', gain: +best.gte.toFixed(3), expect: +mean(te, best.di).toFixed(3),
    });
  }
  return out.sort((a, b) => b.gain - a.gain).slice(0, 6);
}

// The approved confirmation (confirm-<SETUP>-<state>-m<minutes>) for this setup in this market state, if any.
export function confirmFor(setupType, state) {
  if (!state) return null;
  for (const p of readJSON('proposals.json', [])) {
    if (p.status !== 'approved') continue;
    const m = /^confirm-([A-Z0-9]+)-(trendUp|trendDown|range|choppy)-m(\d+)$/.exec(String(p.id));
    if (m && m[1] === setupType && m[2] === state) return { id: p.id, sec: +m[3] * 60 };
  }
  return null;
}

// The approved tuning proposal (tune-<SETUP>-<state>-<exit>) for this setup in this market state, if any.
export function tuneFor(setupType, state) {
  if (!state) return null;
  for (const p of readJSON('proposals.json', [])) {
    if (p.status !== 'approved') continue;
    const m = /^tune-([A-Z0-9]+)-(trendUp|trendDown|range|choppy)-(mgmt|r1|r15|r2)$/.exec(String(p.id));
    if (m && m[1] === setupType && m[2] === state) return { id: p.id, fam: m[3] };
  }
  return null;
}

// Mistakes that come back week after week. Rebuilt from the day files on every run: per week, how often each
// loss cause (and each loss cause per setup) occurred among the audited signals that lost, and how often each
// filter turned away a signal that then reached target 1. A key repeats when it appears at least `minPerWeek`
// times in at least two different weeks.
export function errorsLedger(opts = {}) {
  const { minPerWeek = 3, minWeeks = 2 } = opts;
  const weeks = {};
  for (const d of listDays()) {
    const mon = mondayOf(d);
    const w = (weeks[mon] = weeks[mon] || { signals: 0, counts: {} });
    for (const s of readJSON(dayRel(d, 'signals.json'), [])) {
      if (!s.sim) continue;
      w.signals++;
      const add = (k) => { w.counts[k] = (w.counts[k] || 0) + 1; };
      if (s.sim.r < 0) { const c = classifyLoss(s); add(`loss|${c}`); add(`loss|${c}|${s.setup}`); }
      if (!s.accepted && s.sim.t1) for (const f of new Set(s.why || [])) add(`missed|${f}`);
    }
  }
  const keys = new Set(Object.values(weeks).flatMap((w) => Object.keys(w.counts)));
  const repeated = [];
  for (const k of keys) {
    const hit = Object.entries(weeks).filter(([, w]) => (w.counts[k] || 0) >= minPerWeek).map(([mon, w]) => ({ week: mon, n: w.counts[k] }));
    if (hit.length < minWeeks) continue;
    const [kind, a, setup] = k.split('|');
    const label = kind === 'loss' ? `خسائر بسبب «${CAUSE_AR[a] || a}»${setup ? ` في نمط ${setup}` : ''}` : `فرص رابحة رفضها شرط «${FAIL_AR[a] || a}»`;
    repeated.push({ key: k, label, weeks: hit, total: hit.reduce((x, h) => x + h.n, 0) });
  }
  repeated.sort((x, y) => y.weeks.length - x.weeks.length || y.total - x.total);
  const out = { at: Date.now(), weeks, repeated: repeated.slice(0, 12) };
  writeJSON('errors.json', out);
  return out;
}

// ---- Watching approved changes after they go live ----
// Each signal records which approved proposals shaped it (tuned / dyn / extCap / conf). From the day a proposal was
// approved, its live results (net of costs) are compared with what the lab promised. After MON_MIN signals, if the
// live mean is negative AND still below the promise even with one standard error of slack, the proposal is marked
// weak and a "revert-<id>" proposal is raised. The user approves the revert; nothing is undone automatically.
export const MON_MIN = 30;
const MON_PREFIX = /^(tune|dyn|ext|confirm)-/;
function tagOf(s) { return [s.tuned, s.dyn, s.extCap, s.conf].filter(Boolean); }

export function monitorApproved(opts = {}) {
  const minN = opts.minN || MON_MIN;
  const props = readJSON('proposals.json', []);
  const act = props.filter((p) => p.status === 'approved' && MON_PREFIX.test(String(p.id)));
  if (!act.length) return [];
  const days = listDays();
  const out = [];
  for (const p of act) {
    const from = p.decidedAt ? new Date(p.decidedAt + 4 * 3600e3).toISOString().slice(0, 10) : p.day || '';
    const rs = [];
    for (const d of days) {
      if (d < from) continue;
      for (const s of readJSON(dayRel(d, 'signals.json'), [])) {
        if (!s.accepted || !s.sim || typeof s.sim.r !== 'number' || !tagOf(s).includes(p.id)) continue;
        // proposals made from 23 Dec 2026 carry unit 'usd' (their promise is in dollars); older ones stay in R
        if (p.unit === 'usd') { const u = sigUsd(s); if (u != null) rs.push(u); } else rs.push(s.sim.r - ((s.plan && s.plan.costR) || 0));
      }
    }
    const n = rs.length;
    const avg = n ? rs.reduce((a, b) => a + b, 0) / n : 0;
    const sd = n > 1 ? Math.sqrt(rs.reduce((a, b) => a + (b - avg) ** 2, 0) / (n - 1)) : 0;
    const se = n > 1 ? sd / Math.sqrt(n) : 0;
    const promise = typeof p.expect === 'number' ? p.expect : 0;
    let verdict = 'collecting';
    if (n >= minN) verdict = avg < 0 && avg + se < promise ? 'weak' : 'ok';
    out.push({ id: p.id, n, avg: +avg.toFixed(3), se: +se.toFixed(3), promise: +promise.toFixed(3), unit: p.unit === 'usd' ? 'usd' : 'R', verdict });
  }
  return out;
}

// Writes the live status on each approved proposal and raises/clears revert proposals. Returns the proposal list.
export function applyMonitor(props = readJSON('proposals.json', [])) {
  const mon = monitorApproved();
  const byId = Object.fromEntries(props.map((p) => [p.id, p]));
  for (const m of mon) {
    const p = byId[m.id];
    p.live = { n: m.n, avg: m.avg, promise: m.promise, unit: m.unit, verdict: m.verdict, at: Date.now() };
    const rid = `revert-${m.id}`;
    if (m.verdict === 'weak' && !byId[rid]) {
      byId[rid] = {
        id: rid, aspect: 'مراجعة تعديل معتمد', status: 'new', by: 'rules', createdAt: Date.now(), target: m.id,
        text: `تراجع عن التعديل: ${p.text}`,
        why: m.unit === 'usd' ? `بعد الاعتماد طلعت ${m.n} إشارة حية بمتوسط ${fu(m.avg)} للصفقة بـ1000$ بعد السبريد والعمولة (±${m.se.toFixed(2)}$)، والمختبر كان وعد بـ${fu(m.promise)}` : `بعد الاعتماد طلعت ${m.n} إشارة حية بمتوسط ${m.avg.toFixed(2)}R بعد العمولة (±${m.se.toFixed(2)})، والمختبر كان وعد بـ${m.promise.toFixed(2)}R`,
        effect: 'يرجع هذا النمط في هذا الشكل من السوق لإعداده السابق. غيره ما يتغير',
      };
    } else if (m.verdict === 'ok' && byId[rid] && byId[rid].status === 'new') {
      byId[rid].status = 'expired'; byId[rid].expiredAt = Date.now();
    }
  }
  return Object.values(byId);
}

// Approving "revert-<id>" retires the approved proposal it points to, so the engine stops applying it.
export function applyReverts(props) {
  for (const r of props) {
    if (r.status !== 'approved' || !String(r.id).startsWith('revert-')) continue;
    const t = props.find((p) => p.id === r.target);
    if (t && t.status === 'approved') { t.status = 'reverted'; t.revertedAt = Date.now(); }
  }
  return props;
}

export async function runAnalyst(day) {
  const base = rulesReport(day);
  const res = await claudeReport(day, base);
  const ai = res && !res.error ? res : null;
  // Daily reports are for information only. Improvement proposals come from the Friday (weekly) review,
  // so small daily samples do not keep changing the strategy.
  const weekly = new Date(`${day}T12:00:00Z`).getUTCDay() === 5;
  if (!weekly) base.proposals = [];
  const prev = readJSON('proposals.json', []);
  const byId = Object.fromEntries(prev.map((p) => [p.id, p]));
  const fresh = new Set(base.proposals.map((p) => p.id));
  for (const p of [...base.proposals, ...(weekly && ai ? ai.proposals || [] : [])]) {
    if (!byId[p.id]) byId[p.id] = { ...p, status: 'new', createdAt: Date.now(), day };
    else Object.assign(byId[p.id], { why: p.why, effect: p.effect, text: p.text, lastSeen: day });
  }
  // A rule-based proposal that the rules no longer support expires instead of waiting forever.
  if (weekly) for (const p of Object.values(byId)) if (p.status === 'new' && p.by !== 'claude' && !fresh.has(p.id)) { p.status = 'expired'; p.expiredAt = Date.now(); }
  const proposals = applyReverts(applyMonitor(Object.values(byId))).slice(-40);
  writeJSON('proposals.json', proposals);
  const report = { ...base, kind: weekly ? 'weekly' : 'daily', bullets: ai ? [...ai.bullets] : base.bullets, source: ai ? 'claude' : 'rules', ...(ai && ai.auth ? { claudeAuth: ai.auth } : {}), ...(res && res.error ? { claudeError: res.error } : {}) };
  const led = errorsLedger();
  report.repeated = led.repeated;
  if (led.repeated.length) report.bullets = [...report.bullets, `أخطاء تتكرر بين الأسابيع: ${led.repeated.slice(0, 3).map((r) => `${r.label} (${r.weeks.length} أسابيع، ${r.total} حالة)`).join(' · ')}.`];
  writeJSON(dayRel(day, 'analyst.json'), report);
  writeJSON('strategy.json', strategyTable());
  return { report, proposals };
}

export { CAUSE_AR, FAIL_AR };
