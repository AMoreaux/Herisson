import test from "node:test";
import assert from "node:assert/strict";
import { finishHistory, predictFinish, setFinishHistory } from "./chrono.js";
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
  assert.deepEqual(
    predictFinish([...rows.slice(0, 2), { ...rows[2], elapsed: 9000 }], route, reference),
    prediction,
  );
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
  assert.deepEqual(finishHistory(11), [rows[0]]);
  assert.equal(finishHistory(12), undefined);
  assert.equal(finishHistory(11), undefined);
  setFinishHistory(11, [{ finish: rows[0] }]);
  setFinishHistory();
  assert.equal(finishHistory(11), undefined);
});
