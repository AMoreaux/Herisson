import { test } from "node:test";
import assert from "node:assert/strict";
import { buildPlan, timer, gap } from "./competition.js";
import { destination } from "./home.js";

test("an invitation opens the lightweight race on desktop and phone", () => {
  for (const mobile of [true, false]) {
    assert.deepEqual(destination("#competition/1234", mobile), { page: "competition", id: "1234" });
    assert.equal(destination("#competition", mobile).page, "competition");
    assert.equal(destination("#course/aneto", mobile).page, mobile ? "preparer" : "viewer");
  }
});

test("race plans exclude client-supplied athletic attributes", () => {
  const values = new Map(
    Object.entries({
      name: "Aran",
      climb: "50",
      descent: "70",
      flasks: "3",
      gels: "0",
      fuel: "25",
      drink: "15",
      layers: "on",
      finish: "0",
      poles: "on",
      up: "3",
      down: "2",
      technique: "4",
      endurance: "1",
      vo2: "52",
      hr_max: "190",
    }),
  );
  assert.deepEqual(buildPlan(values), {
    climb: 50,
    descent: 70,
    flasks: 3,
    gels: 0,
    fuel: 25,
    drink: 15,
    layers: true,
    finish: 0,
    poles: true,
    jacket: false,
    refill: false,
  });
});

test("time to the start does not wrap at midnight", () => {
  assert.equal(timer(0), "00:00:00");
  assert.equal(timer(86461), "24:01:01");
});
test("compare metres on course and real seconds after finishing", () => {
  assert.equal(gap({ status: "running", m: 150 }, { m: 650 }), "à 500 m");
  const first = { status: "finished", time: 7600 };
  assert.equal(gap(first, first), "");
  assert.equal(gap({ ...first, time: 7673 }, first), "+00:01:13");
});
