// Feed IDs are local to a race. Never derive them from the order of the
// rendered list, the time of a read, account keys or the private command log.
function event(kind, bib, at, m, extra = {}) {
  const id = [kind, bib, at, extra.other, extra.checkpoint].filter((v) => v != null).join(":");
  return { id, kind, bib, at, ...(m == null ? {} : { m }), ...extra };
}

function splits(state) {
  return {
    aid: state.aid,
    summit: state.summit,
    finish: state.status === "finished" ? state.time : undefined,
  };
}

// A gap is knowable only at the later crossing. A positive value means the
// owner was behind. An eliminated runner keeps their earlier valid splits.
function checkpoints(runners, course, feed, personal) {
  const metres = { aid: course.aid, summit: course.summit, finish: course.m };
  for (const { bib, state: s, times } of runners) {
    if (s.aid != null) {
      const kind = !s.stop ? "skip" : s.refill === false ? "stop" : "refill";
      feed.push(event(kind, bib, s.aid, course.aid));
    }
    if (s.summit != null) feed.push(event("summit", bib, s.summit, course.summit));
    if (s.status === "finished" || s.status === "out")
      feed.push(event(s.status, bib, s.time, s.m));

    for (const [checkpoint, time] of Object.entries(times)) {
      if (time == null) continue;
      for (const rival of runners) {
        const otherTime = rival.times[checkpoint];
        if (bib === rival.bib || otherTime == null) continue;
        personal[bib - 1].push(event("gap", bib, Math.max(time, otherTime), metres[checkpoint], {
          checkpoint, other: rival.bib, gapS: time - otherTime,
        }));
      }
    }
  }
}

function positions(runners, feed, personal) {
  const ranks = new Map();
  // One entry per pair, indexed by the lower bib then the higher one.
  const ahead = personal.map(() => []);
  let leader;
  function lead(bib, at, m) {
    if (leader === bib) return;
    feed.push(event("leader", bib, at, m, leader ? { other: leader } : {}));
    leader = bib;
  }
  function place(bib, at, m, rank) {
    const previousRank = ranks.get(bib);
    if (rank === previousRank) return;
    personal[bib - 1].push(event("rank", bib, at, m, { rank, ...(previousRank && { previousRank }) }));
    ranks.set(bib, rank);
  }

  // Only completed 15 s samples can establish an overtake. Never substitute
  // a runner's current position into a past split or pass a bib that is out.
  const length = Math.max(0, ...runners.map((r) => r.state.trace?.length ?? 0));
  for (let t = 1; t < length; t++) {
    const at = t * 15;
    let finished = 0;
    const pack = [];
    for (const { bib, state } of runners) {
      if (state.status !== "running" && state.time <= at) {
        if (state.status === "finished") finished++;
        continue;
      }
      const m = state.trace?.[t];
      if (m != null) pack.push({ bib, m });
    }
    // Same competition ranking as standings: equal metres share a place.
    pack.sort((a, b) => b.m - a.m);
    if (!finished && pack.length && pack[0].m !== pack[1]?.m) lead(pack[0].bib, at, pack[0].m);
    let rank;
    for (const [i, front] of pack.entries()) {
      if (!i || front.m !== pack[i - 1].m) rank = finished + i + 1;
      place(front.bib, at, front.m, rank);
      for (let j = i + 1; j < pack.length; j++) {
        const back = pack[j];
        if (front.m - back.m < 3) continue;
        const pair = ahead[Math.min(front.bib, back.bib) - 1];
        const high = Math.max(front.bib, back.bib);
        if (pair[high] === back.bib)
          feed.push(event("pass", front.bib, at, front.m, { other: back.bib }));
        pair[high] = front.bib;
      }
    }
  }

  // Finish times have second precision. No later sample can overrule them.
  const finishers = runners.filter((r) => r.times.finish != null)
    .sort((a, b) => a.times.finish - b.times.finish);
  if (finishers.length && finishers[0].times.finish !== finishers[1]?.times.finish) {
    const first = finishers[0];
    lead(first.bib, first.times.finish, first.state.m);
  }
  for (const { bib, times, state } of finishers) {
    const rank = 1 + finishers.filter((r) => r.times.finish < times.finish).length;
    place(bib, times.finish, state.m, rank);
  }
}

const newestFirst = (a, b) => b.at - a.at;

export function raceJournal(players, cheers = [], course = {}) {
  // The worker timestamps actions and observed effects. Older snapshots have
  // no actions. Keep the saved arrays intact when adding ranks and gaps.
  const personal = players.map(({ state }, i) => (state?.feed ?? []).map((action) => ({
    ...action, id: `action:${i + 1}:${action.id}`, bib: i + 1,
  })));
  const runners = players.flatMap(({ state }, i) =>
    state ? [{ bib: i + 1, state, times: splits(state) }] : []);
  if (!runners.length) return { feed: [], personal };

  // Cheers are append-only. Two anonymous supporters may cheer the same bib
  // during the same second. Only the public alias leaves the room.
  const feed = cheers.map(({ bib, at, from }, index) => ({
    id: "cheer:" + index, kind: "cheer", bib, at, from,
  }));
  feed.push(event("start", 0, 0, 0));
  checkpoints(runners, course, feed, personal);
  positions(runners, feed, personal);
  for (const list of personal) list.sort(newestFirst);
  return { feed: feed.sort(newestFirst), personal };
}
