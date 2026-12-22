import test from "node:test";
import assert from "node:assert/strict";
import {
  classifyOuting,
  finishRow,
  longStops,
  finishHistory,
  predictFinish,
  setFinishHistory,
} from "./chrono.js";
import { finishStats } from "../../supabase/functions/_shared/coros/segments.js";

const route = { m: 10000, up: 100, trail: false };
const reference = { elapsed: 3600, moving: 3500 };
const rows = Array.from({ length: 3 }, () => ({ ...route, moving: 3200, elapsed: 3520 }));

test("the target's real HR, pace, splits and elapsed time cannot affect a prediction", () => {
  const prediction = predictFinish(rows, route, reference);
  assert.deepEqual(
    predictFinish(rows, { ...route, hr: 201, speed: 5, moving: 1500, elapsed: 8900 }, reference),
    prediction,
  );
  assert.ok(prediction.moving > 3200 && prediction.moving < 3500);
  assert.ok(Math.abs(prediction.pauses / prediction.moving - 0.1) < 1e-8);
  assert.equal(prediction.elapsed, prediction.moving + prediction.pauses);
  const planned = predictFinish(rows, route, { ...reference, elapsed: 4200 });
  assert.equal(planned.pauses, 700);
  assert.deepEqual(predictFinish([...rows.slice(0, 2), { ...rows[2], elapsed: 9000 }], route, reference), {
    ...prediction,
    similarStops: 2,
  });
});

test("incompatible histories abstain, including long mountain outings used to predict a short trail", () => {
  for (const bad of [
    { trail: true },
    { moving: 8000, elapsed: 8500 },
    { elapsed: NaN },
    { moving: 5000 },
    { m: 50 },
    { moving: 1500 },
  ])
    assert.equal(predictFinish([...rows.slice(0, 2), { ...rows[2], ...bad }], route, reference), null);
  assert.equal(predictFinish(rows, { ...route, up: 1500 }, reference), null);
  assert.equal(predictFinish(rows, route, { elapsed: 100, moving: 0 }), null);
  assert.equal(predictFinish(rows.slice(0, 2), route, reference), null);
  assert.equal(finishStats(2000, 45, 600, 300), null);
  assert.equal(finishStats(2000, 45, 600, null), null);
});

test("only permitted totals stay in memory, scoped to the current account", () => {
  setFinishHistory(11, [
    { finish: { ...rows[0], lat: 42, hr: 199 }, start: 123, segments: [1], discipline: "road" },
    { finish: rows[1], tired: "high" },
  ]);
  assert.deepEqual(finishHistory(11), [{ ...rows[0], race: false, inferred: false, stops: false }]);
  assert.equal(finishHistory(12), undefined);
  assert.equal(finishHistory(11), undefined);
  setFinishHistory(11, [{ finish: rows[0] }]);
  setFinishHistory();
  assert.equal(finishHistory(11), undefined);
});

test("historical tags and user overrides outrank guesses, even in a race with extended stops", () => {
  const profile = { hr_rest: 50, hr_max: 190 };
  const hard = { finish: rows[0], segments: Array(18).fill({ hr: 178 }) };
  assert.equal(classifyOuting(hard, profile).source, "effort");
  assert.equal(classifyOuting({ ...hard, segments: hard.segments.slice(0, 5) }, profile).source, "default");
  assert.equal(classifyOuting({ ...hard, kind: "training" }, profile).kind, "training");
  const race = { ...hard, finish: { ...hard.finish, elapsed: 5400 }, kind: "race" };
  assert.deepEqual(classifyOuting(race, profile), { kind: "race", source: "strava", stops: true });
  assert.equal(finishRow({ ...race, intent: "training" }, profile).race, false);
  assert.equal(longStops({ elapsed: 10000, moving: 9400, timerOff: 600 }), true);
  assert.equal(longStops({ elapsed: 10000, moving: 9400 }), false);
});

test("race and training favour matching references without using a target HR or stop duration", () => {
  const races = rows.map((r) => ({ ...r, race: true, moving: 2800, elapsed: 2850 }));
  const mixed = [...rows, ...races];
  const train = predictFinish(mixed, route, reference);
  const race = predictFinish(mixed, { ...route, race: true }, reference);
  assert.ok(race.elapsed < train.elapsed);
  assert.equal(race.similarIntent, 3);
  assert.deepEqual(
    race,
    predictFinish(mixed, { ...route, race: true, hr: 60, timerOff: 4000, elapsed: 9000 }, reference),
  );
});

test("stops affect only pauses, an explicit plan can restore longer stops", () => {
  const interrupted = rows.map((r, i) => ({ ...r, elapsed: i === 0 ? 3300 : 5000 }));
  const a = predictFinish(interrupted, route, reference);
  const b = predictFinish(interrupted, { ...route, breaks: true }, reference);
  assert.equal(a.moving, b.moving);
  assert.equal(a.similarStops, 1);
  assert.equal(b.similarStops, 2);
  assert.equal(a.pauses, (a.moving * 100) / 3200);
  assert.ok(b.pauses > a.pauses);
  const all = interrupted.map((r) => ({ ...r, elapsed: 5400 }));
  const bounded = predictFinish(all, route, reference);
  assert.equal(bounded.similarStops, 0);
  assert.equal(bounded.pauses, 0.25 * bounded.moving);
});
