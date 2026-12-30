import test from "node:test";
import assert from "node:assert/strict";
import { activityProfile, journalHighlights, journalMission, renderBook, suggestChallenge } from "./adventure-carnet.js";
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

test("La suggestion attend le premier refuge et cède la place à toute mission en cours", () => {
  const state = { status: {}, journey: { achievements: [] } };
  assert.equal(suggestChallenge(state), null);
  state.journey.achievements.push("Premier refuge");
  assert.match(renderBook("book", state), /Défi suggéré.*1 km.*data-av="feats"/s);
  for (const key of ["goal", "traverse", "incident", "distress", "quest", "rest", "camp"])
    assert.equal(suggestChallenge(state, { [key]: true }), null);
  assert.equal(suggestChallenge({ ...state, ambition: { name: "Aneto" } }), null);
  for (const change of [{ pendingReturn: 50 }, { pin: "isard" }])
    assert.equal(suggestChallenge({ ...state, journey: { ...state.journey, ...change } }), null);
});

test("Une seule suggestion dans le Carnet selon l’observation, la lumière et la progression", () => {
  const journey = { achievements: ["Premier refuge", "1 km"], rewards: { isard: 30 }, animals: [] };
  const state = { status: { room: "refuge" }, journey };
  const room = renderBook("book", state);
  assert.equal(room.match(/Observer un isard/g).length, 1);
  assert.match(room, /Défi suggéré.*éboulis.*data-av="pin" data-id="isard"/s);
  state.status = { climbed: 1030, light: 0.1 };
  assert.match(renderBook("book", state), /Observer un isard.*data-av="animals"/s);
  state.status.light = 1;
  const day = renderBook("book", state);
  assert.equal(day.match(/data-ascent-left/g).length, 1);
  assert.match(day, /Défi suggéré.*Cumuler.*470 m D\+.*data-av="pack"/s);
  journey.ascentPaid = true;
  journey.achievements.push("3 km", "500 m D+");
  const summit = renderBook("book", state);
  assert.match(summit, /Défi suggéré.*Premier sommet.*data-av="summit"/s);
  assert.equal(summit.match(/Choisir mon sommet/g).length, 1);
  journey.achievements.push("Premier sommet");
  journey.animals.push({ id: "isard" });
  journey.skills = [
    { name: "Montée", value: 470, next: 500, unit: "m", rank: 1, active: 1 },
    { name: "Descente", value: 300, next: 500, unit: "m", rank: 1, active: 1 },
    { name: "Altitude", value: 599, next: 600, unit: "min", rank: 1, active: 1 },
    { name: "Pente", value: 2499, next: 2500, unit: "m", rank: 2, active: 1 },
  ];
  assert.match(renderBook("book", state), /Montée · rang 2.*500 m.*data-av="athlete"/s);
  journey.skills = [{ name: "Montée", value: 40000, next: null, unit: "m", rank: 5, active: 5 }];
  assert.equal(suggestChallenge(state), null);
});

test("Les temps forts donnent accès aux aptitudes et aux rencontres sans exhiber de profil", () => {
  const html = journalHighlights({}, [{ title: "Rang actif", kind: "skill", name: "Montée" },
    { title: "Rencontre", kind: "meeting", name: "Sur le sentier" }]);
  assert.match(html, /Montée.*data-av="athlete".*Sur le sentier.*data-av="people"/s);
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

test("Au refuge, le Journal permet de terminer une sortie en cours ou en pause puis montre son bilan", () => {
  const recording = { meters: 1140, up: 14, down: 14, seconds: 750, profile: [[0, 1300], [1140, 1300]] };
  const state = {
    status: { room: "refuge:way/63820853" }, journey: { pin: "isard" },
    recordings: [{ ...recording, meters: 240, at: 100, end: "Nuit" }],
  };
  const show = () => renderBook("outings", state);
  assert.doesNotMatch(show(), /data-av="finish-outing"/);
  for (const paused of [false, true]) {
    state.status.recording = { ...recording, paused };
    const html = show();
    assert.match(html, paused ? /Sortie en pause/ : /Sortie en cours/);
    assert.match(html, /data-av="finish-outing"[^>]*>Terminer et voir le bilan/);
  }
  state.status.recording = null;
  state.recordings.push({ ...recording, at: 200, end: "Terminée" });
  const html = show();
  assert.doesNotMatch(html, /data-av="finish-outing"/);
  assert.match(html, /data-id="0" aria-pressed="true".*Sortie · Terminée.*12:30 · 1,14 km.*Sortie · Nuit/s);
});

test("Les passages en paroi restent distincts des sorties et des traces GPS", () => {
  const state = { status: {}, journey: {}, recordings: [], history: [], tracks: [], places: [] };
  const show = () => renderBook("outings", state);
  assert.doesNotMatch(show(), /av-climb-log/);
  const passage = { route: "Le Pilier roux", at: 100, seconds: 123, relays: 1, relayS: 15,
    stoppedS: 3, climbM: 16.2, downclimbM: 0, rappelM: 16.2, outcome: "returned" };
  state.climbs = [passage];
  assert.doesNotMatch(show(), /data-reader|<details|<summary/);
  state.climbs.push({ ...passage, at: 90, route: "<script>", partial: true, outcome: "interrupted" });
  const html = show();
  assert.match(html, /Escalade · 2 passages/);
  assert.match(html, /data-reader aria-label="Passage en paroi"/);
  assert.match(html, /<option value="90">&lt;script&gt;/);
  assert.doesNotMatch(html, /<details|<summary/);
  assert.match(html, /Le Pilier roux · Demi-tour/);
  assert.match(html, /En mouvement.*01:45/);
  assert.match(html, /Temps au relais.*00:15/);
  assert.match(html, /Rappel.*16,2 m/);
  assert.match(html, /Passage interrompu/);
  assert.match(html, /Mesures partielles/);
  assert.doesNotMatch(html, /Désescalade|<script>|data-av="entry"/);
});

test("une seule quête principale, même avec un sommet personnel et un défi", () => {
  const state = { status: { climbed: 620.9 }, ambition: { name: "Aneto" }, journey: { pin: "dplus1500" } };
  const page = renderBook("book", state);
  assert.equal(page.match(/Quête principale/g).length, 1);
  assert.match(page, /Quête principale.*Cumuler.*Encore 880 m D\+.*Mon sommet.*Aneto/s);
  assert.match(page, /nuit au refuge ou au bivouac.*à zéro.*secours.*sieste/);
  state.journey.pin = "";
  assert.match(renderBook("book", state), /Quête principale.*Aneto.*Défis secondaires.*880 m D\+/s);
});

test("découvertes par date et ouverture sur le bon tampon du passeport", () => {
  const stamps = ["refuge","col","sommet","lac"].map((kind,i) =>
    ({ id: kind, kind, name: kind + " <lieu>", at: i + 1, visits: 1, reward: 25, rarity: "Rare" }));
  const state = { status: {}, journey: { stamps, rewards: { tiers: [] } }, tracks: [], places: stamps,
    moments: [{ name: "<Crampons>", title: "Débloqué", at: 800 }] };
  const page = renderBook("outings", state);
  assert.match(page, /data-id="lac".*data-id="sommet".*data-id="col".*Débloqué.*&lt;Crampons&gt;/s);
  assert.doesNotMatch(page, /data-id="refuge"|<lieu>|<Crampons>/);
  state.discovery = "lac";
  assert.match(renderBook("passport", state), /<option value="lac" selected>.*data-family="lac">/s);
});
