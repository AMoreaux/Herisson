import test from "node:test";
import assert from "node:assert/strict";
import { channel } from "node:diagnostics_channel";
import { createServer } from "node:http";
import { once } from "node:events";
import { createHmac } from "node:crypto";
import { diagnostics, startDiagnostics } from "./diagnostics.mjs";
import { exchange, production } from "./cloud.mjs";
import { competitionWorker } from "./competition-worker.mjs";
import { raceProfile } from "./sectors.mjs";
import { simulationFor } from "./simulation.mjs";

// Isolate each sink even when the suite itself was started in diagnostic mode.
test.before(() => {
  assert.equal(!!diagnostics, process.env.ANETO_DIAGNOSTICS === "1");
  diagnostics?.close();
});

const secret = "e".repeat(64);
const tickKey = createHmac("sha256", secret).update("schedule").digest("hex");
const config = { secret, vapid: { privateKey: "unused", publicKey: "unused" } };
const plan = { flasks: 2, gels: 6, climb: 60, descent: 64, poles: false, jacket: true, refill: true };
const sentinel = "never-output-this";
function capture(t, options = {}) {
  const lines = [];
  const metrics = startDiagnostics({ write: line => lines.push(JSON.parse(line)), ...options });
  t.after(() => metrics.close());
  return lines;
}

test("bounded process windows report nearest ranks, volumes and queue pressure without raw fields", t => {
  const lines = capture(t);
  const jobs = channel("aneto.simulation");
  for (let n = 100; n > 0; n--)
    jobs.publish({ engine: 180, kind: "live", outcome: "completed", runMs: n, waitMs: n / 2, id: sentinel });
  jobs.publish({ engine: 180, kind: "draft", outcome: "full", waitMs: 2, runMs: 0 });
  jobs.publish({ engine: 180, kind: "draft", outcome: "timeout", waitMs: 0, runMs: 30001 });
  jobs.publish({ engine: 180, kind: sentinel, outcome: sentinel, waitMs: 2, runMs: 1 });
  channel("aneto.journal").publish({ reusedIntervals: 15, computedIntervals: 2, name: sentinel });
  diagnostics.flush();
  assert.equal(lines.length, 1);
  const [{ samples, counts, memory }] = lines;
  assert.deepEqual(samples["live.180.runMs"], { n: 100, p50: 50, p95: 95, p99: 99, max: 100 });
  assert.equal(samples["live.180.waitMs"].p50, 25);
  assert.equal(counts["draft.180.full"], 1);
  assert.equal(counts["draft.180.timeout"], 1);
  assert.equal(counts["journal.reused"], 15);
  assert.equal(counts["journal.computed"], 2);
  assert.ok(memory.rss > 0 && memory.heapUsed > 0);
  assert.doesNotMatch(JSON.stringify(lines), new RegExp(sentinel));
  diagnostics.flush();
  assert.equal(lines.length, 1);
  diagnostics.close();
  assert.equal(diagnostics, undefined);
});

test("bounded samples flush before the timer and a failed sink cannot fail a request", t => {
  const lines = capture(t, { limit: 3 });
  for (let n = 1; n <= 7; n++) diagnostics.sample("batch.ms", n);
  diagnostics.close();
  assert.deepEqual(lines.map(l => l.samples["batch.ms"].n), [3, 3, 1]);
  const m = startDiagnostics({ write() { throw Error("offline"); } });
  t.after(() => m.close());
  m.count("worker.spawn");
  assert.doesNotThrow(() => m.flush());
});

test("the actual worker strips diagnostics and reports warm steps, fallback and IPC bytes", async t => {
  const lines = capture(t);
  const worker = competitionWorker(180);
  t.after(() => worker.close());
  const { rows } = raceProfile();
  const request = { profileKey: simulationFor().profile, entry: { id: sentinel, route: "aneto", plan }, commands: [] };
  const first = await worker.run({ ...request, elapsed: 40, saveCheckpoint: true }, rows);
  const next = await worker.run({ ...request, elapsed: 55, checkpoint: first.checkpoint }, rows);
  const bad = await worker.run({ ...request, entry: { ...request.entry, id: "another" },
    elapsed: 60, checkpoint: { at: 40, data: sentinel } }, rows);
  for (const result of [first, next, bad]) assert.ok(!("workerStats" in result));
  diagnostics.flush();
  const [{ counts, samples }] = lines;
  for (const key of ["worker.spawn", "profile.sent", "work.start", "work.memory", "work.fallback"])
    assert.equal(counts[key], 1, key);
  assert.equal(samples["work.steps"].p50, 40);
  assert.ok(counts["worker.inBytes"] > 200000 && counts["worker.outBytes"] > 0);
  assert.doesNotMatch(JSON.stringify(lines), new RegExp(sentinel));
});

async function serve(t, rpc, clock = Date.now) {
  const service = production(config, rpc, { sport: async () => Response.json({ link: "fixture" }), clock, identify: () => ({ uid: sentinel, name: sentinel }) });
  const server = createServer(service.handle).listen(0, "127.0.0.1");
  t.after(() => { server.close(); service.close(); });
  await once(server, "listening");
  return body => fetch("http://127.0.0.1:" + server.address().port, {
    method: "POST",
    headers: {
      "content-type": "application/json", authorization: "Bearer " + sentinel,
      ...(!body && { "x-aneto-tick": tickKey, "x-aneto-simulation": "1" }),
    },
    body: JSON.stringify(body ?? {}),
  });
}

function room(id = "a".repeat(32)) {
  return {
    version: 2,
    room: { id, start: 20000, mode: "strategie", activeWalking: true, simulation: simulationFor(),
      players: [1, 2].map(n => ({ id: id + n, owner: sentinel + n, name: sentinel + n, plan, commands: [] })) },
  };
}

test("HTTP success, invalid input and a failing journal have fixed labels and no credentials", async t => {
  const lines = capture(t);
  const post = await serve(t, op => {
    if (op === "directory") return [];
    throw Error(sentinel);
  });
  assert.equal((await post({ op: "list" })).status, 200);
  assert.equal((await post({ op: sentinel, name: sentinel })).status, 400);
  assert.equal((await post({ op: "read", id: "a".repeat(32) })).status, 503);
  assert.equal(lines[0].counts["http.list.ok"], 1);
  const last = lines.at(-1);
  assert.equal(last.counts["http.other.rejected"], 1);
  assert.equal(last.counts["http.read.failed"], 1);
  assert.equal(last.counts["rpc.live_load.failed"], 1);
  assert.equal(last.samples["http.read.failedMs"].n, 1);
  assert.ok(last.counts["http.outBytes"] > 0);
  assert.doesNotMatch(JSON.stringify(lines), new RegExp([sentinel, secret, tickKey, "a".repeat(32)].join("|")));
});

test("signed tick isolates lease, partial reconstruction and publication failures", async t => {
  const lines = capture(t);
  let mode = "claim", now = 26000, published = 0;
  const post = await serve(t, (op, payload) => {
    if (op === "live_claim" && mode !== "claim") {
      const bad = room("b".repeat(32));
      bad.room.simulation.profile = sentinel;
      return mode === "partial" ? [room(), bad] : [room()];
    }
    if (op === "live_publish" && mode !== "publish") {
      now += 121;
      published += payload.frames.length;
      assert.doesNotMatch(JSON.stringify(payload), /workerStats|reportWork|aneto.performance/);
      return true;
    }
    throw Error(sentinel);
  }, () => now);
  for (mode of ["claim", "partial", "publish", "ok"]) {
    assert.equal((await post()).status, mode === "ok" ? 204 : 503);
    diagnostics.flush();
    const last = lines.at(-1);
    assert.equal(last.counts["batch." + mode], 1);
    assert.equal(last.samples["batch.ms"].n, 1);
    if (mode === "partial") assert.equal(last.counts["batch.failedRooms"], 1);
    if (mode === "ok") {
      assert.equal(last.samples["publish.ageMs"].p95, 121);
      assert.equal(last.samples["batch.computeMs"].n, 1);
      assert.equal(last.samples["journal.ms"].n, 1);
    }
  }
  assert.equal(published, 2);
  assert.doesNotMatch(JSON.stringify(lines), new RegExp([sentinel, secret, tickKey, "a".repeat(32)].join("|")));
});

test("RPC byte counters use the serialized payloads and keep no bodies", async t => {
  const lines = capture(t);
  const body = JSON.stringify({ name: "é" + sentinel });
  let bytes;
  const rpc = exchange(secret, (_url, options) => {
    bytes = Buffer.byteLength(options.body);
    return new Response(body);
  });
  await rpc("live_load", { id: sentinel });
  diagnostics.flush();
  assert.equal(lines[0].counts["rpc.outBytes"], bytes);
  assert.equal(lines[0].counts["rpc.inBytes"], Buffer.byteLength(body));
  assert.doesNotMatch(JSON.stringify(lines), new RegExp(sentinel));
});

test("a rejected replay remains a 503 with no public or logged bib identity", async t => {
  const lines = capture(t);
  const warning = t.mock.method(console, "warn", () => {});
  const bad = room();
  bad.room.players[1].commands = [{ at: 6742, action: "refill", value: 0 }];
  const post = await serve(t, op => {
    assert.equal(op, "live_load");
    return structuredClone(bad);
  }, () => bad.room.start + 8200000);
  const response = await post({ op: "read", id: bad.room.id });
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: "Course indisponible." });
  assert.equal(lines.at(-1).counts["replay.rejected"], 1);
  assert.deepEqual(warning.mock.calls[0].arguments[1], { engine: 180, errorIndex: 0 });
  assert.doesNotMatch(JSON.stringify(lines), new RegExp([sentinel, bad.room.id, "refill"].join("|")));
});

test("idle windows close once and slow commands exclude rejected requests", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const lines = capture(t);
  diagnostics.http("act", 200, 500, 300);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].counts["http.act.slow"], 1);
  diagnostics.http("act", 400, 600, 80);
  t.mock.timers.tick(60000);
  assert.equal(lines.length, 2);
  assert.equal(lines[1].samples["http.act.rejectedMs"].p95, 600);
  assert.equal(lines[1].counts["http.act.slow"], undefined);
  t.mock.timers.tick(60000);
  assert.equal(lines.length, 2);
});
