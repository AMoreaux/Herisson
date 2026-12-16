import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { destination, shareURL } from "./home.js";
import { distances } from "./course-map.js";

const { routes, grid } = JSON.parse(readFileSync(new URL("./assets/home-routes.json", import.meta.url)));

test("home routes are closed loops on the relief grid with matching chart distances", () => {
  assert.equal(new Set(routes.map((r) => r.id)).size, 4);
  for (const route of routes) {
    assert.match(route.id, /^[a-z]+$/);
    assert.deepEqual(route.points[0], route.points.at(-1));
    assert.ok(
      route.points.every(([x, y, z]) => Math.max(Math.abs(x), Math.abs(y)) < grid.size / 2 && z > 0),
    );
    assert.ok(Math.abs(distances(route.points).at(-1) - route.m) < route.m * 0.01);
    assert.ok(route.start && route.dest && route.seconds > 0 && route.up > 0);
  }
});

test("mobile never needs the desktop viewer, including shared and legacy links", () => {
  for (const hash of [
    "",
    "#course",
    "#course/paderna",
    "#explorer",
    "#cam=xyz",
    "#joueurs",
    "#athlete",
  ]) {
    assert.notEqual(destination(hash, true).page, "viewer");
  }
  assert.deepEqual(destination("#course/paderna", true), { page: "preparer", id: "paderna" });
  assert.equal(destination("#explorer", true).page, "explorer");
});

test("preserves viewer entry points and authentication returns on desktop", () => {
  for (const hash of [
    "#course",
    "#course/aneto",
    "#explorer",
    "#cam=1",
    "#nage",
    "#joueurs",
    "#access_token=test",
  ]) {
    assert.equal(destination(hash, false).page, "viewer");
  }
  assert.equal(destination("", false, "?token_hash=test").page, "viewer");
  assert.equal(destination("", false).page, "accueil");
  assert.equal(destination("#preparer/aneto", false).id, "aneto");
});

test("only the chosen route is shared, with no sign-in tokens or settings", () => {
  const loc = new URL("https://example.org/app/?token_hash=test#access_token=secret");
  assert.equal(shareURL(loc, routes[0]), "https://example.org/app/#preparer/aneto");
});

test("every shared loop opens its own preparation on desktop and mobile", () => {
  for (const route of routes) {
    const link = new URL(shareURL(new URL("https://example.org/#accueil"), route));
    for (const mobile of [false, true]) {
      assert.deepEqual(destination(link.hash, mobile), { page: "preparer", id: route.id });
    }
  }
});
