import test from "node:test";
import assert from "node:assert/strict";
import { advanceFeed, expeditionSummary, feedLabel, feedProgress, highlight, journalMoment, nextGoals, trailEvents } from "./adventure-feed.js";
import { nearbyEncounter } from "./adventure-tutorial.js";

const effort = { kind: "effort", name: "Effort", amount: 1 };

test("les compteurs de carrière n’ajoutent que les mètres joués, même à petits pas", () => {
  const deltas = [];
  const tick = trailEvents(() => {}, delta => deltas.push(delta));
  const walk = (trip, distance, ascent) => tick({
    adventure: true, journal: { trip, lifetime: [distance, ascent], position: [1, 2] },
  });
  walk("a", 5000.2, 200.1);
  walk("a", 5000.7, 200.9);
  walk("a", 5001.1, 201.1);
  walk("a", 5001.1, 201.1);
  walk("a", 5004.2, 201.2);
  tick(null); // relance ou restauration du même personnage
  walk("a", 9000, 900);
  walk("b", 12000, 1100);
  walk("b", 12002, 1100);
  tick({ adventure: false, journal: { trip: "b", lifetime: [13000, 1200] } });
  assert.deepEqual(deltas, [
    { distance_m: 1, ascent_m: 1 },
    { distance_m: 3, ascent_m: 0 },
    { distance_m: 2, ascent_m: 0 },
  ]);
});

test("le suivi ignore les achats et conserve les succès et les arrivées validées", () => {
  const summit = { kind: "summit", id: "sommet:node/4252339778" };
  const messages = [
    { kind: "badge", name: "1 km", count: 1, target: 30 },
    { kind: "purchase" },
    summit,
    { kind: "place", family: "sommet", name: "Pico Aneto" },
    { kind: "party", amount: 30 },
    { kind: "descent", amount: 50 },
    { kind: "summit", id: "refuge:node/123" },
    { kind: "summit", id: "sommet:node/0" },
    { kind: "visit", name: "Pico Aneto" },
    summit,
  ];
  assert.deepEqual(messages.map(feedProgress).filter(Boolean), [
    { achievement: true }, { summit: 4252339778 }, { summit: 4252339778 },
  ]);
});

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
  assert.match(badge(30).join(" "), /Légende.*Premier lac.*Hérisson.*illimitées/);
  assert.equal(badge(31)[0], "Succès débloqué");
  assert.equal(highlight({ kind: "skill", name: "Montée · 3" })[1], "Montée · 3");
  assert.match(highlight({ kind: "rank", name: "Montée · 3" })[2], /sommeil/);
  assert.equal(highlight(effort), null);
});

test("promotions and returns distinguish promised and received rewards", () => {
  assert.deepEqual(highlight({ kind: "badge", name: "1 km", count: 2, target: 30 }),
    ["Succès débloqué", "1 km cumulé", "Voir le sac de 5 L ›"]);
  const title = highlight({ kind: "badge", name: "3 km", count: 3, target: 30, promotion: "Explorateur" });
  assert.deepEqual(title, ["Nouveau statut · 3 succès", "Explorateur", "3 km"]);
  assert.match(highlight({ kind: "descent", amount: 47 })[2], /47 gouttes.*sans secours/);
  assert.match(highlight({ kind: "homecoming", amount: 47 })[2], /47 gouttes de prime/);
});

test("milestones fill long gaps without replacing permanent achievements", () => {
  const j = { distanceM: 14950, ascentM: 1400, nextBadges: {
    distance: { title: "50 km", limit: 50000 }, ascent: { title: "5 000 m D+", limit: 5000 },
  } };
  assert.deepEqual(nextGoals(j).map(g => g.remaining), [50, 100]);
  j.distanceM = 42195;
  assert.equal(nextGoals(j)[0].title, "50 km");
  assert.equal(nextGoals(j)[0].badge, null);
  const events = [];
  const step = trailEvents(event => events.push(event));
  const move = (m, up) => step({ adventure: true, journal: { lifetime: [m, up] } });
  move(42194, 1499);
  move(42195, 1500);
  move(42196, 1501);
  step(null);
  move(42196, 1501);
  assert.equal(events.length, 2);
  assert.match(events[0].name, /Marathon/);
  assert.match(events[1].name, /D\+/);
});

test("Une seule alerte avant la Z3 par distance encore accessible, sans attendre le délai météo", () => {
  const events = [];
  const step = trailEvents(event => events.push(event.name));
  let m = 8400;
  const move = (effort, z2DistanceM, extra = {}) => step({ adventure: true, actual: 2, effort,
    thresholds: [0.5, 0.6, 0.7], journal: { lifetime: [m++, 0], z2DistanceM, ...extra } });
  move(0.61, 10000);
  move(0.67, 10000);
  move(0.69, 10000);
  move(0.69, 10000);
  move(0.69, 10000, { z2S: 850, z2TargetS: 900 });
  move(0.69, 21000);
  move(0.69, undefined);
  move(0.61, undefined, { z2S: 2900, z2TargetS: 3600 });
  move(0.61, undefined, { z2S: 2901, z2TargetS: 3600 });
  move(0.65, undefined, { z2S: 0, z2TargetS: 3600 });
  move(0.69, undefined, { z2S: 3100, z2TargetS: 3600 });
  assert.equal(events.length, 5);
  assert.match(events[0], /Z3 proche.*10 km/);
  assert.match(events[1], /Z3 proche.*14 min/);
  assert.doesNotMatch(events[1], /10 km/);
  assert.match(events[2], /21 km/);
  assert.match(events[3], /Z1 proche.*48 min/);
  assert.match(events[4], /Z3 proche.*51 min/);
});

test("context reacts to the GPS and supplies only while walking, with a cooldown", () => {
  const events = [];
  const step = trailEvents(e => events.push(e.name));
  const move = (m, overrides = {}) => step({ adventure: true, journal: { lifetime: [m, 0] },
    adventureEtaS: 1200, daylightS: 600, walkRemaining: 1500, ...overrides }, m * 1000);
  move(0);
  move(1, { paused: true });
  move(1);
  assert.equal(events.length, 0);
  move(2, { quick: { equipment: { light: 2 } } });
  assert.match(events[0], /coucher.*batterie/);
  for (let m = 3; m <= 95; m++) move(m, { quick: { fill: { allowed: true } } });
  assert.equal(events.length, 2);
  assert.match(events[1], /eau.*plein/);
  assert.doesNotMatch(events.join(" "), /\d/);
  move(96, { weather: { label: "Pluie" } });
  assert.equal(events.length, 2);
});

test("La météo suit la marche et distingue pluie et neige malgré un même libellé", () => {
  const events = [];
  const step = trailEvents(e => events.push(e), null, () => ({ nearby: true }));
  const move = (m, snowing, extra) => step({ adventure: true, journal: { lifetime: [m, 0] },
    weather: { label: "Averses", precipMmH: 2, snowing }, ...extra }, m * 1000);
  move(0, false);
  move(0, true);
  assert.equal(events.length, 0);
  move(1, true);
  move(2, false);
  assert.equal(events.length, 1);
  assert.equal(events[0].kind, "weather");
  assert.match(events[0].name, /pluie.*neige/);
  assert.doesNotMatch(journalMoment(events[0], 10).name, /Vérifie/);
  move(3, false, { journal: { lifetime: [3, 0], room: "refuge" } });
  move(4, true, { weather: { label: "Neige", wind: 55 } });
  assert.match(events[1].name, /Vent fort/);
  assert.equal(events.length, 2);
});

test("Seule une rencontre à pied en solitaire est signalée, une fois par sortie et sans identité", () => {
  const peer = { id: "p", name: "Chloé", nearby: true, outdoors: true };
  const detail = { online: true, self: "me", peers: [peer] };
  for (const change of [{ online: false }, { flying: true }, { self: "p" }])
    assert.equal(nearbyEncounter({ ...detail, ...change }), false);
  for (const peerChange of [{ nearby: false }, { outdoors: false }, { altitude: 0 }])
    assert.equal(nearbyEncounter({ ...detail, peers: [{ ...peer, ...peerChange }] }), false);
  const events = [];
  let guidanceVisible = true;
  const step = trailEvents(e => events.push(e), null, () => guidanceVisible ? null : { nearby: nearbyEncounter(detail) });
  const walk = (m, trip = 1, size = 1, room = null) =>
    step({ adventure: true, journal: { lifetime: [m, 0], trip, size, room } }, m * 1000);
  walk(0);
  walk(1);
  guidanceVisible = false;
  walk(1.5, 1, 2);
  assert.equal(events.length, 0);
  walk(2);
  walk(3, 1, 1, "refuge");
  walk(4);
  assert.equal(events.length, 1);
  assert.equal(events[0].kind, "meeting");
  assert.doesNotMatch(JSON.stringify(events), /Chloé/);
  walk(5, 2);
  walk(6, 2);
  assert.equal(events.length, 2);
});

test("Le premier sommet rappelle les récompenses au coffre, même en cas de promotion", () => {
  const labels = highlight({ kind: "badge", name: "Premier sommet", promotion: "Explorateur" });
  assert.match(labels.join(" "), /Explorateur.*Premier sommet.*20 L.*voile.*coffre/);
  const moment = journalMoment({ kind: "place", family: "sommet", name: "Maladeta", alt: 3312, estimated: true }, 22);
  assert.equal(moment.title, "Première ascension");
  assert.match(moment.name, /Maladeta · ≈ 3.312 m/);
  assert.equal(moment.at, 22);
  assert.equal(journalMoment({ kind: "place", name: "Maladeta" }).title, "Étape");
});

test("quiet stretches get a progress update after four minutes of movement, excluding pauses", () => {
  const events = [];
  const step = trailEvents(e => events.push(e.name));
  for (let second = 0; second <= 300; second++) {
    const paused = second > 90 && second <= 150;
    const metres = second <= 90 ? second : paused ? 90 : second - 60;
    step({ adventure:true, paused, journal:{lifetime:[metres,0]} }, second * 1000);
    if (second < 300) assert.equal(events.length, 0);
  }
  assert.match(events[0], /240 m/);
});

test("seul un nouveau tampon enrichit l’arrivée, sans créditer la prime conditionnelle", () => {
  const summit = { kind: "place", name: "Maladeta", family: "sommet", alt: 3312, amount: 250, returnBonus: 50 };
  assert.deepEqual(highlight(summit), ["Première ascension", "Maladeta", "3 312 m · +250 gouttes · +50 gouttes si retour sans secours"]);
  assert.equal(highlight({ kind: "place", name: "Maladeta", amount: 50 }), null);
  assert.equal(highlight({ kind: "visit", name: "Maladeta" }), null);
  for (const family of ["lac", "refuge", "col"]) {
    assert.equal(highlight({ kind: "place", family, name: "Lieu", amount: 30 })[2], "+30 gouttes");
  }
});

test("le bilan distingue les gains de l’arrivée et la prime de retour en attente", () => {
  const summit = expeditionSummary({ category: "site", reward: 160, premium: 40, party: 30, pending: 40 });
  assert.equal(summit.total, 230);
  assert.match(summit.note, /40 gouttes/);
  const short = expeditionSummary({ category: "site", reward: 20, premium: 0 });
  assert.deepEqual(short.rows, [["Lieu atteint", 20], ["Prime d’expédition", 0]]);
  assert.equal(short.note, "");
  assert.equal(expeditionSummary({ category: "ascent", reward: 100 }).total, 100);
});
