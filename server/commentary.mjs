import { channel } from "node:diagnostics_channel";

const progress = channel("aneto.journal");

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
      // Older workers only recorded the order. A positive stop proves a
      // refill there only when nothing else could have caused the stop.
      const filled = s.aidRefilled ?? (s.refill === true && !s.cup && !s.banana && !s.rest);
      const kind = !s.stop ? "skip" : filled ? "refill" : "stop";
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

function lead(table, bib, at, m) {
  const other = table.leader;
  if (other === bib) return;
  table.feed.push(event("leader", bib, at, m, other ? { other } : {}));
  table.leader = bib;
}

function place(table, bib, at, m, rank) {
  const previousRank = table.ranks[bib];
  if (rank === previousRank) return;
  table.personal[bib - 1].push(event("rank", bib, at, m, { rank, ...(previousRank && { previousRank }) }));
  table.ranks[bib] = rank;
}

function positionTable(feed, personal) {
  // One entry per pair, indexed by the lower bib then the higher one.
  return { next: 1, ranks: [], ahead: personal.map(() => []), feed, personal };
}

function positions(runners, table) {
  // Only completed 15 s samples can establish an overtake. Never substitute
  // a runner's current position into a past split or pass a bib that is out.
  const length = Math.max(0, ...runners.map((r) => r.state.trace?.length ?? 0));
  for (let t = table.next; t < length; t++) {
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
    if (!finished && pack.length && pack[0].m !== pack[1]?.m) lead(table, pack[0].bib, at, pack[0].m);
    let rank;
    for (const [i, front] of pack.entries()) {
      if (!i || front.m !== pack[i - 1].m) rank = finished + i + 1;
      place(table, front.bib, at, front.m, rank);
      for (let j = i + 1; j < pack.length; j++) {
        const back = pack[j];
        if (front.m - back.m < 3) continue;
        const pair = table.ahead[Math.min(front.bib, back.bib) - 1];
        const high = Math.max(front.bib, back.bib);
        if (pair[high] === back.bib)
          table.feed.push(event("pass", front.bib, at, front.m, { other: back.bib }));
        pair[high] = front.bib;
      }
    }
  }

  table.next = Math.max(1, length);
}

function finishers(runners, table) {
  // Finish times have second precision. No later sample can overrule them.
  const arrivals = runners.filter((r) => r.times.finish != null)
    .sort((a, b) => a.times.finish - b.times.finish);
  if (arrivals.length && arrivals[0].times.finish !== arrivals[1]?.times.finish) {
    const first = arrivals[0];
    lead(table, first.bib, first.times.finish, first.state.m);
  }
  for (const { bib, times, state } of arrivals) {
    const rank = 1 + arrivals.filter((r) => r.times.finish < times.finish).length;
    place(table, bib, times.finish, state.m, rank);
  }
}

const newestFirst = (a, b) => b.at - a.at;

function assemble(players, cheers = [], course = {}, cursor) {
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
  const table = cursor ?? positionTable(feed, personal);
  positions(runners, table);
  if (cursor) {
    // Keep only sample-derived events. An arriving runner may still tie the
    // provisional winner, and no caller should be able to mutate the cache.
    for (const e of table.feed) feed.push({ ...e });
    table.personal.forEach((list, i) => {
      for (const e of list) personal[i].push({ ...e });
    });
  }
  finishers(runners, { leader: table.leader, ranks: table.ranks.slice(), feed, personal });
  for (const list of personal) list.sort(newestFirst);
  return { feed: feed.sort(newestFirst), personal };
}

// Complete, stateless reconstruction remains the reference for a cold read.
export function raceJournal(players, cheers, course) {
  return assemble(players, cheers, course);
}

// A matching version alone is insufficient. A command may have lost its
// conditional write, and a delayed worker can return an earlier trace.
function extendsPrefix(cursor, players) {
  if (cursor.traces.length !== players.length) return false;
  const through = (cursor.next - 1) * 15;
  const terminal = s => s.status !== "running" && s.time <= through;
  return cursor.traces.every((old, i) => {
    const { state } = players[i];
    if ((terminal(old) || terminal(state)) && (old.status !== state.status || old.time !== state.time))
      return false;
    const n = old.trace.length;
    // A formerly missing sample could change the order of the entire pack.
    if (state.trace.length < n || (state.trace.length > n && n < cursor.next)) return false;
    for (let t = 1; t < n; t++) if (old.trace[t] !== state.trace[t]) return false;
    return true;
  });
}

// Instance-local LRU. Cap distance samples and emitted events separately:
// a pack trading places repeatedly can produce many events per sample.
export function raceJournalCache({ maxRooms = 128, maxSamples = 1000000, maxEvents = 32768 } = {}) {
  const rooms = new Map();
  let samples = 0, events = 0;
  function remove(id) {
    const cursor = rooms.get(id);
    if (!cursor) return;
    samples -= cursor.samples;
    events -= cursor.events;
    rooms.delete(id);
  }
  return {
    read({ id, players, cheers }, version, course) {
      const previous = rooms.get(id);
      if (!id || !players.length || !players.every(p => Array.isArray(p.state?.trace)) || previous?.version > version)
        return raceJournal(players, cheers, course);
      const size = players.reduce((n, p) => n + p.state.trace.length, 0);
      if (!maxRooms || size > maxSamples) return raceJournal(players, cheers, course);
      if (previous) remove(id);
      const cursor = previous && extendsPrefix(previous, players)
        ? previous : positionTable([], players.map(() => []));
      const next = cursor.next;
      const result = assemble(players, cheers, course, cursor);
      if (progress.hasSubscribers)
        progress.publish({ reusedIntervals: next - 1, computedIntervals: cursor.next - next });
      cursor.events = cursor.personal.reduce((n, list) => n + list.length, cursor.feed.length);
      if (cursor.events > maxEvents) return result;
      // Preserve numeric samples, never a runner object, a private action
      // or a reference to a caller's mutable trace.
      cursor.traces = players.map(({ state: { trace, status, time } }, i) => {
        const saved = cursor.traces?.[i].trace;
        return { trace: saved?.length === trace.length ? saved : trace.slice(), status, time };
      });
      cursor.version = version;
      cursor.samples = size;
      rooms.set(id, cursor);
      samples += size;
      events += cursor.events;
      while (rooms.size > maxRooms || samples > maxSamples || events > maxEvents)
        remove(rooms.keys().next().value);
      return result;
    },
    forget: remove,
    clear() {
      rooms.clear();
      samples = events = 0;
    },
  };
}
