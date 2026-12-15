import test from "node:test";
import assert from "node:assert/strict";
import { totals, matches } from "./course.js";
import { distances } from "./course-map.js";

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
