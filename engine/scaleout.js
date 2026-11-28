// Lab only: scale-out target ladders compared with the current plan (half at T1, stop to break-even, runner to T3).
// scaleSim walks 1-minute bars with the same rules as simulate(): flat time exit, stop first inside a bar, targets in order
// inside a bar, time stop before the first target. tps = target prices (last one closes the remainder), ws = share sold at each
// target before the last. After target i is hit the stop moves to entry (i = 0) or to target i-1. Returns gross R of the whole position.
const ms = (t) => (typeof t === 'number' ? t : Date.parse(t));

export function scaleSim(bars, fromMs, E, stop0, R, tps, ws, { flatMs, timeStopMin = 60 } = {}) {
  let stop = stop0, hit = 0, sold = 0, acc = 0, px = null;
  const last = tps.length - 1;
  for (const b of bars) {
    const t = ms(b.t);
    if (t < fromMs) continue;
    if (flatMs && t >= flatMs) { px = b.o; break; }
    if (b.l <= stop) { px = stop; break; }
    let done = false;
    while (hit <= last && b.h >= tps[hit]) {
      if (hit === last) { px = tps[last]; done = true; break; }
      acc += ws[hit] * (tps[hit] - E) / R; sold += ws[hit];
      stop = hit === 0 ? E : Math.max(stop, tps[hit - 1]);
      hit++;
    }
    if (done) break;
    if (hit === 0 && (t - fromMs) / 60000 >= timeStopMin && b.c < E + 0.3 * R) { px = b.c; break; }
  }
  if (px == null) { const lb = bars[bars.length - 1]; px = lb ? lb.c : E; }
  return acc + (1 - sold) * (px - E) / R;
}

export const SCALE_ARMS = ['B', 'A1', 'A2', 'A3', 'A4', 'A5'];
// B = current plan; A1/A2/A3 = near target at 1.0R/0.75R/1.25R, sell a third, then a third at the old T1, a third as runner;
// A4/A5 = near target at 1.0R/0.75R, sell half, runner as today.
export function scaleArms(bars, fillAt, p, flatMs, timeStopMin) {
  if (!p || p.exit === 'full' || !p.targets || p.targets.length < 3) return null;
  const E = p.entry, R = p.R, stop = p.stop, T = p.targets.map((t) => t.price);
  const opt = { flatMs, timeStopMin };
  const run = (tps, ws) => +scaleSim(bars, fillAt, E, stop, R, tps, ws, opt).toFixed(3);
  const base = [T[0], T[1], T[2]];
  const near = (n, ws) => {
    const t0 = E + n * R;
    if (!(t0 < T[0] - 0.2 * R)) return run(base, [0.5, 0, 0.5]);
    return run([t0, T[0], T[1], T[2]], ws);
  };
  return [
    run(base, [0.5, 0, 0.5]),
    near(1.0, [1 / 3, 1 / 3, 0, 1 / 3]),
    near(0.75, [1 / 3, 1 / 3, 0, 1 / 3]),
    near(1.25, [1 / 3, 1 / 3, 0, 1 / 3]),
    near(1.0, [0.5, 0, 0, 0.5]),
    near(0.75, [0.5, 0, 0, 0.5]),
  ];
}
