import test from "node:test";
import assert from "node:assert/strict";
import { floorPlan } from "./refuge-path.js";

const room = [-6, -4, 6, 4];
const table = [-2, -1, 2, 1];

test("Le sol et les bords des meubles sont accessibles, leur intérieur et le dehors sont exclus", () => {
  const { free, route } = floorPlan(room, [table]);
  for (const point of [[-6, -4], [6, 4], [2, 0], [1, -1], [2, 1]]) assert.ok(free(point));
  for (const point of [[6.1, 0], [0, -5], [0, 0], [-1.99, 0.99]]) {
    assert.ok(!free(point));
    assert.deepEqual(route([-4, 0], point), []);
  }
});

test("Trajet direct le long d’un bord, en frôlant un coin ou déjà arrivé", () => {
  const { route } = floorPlan(room, [table]);
  assert.deepEqual(route([-2, -3], [-2, 3]), [[-2, 3]]);
  assert.deepEqual(route([-3, 0], [0, 3]), [[0, 3]]);
  assert.deepEqual(route([2, 0], [2, 0]), [[2, 0]]);
});

test("Le trajet contourne la table par le côté le plus court, dans les deux sens", () => {
  const { route } = floorPlan(room, [table]);
  const start = [-3, 0.8], end = [3, -0.1];
  assert.deepEqual(route(start, end), [[-2, 1], [2, 1], end]);
  assert.deepEqual(route(end, start), [[2, 1], [-2, 1], start]);
});

test("Les meubles qui se chevauchent et débordent des murs ne créent pas de raccourci", () => {
  const { route } = floorPlan(room, [[-3, -5, 0, 1], [-1, -2, 2, 2], [3, -1, 4, 5]]);
  const end = [5, 0];
  assert.deepEqual(route([-4, 0], end), [[-3, 1], [-1, 2], [2, 2], [3, -1], [4, -1], end]);
  const blocked = floorPlan(room, [[-1, -5, 1, 0], [0, -1, 2, 5]]);
  assert.deepEqual(blocked.route([-3, 0], [3, 0]), []);
});

test("La marche manuelle glisse sur les murs et les meubles et repart sans rester coincée", () => {
  const { move } = floorPlan(room, [table]);
  assert.deepEqual(move([5.95, -2], [0.1, 0.1]), [6, -1.9]);
  assert.deepEqual(move([6, -4], [0.1, -0.1]), [6, -4]);
  assert.deepEqual(move([-2.05, 0], [0.1, 0.1]), [-2, 0.1]);
  assert.deepEqual(move([-2, 0], [0.1, 0.1]), [-2, 0.1]);
  assert.deepEqual(move([-2, 0], [-0.1, 0.1]), [-2.1, 0.1]);
  assert.deepEqual(move([2, 1], [0, 0]), [2, 1]);
  assert.deepEqual(move([2, 1], [-0.1, 0]), [1.9, 1]);
});

test("Un pas reste devant le premier obstacle même si son extrémité serait libre", () => {
  const { move } = floorPlan(room, [[0.08, -1, 0.1, 1], [0.03, -1, 0.04, 1]]);
  assert.deepEqual(move([0, 0], [0.15, 0]), [0.03, 0]);
  assert.deepEqual(move([0.15, 0], [-0.15, 0]), [0.1, 0]);
  const corner = floorPlan(room, [[0.04, 0.03, 0.06, 0.07], [0, 0.08, 0.1, 0.1]]);
  assert.deepEqual(corner.move([0, 0], [0.12, 0.12]), [0.04, 0.08]);
});
