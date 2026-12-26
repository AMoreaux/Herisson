import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { catalogueEntries, routeSelection, selectEntries } from "./itineraries.js";
import { selectedRoute } from "./course.js";

const load = (name) => JSON.parse(readFileSync(new URL("./assets/" + name + ".json", import.meta.url)));
const entries = catalogueEntries(load("itineraries"));
const { routes } = load("home-routes");

test("the immediate report restores the precise route, including custom legs, or none", () => {
  const start = "Hospice";
  const key = "route:12+,20-,12-";
  const loop = { key, custom: false };
  const custom = { key, custom: true };
  const data = { start, routes: [{ key: "route:12+,12-" }, custom, loop] };
  const retry = { start, key, custom: true, via: [21, 8], back: true };
  assert.equal(selectedRoute(data, retry), custom);
  assert.equal(selectedRoute(data, { ...retry, custom: false }), loop);
  assert.equal(selectedRoute({ ...data, start: "Other" }, retry), undefined);
  assert.equal(selectedRoute({ start, routes: [loop] }, retry), undefined);
  assert.equal(selectedRoute(data, { ...retry, key: "missing" }), undefined);
});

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
    assert.equal(selected.up, loop.up);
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

test("distance bands cover the entire selection once, from 5 km to the multi-day loop", () => {
  const bands = ["5", "15", "40", "80", "150"].map(range => selectEntries(entries, { range, query: "" }, routes));
  const all = bands.flat();
  assert.equal(all.length, entries.length);
  assert.deepEqual(new Set(all), new Set(entries));
  assert.ok(all.every((r, i) => !i || r.m >= all[i - 1].m));
  assert.ok(all[0].m >= 5000 && all[0].m < 5100);
  const circuits = bands.slice(2).flat();
  assert.ok(circuits.every(r => r.kind === "boucle" && r.destId.startsWith("tour:pyrenees/")));
  assert.deepEqual(circuits.map(r => Math.round(r.m / 1000)), [45, 50, 60, 72, 85, 100, 120, 145, 170, 205, 250, 330]);
  const longest = all.at(-1);
  assert.ok(Math.abs(longest.up - 24000) < 250);
  assert.deepEqual(selectEntries(entries, { range: "150", query: "maladeta", kind: "boucle", start: longest.start }), [longest]);
});
