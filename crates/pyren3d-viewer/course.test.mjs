import test from "node:test";
import assert from "node:assert/strict";
import { departureControls, packRows, forecastStop, correctionFor, coldDetails, coldWarning, waterProjection, reserveControl, compareForecast, completePack, filterPanel, totals, matches, steepMismatch, courseAdjustments } from "./course.js";
import { soloPreview, advice } from "./race-preparation.js";
import { distances } from "./course-map.js";

test("steep routes check both tools and preserve unrestricted personal gear", () => {
  const needs = ["crampons", "piolet"];
  const item = { emporte: true, usages: { neve: true, glacier: true, pente_raide: false } };
  assert.equal(steepMismatch(needs, "piolet", item), true);
  assert.equal(steepMismatch(needs, "crampons", item), true);
  assert.equal(steepMismatch(["crampons"], "crampons", item), false);
  assert.equal(steepMismatch(needs, "piolet", { emporte: true }), false);
  assert.equal(steepMismatch(needs, "piolet", { ...item, emporte: false }), false);
  assert.equal(steepMismatch(needs, "piolet", { emporte: true, usages: { pente_raide: true } }), false);
});

test("pack counts worn and spare layers, empty flasks, food and packed tools", () => {
  const input = {
    bag: {
      vetements: [
        { masse_g: 200, portee_au_depart: false },
        { masse_g: 100, portee_au_depart: true },
      ],
      contenants: [
        { quantite: 2, contenance_l: 0.5, plein_au_depart: true, masse_vide_g: 40 },
        { quantite: 1, contenance_l: 2, plein_au_depart: false, masse_vide_g: 100 },
      ],
      articles: [{ quantite: 3, masse_g_par_portion: 40, glucides_g_par_portion: 25 }],
    },
    gear: { batons: { emporte: true, masse_kg: 0.4 }, piolet: { emporte: false, masse_kg: 0.5 } },
  };
  const summary = packRows(input, totals(input));
  assert.match(summary, /Bâtons/);
  assert.doesNotMatch(summary, /Piolet/);
  assert.match(summary, /1 L sur 3 L/);
  assert.match(summary, /3 portions · 75 g/);
  assert.match(summary, /1 au départ · 1 dans le sac/);
  assert.equal((summary.match(/aria-haspopup="dialog"/g) || []).length, 4);
  assert.deepEqual(totals(input), { kg: 2, litres: 1, capacity: 3, carbs: 75, portions: 3 });
});
test("search tolerates accents, respects type and excludes custom routes", () => {
  const routes = [
    { name: "Ibón", kind: "boucle" },
    { name: "Ibón", kind: "aller-retour" },
    { name: "Ibón", kind: "boucle", custom: true },
  ];
  assert.deepEqual(matches(routes, "boucle", " IBON "), [routes[0]]);
  assert.equal(matches(routes, "", "ibón").length, 2);
});
test("profile cursor follows ground distance on irregular samples and on the way back", () => {
  assert.deepEqual(
    distances([
      [1, 1, 1],
      [4, 5, 50],
      [4, 7, 70],
      [4, 5, 50],
      [1, 1, 1],
    ]),
    [0, 5, 7, 9, 14],
  );
});

test("old profiles are neutral and adjustments are limited to known numeric values", () => {
  assert.deepEqual(courseAdjustments(), {});
  assert.deepEqual(courseAdjustments({ hr: 18, late: -0.02, climb: "0.1", other: 2, descent: -0.25 }),
    { late: -0.02, descent: -0.25 });
});

test("pack presets add only missing items and preserve quantities", () => {
  const item = (id, type) => ({ id, [type]: { reference:{ id }, nom:id } });
  const inventory = {
    catalog:[item("salomon-soft-flask-500-42","water"),item("arcteryx-beta-sl-jacket-homme","layer"),item("maurten-gel-100","food")],
    bag:{ contenants:[], vetements:[{nom:"Mon pull"}], articles:[{reference:{id:"maurten-gel-100"},quantite:1}] },
  };
  const draft = structuredClone(inventory);
  assert.equal(completePack(draft,true).length, 2);
  assert.equal(draft.bag.contenants[0].quantite, 2);
  assert.equal(draft.bag.contenants[0].plein_au_depart, true);
  assert.equal(draft.bag.articles[0].quantite, 1);
  assert.equal(draft.bag.vetements[0].nom, "Mon pull");
  assert.deepEqual(completePack(draft,true), []);
  assert.equal(inventory.bag.contenants.length, 0);
  inventory.catalog.pop();
  inventory.bag.articles = [];
  assert.equal(completePack(inventory,true), null);
  assert.equal(inventory.bag.contenants.length, 0);
});

test("the dedicated route filter view restores all criteria together", () => {
  const html = filterPanel({ grade:"T3", min:30, water:true, targets:["col"] });
  assert.doesNotMatch(html, /<details|<summary/);
  assert.equal(html.match(/<select class="rh-compact"/g).length, 3);
  assert.match(html,/value="T3" selected/);
  assert.match(html,/filter:min" value="30"/);
  assert.match(html,/filter:water" checked/);
  assert.match(html,/target:col" checked/);
  assert.doesNotMatch(html,/target:lac" checked/);
});

test("solo cold forecast links to warm layers even without incidents, and shows the effect of wearing one", () => {
  const projection = {arrived:true, preparation:{cold:true}};
  const forecast = layers => soloPreview(projection, null, layers, 65, 1);
  const render = (p, effective) => coldDetails(p, {valid:true, effective, minimum:1}, 2350);
  const initial = forecast([]);
  assert.match(advice(initial).join(" "), /Pense à une polaire/);
  const warning = coldWarning(initial, 2350, -2);
  assert.match(warning, /Froid prévu à 2\s350 m.*polaire ou une doudoune/);
  assert.match(warning, /data-do="fix:layer:warm".*aria-haspopup="dialog".*Revoir les vêtements/);
  assert.doesNotMatch(warning, /clo/);
  assert.match(render(initial, 0.3), /Isolation insuffisante.*0,3 clo.*minimum simulé de 1 clo/);
  assert.doesNotMatch(render(initial, 0.3), /<details|<summary/);
  assert.match(coldWarning(initial, 2350, 3), /Froid prévu en route/);
  assert.equal(coldWarning({cold:false}, 2350, 3), "");
  const layer = {type:"polaire", masse_g:240, portee_au_depart:false};
  const packed = forecast([layer]);
  assert.match(coldWarning(packed, 2350, -2), /Couche chaude dans le sac/);
  assert.match(coldWarning(forecast([{...layer, portee_au_depart:true}]), 2350, -2), /Couche chaude portée/);
  assert.doesNotMatch(advice(packed).join(" "), /Pense à une polaire/);
  assert.match(render(packed, 0.3), /Polaire dans le sac \(240 g\).*Porté au départ.*warn.*Isolation insuffisante.*0,3 clo/);
  const worn = render(forecast([{...layer, portee_au_depart:true}]), 1.15);
  assert.match(worn, /Polaire portée au départ.*Minimum d’isolation atteint.*1,15 clo/);
  assert.doesNotMatch(worn, /warn|dans le sac/);
  assert.equal(render({...packed, cold:false}, 1), "");
  assert.doesNotMatch(coldDetails(packed, {valid:false}, 2350), /clo/);
});

test("water is the projected stock at arrival or stop, counting only actual refills", () => {
  const drink = { kind:"water", code:"" };
  const refill = { kind:"water", code:"refill" };
  const html = events => waterProjection({ water:1, arrived:true, events });
  assert.match(html([drink, drink, refill]), /Eau à l’arrivée.*1 L.*1 remplissage/);
  assert.match(html([refill, drink, refill]), /2 remplissages/);
  assert.doesNotMatch(html([drink]), /remplissage/);
  assert.match(waterProjection({ water:0, arrived:false, events:[] }), /Eau à l’arrêt.*0 L/);
});

test("comparing forecasts keeps the signs of time, water and reserve differences", () => {
  const saved = {seconds:3600, water:1, energy:70};
  assert.equal(compareForecast(saved), "");
  assert.match(compareForecast({seconds:3480,water:1.25,energy:64},saved), /-2 min.*[+]0,25 L.*-6 pts/);
});

test("starting reserves are selected for one race and leave the profile unchanged", () => {
  const athlete = { carbs: "low", carb_stock_g: 610 };
  const selected = (runner, choice) =>
    reserveControl(runner, choice).match(/data-do="reserve:([a-z]*)" aria-pressed="true"/)?.[1];
  assert.equal(reserveControl(null), "");
  assert.equal(selected({}), "normal");
  assert.equal(selected({ carbs: "low" }), "low");
  assert.equal(selected(athlete), "");
  assert.equal(selected(athlete, "high"), "high");
  assert.equal(selected(athlete), "");
  assert.deepEqual(athlete, { carbs: "low", carb_stock_g: 610 });
});

test("the departure warning identifies the actual stop, never an unrelated supply alert", () => {
  const events = [
    { kind: "warning", code: "sac-vide", text: "Sac vide" },
    { kind: "warning", code: "materiel-requis", text: "Piolet requis." },
    { kind: "warning", code: "deshydratation", text: "Soif" },
  ];
  const result = { arrived: false, distance: 6850, missing: ["piolet"], events };
  assert.deepEqual(forecastStop(result), { text: "Piolet requis.", fix: "gear:piolet" });
  assert.equal(forecastStop({ ...result, arrived: true }), null);
  assert.equal(forecastStop({ error: "Indisponible" }), null);
  assert.equal(forecastStop({ ...result, events: events.slice(0, 1) }).fix, null);
  assert.equal(forecastStop({ arrived: false, events: [] }).fix, null);
});

test("corrections lead to the relevant control and leave unknown reasons alone", () => {
  assert.equal(correctionFor("withdrawal", { withdrawal: "water" }), "water");
  assert.equal(correctionFor("withdrawal", { withdrawal: "energy" }), "food");
  assert.equal(correctionFor("withdrawal", { withdrawal: "exhaustion" }), "effort");
  assert.equal(correctionFor("withdrawal", {}), null);
  assert.equal(correctionFor("orage"), "weather");
  assert.equal(correctionFor("froid-sans-couche"), "layer");
  assert.equal(correctionFor("materiel-requis", { missing: ["crampons","piolet"] }), "gear:crampons");
  assert.equal(correctionFor("hors-mnt"), "route");
});

test("departure waits for the forecast, then prioritises a correction but keeps launch available", () => {
  const waiting = departureControls();
  assert.match(waiting.actions, /disabled/);
  const ready = departureControls({ arrived: true, events: [] });
  assert.match(ready.actions, /Démarrer/);
  assert.doesNotMatch(ready.actions, /disabled|quand même/);
  const stopped = departureControls({
    arrived: false, distance: 6400, missing: ["piolet"],
    events: [{ kind: "warning", code: "materiel-requis", text: "Piolet requis" }],
  });
  assert.match(stopped.verdict, /6,4 km.*Piolet requis/);
  assert.match(stopped.actions, /fix:gear:piolet.*rc-primary.*launch.*Simuler quand même/);
  const failed = departureControls({ error: "Tracé <invalide>" });
  assert.match(failed.verdict, /Tracé &lt;invalide&gt;/);
  assert.doesNotMatch(failed.actions, /disabled|fix:/);
});
