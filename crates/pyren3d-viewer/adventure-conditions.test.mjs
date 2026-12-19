import test from "node:test";
import assert from "node:assert/strict";
import { renderBook, routePreview, searchPlaces } from "./adventure-carnet.js";

const access = {
  minimum: 3,
  level: "Expédition",
  surface: "Glacier enneigé",
  reference: "2026-12-15",
  weatherState: "missing",
  weatherAt: 1798675200,
  light: 2,
  axe: true,
  crampons: true,
};
const game = {
  grid: { width: 10, height: 10 },
  tracks: [],
  track: { cells: [] },
  journey: { stamps: [] },
  places: [{ kind: "sommet", access }],
};

test("a silhouette discloses a requirement without revealing a pin or an action", () => {
  for (const view of ["passport", "map"]) {
    const html = renderBook(view, game);
    assert.match(html, /Cordée obligatoire · 3 pers. minimum · Glacier enneigé/);
    assert.doesNotMatch(html, /data-av="(route|gps|share)"|sommet:node/);
  }
  assert.doesNotMatch(searchPlaces(game, ""), /data-av="route"/);
});

test("mapped summits, forecasts and GPS distinguish a closed path from a party requirement", () => {
  const peak = {
    id: "sommet:node/1",
    kind: "sommet",
    name: "Pic <nord>",
    access: { ...access, closed: true },
  };
  const s = { ...game, places: [peak] };
  for (const html of [searchPlaces(s, "pic"), renderBook("passport", s)]) {
    assert.match(html, /Fermé dans le jeu/);
    assert.doesNotMatch(html, /Cordée obligatoire|<nord>/);
  }
  const route = {
    ...access,
    name: "Variante A",
    summit: peak.name,
    target: peak.id,
    distanceM: 325,
    crossingM: 41,
    steepM: 5,
    slope: 53.5,
    passage: "Col",
  };
  const book = renderBook("passages", { passages: [route, { ...route, name: "Variante B" }] });
  assert.match(book, /2 approches/);
  assert.match(book, /Météo indisponible · dernière estimation conservée/);
  assert.match(book, /15 déc.*2026/);
  assert.match(book, /41 m sur les emprises de glace/);
  assert.match(book, /GPS peut s’arrêter/);
  assert.doesNotMatch(book, /<nord>/);
  const preview = routePreview({
    access: { ...route, firstBlock: { atM: 120, passage: "Névé", reason: "Piolet requis" } },
    metres: 450,
    up: 14,
    seconds: 54,
  });
  assert.match(preview, /Arrêt à 120 m · Névé · Piolet requis/);
  assert.match(preview, /Frontale standard/);
  assert.match(preview, /Cordée obligatoire · 3 pers./);
});
