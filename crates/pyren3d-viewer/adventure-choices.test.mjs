import test from "node:test";
import assert from "node:assert/strict";
import { comparison, renderBook, routePreview } from "./adventure-carnet.js";
import { itinerary } from "./adventure-inventory.js";
import { effortPreview } from "./adventure-guide.js";

test("L’aperçu d’effort est réservé à l’Aventure et ne promet ni arrêt ni vitesse garantie", () => {
  const s = { adventure: true, intensity: 65 };
  assert.match(effortPreview(s, 85), /fatigue/);
  assert.match(effortPreview(s, 45), /réserves/);
  assert.match(effortPreview(s, 0), /Marche douce/);
  assert.doesNotMatch(effortPreview({ ...s, swimming: true }, 0), /Marche/);
  assert.equal(effortPreview(s, 65), "");
  assert.equal(effortPreview({ ...s, adventure: false }, 85), "");
});

const report = { at: 100, distanceM: 250, ascentM: 10, assisted: true, cause: "déficit hydrique persistant" };
const journal = last => ({ status: {}, journey: { last }, history: [last] });

test("Le bilan de secours donne la même cause et la même action à l’arrivée et dans le journal", () => {
  for (const view of ["report", "outings"]) {
    const show = patch => renderBook(view, journal({ ...report, ...patch }));
    assert.match(show({}), /déficit hydrique persistant.*Remplis.*data-av="pack"[^>]*>Vérifier mes flasques/s);
    assert.match(show({ died: true, assisted: false, cause: "hypothermie sévère" }), /hypothermie sévère.*coupe-vent.*data-av="pack"/s);
    assert.match(show({ cause: "chute" }), /chute.*data-av="passages"/s);
    const unknown = show({ cause: "<cause>", waterDeficitL: 2 });
    assert.doesNotMatch(unknown, /<cause>|Vérifier mes flasques/);
    assert.match(unknown, /&lt;cause&gt;.*Avant de repartir/s);
    assert.doesNotMatch(show({ assisted: false, cause: "Sommeil au refuge" }), /Avant de repartir/);
  }
});

test("Un incident résolu reste un imprévu, jamais la cause supposée du secours", () => {
  const incidents = [{ at: 42, title: "Ampoule", choice: "Ralentir", reason: "Frottements" }];
  const normal = renderBook("report", journal({ ...report, cause: "Sommeil au refuge", assisted: false, incidents }));
  assert.match(normal, /Ampoule.*pansement.*data-av="pack"/s);
  assert.match(normal, /Ralentir.*Frottements/s);
  const rescued = renderBook("report", journal({ ...report, cause: "Secours demandé", incidents }));
  assert.doesNotMatch(rescued, /pansement/);
  assert.match(rescued, /Secours demandé.*Avant de repartir/s);
});

test("Le profil d’une sortie secourue renvoie uniquement à son bilan si la correspondance est unique", () => {
  const state = { ...journal(report), recordings: [{ at: 100, end: "Secours", profile: [], meters: 10, seconds: 2 }] };
  assert.match(renderBook("outings", state), /data-av="entry" data-id="1"[^>]*>Voir le bilan de secours/);
  state.history.push(report);
  assert.doesNotMatch(renderBook("outings", state), /Voir le bilan de secours/);
});

test("Une traversée interrompue garde les étapes et annonce le classement avant la reprise", () => {
  const saved = { names: ["Lac"], elapsed: null, plan: { traverse: true, ids: ["a"], completed: 0, comparisons: [{ planned: { metres: 100 } }] } };
  const s = { stages: { places: [], saved }, status: {} };
  assert.match(itinerary(s), /Hors classement · Secours.*étape 1.*sans chrono.*Guider vers l’étape 1/s);
  saved.elapsed = 45;
  assert.doesNotMatch(itinerary(s), /sans chrono/);
});

test("Le secours distingue l’expédition suivie, la porte voisine et la traversée", () => {
  const s = {
    status: { objective: { id: "lake", name: "Lac <test>" }, traverse: { next: "Hut" } },
    journey: { destination: { name: "Refuge" }, pin: "lake" },
  };
  assert.match(renderBook("rescue", s), /fin de l’expédition.*Lac &lt;test&gt;.*hors classement.*Confirmer/s);
  s.journey.pin = "isard";
  assert.doesNotMatch(renderBook("rescue", s), /fin de l’expédition/);
  const recap = renderBook("report", { ...journal(report), interruptedObjective: "Lac <test>" });
  assert.match(recap, /Expédition interrompue.*Lac &lt;test&gt;.*data-av="board".*Choisir une expédition/s);
});

test("La prévision de marche compare l’arrivée à la lumière du jour, même sans GPS au refuge", () => {
  const route = { seconds: 450, metres: 800, up: 15, access: { minimum: 1 } };
  const state = {
    here: { guarded: true, id: "hut" }, offers: [{ name: "Lac", id: "lake", kind: "lac", prize: 12 }],
    status: { room: "hut", size: 1, gps: false }, journey: { rewards: {} }, pack: { light: 0, items: [] }, daylightS: 390,
  };
  const show = () => renderBook("advice", state, {}, () => route);
  assert.match(show(), /1 min de marche après la tombée de la nuit.*guidage au départ du refuge, même sans GPS.*frontale/s);
  state.daylightS = 570;
  assert.match(show(), /2 min de marge avant la nuit.*hors pauses/);
  assert.doesNotMatch(routePreview(route), /marge avant la nuit|tombée de la nuit/);
  assert.match(routePreview({ ...route, daylightS: 390 }), /1 min de marche après la tombée de la nuit/);
  assert.doesNotMatch(routePreview({ ...route, daylightS: 0 }), /marche après la tombée de la nuit/);
});

test("La comparaison signale le premier blocage ou la perte d’une protection avant les chiffres", () => {
  const change = { before: { rain: true }, after: { rain: false } };
  assert.match(comparison(change), /pluie.*Imperméable/s);
  assert.equal(comparison({ before: {}, after: {} }), "");
  const route = { metres: 250, up: 5, before: 30, after: 50, current: {}, planned: { firstBlock: { reason: "Piolet requis" } } };
  assert.match(comparison({ ...change, route }), /bloqué.*Piolet requis.*Imperméable/s);
});

test("Sur le terrain, la fiche annonce les conséquences des déplacements autorisés", () => {
  const item = { id: "lamp", name: "Frontale", kind: "lamp", qty: 1, slot: "worn", moves: [{ slot: "bag" }] };
  const state = { pack: { light: 1, items: [item], handsFree: 2 } };
  const show = () => renderBook("pack", state, { selected: item.id });
  assert.match(show(), /Ranger la frontale l’éteindra.*data-av="move"/s);
  state.pack.light = 0;
  assert.doesNotMatch(show(), /l’éteindra/);
  Object.assign(item, { kind: "poles", name: "Bâtons", slot: "bag", moves: [{ slot: "hand" }] });
  assert.match(show(), /deux mains.*data-av="move"/s);
  item.moves[0].error = "Mains occupées";
  assert.doesNotMatch(show(), /deux mains/);
});
