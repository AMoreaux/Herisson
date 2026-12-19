import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { anetoWorker, WorkerTimeout } from "./aneto-worker.mjs";
import { SimulationUnavailable } from "./simulation.mjs";

const rows = [[10, 2, 1, 0, 0]];
const request = { entry: { route: "aneto" }, commands: [], elapsed: 5 };
const unavailable = { name: "SimulationUnavailable", message: new SimulationUnavailable().message };
function setup(t, { engine = 180, timeoutMs, failFirstLaunch = false } = {}) {
  const processes = [];
  function spawn(path) {
    if (failFirstLaunch) {
      failFirstLaunch = false;
      throw Error("private data");
    }
    const proc = Object.assign(new EventEmitter(), {
      path, stdin: new PassThrough(), stdout: new PassThrough(),
      kill() { this.killed = true; },
      sent() { return JSON.parse(this.stdin.read()); },
      reply(fields) { this.stdout.write(JSON.stringify({ workerVersion: engine, ...fields }) + "\n"); },
    });
    processes.push(proc);
    return proc;
  }
  const worker = anetoWorker(engine, { spawn, timeoutMs });
  t.after(() => worker.close());
  return { worker, processes };
}

test("a worker starts lazily and resends the profile only when the route changes", async t => {
  const { worker, processes } = setup(t, { engine: 140 });
  assert.equal(processes.length, 0);
  const first = worker.run(request, rows);
  const [proc] = processes;
  assert.match(proc.path, /\/aneto-140$/);
  assert.deepEqual(proc.sent(), { ...request, profile: rows });
  proc.reply({ errorIndex: 1, error: "Refus" });
  assert.deepEqual(await first, { errorIndex: 1, error: "Refus" });
  const second = worker.run(request, rows);
  assert.deepEqual(proc.sent(), request);
  proc.reply({ status: "running" });
  assert.deepEqual(await second, { status: "running" });
  const third = worker.run({ ...request, entry: { route: "paderna" } }, [[1, 2, 3, 4, 5]]);
  assert.deepEqual(proc.sent().profile, [[1, 2, 3, 4, 5]]);
  proc.reply({ status: "finished" });
  await third;
});

test("a hung worker is killed without retrying the command or affecting the next process", { timeout: 2000 }, async t => {
  const { worker, processes } = setup(t, { timeoutMs: 20 });
  await assert.rejects(worker.run(request, rows), e => e instanceof WorkerTimeout && e instanceof SimulationUnavailable);
  const [old] = processes;
  assert.ok(old.killed);
  assert.equal(processes.length, 1);
  const next = worker.run(request, rows);
  old.reply({ status: "stale" });
  old.emit("exit", 1);
  old.stdin.emit("error", Error("closed"));
  const current = processes[1];
  assert.deepEqual(current.sent().profile, rows);
  current.reply({ status: "running" });
  assert.deepEqual(await next, { status: "running" });
});

test("bad versions, invalid JSON and broken pipes discard the process and keep inputs private", async t => {
  const { worker, processes } = setup(t);
  for (const fail of [
    p => p.reply({ workerVersion: 140 }),
    p => p.stdout.write("{}\n"),
    p => p.stdout.write("private data\n"),
    p => p.stdin.emit("error", Error("private data")),
    p => p.stdout.emit("error", Error("private data")),
    p => p.emit("error", Error("private data")),
    p => p.emit("exit", 1),
  ]) {
    const pending = worker.run(request, rows);
    const proc = processes.at(-1);
    assert.deepEqual(proc.sent().profile, rows);
    fail(proc);
    await assert.rejects(pending, unavailable);
    assert.ok(proc.killed);
  }
});

test("closing rejects pending work and forbids a restart", async t => {
  const { worker, processes } = setup(t);
  const pending = worker.run(request, rows);
  worker.close();
  assert.ok(processes[0].killed);
  await assert.rejects(pending, unavailable);
  await assert.rejects(worker.run(request, rows), unavailable);
  assert.equal(processes.length, 1);
});

test("a failed launch does not leak its error or poison subsequent calls", async t => {
  const { worker, processes } = setup(t, { failFirstLaunch: true });
  await assert.rejects(worker.run(request, rows), unavailable);
  const retry = worker.run(request, rows);
  processes[0].reply({ status: "running" });
  assert.deepEqual(await retry, { status: "running" });
});

test("only a cold worker requests the checkpoint body, before running any decision", async t => {
  const { worker, processes } = setup(t);
  const checkpoint = { at: 300, data: "private" };
  const entry = { ...request, elapsed: 320, checkpoint };
  const first = worker.run(entry, rows);
  const [proc] = processes;
  const header = proc.sent();
  assert.equal(header.checkpointAt, 300);
  assert.equal(header.checkpoint, undefined);
  proc.reply({ needsCheckpoint: true });
  await new Promise(resolve => setImmediate(resolve));
  const expected = process.env.ANETO_DIAGNOSTICS === "1" ? { ...entry, reportWork: true } : entry;
  assert.equal(header.reportWork, expected.reportWork);
  assert.deepEqual(proc.sent(), expected);
  proc.reply({ status: "running" });
  await first;
  const warm = worker.run(entry, rows);
  assert.equal(proc.sent().checkpoint, undefined);
  proc.reply({ status: "running" });
  await warm;
  assert.equal(proc.stdin.read(), null);
});

test("versioned terrain is sent only on a miss, eviction, replacement or restart", async t => {
  const { worker, processes } = setup(t);
  const a = "a".repeat(64), b = "b".repeat(64), c = "c".repeat(64);
  async function send(route, profileKey, retainedProfiles) {
    const job = worker.run({ ...request, entry: { route }, profileKey }, rows);
    const proc = processes.at(-1);
    const sent = proc.sent();
    proc.reply({ status: "running", retainedProfiles });
    assert.deepEqual(await job, { status: "running" });
    assert.equal(sent.profileKey, profileKey);
    assert.deepEqual(sent.profile, retainedProfiles ? rows : undefined);
  }
  await send("aneto", a, [a]);
  await send("paderna", b, [a, b]);
  await send("aneto", a);
  await send("aneto", c, [a, c]);
  await send("paderna", b, [b, c]);
  processes[0].emit("exit", 1);
  await send("paderna", b, [b]);
  assert.equal(processes.length, 2);
});

test("checkpoint negotiation does not send the same terrain twice", async t => {
  const { worker, processes } = setup(t);
  const profileKey = "f".repeat(64);
  const checkpoint = { at: 5, data: "private" };
  const job = worker.run({ ...request, profileKey, checkpoint }, rows);
  const [proc] = processes;
  const first = proc.sent();
  proc.reply({ needsCheckpoint: true, retainedProfiles: [profileKey] });
  await new Promise(resolve => setImmediate(resolve));
  const second = proc.sent();
  proc.reply({ status: "running" });
  await job;
  assert.deepEqual(first.profile, rows);
  assert.equal(first.checkpoint, undefined);
  assert.equal(second.profile, undefined);
  assert.deepEqual(second.checkpoint, checkpoint);
});

test("terrain without a retention acknowledgement is resent on every request", async t => {
  const { worker, processes } = setup(t);
  const job = { ...request, profileKey: "a".repeat(64) };
  for (const retainedProfiles of [undefined, [], []]) {
    const run = worker.run(job, rows);
    const proc = processes[0];
    assert.deepEqual(proc.sent().profile, rows);
    proc.reply({ status: "running", retainedProfiles });
    assert.deepEqual(await run, { status: "running" });
  }
});
