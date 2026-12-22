import test from "node:test";
import assert from "node:assert/strict";
import { journalMission } from "./adventure-carnet.js";
import { preparation } from "./adventure-expeditions.js";

test("Le carnet suit la marche puis propose la porte même si le guidage finit", () => {
  const walk = { walkName: "Hospice", walkRemaining: 42 };
  const status = { goal: { name: "Hospice" } };
  assert.match(journalMission(status), /Rejoindre Hospice/);
  assert.match(journalMission(status, walk), /Hospice · 42 m/);
  status.door = { ready: true };
  assert.match(journalMission(status, walk), /Entrer au refuge/);
  assert.match(journalMission({ ...status, incident: {} }, walk), /Décision en attente/);
});

test("Les besoins ciblent le remplissage avant la boutique et disparaissent une fois couverts", () => {
  const plan = { waterMl: 100, needMl: 400, carbsG: 15, needG: 60 };
  const pack = { items: [] };
  assert.match(preparation(plan, pack).water, /data-id="water"/);
  pack.items.push({ kind: "bottle", qty: 1, capacityMl: 500, waterMl: 100 });
  assert.match(preparation(plan, pack).water, /Remplir mes flasques/);
  assert.match(preparation(plan, pack).food, /data-id="food"/);
  assert.deepEqual(preparation({ ...plan, waterMl: 500, carbsG: 60 }, pack), {});
});
