import test from "node:test";
import assert from "node:assert/strict";
import { expeditionLayers } from "./adventure-exploration.js";

const state = {
  grid: { origin: [-50, 25], width: 10, height: 5, step: 100, sectors: { lynx: 11 } },
  tracks: [{ cells: [11,12], points: [[20,40,0],[150,-10,5]] }],
  track: { cells: [11], points: [[20,40,0],[250,60,8]] },
  places: [{ kind: "sommet" }, { id: "hut", xy: [2,4], kind: "refuge", visited: true },
    { id: "peak", xy: [4,8], kind: "sommet", visited: false }],
  sources: [{ id: "source", xy: [7,5], kind: "eau" }],
  terrain: { trails: [[2,4,8,2]] },
};

test("Les calques ignorent les silhouettes et les catégories masquées", () => {
  const { places, layers } = expeditionLayers(state, new Set(["peaks","water","trails"]), "");
  assert.deepEqual(places.map(p => p.id), ["peak","source"]);
  assert.deepEqual(layers.trails, [[[2,4],[8,2]]]);
  assert.equal(layers.heat, undefined);
  assert.deepEqual(layers.live, []);
});

test("Une expédition cadre sa propre trace en mètres et conserve le parcours du jour", () => {
  const dailyRoute = { points: [[1,2],[3,4]] };
  const enabled = new Set(["paths","heat"]);
  const { bounds, layers } = expeditionLayers({ ...state, dailyRoute }, enabled, "0");
  assert.deepEqual(bounds, [2,-1,15,4]);
  assert.deepEqual(layers.past, [[[2,4],[15,-1]]]);
  assert.deepEqual(layers.daily, [dailyRoute.points]);
  assert.deepEqual(layers.hot, []);
  const live = expeditionLayers(state, enabled, "live");
  assert.deepEqual(live.bounds, [2,4,25,6]);
  assert.equal(live.layers.past, undefined);
});

test("La fréquentation distingue les secteurs revisités et la faune reste approximative", () => {
  const { layers } = expeditionLayers(state, new Set(["heat","fauna"]), "");
  assert.deepEqual(layers.hot[0], [[50,125],[150,125],[150,225],[50,225]]);
  assert.equal(layers.heat.length, 1);
  assert.deepEqual(layers.fauna[0][0], [-150,-75]);
  assert.deepEqual(layers.fauna[0][2], [350,425]);
});

test("Le parapente sépare les traces de marche sans tracer de raccourci sur la carte", () => {
  const track = { ...state.track, before_flights: [[[900,120,0],[1500,300,5]]] };
  const { layers, bounds } = expeditionLayers({ ...state, track }, new Set(["paths"]), "live");
  assert.deepEqual(layers.live, [[[90,12],[150,30]], [[2,4],[25,6]]]);
  assert.deepEqual(bounds, [2,4,150,30]);
});
