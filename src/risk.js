// "Awakening risk" barometer: how unusual is the current movement of early coins
// compared with the trailing year? Every component is 0..100 and reported
// individually so the UI can explain the final score.

const DAY = 86400;
const clamp = (x) => Math.max(0, Math.min(100, x));
// 1x baseline -> 0, 16x baseline -> 100 (log scale)
const ratioScore = (r) => (r <= 1 ? 0 : clamp((Math.log2(r) / 4) * 100));

export function computeRisk(moves, t) {
  const win = (days) => moves.filter((m) => m.time >= t - days * DAY);
  const agg = (list) => list.reduce((a, m) => {
    a.n += m.early_count; a.v += m.early_value; a.p += m.patoshi_count; a.moves++;
    if (m.dest_cat === 'exchange') a.ex += m.early_value;
    return a;
  }, { n: 0, v: 0, p: 0, ex: 0, moves: 0 });

  const d1 = agg(win(1)), d7 = agg(win(7)), d30 = agg(win(30));
  const base = agg(moves.filter((m) => m.time < t - 30 * DAY && m.time >= t - 395 * DAY));
  const weeks = 365 / 7;
  const baseWeekN = Math.max(base.n / weeks, 0.5);          // outputs per week
  const baseWeekV = Math.max(base.v / weeks, 50 * 1e8);      // at least 50 BTC/week as floor

  const components = [
    { key: 'activity', label: 'Outputs moved (7d vs. 1y avg)', weight: 0.25,
      value: d7.n, baseline: +baseWeekN.toFixed(2), score: ratioScore(d7.n / baseWeekN) },
    { key: 'volume', label: 'BTC moved (7d vs. 1y avg)', weight: 0.2,
      value: d7.v, baseline: Math.round(baseWeekV), score: ratioScore(d7.v / baseWeekV) },
    { key: 'burst', label: 'Burst: outputs moved in 24h', weight: 0.2,
      value: d1.n, score: clamp((d1.n / 20) * 100) },
    { key: 'patoshi', label: 'Patoshi-pattern coins moved (30d)', weight: 0.2,
      value: d30.p, score: d30.p > 0 ? clamp(60 + d30.p * 8) : 0 },
    { key: 'exchange', label: 'Share of 30d volume reaching exchanges', weight: 0.15,
      value: d30.v ? +(d30.ex / d30.v).toFixed(3) : 0, score: d30.v ? clamp((d30.ex / d30.v) * 100) : 0 },
  ];
  let score = components.reduce((s, c) => s + c.score * c.weight, 0);
  // any Patoshi movement in the last week is a headline event on its own
  if (agg(win(7)).p > 0) score = Math.max(score, 75);
  score = Math.round(clamp(score));
  const level = score >= 75 ? 'critical' : score >= 50 ? 'high' : score >= 25 ? 'elevated' : 'calm';

  // weekly history (last 52 weeks) for the sparkline
  const history = [];
  for (let w = 51; w >= 0; w--) {
    const from = t - (w + 1) * 7 * DAY, to = t - w * 7 * DAY;
    const a = agg(moves.filter((m) => m.time >= from && m.time < to));
    history.push({ from, n: a.n, v: a.v, p: a.p });
  }
  return { score, level, components, windows: { d1, d7, d30 }, baseline: { weekN: baseWeekN, weekV: baseWeekV }, history };
}
