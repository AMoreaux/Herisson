import test from "node:test";
import assert from "node:assert/strict";
import { channel } from "node:diagnostics_channel";
import { setImmediate } from "node:timers/promises";
import { simulationQueue } from "./simulation-queue.mjs";
import { SimulationUnavailable } from "./simulation.mjs";

const draft = (climb, ability) => ({
  entry: { route: "aneto", plan: { climb }, ability }, forecast: true, elapsed: 43200, commands: [],
});
const unavailable = { name: "SimulationUnavailable" };

function setup(t, options = {}) {
  const calls = [];
  const metrics = [];
  const record = data => metrics.push(data);
  const events = channel("aneto.simulation");
  events.subscribe(record);
  const queue = simulationQueue({
    ...options,
    workerFactory(engine) {
      let pending;
      const worker = {
        run(request) {
          pending = Promise.withResolvers();
          calls.push({ engine, worker, request, ...pending });
          return pending.promise;
        },
        close() { pending?.reject(new SimulationUnavailable()); },
      };
      return worker;
    },
  });
  t.after(() => {
    queue.close();
    events.unsubscribe(record);
  });
  return { calls, metrics, queue, submit: (pace, owner = "runner") => queue.run(171, draft(pace), owner) };
}

test("a draft never occupies the live worker and versions have separate workers", async t => {
  const { queue, calls, metrics, submit } = setup(t);
  const jobs = [submit(62), queue.run(171, { entry: { route: "aneto" } }), queue.run(140, draft(62), "runner")];
  assert.equal(new Set(calls.map(c => c.worker)).size, 3);
  assert.deepEqual(calls.map(c => c.engine), [171, 171, 140]);
  calls[1].resolve("live");
  assert.equal(await jobs[1], "live");
  calls[0].resolve("new");
  calls[2].resolve("old");
  assert.deepEqual(await Promise.all(jobs), ["new", "live", "old"]);
  assert.deepEqual(metrics.map(m => m.kind), ["live", "draft", "draft"]);
  for (const m of metrics) {
    assert.deepEqual(Object.keys(m).sort(), ["engine", "kind", "outcome", "runMs", "waitMs"]);
    assert.ok(m.waitMs >= 0 && m.runMs >= 0);
  }
});

test("identical drafts share work, including A then B then A, without mixing owners", async t => {
  const { calls, submit, metrics } = setup(t, { maxWaiting: 2 });
  const a = submit(66);
  const other = submit(66, "other");
  const b = submit(70);
  const bAgain = submit(70);
  const rejected = Promise.all([assert.rejects(b, unavailable), assert.rejects(bAgain, unavailable)]);
  const alsoA = submit(66);
  await rejected;
  assert.equal(calls.length, 1);
  calls[0].resolve("mine");
  assert.deepEqual(await Promise.all([a, alsoA]), ["mine", "mine"]);
  calls[1].resolve("theirs");
  assert.equal(await other, "theirs");
  assert.equal(calls.length, 2);
  assert.equal(metrics.filter(m => m.outcome === "shared").length, 2);
});

test("full queue replaces old plans and reserves capacity for saved predictions", async t => {
  const { calls, submit, queue, metrics } = setup(t, { maxWaiting: 2 });
  const first = queue.run(171, draft(50));
  const stale = submit(64);
  const old = submit(57, "other");
  const staleRejected = assert.rejects(stale, unavailable);
  const latest = submit(68);
  await staleRejected;
  await assert.rejects(submit(66, "third"), unavailable);
  const duplicate = submit(68);
  const evicted = assert.rejects(old, unavailable);
  const saved = queue.run(171, draft(55));
  await evicted;
  calls[0].resolve(50);
  assert.equal(await first, 50);
  assert.equal(calls[1].request.entry.plan.climb, 55);
  calls[1].resolve(55);
  assert.equal(await saved, 55);
  calls[2].resolve(68);
  assert.deepEqual(await Promise.all([latest, duplicate]), [68, 68]);
  assert.equal(calls.length, 3);
  assert.ok(metrics.some(m => m.outcome === "full"));
});

test("new verified ability supersedes an in-flight reference forecast even with the same plan", async t => {
  const { calls, queue, submit } = setup(t);
  const stale = assert.rejects(submit(60), unavailable);
  const personal = queue.run(171, draft(60, { vo2: 53 }), "runner");
  calls[0].resolve("reference");
  await stale;
  calls[1].resolve("personal");
  assert.equal(await personal, "personal");
});

test("queued requests expire even behind a stuck worker, and shutdown settles all work", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { calls, queue, submit, metrics } = setup(t, { maxWaitMs: 200 });
  const started = assert.rejects(submit(50), unavailable);
  const queued = assert.rejects(submit(53, "other"), unavailable);
  t.mock.timers.tick(201);
  await queued;
  assert.equal(metrics.at(-1).outcome, "expired");
  const last = assert.rejects(submit(61, "other"), unavailable);
  queue.close();
  await Promise.all([started, last]);
  await assert.rejects(submit(70), unavailable);
  await setImmediate();
  assert.equal(calls.length, 1);
});

test("an edit refused at capacity still invalidates its owner's old result", async t => {
  const { calls, submit } = setup(t, { maxWaiting: 1 });
  const first = assert.rejects(submit(60), unavailable);
  const other = submit(55, "other");
  await assert.rejects(submit(71), unavailable);
  calls[0].resolve(60);
  await first;
  calls[1].resolve(55);
  assert.equal(await other, 55);
  assert.equal(calls.length, 2);
});
