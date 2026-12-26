import assert from "node:assert/strict";
import test from "node:test";
import { kitFields } from "./race-catalog.js";
import { raceFlasks, raceFood, raceLayer } from "./race-props.js";

test("les petites gourdes du dossard occupent les poches avant, les réservoirs restent dans le sac", () => {
  const reservoir = { id: "hydrapak-contour-2l", qty: 1 };
  assert.equal(raceFlasks(kitFields([reservoir])), 0);
  const plan = kitFields([
    reservoir,
    { id: "quechua-ecozen-100-800", qty: 1 },
    { id: "salomon-soft-flask-500-42", qty: 2 },
    { id: "maurten-gel-100", qty: 1 },
  ]);
  assert.equal(plan.flasks, 4);
  assert.equal(raceFlasks(plan), 3);
  assert.equal(raceFlasks({ flasks: 1 }), 1);
});

test("les reçus de nourriture distinguent la forme du produit et la banane du ravito", () => {
  const plan = kitFields([
    { id: "clif-bar-chocolate-chip", qty: 2 },
    { id: "decathlon-pate-amande-banane", qty: 1 },
    { id: "baouw-puree-energetique-mangue-passion-gingembre", qty: 1 },
    { id: "maurten-gel-100", qty: 1 },
  ]);
  assert.equal(raceFood(plan, "Clif Bar"), "bar");
  assert.equal(raceFood(plan, "Decathlon Pâte d’amande banane"), "bar");
  assert.equal(raceFood(plan, "Banane"), "banana");
  assert.equal(raceFood(plan, "Baouw Purée énergétique bio"), "puree");
  assert.equal(raceFood(plan, "Maurten Gel 100"), "eat");
  assert.equal(raceFood(plan, "Decathlon Pâte de fruits poire"), "eat");
  assert.equal(raceFood({}, "Barre"), "bar");
  assert.equal(raceFood({}, "Compote"), "puree");
});

test("seule la couche externe du dossard ou la veste historique déclenche ce geste", () => {
  const plan = kitFields([
    { id: "patagonia-houdini-homme", qty: 1 },
    { id: "patagonia-nano-puff-jacket-homme", qty: 1 },
  ]);
  assert.equal(raceLayer(plan, "Patagonia Houdini Jacket"), "jacket");
  assert.equal(raceLayer(plan, "Patagonia Nano Puff Jacket"), undefined);
  assert.equal(raceLayer(plan, "Arc'teryx Beta SL Jacket"), undefined);
  assert.equal(raceLayer({}, "Veste"), "jacket");
  assert.equal(raceLayer({}, "Polaire"), undefined);
});
