// US-33 « Passe UX globale »: the pure helpers of ux.js (collisions of the
// HUD rects, digit hints of the mode bar). The DOM side runs in the page.
import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  canEditWeather,
  tourPosition,
  TOUR_KEY,
  collisions,
  intersects,
  modeKeys,
  cardLeft,
  DRAWER_KEY,
  WELCOME_KEY,
  WATCHED,
} from "./ux.js";

test("the exploration weather picker is unavailable in a race", () => {
  for (const mode of ["vol", "sol"]) assert.equal(canEditWeather(mode), true);
  assert.equal(canEditWeather("trail", "discovery"), true);
  for (const view of [undefined, "ready", "race", "replay"]) {
    assert.equal(canEditWeather("trail", view), false);
  }
  assert.equal(canEditWeather("home"), false);
});

test("preferences only offer two styles and three quality presets", () => {
  const html = readFileSync(new URL("./index.html", import.meta.url), "utf8");
  const drawer = html.match(/<aside id="reglages-drawer"[^>]*>([\s\S]*?)<\/aside>/)[1];
  assert.deepEqual([...drawer.matchAll(/data-mode="([^"]+)"/g)].map(m => m[1]), ["cretes", "photo"]);
  assert.deepEqual([...drawer.matchAll(/name="quality" value="([^"]+)"/g)].map(m => m[1]), ["auto", "eco", "high"]);
  assert.deepEqual([...drawer.matchAll(/role="radio"[^>]*>([^<]+)<\/button>/g)].map(m => m[1]), ["Illustré", "Photo"]);
  assert.doesNotMatch(drawer, /meteo|Météo|veg-toggle|Graphismes avancés/);
});

const r = (x, y, w, h, visible = true) => ({ x, y, w, h, visible });

test("rects overlap only when they share area", () => {
  assert.equal(intersects(r(0, 0, 10, 10), r(5, 5, 10, 10)), true);
  // Touching edges are not a collision.
  assert.equal(intersects(r(0, 0, 10, 10), r(10, 0, 10, 10)), false);
  assert.equal(intersects(r(0, 0, 10, 10), r(0, 10, 10, 10)), false);
  assert.equal(intersects(r(0, 0, 10, 10), r(30, 30, 5, 5)), false);
});

test("collisions list visible overlapping pairs, sorted, minus allowed ones", () => {
  const rects = {
    drawer: r(1152, 253, 272, 555),
    raceTools: r(1048, 412, 150, 374),
    dock: r(400, 590, 640, 196),
    credits: r(1068, 869, 360, 21),
    // Hidden: never counted.
    welcomeCard: r(1100, 300, 300, 300, false),
  };
  assert.deepEqual(collisions(rects), [["drawer", "raceTools"]]);
  assert.deepEqual(collisions(rects, [["drawer", "raceTools"]]), []);
  assert.deepEqual(collisions({}), []);
});

test("the shared camera switch pairs Carte and Trail with their keyboard shortcuts", () => {
  const html = readFileSync(new URL("./index.html", import.meta.url), "utf8");
  const bar = html.match(/<div id="mode-switch"[^>]*>([\s\S]*?)<\/div>/)[1];
  const buttons = [...bar.matchAll(/data-mode="(\w+)" data-key="(\d)"[^>]*>([^<]+)<kbd/g)]
    .map(([, mode, key, label]) => ({ mode, key, label }));
  assert.deepEqual(buttons.map(b => b.mode), ["vol", "trail"]);
  assert.deepEqual(modeKeys(buttons), { Carte: "1", Trail: "2" });
});

test("storage keys and watched elements are the documented ones", () => {
  assert.equal(DRAWER_KEY, "pyrenees3d.reglages.ouvert");
  assert.equal(WELCOME_KEY, "pyrenees3d.bienvenue.vue");
  for (const k of [
    "drawer",
    "drawerToggle",
    "raceTools",
    "dock",
    "destCard",
    "refugeCard",
    "credits",
    "modeBar",
    "weatherPill",
    "searchBox",
    "decouvrirPanel",
    "welcomeCard",
    "profilPill",
  ]) {
    assert.ok(WATCHED[k], k);
  }
});

test("the course controls and the replay dock are measured separately", () => {
  assert.equal(WATCHED.raceTools, "#race-hud .rh-tools");
  assert.equal(WATCHED.courseButton, "#course-open");
  assert.equal(WATCHED.dock, "#trail-dock");
});

test("a card stays 8 px from the left edge and the drawer", () => {
  assert.equal(cardLeft(570, 300, 1440), 570);
  assert.equal(cardLeft(1000, 300, 1140), 832);
  assert.equal(cardLeft(-20, 300, 1140), 8);
  assert.equal(cardLeft(500, 300, 200), 8);
});

test("the guide tries four sides and leaves room around the HUD", () => {
  assert.equal(TOUR_KEY, "pyrenees3d.tour.vue");
  const a = r(480, 340, 90, 30);
  const obstacles = [a];
  for (const side of ["top", "left", "bottom", "right"]) {
    const pos = tourPosition(a, obstacles, 260, 140, 1280, 800);
    assert.equal(pos.side, side);
    const bubble = r(pos.x, pos.y, 260, 140);
    assert.ok(obstacles.every(o => !intersects(bubble, o)));
    const block = {
      top: r(480, 390, 40, 40),
      left: r(590, 344, 40, 30),
      bottom: r(480, 200, 40, 40),
      right: r(340, 360, 40, 40),
    };
    obstacles.push(block[side]);
  }
  assert.equal(tourPosition(a, obstacles, 260, 140, 1280, 800).side, undefined);
});

test("a missing tour anchor centers the bubble clear of visible obstacles", () => {
  const box = r(510, 330, 260, 140);
  const position = () => tourPosition(null, [box], 260, 140, 1280, 800);
  const { x, y } = position();
  assert.ok(!intersects(box, r(x, y, 260, 140)));
  box.visible = false;
  assert.deepEqual(position(), { x: 510, y: 330 });
});
