// The private simulation contract is independent of the database write revision.
// A new incompatible worker needs a new id. Keep the previous executable available.
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { raceProfile } from "./sectors.mjs";
import { products, lightingProducts, raceLimitHours } from "../crates/pyren3d-viewer/race-catalog.js";

const currentEngine = 180;
const binaries = new Map([[currentEngine, "aneto"], [171, "aneto-171"], [140, "aneto-140"]]);
const fingerprint = data => createHash("sha256").update(JSON.stringify(data)).digest("hex");
const catalogue = fingerprint([products, lightingProducts]);
const profiles = new WeakMap();

// These are server failures, never invalid player input. In particular they
// must not cause the alert scheduler to unsubscribe the runner.
export class SimulationUnavailable extends Error {
  name = "SimulationUnavailable";
  constructor() {
    super("Version de simulation indisponible.");
  }
}

export class ReplayFailure extends Error {
  name = "ReplayFailure";
  constructor(bib, errorIndex) {
    super("Impossible de rejouer une décision enregistrée.");
    this.bib = bib;
    this.errorIndex = errorIndex;
  }
}

export function binaryFor(engine) {
  const name = binaries.get(engine);
  if (!name) throw new SimulationUnavailable();
  return new URL("../target/release/" + name, import.meta.url);
}

// #171 can run both the original walking rules and the new active walk.
// Only #140 predates active walking. New races use the progressive thermal model.
export function simulationFor(route, engine = currentEngine, activeWalking = engine !== 140) {
  const data = raceProfile(route);
  if (!data || !binaries.has(engine) || (engine === 140 && activeWalking)) throw new SimulationUnavailable();
  if (!profiles.has(data)) {
    const { course, rows, sectors } = data;
    profiles.set(data, fingerprint([
      course.id, course.m, course.aid, course.summit, raceLimitHours(course), sectors.map(s => s.end), rows,
    ]));
  }
  const rules = !activeWalking ? 1 : engine === currentEngine ? 6 : 2;
  return { engine, rules, catalogue, profile: profiles.get(data) };
}

// These are optional accelerators. Invalid metadata always falls back to
// the complete command journal. Rust checks the body and its exact prefix.
export function checkpointOptions(room, player, elapsed) {
  const engine = room.simulation.engine;
  if (engine !== 171 && engine !== currentEngine) return {};
  const version = engine === 171 ? 1 : 2;
  const point = player.checkpoint;
  const checkpoint = point?.version === version && isDeepStrictEqual(point.simulation, room.simulation)
    && Number.isSafeInteger(point.at) && point.at > 0 && point.at <= (room.limitHours ?? 12) * 3600
    && Number.isSafeInteger(point.revision) && point.revision >= 0 && point.revision <= player.commands.length
    && typeof point.data === "string" && point.data.length <= 1024 * 1024
    ? point : undefined;
  // Even at ×60, avoid rewriting every bib on every six-second tick.
  const interval = Math.max(300, 30 * (room.timeScale ?? 1));
  // An older request may replay from zero but must not rewind the saved point.
  return {
    checkpoint: checkpoint?.at <= elapsed ? checkpoint : undefined,
    saveCheckpoint: elapsed - (checkpoint?.at ?? 0) >= interval,
  };
}

// Rooms predating #147 have no speed field. Do not select an older engine
// on the strength of a rejected command. Only use the pre-race metrics saved
// by the server, before any new action, and require agreement across bibs.
export async function resolveSimulation(room, forecast) {
  // Both the worker and raceProfile default to Aneto for the oldest rooms.
  if (room.players.some(p => (p.route ?? "aneto") !== (room.route ?? "aneto")))
    throw new SimulationUnavailable();
  const activeWalking = room.activeWalking === true;
  if (room.simulation !== undefined) {
    const pin = room.simulation;
    if (!pin) throw new SimulationUnavailable();
    const expected = simulationFor(room.route, pin.engine, activeWalking);
    // The same worker keeps the exact recovery rules of older rooms.
    if (expected.engine === 180 && expected.rules === 6 && [2, 3, 4, 5].includes(pin.rules))
      expected.rules = pin.rules;
    if (!isDeepStrictEqual(pin, expected))
      throw new SimulationUnavailable();
    return pin;
  }
  // The implicit version for unmarked modern rooms stays fixed on upgrades.
  const baseline = simulationFor(room.route, 171, activeWalking);
  const modern = activeWalking || room.timeScale != null || room.limitHours != null;
  // A finished runner loses the verified ability. Only equal-profile rooms
  // can reproduce that runner's original forecast after the finish.
  const evidence = room.players.flatMap(player => {
    const expected = player.prediction ??
      (room.mode === "strategie" && player.state?.comparison?.planned);
    return expected ? [{ player, expected }] : [];
  });
  if (!evidence.length) return baseline;
  const candidates = modern ? [baseline] : [baseline, simulationFor(room.route, 140)];
  for (const pin of candidates) {
    let matched = true;
    for (const { player, expected } of evidence) {
      const result = await forecast({ ...room, simulation: pin }, player.plan, player.ability);
      // #130 saved all the aggregate fields but had no sector splits yet.
      const metrics = { ...result.metrics };
      if (!Object.hasOwn(expected, "splits")) delete metrics.splits;
      if (result.status !== "finished" || !isDeepStrictEqual(metrics, expected)) {
        matched = false;
        break;
      }
    }
    if (matched) return pin;
  }
  throw new SimulationUnavailable();
}
