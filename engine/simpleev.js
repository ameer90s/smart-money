// Simple expected result (net R after costs) of a signal, learned offline from the 90-day lab (engine/simpleev.json):
// setup type, time after the open, distance above VWAP (ATR), and the day's change. Recorded on every live signal only
// (no decision uses it yet). The live signals are its out-of-sample test.
import { readFileSync } from 'node:fs';
const T = JSON.parse(readFileSync(new URL('./simpleev.json', import.meta.url), 'utf8'));
const tod = (min) => { const et = 9.5 + min / 60; return et < 10.5 ? 'a' : et < 11.5 ? 'b' : et < 13 ? 'c' : 'd'; };
const extb = (e) => (e < 0.4 ? 'n' : e < 1.0 ? 'm' : 'f');
const chgb = (c) => (c < 6 ? 'lo' : c < 20 ? 'mid' : 'hi');
export function simpleEv({ setup, minAfterOpen, ext, chg } = {}) {
  if (!T.type[setup] && T.type[setup] !== 0) return null;
  let v = T.type[setup];
  if (minAfterOpen != null && T.adj.tod) v += T.adj.tod[tod(minAfterOpen)] || 0;
  if (ext != null && T.adj.ext) v += T.adj.ext[extb(ext)] || 0;
  if (chg != null && T.adj.chg) v += T.adj.chg[chgb(chg)] || 0;
  return +v.toFixed(3);
}
