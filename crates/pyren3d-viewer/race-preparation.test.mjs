import test from "node:test";
import assert from "node:assert/strict";
import { kitFields, darkHours } from "./race-catalog.js";
import { forecastQueue, lightMargin, racePreview, soloPreview, advice } from "./race-preparation.js";

const hour = 3600;
const race = {
  start: Date.parse("2026-07-14T19:00:00+02:00"),
  weather: "variable", lighting: true, shellDecisions: true, injuryDecisions: true,
  sectors: [{ start: 0, end: 18000, gain: -1500, grade: -8 }],
};
const route = { m: 18000, up: 0 };
const timeline = { efforts: [{ m: 0, pace: 65 }], events: [] };
const lamp = { ...kitFields([{ id: "frontale-compacte", qty: 1 }]), lampMode: 2 };
const forecast = { status: "finished", seconds: 3 * hour, night: 2 * hour, unplanned: 2 * hour, dayLit: 0 };

test("a day start can need night gear even without a scheduled switch", () => {
  const p = racePreview(race, route, lamp, timeline, forecast);
  assert.equal(p.seconds, 3 * hour);
  assert.equal(p.night, 2 * hour);
  assert.equal(p.unplanned, 2 * hour);
  assert.match(advice(p).join(" "), /allumage/i);
  assert.match(advice(p).join(" "), /manque de l’autonomie/);
  assert.match(advice(racePreview(race, route, {}, timeline, forecast)).join(" "), /sans frontale/i);
});

test("daytime use and manual spares count separately from planned coverage", () => {
  const kit = [...lamp.kit, { id: "piles-aaa", qty: 1 }];
  const run = dayLit => racePreview(race, route, { ...lamp, kit }, timeline, { ...forecast, dayLit, unplanned: 0 });
  assert.equal(lightMargin(run(hour)), -hour);
  assert.match(advice(run(hour)).join(" "), /manque de l’autonomie/);
  const exact = run(0);
  assert.equal(lightMargin(exact), 0);
  assert.doesNotMatch(advice(exact).join(" "), /Il manque|allumage/i);
  assert.match(advice(exact).join(" "), /manuel/);
});

test("incomplete or pending projections never reuse a duration or promise daylight", () => {
  for (const status of ["pending", "blocked", "limit", "incomplete", "error"]) {
    const p = racePreview(race, route, lamp, timeline, { ...forecast, status });
    assert.equal(p.night, undefined);
    assert.equal(lightMargin(p), null);
    assert.equal(p.seconds, undefined);
    assert.doesNotMatch(advice(p).join(" "), /Il manque|allumage/);
  }
});

test("night follows Paris clock changes and the 12 hour race limit", () => {
  const run = start => darkHours(Date.parse(start)).reduce((n, [a, b]) => n + Math.min(b, 43200) - a, 0);
  assert.equal(run("2026-03-28T20:00:00+01:00"), 10 * hour);
  assert.equal(run("2026-10-24T20:00:00+02:00"), 12 * hour);
  assert.equal(run("2026-07-14T06:30:00+02:00"), 1800);
  assert.equal(run("2026-07-14T07:00:00+02:00"), 0);
});

test("weather, terrain and effort advice reacts to plan changes", () => {
  const run = (id, pace) => racePreview(race, route, kitFields([{ id, qty: 1 }]),
    { efforts: [{ m: 0, pace }], events: [] }, forecast);
  const fast = run("kiprun-run-900-wind-h", 80);
  const slow = run("kiprun-run-900-pluie-h", 50);
  assert.match(advice(fast).join(" "), /imperméable/);
  assert.match(advice(fast).join(" "), /Réduis l’intensité/);
  assert.doesNotMatch(advice(slow).join(" "), /imperméable|Réduis l’intensité/);
  assert.equal(fast.seconds, forecast.seconds);
});

test("classic lamps have no battery limit and disabled injuries give no risk tips", () => {
  const p = racePreview({ ...race, lighting: false, injuryDecisions: false, weather: "cold" },
    route, { lamp: true }, timeline, { ...forecast, unplanned: 0 });
  assert.match(advice(p).join(" "), /polaire/);
  assert.doesNotMatch(advice(p).join(" "), /manque|piles|chute/);
});

test("solo uses the completed forecast only and respects disabled incidents", () => {
  const forecast = { arrived: true, seconds: 10000, preparation: { night: 7200, heat: true, steep: true } };
  const settings = { mode: "aventure", light: { hours: [12, 4, 1], mode: 2, spares: 0 } };
  const run = (result, cfg) => advice(soloPreview(result, cfg, [], 85, 0)).join(" ");
  assert.match(run(forecast, settings), /manque de l’autonomie/);
  assert.match(run(forecast, settings), /eau/);
  assert.doesNotMatch(run(forecast, null), /frontale|chute/);
  assert.doesNotMatch(run({ ...forecast, arrived: false }, settings), /manque de l’autonomie/);
  assert.doesNotMatch(run(forecast, settings), /allumage/i);
});

test("custom effort cuts use only the intensity on steep descents", () => {
  const mountain = { ...race, sectors: [
    { start: 0, end: 6000, gain: 600, grade: 10 },
    { start: 6000, end: 12000, gain: -600, grade: -10 },
  ] };
  const course = { m: 12000, up: 600 };
  const run = efforts => racePreview(mountain, course, lamp, { efforts }, forecast);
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
  const run = seconds => advice(racePreview(race, route, {}, timeline, { ...forecast, seconds })).join(" ");
  assert.doesNotMatch(run(1000), /imperméable/);
  assert.match(run(1800), /possible/);
});

test("draft previews coalesce edits and never display a superseded result", async () => {
  const pending = [], seen = [];
  const queue = forecastQueue((plan, signal) =>
    new Promise(resolve => pending.push({ plan, signal, resolve })), (_, data) => seen.push(data.status), 0);
  const flush = () => new Promise(resolve => setTimeout(resolve, 5));
  queue.update({ pace: 50 });
  queue.update({ pace: 65 });
  await flush();
  assert.equal(pending.length, 1);
  assert.equal(pending[0].plan.pace, 65);
  queue.update({ pace: 80 });
  assert.ok(pending[0].signal.aborted);
  await flush();
  pending[1].resolve(forecast);
  pending[0].resolve({ status: "blocked" });
  await flush();
  assert.deepEqual(seen, ["pending", "pending", "pending", "finished"]);
  queue.update({ pace: 80 });
  queue.update({ pace: 90 });
  queue.cancel();
  await flush();
  assert.equal(pending.length, 2);
});

test("a failed simulation can be retried without modifying the draft", async () => {
  let calls = 0;
  const statuses = [];
  const simulate = async () => {
    if (!calls++) throw new Error("offline");
    return forecast;
  };
  const queue = forecastQueue(simulate, (_, result) => statuses.push(result.status), 0);
  for (let i = 0; i < 2; i++) {
    queue.update({ timeline });
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.deepEqual(statuses, ["pending", "error", "pending", "finished"]);
});

test("solo counts the battery change in the finish time but not in power demand", () => {
  const projection = { arrived: true, preparation: { night: 7220, swapNightS: 30 } };
  const light = { hours: [12, 4, 1], mode: 2, spares: 1, auto: true };
  const preview = soloPreview(projection, { light }, [], 65, 1);
  assert.equal(lightMargin(preview), 10);
  assert.doesNotMatch(advice(preview).join(" "), /manque/);
});

test("manual spares do not conceal projected walking in the dark", () => {
  const projection = { arrived: true, preparation: { night: 4200, unlitS: 600 } };
  const light = { hours: [12, 4, 1], mode: 2, spares: 1, auto: false };
  const tips = advice(soloPreview(projection, { light }, [], 65, 1)).join(" ");
  assert.match(tips, /marcher sans éclairage/);
  assert.match(tips, /manuel/);
  assert.doesNotMatch(tips, /Ajoute/);
});

test("short and long outages get qualitative advice", () => {
  const tips = unlitS => advice(soloPreview({ arrived: true,
    preparation: { night: unlitS, unlitS } }, {}, [], 65, 1)).join(" ");
  for (const seconds of [12, 2 * hour + 45 * 60 + 12]) {
    assert.match(tips(seconds), /sans éclairage|sans frontale/i);
    assert.doesNotMatch(tips(seconds), /\d/);
  }
});
