import { test } from "node:test";
import assert from "node:assert/strict";
import {
  competitionJournal,
  forecastRoadbook,
  decisionReport,
  entryMarkup,
  recentAlerts,
  reportEvents,
  shownEntries,
  sectorJournals,
  soloJournal,
  soloShortcut,
} from "./race-journal.js";

const rows = [
  { bib: 1, name: "Moi", me: true },
  { bib: 2, name: "Mireia" },
];
const race = (feed = [], raceEvents = []) => ({
  phase: "live",
  rows,
  feed: [{ kind: "pass", id: "pass", bib: 2, other: 1, at: 15 }],
  me: { state: { status: "running", feed, raceEvents } },
});
const select = (list, filter) => shownEntries(list, "full", filter);

test("rebuilds public and private history without duplicating events or leaking other bibs", () => {
  const snapshot = race([
    { kind: "drink", id: "pass", bib: 1, at: 16, ml: 150 },
    { kind: "eat", id: "other", bib: 2, at: 17, name: "secret", carbsG: 20 },
  ]);
  snapshot.feed.push({ ...snapshot.feed[0] }, { kind: "unknown", at: 20, bib: 1 });
  const list = competitionJournal(snapshot);
  assert.deepEqual(list, competitionJournal(snapshot));
  assert.deepEqual(
    list.map((e) => e.text),
    ["Tu as bu 150 ml", "Mireia te dépasse", "Départ de la course"],
  );
  assert.equal(select(list, "me").length, 2);
  assert.equal(select(list, "race").length, 2);
  assert.equal(select(list, "rivals")[0].follow, 2);
  assert.equal(select(list, "rivals").length, 1);
  const viewer = competitionJournal({ ...snapshot, me: undefined });
  assert.equal(select(viewer, "me").length, 0);
  assert.deepEqual(
    viewer.map((e) => e.text),
    ["Mireia dépasse Moi", "Départ de la course"],
  );
  assert.equal(competitionJournal({ rows, feed: [{ kind: "start", at: 0, bib: 0 }] }).length, 1);
});

test("interprets signed checkpoint gaps and ranks from the runner's perspective", () => {
  const list = competitionJournal(
    race([
      { kind: "rank", bib: 1, rank: 3, at: 1 },
      { kind: "rank", bib: 1, previousRank: 3, rank: 1, at: 30 },
      { kind: "gap", bib: 1, other: 2, gapS: 8, checkpoint: "aid", at: 60 },
      { kind: "gap", bib: 1, other: 2, gapS: -10, checkpoint: "summit", at: 100 },
      { kind: "gap", bib: 1, other: 2, gapS: 0, checkpoint: "finish", at: 200 },
    ]),
  );
  assert.deepEqual(
    select(list, "rivals").map((e) => e.text),
    [
      "À égalité avec Mireia",
      "10 s devant Mireia",
      "8 s derrière Mireia",
      "Tu gagnes 2 places",
      "Mireia te dépasse",
      "Tu es 3e",
    ],
  );
  assert.equal(list[2].detail, "Au ravito");
});

test("renders real amounts and escapes runner-controlled text in the journal", () => {
  const list = competitionJournal(
    race([
      { kind: "eat", bib: 1, at: 90, name: "<img onerror='x'>", carbsG: 27, m: 2300 },
      { kind: "mix", bib: 1, at: 91, name: "Poudre", ml: 450 },
      { kind: "equipment", bib: 1, at: 92, name: "Bâtons", on: false },
    ]),
  );
  assert.equal(list[0].text, "Au sac · Bâtons");
  assert.equal(list[1].detail, "450 ml");
  const html = entryMarkup(list[2], { label: "<manger>" }, true);
  assert.doesNotMatch(html, /<img|<manger>/);
  assert.match(html, /0:01:30/);
  assert.match(html, /2,3 km · 27 g de glucides/);
});

test("keeps decisions pinned only while actionable and shows the confirmed response", () => {
  const rain = { kind: "precipitation", id: 2, start: { at: 21, m: 55 }, end: { at: 70, m: 250 } };
  const episode = { kind: "digestion", id: 1, start: { at: 10, m: 12 }, digestion: { deadline: 130 } };
  const snapshot = race([], [episode, rain]);
  const list = competitionJournal(snapshot);
  assert.deepEqual(
    select(list, "weather").map((e) => e.at),
    [70, 21],
  );
  assert.equal(shownEntries(list, "compact")[0].episode, 1);
  assert.equal(shownEntries(list, "mini")[0].pending, true);
  assert.ok(!competitionJournal({ ...snapshot, phase: "finished" }).some((e) => e.pending));
  episode.digestion.decision = { at: 130, choice: "hold", automatic: true };
  episode.digestion.skipped = 2;
  const resolved = competitionJournal(snapshot);
  assert.ok(!resolved.some((e) => e.pending));
  assert.match(resolved[0].text, /automatique.*Suspendre.*2 prises ignorées/);
  assert.equal(resolved[0].at, 130);
});

test("solo filters preserve chronology and compact mode keeps an unread critical event", () => {
  const list = soloJournal(
    ["depart", "orage", "boire", "pause", "reprise", "debut-pluie"].map((key, t_s) => ({
      key,
      t_s,
      label: key,
    })),
  );
  assert.deepEqual(
    select(list, "race").map((e) => e.index),
    [4, 3, 0],
  );
  assert.deepEqual(
    select(list, "weather").map((e) => e.index),
    [5, 1],
  );
  assert.deepEqual(
    shownEntries(list, "compact").map((e) => e.index),
    [1, 5, 4, 3],
  );
  list[4].read = true;
  assert.equal(shownEntries(list, "mini")[0].index, 5);
  assert.equal(shownEntries([], "compact").length, 0);
});

test("only proposes a recent, enabled shortcut for an unresolved alert", () => {
  const item = { key: "deshydratation", at: 1 };
  const state = { free: true, time: 100, hydrationLimit: 0.02, deficit: 0.025 };
  const slots = { water: { enabled: true, label: "Boire 150 ml" } };
  assert.equal(soloShortcut(item, state, slots).key, "water");
  for (const patch of [{ paused: true }, { time: 122 }, { finished: true }, { free: false }, { deficit: 0 }])
    assert.equal(soloShortcut(item, { ...state, ...patch }, slots), undefined);
  assert.equal(soloShortcut(item, state, { water: { enabled: false } }), undefined);
  assert.deepEqual(recentAlerts([{ key: "boire" }, item]), []);
  assert.deepEqual(recentAlerts([item, item]), [item]);
  assert.equal(
    soloShortcut(
      { key: "froid", at: 10 },
      { ...state, comfort: "froid", quick: { layers: [{ index: 2, worn: false }] } },
      { "layer-2": { enabled: true } },
    ).key,
    "layer-2",
  );
});

test("report pairs manual markers one-to-one without losing simultaneous actions", () => {
  const sip = { key: "boire", t_s: 10, label: "Boire · 0,15 L" };
  const marker = { ...sip, key: "manuel", label: sip.label + " (manuel)" };
  const list = reportEvents([sip, sip, marker, { ...marker, t_s: 11 }]);
  assert.deepEqual(
    list.map((e) => e.key),
    ["boire", "boire", "manuel"],
  );
  assert.equal(list[0].label, sip.label);
  assert.equal(list[1].label, marker.label);
});

test("weather prompts and responses survive a journal rebuild and stay private", () => {
  const rain = { id: 4, kind: "precipitation", start: { at: 60, m: 231 }, weather: { deadline: 180 } };
  const gust = { id: 5, kind: "storm", start: { at: 75, m: 270 }, weather: { deadline: 195 } };
  const snapshot = race([], [rain, gust]);
  const pending = select(competitionJournal(snapshot), "weather");
  assert.deepEqual(pending.filter(e => e.pending).map(e => e.episode), [5, 4]);
  gust.weather.decision = { at: 90, choice: "slow", automatic: false };
  rain.weather.decision = { at: 180, choice: "jacket", automatic: true };
  gust.end = { at: 200, m: 490 };
  const history = select(competitionJournal(snapshot), "weather");
  assert.equal(history.length, 5);
  assert.ok(history.every(e => !e.pending));
  assert.match(history[0].text, /rafales/);
  assert.match(history[1].text, /automatique.*veste/);
  assert.match(history[2].text, /Ton choix.*50 %/);
  assert.deepEqual(select(competitionJournal({ ...snapshot, me: undefined }), "weather"), []);
});

test("only the runner sees injury decisions and their recovery in the journal", () => {
  const injury = { id: 8, kind: "blister", start: { at: 5400, m: 4431 }, injury: { deadline: 5520 } };
  const snapshot = race([], [injury]);
  const pending = competitionJournal(snapshot).find(e => e.pending);
  assert.equal(pending.episode, 8);
  assert.match(pending.text, /Ampoule/);
  injury.injury.decision = { at: 5520, choice: "slow", automatic: true, until: 6000 };
  injury.end = { at: 6000, m: 4543 };
  const list = competitionJournal(snapshot);
  assert.ok(list.every(e => !e.pending));
  assert.match(list[1].text, /automatique.*45 %/);
  assert.equal(list[0].at, 6000);
  assert.equal(select(list, "weather").length, 0);
  assert.ok(competitionJournal({ ...snapshot, me: undefined }).every(e => !e.id.startsWith("episode-")));
});

test("the private journal covers an entire battery cycle, including simultaneous events", () => {
  const battery = { id: 8, kind: "headlamp", start: { at: 2880, m: 1700 },
    headlamp: { emptyAt: 3600, emptyM: 2300, swapAt: 3600, swapM: 2300, automatic: true } };
  const snapshot = race([{ kind: "lampMode", id: "mode", value: 2, at: 50, bib: 1 }], [battery]);
  const entries = () => competitionJournal(snapshot).filter(e => e.id.startsWith("episode-"));
  assert.equal(entries().length, 3);
  assert.match(entries()[0].text, /automatique/);
  assert.equal(entries()[1].m, 2300);
  assert.match(entries()[1].text, /déchargée/);
  assert.match(entries()[2].text, /faible/);
  assert.ok(competitionJournal(snapshot).some(e => /Puissant/.test(e.text)));
  battery.end = { at: 3605, m: 2300 };
  assert.equal(entries().length, 3);
  battery.end.at = 3630;
  assert.equal(entries().length, 4);
  assert.equal(new Set(entries().map(e => e.id)).size, 4);
  assert.match(entries()[0].text, /terminé/);
  assert.deepEqual(entries(), entries());
  assert.doesNotMatch(JSON.stringify(competitionJournal({ ...snapshot, me: undefined })), /frontale|pile|rechange/i);
  delete battery.headlamp.emptyAt;
  battery.headlamp.automatic = false;
  assert.equal(entries().length, 3);
  assert.match(entries()[1].text, /manuel/);
});

test("the report distinguishes decisions from pending restrictions and partial stops", () => {
  const injury = { id: 1, kind: "fall", start: { at: 100, m: 501 },
    injury: { decision: { at: 115, automatic: false, choice: "slow" } } };
  const lamp = { id: 2, kind: "headlamp", start: { at: 300, m: 901 },
    headlamp: { emptyAt: 350, swapAt: 350, automatic: true }, end: { at: 355, m: 990 }, truncated: true };
  const state = { raceEvents: [injury, lamp], impact: { stoppedS: 45, cappedS: 35, unlitS: 7,
    episodes: { 1: { pendingS: 15, cappedS: 20, stoppedS: 0 }, 2: { stoppedS: 5, unlitS: 4 } } } };
  const html = decisionReport(state);
  assert.match(html, /45 s/);
  assert.match(html, /35 s/);
  assert.match(html, /7 s/);
  assert.match(html, /15 s avant ta réponse/);
  assert.match(html, /20 s d’effort limité/);
  assert.match(html, /5 s d’arrêt/);
  assert.match(html, /4 s de nuit sans éclairage/);
  assert.match(html, /1 choix manuel/);
  assert.match(html, /1 automatique/);
  assert.match(html, /interrompu/);
  assert.doesNotMatch(html, /perdu|terminé|undefined|NaN/);
  assert.equal(decisionReport(), "");
  assert.equal(decisionReport({ raceEvents: [] }), "");
});

test("actions and decisions have separate filters and preserve the time of worsening symptoms", () => {
  const episode = { id: 1, kind: "digestion", start: { at: 50, m: 30 },
    digestion: { vomited: true, vomit: { at: 55, m: 34 }, skipped: 1,
      decision: { choice: "hold", automatic: false, at: 56 } } };
  const list = competitionJournal(race(["skipped", "pace", "halt", "missed", "aidPlan", "cold"].map((kind, i) =>
    ({ id: i, kind, value: 66, action: i === 4 ? "cup" : "eat", on: true, bib: 1, seconds: 90, at: 60 + i })), [episode]));
  assert.equal(select(list, "actions").length, 5);
  assert.deepEqual(select(list, "decisions").map(e => e.at), [56, 55, 50]);
  assert.match(list.find(e => e.at === 55).text, /Vomissement/);
  assert.match(list.find(e => e.at === 50).text, /Nausées/);
  assert.doesNotMatch(JSON.stringify(list), /undefined|NaN/);
});

test("solo merges incidents, local gestures and pauses once, including in an interrupted report", () => {
  const events = [{ t_s: 0, key: "depart", label: "Départ" },
    { t_s: 10, key: "debut-pluie", label: "Pluie" },
    { t_s: 14, key: "boire", label: "Gorgée" }];
  const incidents = {
    feed: [{kind:"lampMode", value:0, id:"log:0", at:13}, {kind:"halt", seconds:3, id:"halt:0", at:14}],
    raceEvents: [{ id:1, kind:"precipitation", start:{at:10, m:55}, weather:{deadline:130} }],
  };
  const list = soloJournal(events, incidents, true);
  assert.deepEqual(list.map(e => e.at), [14,14,13,10,0]);
  assert.equal(select(list,"actions").length, 3);
  assert.equal(select(list,"decisions")[0].pending, true);
  assert.equal(shownEntries(list,"mini","all")[0].episode, 1);
  assert.deepEqual(soloJournal(events, incidents, true), list);
  assert.equal(soloJournal(events,incidents).some(e=>e.pending),false);
  incidents.raceEvents[0].weather.decision = {at:13, choice:"slow", automatic:false};
  const replay = soloJournal(events,incidents);
  assert.equal(select(replay,"weather").length, 2);
  assert.equal(replay.filter(e=>e.at===13).length,2);
  assert.match(select(replay,"decisions")[0].text,/Ton choix/);
  assert.equal(soloJournal(events).length,3);
});

test("clearing can be answered from either journal and reports the measured stop", () => {
  const e = { kind:"clearing", id:3, start:{at:11800,m:7200}, weather:{deadline:11920,fallback:"continue"} };
  assert.ok(competitionJournal(race([], [e])).some(item=>item.pending && item.episode===3));
  assert.ok(soloJournal([], {raceEvents:[e]}, true).some(item=>item.pending && item.episode===3));
  e.weather.decision = {at:11820,choice:"remove",automatic:false};
  const state = {raceEvents:[e],impact:{cappedS:0,unlitS:0,stoppedS:12,episodes:{3:{stoppedS:12}}}};
  assert.match(decisionReport(state), /Éclaircie.*Retirer.*12 s d’arrêt/s);
});

test("the solo forecast orders automatic actions and battery warnings with the route", () => {
  const route = [{ seconds: 200, kind: "water" }, { seconds: 500, kind: "finish" }];
  const incidents = [
    { id: 1, start: { at: 1, m: 2 }, kind: "precipitation", weather: { decision: { at: 121, m: 231, automatic: true, choice: "slow" } } },
    { id: 2, start: { at: 130, m: 250 }, kind: "headlamp", headlamp: { emptyAt: 350, emptyM: 654, swapAt: 350, swapM: 654, automatic: true }, end: { at: 380, m: 654 } },
    { id: 3, start: { at: 210, m: 420 }, kind: "digestion", digestion: { decision: { at: 330, m: 640, automatic: true, choice: "hold" } } },
  ];
  const entries = forecastRoadbook(route, incidents);
  assert.deepEqual(entries.map(e => e.seconds), [121, 130, 200, 210, 330, 350, 350, 380, 500]);
  assert.match(entries[0].text, /60 %/);
  assert.equal(entries[0].m, 231);
  assert.match(entries[3].text, /Nausées/);
  assert.match(entries[4].text, /Suspendre/);
  assert.equal(entries[4].m, 640);
  assert.equal(entries[5].m, 654);
  assert.match(entries[5].text, /déchargée/);
  assert.match(entries[6].text, /Remplacement automatique/);
  assert.deepEqual(forecastRoadbook(route), route);
});

test("sector journals use the bib's own timeline, preserving simultaneous choices and a crossing", () => {
  const snapshot = race([
    { kind: "pace", id: 1, bib: 1, at: 0, value: 65, planned: true },
    { kind: "drink", id: 2, bib: 1, at: 90, ml: 100 },
    { kind: "drink", id: 3, bib: 1, at: 90, ml: 100 },
    { kind: "eat", id: 4, bib: 2, at: 40, name: "secret", carbsG: 30 },
    { kind: "gap", bib: 1, at: 183, other: 2, gapS: -3, checkpoint: "finish" },
  ]);
  snapshot.phase = "finished";
  snapshot.feed.push(
    { kind: "leader", bib: 2, at: 13 },
    { kind: "summit", bib: 1, at: 90, m: 1000 },
    { kind: "finished", bib: 1, at: 180, m: 2000 },
  );
  const entries = competitionJournal(snapshot);
  const logs = sectorJournals([90, 180], entries);
  assert.deepEqual(logs.map(s => s.events.map(e => e.text)), [
    ["Effort demandé · 65 %", "Mireia te dépasse", "Tu atteins le point haut"],
    ["Tu as bu 100 ml", "Tu as bu 100 ml", "Tu franchis la ligne"],
  ]);
  assert.deepEqual(entries, competitionJournal(snapshot));
  assert.deepEqual(logs, sectorJournals([90, 180], competitionJournal(snapshot)));
  const spectator = competitionJournal({ ...snapshot, me: undefined });
  assert.ok(sectorJournals([90, 180], spectator).every(s => !s.events.length));
});

test("solo sectors keep an ongoing episode in context without counting it again", () => {
  const events = reportEvents([
    { t_s: 0, key: "depart", label: "Départ" },
    { t_s: 58, key: "boire", label: "Eau" },
    { t_s: 58, key: "manuel", label: "Eau (manuel)" },
    { t_s: 120, key: "arrivee", label: "Arrivée" },
  ]);
  const incidents = { raceEvents: [{
    id: 3, kind: "digestion", start: { at: 50, m: 400 }, end: { at: 95, m: 1250 },
    digestion: { decision: { at: 65, choice: "slow", automatic: true } },
  }] };
  const entries = soloJournal(events, incidents);
  const logs = sectorJournals([60, 75, 100, 120], entries);
  assert.deepEqual(logs.map(s => s.events.map(e => e.at)), [[0, 50, 58], [65], [95], [120]]);
  assert.deepEqual(logs.map(s => s.ongoing.map(e => e.at)), [[], [50], [50], []]);
  assert.match(logs[1].events[0].text, /Consigne automatique/);
  assert.equal(logs[0].events.at(-1).text, "Eau (manuel)");
});

test("sector journals skip invalid timestamps and do not duplicate events in zero-second sectors", () => {
  const entries = [30, 60, 10, -1, 120, NaN, 121].map(at => ({ at, tags: ["me"] }));
  const logs = sectorJournals([30, 30, 60, 120], entries);
  assert.deepEqual(logs.map(s => s.events.map(e => e.at)), [[10], [], [30], [60, 120]]);
});

test("only confirmed overlaps carry into a sector, even with no new event inside", () => {
  const raceEvents = [
    { id: 1, kind: "storm", start: { at: 5 }, end: { at: 30 } },
    { id: 2, kind: "headlamp", headlamp: {}, start: { at: 7 }, end: { at: 95 } },
    { id: 3, kind: "fall", injury: {}, start: { at: 12 }, end: { at: 90 } },
    { id: 4, kind: "digestion", digestion: {}, start: { at: 14 } },
  ];
  const entries = soloJournal([], { raceEvents });
  const logs = sectorJournals([30, 60, 90, 120], entries);
  assert.deepEqual(logs[1].ongoing.map(e => e.episodeLabel), ["Alerte frontale", "Chute légère"]);
  assert.equal(logs[2].events.length, 0);
  assert.deepEqual(logs[3].ongoing.map(e => e.episodeLabel), ["Alerte frontale"]);
  assert.equal(logs.flatMap(s => s.events).length, entries.length);
});

test("the summit and known gaps close the climb, a later rival crossing stays at notification time", () => {
  const snapshot = race([
    { kind: "gap", bib: 1, at: 90, other: 2, checkpoint: "summit", gapS: 58 },
    { kind: "gap", bib: 1, at: 95, other: 3, checkpoint: "summit", gapS: -5 },
  ]);
  snapshot.feed = [{ kind: "summit", bib: 1, at: 90, m: 5078 }];
  const [climb, descent] = sectorJournals([90, 180], competitionJournal(snapshot));
  assert.deepEqual(climb.events.map(e => e.text), ["Tu atteins le point haut", "58 s derrière Mireia"]);
  assert.deepEqual(descent.events.map(e => e.at), [95]);
});

test("the chronological sector shows an outage before its simultaneous automatic response", () => {
  const raceEvents = [{
    id: 8, kind: "headlamp", start: { at: 5 }, end: { at: 90 },
    headlamp: { emptyAt: 60, swapAt: 60, automatic: true },
  }];
  const [, next] = sectorJournals([60, 120], soloJournal([], { raceEvents }));
  assert.deepEqual(next.events.map(e => e.text), [
    "Frontale déchargée", "Remplacement automatique", "Remplacement terminé",
  ]);
});

test("a recurring cramp is private and its observed effects reach the report and sector journal", () => {
  const event = { id: 3, kind: "cramp", start: { at: 120, m: 3000 }, cramp: { deadline: 240, relapse: true } };
  const snapshot = race([], [event]);
  assert.ok(competitionJournal(snapshot).some(e => e.pending && e.episode === 3));
  assert.doesNotMatch(JSON.stringify(competitionJournal({ ...snapshot, me: undefined })), /crampe/i);
  event.cramp.decision = { at: 240, choice: "walk", automatic: true, until: 330 };
  event.end = { at: 330, m: 3200 };
  const state = { raceEvents: [event], impact: { stoppedS: 0, cappedS: 105, unlitS: 0,
    episodes: { 3: { pendingS: 15, cappedS: 90, stoppedS: 0 } } } };
  const entries = soloJournal([],state);
  const logs = sectorJournals([180,400],entries);
  assert.match(logs[0].events[0].text, /crampe/i);
  assert.match(logs[1].events[0].text, /automatique.*Marcher/);
  assert.equal(logs[1].ongoing.length,1);
  assert.equal(forecastRoadbook([], [event]).length,0);
  assert.match(decisionReport(state), /[Rr]écidive.*Marcher.*15 s.*1 min 30 s/s);
});
