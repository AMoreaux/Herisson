// End-to-end local proof against all adventure migrations. No project credentials.
import { verification } from "../server/adventure.mjs";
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
let elapsed = 0;
const exchange = (_, args) => {
  const data = args.p_write ? "'" + JSON.stringify(args.p_write).replaceAll("'", "''") + "'" : "null";
  const row = rpc(`public.adventure_verified('${owner}','${owner}',${data})`);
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
let weather = null;
const verify = verification({
  identify: async () => ({ uid: owner }),
  exchange,
  weather: () => weather,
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
const line = "parking:way/1530149422",
  hut = "refuge:way/220270171";
await assert.rejects(send("begin", { line: hut }));
const fresh = await send("begin", { line });
assert.equal(fresh.display.drops, 0);
const { simulation, ...legacy } = savedState();
assert.equal(simulation.schema, 1);
assert.equal(simulation.engine, 1);
assert.equal(simulation.terrain, "maladeta-4");
assert.equal(simulation.rules, 1);
assert.equal(simulation.catalogue, "2026-12-17");
assert.equal(typeof simulation.terrainCrc, "number");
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
replaceState(legacy);
await send("walk", { inputs: [walk(p)] });
assert.deepEqual(savedState().simulation, simulation);
const flask = { action: { op: "buy", id: "salomon-soft-flask-500-42" } };
await assert.rejects(send("walk", { inputs: [flask] }));
const route = JSON.parse(
  execFileSync("target/release/examples/adventure_verify", [], {
    input: JSON.stringify({
      attempt: "path",
      start: 1783421200,
      rules: 1,
      terrain: "maladeta-4",
      from: line,
      to: hut,
      controls: [[0, 65]],
      checks: [line, hut],
    }),
    encoding: "utf8",
  }),
).result;
let arrivals = 0,
  steps = 0;
let state = fresh;
for (let i = 0; i < 130 && state.display.at !== hut; i++) {
  const inputs = [];
  for (let k = 0; k < 40; k++) {
    const [x, y, t] = route.trace.find((q) => q[2] >= steps) ?? route.trace.at(-1);
    // Keep walking a few metres past the rounded ghost endpoint.
    const prev = route.trace.at(-2);
    const over = steps > t ? 1 : 0;
    inputs.push(walk([(x + (x - prev[0]) * over) / 10, (y + (y - prev[1]) * over) / 10]));
    steps++;
  }
  state = await send("walk", { inputs });
  arrivals += state.accepted;
  if (state.display.incident) {
    steps -= inputs.length - state.display.consumed;
    const choice = state.display.incident.choices[0].id;
    state = await send("walk", { inputs: [{ action: { op: "decide", choice } }] });
  }
}
assert.equal(state.display.at, hut);
assert.equal(arrivals, 1);
assert(state.display.drops >= 50);
console.log("GPS", state.display.seconds, Math.round(state.display.distance), state.display.drops);
const bought = await send("walk", { inputs: [flask] });
assert.equal(bought.display.drops, state.display.drops - 50);
await send("walk", { inputs: Array.from({ length: 10 }, () => walk(state.display.position)) });
await send("walk", { inputs: [{ action: { op: "sleep" } }] });
for (let i = 0; i < 10; i++) state = await send("walk", { inputs: [{ rest: 12 }] });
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

// Force an incident in the middle of a batch, independently of random draws.
weather = JSON.stringify({
  elevation: 1800,
  current: { time: Math.floor(Date.now() / 1000), temperature_2m: -8 },
});
const restart = await send("begin", { line: "start:besurta-sentier" });
const stationary = walk(restart.display.position);
const advance = (n) => send("walk", { inputs: Array(n).fill(stationary) });
for (let i = 0; i < 14; i++) await advance(40);
const before = await advance(35);
assert.equal(before.display.seconds, 595);
assert.equal(before.display.incident, null);
// Use the real database clock for both the interruption and its suffix.
// Advancing only the read-side clock would backdate the next commit.
elapsed = null;
await wait(3500);
const interrupted = await advance(11);
const question = interrupted.display.incident;
assert.equal(question.kind, "cold");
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
    weather: () => weather,
    sleep: async (ms) => {
      calls.waits.push(ms);
      await wait(ms);
    },
    exchange(token, args) {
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
    },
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
