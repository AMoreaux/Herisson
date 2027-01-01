import test from "node:test";
import assert from "node:assert/strict";
import { comparison, renderBook, routePreview } from "./adventure-carnet.js";
import { itinerary } from "./adventure-inventory.js";
import { effortPreview } from "./adventure-guide.js";
import { objectiveImpact, sleepImpact } from "./adventure-expeditions.js";
import { impactNote, napImpact } from "./adventure-alerts.js";

test("L’abandon distingue l’effort de l’expédition, les défis et les conséquences de groupe", () => {
  const s = { journey: { pin: "col:1", expeditionProgress: { distanceM: 8200, ascentM: 412.9 } },
    status: { objective: { id: "col:1", name: "Port de Vénasque" } } };
  assert.equal(objectiveImpact(s, "col:1"), null);
  const abandon = objectiveImpact(s, "", "La tentative à deux prendra fin.");
  assert.equal(abandon.confirm, "Abandonner");
  assert.match(abandon.lines.join(" "), /8,2 km.*D\+ 412 m.*prime.*Vénasque.*totaux.*à deux/);
  s.journey.pin = "isard";
  const replace = objectiveImpact(s, "dplus1500");
  assert.equal(replace.confirm, "Remplacer");
  assert.match(replace.lines.join(" "), /première observation/);
  assert.doesNotMatch(replace.lines.join(" "), /412|Vénasque/);
  s.journey.pin = "dplus1500";
  assert.match(objectiveImpact(s, "").lines.join(" "), /gardes ton D\+.*actif.*1 500 m/);
  s.journey.pin = "";
  assert.equal(objectiveImpact(s, "col:1"), null);
});

test("La nuit réunit les objectifs menacés et épargne les débuts d’exploits automatiques", () => {
  const s = { status: {}, distance: 27000, ascent: 999, journey: {
    stageGoals: [{ distanceM: 30000, ascentM: 2000 }, { ascentM: 2500 }, { z2S: 3600 }] } };
  assert.equal(sleepImpact(s), null);
  s.ascent = 1800;
  assert.deepEqual(sleepImpact(s).lines, ["27 / 30 km et D+ 1 800 / 2 000 m", "D+ 1 800 / 2 500 m"]);
  s.status = { quest: "dplus1500", climbed: 1, z2S: 2880, z2TargetS: 3600 };
  s.distance = 9500;
  s.ascent = 1;
  s.journey.stageGoals.push({ distanceM: 10000, maxZone: 2 });
  const impact = sleepImpact(s);
  assert.deepEqual(impact.lines, ["D+ 1 / 1 500 m", "48 / 60 min en Z2 continue", "9,5 / 10 km sans dépasser Z2"]);
  assert.match(impact.hint, /sieste.*interrompt/);
  assert.equal(napImpact({ z2S: 200 }), "");
  assert.equal(napImpact({ z2S: 0, z2TargetS: 900 }), "");
  assert.match(napImpact(s.status), /48 min.*60 min.*zéro.*gardes ton D\+/);
  assert.equal(impactNote(""), "");
  assert.doesNotMatch(impactNote("<img src=x>"), /<img/);
});

test("L’aperçu d’effort est réservé à l’Aventure et ne promet ni arrêt ni vitesse garantie", () => {
  const s = { adventure: true, intensity: 65 };
  assert.match(effortPreview(s, 85), /fatigue/);
  assert.match(effortPreview(s, 45), /réserves/);
  assert.match(effortPreview(s, 0), /Marche douce/);
  assert.doesNotMatch(effortPreview({ ...s, swimming: true }, 0), /Marche/);
  assert.equal(effortPreview(s, 65), "");
  assert.equal(effortPreview({ ...s, adventure: false }, 85), "");
  s.actual = 2;
  s.journal = { z2DistanceM: 21000, z2TargetS: 3600, z2S: 73 };
  assert.match(effortPreview(s, 75), /21 km.*Z2 max/);
  assert.match(effortPreview(s, 38), /reste en Z2/);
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
  assert.match(renderBook("outings", state), /data-av="entry" data-id="1" data-row-key="report:100">Voir le bilan de secours/);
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

test("L’abandon annonce les étapes et le chrono perdus, sauf chrono déjà annulé par un secours", () => {
  const saved = { elapsed: 3661, plan: { traverse: true, ids: ["a", "b", "c"], completed: 2 } };
  const s = { stages: { places: [], saved, confirm: true }, status: {} };
  assert.match(itinerary(s), /Étapes validées.*2 \/ 3.*01:01:01.*première étape.*chrono ne sera pas classé/s);
  assert.match(itinerary(s), /Tes visites, tes records et ta sortie restent enregistrés.*plan-cancel.*plan-clear/s);
  saved.elapsed = null;
  assert.match(itinerary(s), /Hors classement · Secours.*première étape/s);
  assert.doesNotMatch(itinerary(s), /chrono ne sera pas classé/);
  saved.plan.completed = 3;
  assert.doesNotMatch(itinerary(s), /première étape|Abandonner la traversée/);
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

test("La frontale garde son mode visible et explique pourquoi ses commandes sont bloquées", () => {
  const lamp = { id: "lamp", name: "Frontale", kind: "lamp", qty: 1, slot: "worn",
    accessible: false, handError: "Libère une main.", moves: [{ slot: "bag" }, { slot: "rear" }] };
  const poles = { id: "poles", name: "Bâtons", kind: "poles", qty: 1, slot: "hand" };
  const pack = { light: 2, items: [lamp, poles], handsFree: 0 };
  const show = () => renderBook("pack", { pack }, { selected: lamp.id });
  const locked = show();
  assert.equal(locked.match(/data-av="light"[^>]* disabled/g)?.length, 4);
  assert.equal(locked.match(/data-av="move"[^>]* disabled/g)?.length, 2);
  assert.match(locked, /data-mode="2" aria-pressed="true"[^>]*>Standard/);
  assert.match(locked, /role="tooltip"[^>]*>[^<]*mains[^<]*Range tes bâtons/);
  pack.handActivity = "Jumelles";
  pack.handErrors = { light: "Range les jumelles." };
  assert.match(show(), /role="tooltip"[^>]*>[^<]*Range les jumelles\./);
  poles.slot = "bag";
  delete pack.handActivity;
  delete pack.handErrors;
  pack.handsFree = 1;
  lamp.accessible = true;
  delete lamp.handError;
  const ready = show();
  assert.equal(ready.match(/data-av="light"/g)?.length, 4);
  assert.doesNotMatch(ready, /role="tooltip"|data-av="(?:light|move)"[^>]* disabled/);
  pack.light = lamp.chargePct = 0;
  const empty = show();
  assert.equal(empty.match(/data-av="light"[^>]* disabled/g)?.length, 3);
  assert.match(empty, /role="tooltip"[^>]*>Remplace la batterie\./);
  assert.doesNotMatch(empty, /data-mode="0"[^>]* disabled|data-av="move"[^>]* disabled/);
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
