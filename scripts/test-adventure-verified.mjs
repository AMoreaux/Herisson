// End-to-end local proof against all adventure migrations. No project credentials.
import { checkpointJournal, verification } from "../server/adventure.mjs";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { deflateRawSync, inflateRawSync } from "node:zlib";
import { basename } from "node:path";

const socket = process.argv[2];
assert(socket?.startsWith("/") && /^advverified\.[a-zA-Z0-9]+$/.test(basename(socket)));
const owner = "00000000-0000-0000-0000-000000000001";
const sql = (statement) =>
  execFileSync("psql", ["-XqAt", "-v", "ON_ERROR_STOP=1", "-h", socket, "-U", "test_admin", "postgres"], {
    input: statement,
    encoding: "utf8",
    maxBuffer: 8000000,
  }).trim();
const rpc = (statement) =>
  JSON.parse(
    sql(`set role authenticated;
    set request.headers='{"x-adventure-secret":"${"a".repeat(64)}"}';
    set request.jwt.claim.sub='${owner}'; select ${statement};`),
  );
let elapsed = 0, hits = 0, fullBytes = 0, wireBytes = 0;
const exchange = (_, args) => {
  const data = args.p_write ? "'" + JSON.stringify(args.p_write).replaceAll("'", "''") + "'" : "null";
  const row = args.p_known
    ? rpc(`public.adventure_verified_read('${owner}','${owner}','${args.p_known}')`)
    : rpc(`public.adventure_verified('${owner}','${owner}',${data})`);
  if (args.p_known) {
    wireBytes += Buffer.byteLength(JSON.stringify(row));
    if (row.previousSha256) {
      assert.equal(row.previousSha256, args.p_known);
      assert.ok(!("previous" in row));
      hits++;
      const original = rpc(`public.adventure_verified('${owner}','${owner}',null)`);
      fullBytes += Buffer.byteLength(JSON.stringify(original));
      assert.ok(original.previous);
    } else fullBytes += Buffer.byteLength(JSON.stringify(row));
  }
  // Replay the live input rate without waiting ten minutes in a CI job.
  if (!args.p_write && row.at && elapsed !== null) row.at = row.now - elapsed;
  return row;
};
const savedState = () => {
  const { previous } = exchange("local", { p_write: null });
  return JSON.parse(inflateRawSync(Buffer.from(previous, "base64")));
};
function replaceState(state) {
  const checkpoint = deflateRawSync(JSON.stringify(state)).toString("base64");
  sql(`update adventure_private.live set checkpoint='${checkpoint}' where owner_id='${owner}'`);
}
const verify = verification({
  identify: async () => ({ uid: owner }),
  exchange: checkpointJournal(exchange),
  sleep: async () => {},
});
let revision = 0;
const send = async (op, extra = {}, validate = verify) => {
  const body = { op, avatar: owner, owner, nonce: randomUUID(), revision, ...extra };
  const reply = await validate("local", body);
  assert(!("previous" in reply || "proofs" in reply));
  if (op !== "read") assert.equal(reply.revision, revision + 1);
  revision = reply.revision;
  return reply;
};
const line = "start:hospice-france",
  hut = "refuge:way/63820853";
await assert.rejects(send("begin", { line: "parking:way/1530149422" }));
await assert.rejects(send("begin", { line: hut }));
const fresh = await send("begin", { line });
assert.equal(fresh.display.drops, 300);
const { simulation, altitude_revision, ...legacy } = savedState();
assert.equal(altitude_revision, 3);
assert.equal(simulation.schema, 1);
assert.equal(simulation.engine, 1);
assert.equal(simulation.terrain, "maladeta-4");
assert.equal(simulation.rules, 1);
assert.equal(simulation.catalogue, "2026-12-17");
assert.equal(simulation.terrainCrc, 1_613_691_179);
assert.equal(typeof simulation.catalogueCrc, "number");
assert(!("simulation" in fresh || "simulation" in fresh.display));
const p = fresh.display.position;
const walk = (aim) => ({ aim, effort: 65, boost: false });
await assert.rejects(send("walk", { inputs: [walk(p)] }), /temps du serveur/);
elapsed = 13000;
await assert.rejects(send("walk", { inputs: [walk([0, 0])] }), /éloignée/);
await assert.rejects(send("walk", { inputs: [{ ...walk(p), distance: 1200 }] }));
// Only the private journal can supply a checkpoint. Changing one version
// must reject the walk without preventing a read or touching the journal.
for (const key of Object.keys(simulation)) {
  const changed = { ...simulation, [key]: typeof simulation[key] === "number" ? 0 : "unknown" };
  replaceState({ ...legacy, simulation: changed });
  await assert.rejects(send("walk", { inputs: [walk(p)] }), /version/i);
  assert.deepEqual(await send("read"), fresh);
  assert.deepEqual(savedState().simulation, changed);
}
replaceState({ ...legacy, simulation: null });
await assert.rejects(send("walk", { inputs: [walk(p)] }));
// Ground is migrated independently from the original terrain pin, including
// the previous worker's ridge corrections and pre-versioning checkpoints.
replaceState({ ...legacy, simulation, altitude_revision: altitude_revision + 1 });
await assert.rejects(send("walk", { inputs: [walk(p)] }), /version/i);
for (const terrainCrc of [2_428_989_977, 2_189_853_266, 1_260_681_139, 3_814_235_889, 2_019_581_594]) {
  const prior = { ...simulation, terrainCrc };
  replaceState({ ...legacy, simulation: prior });
  await send("walk", { inputs: [walk(p)] });
  const migrated = savedState();
  assert.deepEqual(migrated.simulation, prior);
  assert.equal(migrated.altitude_revision, altitude_revision);
}
// A save made before climbing, alpine gear or paragliding keeps its original pin.
for (const catalogueCrc of [2_339_274_905, 2_842_208_545, 477_099_144]) {
  const prior = { ...simulation, catalogueCrc };
  replaceState({ ...legacy, simulation: prior });
  await send("walk", { inputs: [walk(p)] });
  assert.deepEqual(savedState().simulation, prior);
}
replaceState(legacy);
await send("walk", { inputs: [walk(p)] });
assert.deepEqual(savedState().simulation, simulation);
const flask = { action: { op: "buy", id: "salomon-soft-flask-500-42" } };
await assert.rejects(send("walk", { inputs: [flask] }));
// Follow the driveway from the van to the terrace, not through the building.
assert.ok(Math.hypot(p[0] - 3188.3175, p[1] - 6818.5829) < 0.01);
let arrival, stamps = 0;
for (const aim of [[3204.3175, 6815.5829], [3228.2175, 6790.5829],
  [3236.4175, 6782.7829], [3260.3175, 6775.0829], [3262.4761, 6785.7439]]) {
  for (let i = 0; i < 6; i++) {
    arrival = await send("walk", { inputs: Array(40).fill(walk(aim)) });
    stamps += arrival.accepted;
    const [x, y] = arrival.display.position;
    if (Math.hypot(x - aim[0], y - aim[1]) < 0.5) break;
    assert.ok(i < 5, "Accès au refuge interrompu");
  }
}
assert.equal(stamps, 1);
assert.equal(arrival.display.at, null);
const traverse = (days, from = hut) => send("walk", { inputs: [{ action: { op: "traverse-start", from, days } }] });
await assert.rejects(traverse(2), /hors refuge/);
const balance = arrival.display.drops;
assert.ok(balance >= 330 && balance <= 335);
const buy = (id) => send("walk", { inputs: [{ action: { op: "buy", id } }] });
const schoolKit = reserve => send("walk", { inputs: [{ action: { op: "school-kit", reserve } }] });
await assert.rejects(schoolKit(true));
await assert.rejects(buy("montre-gps"));
let state = await send("walk", { inputs: [{ action: { op: "enter" } }] });
assert.equal(state.display.at, hut);
assert.equal((await schoolKit(true)).display.drops, balance);
assert.equal(savedState().journey.school_kit, true);
await assert.rejects(buy("degaines-6"), /succès/);
await schoolKit(false);
assert.equal(savedState().journey.school_kit, false);
await assert.rejects(buy("short-double"), /succès/);
await assert.rejects(buy("gps-randonnee"), /succès/);
assert.ok((await send("read")).display.achievements.includes("Premier refuge"));
assert.equal((await buy("montre-gps")).display.drops, balance);
assert.equal((await buy("pansement")).display.drops, balance - 10);
console.log("Hospice, porte, équipement gratuit sur succès et consommables payants validés.");
await assert.rejects(traverse(4), /inconnue/);
await assert.rejects(traverse(2, "refuge:way/220270171"), /hors refuge/);
await traverse(5);
const trek = savedState().traverse;
assert.equal(trek.days, 5);
assert.equal(trek.controls.length, 1);
state = await send("walk", { inputs: [{ action: { op: "sleep", hours: 6 } }] });
assert.equal(state.display.drops, balance - 60);
const night = 6 * 3600 / 3.25;
assert.deepEqual(state.display.rest, { kind: "sleep", remaining: night });
const door = state.display.position;
const idle = Array.from({ length: 13 }, () => walk(door));
elapsed = 10_000;
state = await send("walk", { inputs: [{ rest: 10 }] });
assert.ok(Math.abs(state.display.rest.remaining - (night - 10)) < 1e-6);
await assert.rejects(send("walk", { inputs: [walk([door[0] + 50, door[1]])] }));
await assert.rejects(send("walk", { inputs: [{ action: { op: "exit" } }] }), /en cours/);
await assert.rejects(send("walk", { inputs: [{ action: { op: "rest-finished" } }] }), /attente/);
// Host time counts once, excluding the paid 4 seconds of stationary ticks.
elapsed = 3_600_000;
state = await send("walk", { inputs: idle });
assert.ok(Math.abs(state.display.rest.remaining - (night - 3610)) < 1e-6);
assert.deepEqual(state.display.position, door);
assert.equal(state.accepted, 0);
elapsed = Math.ceil((night - 3610) * 1000);
state = await send("walk", { inputs: [{ action: { op: "rest-finished" } }] });
elapsed = 13_000;
assert.equal(state.display.rest, null);
assert.equal(state.display.drops, balance - 60);
assert.deepEqual(savedState().traverse, trek);
assert.equal(state.accepted, 1);
assert.equal(state.display.seconds, 0);
assert.deepEqual(savedState().simulation, simulation);
assert.notEqual(savedState().trip, legacy.trip);
console.log("Ancienne sauvegarde, refus des versions inconnues et reprise après sommeil validés.");
assert.equal(
  sql("select string_agg(summary->>'kind',',' order by summary->>'kind') from public.adventure_attempts"),
  "endurance,segment",
);
assert.equal(sql("select count(*) from public.adventure_record_votes where result or ghost or weight"), "0");
const replay = sql("select nonce from adventure_private.live");
assert.deepEqual(
  await verify("local", {
    op: "walk",
    owner,
    avatar: owner,
    nonce: replay,
    revision: revision - 1,
    inputs: [walk(p)],
  }),
  state,
);
await assert.rejects(
  verify("local", {
    op: "walk",
    owner,
    avatar: owner,
    nonce: randomUUID(),
    revision: revision - 1,
    inputs: [walk(p)],
  }),
);
console.log("Reprise, sommeil, endurance, confidentialité, doublons et concurrence validés.");

assert.deepEqual(savedState().traverse, trek);
await send("walk", { inputs: [{ action: { op: "traverse-clear" } }] });
assert.equal(savedState().traverse, undefined);

// A partial night survives a disconnected client. A read does not spend
// server time. Only the wake command settles the 40 minutes away.
const beforeSleep = savedState();
const bedtime = await send("walk", { inputs: [{ action: { op: "sleep", hours: 4 } }] });
elapsed = 40 * 60 * 1000;
assert.deepEqual((await send("read")).display.rest, bedtime.display.rest);
const early = await send("walk", { inputs: [{ action: { op: "wake" } }] });
assert.equal(early.display.rest, null);
assert.equal(early.display.seconds, 40 * 60 * 3.25);
assert.equal(early.display.drops, bedtime.display.drops);
assert.equal(early.accepted, 0);
assert.deepEqual(early.display.position, door);
assert.equal(savedState().trip, beforeSleep.trip);
assert.equal(savedState().journey.completed, beforeSleep.journey.completed);
elapsed = 13_000;
await assert.rejects(send("walk", { inputs: [{ action: { op: "wake" } }] }), /Aucun repos/);
console.log("Réveil anticipé hors ligne et maintien de l’étape validés.");

// Force an incident in the middle of a batch, independently of random draws.
const restart = await send("begin", { line });
const stationary = walk(restart.display.position);
const advance = (n) => send("walk", { inputs: Array(n).fill(stationary) });
for (let i = 0; i < 14; i++) await advance(40);
const before = await advance(35);
assert.equal(before.display.seconds, 595);
assert.equal(before.display.incident, null);
// Seed an almost complete heat episode in the private fixture. Weather
// now belongs to the game and is not supplied by an external service.
const warm = savedState();
warm.snapshot.thermal_loads.ambient = 0.65;
warm.snapshot.thermal_loads.reading.heat = 0.65;
warm.snapshot.thermal_loads.reading.cold = 0;
warm.journey.events.last_hot_at = 595;
warm.journey.events.hot_s = 595;
replaceState(warm);
// Use the real database clock for both the interruption and its suffix.
// Advancing only the read-side clock would backdate the next commit.
elapsed = null;
await wait(3500);
const interrupted = await advance(11);
const question = interrupted.display.incident;
assert.equal(question.kind, "heat");
assert.equal(interrupted.display.seconds, 600);
assert.equal(interrupted.display.consumed, 5);
assert.ok(question.episode);
assert.equal(question.choices.length, 2);
assert.deepEqual((await send("read")).display.incident, question);
await assert.rejects(advance(1), /imprévu/);
const decide = (choice) => ({ action: { op: "decide", choice } });
await assert.rejects(send("walk", { inputs: [decide("expired-rest")] }), /expirée/);
assert.deepEqual((await send("read")).display.incident, question);
const answer = decide(question.choices[1].id);
const nonce = randomUUID();
const response = { nonce, inputs: [answer, ...Array(6).fill(stationary)] };
// Commit one side of a transfer between the native replay and its first
// write. The SQL test below covers both parties together.
function withTransfer(receiving, firstBudget) {
  const calls = { reads: 0, writes: 0, waits: [] };
  const validate = verification({
    identify: async () => ({ uid: owner }),
    sleep: async (ms) => {
      calls.waits.push(ms);
      await wait(ms);
    },
    exchange: checkpointJournal((token, args) => {
      if (!args.p_write) {
        const row = exchange(token, args);
        if (++calls.reads === 1 && firstBudget !== undefined) {
          row.credit = 0;
          row.at = row.now - firstBudget;
        }
        return row;
      }
      if (++calls.writes === 1) {
        sql(`update adventure_private.live set
          inventory=public.adventure_transfer_pack(inventory,'food','maurten-gel-100',${receiving}),
          ticket=gen_random_uuid() where owner_id='${owner}'`);
      }
      return exchange(token, args);
    }),
  });
  return { calls, validate };
}
// Six steps take 1846.154 ms. Force a 150 ms wait before receiving a gel.
const gift = withTransfer(true, 1697);
const resolved = await send("walk", response, gift.validate);
assert.deepEqual(gift.calls, { reads: 3, writes: 2, waits: [150] });
const saved = exchange("local", { p_write: null });
assert.equal(saved.inventory.stock["maurten-gel-100"].carried, 1);
assert.equal(saved.inventory.transfer_seq, 1);
assert.equal(resolved.display.seconds, 606);
assert.equal(resolved.display.incident, null);
assert.deepEqual(
  await verify("local", { owner, avatar: owner, op: "walk", revision: revision - 1, ...response }),
  resolved,
);
await assert.rejects(send("walk", { inputs: [answer] }), /déjà prise/);
console.log("Imprévu à 600 s, reprise avec transfert concurrent et réponse unique validés.");

// The same gel cannot be both given away and eaten on the stale snapshot.
const donation = withTransfer(false);
const eat = { action: { op: "eat", id: "maurten-gel-100" } };
await assert.rejects(send("walk", { inputs: [eat] }, donation.validate), /pas emporté/);
assert.deepEqual(donation.calls, { reads: 2, writes: 1, waits: [] });
const afterGift = exchange("local", { p_write: null });
assert.equal(afterGift.inventory.stock["maurten-gel-100"], undefined);
assert.equal(afterGift.inventory.transfer_seq, 2);
assert.equal(afterGift.revision, saved.revision);
assert.equal(afterGift.previous, saved.previous);
console.log("Dernière ration donnée, consommation concurrente refusée sans écraser le don.");

// An empty instance must resume from the private database without any browser state.
const cold = verification({ identify: async () => ({ uid: owner }), exchange: checkpointJournal(exchange) });
assert.deepEqual(await cold("local", { owner, avatar: owner, op: "read" }), await send("read"));
assert.ok(hits > 10 && wireBytes < fullBytes);
console.log("Verified reads with a cache candidate", { hits, fullBytes, wireBytes });
