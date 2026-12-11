// The child's daily report: what it traded today, how its learning went, and who leads the population.
import { score, ranked, WINDOW } from './evolve.js';

const sgn = (v) => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(2)}$`;

export function buildReport(day, pop, results, born = []) {
  const order = ranked(pop), lead = order[0], today = results[lead.id];
  const all = order.map((ge) => {
    const h = ge.hist.find((x) => x.day === day.day) || { net: 0, trades: 0, wins: 0 };
    return { id: ge.id, entry: ge.g.entry, score: +score(ge).toFixed(2), todayNet: h.net, todayTrades: h.trades, daysJudged: Math.min(ge.hist.length, WINDOW), born: ge.born };
  });
  const lines = [];
  lines.push(`الطفل · ${day.day} · الجيل ${pop.gen} · ${day.symbols.length} سهم مراقب`);
  if (today && today.trades.length) lines.push(`الأفضل (${lead.id}، نمط ${lead.g.entry}): ${today.trades.length} صفقات اليوم، الصافي ${sgn(today.net)}.`);
  else lines.push(`الأفضل (${lead.id}، نمط ${lead.g.entry}): ما دخل صفقات اليوم.`);
  for (const t of (today ? today.trades : [])) lines.push(`  ${t.sym}: دخول ${t.entry} خروج ${t.exit} (${t.r >= 0 ? '+' : ''}${t.r}R، ${t.why}) صافي ${sgn(t.net)}`);
  const tot = all.reduce((a, x) => a + x.todayNet, 0), tr = all.reduce((a, x) => a + x.todayTrades, 0);
  lines.push(`كل المجموعة (${all.length}): ${tr} صفقات، متوسط الصافي لكل جينوم ${sgn(tot / all.length)}.`);
  lines.push(`متوسط الصافي اليومي للأفضل على آخر ${Math.min(lead.hist.length, WINDOW)} أيام: ${sgn(score(lead))}.`);
  if (born.length) lines.push(`استُبدل ${born.length} جينوم هذا اليوم (طفرات وعشوائيين جدد).`);
  return { day: day.day, gen: pop.gen, leader: { id: lead.id, genome: lead.g, score: +score(lead).toFixed(2) }, population: all, trades: today ? today.trades : [], born, text: lines.join('\n') };
}
