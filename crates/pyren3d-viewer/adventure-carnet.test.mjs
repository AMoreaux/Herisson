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
