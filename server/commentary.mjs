// Reconstruct key moments from the distance-only samples. A sleeping phone
// sees the same overtakes and passages as a continuously connected spectator.
export function moments(players, cheers = []) {
  const feed = cheers.map(({ bib, at, from }) => ({ bib, at, from, kind: "cheer" }));
  const add = (bib, at, kind, other) => feed.push({ bib, at, kind, ...(other ? { other } : {}) });
  const ranks = [];
  for (const [i, p] of players.entries()) {
    const s = p.state;
    if (!s) continue;
    if (s.aid) add(i + 1, s.aid, s.stop ? (s.refill === false ? "stop" : "refill") : "skip");
    if (s.summit) add(i + 1, s.summit, "summit");
    if (s.status !== "running") add(i + 1, s.time, s.status);
    if (s.trace) ranks.push({ bib: i + 1, s });
  }
  const n = Math.max(0, ...ranks.map(({ s }) => s.trace.length));
  const ahead = new Map();
  for (let t = 1; t < n; t++) {
    const d = (p) => p.s.trace[t] ?? p.s.m;
    for (let i = 0; i < ranks.length; i++)
      for (let j = i + 1; j < ranks.length; j++) {
        const a = ranks[i],
          b = ranks[j],
          k = i * 10 + j;
        if (Math.abs(d(a) - d(b)) < 3) continue;
        const winner = d(a) > d(b) ? a.bib : b.bib,
          prior = ahead.get(k);
        if (prior && prior !== winner) add(winner, t * 15, "pass", prior);
        ahead.set(k, winner);
      }
  }
  return feed.sort((a, b) => b.at - a.at).slice(0, 40);
}
