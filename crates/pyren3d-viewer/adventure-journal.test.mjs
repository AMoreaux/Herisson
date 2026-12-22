import test from "node:test";
import assert from "node:assert/strict";
import { activityProfile, journalMission, renderBook } from "./adventure-carnet.js";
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

test("Historique manuel, anciennes sorties et traces de navigation restent distincts", () => {
  const state = {
    places: [], history: [], status: {}, recordings: [],
    track: { points: [[0,0],[1,1]] },
    tracks: [{ distance_m: 450, points: [] }, { internal: true, distance_m: 900, points: [] }],
  };
  const show = () => renderBook("outings", state);
  assert.match(show(), /450 m/);
  assert.doesNotMatch(show(), /900 m|En cours/);
  const profile = [[0, 1000], [30, 1040], [100, 1020]];
  assert.equal(activityProfile(profile), "0,32 60,2 200,17");
  assert.equal(activityProfile([]), "");
  state.recordings.push({ at: 100, end: "Nuit", meters: 100, up: 40, down: 20, seconds: 62, profile });
  assert.match(show(), /Nuit.*01:02 · 100 m · D\+ 40 m · D− 20 m/s);
});
