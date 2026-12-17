import { test } from "node:test";
import assert from "node:assert/strict";
import { buildPlan, timer, gap, validStart, upcomingCards, updateEntrants } from "./competition.js";
import { raceNameIssue } from "./race-catalog.js";
import { destination } from "./home.js";

test("an invitation opens the lightweight race on desktop and phone", () => {
  for (const mobile of [true, false]) {
    assert.deepEqual(destination("#competition/1234", mobile), { page: "competition", id: "1234" });
    assert.equal(destination("#competition", mobile).page, "competition");
    assert.equal(destination("#course/aneto", mobile).page, mobile ? "weather" : "viewer");
  }
});

test("competition aliases follow the same rules as bib registration", () => {
  for (const bad of ["", "A".repeat(25), "<tag>", "Ana!"]) assert.ok(raceNameIssue(bad));
  assert.equal(raceNameIssue("Maël-42"), "");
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

test("the departure uses exact timestamps at both limits, including after a long preparation", () => {
  const now = 123456789;
  const last = now + 30 * 86400000;
  assert.ok(validStart(now + 15000, now));
  assert.ok(validStart(last, now));
  for (const bad of [NaN, null, now + 14999, last + 1]) assert.equal(validStart(bad, now), false);
  assert.equal(validStart(now + 600000, now + 590000), false);
});

test("competition cards link to future starts in chronological order", () => {
  const now = Date.UTC(2026, 11, 16, 8);
  const routes = [
    { id: "aneto", name: "Circuit de test", m: 8490, up: 745 },
    { id: "paderna", name: "Pico de Paderna", m: 11611, up: 997 },
  ];
  const races = [2, -1, 0, 1].map((days, index) => ({
    id: String(index).repeat(32),
    mode: index === 0 ? "realiste" : "strategie",
    start: now + days * 86400000,
  }));
  const { html, next } = upcomingCards(races, now, routes);
  assert.deepEqual(
    [...html.matchAll(/href="#competition\/(\w+)"/g)].map((match) => match[1]),
    [races[3].id, races[0].id],
  );
  assert.equal(html.match(/Profil altimétrique de Circuit de test/g).length, 2);
  assert.equal(html.match(/8,5 km/g).length, 2);
  assert.equal(html.match(/745 m D[+]/g).length, 2);
  assert.deepEqual(
    [...html.matchAll(/data-entrants="([^"]+)"/g)].map((m) => m[1]),
    [races[3].id, races[0].id],
  );
  const mixed = upcomingCards([{ ...races[0], route: "paderna" }, races[3]], now, routes);
  assert.match(
    mixed.html,
    /data-route="aneto".*route-paderna.webp.*11,6 km.*997 m D[+].*data-route="paderna".*Profil altimétrique de Pico de Paderna/s,
  );
  assert.equal(next, races[3].start);
  assert.match(html, /Stratégie.*Réaliste/s);
  assert.ok(html.includes(new Date(next).toISOString()));
  assert.equal(upcomingCards(races, next, routes).next, races[0].start);
  const empty = upcomingCards(races, races[0].start, routes);
  assert.equal(empty.next, undefined);
  assert.match(empty.html, /Aucune compétition à venir/);
  assert.doesNotMatch(empty.html, /href="#competition/);
});

test("cards show registered bibs, including single and full races", async () => {
  const id = "a".repeat(32);
  const label = { dataset: { entrants: id } };
  const { signal } = new AbortController();
  for (const [n, text] of [
    [1, "1 inscrit sur 10"],
    [4, "4 inscrits sur 10"],
    [10, "10 inscrits sur 10"],
  ]) {
    let payload;
    await updateEntrants(label, signal, async (body) => {
      payload = body;
      return { response: { ok: true }, data: { id, rows: Array(n) } };
    });
    assert.deepEqual(payload, { id, op: "read" });
    assert.equal(label.textContent, text);
  }
});

test("a failed or mismatched count does not invent a registration total or update a closed card", async () => {
  const id = "b".repeat(32);
  const label = { dataset: { entrants: id } };
  const controller = new AbortController();
  for (const request of [
    async () => {
      throw new Error("offline");
    },
    async () => ({ response: { ok: false }, data: { id, rows: [] } }),
    async () => ({ response: { ok: true }, data: { id: "other", rows: [] } }),
  ]) {
    label.textContent = "Inscrits…";
    await updateEntrants(label, controller.signal, request);
    assert.equal(label.textContent, "Inscrits indisponibles");
  }
  await updateEntrants(label, controller.signal, async () => {
    controller.abort();
    return { response: { ok: true }, data: { id, rows: [{}] } };
  });
  assert.equal(label.textContent, "Inscrits indisponibles");
});
