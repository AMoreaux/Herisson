import { fileURLToPath } from "node:url";
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { binaryFor, simulationFor } from "./simulation.mjs";
import { workerRequest } from "./worker-contract.mjs";
import { competitionWorker } from "./competition-worker.mjs";
import { raceProfile } from "./sectors.mjs";

const plan = { flasks: 2, gels: 6, poles: false, jacket: true, climb: 65, descent: 64, refill: true };
const request = { protocolVersion: 1, entry: { id: "test", plan }, elapsed: 40, commands: [] };

function run(requests) {
  const input = requests.map(row => JSON.stringify(row)).join("\n") + "\n";
  return execFileSync(fileURLToPath(binaryFor(180)), { input, encoding: "utf8" }).trim().split("\n").map(line => JSON.parse(line));
}

test("the native worker rejects invalid envelopes before changing the resident route or runner", () => {
  const pace = { at: 20, action: "pace", value: 55 };
  const invalid = [
    { protocolVersion: 2 },
    { briefing: true, forecast: true },
    { forecast: true, commands: [pace] },
    { commands: [pace, { ...pace, at: 12 }] },
    { commands: [{ ...pace, at: 41 }] },
    { profile: [] },
    { profile: [[180000, 0, 999, -101400, 39400]] },
    { profile: [[180000, 0, 0, 0, 0]] },
    { checkpointAt: 30, checkpoint: {} },
  ];
  const [first, ...rest] = run([
    { ...request, profile: raceProfile().rows },
    ...invalid.map(fields => ({ ...request, ...fields })),
    { ...request, elapsed: 45, reportWork: true },
  ]);
  assert.equal(first.protocolVersion, 1);
  const last = rest.pop();
  assert.deepEqual(rest, invalid.map(() => null));
  assert.deepEqual(last.workerStats, { source: "memory", steps: 5 });
});

test("unknown actions keep the rejected decision index and never return partial state", () => {
  const [rejected] = run([{ ...request, profile: raceProfile().rows, commands: [
    { at: 10, action: "pace", value: 63 },
    { at: 20, action: "unknown", value: 0 },
  ] }]);
  assert.equal(rejected.errorIndex, 1);
  assert.ok(rejected.error);
  assert.equal(rejected.status, undefined);
});

for (const engine of [140, 171, 180]) {
  test(`engine ${engine} serves the same contract without exposing worker metadata`, async t => {
    const worker = competitionWorker(engine);
    t.after(() => worker.close());
    const room = { simulation: simulationFor("aneto", engine) };
    const player = { id: "runner", route: "aneto", plan, commands: [] };
    const send = (elapsed, options = {}) =>
      worker.run(workerRequest({ ...player, ...options }, elapsed, room), raceProfile().rows);

    const briefing = await send(0, { briefing: true });
    assert.equal(typeof briefing.piolet, "boolean");
    const forecast = await send(43200, { forecast: true });
    assert.equal(forecast.status, "finished");
    const state = await send(30, { commands: [{ at: 20, action: "pace", value: 62 }] });
    assert.equal(state.pace, 62);
    assert.equal(state.time, 30);
    assert.doesNotMatch(JSON.stringify([briefing, forecast, state]),
      /protocolVersion|workerVersion|workerStats|retainedProfiles/);
  });
}

test("only new races recover drift at aid, including after a cold restart", () => {
  const race = simulationFor("aneto");
  const player = { id: "rest", plan: { ...plan, rest: true }, commands: [] };
  const replay = (rules, elapsed, extra = {}) => ({
    ...workerRequest(player, elapsed, { simulation: { ...race, rules } }),
    protocolVersion: 1, profile: raceProfile().rows, ...extra,
  });
  const [approach] = run([replay(2, 10000)]);
  const at = approach.aid;
  assert.ok(at > 1000 && approach.stop >= 120);
  const values = [2, 3].map(rules => {
    const [before] = run([replay(rules, at + 10, { saveCheckpoint: true })]);
    assert.ok(before.checkpoint);
    const [cold] = run([replay(rules, at + 119, { checkpoint: before.checkpoint })]);
    const [full] = run([replay(rules, at + 119)]);
    assert.equal(cold.resumedAt, at + 10);
    assert.deepEqual(cold.vitals, full.vitals);
    return full.vitals.drift;
  });
  assert.ok(values[1] < values[0], JSON.stringify(values));
});

test("a cold restart preserves private leg loads and refuses checkpoints from another rule set", () => {
  const replay = (rules, elapsed, extra = {}) => ({
    ...workerRequest({ id: "legs", plan, commands: [] }, elapsed,
      { simulation: { ...simulationFor("aneto"), rules } }),
    protocolVersion: 1, profile: raceProfile().rows, ...extra,
  });
  const [first] = run([replay(4, 6000, { saveCheckpoint: true })]);
  assert.ok(first.vitals.legLoads.acute > 0 && first.vitals.legLoads.deep > 0);
  const [resumed] = run([replay(4, 6200, { checkpoint: first.checkpoint })]);
  const [full] = run([replay(4, 6200)]);
  assert.equal(resumed.resumedAt, 6000);
  assert.deepEqual(resumed.vitals, full.vitals);
  const [legacy] = run([replay(3, 6200, { checkpoint: first.checkpoint })]);
  assert.equal(legacy.resumedAt, undefined);
  assert.equal(legacy.vitals.legLoads, undefined);
  assert.ok(legacy.vitals.current.legs > full.vitals.current.legs);
});

test("using poles builds private arm loads preserved on cold resume only from rules 5", () => {
  const player = { id: "arms", plan: { ...plan, poles: true }, commands: [{ at: 20, action: "poles", value: 1 }] };
  const replay = (rules, elapsed, extra = {}) => ({
    ...workerRequest(player, elapsed, { simulation: { ...simulationFor("aneto"), rules } }),
    protocolVersion: 1, profile: raceProfile().rows, ...extra,
  });
  const [first] = run([replay(5, 1800, { saveCheckpoint: true })]);
  assert.ok(first.vitals.armLoads.deep > 0 && first.vitals.armLoads.acute > 0);
  const [resumed] = run([replay(5, 2000, { checkpoint: first.checkpoint })]);
  const [full] = run([replay(5, 2000)]);
  assert.equal(resumed.resumedAt, 1800);
  assert.deepEqual(resumed.vitals, full.vitals);
  const [old] = run([replay(4, 2000, { checkpoint: first.checkpoint })]);
  assert.equal(old.resumedAt, undefined);
  assert.equal(old.vitals.armLoads, undefined);
  assert.ok(old.vitals.legLoads);
  assert.ok(old.vitals.current.arms > full.vitals.current.arms);
});

test("uphill pole support starts at rules 6 and survives cold resume", () => {
  const player = { id: "climber", plan: { ...plan, poles: true }, commands: [{ at: 20, action: "poles", value: 1 }] };
  const replay = (rules, elapsed, extra = {}) => ({
    ...workerRequest(player, elapsed, { simulation: { ...simulationFor("aneto"), rules } }),
    protocolVersion: 1, profile: raceProfile().rows, ...extra,
  });
  const [first] = run([replay(6, 1800, { saveCheckpoint: true })]);
  const [resumed] = run([replay(6, 2000, { checkpoint: first.checkpoint })]);
  const [full] = run([replay(6, 2000)]);
  assert.equal(resumed.resumedAt, 1800);
  assert.deepEqual(resumed.vitals, full.vitals);
  const [old] = run([replay(5, 2000, { checkpoint: first.checkpoint })]);
  assert.equal(old.resumedAt, undefined);
  assert.ok(full.vitals.armLoads.deep > 0);
  assert.ok(full.vitals.legLoads.acute < old.vitals.legLoads.acute);
});
