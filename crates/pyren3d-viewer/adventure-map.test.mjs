import test from "node:test";
import assert from "node:assert/strict";
import { renderBook, replay } from "./adventure-carnet.js";

const track = {
  start: "a", arrivals: { b: 42 }, points: [[0,0,0],[1000,0,60]], cells: [1],
  distance_m: 100, ascent_m: 5, end_s: 1710000000,
};
const state = {
  p: [0,0], status: { room: "a", watch: true },
  grid: { width: 10, height: 10 }, track: { points: [], cells: [] }, tracks: [track],
  journey: { stamps: [], animals: [{name:"Isard", at: 100}], rewards: { tiers: [] } },
  places: [{id:"a", name:"Refuge", kind:"refuge"}, {id:"b", name:"Col", kind:"col"}],
  history: [{ distanceM: 100, ascentM: 5, earned: 12, elapsedS: 90 }],
};

test("La carte du refuge annonce la sortie et conserve la recherche sans carte 2D", () => {
  const html = renderBook("map", state);
  assert.match(html, /Sortir et voir la carte/);
  assert.match(html, /Rechercher un lieu/);
  assert.doesNotMatch(html, /canvas|Mes explorations/);
});

test("Les sorties récentes passent en tête sans inverser les identifiants de trace", () => {
  const html = renderBook("outings", {...state, tracks:[track, {...track, distance_m: 300}]});
  assert.ok(html.indexOf('data-id="1"') < html.indexOf('data-id="0"'));
  assert.match(html, /Refuge → Col/);
  assert.match(html, /01:30/);
  assert.equal(html.match(/12 gouttes/g).length, 1);
  assert.match(html, /Sortir et refaire/);
});

test("Le GPS et la proximité de l’une des deux extrémités conditionnent le départ", () => {
  for (const x of [35,65]) assert.match(replay({...state,p:[x,0]},track,"0"), /data-av="follow"/);
  assert.match(replay({...state,p:[36,0]},track,"0"), /35 m/);
  assert.match(replay({...state,status:{}},track,"0"), /GPS/);
  assert.equal(replay(state,{points:[]}, "0"), "");
});

test("Le passeport rassemble les secteurs parcourus et les observations", () => {
  const html = renderBook("passport", state);
  assert.match(html, /Territoire.*1 %/s);
  assert.match(html, /Faune.*1 \/ 7.*Isard/s);
});
