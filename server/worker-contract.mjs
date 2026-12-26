// Private wire format shared with aneto/protocol.rs. Version 1 is independent
// of the simulation pin and the checkpoint format. Historical binaries keep
// their original envelopes.
import { foods, portionIds, raceLimitHours } from "../crates/pyren3d-viewer/race-catalog.js";
import { raceProfile } from "./sectors.mjs";
import { applyPolicies } from "./race-plan.mjs";

const protocolVersion = engine => engine === 180 ? 1 : undefined;

// Only the internal worker uses stock indices. The journal stores stable product IDs.
function workerPlan(plan, ids, eventConfig) {
  // The worker uses the presence of each policy to enable that family of
  // incidents. In manual mode it never schedules the corresponding fallback.
  if (plan.manualDecisions) {
    plan = { ...plan };
    applyPolicies(plan, {}, eventConfig);
  }
  if (!plan.kit || !plan.timeline) return plan;

  const events = plan.timeline.events.map((e) =>
    foods[e.kind]?.id ? { m: e.m, kind: "portion", index: ids.indexOf(foods[e.kind].id) } : e,
  );
  return { ...plan, timeline: { ...plan.timeline, events } };
}

export function workerRequest({ id, plan, ability, commands, evolving, route = "aneto", weather, briefing, forecast, eventConfig }, elapsed, { dark, simulation }) {
  const ids = portionIds(plan.kit ?? []);
  const { course, sectors } = raceProfile(route);
  const sectorEnds = plan.timeline
    ? [...plan.timeline.efforts.slice(1).map(e => e.m), course.m]
    : sectors.map(s => s.end);
  return {
    profileKey: simulation.engine === 180 ? simulation.profile : undefined,
    entry: {
      id,
      plan: workerPlan(plan, ids, eventConfig),
      ability,
      evolving,
      eventConfig,
      dark,
      legacySlowWalk: simulation.rules === 1,
      driftRecovery: simulation.rules >= 3 || undefined,
      legRecovery: simulation.rules >= 4 || undefined,
      armRecovery: simulation.rules >= 5 || undefined,
      uphillPoles: simulation.rules >= 6 || undefined,
      route,
      weather,
      limit_s: raceLimitHours(course) * 3600,
      aid: course.aid,
      summit: course.summit,
      sectorEnds,
    },
    briefing,
    forecast,
    elapsed,
    commands: commands.map((d) =>
      foods[d.action]?.id ? { ...d, action: "portion", value: ids.indexOf(foods[d.action].id) } : d,
    ),
  };
}

export function encodeRequest(engine, request, profile, reportWork) {
  return JSON.stringify({
    ...request, profile, protocolVersion: protocolVersion(engine), reportWork: reportWork || undefined,
  }) + "\n";
}

const count = n => Number.isSafeInteger(n) && n >= 0;
const record = value => value !== null && typeof value === "object" && !Array.isArray(value);
const only = (result, ...keys) => Object.keys(result).every(key => keys.includes(key));

function metricsMatch(metrics, seconds) {
  return record(metrics) && metrics.seconds === seconds && count(metrics.energyPct) &&
    count(metrics.stoppedS) && count(metrics.portions) && count(metrics.carbsG) &&
    (metrics.splits === undefined || (Array.isArray(metrics.splits) &&
      metrics.splits.every(split => count(split?.at) && count(split.m))));
}

function forecastReply(result) {
  const { status, seconds, night, unplanned, dayLit, metrics } = result;
  if (status === "withdrawn")
    return only(result, "status", "withdrawal") && typeof result.withdrawal === "string";
  if (status !== "finished")
    return only(result, "status") && ["blocked", "limit", "incomplete"].includes(status);
  return only(result, "status", "seconds", "night", "unplanned", "dayLit", "metrics") &&
    [seconds, night, unplanned, dayLit].every(count) && unplanned <= night && night + dayLit <= seconds &&
    metricsMatch(metrics, seconds);
}

// Live fields are copied to the private bib. Never forward a new transport
// field just because the process returned a plausible status.
const liveFields = new Set([
  "status", "time", "m", "trace", "pace", "alt", "speed", "bpm", "zone", "reserve", "energy", "vitals",
  "aid", "summit", "stop", "refill", "aidRefilled", "banana", "cup", "rest", "sips", "deficit", "mixedMl", "water",
  "drunk", "food", "eaten", "gels", "bars", "purees", "portions", "plannedPoles", "poles", "wearing",
  "gloves", "fleece", "insulated", "lamp", "headlamp", "dark", "weather", "standing", "blocked", "error",
  "nextEvent", "missed", "raceEvents", "impact", "paceCap", "paceCapEpisode", "stopEpisode", "feed",
  "measurements", "withdrawal", "recoveryS", "forcedWalk", "metrics", "checkpoint", "resumedAt",
]);

function liveReply(result, engine, request) {
  const { status, time, m, checkpoint, resumedAt, metrics } = result;
  if (result.needsCheckpoint === true)
    return only(result, "needsCheckpoint") && request.checkpointAt > 0 && !request.checkpoint;
  if (resumedAt !== undefined && (!request.checkpoint || resumedAt !== request.checkpoint.at)) return false;
  if (result.error != null)
    return only(result, "error", "errorIndex", "resumedAt") && typeof result.error === "string" &&
      result.error.length > 0 && count(result.errorIndex) && result.errorIndex < request.commands.length;
  if (result.aidRefilled !== undefined && (engine !== 180 || typeof result.aidRefilled !== "boolean")) return false;
  if (!Object.keys(result).every(key => liveFields.has(key)) ||
      !["running", "finished", "out"].includes(status) || !count(time) || time > request.elapsed ||
      (status === "running" && time !== request.elapsed) || !count(m) ||
      !Array.isArray(result.trace) || result.trace[0] !== 0 || !result.trace.every(count) ||
      !Array.isArray(result.feed) ||
      ![result.speed, result.energy, result.bpm, result.water, result.reserve].every(Number.isFinite)) return false;
  if (checkpoint !== undefined && (status !== "running" || engine === 140 ||
      checkpoint?.version !== (engine === 171 ? 1 : 2) || checkpoint.at !== time ||
      checkpoint.revision !== request.commands.length || typeof checkpoint.data !== "string" ||
      !checkpoint.data.length || checkpoint.data.length > 1024 * 1024)) return false;
  return status === "finished" ? metricsMatch(metrics, time) : metrics === undefined;
}

// Throw before acknowledging a terrain transfer or exposing a partial reply.
// The transport discards this process and reports only SimulationUnavailable.
export function decodeReply(line, engine, request) {
  const result = JSON.parse(line);
  if (result?.workerVersion !== engine || result.protocolVersion !== protocolVersion(engine))
    throw Error("Incompatible race worker");
  const { retainedProfiles: profiles, workerStats: stats } = result;
  delete result.workerVersion;
  delete result.protocolVersion;
  delete result.retainedProfiles;
  delete result.workerStats;
  if (profiles !== undefined && (!Array.isArray(profiles) || profiles.some(k => typeof k !== "string")))
    throw Error("Invalid profile acknowledgement");
  const valid = request.briefing
    ? only(result, "crampons", "piolet") && typeof result.crampons === "boolean" && typeof result.piolet === "boolean"
    : request.forecast ? forecastReply(result) : liveReply(result, engine, request);
  if (!valid) throw Error("Invalid race worker reply");
  return { result, profiles, stats };
}
