import test from "node:test";
import assert from "node:assert/strict";
import model from "../pyren3d-terrain/src/physio/modele-physio.v1.json" with { type: "json" };
import { runnerGauges, gaugeDetail } from "./race-vitals.js";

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
  assert.doesNotMatch(runnerGauges({ bpm: 64, zone: 0 }), /Z0/);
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

test("Relance explains the power limit at the threshold used by the simulation", () => {
  const { explanation } = gaugeDetail("reserve", { vitals: { current } });
  assert.match(render({}, true), /Relance<b>/);
  assert.ok(explanation.replace(/\s+/g, " ").includes(model.souffle.release_at * 100 + " %"));
});
