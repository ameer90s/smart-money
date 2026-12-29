// Compact form of a recommendation for the app state. `counted` must survive: the app counts only counted recommendations and shows the rest as monitoring only.
export function compactRec(r) {
  return {
    id: r.id, counted: r.counted !== false, day: r.day, sym: r.sym, name: r.name, setup: r.setup, label: r.label, sector: r.sector, version: r.version,
    firedAt: r.firedAt, firedNy: r.firedNy, validUntil: r.validUntil, status: r.status, stopNow: r.stopNow,
    tn: r.tn, t1: r.t1, t2: r.t2, t3: r.t3, last: r.last, maxP: r.maxP, minP: r.minP, plan: r.plan, sh: r.sh,
    reasons: r.reasons, timeline: r.timeline, result: r.result || null, exit: r.exit || null, exitReason: r.exitReason || null,
    user: r.user, sip: r.sip ? { r: r.sip.r, best: r.sip.best, reason: r.sip.reason } : null, ...(r.stopIn ? { stopIn: r.stopIn } : {}), nValues: countValues(r.snapshot),
  };
}
function countValues(o) { let n = 0; const walk = (x) => { if (x && typeof x === 'object') Object.values(x).forEach(walk); else n++; }; walk(o); return n; }
