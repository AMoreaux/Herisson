import { test } from "node:test";
import assert from "node:assert/strict";
import { soloJournal } from "./race-journal.js";
import { courseLimit, elevationMeters, grade, nextStop, routeProgress, runnerNotice, soloActionLabel, soloCamera, stationPlan } from "./solo-live.js";

test("accelerating the solo clock does not shorten Auto shots or override manual views", () => {
  for (const multiplier of [1, 50]) {
    const state = (seconds) => ({ realPlayedS: seconds, time: seconds * multiplier });
    assert.equal(soloCamera("auto", state(1.6)), "chase");
    assert.equal(soloCamera("auto", state(78)), "drone");
    assert.equal(soloCamera("auto", state(90)), "chase");
    for (const view of ["map", "drone", "eyes", "chase"]) assert.equal(soloCamera(view, state(80)), view);
  }
});

test("solo pack labels reflect the inventory and the current equipment", () => {
  assert.equal(soloActionLabel({ kind: "water" }), "Boire une gorgée");
  assert.equal(soloActionLabel({ kind: "food", badge: "×4" }), "Manger (4)");
  assert.equal(soloActionLabel({ kind: "batons", worn: true }), "Ranger les bâtons");
  assert.equal(soloActionLabel({ kind: "layer", badge: "Veste", worn: false }), "Mettre la veste");
});

test("solo effort and aid choices stay in the personal actions feed", () => {
  const events = [
    { t_s: 8, m: 22, key: "effort", label: "Effort demandé · 79 %" },
    { t_s: 12, m: 31, key: "ravito", label: "Ajout au ravito · Plein d’eau" },
  ];
  const entries = soloJournal(events);
  assert.deepEqual(entries.map((item) => item.text), [events[1].label, events[0].label]);
  for (const item of entries) assert.deepEqual(item.tags, ["me", "actions"]);
});

test("grade is the local signed gradient, independent of elevation progress", () => {
  assert.equal(grade(0.081), "+8 %");
  assert.equal(grade(-0.047), "−5 %");
  assert.equal(grade(-0.001), "0 %");
  assert.equal(grade(-0.005), "−1 %");
  assert.equal(grade(NaN), "");
});

test("climb and descent use the cumulative profile even between thinned points", () => {
  // The runner climbs 30 m and loses 10 m between the first two samples.
  const trail = [[0, 100, 0], [100, 120, 30], [300, 150, 100]];
  assert.deepEqual(routeProgress(trail, 50), {
    climb: { done: 15, total: 100 },
    descent: { done: 5, total: 50 },
  });
  assert.equal(elevationMeters(routeProgress(trail, -5).descent), "0 m");
  assert.equal(elevationMeters(routeProgress(trail, 50).descent), "5 m");
  assert.equal(elevationMeters(routeProgress(trail, 500).descent), "50 m");
  assert.equal(elevationMeters(routeProgress(trail, 500).climb), "100 m");
});

test("elevation stays in metres on long routes and rounds only for display", () => {
  const { climb } = routeProgress([[0, 100, 0], [20000, 5100, 5000]], 4938);
  assert.equal(climb.done, 1234.5);
  assert.equal(elevationMeters(climb), "1\u202f235 m");
});

test("flat trails and missing elevation data hide unmeasurable directions", () => {
  assert.equal(routeProgress([], 0), null);
  const flat = routeProgress([[0, 42, 0], [20, 42, 0]], 10);
  assert.equal(elevationMeters(flat.climb), "");
  assert.equal(elevationMeters(flat.descent), "");
  const downhill = routeProgress([[0, 9, 0], [10, 4, 0]], 5);
  assert.equal(elevationMeters(downhill.climb), "");
  assert.equal(elevationMeters(downhill.descent), "3 m");
});

test("only the nearest upcoming stop interrupts the main screen within 175 m", () => {
  const aid = { m: 500 };
  const water = { title: "Source · potabilité inconnue", m: 475 };
  assert.equal(nextStop(299, aid, water), "");
  assert.equal(nextStop(300, aid, water), "Source · potabilité inconnue dans 175 m");
  assert.equal(nextStop(476, aid, null), "Ravito dans 24 m");
  assert.equal(nextStop(501, aid, null), "");
  assert.equal(nextStop(500, null, false), "");
});

test("the next stop reminder anticipates ten real seconds at the current simulation speed", () => {
  const aid = { m: 2000 };
  const runner = { velocity: 10 / 3.6, speed: 5 }; // 10 km/h, ×50
  assert.equal(nextStop(611, aid, null, runner), "");
  assert.equal(nextStop(612, aid, null, runner), "Ravito dans 1,39 km");
  assert.equal(nextStop(612, aid, { m: 1200, title: "Refuge" }, runner), "Refuge dans 588 m");
  runner.speed = 3; // ×10 after a slowdown
  assert.equal(nextStop(1722, aid, null, runner), "");
  assert.equal(nextStop(1723, aid, null, runner), "Ravito dans 277 m");
  for (const velocity of [0, 0.3, NaN, undefined]) {
    assert.equal(nextStop(1824, aid, null, { velocity, speed: 5 }), "");
    assert.equal(nextStop(1825, aid, null, { velocity, speed: 5 }), "Ravito dans 175 m");
  }
});

test("the solo station can be planned during a normal pause but not during a blocking decision", () => {
  const aid = { m: 500 };
  const paused = { cursor: 499, auto: true, free: true, paused: true };
  assert.equal(stationPlan(paused, aid).editable, true);
  assert.match(stationPlan(paused, aid).note, /pause.*passage/i);
  assert.equal(stationPlan({ ...paused, paused: false }, aid).editable, true);
  assert.equal(stationPlan({ ...paused, free: false }, aid).editable, false);
  assert.equal(stationPlan({ ...paused, auto: false }, aid).editable, false);
  assert.equal(stationPlan({ ...paused, cursor: 500 }, aid).editable, false);
  assert.equal(stationPlan(paused, null).editable, false);
});

test("short, actionable race warnings take precedence over a comfortable reading", () => {
  const vitals = { current: { comfort: "froid", water: -100 }, digestion: "comfortable" };
  assert.equal(runnerNotice(vitals), "Froid");
  assert.equal(runnerNotice({ ...vitals, digestion: "nausea" }), "Nausées");
  assert.equal(runnerNotice({ ...vitals, dilution: 1 }), "Risque de dilution");
  assert.equal(runnerNotice({ current: { comfort: "confort", water: 0 } }), "");
  assert.equal(runnerNotice(null), "");
});

test("the course gives priority to the current limit over heart drift", () => {
  assert.equal(courseLimit("dérive +3 %"), "");
  assert.equal(courseLimit("dérive +3 % · chaleur +6"), "Chaleur +6 bpm");
  assert.equal(courseLimit("dérive +1 % · chaleur +5 · réserves basses"), "Réserves basses");
  assert.equal(courseLimit(""), "");
});

test("live elevation uses the same filtered totals as the report, including zero and detours", () => {
  const route = { done: 540.1, total: 542 };
  assert.equal(elevationMeters(route, 492.9), "493 m");
  assert.equal(elevationMeters(route, 0), "0 m");
  assert.equal(elevationMeters(route, 562.2), "562 m");
  assert.equal(elevationMeters({ done: 0, total: 0 }, 3.2), "3 m");
  assert.equal(elevationMeters(null, null), "");
});
