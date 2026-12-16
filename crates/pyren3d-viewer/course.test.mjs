import test from "node:test";
import assert from "node:assert/strict";
import { compareForecast, completePack, filterPanel, totals, matches, steepMismatch, courseAdjustments } from "./course.js";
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

test("local intensity profile uses five nearest routes and rejects unrelated terrain", async () => {
  const { intensityHistory, intensityHint } = await import("./course.js");
  const routes = [35, 67, 45, 59, 71].map((level) => [12, 640, 1300, level]);
  const rows = intensityHistory({format:"pyrenees-intensity-1", routes:[...routes, [2,0,10,25]]});
  assert.deepEqual(intensityHint(rows,{m:12000,up:640},1300), {level:59,dispersed:true});
  assert.equal(intensityHint(rows,{m:3000,up:0},30), null);
  for (const bad of [null, [], [12,640,1300,200], [12,640,null,41], [12,640,1300,"45"]])
    assert.throws(() => intensityHistory({format:"pyrenees-intensity-1",routes:[...routes,bad]}));
  assert.throws(() => intensityHistory({routes}));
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

test("the route filter panel restores combined criteria after a redraw", () => {
  const html = filterPanel({ grade:"T3", min:30, water:true, targets:["col"] },true);
  assert.match(html,/value="T3" selected/);
  assert.match(html,/filter:min" value="30"/);
  assert.match(html,/filter:water" checked/);
  assert.match(html,/target:col" checked/);
  assert.doesNotMatch(html,/target:lac" checked/);
});

test("comparing forecasts keeps the signs of time, water and reserve differences", () => {
  const saved = {seconds:3600, water:1, energy:70};
  assert.equal(compareForecast(saved), "");
  assert.match(compareForecast({seconds:3480,water:1.25,energy:64},saved), /-2 min.*[+]0,25 L.*-6 pts/);
});
