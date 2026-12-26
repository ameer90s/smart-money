// 27 Dec 2026 research (user's TradingView ProScalper, rebuilt from its published description and matched to 14 signals on his charts).
// Kalman-smoothed price and ATR into a trailing supertrend; BUY when a close crosses the upper line, SELL when it crosses the lower one.
const G = 0.7, M = 0.3, PER = 10, MULT = 3, VL = 20, OB = 1.5;
export function kalman(x, kind) {
  const n = x.length, k = new Float64Array(n); let v = 0, e = x[0];
  for (let i = 0; i < n; i++) { if (!i) { k[0] = e; continue; } const dk = x[i] - e; v += M * dk; e = kind === 'vel' ? e + G * dk + v : e + dk * Math.sqrt(2 * M) + v; k[i] = e; }
  return k;
}
export function proScalperSeries(b, kind = 'sqm') {
  const n = b.length, src = new Float64Array(n), tr = new Float64Array(n), a = new Float64Array(n);
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = b[i]; src[i] = kind === 'vel' ? (x.h + x.l + x.c) / 3 : (x.h + x.l) / 2;
    const pc = i ? b[i - 1].c : x.c; tr[i] = i ? Math.max(x.h - x.l, Math.abs(x.h - pc), Math.abs(x.l - pc)) : x.h - x.l;
    if (i < PER) { a[i] = i ? s / i : tr[0]; if (i === 0) a[0] = tr[0]; else a[i] = (s + tr[i]) / (i + 1); s += tr[i]; } else a[i] = (a[i - 1] * (PER - 1) + tr[i]) / PER;
  }
  const ks = kalman(src, kind), ka = kalman(a, kind), sig = new Int8Array(n), dir = new Int8Array(n), up20 = new Float64Array(n);
  let up = ks[0] + MULT * ka[0], dn = ks[0] - MULT * ka[0], d = 1; dir[0] = 1;
  for (let i = 1; i < n; i++) {
    const U = ks[i] + MULT * ka[i], D = ks[i] - MULT * ka[i], pu = up, pd = dn, c1 = b[i - 1].c, c = b[i].c;
    dn = c1 > pd ? Math.max(D, pd) : D; up = c1 < pu ? Math.min(U, pu) : U;
    if (d === 1 && c < pd) { d = -1; sig[i] = -1; } else if (d === -1 && c > pu) { d = 1; sig[i] = 1; }
    dir[i] = d;
    if (i >= VL) { let pv = 0, vv = 0, hh = 0; for (let j = i - VL + 1; j <= i; j++) { pv += b[j].c * b[j].v; vv += b[j].v; if (b[j].h > hh) hh = b[j].h; } const w = vv ? pv / vv : c; up20[i] = w + (hh - w) * OB; } else up20[i] = Infinity;
  }
  return { sig, dir, up20 };
}
