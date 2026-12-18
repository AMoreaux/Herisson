import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { catalogueEntries, routeSelection, selectEntries } from "./itineraries.js";
import { selectedRoute } from "./course.js";

const load = (name) => JSON.parse(readFileSync(new URL("./assets/" + name + ".json", import.meta.url)));
const entries = catalogueEntries(load("itineraries"));
const { routes } = load("home-routes");

test("every catalogue entry has a unique, reversible link and matches its exact route", () => {
  assert.ok(new Set(entries.map((r) => r.start)).size >= 44);
  assert.equal(entries.length, 150);
  assert.equal(new Set(entries.map((r) => r.dest)).size, entries.length);
  assert.deepEqual(new Set(entries.map((r) => r.kind)), new Set(["boucle", "aller-retour", "aller-simple"]));
  assert.equal(new Set(entries.map((r) => r.id)).size, entries.length);
  for (const entry of entries) {
    const { id, start, destId, kind } = entry;
    assert.match(id, /^[a-z0-9-]+$/);
    const selection = routeSelection(id, routes);
    assert.deepEqual(selection, { start, destId, kind });
    const data = { start, routes: [{ ...entry, custom: true }, { ...entry, kind: "other" }, { ...entry, destId: "other" }, entry] };
    assert.equal(selectedRoute(data, selection), entry);
    assert.equal(selectedRoute({ ...data, start: "other" }, selection), undefined);
  }
});

test("every suggested route covers at least 5 km, including the return leg", () => {
  assert.ok([...entries, ...routes].every((r) => r.m >= 5000));
  const variants = entries.filter((r) => r.start === "refuge:way/701745128" && r.destId === "sommet:1250035066");
  assert.ok(variants.some((r) => r.kind === "aller-retour" && r.m === 5095));
  assert.ok(!variants.some((r) => r.kind === "aller-simple"));
});

test("featured links resolve to the same loop in the full catalogue, never the default route", () => {
  for (const loop of routes) {
    const selected = selectedRoute({ start: loop.start, routes: entries.filter((r) => r.start === loop.start) },
      routeSelection(loop.id, routes));
    assert.equal(selected.dest, loop.dest);
    assert.equal(selected.kind, "boucle");
    assert.equal(selected.m, loop.m);
  }
  assert.equal(routeSelection("missing", routes), null);
  assert.equal(selectedRoute({ start: routes[0].start, routes: [] }, routeSelection("aneto", routes)), undefined);
});

test("illustrated loops count once in the gallery and stay searchable", () => {
  const others = selectEntries(entries, { query: "" }, routes);
  assert.equal(others.length + routes.length, 150);
  assert.ok(selectEntries(entries, { query: "aneto" }, routes).some((r) => r.dest === "Pico Aneto"));
});

test("search combines accent-insensitive place names with start and shape", () => {
  assert.equal(selectEntries(entries, { query: "" }).length, entries.length);
  const hits = selectEntries(entries, { query: "venasque", kind: "boucle", start: routes.find((r) => r.id === "venasque").start });
  assert.ok(hits.some((r) => r.dest === "Refuge de Vénasque"));
  assert.ok(hits.every((r) => r.kind === "boucle" && r.start === hits[0].start));
  assert.equal(selectEntries(entries, { query: "zzzzzz" }).length, 0);
});
