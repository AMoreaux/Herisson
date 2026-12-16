import test from "node:test";
import assert from "node:assert/strict";
import { courses, scheduleIssue, inventory, packed, suppliesOf } from "./race-catalog.js";
import { makeTimeline } from "./race-timeline.js";
import { nextInstruction } from "./race-live.js";

const route = courses.aneto;
const parts = [
  { start: 0, grade: 20 },
  { start: route.summit, grade: -20 },
];
const kit = { poles: true, jacket: true, gels: 2, flasks: 1, refill: true };

test("a rematch retains a private copy and discards another route's distance markers", () => {
  const timeline = makeTimeline(parts, undefined, route);
  timeline.efforts[0].pace = 73;
  timeline.events.push({ m: 1234, kind: "drink" });
  const plan = { ...kit, timeline };
  const copy = makeTimeline(parts, plan, route);
  assert.deepEqual(copy, timeline);
  copy.events[0].m = 50;
  copy.efforts[0].pace = 30;
  assert.equal(timeline.events[0].m, 1234);
  assert.equal(timeline.efforts[0].pace, 73);
  const changed = makeTimeline([{ start: 0, grade: 10 }], plan, courses.paderna);
  assert.deepEqual(changed.events, []);
  assert.equal(changed.efforts[0].pace, 62);
  assert.deepEqual(
    makeTimeline(parts, { climb: 50, descent: 80 }, route).efforts.map((e) => e.pace),
    [50, 80],
  );
});

test("actions at the same distance can mix kinds but cannot contradict one another", () => {
  const pair = [
    { m: 230, kind: "polesOn" },
    { m: 230, kind: "polesOff" },
  ];
  assert.ok(scheduleIssue(pair, kit, route));
  assert.equal(scheduleIssue([pair[0], { m: 230, kind: "eat" }], kit, route), "");
  assert.ok(scheduleIssue([{ m: 1, kind: "constructor" }], kit, route));
  assert.ok(scheduleIssue([{ m: 1.9, kind: "eat" }], kit, route));
  assert.ok(scheduleIssue([{ m: -1, kind: "drink" }], kit, route));
});

test("live guidance shows the next pending action, sector change or aid decision", () => {
  const timeline = makeTimeline(parts, undefined, route);
  timeline.events.push({ m: 500, kind: "drink" }, { m: 500, kind: "eat" });
  const state = { m: 200, refill: true, nextEvent: 0 };
  const tip = () => nextInstruction({ timeline }, state, route);
  assert.match(tip(), /gorgée.*gel.*300 m/);
  state.nextEvent = 2;
  assert.match(tip(), /Plein/);
  state.refill = false;
  assert.match(tip(), /sans arrêt/);
  state.aid = 2000;
  state.m = 4200;
  assert.match(tip(), /68 %.*878 m/);
  state.m = 6000;
  assert.match(tip(), /Secteur 2\/2.*Arrivée/);
});

test("the budget accounts for partial sips, refills and separate food portions", () => {
  const bag = { ...kit, bars: 1, purees: 2, fleece: true, gloves: true, lamp: true };
  assert.deepEqual(suppliesOf(bag), {
    grams: 530 + 2 * 32 + 45 + 180 + 400 + 200 + 250 + 50 + 90,
    carbs: 110,
  });
  const events = [1, 2, 3, 4, 3500, 3501].map((m) => ({ m, kind: "drink" }));
  events.push({ m: 4000, kind: "bar" }, { m: 4000, kind: "puree" });
  const result = inventory(events, bag, route);
  assert.equal(result.issue, "");
  const remaining = [
    { m: 3300, kind: "drink" },
    { m: 3500, kind: "drink" },
  ];
  assert.equal(inventory(remaining, bag, route, 50).issue, "");
  assert.match(inventory(remaining, bag, route, 0).issue, /Eau/);
  assert.match(inventory(remaining, { ...bag, refill: false }, route, 50).issue, /Eau/);
  assert.deepEqual(result.water, [500, 300]);
  assert.deepEqual(result.counts, { eat: 0, bar: 1, puree: 1 });
  assert.match(inventory(events, { ...bag, refill: false }, route).issue, /Eau/);
  for (const kind of ["bar", "puree", "fleeceOn", "glovesOff", "lampOn"]) {
    assert.equal(packed(kit, kind), false);
    assert.equal(packed(bag, kind), true);
  }
});
