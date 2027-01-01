import { groupBriefing, expeditionCard, expeditionProgress, previewOffers } from "./adventure-expeditions.js";
import test from "node:test";
import assert from "node:assert/strict";
import { adviceCard, renderBook, searchPlaces } from "./adventure-carnet.js";
import { fieldAdvice } from "./adventure-guide.js";
import { fieldGoal } from "./adventure.js";

const hut = { id: "hut", kind: "refuge", name: "Refuge", prize: 30 };
const lake = { id: "lake", kind: "lac", name: "Lac", prize: 30 };
const summit = { id: "peak", kind: "sommet", name: "Pic <nord>", prize: 250 };

test("sur le terrain, l’objectif reprend l’expédition, le retour ou la prochaine étape du Carnet", () => {
  const s = { adventure: true, journal: { quest: "lake", objective: lake } };
  const book = { ambition: summit, journey: { pendingReturn: 50 } };
  assert.equal(fieldGoal(s, book), lake.name);
  s.journal.quest = "isard";
  assert.equal(fieldGoal(s, book), "Observer un isard");
  s.journal = { traverse: { total: 4, next: "Vénasque" }, planStep: 2 };
  assert.match(fieldGoal(s, book), /Étape 3\/4 · Vénasque/);
  s.journal = {};
  assert.equal(fieldGoal(s, book), "Retour au refuge");
  book.journey.pendingReturn = 0;
  assert.equal(fieldGoal(s, book), summit.name);
  assert.equal(fieldGoal({ ...s, walkRemaining: 150, walkName: "Étang" }, book), "Étang");
  assert.equal(fieldGoal({ ...s, walkRemaining: 12, walkName: "À vue" }, book), summit.name);
  assert.equal(fieldGoal({ journal: { goal: hut } }), hut.name);
  book.ambition = { ...summit, done: true };
  book.journey.nextBadges = { distance: { title: "1 km", limit: 1000 } };
  assert.equal(fieldGoal({ journal: { lifetime: [900, 0] } }, book), "1 km · encore 100 m");
  book.journey.achievements = ["Premier refuge", "1 km"];
  assert.equal(fieldGoal({ journal: {} }, book), "Idée · Observer un isard");
  assert.equal(fieldGoal({ journal: {}, walkRemaining: 150, walkName: "Lac" }, book), "Lac");
});

test("la suggestion d’eau distingue les réserves faibles, le traitement et l’absence de contenant", () => {
  const s = { adventure: true, journal: {}, capacity: 1, water: 0.15 };
  assert.equal(fieldAdvice(s).actions[0][0], "map");
  assert.equal(fieldAdvice({ ...s, water: 0.16 }), null);
  assert.equal(fieldAdvice({ ...s, capacity: 0, water: 0 }), null);
  s.quick = { fill: { allowed: true, raw: true } };
  const html = adviceCard({}, s);
  assert.match(html, /nausées/);
  assert.match(html, /data-av="field-action" data-id="water"/);
  assert.doesNotMatch(html, /data-av="fill"/);
  s.quick.fill.raw = false;
  assert.doesNotMatch(adviceCard({}, s), /nausées/);
});

test("l’arrivée de nuit propose la frontale si elle est disponible ou les abris connus", () => {
  const s = { adventure: true, journal: {}, daylightS: 1000, adventureEtaS: 1200, walkRemaining: 400 };
  assert.equal(fieldAdvice(s).actions[0][0], "map");
  assert.equal(fieldAdvice({ ...s, walkPaused: true }), null);
  s.daylightS = 0;
  s.journal.lampPct = 70;
  assert.equal(fieldAdvice(s).actions[0][0], "light");
  s.journal.lamp = true;
  assert.equal(fieldAdvice(s), null);
  s.journal.lampPct = 10;
  assert.equal(fieldAdvice(s).actions[0][0], "light");
});

test("l’orage prime sur le prochain sommet et ne lance pas un retour automatique", () => {
  const s = { adventure: true, journal: {}, weather: { label: "Orage" } };
  const book = { journey: { pendingReturn: 25 }, ambition: { ...summit, done: true } };
  const html = adviceCard(book, s);
  assert.match(html, /Examiner le repli/);
  assert.match(html, /data-id="passages"/);
  assert.doesNotMatch(html, /data-av="gps"|Rejoindre|Prochain sommet/);
  assert.equal(fieldAdvice({ ...s, journal: { incident: {} } }, book), null);
  delete s.weather;
  assert.match(adviceCard(book, s), /Prévoir le retour/);
  assert.match(adviceCard(book, s), /Prochain sommet/);
  book.journey.pendingReturn = 0;
  assert.equal(fieldAdvice(s, book).actions[0][0], "summit");
  assert.equal(fieldAdvice({ ...s, journal: { quest: "lake" } }, book), null);
});

const gate = { weatherState: "cached", reference: "2026-12-15", minimum: 1 };
const route = (seconds, access = {}) => ({ seconds, metres: 450, up: 22, access: { ...gate, ...access } });
const fresh = () => ({
  here: { guarded: true, id: "refuge:way/220270171" },
  offers: [lake, hut, summit],
  journey: { rewards: { hut: 90, animal: 20, isard: 30, ascent: 120 } },
  fatigue: { legs: 0.1 },
  status: { size: 1 },
  pack: { items: [], light: 0 },
  daylightS: 3600,
});
function consult(s, routes) {
  const inspected = [];
  const html = renderBook("advice", s, "", (op, { id }) => {
    inspected.push([op, id]);
    if (!routes[id]) throw new Error("Graphe incomplet");
    return routes[id];
  });
  assert.deepEqual(
    inspected,
    s.offers.map(({ id }) => ["preview", id]),
  );
  assert.doesNotMatch(html, /data-preview|<nord>|NaN|undefined/);
  return html;
}

test("guardians reuse GPS results and suggest an open alternative to an inaccessible summit", () => {
  const s = fresh();
  s.journey.pin = "peak";
  const routes = {
    lake: route(45, { closed: true }),
    hut: route(120),
    peak: route(300, {
      minimum: 3,
      firstBlock: { atM: 44, passage: "Glacier", reason: "Cordée obligatoire de 3 à 4 joueurs" },
    }),
  };
  const solo = consult(s, routes);
  assert.match(solo, /Arrêt à 44 m · Glacier · Cordée obligatoire/);
  assert.match(solo, /Ancienne météo · estimation/);
  assert.match(solo, /Autre trajet possible maintenant/);
  assert.match(solo, /data-av="gps" data-id="hut"/);
  assert.doesNotMatch(solo, /data-av="gps" data-id="(lake|peak)"/);

  s.status.size = 3;
  routes.peak = route(300, { minimum: 3 });
  const group = consult(s, routes);
  assert.match(group, /Vérifiez le matériel de chacun/);
  assert.match(group, /Tu peux rejoindre Pic &lt;nord&gt;/);
  assert.match(group, /data-av="gps" data-id="peak"/);

  routes.peak = route(300, { closed: true, reason: "Orage" });
  assert.doesNotMatch(consult(s, routes), /data-av="gps" data-id="peak"/);
});

test("fatigue, party waiting, missing trail graph and unstudied approaches avoid false promises", () => {
  const s = fresh();
  s.offers = [{ ...summit, access: { approaches: 0 } }];
  const routes = { peak: route(150) };
  assert.match(consult(s, routes), /Approche non validée/);
  s.offers = [summit];
  const missing = consult(s, {});
  assert.match(missing, /Trajet non vérifiable/);
  assert.match(missing, /Aucun trajet vérifié/);
  assert.doesNotMatch(missing, /data-av="gps"/);
  s.fatigue.legs = 0.8;
  const tired = consult(s, routes);
  assert.match(tired, /Repose-toi/);
  assert.doesNotMatch(tired, /data-av="gps"/);
  s.status.waiting = true;
  assert.match(consult(s, routes), /Attends que la cordée/);
});

test("remaining real daylight and battery are compared with the preview, without another speed multiplier", () => {
  const s = fresh();
  s.offers = [lake, hut];
  s.daylightS = 60;
  const routes = { lake: route(61), hut: route(60) };
  const today = consult(s, routes);
  assert.match(today, /Temps de jour restant · 01:00/);
  assert.match(today, /data-av="gps" data-id="hut"/);
  s.daylightS = 0;
  assert.match(consult(s, routes), /data-av="gps"/);
  s.pack.light = 1;
  s.pack.items = [{ kind: "lamp", slot: "worn", remainingRealS: 59 }];
  assert.match(consult(s, routes), /charge de ta frontale/);
  s.pack.items[0].remainingRealS = 60;
  assert.match(consult(s, routes), /data-av="gps" data-id="hut"/);
  s.daylightS = null;
  assert.match(consult(s, routes), /coucher du soleil indisponible/);
});

test("the guardian distinguishes equipment in storage, missing items and carried equipment", () => {
  const s = fresh();
  s.offers = [summit];
  s.pack.items = [
    { kind: "crampons", reserve: 1, qty: 0 },
    { kind: "bottle", reserve: 1, qty: 0 },
    { kind: "bottle", qty: 1 },
    { kind: "harness", slot: "bag", qty: 1 },
  ];
  s.pack.waterMl = 330;
  const html = consult(s, { peak: route(90, { crampons: true, axe: true, minimum: 2 }) });
  assert.match(html, /Crampons<\/span><b class="av-short">À reprendre dans le coffre/);
  assert.match(html, /Piolet<\/span><b class="av-short">À chercher dans le coffre/);
  assert.doesNotMatch(html, /route-gear/);
  assert.match(html, /Baudrier<\/span><b class="av-short">À enfiler/);
  assert.match(html, /Vérifie ta réserve d’eau/);
  assert.doesNotMatch(html, /data-av="gps"|flasque est dans le coffre/);
});

test("au refuge, la fiche du trajet propose le coffre uniquement pour le matériel à retirer", () => {
  const s = fresh();
  s.status.room = s.here.id;
  s.offers = [summit];
  const gear = {
    crampons: true, axe: true, compatibleTools: ["makalu", "ride"],
    items: [{ kind: "crampons", reserve: 1 }, { kind: "axe", qty: 1, compatible: false },
      { kind: "harness", qty: 1, slot: "bag" }],
  };
  const routes = { peak: route(90, { gear, minimum: 2, light: 1 }) };
  const page = consult(s, routes);
  for (const kind of ["crampons", "axe", "rope", "lamp"])
    assert.ok(page.includes(`data-av="route-gear" data-id="${kind}"`), kind);
  assert.doesNotMatch(page, /route-gear" data-id="harness"|À chercher en boutique/);
  gear.items[1].compatible = true;
  assert.doesNotMatch(consult(s, routes), /route-gear" data-id="axe"/);
  s.status.rest = { kind: "nap" };
  assert.doesNotMatch(consult(s, routes), /route-gear/);
});

test("le gardien signale les provisions manquantes avant de proposer la boucle", () => {
  const s = fresh();
  s.status.room = s.here.id;
  s.offers = [{ id: "hospice-loop", name: "Boucle de l’Hospice", kind: "loop", prize: 0 }];
  const supplies = { waterMl: 250, needMl: 500, carbsG: 15, needG: 45 };
  const routes = { "hospice-loop": { ...route(260), supplies } };
  const page = consult(s, routes);
  assert.match(page, /Il te manque 250 ml d’eau et 30 g de glucides.*data-av="quest-pack" data-id="hospice-loop"[^>]*>Compléter les provisions.*Destination/s);
  assert.doesNotMatch(page, /Commence par une boucle/);
  supplies.waterMl = 500;
  assert.match(consult(s, routes), /Il te manque 30 g de glucides/);
  supplies.carbsG = 45;
  assert.match(consult(s, routes), /Commence par une boucle/);
});

test("the locally calculated route outranks straight-line distance and is recomputed at consultation", () => {
  const s = fresh();
  s.offers = [lake, hut];
  const routes = { lake: route(430), hut: route(150) };
  assert.match(consult(s, routes), /data-av="gps" data-id="hut"/);
  s.journey.pin = lake.id;
  assert.match(consult(s, routes), /data-av="gps" data-id="lake"/);
  routes.lake.access.advice = "Crampons compatibles conseillés";
  const changed = consult(s, routes);
  assert.match(changed, /Crampons compatibles conseillés/);
  assert.match(changed, /data-av="gps" data-id="hut"/);
  assert.match(changed, /data-av="gps" data-id="lake"/);
  s.daylightS = null;
  s.sun = -5;
  assert.match(consult(s, routes), /data-av="gps"/);
});

test("le gardien propose la descente de repli si un autre trajet traverse du verglas", () => {
  const s = fresh();
  s.offers = [lake, hut];
  s.journey.pin = lake.id;
  const gear = { items: [], crampons: true, surface: "verglas" };
  const html = consult(s, {
    lake: route(45, { gear: { ...gear, risk: { atM: 44, surface: "verglas" } } }),
    hut: route(120, { gear: { ...gear, optional: true } }),
  });
  assert.match(html, /Risque de glissade vers 44 m sur verglas/);
  assert.match(html, /Crampons facultatifs sur ce trajet · verglas/);
  assert.match(html, /data-av="gps" data-id="hut"/);
  assert.match(html, /data-av="gps" data-id="lake"/);
});


test("le tableau réserve le départ au refuge et réutilise les trajets pendant la sélection", () => {
  const s = fresh();
  const calls = [];
  const preview = (op, { id }) => {
    calls.push([op, id]);
    return route(id === "peak" ? 15 : id === "hut" ? 60 : 90);
  };
  s.here.guarded = false;
  assert.match(renderBook("advice", s, {}, preview), /Rejoins un gardien/);
  assert.deepEqual(calls, []);
  s.here = null;
  assert.match(renderBook("board", s, { quest: "peak" }, preview), /Entre dans un refuge/);
  s.journey.pin = "lake";
  const active = renderBook("board", s, { quest: "peak" }, preview);
  assert.match(active, /Abandonner l’expédition/);
  assert.doesNotMatch(active, /Démarrer|Remplacer|quest-start|Observer un isard/);
  s.journey.pin = "";
  calls.length = 0;
  s.here = { guarded: true };
  s.status.room = true;
  const trips = previewOffers(s, preview);
  const show = (view, quest) => renderBook(view, s, { trips, quest }, preview);
  assert.match(show("advice"), /data-target="hut"/);
  assert.match(show("board"), /data-target="hut"/);
  assert.match(show("board", "hut"), /30 gouttes à l’arrivée, 90 au total/);
  assert.match(show("board", "hut"), /aria-label="90 gouttes"/);
  const selected = show("board", "peak");
  assert.match(selected, /data-chosen/);
  assert.match(selected, /data-av="quest-start" data-id="peak"[^>]*>Accepter et partir/);
  assert.match(selected, /data-av="gps" data-id="peak"[^>]*>GPS seul/);
  assert.doesNotMatch(selected, /<nord>|data-preview|data-av="gps" data-id="hut"/);
  assert.deepEqual(calls, s.offers.map(({ id }) => ["preview", id]));
});

test("les défis utilisent le D+ de l’étape et disparaissent une fois récompensés", () => {
  const s = fresh();
  s.offers = [];
  s.ascent = 527.9;
  s.journey.ascentM = 11000;
  const board = quest => renderBook("board", s, { quest });
  assert.match(board("isard"), /data-av="pin" data-id="isard"/);
  assert.match(board("isard"), /20 gouttes pour l’observation, 30 si tu suis ce défi/);
  assert.match(board("dplus1500"), /120 gouttes/);
  assert.match(board("dplus1500"), /max="1500" value="527"/);
  assert.match(board("dplus1500"), /nuit au refuge ou au bivouac.*à zéro.*secours.*sieste/);
  assert.doesNotMatch(board("dplus1500"), /data-av="gps"/);
  s.journey.pin = "dplus1500";
  assert.match(board(), /Abandonner l’expédition/);
  s.journey.animals = [{ id: "isard" }];
  s.journey.ascentPaid = true;
  s.journey.pin = "";
  assert.doesNotMatch(board(), /data-av="pin"|Observer un isard|Cumuler/);
  assert.match(board(), /Tous les objectifs sont terminés/);
});

test("la fiche du volet suit le défi même si la sortie est en pause près du refuge", () => {
  const s = fresh();
  s.status = { ...s.status, objective: hut, recording: { paused: true } };
  s.journey.pin = "isard";
  assert.equal(expeditionProgress({ ...s.status, quest: "isard" }), "Observer un isard");
  const isard = expeditionCard(s);
  assert.match(isard, /30 gouttes/);
  assert.match(isard, /Voir la faune/);
  assert.match(isard, /Confirmer l’abandon/);
  assert.doesNotMatch(isard, /<progress|Voir le trajet/);
  s.journey.pin = "dplus1500";
  const ascent = expeditionCard(s);
  assert.match(ascent, /120 gouttes/);
  assert.match(ascent, /nuit au refuge ou au bivouac.*à zéro.*secours.*sieste/);
  assert.match(ascent, /<progress .*max="1500"/);
  assert.match(ascent, /Compétences/);
  assert.equal(expeditionProgress({ ...s.status, quest: "dplus1500", climbed: 1499.9 }), "D+ 1 499 / 1 500 m");
});

test("les secours annoncent la remise à zéro du seul défi D+ en cours avant l’appel", () => {
  const s = fresh();
  s.journey.destination = hut;
  s.journey.ascentM = 11000;
  s.status.climbed = 1499.9;
  const rescue = () => renderBook("rescue", s);
  assert.doesNotMatch(rescue(), /D\+ 1 499/);
  s.journey.pin = s.status.quest = "dplus1500";
  assert.match(rescue(), /D\+ 1 499 \/ 1 500 m.*à zéro.*Annuler.*Confirmer/s);
  s.status.distress = { cause: "Chute", remaining: 12 };
  assert.match(rescue(), /D\+ 1 499 \/ 1 500 m.*à zéro.*Appeler les secours/s);
  for (const climbed of [0, 1500]) {
    s.status.climbed = climbed;
    assert.doesNotMatch(rescue(), /1 500 m/);
  }
});

test("la fiche du volet estime la prime du lieu suivi et distingue la distance à vol d’oiseau", () => {
  const s = fresh();
  s.journey.pin = "lake";
  s.status.objective = { ...lake, distance: 620, alt: 2150 };
  const brief = expeditionCard(s, () => ({ ...route(100), forecast: { expedition: { bonus: 15 } } }));
  assert.match(brief, /Gain estimé/);
  assert.match(brief, /45 gouttes/);
  assert.match(brief, /Voir le trajet/);
  assert.match(expeditionProgress({ ...s.status, quest: "lake" }), /620 m à vol d’oiseau/);
  assert.match(expeditionCard(s), /Hors prime/);
  s.status.objective.paidToday = true;
  assert.match(expeditionCard(s), /déjà reçue/);
  s.journey.pin = "";
  assert.equal(expeditionCard(s), "");
  assert.equal(expeditionProgress({ ...s.status, quest: "" }), "");
});

test("le GPS vers l’objectif porte seul le nom du sommet et la distance restante", () => {
  const objective = { ...summit, name: "Pic Penjat", alt: 2113, distance: 1320 };
  const j = { quest: objective.id, objective, guidedQuest: true };
  assert.equal(expeditionProgress(j), "Sommet · 2 113 m");
  assert.equal(expeditionProgress({ ...j, recording: { paused: true } }), "Sommet · 2 113 m");
  assert.equal(expeditionProgress({ ...j, guidedQuest: false, suspendedQuest: true }), "Sommet · 2 113 m");
  assert.equal(expeditionProgress({ ...j, guidedQuest: false }), "Pic Penjat · 1,32 km à vol d’oiseau");
  assert.equal(expeditionProgress({ ...j, objective: hut }), "");
  assert.equal(expeditionProgress({ ...j, quest: lake.id, objective: { ...lake, alt: null } }), "Lac");
});

test("les fiches distinguent l’objectif du suivi de la sortie", () => {
  for (const quest of ["isard", "lake"]) {
    const s = fresh();
    const board = () => renderBook("board", s, { quest }, () => route(30));
    assert.match(board(), /Accepter lance aussi l’enregistrement/);
    s.status.recording = { paused: true };
    assert.match(board(), /Enregistrement en pause/);
    s.status.recording.paused = false;
    assert.match(board(), /Chrono conservé/);
    s.journey.pin = quest;
    s.here = null;
    assert.match(board(), /L’expédition continue si tu termines la sortie/);
    s.status.recording = null;
    assert.match(board(), /Expédition en cours\. Aucune sortie active/);
  }
});

test("un passage bloqué autorise seulement l’approche et aucun départ pendant le repos", () => {
  const s = fresh();
  const show = () => renderBook("board", s, { quest: "peak" }, () => route(30, {
    minimum: 3, firstBlock: { atM: 40, passage: "Col", reason: "Cordée requise" },
  }));
  assert.match(show(), /GPS jusqu’au passage/);
  assert.match(show(), /Trouver une cordée/);
  s.status.rest = { kind: "sleep" };
  assert.doesNotMatch(show(), /data-av="gps"/);
  assert.match(show(), /Repos en cours/);
});

test("le gardien propose un départ automatique sans GPS pour chaque trajet ouvert", () => {
  const s = fresh();
  s.status = { ...s.status, room: s.here.id, gps: false };
  const routes = { lake: route(90, { advice: "Prévois des crampons" }), hut: route(120), peak: route(400, { closed: true }) };
  const show = quest => renderBook("advice", s, { quest }, (_, { id }) => routes[id]);
  const lakeDetail = show("lake");
  assert.match(lakeDetail, /data-keeper-destination/);
  assert.match(lakeDetail, /value="lake" selected/);
  assert.match(lakeDetail, /Prévois des crampons/);
  assert.match(lakeDetail, /data-av="quest-start" data-id="lake"[^>]*>Accepter et partir/);
  assert.match(lakeDetail, /data-av="gps" data-id="lake"[^>]*>GPS seul/);
  assert.doesNotMatch(lakeDetail, /Choisis « Suivre »/);
  assert.doesNotMatch(show("peak"), /data-av="gps" data-id="peak"/);
  s.status.waiting = true;
  assert.doesNotMatch(show("hut"), /data-av="gps"/);
  s.status = { size: 1, gps: false };
  assert.doesNotMatch(show("hut"), /data-av="gps"/);
});

test("le gardien propose la boucle du premier kilomètre avant les longues sorties", () => {
  const s = fresh();
  s.here.id = "refuge:way/63820853";
  s.status.room = true;
  s.status.gps = false;
  s.offers.unshift({ id: "hospice-loop", name: "Boucle de l’Hospice", kind: "loop", prize: 0 });
  const routes = { "hospice-loop": { ...route(260), metres: 1140 }, lake: route(900, {}), hut: route(1200), peak: route(3000) };
  const page = consult(s, routes);
  assert.match(page, /Premier kilomètre/);
  assert.match(page, /polaire/);
  const windbreaker = { id: "kiprun-run-100-vent-h", slot: "worn" };
  s.pack.items.push(windbreaker, { id: "ceinture-trail-2", slot: "worn" });
  assert.match(consult(s, routes), /range ton coupe-vent dans ta ceinture/);
  windbreaker.slot = "bag";
  assert.doesNotMatch(consult(s, routes), /range ton coupe-vent/);
  assert.match(page, /data-av="gps" data-id="hospice-loop"/);
  assert.doesNotMatch(page, /data-av="(pin|identify)" data-id="hospice-loop"/);
  s.journey.achievements = ["1 km", "3 km"];
  assert.match(consult(s, routes), /En cas de neige ou de verglas, tu peux récupérer des crampons/);
  s.status.rest = { kind: "nap" };
  assert.doesNotMatch(consult(s, routes), /data-av="gps"/);
});

test("le bilan distingue le retour simulé du guidage et détaille le kit avant confirmation", () => {
  const s = fresh();
  s.offers = [lake];
  s.status.room = "hut";
  const forecast = {
    round: true, arrivalMs: Date.UTC(2026, 5, 1, 10, 15), fatigue: { legs: .34, cardio: .25 },
    cold: true, badges: ["3 km", "Premier lac"],
    plan: { changes: [{ name: "Polaire <test>", qty: 1, slot: "worn" }] },
  };
  const page = consult(s, { lake: { ...route(510), forecast } });
  assert.match(page, /Aller-retour/);
  assert.match(page, /12:15/);
  assert.match(page, /34 %/);
  assert.match(page, /Froid/);
  assert.match(page, /Premier lac/);
  assert.doesNotMatch(page, /<details|<summary/);
  assert.match(page, /Optimiser mon équipement/);
  assert.match(page, /Polaire &lt;test&gt;/);
  assert.match(page, /data-av="equip-plan" data-id="lake"/);
});

test("la boucle suivante remplace le conseil du premier kilomètre", () => {
  const s = fresh();
  s.offers = [{ kind: "loop", id: "hospice-2", name: "Prairies", prize: 0 }];
  const page = consult(s, { "hospice-2": route(550) });
  assert.doesNotMatch(page, /Premier kilomètre|data-av="pin"/);
  assert.match(page, /Prairies/);
});

test("le sommet personnel reste indépendant du défi et s’adapte à la cordée", async () => {
  const { summitGoal } = await import("./adventure-carnet.js");
  const s = fresh();
  s.journey.pin = lake.id;
  s.summits = [summit];
  s.ambition = { ...summit, alt: 3404, access: { minimum: 2, crampons: true, partyIce: true } };
  s.journey.achievements = ["Premier refuge", "1 km", "3 km"];
  s.pack.items.push({ kind: "crampons", reserve: 1 });
  const html = summitGoal(s, true);
  assert.match(html, /✓ Obtenir des crampons au refuge pour le passage glaciaire/);
  assert.match(html, /Réunir une cordée de 2/);
  assert.doesNotMatch(html, /<nord>|data-av="pin"/);
  assert.match(summitGoal(s), /500 m de D/);
  s.ambition.access.partyIce = false;
  assert.match(summitGoal(s, true), /crampons au refuge pour la pente enneigée/);
  s.ambition.access.crampons = false;
  assert.doesNotMatch(summitGoal(s, true), /crampons/);
  delete s.ambition.access.crampons;
  assert.doesNotMatch(summitGoal(s, true), /crampons/);
  s.ambition.done = true;
  assert.match(summitGoal(s), /Sommet atteint/);
  assert.equal(s.journey.pin, "lake");
});

test("Vénasque propose Sauvegarde avant le premier sommet et respecte le choix du joueur", () => {
  const s = fresh();
  s.here.id = "refuge:way/1190012180";
  const peak = "sommet:node/1060153622";
  s.offers = [lake, { ...summit, id: peak, name: "Sauvegarde" }];
  const routes = { lake: route(60), [peak]: route(600) };
  const first = consult(s, routes);
  assert.match(first, /corde, le baudrier et le piolet/);
  assert.match(first, /value="sommet:node\/1060153622" selected/);
  s.journey.pin = lake.id;
  assert.match(consult(s, routes), /value="lake" selected/);
  s.journey.achievements = ["Premier sommet"];
  assert.match(consult(s, routes), /forme ta cordée/);
  s.journey.achievements.push("Premier 3 000");
  assert.doesNotMatch(consult(s, routes), /forme ta cordée/);
});

test("le repère reste sur la carte après retrait de l’objectif, indépendamment du départ", () => {
  const s = fresh();
  s.status.room = "hut";
  const show = known => {
    s.offers = [{ ...lake, known }];
    return renderBook("board", s, { quest: lake.id }, () => route(300));
  };
  assert.match(show(false), /Accepter sans partir.*Ajouter à la carte/s);
  s.journey.pin = lake.id;
  assert.match(show(true), /Abandonner l’expédition.*Sur la carte.*av-depart.*Sortir et suivre l’itinéraire/s);
  s.journey.pin = null;
  assert.match(show(true), /Accepter sans partir.*Sur la carte/s);
  assert.doesNotMatch(show(true), /data-av="identify"/);
  s.journey.pin = hut.id;
  assert.match(show(true), /Remplacer l’objectif/);
});

test("chaque besoin précède son action au refuge", () => {
  const s = fresh();
  s.status.room = "hut";
  s.offers = [lake];
  s.pack.sipMl = 150;
  const supplies = { waterMl: 0, needMl: 500, carbsG: 0, needG: 30, deficitMl: 170 };
  const page = renderBook("board", s, { quest: lake.id }, () => ({ ...route(300), supplies }));
  assert.match(page, /Manque 500 ml.*Trouver une flasque.*Manque 30 g.*Ajouter des glucides.*170 ml.*Boire 150 ml au refuge.*GPS seul/s);
});

test("une nouvelle ascension affiche la prime et reste sélectionnable", () => {
  const s = fresh();
  const peak = { ...summit, visited: true, repeatPrize: 50, prize: 0 };
  s.offers = [peak];
  const show = () => renderBook("board", s, { quest: peak.id }, () => ({
    ...route(300), forecast: { arrivalMs: 1780000000000, fatigue: { legs: 0.3 }, badges: [],
      expedition: { level: "Expédition légendaire", bonus: 185 } },
  }));
  assert.match(show(), /235 gouttes/);
  assert.match(show(), /Accepter sans partir/);
  assert.match(show(), /Expédition légendaire.*185 gouttes/);
  peak.paidToday = true;
  assert.doesNotMatch(show(), /235 gouttes|185 gouttes/);
  assert.match(show(), /déjà reçue/);
});

test("le journal épingle un seul objectif et montre le D+ de cette sortie", () => {
  const s = fresh();
  s.journey.pin = "dplus1500";
  s.ascent = 680.4;
  const page = renderBook("board", s, { quest: lake.id }, () => route(240));
  assert.match(page, /data-target="lake"[^]*data-av="autonomy"[^>]*>Mon itinéraire/);
  assert.doesNotMatch(page, /Autonomie du sac/);
  assert.match(page, /Objectif actif.*680 \/ 1 500 m D\+.*Expéditions.*Défis/s);
  assert.equal(page.match(/data-av="quest" data-id="dplus1500"/g).length, 1);
  assert.match(page, /data-target="lake"/);
});

test("la fiche d’un sommet distingue le profil complet du tracé aller", () => {
  const s = fresh();
  s.offers = [{ ...summit, name: "Pointe 2281", alt: 2281, trackedPrize: 320 }];
  const forecast = {
    round: true, arrivalMs: 1711111110000, fatigue: { legs: .3 }, badges: ["Col <test>"],
    sketch: [[0, 0, 2100], [30, 50, 2281], [0, 0, 2100]],
  };
  const page = renderBook("board", s, { quest: "peak" }, () => ({ ...route(510), forecast }));
  assert.doesNotMatch(page, /11546609070|NaN|Infinity|<test>/);
  assert.match(page, /Pointe 2281/);
  assert.match(page, /Aller-retour<\/span> <b>450 m/);
  assert.match(page, /Tracé, nord en haut.*Profil altimétrique.*2 100 à 2 281 m/s);
  assert.match(page, /Succès possibles.*Col &lt;test&gt;/s);
  assert.match(page, /320 gouttes/);
  const missing = renderBook("board", s, { quest: "peak" }, () => route(510));
  assert.doesNotMatch(missing, /av-route-sketch/);
});

test("le tableau présente les prérequis avant le profil et conserve le départ libre", () => {
  const s = fresh();
  s.status.room = "hut";
  s.offers = [lake];
  const supplies = { waterMl: 150, needMl: 500, carbsG: 10, needG: 30 };
  const page = () => renderBook("board", s, { quest: lake.id }, () => ({
    ...route(300), supplies, forecast: { round: true, arrivalMs: 1780000000000, fatigue: { legs: .3 },
      badges: [], sketch: [[0, 0, 100], [10, 10, 200], [0, 0, 100]] },
  }));
  assert.match(page(), /Sac incomplet.*350 ml d’eau et 20 g de glucides.*av-route-sketch.*Préparer mon sac.*GPS seul/s);
  assert.doesNotMatch(page(), /data-av="quest-start"/);
  supplies.waterMl = 500;
  supplies.carbsG = 30;
  assert.match(page(), /Provisions suffisantes.*Accepter et partir.*GPS seul/s);
  s.journey.pin = "isard";
  assert.match(page(), /Remplacer et partir.*Partir sans changer/s);
  s.journey.pin = lake.id;
  assert.doesNotMatch(page(), /quest-start|GPS seul/);
  assert.match(page(), /Sortir et suivre l’itinéraire/);
  s.status.busy = true;
  assert.doesNotMatch(page(), /data-av="(quest-start|quest-pack|gps)"/);
});

test("la boucle propose de régler une frontale utilisable puis d’enregistrer dès le départ", () => {
  const s = fresh();
  const id = "hospice-loop";
  s.status.room = "hut";
  s.offers = [{ kind: "loop", id, name: "Boucle de l’Hospice", prize: 0 }];
  const lamp = { id: "lamp", kind: "lamp", slot: "worn", qty: 1, chargePct: 90, remainingRealS: 600 };
  s.pack.items = [lamp];
  const supplies = { waterMl: 500, needMl: 250, carbsG: 30, needG: 10 };
  const page = () => renderBook("board", s, { quest: id }, () => ({ ...route(300), supplies }));
  assert.doesNotMatch(page(), /data-av="light"/);
  assert.match(page(), /data-record="start">Suivre et enregistrer.*Suivre seulement/s);
  s.daylightS = 0;
  assert.match(page(), /data-av="light" data-id="lamp".*data-mode="1".*Partir quand même.*hidden data-override/s);
  lamp.chargePct = 0;
  assert.match(page(), /data-av="light"[^>]*disabled[^>]*>Régler la frontale · Éco.*role="tooltip"[^>]*>[^<]*batterie/s);
  assert.match(page(), /Préparer mon sac.*Partir quand même/s);
  lamp.chargePct = 90;
  s.pack.light = 1;
  assert.doesNotMatch(page(), /Partir quand même|data-av="light"/);
  supplies.waterMl = 100;
  assert.match(page(), /Préparer mon sac.*Partir quand même/s);
  supplies.waterMl = 500;
  s.status.recording = { paused: true };
  assert.match(page(), /data-record="resume">Suivre et reprendre.*Suivre en gardant la pause/s);
  s.status.recording.paused = false;
  assert.match(page(), /Enregistrement en cours.*Sortir et suivre l’itinéraire/s);
  assert.doesNotMatch(page(), /data-record=/);
});

test("les mains prises, le réglage de la boucle reste visible sans remplacer la préparation du sac", () => {
  const s = fresh();
  const id = "hospice-loop";
  s.status.room = "hut";
  s.offers = [{ kind: "loop", id, name: "Boucle de l’Hospice", prize: 0 }];
  const lamp = { id: "lamp", kind: "lamp", slot: "bag", qty: 1, chargePct: 90, handError: "Libère une main." };
  s.pack.items = [lamp];
  const page = stock => renderBook("board", s, { quest: id, stock }, () => route(300, { light: 2 }));
  assert.doesNotMatch(page(), /data-av="light"/);
  lamp.slot = "worn";
  const blocked = page();
  assert.match(blocked, /data-av="light"[^>]*disabled[^>]*>Régler la frontale · Standard.*role="tooltip"[^>]*>[^<]*main/s);
  assert.match(blocked, /class="av-launch"><button[^>]*data-av="quest-pack"[^>]*class="av-primary".*Partir quand même/s);
  const editing = page({ ...s.pack, massG: 200, usedMl: 0, capacityMl: 2000, shop: [] });
  assert.match(editing, /data-av="light"[^>]*disabled.*Retour à l’expédition/s);
  assert.equal(editing.match(/data-av="light"/g).length, 1);
  delete lamp.handError;
  assert.match(page(), /class="av-launch"><button[^>]*data-av="light"[^>]*class="av-primary"/);
});

test("préparer sur place privilégie le coffre et exclut les achats inutiles ou impossibles", () => {
  const s = fresh();
  s.status.room = "hut";
  s.journey.drops = 20;
  const bottle = { id: "flask", kind: "bottle", name: "Flasque", reserve: 1, moves: [{ slot: "pocket" }] };
  const bar = { id: "bar", name: "Barre", price: 10, kind: "food", available: true, defaultSlot: "bag" };
  const stock = { items: [bottle], massG: 150, usedMl: 0, capacityMl: 2000, plans: [{ name: "Alpin", massG: 300 }],
    shop: [bar, { ...bar, id: "cher", price: 50 }, { ...bar, id: "stockage", defaultSlot: "reserve" },
      { ...bar, id: "verrou", available: false }, { ...bar, id: "bidon", kind: "bottle" }] };
  const supplies = { waterMl: 0, needMl: 500, carbsG: 0, needG: 30 };
  const page = () => renderBook("board", s, { quest: lake.id, stock }, () => ({ ...route(300), supplies }));
  assert.match(page(), /data-av="move" data-id="flask" data-slot="pocket"/);
  assert.match(page(), /data-av="quest-buy" data-id="bar".*Acheter · 10 gouttes/s);
  assert.match(page(), /data-name="Alpin".*Retour à l’expédition/s);
  assert.doesNotMatch(page(), /data-id="(cher|stockage|verrou|bidon)"|data-av="gps"/);
  supplies.carbsG = 30;
  assert.doesNotMatch(page(), /quest-buy/);
  s.status.room = false;
  assert.doesNotMatch(page(), /av-provisioning|data-av="load"/);
});

test("la cordée passe avant le départ et les crampons peuvent être chaussés depuis le coffre", () => {
  const s = fresh();
  s.status.room = "hut";
  const stock = { items: [{ id: "ice", name: "Crampons", kind: "crampons", reserve: 1, moves: [{ slot: "worn" }] }] };
  const show = data => renderBook("board", s, { quest: summit.id, stock: data }, () => route(300, {
    minimum: 2, crampons: true, firstBlock: { atM: 500, passage: "Glacier", reason: "Cordée requise" },
  }));
  assert.match(show(), /Cordée incomplète.*Trouver une cordée.*GPS jusqu’au passage/s);
  assert.doesNotMatch(show(), /quest-start/);
  assert.match(show(stock), /data-av="move" data-id="ice" data-slot="worn"/);
});

test("le tri du tableau réutilise les prévisions sans déplacer la quête active ni les défis", () => {
  const s = fresh();
  s.status.room = "hut";
  s.journey.pin = "isard";
  const supplies = { waterMl: 300, needMl: 200, carbsG: 30, needG: 10 };
  let previews = 0;
  const trips = previewOffers(s, (_, { id }) => {
    previews++;
    return {
      ...route({ lake: 120, hut: 200, peak: 100 }[id]),
      metres: { lake: 7000, hut: 1200, peak: 3000 }[id],
      supplies: id === "peak" ? { ...supplies, needMl: 450 } : supplies,
      forecast: { grade: id === "peak" ? "T4" : null, arrivalMs: 1711111110000, fatigue: { legs: .3 }, badges: [] },
    };
  });
  const ids = order => {
    const html = renderBook("board", s, { trips, order, quest: "lake" });
    assert.match(html, /data-target="lake"/);
    assert.match(html, /Sac incomplet/);
    assert.match(html, /Sac prêt/);
    return [...html.matchAll(/class="av-quest-row" data-av="quest" data-id="(.*?)"/g)].map(m => m[1]);
  };
  assert.deepEqual(ids("ready"), ["isard", "lake", "hut", "peak", "dplus1500"]);
  assert.deepEqual(ids("duration"), ["isard", "peak", "lake", "hut", "dplus1500"]);
  assert.deepEqual(ids("difficulty"), ["isard", "hut", "lake", "peak", "dplus1500"]);
  assert.deepEqual(ids("reward"), ["isard", "peak", "hut", "lake", "dplus1500"]);
  assert.equal(previews, 3);
});

test("les repères du profil distinguent les sens, le matériel, la nuit et les sources connues", () => {
  const s = fresh();
  s.offers = [lake];
  const forecast = {
    round: true, arrivalMs: 1711111110000, fatigue: { legs: .3 }, badges: [],
    sketch: [[0, 0, 2100], [30, 50, 2281], [0, 0, 2100]],
    springs: [{ name: "Source <test>", atM: 120, potable: false }, { name: "Eau", atM: 300, potable: true }],
    terrain: [0, 1, 2, 3], grade: "T3", nightAtM: 225,
  };
  const page = () => renderBook("board", s, { quest: lake.id }, () => ({ ...route(510), forecast }));
  assert.match(page(), /Aller<.*Retour<.*Technique dès.*Crampons dès.*Crampons \+ piolet dès.*Nuit vers 225 m/s);
  assert.match(page(), /Eau · 300 m.*Eau à filtrer · 120 m/);
  assert.doesNotMatch(page(), /<test>|NaN|Infinity/);
  forecast.nightAtM = 0;
  assert.match(page(), /Départ de nuit/);
  forecast.nightAtM = null;
  forecast.round = false;
  forecast.springs = [];
  assert.doesNotMatch(page(), /av-return-leg|Départ de nuit|Nuit vers|Eau à filtrer/);
});

test("la fatigue mène au coin du feu et une voie fermée propose une autre fiche sans lancer le GPS", () => {
  const s = fresh();
  s.status.room = "hut";
  s.fatigue.legs = .75;
  const show = quest => renderBook("board", s, { quest }, (_, { id }) =>
    route(id === "hut" ? 300 : 500, id === "peak" ? { closed: true } : {}));
  assert.match(show("lake"), /data-av="bench".*Se reposer.*GPS seul/s);
  s.fatigue.legs = .1;
  assert.match(show("peak"), /av-depart.*data-av="quest" data-id="hut".*>Voir Refuge/s);
  assert.doesNotMatch(show("peak"), /data-av="(gps|quest-start)"/);
  s.offers = [summit];
  assert.match(show("peak"), /av-depart.*Comparer les voies/s);
  s.status.rest = { kind: "sleep" };
  assert.doesNotMatch(show("lake"), /av-depart/);
});

test("la recherche garde le guidage disponible sans proposer de départ en chemin", () => {
  const s = fresh();
  s.places = [{ ...lake, visited: true }];
  assert.match(searchPlaces(s, "Lac"), /data-av="gps"/);
  assert.doesNotMatch(searchPlaces(s, "Lac"), /data-av="pin"/);
  s.status.room = "hut";
  assert.match(searchPlaces(s, "Lac"), /data-av="pin"/);
});

test("le groupe reprend le trajet et les besoins locaux avant accord", () => {
  const s = fresh();
  s.status.room = "hut";
  s.canPropose = true;
  const preview = () => ({ ...route(300), supplies: { waterMl: 150, needMl: 500, carbsG: 10, needG: 30 } });
  const html = renderBook("board", s, { quest: lake.id }, preview);
  assert.match(html, /En solo.*En groupe.*GPS seul/s);
  const brief = groupBriefing(s, lake.id, preview);
  assert.equal(brief.name, "Lac");
  assert.match(brief.summary, /450 m.*22 m.*5 min/);
  assert.match(brief.need, /350 ml d’eau.*20 g de glucides/);
  assert.equal(groupBriefing(s, "unknown", preview), null);
  assert.equal(groupBriefing(s, "isard", preview).name, "Observer un isard");
});

test("le refuge ne propose que les modèles adaptés à la traversée glaciaire", () => {
  const s = fresh();
  s.status = { room: "hut", size: 3 };
  s.journey.drops = 200;
  const stock = {
    items: [
      { id: "alu", name: "Alu", kind: "crampons", qty: 1, slot: "worn" },
      { id: "acier", name: "Acier", kind: "crampons", reserve: 1, moves: [{ slot: "worn" }] },
      { id: "ride", name: "Ride", kind: "axe", qty: 1, slot: "bag", moves: [{ slot: "hand" }] },
    ],
    shop: ["leger", "raide"].map(id => ({
      id, name: id, kind: "axe", available: true, defaultSlot: "hand", price: 10,
    })),
  };
  const gear = { items: stock.items.map(i => ({ ...i, compatible: i.id === "acier" })),
    compatibleTools: ["acier", "raide"], crampons: true, axe: true, glacier: true };
  const access = { minimum: 2, partyIce: true, partyLight: true, light: 1,
    partyAdvice: "Piolet requis pour valider en cordée.", gear };
  const preview = () => route(300, access);
  const html = renderBook("board", s, { quest: summit.id, stock }, preview);
  assert.match(html, /data-av="move" data-id="acier"/);
  assert.match(html, /data-av="quest-buy" data-id="raide"/);
  assert.doesNotMatch(html, /data-id="(ride|leger|alu)"/);
  assert.match(html, /Matériel du passage/);
  assert.match(html, /frontale allumée/);
  assert.match(groupBriefing(s, summit.id, preview).warning, /valider en cordée/);
});
