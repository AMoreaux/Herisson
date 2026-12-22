// Reproduce the 72 night runs from #125 with a real, in-memory competition.
// Run after cargo build --locked --release --bin aneto.
import assert from "node:assert/strict";
import { races } from "../../server/races.mjs";
import { raceProfile } from "../../server/sectors.mjs";
import { makeTimeline } from "../../crates/pyren3d-viewer/race-timeline.js";
import { kitFields } from "../../crates/pyren3d-viewer/race-catalog.js";
import { racePreview, lightMargin } from "../../crates/pyren3d-viewer/race-preparation.js";

const start = Date.parse("2026-12-17T20:00:00+01:00");
let now, seed = 2;
const store = races(":memory:", () => now, undefined, () => seed);
const pick = (id, qty = 1) => ({ id, qty });
const bag = kitFields([
  pick("maurten-gel-100", 6), pick("salomon-soft-flask-500-42", 2),
  pick("kiprun-run-900-pluie-h"), pick("petzl-vasak-leverlock-fil"),
  pick("petzl-gully-45-panne"), pick("frontale-compacte"),
]);

async function compare(route, weather, pace) {
  now = start - 100000;
  const race = await store.request({
    op: "create", route, mode: "strategie", weather, eventMode: "realiste", start,
  }, "organizer");
  const { course } = raceProfile(route);
  const timeline = makeTimeline(race.sectors, null, course);
  if (pace) for (const effort of timeline.efforts) effort.pace = pace;
  timeline.events.push({ m: 0, kind: "lampOn" });
  const plan = { ...bag, lampMode: 1, autoSwap: false, timeline, refill: true };
  const id = race.id;
  const forecast = await store.request({ id, op: "forecast", plan }, "Ana");
  const preview = racePreview(race, course, plan, timeline, forecast);
  const warning = lightMargin(preview) < 0;
  for (const name of ["Ana", "Ben"]) await store.request({ id, op: "join", name, plan }, name);
  now = start + 43200000;
  const { me } = await store.request({ id, op: "read" }, "Ana");
  const actual = me.state;
  assert.equal(actual.status, "finished");
  assert.equal(forecast.status, "finished");
  return { route, weather, pace: pace ?? "suggested", forecast: forecast.seconds,
    actual: actual.time, warning, outage: actual.impact.unlitS > 0 };
}

function summarize(runs) {
  return {
    runs: runs.length,
    meanAbsoluteErrorS: runs.reduce((n, r) => n + Math.abs(r.forecast - r.actual), 0) / runs.length,
    missed: runs.filter(r => !r.warning && r.outage).length,
    unnecessary: runs.filter(r => r.warning && !r.outage).length,
  };
}

try {
  const runs = [];
  for (const route of ["aneto", "paderna", "villamuerta", "venasque"])
    for (const weather of ["cold", "storm", "heat"])
      for (const pace of [null, 45, 55, 75, 85, 95])
        runs.push(await compare(route, weather, pace));
  console.table(runs);
  console.log("Fixed scenarios", summarize(runs));
  assert.deepEqual(runs.filter(r => r.warning !== r.outage), []);

  // A different shower time and possible injuries may change the actual race,
  // but must never change the projection shown before the start.
  const variable = [];
  for (const route of ["aneto", "paderna", "villamuerta", "venasque"]) {
    const results = [];
    for (seed = 1; seed <= 6; seed++) results.push(await compare(route, "variable", null));
    assert.equal(new Set(results.map(r => r.forecast)).size, 1);
    variable.push(...results);
  }
  console.log("Variable showers", summarize(variable));
} finally {
  await store.close();
}
