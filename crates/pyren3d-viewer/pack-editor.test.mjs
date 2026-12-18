import test from "node:test";
import assert from "node:assert/strict";
import { changePack } from "./pack-editor.js";
import { totals } from "./course.js";

test("the editor adjusts water without mutating catalogue entries or other stock", () => {
  const water = { quantite: 1, contenance_l: 0.5, plein_au_depart: true, masse_vide_g: 40 };
  const draft = { catalog: [{ id: "flask", water }], gear: {},
    bag: { articles: [], vetements: [{ masse_g: 100 }], contenants: [] } };
  assert.ok(changePack(draft, "water", "add", "flask"));
  assert.ok(changePack(draft, "water", "more", 0));
  assert.equal(water.quantite, 1);
  assert.equal(totals(draft).litres, 1);
  assert.equal(totals(draft).kg, 1.18);
  changePack(draft, "water", "less", 0);
  changePack(draft, "water", "less", 0);
  assert.equal(totals(draft).kg, 0.1);
  assert.deepEqual(draft.bag.contenants, []);
});

test("stock limits match the simulation, including clothing without quantities", () => {
  const draft = { catalog: [{ id: "shell", layer: { nom: "Veste" } }],
    bag: { contenants: [{ quantite: 9 }], articles: [{ quantite: 99 }], vetements: Array(12).fill({}) } };
  assert.equal(changePack(draft, "water", "more", 0), false);
  assert.equal(changePack(draft, "food", "more", 0), false);
  assert.equal(changePack(draft, "layer", "add", "shell"), false);
  assert.ok(changePack(draft, "layer", "less", 0));
  assert.ok(changePack(draft, "layer", "add", "shell"));
  assert.equal(draft.bag.vetements.at(-1).nom, "Veste");
});
