// Private host/worker contract. A failed check is a service failure (503).
// Never persist a partial reply or return a raw checkpoint to the viewer.
import { ADVENTURE_SPEED } from "../crates/pyren3d-viewer/adventure-time.js";
import { isDeepStrictEqual } from "node:util";

export const protocol = 1;
export const maxStateBytes = 12_000_000;
const object = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const fields = (obj, ...keys) =>
  object(obj) && Object.keys(obj).length === keys.length && keys.every((k) => Object.hasOwn(obj, k));
const count = (v) => Number.isSafeInteger(v) && v >= 0;
const point = (p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);
const checksum = (v) => count(v) && v <= 0xffffffff;

function check(ok) {
  if (!ok) throw Error("Réponse de simulation Aventure incompatible.");
}

function parseState(text) {
  check(typeof text === "string" && Buffer.byteLength(text) <= maxStateBytes);
  try {
    return JSON.parse(text);
  } catch {
    throw Error("État de simulation Aventure illisible.");
  }
}

function checkVersion(pin, previous) {
  // The SQL replay verifier accepts this rules/terrain/catalogue combination.
  check(
    fields(pin, "schema", "engine", "rules", "catalogue", "terrain", "catalogueCrc", "terrainCrc") &&
      pin.schema === 1 &&
      pin.engine === 1 &&
      pin.rules === 1 &&
      pin.terrain === "maladeta-4" &&
      pin.catalogue === "2026-12-17" &&
      checksum(pin.terrainCrc) &&
      checksum(pin.catalogueCrc),
  );
  if (previous != null) {
    const prior = parseState(previous);
    check(object(prior) && (!Object.hasOwn(prior, "simulation") || isDeepStrictEqual(prior.simulation, pin)));
    return prior;
  }
}

const emptyXp = { trail: 0, trek: 0, climbing: 0, alpinism: 0 };
// Mirror the migration against the private PREVIOUS checkpoint only.
// A new game has no historical practice, even if its first batch moves.
function historicalCredit(before, from) {
  const mm = x => Math.round(x * 1000) / 1000;
  const [rock, ice, , wall] = (before?.practice ?? [0, 0, 0, 0]).map(mm);
  const distance = mm(before?.distance_m ?? 0);
  const ground = Math.max(0, distance - wall - 8 * ice);
  const share = distance > 0 ? ground / distance : 0;
  const equivalent = ground + share * (5 * mm(before?.ascent_m ?? 0) + 2 * mm(before?.descent_m ?? 0));
  const iceFloor = Math.floor(ice * 0.4);
  const paid = from.trail + from.trek + Math.max(0, from.alpinism - iceFloor);
  const common = Math.max(0, Math.floor((Math.min(0xffffffff, Math.floor(equivalent / 50)) - paid) / 2));
  return {
    trail: Math.min(122500 - from.trail, common),
    trek: Math.min(122500 - from.trek, common),
    climbing: Math.max(0, Math.min(122500, Math.floor(rock * 0.75)) - from.climbing),
    alpinism: Math.max(0, Math.min(122500, iceFloor) - from.alpinism),
  };
}

function checkExperience(before, after, display, inputs) {
  // Old checkpoints omit zero totals. A reconnect cannot manufacture XP.
  const from = before?.disciplines === undefined ? emptyXp : before.disciplines;
  const to = after.disciplines === undefined ? emptyXp : after.disciplines;
  const shown = display.disciplines === undefined ? emptyXp : display.disciplines;
  for (const totals of [from, to]) {
    check(fields(totals, ...Object.keys(emptyXp)) &&
      Object.values(totals).every(x => count(x) && x <= 122500));
  }
  check(isDeepStrictEqual(shown, to));
  let credit = emptyXp;
  if (before?.historical_xp !== undefined) {
    check(isDeepStrictEqual(before.historical_xp, after.historical_xp));
  } else if (after.historical_xp !== undefined) {
    credit = historicalCredit(before, from);
    check(isDeepStrictEqual(after.historical_xp, credit));
  }
  let gain = 0;
  for (const key of Object.keys(emptyXp)) {
    check(to[key] >= from[key] + credit[key]);
    gain += to[key] - from[key] - credit[key];
  }
  // Generous sanity ceiling, separate from the actual rates in Rust.
  const moves = inputs.slice(0, display.consumed).filter(i =>
    object(i) && (Object.hasOwn(i, "aim") || Object.hasOwn(i, "sacs") || Object.hasOwn(i, "rock")));
  check(gain <= 32 * moves.length);
  if (Object.hasOwn(after, "discipline_fractions")) {
    const parts = after.discipline_fractions;
    check(Array.isArray(parts) && parts.length === 4 && parts.every(x => count(x) && x < 1000000));
  }
}

function checkIncident(q) {
  // The engine adds a nullable explanation for falls and injuries only.
  // Older checkpoints can omit it.
  const keys = ["episode", "kind", "title", "reason", "choices"];
  if (object(q) && Object.hasOwn(q, "fallReason")) {
    check(q.kind === "fall" || q.kind === "injury");
    check(q.fallReason === null || typeof q.fallReason === "string");
    keys.push("fallReason");
  }
  check(
    fields(q, ...keys) &&
      typeof q.episode === "string" &&
      q.episode.length &&
      typeof q.kind === "string" &&
      typeof q.title === "string" &&
      typeof q.reason === "string" &&
      Array.isArray(q.choices) &&
      q.choices.length,
  );
  for (const c of q.choices) {
    check(
      fields(c, "id", "label", "item", "duration", "cap") &&
        typeof c.id === "string" &&
        c.id.startsWith(q.episode + "-") &&
        typeof c.label === "string" &&
        (c.item === null || typeof c.item === "string") &&
        count(c.duration) &&
        Number.isFinite(c.cap),
    );
  }
}

function checkDisplay(d, batch) {
  check(
    fields(
      d,
      "position",
      "seconds",
      "distance",
      "team",
      ...(Object.hasOwn(d, "traverseFinished") ? ["traverseFinished"] : []),
      ...(Object.hasOwn(d, "traverseTeam") ? ["traverseTeam"] : []),
      ...(Object.hasOwn(d, "relay") ? ["relay"] : []),
      "drops",
      "achievements",
      ...(Object.hasOwn(d, "disciplines") ? ["disciplines"] : []),
      "consumed",
      "equipment",
      "at",
      "rest",
      "incident",
      "live",
    ),
  );
  check(
    point(d.position) &&
      count(d.seconds) &&
      Number.isFinite(d.distance) &&
      d.distance >= 0 &&
      count(d.drops) &&
      Array.isArray(d.achievements) &&
      d.achievements.every((name) => typeof name === "string") &&
      d.team === batch.team &&
      (d.traverseTeam == null || d.traverseTeam === batch.team) &&
      typeof d.live === "boolean",
  );
  check(
    fields(d.equipment, "harness", "rope") &&
      typeof d.equipment.harness === "boolean" &&
      [0, 1].includes(d.equipment.rope),
  );
  if (d.relay != null) check(typeof d.relay === "string" && /^[a-z-]+:(?:0|[1-9]\d*)$/.test(d.relay));
  check(d.at === null || typeof d.at === "string");
  if (d.rest !== null)
    check(
      fields(d.rest, "kind", "remaining") &&
        ["sleep", "nap", "recovery"].includes(d.rest.kind) &&
        Number.isFinite(d.rest.remaining) &&
        d.rest.remaining >= 0,
    );
  check(
    count(d.consumed) &&
      d.consumed <= batch.inputs.length &&
      (d.consumed > 0 || !batch.inputs.length) &&
      (d.consumed === batch.inputs.length || d.incident),
  );
  if (d.incident !== null) checkIncident(d.incident);
}

// Breakfast and sleep duration belong to the private checkpoint. Only the timer is public.
function matchesRest(saved, timer) {
  if (!object(saved) || !Object.hasOwn(saved, "breakfast")) return isDeepStrictEqual(saved, timer);
  const { breakfast, hours, clock, camp, ...rest } = saved;
  if (clock !== undefined && clock !== true) return false;
  if (hours !== undefined && (rest.kind !== "sleep" || !Number.isInteger(hours)
    || hours < 4 || hours > 8)) return false;
  if (camp !== undefined && (!object(camp?.kit) || !object(camp?.observed)
    || hours !== undefined || breakfast || rest.kind === "recovery")) return false;
  const limit = rest.kind === "sleep" ? (hours ?? 8) * (clock ? 3600 / ADVENTURE_SPEED : 15)
    : rest.kind === "nap" ? (clock ? 1200 / ADVENTURE_SPEED : 30) : 120;
  return typeof breakfast === "boolean" && (!breakfast || rest.kind === "sleep") &&
    rest.remaining > 0 && rest.remaining <= limit + 1e-6 && isDeepStrictEqual(rest, timer);
}

export function checkReply(batch, reply) {
  check(reply?.protocol === protocol);
  if (Object.hasOwn(reply, "error")) {
    check(typeof reply.error === "string" && reply.error.length && Object.keys(reply).length === 2);
    return;
  }
  const { saved, inventory, positions, proofs, duration, deferredMs, display } = reply;
  check(
    Number.isFinite(duration) && Number.isFinite(deferredMs) && deferredMs >= 0 && deferredMs <= duration,
  );
  checkDisplay(display, batch);
  check(batch.inputs.length || duration === 0);
  check(display.consumed < batch.inputs.length || deferredMs === 0);
  const state = parseState(saved);
  check(
    object(state) &&
      typeof state.trip === "string" &&
      state.trip.length &&
      (batch.previous != null || state.trip === batch.trip) &&
      object(state.slope) &&
      count(state.changed_at) &&
      count(state.departure) &&
      object(state.book?.records) &&
      // A visit stamp is earned near the building. Guarded services only
    // become available after a separate command crosses the door.
    (state.book.shelter === display.at ||
      (state.book.indoors === false && display.at === null && typeof state.book.shelter === "string")) &&
      object(state.journey?.events) &&
      matchesRest(state.journey.rest, display.rest) &&
      isDeepStrictEqual(state.journey.achievements, display.achievements) &&
      state.journey?.drops === display.drops &&
      state.roster === batch.roster &&
      state.snapshot?.version === 2 &&
      object(state.snapshot.state) &&
      state.snapshot.clock_s === display.seconds &&
      state.snapshot.session?.distance_m === display.distance &&
      isDeepStrictEqual(state.at, display.position),
  );
  const prior = checkVersion(state.simulation, batch.previous);
  checkExperience(prior?.journey, state.journey, display, batch.inputs);
  check(object(inventory?.stock) && isDeepStrictEqual(state.pack, inventory));
  check(
    Array.isArray(positions) &&
      positions.length === (batch.team > 1 ? display.consumed : 0) &&
      positions.every((p) => Array.isArray(p) && p.length === 3 && count(p[0]) && p.every(Number.isFinite)),
  );
  const { rules, terrain, catalogue } = state.simulation;
  check(
    Array.isArray(proofs) &&
      (display.traverseFinished === undefined ||
        display.traverseFinished === proofs.some(p => p?.result?.kind === "traverse")) &&
      proofs.every(
        (p) =>
          p?.rules === rules &&
          p.terrain === terrain &&
          p.catalogue === catalogue &&
          p.start === "replayed-v1" &&
          p.members === batch.team &&
          object(p.result) &&
          Array.isArray(p.checks) &&
          count(p.ticks),
      ),
  );
}
