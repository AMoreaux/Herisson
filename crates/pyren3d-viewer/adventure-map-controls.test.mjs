import test from "node:test";
import assert from "node:assert/strict";
import { mapScale } from "./adventure-navigation.js";
import { mapPlace, mapPlayer, wallPlan } from "./adventure.js";

test("Échelle de la carte au centre de la vue", () => {
  assert.equal(mapScale(null), null);
  assert.equal(mapScale(0), null);
  assert.deepEqual(mapScale(0.6), { width: 83, text: "50 m" });
  assert.deepEqual(mapScale(12), { width: 83, text: "1 km" });
});

test("Fiche de lieu sans GPS puis avec un trajet calculé", () => {
  const place = { kind: "refuge", name: "Aran <test>", guarded: true, distance: 45, alt: 1450 };
  const direct = mapPlace(place);
  assert.match(direct, /Aran &lt;test&gt;/);
  assert.match(direct, /45 m à vol d’oiseau/);
  assert.doesNotMatch(direct, /D\+|Repas/);
  const route = mapPlace({ ...place, meal: true }, { metres: 90, seconds: 40, up: 14 });
  assert.match(route, /90 m · D\+ 14 m/);
  assert.match(route, /Repas/);
  assert.doesNotMatch(route, /vol d’oiseau/);
});

test("La fiche à la porte du refuge propose d’entrer sans lancer de trajet", () => {
  const html = mapPlace({ kind: "refuge", guarded: true, name: "Hospice" }, null, true);
  assert.match(html, /Entrer au refuge/);
  assert.doesNotMatch(html, /Rejoindre|vol d’oiseau/);
});

test("la carte propose de rejoindre un joueur sans interpréter son nom comme du HTML", () => {
  const html = mapPlayer({ name: "Vic <test>", distance: 94 });
  assert.match(html, /Vic &lt;test&gt;/);
  assert.match(html, /94.*à vol d’oiseau/);
  assert.match(html, /30 m.*automatiquement/);
  assert.match(html, />Rejoindre</);
  assert.doesNotMatch(html, /<test>|Suivre/);
});

test("la carte donne l’altitude du pilote sans proposer de le rejoindre à pied", () => {
  const html = mapPlayer({ name: "Vic <test>", distance: 94, altitude: 2683.6 });
  assert.match(html, /Vic &lt;test&gt;/);
  assert.match(html, /Parapente à 2684 m/);
  assert.doesNotMatch(html, /av-pin-go|<test>/);
});

test("La préparation affiche le matériel et réserve les deux trajets au GPS", () => {
  const plan = { length: 31, gain: 23, seconds: 650, equipped: false, closure: "<gel>" };
  assert.doesNotMatch(wallPlan(plan, false), /button|<gel>/);
  const html = wallPlan(plan, true);
  assert.match(html, /équipement/);
  assert.match(html, /&lt;gel&gt;/);
  assert.match(html, /data-path="approach"/);
  assert.match(html, /data-path="bypass"/);
  assert.equal(wallPlan(null, true), "");
});
