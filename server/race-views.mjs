import { avatarId } from "../crates/pyren3d-viewer/race-avatar.js";
import { diagnostics } from "./diagnostics.mjs";
import { raceProfile } from "./sectors.mjs";
import { bibOwner } from "./race-access.mjs";
import { racePhase } from "./race-rules.mjs";

export function directory(entries, uid, now) {
  const races = entries.map(({ id, route, mode, start, timeScale = 1, entrants, finished, replay, activeOwners }) => {
    const phase = racePhase(now < start, entrants, finished);
    // Owner keys stay inside the journal and the race server. Only the
    // signed-in account can see whether it has a bib.
    const card = { id, route, mode, start, timeScale, entrants, phase, replay: phase === "finished" && !!replay };
    if (activeOwners?.includes(bibOwner(id, uid))) {
      if (phase === "waiting") card.registered = true;
      if (phase === "live") card.canResume = true;
    }
    return card;
  });
  return { now, races };
}

export function forecastView(result, ability) {
  const { status, seconds, night, unplanned, dayLit } = result;
  const personal = !!ability;
  if (status === "withdrawn") return { status, personal, withdrawal: result.withdrawal };
  if (status !== "finished") return { status, personal };
  return { status, personal, seconds, night, unplanned, dayLit };
}

function standings(room) {
  const order = { finished: 0, running: 1, out: 2 };
  const rows = room.players.map(({ name, badge, state }, i) => ({
    bib: i + 1,
    name,
    badge: avatarId(badge),
    me: false,
    status: state?.status || "waiting",
    ...(state?.blocked ? { blocked: true } : {}),
    ...(state?.withdrawal ? { withdrawn: true } : {}),
    m: state?.m ?? 0,
    time: state?.time ?? 0,
    summit: state?.summit,
    aid: state?.aid,
    stop: state?.stop,
    speed: state?.speed,
    gear: state && { jacket: !!state.wearing, poles: !!state.poles },
    cheers: (room.cheers || []).filter((c) => c.bib === i + 1).length,
  }));
  function compare(a, b) {
    return order[a.status] - order[b.status] || (a.status === "finished" ? a.time - b.time : b.m - a.m);
  }
  rows.sort(compare);
  rows.forEach((r, i) => {
    r.rank =
      r.status === "waiting" || r.status === "out"
        ? null
        : i && !compare(r, rows[i - 1])
          ? rows[i - 1].rank
          : i + 1;
  });
  return rows;
}

// The feed uses the revision read from the journal. The published frame
// anticipates the next revision only if the caller is about to save it.
export function buildFrame(room, feedCache, { now, phase, version, dirty }) {
  const before = phase === "waiting";
  const timeScale = room.timeScale ?? 1;
  const rows = standings(room);
  const { course, sectors, difficultyChanges } = raceProfile(room.route);
  const journalStart = diagnostics && performance.now();
  const { feed, personal: bibFeeds } = feedCache.read(room, version, course);
  diagnostics?.sample("journal.ms", performance.now() - journalStart);
  if (phase === "finished") {
    for (const row of rows) {
      const { state, plan } = room.players[row.bib - 1];
      row.trace = state?.trace;
      row.tactics = {
        efforts: plan.timeline?.efforts.map((e) => e.pace),
        starts: plan.timeline?.efforts.map((e) => e.m),
        climb: plan.climb,
        descent: plan.descent,
        finish: plan.finish || 0,
        stop: state.stop,
        drunk: state.drunk,
        eaten: state.eaten,
      };
    }
  }
  const shared = {
    version: version + Number(dirty),
    id: room.id,
    feed,
    evolving: !!room.evolving,
    route: room.route ?? "aneto",
    sectors,
    difficultyChanges,
    requirements: room.requirements,
    weather: room.weather ?? (room.evolving ? "storm" : "cold"),
    mode: room.mode,
    timeScale,
    ...(room.eventConfig && { eventMode: room.eventConfig.mode, digestDecisions: !!room.eventConfig.decisions }),
    ...(room.eventConfig?.lighting ? { lighting: true } : {}),
    ...(room.eventConfig?.crampDecisions ? { crampDecisions: true } : {}),
    ...(room.eventConfig?.injuryDecisions ? { injuryDecisions: true } : {}),
    ...(before && room.eventConfig?.crampRules ? { crampRules: room.eventConfig.crampRules } : {}),
    ...(before && room.eventConfig?.injuryRules ? { injuryRules: room.eventConfig.injuryRules } : {}),
    ...(room.eventConfig?.shellDecisions ? { shellDecisions: true } : {}),
    ...(room.eventConfig?.weatherDecisions ? { weatherDecisions: true } : {}),
    start: room.start,
    phase,
    now,
    rows,
  };
  const personal = Object.fromEntries(
    room.players.map((p, i) => [
      p.owner,
      {
        bib: i + 1,
        me: {
          plan: p.plan,
          phoneUntil: p.phone && !p.phone.pending && p.phone.until > now ? p.phone.until : undefined,
          state: p.state && { ...p.state, trace: undefined, feed: bibFeeds[i] },
          revision: before ? p.revision || 0 : p.commands.length,
        },
      },
    ]),
  );
  return { shared, personal };
}

// Separate the public leaderboard from the private bib at the last boundary.
export function project({ shared, personal }, key, realtime) {
  const own = personal[key];
  return {
    ...shared,
    timeScale: shared.timeScale ?? 1,
    rows: shared.rows.map((row) => ({ ...row, me: row.bib === own?.bib })),
    me: own?.me,
    stream: typeof realtime === "function" ? realtime(shared.id, own ? key : undefined) : realtime ? "aneto:" + shared.id + (own ? ":" + key : "") : undefined,
  };
}
