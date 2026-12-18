import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { destination, courses } from "./home.js";
import { catalogueEntries } from "./itineraries.js";
import { raceAtlas } from "./race-routes.js";
import { distances } from "./course-map.js";
import { competitionCards } from "./competition.js";

const asset = (name) => JSON.parse(readFileSync(new URL("./assets/" + name + ".json", import.meta.url)));
const { routes } = asset("home-routes");
const entries = catalogueEntries(asset("itineraries"));
const atlas = asset("race-trails");
const get = raceAtlas(entries, routes, atlas);

test("competition links open the selected course on desktop and phone, without entering solo mode", () => {
  for (const mobile of [false, true]) {
    const html = courses(routes, mobile, "aneto", true, true);
    assert.doesNotMatch(html, /#course\/|Dernier bilan/);
    for (const route of routes) {
      const hash = "#competition/nouveau/" + route.id;
      assert.ok(html.includes('href="' + hash + '"'));
      assert.deepEqual(destination(hash, mobile), { page: "competition", trace: route.id });
      const entry = entries.find((r) => r.kind === "boucle" && r.start === route.start && r.dest === route.dest);
      assert.equal(get(entry.id).id, route.id);
      assert.equal(get(route.id).m, route.m);
      assert.equal(get(route.id).up, route.up);
    }
  }
});

test("every catalogue itinerary has a continuous, oriented race path on the same relief", () => {
  assert.deepEqual(new Set(Object.keys(atlas.paths)), new Set(entries.map((r) => r.id)));
  for (const edge of atlas.edges) {
    assert.ok(edge.length >= 7 && edge.length % 3 === 1);
    for (let i = 3; i < edge.length; i += 3) assert.ok(edge[i] > 0);
  }
  for (const entry of entries) {
    const route = get(entry.id);
    assert.ok(route.aid > 0 && route.aid < entry.m && route.summit >= 0 && route.summit <= entry.m, entry.id);
    const d = distances(route.points);
    assert.ok(Math.abs(d.at(-1) - entry.m) < entry.m * 0.01, entry.id);
    if (entry.kind !== "aller-simple") assert.deepEqual(route.points[0], route.points.at(-1), entry.id);
  }
  assert.equal(get("__proto__"), undefined);
});

test("retired paths resolve only for existing competitions", () => {
  const id = "refuge-way-701745128--sommet-1250035066--aller-simple";
  assert.equal(get(id), undefined);
  const old = get(id, { existing: true });
  assert.equal(old.m, 2548);
  assert.equal(old.retired, true);
  assert.ok(old.points.length > 1);
});

test("upcoming cards distinguish routes to the same destination and retain their actual profile", () => {
  const route = get(entries.find((r) => r.kind === "aller-simple").id);
  const html = competitionCards(
    [{ route: route.id, phase: "waiting", entrants: 2, mode: "strategie", start: 10000, id: "1".repeat(32) }],
    new Map([...routes, route].map((r) => [r.id, r])),
  );
  assert.ok(html.includes('data-route="' + route.id + '"'));
  assert.ok(html.includes("Aller simple · " + route.from));
  assert.doesNotMatch(html, /route-aneto/);
});
