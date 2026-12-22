import { test } from "node:test";
import assert from "node:assert/strict";
import { phaseCount, buildPlan, timer, gap, validStart, departureTime, competitionCards, planSummary, raceConditions } from "./competition.js";
import { raceNameIssue } from "./race-catalog.js";
import { destination } from "./home.js";

test("home and calendar only count waiting competitions as upcoming", () => {
  const races = ["waiting", "live", "finished", "cancelled", "waiting"].map(phase => ({ phase }));
  assert.equal(phaseCount(races, "waiting"), 2);
  assert.equal(phaseCount([], "waiting"), 0);
  assert.equal(phaseCount(races, "all"), 5);
});

test("the bib shows the simulated profile and only one relevant tip, never an old finish time", () => {
  const race = { mode: "realiste", sectors: [], weather: "heat" };
  const plan = { timeline: { efforts: [] } };
  const result = { status: "finished", seconds: 3700, night: 1500 };
  const [title, tip] = planSummary(race, {}, plan, result);
  assert.match(title, /1 h 02 · Profil de référence · 25 min de nuit/);
  assert.match(tip, /frontale/);
  const [night] = planSummary(race, {}, plan, { ...result, night: result.seconds });
  assert.match(night, /De nuit/);
  assert.doesNotMatch(night, /min de nuit/);
  assert.match(planSummary(race, {}, plan, { ...result, personal: true })[0], /Profil vérifié/);
  for (const status of ["pending", "blocked", "withdrawn", "error"])
    assert.doesNotMatch(planSummary(race, {}, plan, { ...result, status }).join(" "), /1 h 02/);
});

test("race settings show three illustrated choices per group and restore variable storms", () => {
  const html = raceConditions({});
  for (const group of html.matchAll(/<fieldset[^>]*>([\s\S]*?)<\/fieldset>/g)) {
    assert.match(group[1], /<\/legend>\s*<small class="an-hint"[^>]*><\/small>\s*<div class="an-choices">/);
  }
  assert.equal(html.match(/name="eventMode"/g).length, 3);
  assert.equal(html.match(/name="weather"/g).length, 3);
  assert.equal(html.match(/race-choices.svg#/g).length, 6);
  assert.match(html, /value="off" checked/);
  assert.match(html, /value="storm" checked/);
  const rematch = raceConditions({ eventMode: "realiste", weather: "variable" });
  assert.match(rematch, /value="realiste" checked/);
  assert.match(rematch, /value="storm" checked/);
  assert.match(rematch, /name="variableStorm" checked/);
});

test("an invitation opens the lightweight race on desktop and phone", () => {
  for (const mobile of [true, false]) {
    assert.deepEqual(destination("#competition/1234", mobile), { page: "competition", id: "1234" });
    assert.equal(destination("#competition", mobile).page, "competition");
    assert.equal(destination("#course/aneto", mobile).page, "viewer");
  }
});

test("competition aliases follow the same rules as bib registration", () => {
  for (const bad of ["", "A".repeat(25), "<tag>", "Ana!"]) assert.ok(raceNameIssue(bad));
  assert.equal(raceNameIssue("Maël-42"), "");
  assert.match(raceNameIssue("Mae\u0308l  Trail", [{ name: "MAËL Trail" }]), /déjà pris/);
  assert.match(raceNameIssue("MAËL-42", [{ name: "Maël-42" }]), /déjà pris/);
});

test("race plans exclude client-supplied athletic attributes and automatic policies", () => {
  const values = new Map(
    Object.entries({
      name: "Aran",
      climb: "50",
      descent: "70",
      flasks: "3",
      gels: "0",
      fuel: "25",
      drink: "15",
      layers: "on",
      finish: "0",
      poles: "on",
      up: "3",
      down: "2",
      technique: "4",
      endurance: "1",
      vo2: "52",
      hr_max: "190",
    }),
  );
  assert.deepEqual(buildPlan(values), {
    manualDecisions: true,
    climb: 50,
    descent: 70,
    flasks: 3,
    gels: 0,
    bars: 0,
    purees: 0,
    cup: false,
    rest: false,
    banana: false,
    lamp: false,
    fleece: false,
    gloves: false,
    finish: 0,
    poles: true,
    jacket: false,
    refill: false,
  });
});

test("time to the start does not wrap at midnight", () => {
  assert.equal(timer(0), "00:00:00");
  assert.equal(timer(86461), "24:01:01");
});
test("compare metres on course and real seconds after finishing", () => {
  assert.equal(gap({ status: "running", m: 150 }, { m: 650 }), "à 500 m");
  const first = { status: "finished", time: 7600 };
  assert.equal(gap(first, first), "");
  assert.equal(gap({ ...first, time: 7673 }, first), "+00:01:13");
});

test("quick starts use time of submission and manual departure stays at the chosen local time", () => {
  const now = new Date(2026, 11, 31, 23, 58, 42).getTime();
  for (const delay of [5, 15, 30]) {
    const scheduled = departureTime({ delay }, now);
    assert.equal(scheduled - now, delay * 60000);
    assert.equal(new Date(scheduled).getDate(), 1);
    assert.equal(departureTime({ delay }, now + 90000), scheduled + 90000);
  }
  const manual = { startDay: "2027-01-01", startTime: "00:12", delay: 0 };
  assert.equal(departureTime(manual, now), new Date(2027, 0, 1, 0, 12).getTime());
  assert.equal(departureTime(manual, now + 90000), departureTime(manual, now));
  assert.ok(Number.isNaN(departureTime({ ...manual, startDay: "2027-02-29" })));
});

test("the departure uses exact timestamps at both limits, including after a long preparation", () => {
  const now = 123456789;
  const last = now + 30 * 86400000;
  assert.ok(validStart(now + 15000, now));
  assert.ok(validStart(last, now));
  for (const bad of [NaN, null, now + 14999, last + 1]) assert.equal(validStart(bad, now), false);
  assert.equal(validStart(now + 600000, now + 590000), false);
});

test("all races are linked, with live first, next starts and recent results", () => {
  const routes = new Map([
    ["aneto", { id: "aneto", name: "Circuit de test", m: 8490, up: 745 }],
    ["paderna", { id: "paderna", name: "Pico de Paderna", m: 11611, up: 997 }],
  ]);
  const races = ["waiting", "finished", "live", "waiting", "cancelled", "finished"].map((phase, i) => ({
    id: String(i).repeat(32),
    phase,
    start: [4000, 1000, 2000, 3000, 500, 1500][i],
    entrants: i ? 2 : 10,
    replay: i === 5,
    route: i === 2 ? "paderna" : "aneto",
    mode: i === 1 ? "realiste" : "strategie",
  }));
  const html = competitionCards(races, routes);
  assert.deepEqual(
    [...html.matchAll(/href="#competition\/(\w+)"/g)].map((match) => match[1]),
    [2, 3, 0, 5, 1, 4].map((i) => races[i].id),
  );
  assert.match(html, /route-paderna.webp.*11,6 km.*997 m D[+].*Profil altimétrique de Pico de Paderna/s);
  assert.match(html, /Suivre en direct.*2 \/ 10.*Rejoindre.*10 \/ 10.*Complète.*Bilan et replay.*Réaliste.*Voir le bilan.*Annulée/s);
  assert.match(html, /8,5 km.*745 m D[+]/s);
  assert.ok(html.includes(new Date(3000).toISOString()));
  assert.doesNotMatch(html, /data-delete/);
  for (const index of [0, 3]) {
    const own = competitionCards([{ ...races[index], registered: true }], routes);
    assert.match(own, /Mon dossard/);
    assert.doesNotMatch(own, /Complète|Rejoindre/);
  }
  const managed = competitionCards(races, routes, true);
  assert.equal(managed.match(/data-delete=/g).length, races.length);
  assert.match(managed, /<\/a>\s*<button[^>]+aria-label="Supprimer Pico de Paderna/);
  assert.equal(competitionCards([], routes), "");
});

test("older links survive a missing route and the former twenty race limit", () => {
  const races = Array.from({ length: 25 }, (_, i) => ({
    id: i.toString(16).padStart(32, "0"), mode: "strategie", phase: "finished", entrants: 2, start: i,
  }));
  const html = competitionCards(races, new Map());
  assert.equal(html.match(/Tracé indisponible/g).length, 25);
  assert.ok(html.includes("#competition/" + races[0].id));
  assert.doesNotMatch(html, /replay/);
});

test("active bibs precede newer spectator races and preserve the direct race links", () => {
  const races = [false, true, true, false].map((canResume, i) => ({
    id: String(i).repeat(32), phase: "live", mode: "strategie",
    entrants: 2, start: [5000, 1000, 3000, 2000][i], canResume,
  }));
  const cards = competitionCards(races, new Map()).match(/<a class="hm-card"[^]*?<\/a>/g);
  assert.deepEqual(cards.map(card => card.match(/#competition\/(\w+)/)[1]),
    [2, 1, 0, 3].map(i => races[i].id));
  for (const [i, card] of cards.entries()) {
    assert.equal(card.includes("Reprendre ma course"), i < 2);
    assert.equal(card.includes("Suivre en direct"), i >= 2);
  }
});
