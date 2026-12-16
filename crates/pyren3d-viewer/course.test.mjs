import test from "node:test";
import assert from "node:assert/strict";
import { totals, matches, steepMismatch, courseAdjustments } from "./course.js";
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
