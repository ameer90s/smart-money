// One account for the three rules (28 Dec 2026, user). Profits and losses stay in it.
//   equity : the starting capital and every closed trade, net
//   open   : money inside the open multi-day round
//   free   : what the day trade may use
import { netOf } from './rounds.js';

export function accountOf({ capital, rounds = [], dipNet = 0 }) {
  const equity = capital + netOf(rounds) + dipNet;
  const open = rounds.flatMap((r) => r.legs || []).filter((l) => l.status === 'open').reduce((a, l) => a + l.cost, 0);
  const r2 = (x) => +x.toFixed(2);
  return { capital, equity: r2(equity), open: r2(open), free: r2(Math.max(0, equity - open)) };
}
