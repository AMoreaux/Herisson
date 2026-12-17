import test from "node:test";
import assert from "node:assert/strict";
import { kitFields } from "./race-catalog.js";
import { racePreview, soloPreview, advice } from "./race-preparation.js";

const hour = 3600;
const race = {
  start: Date.parse("2026-07-14T19:00:00+02:00"),
  weather: "variable", lighting: true, shellDecisions: true, injuryDecisions: true,
  sectors: [{ start: 0, end: 18000, gain: -1500, grade: -8 }],
};
const route = { m: 18000, up: 0 };
const timeline = { efforts: [{ m: 0, pace: 65 }], events: [] };
const lamp = { ...kitFields([{ id: "frontale-compacte", qty: 1 }]), lampMode: 2 };
const on = { kind: "lampOn", m: 0 };

test("a day start can need night gear even without a scheduled switch", () => {
  const p = racePreview(race, route, lamp, timeline);
  assert.equal(p.seconds, 3 * hour);
  assert.equal(p.night, 2 * hour);
  assert.equal(p.unplanned, 2 * hour);
  assert.match(advice(p).join(" "), /allumage/i);
  assert.match(advice(p).join(" "), /manque 1 h/);
  assert.match(advice(racePreview(race, route, {}, timeline)).join(" "), /sans frontale/i);
});

test("daytime use and manual spares count separately from planned coverage", () => {
  const kit = [...lamp.kit, { id: "piles-aaa", qty: 1 }];
  const run = (events) => racePreview(race, route, { ...lamp, kit }, { ...timeline, events });
  const early = run([on]);
  assert.equal(early.dayLit, hour);
  assert.equal(early.unplanned, 0);
  assert.match(advice(early).join(" "), /manque 1 h/);
  const exact = run([{ ...on, m: 6000 }]);
  assert.doesNotMatch(advice(exact).join(" "), /Il manque|allumage/i);
  assert.match(advice(exact).join(" "), /manuel/);
  assert.equal(run([on, { kind: "lampOff", m: 12000 }]).unplanned, hour);
});

test("night follows Paris clock changes and the 12 hour race limit", () => {
  const run = start => racePreview({ ...race, start: Date.parse(start) },
    { m: 90000, up: 0 }, {}, timeline);
  assert.equal(run("2026-03-28T20:00:00+01:00").night, 10 * hour);
  assert.equal(run("2026-10-24T20:00:00+02:00").night, 12 * hour);
  assert.equal(run("2026-07-14T06:30:00+02:00").night, 1800);
  assert.equal(run("2026-07-14T07:00:00+02:00").night, 0);
});

test("weather, terrain and effort advice reacts to plan changes", () => {
  const run = (id, pace) => racePreview(race, route, kitFields([{ id, qty: 1 }]),
    { efforts: [{ m: 0, pace }], events: [] });
  const fast = run("kiprun-run-900-wind-h", 80);
  const slow = run("kiprun-run-900-pluie-h", 50);
  assert.match(advice(fast).join(" "), /imperméable/);
  assert.match(advice(fast).join(" "), /80 %/);
  assert.doesNotMatch(advice(slow).join(" "), /imperméable|80 %/);
  assert.ok(fast.seconds < slow.seconds);
});

test("classic lamps have no battery limit and disabled injuries give no risk tips", () => {
  const p = racePreview({ ...race, lighting: false, injuryDecisions: false, weather: "cold" },
    route, { lamp: true }, { ...timeline, events: [on] });
  assert.match(advice(p).join(" "), /polaire/);
  assert.doesNotMatch(advice(p).join(" "), /manque|piles|chute/);
});

test("solo uses the completed forecast only and respects disabled incidents", () => {
  const forecast = { arrived: true, seconds: 10000, preparation: { night: 7200, heat: true, steep: true } };
  const settings = { mode: "aventure", light: { hours: [12, 4, 1], mode: 2, spares: 0 } };
  const run = (result, cfg) => advice(soloPreview(result, cfg, [], 85, 0)).join(" ");
  assert.match(run(forecast, settings), /manque 1 h/);
  assert.match(run(forecast, settings), /eau/);
  assert.doesNotMatch(run(forecast, null), /frontale|chute/);
  assert.doesNotMatch(run({ ...forecast, arrived: false }, settings), /manque 1 h/);
  assert.doesNotMatch(run(forecast, settings), /allumage/i);
});

test("custom effort cuts preserve ascent, descent risk and the timing of lamp switches", () => {
  const mountain = { ...race, sectors: [
    { start: 0, end: 6000, gain: 600, grade: 10 },
    { start: 6000, end: 12000, gain: -600, grade: -10 },
  ] };
  const course = { m: 12000, up: 600 };
  const events = [{ ...on, m: 3000 }];
  const run = efforts => racePreview(mountain, course, lamp, { efforts, events });
  const split = run([{ m: 0, pace: 65 }, { m: 3000, pace: 65 }]);
  assert.equal(split.seconds, 3 * hour);
  assert.equal(split.unplanned, 0);
  assert.equal(split.dayLit, 0);
  assert.equal(run([{ m: 0, pace: 90 }, { m: 6000, pace: 50 }]).pace, 50);
});

test("solo weather uses the packed layers and a missing forecast never promises daylight", () => {
  const projection = { arrived: true, preparation: { cold: true, wind: true } };
  const run = layers => advice(soloPreview(projection, {}, layers, 70, 1)).join(" ");
  assert.match(run([]), /coupe-vent/);
  assert.doesNotMatch(run([{ coupe_vent: true }, { type: "polaire" }]), /coupe-vent|polaire/);
  assert.equal(soloPreview(projection, {}, [], 70, 1).night, undefined);
});

test("a full bag suggests a lower beam and automatic swaps need no manual reminder", () => {
  const projection = { arrived: true, preparation: { night: 5 * hour } };
  const light = { hours: [12, 4, 1], mode: 2, spares: 3, auto: true };
  const tips = advice(soloPreview(projection, { light }, [], 65, 1)).join(" ");
  assert.match(tips, /puissance/);
  assert.doesNotMatch(tips, /manuel|Ajoute/);
});

test("a variable shower is possible, not certain, during a short course", () => {
  const run = m => advice(racePreview(race, { m, up: 0 }, {}, timeline)).join(" ");
  assert.doesNotMatch(run(1000), /imperméable/);
  assert.match(run(3000), /possible/);
});
