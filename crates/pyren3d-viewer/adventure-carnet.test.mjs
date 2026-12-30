import test from "node:test";
import assert from "node:assert/strict";
import { renderBook, searchPlaces } from "./adventure-carnet.js";

test("the map and passport keep sharing separate from directions and departure", () => {
  const game = {
    tracks: [],
    status: { room: "hut", gps: true },
    journey: { stamps: [], rewards: { tiers: [] } },
    places: [{ kind: "lac", name: "Lac", id: "lake", visited: true }],
  };
  const map = searchPlaces(game, "lac");
  const passport = renderBook("passport", game);
  for (const html of [map, passport]) {
    assert.match(html, /data-av="share" data-id="lake" class="rh-quiet">Partager le lieu/);
    assert.match(html, /data-av="route" data-id="lake"/);
  }
  assert.match(map, /data-av="gps" data-id="lake".*Sortir et y aller/);
  assert.match(map, /data-av="pin" data-id="lake"/);
  assert.doesNotMatch(passport, /data-av="(pin|gps)"/);
  assert.match(passport, /class="av-family rh-compact" aria-label="Catégorie de lieux"/);
});

test("le passeport sépare les 3 000 m à voir des autres sommets sans attribuer de tampon", () => {
  const peak = { kind: "sommet", referenceOnly: true, distance: 800, prize: 150 };
  const game = {
    tracks: [],
    journey: { stamps: [], rewards: { tiers: [["Rare", 150]] } },
    places: [
      { ...peak, id: "low", name: "Pic <sud>", alt: 2880, estimated: true, prize: 100 },
      { ...peak, id: "limit", name: "Portillón", alt: 3000 },
      { ...peak, id: "a", name: "Pointe 3092", alt: 3092, access: { minimum: 3 } },
      { ...peak, id: "b", name: "Pointe 3092", alt: 3092, access: { closed: true } },
    ],
  };
  const html = renderBook("passport", game);
  assert.match(html, /Sommets · 0 \/ 4/);
  assert.match(html, /Rare<\/span><b>0 \/ 3/);
  assert.match(html, /À voir · 3\s000 m et plus · 3.*À voir · Autres sommets · 1/s);
  assert.match(html, /Pointe 3092.*Portillón.*<section hidden>.*Pic &lt;sud&gt;.*≈ 2\s880 m/s);
  assert.match(html, /Cordée obligatoire · 3 pers.*Fermé dans le jeu/s);
  assert.equal(html.match(/Pointe 3092/g)?.length, 2);
  assert.doesNotMatch(html, /data-av=|Repéré|lieu inconnu|<sud>/);
  assert.match(searchPlaces(game, "portillon"), /À voir.*3\s000 m.*800 m/);
  assert.doesNotMatch(searchPlaces(game, ""), /data-av=|Identifié|Visité/);
});

test("les nouvelles références ne chassent pas les lieux connus de la recherche et du passeport", () => {
  const places = Array.from({ length: 10 }, (_, i) => ({
    id: String(i), name: "Pic " + i, kind: "sommet", referenceOnly: true, alt: 3001, distance: i + 1,
  }));
  const game = {
    places: [...places, { kind: "sommet", id: "known", name: "Pic visité", visited: true, distance: 250 }],
    tracks: [],
    status: { gps: false },
    journey: { stamps: [{ id: "known", at: 100, rarity: "Rare", visits: 1 }], rewards: { tiers: [] } },
  };
  const passport = renderBook("passport", game);
  assert.match(passport, /Sommets · 1 \/ 11/);
  assert.match(passport, /1 visite.*<section hidden>.*Pic 0/s);
  const map = searchPlaces(game, "pic");
  assert.match(map, /Pic visité.*Pic 0/s);
  for (const html of [passport, map]) {
    assert.match(html, /data-av="bearing" data-id="known"/);
    assert.match(html, /data-av="share" data-id="known"/);
    assert.doesNotMatch(html, /data-av="\w+" data-id="\d+"/);
  }
});
