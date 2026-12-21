import test from "node:test";
import assert from "node:assert/strict";
import { advanceFeed, feedLabel } from "./adventure-feed.js";

const effort = { kind: "effort", name: "Effort", amount: 1 };

test("les gains d’effort voisins se cumulent sans doubler une découverte", () => {
  const rows = [];
  advanceFeed(rows, 0, effort);
  advanceFeed(rows, 500, { kind: "place", name: "Hospice de France", amount: 30 });
  advanceFeed(rows, 900, effort);
  assert.deepEqual(rows.map(r => [r.kind, r.amount]), [["effort", 2], ["place", 30]]);
  assert.match(feedLabel(rows[1]), /Hospice de France.*30 gouttes/);
  advanceFeed(rows, 7000);
  assert.equal(rows.length, 0);
  advanceFeed(rows, 8000, effort);
  assert.match(feedLabel(rows[0]), /1 goutte$/);
});

test("une arrivée groupée conserve les rencontres et succès sans dépasser trois lignes visibles", () => {
  const rows = [];
  for (const [kind, name, amount] of [
    ["place", "Portillon", 30], ["badge", "Premier refuge", 0],
    ["animal", "Isard", 20], ["animal", "Marmotte", 0],
  ]) advanceFeed(rows, 0, { kind, name, amount });
  assert.equal(rows.filter(r => Number.isFinite(r.until)).length, 3);
  assert.match(feedLabel(rows[1]), /Succès.*Premier refuge/);
  assert.match(feedLabel(rows[2]), /Isard.*20 gouttes/);
  advanceFeed(rows, 6000);
  assert.equal(rows.length, 1);
  assert.match(feedLabel(rows[0]), /Marmotte/);
  assert.doesNotMatch(feedLabel(rows[0]), /goutte/);
  advanceFeed(rows, 12000);
  assert.equal(rows.length, 0);
});
