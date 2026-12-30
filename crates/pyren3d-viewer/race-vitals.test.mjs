import test from "node:test";
import assert from "node:assert/strict";
import model from "../pyren3d-terrain/src/physio/modele-physio.v1.json" with { type: "json" };
import { formReading, runnerGauges, gaugeDetail, localReadings, mountReadings } from "./race-vitals.js";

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

test("compact captions keep all gauges and use the weakest reserve for freshness", () => {
  const panel = runnerGauges({ vitals: { current }, bpm: 121 }, true);
  assert.deepEqual([...panel.matchAll(/data-gauge="(\w+)"/g)].map(m => m[1]), [
    "water", "carbs", "gut", "comfort", "fresh", "cardio", "legs", "arms", "mental", "reserve",
  ]);
  assert.match(panel, /Fraîcheur<b>68 %/);
  assert.match(panel, /121 bpm/);
});

test("all gauges and freshness components are open, separate from stocks and heart rate drift", () => {
  const panel = render();
  const rows = panel.split('class="tv-gauge"').slice(1);
  assert.deepEqual(rows.map((row) => row.match(/data-gauge="(\w+)"/)[1]), [
    "water", "carbs", "gut", "comfort", "fresh", "cardio", "legs", "arms", "mental", "reserve",
  ]);
  for (const row of rows) assert.match(row, /<svg.*tv-caption.*tv-track/s);
  assert.match(panel, /Fraîcheur.*Cardio · 68 %/);
  assert.match(panel, /173 bpm.*Z4.*Dérive.*\+1,1 %/s);
  assert.match(panel, /−267 ml.*94 %.*Glycogène restant.*25 g à digérer.*Charge.*150 ml à absorber/s);
  assert.doesNotMatch(panel, /details|850 ml|6 portions|tv-trend|Risque de dilution/);
});

test("Aventure and solo share all gauges, using actual effort and carried portions", () => {
  const vitals = {
    current, previous: { ...current, cardio: 790 }, balanceMl: -267, drift: 1.1,
    digestion: "comfortable", digestingG: 0, absorbingMl: 125,
  };
  const frame = {
    adventure: true, discovery: true, hr: 172.6, actual: 4, intensity: 95,
    food: 25, portions: 0, weather: { temp: 4, wind: 19 }, vitals,
  };
  const readings = localReadings(frame);
  const gauges = runnerGauges(readings, true);
  assert.equal(gauges, runnerGauges(localReadings({ ...frame, adventure: false, discovery: false }), true));
  assert.equal(gauges.match(/data-gauge=/g).length, 10);
  assert.match(gauges, /173 bpm.*Z4.*Dérive.*\+1,1 %/s);
  assert.match(gaugeDetail("cardio", readings).lines.join(" "), /Il y a 1 min · 79 %/);
  assert.match(gaugeDetail("comfort", readings).lines.join(" "), /4 °C · Vent 19 km/);
  assert.match(gaugeDetail("gut", readings).advice, /plus de portion/);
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

test("solo groups remaining capacity separately from digestion and thermal readings", () => {
  const state = { solo: true, vitals: { current: { ...current, legs: 940 } } };
  assert.match(runnerGauges(state, true), /Thermique.*Réserves disponibles.*Jambes<b>94 %/s);
  assert.doesNotMatch(render({}, true), /Réserves disponibles/);
});

test("compact gauges retain every reading without repeating the weakest group", () => {
  const panel = render({}, true);
  assert.equal(panel.match(/data-gauge=/g).length, 10);
  assert.match(panel, /Fraîcheur<b>68 %/);
  assert.match(panel, /Cardio<b>68 %/);
});

const thermalRow = panel => panel.split('data-gauge="comfort"')[1].split('data-gauge="fresh"')[0];

const reading = (cold, heat, cause = "neutral") => ({
  ...current, comfort: "confort", thermal: { cold, heat, cause },
});

test("one thermal marker goes from cold through balance to heat on both layouts", () => {
  for (const compact of [false, true]) {
    for (const [cold, heat, side, pos] of [
      [1000, 0, "cold", 0], [612, 0, "cold", 19.4], [0, 0, "neutral", 50],
      [80, 0, "neutral", 46], [0, 80, "neutral", 54], [81, 0, "cold", 45.95], [0, 81, "heat", 54.05],
      [0, 612, "heat", 80.6], [0, 1000, "heat", 100],
    ]) {
      const row = thermalRow(render({ current: reading(cold, heat) }, compact));
      assert.match(row, /tv-track tv-balance tv-thermal/);
      assert.ok(row.includes('data-side="' + side + '"'));
      assert.ok(row.includes('--v:' + pos + '%"><i></i>'));
      assert.match(row, /Froid.*Équilibre.*Chaud/);
      assert.doesNotMatch(row, /tv-trend|°C|--cold|--heat/);
    }
  }
});

test("the signed rate follows movement over one game minute, even during recovery", () => {
  const change = (previous, current) => thermalRow(render({ previous, current }, true));
  const warming = change(reading(637, 0), reading(612, 0, "recovery"));
  assert.match(warming, /→.*\+3 °C\/h.*data-side="cold"/s);
  assert.match(change(reading(0, 637), reading(0, 612)), /←.*−3 °C\/h.*data-side="heat"/s);
  assert.match(change(reading(0, 0), reading(13, 0)), /←.*−1,6 °C\/h/s);
  assert.match(change(reading(5, 0), reading(0, 5)), /→.*\+1,2 °C\/h/s);
  assert.match(change(reading(0, 550), reading(0, 550)), /Stable/);
  assert.doesNotMatch(change(reading(0, 8), reading(0, 10)), /tv-trend|°C/);
  assert.doesNotMatch(change(current, reading(300, 0)), /tv-trend|°C/);
});

test("thermal detail distinguishes mixed loads, retains alerts and omits the recap", () => {
  const vitals = {
    current: reading(400, 400, "wet"), previous: reading(405, 380),
    thermalHistory: { heatS: 62, coldS: 120, heatPeak: 0.62, coldPeak: 0.71 },
  };
  const detail = gaugeDetail("comfort", { vitals });
  assert.equal(detail.title, "Charges mixtes");
  assert.deepEqual(detail.lines, ["Froid 40 % · Chaud 40 %"]);
  assert.match(detail.display.bar, /--v:50%/);
  assert.equal(detail.display.direction, "Tu te réchauffes");
  assert.match(detail.explanation, /1 min de jeu/);
  assert.doesNotMatch(detail.lines.join(" "), /pic|Tenue|Il y a/);
  const cold = { label: "Frissons", alert: true, effect: "Marche ralentie.", advice: "Rejoins un refuge." };
  assert.equal(gaugeDetail("comfort", { vitals, cold }).title, "Frissons");
  vitals.current = reading(530, 0, "wet");
  assert.deepEqual(gaugeDetail("comfort", { vitals }).lines, ["Vêtements mouillés"]);
  vitals.current = { ...current, comfort: null, thermal: { heat: null, cold: 22 } };
  assert.match(thermalRow(render(vitals)), /En attente/);
  assert.doesNotMatch(thermalRow(render(vitals)), /tv-balance|°C/);
});

test("the desktop thermal detail shows elapsed exposure even at a stable level", () => {
  const gauge = {}, host = {
    addEventListener(event, fn) { this[event] = fn; },
    querySelector() { return null; },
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
  assert.match(gaugeDetail("gut", state).lines.join(" "), /23 g de glucides à digérer.*125 ml d’eau à absorber/);
  assert.equal(gaugeDetail("gut", state).advice, "");
  assert.match(gaugeDetail("cardio", state).lines[0], /163 bpm · Z4 · Dérive \+1,5 %/);
  state.vitals.previous = { ...current, cardio: 990 };
  assert.deepEqual(gaugeDetail("fresh", state).lines, ["Cardio", "Il y a 1 min · 77 %"]);
});

test("Relance explains the power limit at the threshold used by the simulation", () => {
  const { explanation } = gaugeDetail("reserve", { vitals: { current } });
  assert.match(render({}, true), /Relance<b>/);
  assert.ok(explanation.replace(/\s+/g, " ").includes(model.souffle.release_at * 100 + " %"));
});

function nutrition(changes = {}, key = "carbs", food = 1) {
  return gaugeDetail(key, { food, vitals: {
    current, absorbingMl: 150, digestingG: 25, digestion: "comfortable", ...changes,
  } });
}

test("both readings link a gel to future savings, separate from the reserve and digestive load", () => {
  for (const key of ["carbs", "gut"]) {
    const { lines, explanation, advice } = nutrition({}, key);
    assert.match(lines.join(" "), /Glycogène restant · 93,7 %.*Charge digestive · 0 % · Confort.*25 g de glucides à digérer.*150 ml d’eau à absorber/);
    assert.match(explanation, /ralentissent.*sans.*remonter/);
    assert.match(explanation, /charge.*nulle/);
    assert.ok(explanation.replace(/\s+/g, " ").includes(model.glycogen.low_reserve_from * 100 + " %"));
    assert.match(advice, /prise prévue/);
    assert.match(nutrition({ digestingG: 0 }, key).advice, /plan/);
    assert.equal(nutrition({ digestingG: undefined }, key).advice, "");
    assert.doesNotMatch(nutrition({ digestingG: undefined }, key).lines.join(" "), /undefined|NaN|0 g de glucides/);
  }
});

test("a low reserve favours less effort and respects pending intake", () => {
  const threshold = model.glycogen.low_reserve_from * 1000;
  const low = { ...current, carbs: threshold };
  assert.match(nutrition({ current: low }).advice, /Réduis l’effort.*digestion/);
  assert.match(nutrition({ current: low, digestingG: 0 }).advice, /Réduis l’effort.*prochaine prise/);
  assert.doesNotMatch(nutrition({ current: { ...low, carbs: threshold + 1 } }).advice, /Réduis/);
  assert.match(render({ current: low }), /is-strained" data-gauge="carbs".*Réserve basse/s);
});

test("symptoms take priority even at low reserves or without food in transit", () => {
  const low = { ...current, carbs: 180, gut: 600 };
  for (const [digestion, pattern] of [
    ["bloating", /espace les prises/], ["nausea", /nausées/],
    ["vomiting", /récupération/], ["recovering", /récupération/],
  ]) {
    const { advice } = nutrition({ digestion, current: low, digestingG: 0 }, "gut");
    assert.match(advice, pattern);
    assert.doesNotMatch(advice, /prochaine prise/);
  }
  const limit = model.alimentation.seuil_digestion_g;
  assert.match(nutrition({ digestingG: limit }).advice, /prise prévue/);
  const loaded = nutrition({ digestingG: limit + 1 });
  assert.match(loaded.lines.join(" "), /Confort/);
  assert.match(loaded.advice, /espace les prises/);
});

test("the last portion may still be digesting when the pack is empty", () => {
  const low = { ...current, carbs: 150 };
  assert.match(nutrition({ current: low, digestingG: 0 }, "gut", 0).advice, /Réduis l’effort.*plus de portion/);
  assert.match(nutrition({ current: low }, "carbs", 0).advice, /pendant la digestion/);
  assert.doesNotMatch(nutrition({}, "carbs", 0).advice, /prise prévue/);
  assert.doesNotMatch(nutrition({ digestingG: 0 }, "gut", 0).advice, /plan|prochaine prise/);
});

test("the local thermal detail explains the current adventure stage and recovery", () => {
  const cold = { label: "Frissons", alert: true, effect: "Marche ralentie.", advice: "Rejoins un refuge." };
  const vitals = { current: { ...current, thermal: { cold: 530, heat: 0, cause: "wet" } } };
  const detail = journal => gaugeDetail("comfort", localReadings({ journal, vitals }));
  assert.equal(detail({ cold }).title, "Frissons");
  assert.equal(detail({ cold }).advice, "Rejoins un refuge.");
  assert.deepEqual(detail({ cold }).lines, ["Marche ralentie."]);
  assert.equal(detail().title, "Froid");
});

test("la récupération au refuge est expliquée uniquement en Aventure", () => {
  const vitals = { current, digestingG: 30, digestion: "comfortable" };
  const detail = adventure => gaugeDetail("carbs", localReadings({ adventure, vitals, portions: 0 }));
  assert.match(detail(true).explanation, /au refuge.*recharge/);
  assert.match(detail(false).explanation, /sans la faire remonter/);
});

test("Forme follows freshness independently of digestion, temperature and relance", () => {
  const full = { ...current, cardio: 1000, legs: 1000, mental: 1000, gut: 900, reserve: 0 };
  const initial = formReading({ current: full });
  assert.equal(initial.value, 1000);
  assert.equal(initial.arrow, "");
  assert.equal(initial.sources, "");
  const rested = formReading({ current: { ...full, mental: 960, legs: 960 } });
  assert.equal(rested.label, "Pleine forme");
  assert.equal(rested.sources, "Jambes, Mental");
  const empty = formReading({ current: { ...full, legs: 0 } });
  assert.equal(empty.value, 0);
  assert.equal(empty.label, "Épuisement");
  assert.match(empty.advice, /jambes/);
});

test("Forme compares the lowest reserves even when the limiting group changes", () => {
  const previous = { ...current, cardio: 900, legs: 685 };
  assert.equal(formReading({ current, previous }).arrow, "↘");
  assert.equal(formReading({ current: previous, previous: current }).arrow, "↗");
  assert.equal(formReading({ current, previous: { ...previous, legs: 684 } }).arrow, "");
});

test("stopping hides drift until movement resumes in both heart readings", () => {
  const vitals = { current, drift: 5.3 };
  for (const frame of [
    velocity => localReadings({ adventure: true, velocity, hr: 155, vitals }),
    velocity => localReadings({ velocity, hr: 155, vitals }),
    speed => ({ speed, bpm: 155, vitals }),
  ]) {
    for (const speed of [1, 0, 0.01]) {
      const state = frame(speed);
      for (const text of [runnerGauges(state), gaugeDetail("cardio", state).lines.join(" ")]) {
        assert.match(text, /155 bpm/);
        assert.match(text, speed === 0 ? /Au repos/ : /Dérive.*\+5,3 %/);
        assert.doesNotMatch(text, speed === 0 ? /Dérive|5,3 %/ : /Au repos/);
      }
    }
  }
});

test("leg detail separates three fatigue levels from the remaining reserve and supports previous races", () => {
  const vitals = { current, previous: current };
  assert.deepEqual(gaugeDetail("legs", { vitals }).lines, ["Il y a 1 min · 77 %"]);
  vitals.legLoads = { acute: 100, deep: 430, damage: 680 };
  assert.deepEqual(gaugeDetail("legs", { vitals }).lines, [
    "Fatigue aiguë · Faible", "Fatigue profonde · Modérée",
    "Dommages musculaires · Importants", "Réserve il y a 1 min · 77 %",
  ]);
});

test("arm detail keeps prior frames and leg loads separate", () => {
  const vitals = { current, previous: current, legLoads: { acute: 800, deep: 700, damage: 910 } };
  assert.deepEqual(gaugeDetail("arms", { vitals }).lines, ["Il y a 1 min · 100 %"]);
  vitals.armLoads = { acute: 120, deep: 430, damage: 0 };
  const detail = gaugeDetail("arms", { vitals });
  assert.deepEqual(detail.lines, [
    "Fatigue aiguë · Faible", "Fatigue profonde · Modérée",
    "Dommages musculaires · Aucun", "Réserve il y a 1 min · 100 %",
  ]);
  assert.match(detail.explanation, /bâtons/);
});

test("absorbed food remains distinct from empty glycogen", () => {
  const vitals = { current: { ...current, carbs: 0 }, availableG: 15, hunger: { level: 1 } };
  const html = runnerGauges({ vitals });
  assert.match(html, /Fringale/);
  assert.match(html, /disponibles · 15 g/);
  assert.match(html, /Glucides<b>.*0 %/);
});

test("à faible allure, les conseils tiennent compte de la digestion en cours", () => {
  const vitals = { current: { ...current, carbs: 100 }, digestion: "comfortable", digestingG: 15 };
  for (const velocity of [0, 0.11]) {
    const { advice } = gaugeDetail("carbs", { vitals, velocity, food: 1 });
    assert.match(advice, /dernier apport/);
    assert.doesNotMatch(advice, /Ralentis|Réduis|\d/);
  }
});
