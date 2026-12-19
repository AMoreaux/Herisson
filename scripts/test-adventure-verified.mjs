// End-to-end local proof against all adventure migrations. No project credentials.
import { verification } from "../server/adventure.mjs";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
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
  if (!args.p_write && row.at) row.at = row.now - elapsed;
  return row;
};
const verify = verification({
  identify: async () => ({ uid: owner }),
  exchange,
  weather: () => null,
  sleep: async () => {},
});
let revision = 0;
const send = async (op, extra = {}) => {
  const body = { op, avatar: owner, owner, nonce: randomUUID(), revision, ...extra };
  const reply = await verify("local", body);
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
const p = fresh.display.position;
const walk = (aim) => ({ aim, effort: 65, boost: false });
await assert.rejects(send("walk", { inputs: [walk(p)] }), /temps du serveur/);
elapsed = 13000;
await assert.rejects(send("walk", { inputs: [walk([0, 0])] }), /éloignée/);
await assert.rejects(send("walk", { inputs: [{ ...walk(p), distance: 1200 }] }));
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
