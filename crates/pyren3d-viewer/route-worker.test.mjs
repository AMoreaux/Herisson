import { test } from "node:test";
import assert from "node:assert/strict";
import { routeWorker } from "./route-worker.js";

test("worker cancellation ignores late results and errors fall back to the planner", async (t) => {
  const original = globalThis.Worker;
  t.after(() => { globalThis.Worker = original; });
  const instances = [];
  globalThis.Worker = class {
    constructor() { instances.push(this); }
    terminate() { this.closed = true; }
    postMessage(data) { this.job = data; }
  };
  const planner = routeWorker();
  assert.ok(planner.available());
  const old = planner.estimate("old");
  assert.ok(planner.available());
  assert.equal(await old, null);
  assert.ok(instances[0].closed);
  const latest = planner.estimate("latest");
  instances[0].onmessage?.({ data: "stale" });
  instances[1].onmessage({ data: "ok" });
  assert.equal(await latest, "ok");
  const failed = planner.estimate("failed");
  instances[1].onerror();
  assert.equal(await failed, null);
  assert.equal(planner.available(), false);
  assert.ok(instances[1].closed);
});

test("a worker blocked on startup releases the planner and disables retries", async (t) => {
  const original = globalThis.Worker;
  t.after(() => { globalThis.Worker = original; });
  let closed = false;
  globalThis.Worker = class {
    postMessage() {}
    terminate() { closed = true; }
  };
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const planner = routeWorker();
  assert.ok(planner.available());
  const waiting = planner.estimate("job");
  t.mock.timers.tick(5000);
  assert.equal(await waiting, null);
  assert.ok(closed);
  assert.equal(planner.available(), false);
});
