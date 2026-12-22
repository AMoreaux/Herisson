import test from "node:test";
import assert from "node:assert/strict";
import { advanceFeed, feedLabel, highlight } from "./adventure-feed.js";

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

test("celebrate each rank and announce sponsorship only at the threshold", () => {
  const badge = count => highlight({ kind: "badge", name: "Premier lac", count, target: 30 });
  assert.match(badge(29)[2], /29 \/ 30/);
  assert.match(badge(30).join(" "), /Guide.*Premier lac.*Hérisson.*illimitées/);
  assert.equal(badge(31)[0], "Succès débloqué");
  assert.equal(highlight({ kind: "skill", name: "Montée · 3" })[1], "Montée · 3");
  assert.match(highlight({ kind: "rank", name: "Montée · 3" })[2], /sommeil/);
  assert.equal(highlight(effort), null);
});

test("promotions and returns distinguish promised and received rewards", () => {
  const title = highlight({ kind: "badge", name: "3 km", count: 3, target: 30, promotion: "Randonneur" });
  assert.deepEqual(title, ["Nouveau statut · 3 succès", "Randonneur", "3 km"]);
  assert.match(highlight({ kind: "descent", amount: 47 })[2], /47 gouttes.*sans secours/);
  assert.match(highlight({ kind: "homecoming", amount: 47 })[2], /47 gouttes de prime/);
});
