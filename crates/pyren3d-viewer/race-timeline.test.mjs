import test from "node:test";
import assert from "node:assert/strict";
import { courses, kitFields, scheduleIssue, inventory, packed, suppliesOf } from "./race-catalog.js";
import {
  actionsAt, availableEvents, makeTimeline, drawSector, sectorInfo, sectorEditor, markerPositions,
} from "./race-timeline.js";
import { nextInstruction } from "./race-live.js";

const route = courses.aneto;
const parts = [
  { start: 0, grade: 20 },
  { start: route.summit, grade: -20 },
];
const kit = { poles: true, jacket: true, gels: 2, flasks: 1, refill: true };

test("an empty pack retains custom sectors and offers no actions from stock", () => {
  const empty = kitFields([]);
  const timeline = {
    route: "aneto",
    efforts: [
      { m: 0, pace: 55 },
      { m: 720, pace: 60 },
    ],
    events: [],
  };
  assert.deepEqual(makeTimeline(parts, { ...empty, timeline }, route), timeline);
  assert.deepEqual(actionsAt([], 100, empty, route), []);
  assert.equal(scheduleIssue([], empty, route), "");
});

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

test("dragging either way creates a continuous sector, keeps neighbouring paces and respects the cap", () => {
  const suggested = [
    { m: 0, pace: 62 },
    { m: 1700, pace: 65 },
    { m: 5078, pace: 70 },
    { m: 7850, pace: 73 },
  ];
  const drawn = drawSector(suggested, route, 6200, 2200, true);
  assert.deepEqual(drawn, [
    { m: 0, pace: 62 },
    { m: 2200, pace: 65 },
    { m: 6200, pace: 70 },
  ]);
  assert.deepEqual(drawn, drawSector(suggested, route, 2200, 6200, true));
  const four = drawSector(drawn, route, 8300, route.m);
  assert.deepEqual(
    four.map((e) => e.m),
    [0, 2200, 6200, 8300],
  );
  assert.equal(drawSector(four, route, 10, 1000).length, 6);
  assert.deepEqual(
    drawSector(four, route, 1000, 7000).map((e) => e.m),
    [0, 1000, 7000, 8300],
  );
  assert.deepEqual(drawSector(four, route, 0, route.m), [{ m: 0, pace: 62 }]);
  assert.equal(drawSector(drawn, route, 10, 10), null);
  assert.equal(drawSector(drawn, route, 12, route.m + 1), null);
  const saved = { ...kit, timeline: { route: "aneto", efforts: four, events: [{ m: 2800, kind: "drink" }] } };
  const restored = makeTimeline(parts, saved, route);
  assert.deepEqual(restored, saved.timeline);
  assert.notEqual(restored.efforts[0], four[0]);
  assert.deepEqual(makeTimeline(parts, saved, courses.paderna).events, []);
});

test("both courses accept thirty custom sectors and reject a thirty-first", () => {
  for (const course of Object.values(courses)) {
    let steps = [{ m: 0, pace: 64 }];
    for (let i = 1; i < 30; i++) steps = drawSector(steps, course, i * 100, course.m);
    assert.equal(steps.length, 30);
    assert.equal(drawSector(steps, course, 3000, course.m), null);
    assert.equal(drawSector(steps, course, 2700, course.m).length, 28);
  }
});

test("manual sectors recompute net grade and maximum difficulty within each interval", () => {
  const info = sectorInfo(
    [{ m: 0 }, { m: 2500 }, { m: 5000 }],
    route,
    [],
    [
      [0, 2],
      [1500, 3],
      [2500, 5],
      [4800, 2],
    ],
    (m) => m / 10,
  );
  assert.deepEqual(info[0], { start: 0, end: 2500, gain: 250, grade: 10, difficulty: 3 });
  assert.deepEqual(
    info.map((s) => s.difficulty),
    [3, 5, 2],
  );
  assert.equal(info.at(-1).end, route.m);
});

test("solo exposes all exact ranges and paces in one picker with a single visible editor", () => {
  const efforts = [{ m: 0, pace: 45 }, { m: 1234, pace: 80 }];
  const sectors = sectorInfo(efforts, { m: 6250 }, [], [], m => m / 10);
  const html = sectorEditor(sectors, efforts, { solo: true });
  assert.match(html, /<select [^>]*aria-label="[^"]*secteur[^"]*"/);
  assert.match(html, /<option value="0">S1 · 0 à 1,234 km · 45 %<\/option>/);
  assert.match(html, /<option value="1">S2 · 1,234 à 6,25 km · 80 %<\/option>/);
  assert.equal(html.match(/data-intensity=/g).length, 1);
  assert.match(html, /aria-label="Intensité du secteur 1"/);
  assert.match(html, /\+123 m nets · pente \+10 %/);
  assert.match(html, /Fusionner avec S2/);
  assert.doesNotMatch(html, /aria-expanded|hidden|Non coté/);
});

test("solo can split a whole course, and can only merge once the sector limit is reached", () => {
  const render = efforts => sectorEditor(sectorInfo(efforts, route, [], [], () => 0), efforts, { solo: true });
  const whole = render([{ m: 0, pace: 65 }]);
  assert.doesNotMatch(whole, /data-merge|data-split disabled/);
  const full = render(Array.from({ length: 30 }, (_, i) => ({ m: i * 100, pace: 65 })));
  assert.equal(full.match(/<option /g).length, 30);
  assert.match(full, /data-split disabled/);
  assert.match(full, /data-merge/);
});

test("competition retains independent expandable sectors, terrain and weather", () => {
  const efforts = [{ m: 0, pace: 45 }, { m: 1234, pace: 80 }];
  const sectors = sectorInfo(efforts, route, [], [[0, 3]], () => 0);
  const html = sectorEditor(sectors, efforts, { weather: "cold" });
  assert.equal(html.match(/aria-expanded="false"/g).length, 2);
  assert.equal(html.match(/data-intensity=/g).length, 2);
  assert.match(html, /aria-controls="tl-settings-1"/);
  assert.match(html, /T3 max\. · Beau et froid/);
  assert.doesNotMatch(html, /<select /);
});

test("the profile menu uses the gear state at the cursor and reserves future portions", () => {
  const events = [
    { kind: "polesOn", m: 150 },
    { kind: "eat", m: 1000 },
    { kind: "polesOff", m: 1200 },
    { kind: "eat", m: 4300 },
  ];
  const options = (m) => Object.fromEntries(actionsAt(events, m, kit, route).map((a) => [a.kind, a]));
  assert.ok(options(0).polesOn);
  assert.equal(options(0).polesOff, undefined);
  assert.ok(options(200).polesOff);
  assert.ok(options(1250).polesOn);
  assert.equal(options(150).polesOff, undefined);
  assert.equal(options(1000).eat, undefined);
  assert.equal(options(0).lampOn, undefined);
  assert.ok(options(0).eat.issue);
  assert.equal(options(0).drink.issue, "");
  assert.equal(options(1000).drink.issue, "");
});
test("water choices in the profile menu depend on the planned aid stop", () => {
  const events = [100, 200, 300, 400].map((m) => ({ m, kind: "drink" }));
  const atAid = (refill) =>
    actionsAt(events, route.aid, { ...kit, refill }, route).find((a) => a.kind === "drink");
  assert.match(atAid(false).issue, /Eau/);
  assert.equal(atAid(true).issue, "");
});

test("markers stay centred on their distances unless neighbours or the profile edge need room", () => {
  assert.deepEqual(markerPositions([0, 100, 500, 1000], 1000, 1000), [14, 100, 500, 986]);
  assert.deepEqual(markerPositions([250, 250, 250], 1000, 1000), [222, 250, 278]);
  assert.deepEqual(markerPositions([300, 310], 1000, 2000), [596, 624]);
});

test("actions and the aid station share one accessible row even at the event limit", () => {
  const crowded = [0, 0, 0, 5, 6, 9, 50, 50, 80, 90, 91, 100, 100];
  for (const metres of [crowded, Array(65).fill(100), Array(65).fill(0)]) {
    for (const width of [metres.length * 26, metres.length * 28, 1900]) {
      const spacing = Math.min(28, width / metres.length);
      const positions = markerPositions(metres, 100, width);
      assert.equal(positions.length, metres.length);
      assert.ok(positions[0] >= spacing / 2);
      assert.ok(positions.at(-1) <= width - spacing / 2);
      assert.ok(positions.every((x, i) => !i || x - positions[i - 1] >= spacing));
    }
  }
});

test("a lighter bag or a skipped refill never blocks a plan or erases draft markers", () => {
  const events = [
    { m: 0, kind: "polesOn" },
    ...[1, 2, 3, 4, route.aid].map(m => ({ m, kind: "drink" })),
    { m: 5000, kind: "eat" },
  ];
  assert.deepEqual(availableEvents(events, kitFields([]), route), []);
  const reduced = { ...kit, refill: false, poles: false };
  assert.deepEqual(availableEvents(events, reduced, route), [...events.slice(1, 5), events.at(-1)]);
  assert.equal(availableEvents(events, kit, route).length, 7);
});

test("frontale modes are distance actions and remain editable between on and off markers", () => {
  const bag = kitFields([{ id: "frontale-compacte", qty: 1 }]);
  const options = events => actionsAt(events, 100, bag, route).map(e => e.kind);
  assert.deepEqual(options([]), ["lampEcoOn", "lampStandardOn", "lampPowerOn"]);
  const eco = [{ m: 0, kind: "lampEcoOn" }];
  assert.deepEqual(options(eco), ["lampStandardOn", "lampPowerOn", "lampOff"]);
  assert.ok(scheduleIssue([...eco, { m: 0, kind: "lampPowerOn" }], bag, route));
  assert.ok(scheduleIssue(eco, { lamp: true }, route));
  const timeline = { route: "aneto", efforts: [{ m: 0, pace: 60 }], events: [{ m: 0, kind: "lampOn" }] };
  assert.deepEqual(makeTimeline(parts, { ...bag, light: { mode: 0 }, timeline }, route).events, eco);
});
