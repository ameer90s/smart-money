// Buy / sell pressure from 1-minute bars. The feed has no trade direction, so each bar's volume is split by where it closed
// inside its range: close on the high = all buying, on the low = all selling (a flat bar splits by colour, a doji in half).
// This is an estimate, not true order flow. Shares are buy volume / total volume (0..1, 0.5 = balanced).
import { ms } from './indicators.js';

export function barBuyVol(b) {
  const rng = b.h - b.l;
  if (rng > 0) return b.v * ((b.c - b.l) / rng);
  return b.c > b.o ? b.v : b.c < b.o ? 0 : b.v / 2;
}

const share = (bars) => {
  let buy = 0, tot = 0;
  for (const b of bars) { buy += barBuyVol(b); tot += b.v; }
  return tot > 0 ? buy / tot : null;
};
const r2 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(2));

// all: since the open · w30 / w10: the last 30 / 10 minutes · since: from the moment the name entered the watchlist (live only)
// run: buy share of the 30 minutes before the last 10 (so w10 against run shows whether pressure is building or fading).
export function pressure(rth, { sinceMs = null } = {}) {
  if (!rth || rth.length < 5) return null;
  const n = rth.length;
  return {
    all: r2(share(rth)),
    w30: r2(share(rth.slice(-30))),
    w10: r2(share(rth.slice(-10))),
    run: n >= 20 ? r2(share(rth.slice(-40, -10))) : null,
    since: sinceMs != null ? r2(share(rth.filter((b) => ms(b.t) >= sinceMs))) : null,
  };
}
