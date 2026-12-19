import test from "node:test";
import assert from "node:assert/strict";
import { runnerGauges, gaugeDetail, mountReadings } from "./race-vitals.js";

const current = {
  water: -190, carbs: 937, gut: 0, comfort: "chaud",
  cardio: 682, legs: 774, arms: 1000, mental: 930, reserve: 888,
};
function render(changes = {}, compact = false) {
  return runnerGauges({
    water: 850, food: 6, bpm: 173, zone: 4,
    vitals: {
      current, previous: null, absorbingMl: 150, digestingG: 25, digestion: "comfortable",
      balanceMl: -267, dilution: 0, drift: 1.1, ...changes,
    },
  }, compact);
}

test("all gauges and freshness components are open, separate from stocks and heart rate drift", () => {
  const panel = render();
  const rows = panel.split('class="tv-gauge"').slice(1);
  assert.deepEqual(rows.map((row) => row.match(/data-gauge="(\w+)"/)[1]), [
    "water", "carbs", "gut", "comfort", "fresh", "cardio", "legs", "arms", "mental", "reserve",
  ]);
  for (const row of rows) assert.match(row, /<svg.*tv-caption.*tv-track/s);
  assert.match(panel, /Fraîcheur.*Cardio · 68 %/);
  assert.match(panel, /173 bpm.*Z4.*Dérive.*\+1,1 %/s);
  assert.match(panel, /−267 ml.*94 %.*150 ml à absorber.*25 g à digérer/s);
  assert.doesNotMatch(panel, /details|850 ml|6 portions|tv-trend|Risque de dilution/);
});

test("signed balances, digestive pressure and the dominant fatigue change independently", () => {
  const panel = render({
    previous: current,
    current: { ...current, water: 500, comfort: "froid", gut: 700, legs: 420, cardio: 850 },
    digestion: "nausea", balanceMl: 700, dilution: 8,
  });
  assert.match(panel, /Bilan en hausse sur 1 min.*\+700 ml.*--v:75%.*Risque de dilution/s);
  assert.match(panel, /Digestion.*Nausées.*Plus froid.*Jambes · 42 %/s);
  assert.match(panel, /Cardio<b>.*En hausse sur 1 min.*85 %/);
  assert.match(panel, /Jambes<b>.*En baisse sur 1 min.*42 %/);
  assert.match(panel, /Glucides<b>94 %/);
  assert.doesNotMatch(panel, /Bois|Mange|Ralentis/);
});

test("no fabricated temperature at the start or invented levels on old frames", () => {
  assert.match(render({ current: { ...current, comfort: null } }), /En attente/);
  assert.doesNotMatch(render({ previous: current }), /tv-trend/);
  const old = runnerGauges({ bpm: 152, zone: 3 });
  assert.match(old, /152 bpm/);
  assert.doesNotMatch(old, /undefined|Dérive|Fraîcheur/);
});

test("compact gauges retain every reading without repeating the weakest group", () => {
  const panel = render({}, true);
  assert.equal(panel.match(/data-gauge=/g).length, 10);
  assert.match(panel, /Fraîcheur<b>68 %/);
  assert.match(panel, /Cardio<b>68 %/);
});

const thermalRow = panel => panel.split('data-gauge="comfort"')[1].split('data-gauge="fresh"')[0];

test("the thermal gauge varies within a clothing state and keeps both exposures visible", () => {
  const reading = (heat, cold, cause) => ({ ...current, comfort: "confort", thermal: { heat, cold, cause } });
  const previous = reading(110, 30, "ambient");
  const active = reading(423, 20, "ambient");
  const row = thermalRow(render({ previous, current: active }));
  assert.match(row, /Chaud 42,3 %/);
  assert.match(row, /En hausse sur 1 min/);
  assert.match(row, /Air ambiant/);
  assert.match(row, /--heat:21.15%/);
  assert.match(row, /--cold:1%/);
  const cold = reading(200, 201, "wet");
  const mixed = thermalRow(render({ previous: active, current: cold }, true));
  assert.match(mixed, /Froid 20,1 %/);
  assert.match(mixed, /En hausse sur 1 min/);
  assert.doesNotMatch(mixed, /Confort/);
  const recovering = thermalRow(render({
    previous: cold, current: { ...reading(0, 144, "recovery"), comfort: null },
  }));
  assert.match(recovering, /Froid 14,4 %/);
  assert.match(recovering, /En baisse sur 1 min/);
  assert.match(recovering, /Récupération/);
  const resolved = thermalRow(render({
    previous: reading(0, 3, "recovery"), current: reading(0, 0, "neutral"),
  }));
  assert.match(resolved, /En baisse sur 1 min.*Confort/);
});

test("thermal detail separates clothing from fatigue, including on mobile and old frames", () => {
  const vitals = {
    current: { ...current, comfort: "confort", thermal: { heat: 30, cold: 530, cause: "wet" } },
    previous: current,
    thermalHistory: { heatS: 62, coldS: 120, heatPeak: 0.62, coldPeak: 0.71 },
  };
  const lines = gaugeDetail("comfort", { vitals }).lines.join(" ");
  assert.match(lines, /Vêtements mouillés/);
  assert.match(lines, /Tenue · Confort/);
  assert.match(lines, /Froid 53 % · Chaud 3 %/);
  assert.match(lines, /71 %.*62 %/);
  assert.doesNotMatch(thermalRow(render(vitals, true)), /tv-trend/);
  assert.doesNotMatch(thermalRow(render()), /\d+ %/);
  vitals.current = { ...current, comfort: null, thermal: { heat: 38, cold: 0, cause: "ambient" } };
  assert.match(thermalRow(render(vitals, true)), /Chaud 3,8 %/);
  assert.match(gaugeDetail("comfort", { vitals }).lines[0], /Chaud 3,8 %/);
  assert.doesNotMatch(gaugeDetail("comfort", { vitals }).lines.join(" "), /Tenue/);
  vitals.current.thermal = { heat: 0, cold: 0, cause: "neutral" };
  assert.match(thermalRow(render(vitals)), /Confort/);
  vitals.current.thermal = { heat: null, cold: 22, cause: "ambient" };
  assert.match(thermalRow(render(vitals)), /En attente/);
});

test("the desktop thermal detail shows elapsed exposure even at a stable level", () => {
  const gauge = {}, host = {
    addEventListener(event, fn) { this[event] = fn; },
    querySelectorAll() { return []; },
  };
  const update = mountReadings(host, false);
  const fixed = { ...current, thermal: { heat: 502, cold: 0, cause: "ambient" } };
  for (const heatS of [30, 31]) {
    update({ vitals: { current: fixed, drift: 0, thermalHistory: { heatS, heatPeak: 0.502 } } });
    host.pointerover({ target: { closest() { return gauge; } } });
    assert.ok(gauge.title.includes("0:00:" + heatS));
    assert.match(gauge.title, /Chaud 50,2 %/);
  }
});

test("gauge details explain all ten readings and compare only recorded levels", () => {
  const state = { bpm: 163, zone: 4, vitals: { current, absorbingMl: 125, digestingG: 23, drift: 1.5 } };
  for (const key of [...Object.keys(current), "fresh"]) {
    const detail = gaugeDetail(key, state);
    assert.ok(detail.explanation);
    assert.doesNotMatch(detail.lines.join(" "), /undefined|NaN|Il y a/);
  }
  assert.deepEqual(gaugeDetail("gut", state).lines.slice(0, 2), ["125 ml à absorber", "23 g à digérer"]);
  assert.match(gaugeDetail("cardio", state).lines[0], /163 bpm · Z4 · Dérive \+1,5 %/);
  state.vitals.previous = { ...current, cardio: 990 };
  assert.deepEqual(gaugeDetail("fresh", state).lines, ["Cardio", "Il y a 1 min · 77 %"]);
});
