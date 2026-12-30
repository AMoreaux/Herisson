import test from "node:test";
import assert from "node:assert/strict";
import { renderBook, routePreview, searchPlaces } from "./adventure-carnet.js";
import { routeKit } from "./adventure-inventory.js";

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
  journey: { stamps: [], rewards: { tiers: [] } },
  places: [{ kind: "sommet", access }],
};

test("a silhouette discloses a requirement without revealing a pin or an action", () => {
  const html = renderBook("passport", game);
  assert.match(html, /Cordée obligatoire · 3 pers. minimum · Glacier enneigé/);
  assert.doesNotMatch(html, /data-av="(route|gps|share)"|sommet:node/);
  assert.doesNotMatch(renderBook("map", game), /Cordée obligatoire|sommet:node/);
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
  assert.doesNotMatch(book, /<details|<summary/);
  assert.match(book, /<h3[^>]*>Pic &lt;nord&gt; · 2 approches<\/h3>.*<h4>Variante A<\/h4>.*<h4>Variante B<\/h4>/s);
  assert.equal(book.match(/data-av="route"/g)?.length, 1);
  const noGps = renderBook("passages", { passages: [route], status: { gps: false } });
  assert.match(noGps, /1 approche<\/h3>/);
  assert.doesNotMatch(noGps, /data-av="route"/);
  assert.match(book, /Météo indisponible · dernière estimation conservée/);
  assert.match(book, /15 déc.*2026/);
  assert.match(book, /41 m sur les emprises de glace/);
  assert.match(book, /GPS peut s’arrêter/);
  assert.doesNotMatch(book, /<nord>/);
  const preview = routePreview({
    access: { ...route, advice: "Piolet conseillé" },
    metres: 450,
    up: 14,
    seconds: 54,
  });
  assert.match(preview, /Piolet conseillé/);
  assert.doesNotMatch(preview, /Arrêt à/);
  assert.match(preview, /Frontale standard/);
  assert.match(preview, /Cordée obligatoire · 3 pers./);
});

test("une descente indique le risque local et distingue les objets emportés de ceux du coffre", () => {
  const view = (items, extra = {}) => routePreview({
    metres: 800, up: 0, seconds: 200,
    access: { gear: { items, crampons: true, risk: { atM: 92, surface: "verglas" }, ...extra } },
    supplies: { waterMl: 400, needMl: 500, carbsG: 45, needG: 40 },
  });
  const crampons = { kind: "crampons", slot: "worn", qty: 1 };
  assert.match(view([]), /Matériel conseillé.*Risque de glissade vers 92 m sur verglas.*Crampons.*À chercher dans le coffre.*Provisions pour l’aller/s);
  assert.doesNotMatch(view([]), /route-gear/);
  assert.match(view([{ ...crampons, compatible: false }]), /Modèle incompatible/);
  assert.match(view([{ ...crampons, qty: 0, reserve: 1 }]), /À reprendre dans le coffre/);
  assert.match(view([{ ...crampons, slot: "strap" }]), /À chausser/);
  assert.match(view([crampons], { risk: null }), /av-enough">Chaussés/);
  assert.match(view([crampons], { risk: null, surface: "verglas" }), /Crampons conseillés sur verglas/);
  assert.match(view([crampons], { risk: null, surface: "" }), /Crampons conseillés sur pente enneigée/);
  assert.match(view([], { surface: "neige fraîche" }), /conseillés sur neige fraîche.*92 m sur verglas/);
  const trail = view([], { risk: null, optional: true, surface: "neige fraîche" });
  assert.match(trail, /Crampons facultatifs.*neige fraîche/);
  assert.doesNotMatch(trail, /Risque de glissade|Piolet/);
  assert.doesNotMatch(view([], { crampons: false, risk: null }), /Matériel conseillé/);
});

test("sans profil GPS, le conseil indique le terrain du passage connu", () => {
  const kit = gate => routeKit(gate, 0, 0, { items: [] });
  assert.match(kit({ crampons: true }), /Crampons conseillés sur pente enneigée/);
  assert.match(kit({ crampons: true, partyIce: true }), /passage glaciaire en cordée/);
  assert.doesNotMatch(kit({ minimum: 2 }), /crampons/i);
});

test("l’aperçu conserve les contrôles de cordée, du piolet et de la frontale", () => {
  const gear = { items: [{ kind: "axe", slot: "bag", qty: 1 }], glacier: true, crampons: true, axe: true };
  const route = { metres: 400, up: 12, seconds: 81, daylightS: 80, access: { minimum: 3, gear } };
  const html = routePreview(route);
  assert.match(html, /Crampons et piolet conseillés.*glacier et aux pentes raides/);
  assert.match(html, /Piolet.*À prendre en main/);
  assert.match(html, /Frontale.*À chercher dans le coffre/);
  assert.match(html, /Baudrier.*À chercher dans le coffre/);
  assert.match(html, /Corde commune.*À vérifier avec la cordée/);
  gear.light = 1;
  gear.items.push({ kind: "lamp", slot: "worn", qty: 1, remainingRealS: 80 });
  assert.match(routePreview(route), /Autonomie insuffisante/);
  assert.doesNotMatch(routePreview({ ...route, seconds: 80 }), /Frontale/);
  assert.doesNotMatch(routePreview({ ...route, metres: 0 }), /Matériel conseillé/);
});

test("le GPS sépare la glace à venir, la progression et la traversée continue", () => {
  const view = (access) => routePreview({ access, metres: 800, up: 20, seconds: 900 });
  const split = view({ crossingM: 452, longestIceM: 254 });
  assert.match(split, /452 m sur les emprises de glace à venir/);
  assert.match(split, /traversée continue · 254 m/);
  assert.match(view({ crossingM: 2, iceDoneM: 349, longestIceM: 351 }),
    /349 m déjà parcourus.*2 m sur les emprises.*traversée continue · 351 m/);
  assert.doesNotMatch(view({ crossingM: 4, longestIceM: 4 }), /traversée continue/);
});
