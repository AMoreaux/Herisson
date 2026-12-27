import test from "node:test";
import assert from "node:assert/strict";
import { departureOutfit } from "./adventure-inventory.js";
import { renderBook } from "./adventure-carnet.js";

const worn = kind => ({ kind, id: kind, slot: "worn", qty: 1 });
const stored = kind => ({ kind, id: kind, slot: "reserve", qty: 0, reserve: 1 });

test("Au refuge, prévoir les pièces manquantes sans déplacer les autres objets", () => {
  const items = [worn("shorts"), stored("shoes"), stored("top"),
    { ...worn("jacket"), slot: "bag" }, { ...worn("bottle"), slot: "hand" }];
  const result = departureOutfit(items);
  assert.deepEqual(result.missing, ["chaussures", "haut"]);
  assert.deepEqual(result.add.map(i => i.id), ["shoes", "jacket"]);
  assert.equal(items[1].slot, "reserve");
  assert.deepEqual(departureOutfit([worn("shoes"), worn("shorts"), worn("jacket")]).missing, []);
  assert.deepEqual(departureOutfit([worn("shoes"), worn("shorts"), worn("middle")]).missing, []);
  assert.equal(departureOutfit([worn("top")]).add.length, 0);
});

test("Une tenue complète après retrait des provisions ne promet plus le kit de départ", () => {
  const items = ["shoes", "shorts", "top", "bag", "jacket", "lamp"].map(worn);
  const bottle = { ...worn("bottle"), slot: "pocket" };
  assert.equal(departureOutfit([...items, bottle, stored("food")]).ready, false);
  assert.equal(departureOutfit([...items, bottle, { ...worn("food"), slot: "bag" }]).ready, true);
});

test("Le bilan et le journal distinguent effort actif, durée totale et récupération seule", () => {
  const show = (view, extra) => {
    const last = { at: 100, distanceM: 0, ascentM: 0, elapsedS: 313, activeS: 70, ...extra };
    return renderBook(view, { status: {}, journey: { last }, history: [last] });
  };
  for (const view of ["report", "outings"]) {
    assert.match(show(view, {}), /Effort actif.*01:10.*Temps écoulé.*05:13/s);
    const rest = show(view, { activeS: 0, restOnly: true });
    assert.match(rest, /Repos au refuge/);
    assert.doesNotMatch(rest, /Effort actif|Gagné|Charge portée/);
    assert.doesNotMatch(show(view, { activeS: undefined }), /Effort actif/);
  }
  const empty = { at: 100, end: "Nuit", meters: 0, seconds: 18, profile: [[0, 1400]] };
  const log = renderBook("outings", {
    status: {}, journey: {}, history: [{ at: 100, restOnly: true }],
    recordings: [empty, { ...empty, end: "Terminée" }],
  });
  assert.doesNotMatch(log, /Sortie · Nuit/);
  assert.match(log, /Sortie · Terminée/);
});
